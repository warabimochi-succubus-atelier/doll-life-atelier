// 機械学習での切り抜き：モデルのファイルの取り込みと推論（PC のアプリ）。モデルの一覧と計算は js/cutout.js、
// ファイルの取り込みと推論の道具は js/ml-files.js。iPhone では使わない（SPECIFICATION.md「機械学習での切り抜き（案）」）。
// Electron の外側に切り抜き（window.doaNative.cutout。electron/cutout.js）があれば、ファイルの取り込みと推論は外側で行う
// （onnxruntime-node の DirectML か CPU。ブラウザで動かないモデルも使える。ブラウザの GPU が止まる問題も避けられる）
const CutoutModel = (() => {
  MlFiles.register(...Cutout.MODELS.filter((m) => m.runs === 'browser').map((m) => m.file));
  const native = (typeof window !== 'undefined' && window.doaNative?.cutout) || null;
  const where = native ? 'electron' : 'browser'; // モデルの一覧を選ぶ所（Cutout.list）
  // 外側での動かし方（モデルごと。'auto'・'gpu'・'cpu'）。設定の画面で選び、端末ごとに覚える。前の版の外側（state がない）では選べない
  const MODE_KEY = 'doa.atelier.cutoutMode', MODES = ['auto', 'gpu', 'cpu'];
  const modes = () => { try { return JSON.parse(localStorage.getItem(MODE_KEY)) || {}; } catch { return {}; } };
  const mode = (model) => (MODES.includes(modes()[model.id]) ? modes()[model.id] : 'auto');
  function setMode(model, value) {
    const m = { ...modes() };
    if (value === 'auto' || !MODES.includes(value)) delete m[model.id]; else m[model.id] = value;
    try { if (Object.keys(m).length) localStorage.setItem(MODE_KEY, JSON.stringify(m)); else localStorage.removeItem(MODE_KEY); } catch (e) { console.error(e); }
  }
  const choosable = Boolean(native?.state);
  // 外側で GPU から試すか（時間の目安に使う）
  const triesGpu = (model) => (choosable ? (mode(model) === 'auto' ? Boolean(model.gpu) : mode(model) === 'gpu') : Boolean(model.gpu));
  let held = null; // { id, backend, session }：続けて切り抜けるよう、最後に使ったモデルを持っておく（PC のメモリは足りる）
  // GPU が止まったら（Windows が応答しない GPU を初期化し直す。DXGI_ERROR_DEVICE_HUNG）、そのページでは切り抜けない。
  // 止まった推論が終わったことにならず、onnxruntime-web が次の推論を受け付けない（WebAssembly でも「Session already started」）。
  // ページを読み込み直してもらう。続けて止まった PC では、次から GPU を使わない（回数を端末に覚える）
  let gpuLost = false;
  const HUNG_KEY = 'doa.atelier.gpuHung', HUNG_LIMIT = 2;
  function hungCount() {
    try { return Number(localStorage.getItem(HUNG_KEY)) || 0; } catch { return 0; }
  }
  function setHung(n) {
    try { if (n) localStorage.setItem(HUNG_KEY, String(n)); else localStorage.removeItem(HUNG_KEY); } catch (e) { console.error(e); }
  }
  // ブラウザの GPU（WebGPU）で切り抜くか。使えないブラウザと、続けて GPU が止まった PC では使わない
  const usesGpu = () => MlFiles.backends().includes('webgpu') && hungCount() < HUNG_LIMIT;
  const lostError = (message) => Object.assign(new Error(`gpu lost: ${message}`), { code: 'gpu-lost', again: hungCount() >= HUNG_LIMIT });

  // ファイルがそろっているか・まだ取っていない大きさ（バイト）・取る。外側があれば外側に取る（推論の道具は外側に入っている）
  const ready = async (model) => (native ? native.has(model.file) : MlFiles.ready([model.file]));
  const missing = async (model) => (native ? ((await native.has(model.file)) ? 0 : model.file.size) : MlFiles.missing([model.file]));
  const download = (model, onProgress) => (native ? native.download(model.file, onProgress) : MlFiles.download([model.file], onProgress));

  async function release() {
    const h = held;
    held = null;
    await h?.session.release().catch(() => {});
  }

  async function session(ort, model, backend) {
    if (held?.id === model.id && held.backend === backend) return held.session;
    await release();
    // 既定の割り当て（まとめて確保して使い回す）では、1024×1024 の推論の途中でメモリが足りなくなることがある（prototypes/ml-cutout）
    const s = await ort.InferenceSession.create(await MlFiles.bytes(model.file), { executionProviders: [backend], enableCpuMemArena: false, enableMemPattern: false, logSeverityLevel: 3 });
    held = { id: model.id, backend, session: s };
    return s;
  }

  // 推論する。WebGPU では、途中で GPU が止まる（ページが隠れているときなど。DXGI_ERROR_DEVICE_HUNG）と結果が返らないので、止まったらエラーにする
  async function infer(ort, s, feeds, backend) {
    if (backend !== 'webgpu') return s.run(feeds);
    const device = await ort.env.webgpu?.device;
    if (!device?.lost) return s.run(feeds);
    return Promise.race([s.run(feeds), device.lost.then((info) => {
      gpuLost = true;
      setHung(hungCount() + 1);
      throw lostError(info.message);
    })]);
  }

  // 不透明さ（出力の数 values、縦横 dims の最後の2つ）を元の写真の大きさに広げ、写真に重ねる
  function overlay(values, dims, model, img, size) {
    const [OH, OW] = dims.slice(-2), a = Cutout.alpha(values, model.output);
    const mask = Object.assign(document.createElement('canvas'), { width: OW, height: OH }), mx = mask.getContext('2d'), m = mx.createImageData(OW, OH);
    for (let i = 0; i < a.length; i++) m.data[i * 4 + 3] = a[i];
    mx.putImageData(m, 0, 0);
    const canvas = Object.assign(document.createElement('canvas'), { width: size.width, height: size.height }), x = canvas.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(mask, 0, 0, size.width, size.height);
    x.globalCompositeOperation = 'source-in';
    x.drawImage(img, 0, 0, size.width, size.height);
    mask.width = mask.height = 0;
    return canvas;
  }

  // ドール写真 img（向きを直して描ける画像。幅・高さ size）から、model でドールを切り抜く。
  // 戻り値：{ canvas（元の画素数の切り抜き。背景は透明）, backend（使った動かし方） }。
  // 外側があれば外側で推論する（'dml' か 'cpu'。GPU で失敗したら外側が CPU で切り抜き直す）。
  // ブラウザでは、WebGPU があれば使い、なければ（または GPU が止まる以外の理由で失敗したら）WebAssembly で動かす。
  // GPU が止まったら、エラー（code: 'gpu-lost'。again：次から GPU を使わない）にする
  async function run(model, img, size) {
    if (!native && gpuLost) throw lostError('earlier');
    const { width: IW, height: IH } = model.input;
    const small = Object.assign(document.createElement('canvas'), { width: IW, height: IH }), sx = small.getContext('2d', { willReadFrequently: true });
    sx.imageSmoothingQuality = 'high';
    sx.drawImage(img, 0, 0, IW, IH);
    const data = Cutout.tensor(sx.getImageData(0, 0, IW, IH).data, IW, IH, model.norm);
    small.width = small.height = 0;
    if (native) {
      const out = await native.run({ file: model.file, data, width: IW, height: IH, last: model.output === 'sigmoid', gpu: Boolean(model.gpu), mode: mode(model) });
      return { canvas: overlay(out.data, out.dims, model, img, size), backend: out.backend };
    }
    const ort = await MlFiles.load();
    for (const backend of usesGpu() ? ['webgpu', 'wasm'] : ['wasm']) {
      try {
        const s = await session(ort, model, backend), half = s.inputMetadata?.[0]?.type === 'float16';
        const input = half ? new ort.Tensor('float16', Cutout.toHalf(data), [1, 3, IH, IW]) : new ort.Tensor('float32', data, [1, 3, IH, IW]);
        const out = (await infer(ort, s, { [s.inputNames[0]]: input }, backend))[s.outputNames[model.output === 'sigmoid' ? s.outputNames.length - 1 : 0]];
        const canvas = overlay(Cutout.fromHalf(out.data), out.dims, model, img, size);
        if (backend === 'webgpu') setHung(0);
        return { canvas, backend };
      } catch (e) {
        if (e.code === 'gpu-lost') { held = null; throw e; } // 止まった推論のモデルは手放せない（手放す処理も返らない）
        await release();
        if (backend === 'wasm') throw e;
        console.error(e);
      }
    }
    throw new Error('cutout');
  }

  // 選んだモデル（端末ごとに覚える）
  const MODEL_KEY = 'doa.atelier.cutoutModel';
  function chosen() {
    let id = null;
    try { id = localStorage.getItem(MODEL_KEY); } catch { /* 覚えておけないときは初めのモデル */ }
    return Cutout.pick(id, where);
  }
  function choose(id) { try { localStorage.setItem(MODEL_KEY, id); } catch (e) { console.error(e); } }

  // 切り抜きは1枚ずつ（ドール写真のダイアログと、まとめての切り抜きが重ならないように）。前のものが終わるのを待ち、終わったら呼ぶ関数を返す
  let tail = Promise.resolve();
  function acquire() {
    let free;
    const before = tail;
    tail = new Promise((resolve) => { free = resolve; });
    return before.then(() => free);
  }

  // 失敗したときに画面に出す文。step：'download'（ファイルを取っている間）か 'run'
  const explain = (e, step) => (e.message === 'hash' ? 'ダウンロードしたファイルが、決まった中身と違いました。時間をおいて、もう一度試してください。'
    : e.code === 'gpu-lost' ? `GPU の処理が止まり、切り抜けませんでした（初めての切り抜きで起きることがあります）。「ページを読み込み直す」を押してから、もう一度切り抜いてください。${e.again ? '続けて止まったので、次からは GPU を使わずに切り抜きます（1枚に 1〜2 分かかり、そのあいだ画面が止まります）。' : ''}`
    : step === 'download' && (e.name === 'QuotaExceededError' || /ENOSPC/.test(e.message)) ? 'PC の空き容量が足りないため、機械学習のファイルを保存できませんでした。空きを増やしてから、もう一度試してください。'
    : step === 'download' ? '機械学習のファイルをダウンロードできませんでした。通信できる所で、もう一度試してください（取り終えた分は残ります）。'
      : `切り抜けませんでした。もう一度試してください。（${String(e.message).split('\n')[0].slice(0, 120)}）`);

  // 外側の GPU の様子と、失敗の記録を消す（設定の画面）
  const state = () => native.state();
  const reset = () => native.reset();

  return { where, native: Boolean(native), choosable, MODES, mode, setMode, triesGpu, state, reset, ready, missing, download, run, release, usesGpu, chosen, choose, acquire, explain };
})();

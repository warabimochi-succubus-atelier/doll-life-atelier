// 機械学習での切り抜き：モデルのファイルの取り込みと推論（PC のアプリ）。モデルの一覧と計算は js/cutout.js、
// ファイルの取り込みと推論の道具は js/ml-files.js。iPhone では使わない（SPECIFICATION.md「機械学習での切り抜き（案）」）
const CutoutModel = (() => {
  MlFiles.register(...Cutout.MODELS.map((m) => m.file));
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
  // GPU（WebGPU）で切り抜くか。使えないブラウザと、続けて GPU が止まった PC では使わない
  const usesGpu = () => MlFiles.backends().includes('webgpu') && hungCount() < HUNG_LIMIT;
  const lostError = (message) => Object.assign(new Error(`gpu lost: ${message}`), { code: 'gpu-lost', again: hungCount() >= HUNG_LIMIT });

  const ready = (model) => MlFiles.ready([model.file]);
  const missing = (model) => MlFiles.missing([model.file]);
  const download = (model, onProgress) => MlFiles.download([model.file], onProgress);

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

  // ドール写真 img（向きを直して描ける画像。幅・高さ size）から、model でドールを切り抜く。
  // 戻り値：{ canvas（元の画素数の切り抜き。背景は透明）, backend（使った動かし方） }。
  // WebGPU があれば使い、なければ（または GPU が止まる以外の理由で失敗したら）WebAssembly で動かす。
  // GPU が止まったら、エラー（code: 'gpu-lost'。again：次から GPU を使わない）にする
  async function run(model, img, size) {
    if (gpuLost) throw lostError('earlier');
    const ort = await MlFiles.load(), { width: IW, height: IH } = model.input;
    const small = Object.assign(document.createElement('canvas'), { width: IW, height: IH }), sx = small.getContext('2d', { willReadFrequently: true });
    sx.imageSmoothingQuality = 'high';
    sx.drawImage(img, 0, 0, IW, IH);
    const data = Cutout.tensor(sx.getImageData(0, 0, IW, IH).data, IW, IH, model.norm);
    small.width = small.height = 0;
    for (const backend of usesGpu() ? ['webgpu', 'wasm'] : ['wasm']) {
      try {
        const s = await session(ort, model, backend), half = s.inputMetadata?.[0]?.type === 'float16';
        const input = half ? new ort.Tensor('float16', Cutout.toHalf(data), [1, 3, IH, IW]) : new ort.Tensor('float32', data, [1, 3, IH, IW]);
        const out = (await infer(ort, s, { [s.inputNames[0]]: input }, backend))[s.outputNames[model.output === 'sigmoid' ? s.outputNames.length - 1 : 0]];
        const [OH, OW] = out.dims.slice(-2), a = Cutout.alpha(Cutout.fromHalf(out.data), model.output);
        // 不透明さを元の写真の大きさに広げ、写真に重ねる
        const mask = Object.assign(document.createElement('canvas'), { width: OW, height: OH }), mx = mask.getContext('2d'), m = mx.createImageData(OW, OH);
        for (let i = 0; i < a.length; i++) m.data[i * 4 + 3] = a[i];
        mx.putImageData(m, 0, 0);
        const canvas = Object.assign(document.createElement('canvas'), { width: size.width, height: size.height }), x = canvas.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(mask, 0, 0, size.width, size.height);
        x.globalCompositeOperation = 'source-in';
        x.drawImage(img, 0, 0, size.width, size.height);
        mask.width = mask.height = 0;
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

  return { ready, missing, download, run, release, usesGpu };
})();

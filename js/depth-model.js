// 背景の奥行きの推定：機械学習のファイルの取り込み・保存と、推論。計算は js/depth.js
//
// ファイルはリポジトリに入れず、版を固定した外のアドレスから取る（CLAUDE.md の方針の例外。SPECIFICATION.md「機械学習のファイル」）。
//   モデル：Hugging Face の onnx-community/depth-anything-v2-small（Apache-2.0）の 16ビット版
//   推論の道具：jsDelivr の onnxruntime-web 1.31.1（MIT）。WebGPU（JSEP）と WebAssembly の入った ort.all（iPhone で確かめた組み合わせ。
//   ort.webgpu は別の WebAssembly（asyncify）を使う）
// 取ったファイルは SHA-256 を確かめ、合ったものだけを端末（Cache Storage）に保存する。送るのはファイルの要求だけで、写真などは送らない。
// 同じファイルは GitHub のリリース ml-files-1 に保管してある（外のファイルが消えたときに戻すため）
const DepthModel = (() => {
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  const FILES = {
    script: { url: `${ORT}ort.all.min.js`, size: 823379, sha256: '4f8c9e2241c34eda8515cee38b62ed9eb052c054a1e531591074459c8bd8ff97' },
    mjs: { url: `${ORT}ort-wasm-simd-threaded.jsep.mjs`, size: 47250, sha256: '7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3' },
    wasm: { url: `${ORT}ort-wasm-simd-threaded.jsep.wasm`, size: 29520971, sha256: '5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f' },
    model: { url: 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx', size: 49642442, sha256: '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04' },
  };
  const TOTAL = Object.values(FILES).reduce((a, f) => a + f.size, 0);
  // Service Worker が版ごとに消すキャッシュ（doa-…）とは別の名前にする。ファイルを変えたら番号を上げる
  const CACHE = 'doa.ml-1';
  let runtime = null; // onnxruntime-web を読み込む Promise（ort）

  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

  // 端末にすべてのファイルがあるか
  async function ready() {
    try {
      const c = await caches.open(CACHE);
      for (const f of Object.values(FILES)) if (!(await c.match(f.url))) return false;
      return true;
    } catch { return false; }
  }

  // ないファイルを取り、SHA-256 を確かめて保存する。onProgress(取った量, 全体)（バイト）。
  // 合わなければ保存せずにエラー（'hash'）。途中で失敗しても、取り終えたファイルは残す（次はその続きから）
  async function download(onProgress = () => {}) {
    const c = await caches.open(CACHE), urls = Object.values(FILES).map((f) => f.url);
    for (const k of await c.keys()) if (!urls.includes(k.url)) await c.delete(k); // 前の版で使っていたファイルは捨てる
    let done = 0;
    for (const f of Object.values(FILES)) {
      if (await c.match(f.url)) { done += f.size; onProgress(done, TOTAL); continue; }
      const r = await fetch(f.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok || !r.body) throw new Error(`fetch ${r.status}`);
      const bytes = new Uint8Array(f.size), reader = r.body.getReader();
      let at = 0;
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        if (at + value.length > f.size) throw new Error('size');
        bytes.set(value, at);
        at += value.length;
        onProgress(done + at, TOTAL);
      }
      if (at !== f.size || hex(await crypto.subtle.digest('SHA-256', bytes)) !== f.sha256) throw new Error('hash');
      await c.put(f.url, new Response(bytes));
      done += f.size;
    }
  }

  const read = async (f) => {
    const r = await (await caches.open(CACHE)).match(f.url);
    if (!r) throw new Error('missing');
    return r;
  };

  // 保存したファイルから onnxruntime-web を読み込む（1回だけ）
  function load() {
    runtime ??= (async () => {
      const blobUrl = async (f, type) => URL.createObjectURL(new Blob([await (await read(f)).arrayBuffer()], { type }));
      const src = await blobUrl(FILES.script, 'text/javascript');
      await new Promise((resolve, reject) => {
        const s = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error('script')) });
        document.head.append(s);
      });
      const ort = self.ort;
      if (!ort) throw new Error('ort');
      ort.env.logLevel = 'error'; // 推論の割り当ての注意（警告）は出さない
      ort.env.wasm.numThreads = 1; // 別のスレッドには、ページを cross-origin isolated にする設定が要る
      ort.env.wasm.wasmPaths = { mjs: await blobUrl(FILES.mjs, 'text/javascript') };
      ort.env.wasm.wasmBinary = await (await read(FILES.wasm)).arrayBuffer();
      return ort;
    })().catch((e) => { runtime = null; throw e; });
    return runtime;
  }

  // 背景の画像 img（幅・高さ size）の奥行きを推定する。戻り値は Depth.pack の形と、使った動かし方 backend。
  // WebGPU があれば使い、なければ（または失敗したら）WebAssembly で動かす。終わったらモデルを手放す（iPhone のメモリのため）
  async function estimate(img, size) {
    const ort = await load(), { width, height } = Depth.inputSize(size.width, size.height);
    const c = Object.assign(document.createElement('canvas'), { width, height }), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, width, height);
    const input = new ort.Tensor('float32', Depth.tensor(x.getImageData(0, 0, width, height).data, width, height), [1, 3, height, width]);
    c.width = c.height = 0;
    const model = new Uint8Array(await (await read(FILES.model)).arrayBuffer());
    for (const backend of 'gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm']) {
      let session = null;
      try {
        session = await ort.InferenceSession.create(model, { executionProviders: [backend] });
        const out = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]];
        const [h, w] = out.dims.slice(-2);
        return { ...Depth.pack(out.data, w, h), backend };
      } catch (e) {
        if (backend === 'wasm') throw e;
        console.error(e);
      } finally {
        await session?.release().catch(() => {});
      }
    }
    throw new Error('estimate');
  }

  return { TOTAL, ready, download, estimate };
})();

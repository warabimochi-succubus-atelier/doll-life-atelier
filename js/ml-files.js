// 機械学習のファイルの取り込み・保存と、推論の道具（onnxruntime-web）の読み込み。奥行き（js/depth-model.js）・切り抜き（js/cutout-model.js）・窓のガラス（js/glass-model.js。別のスレッド）で共通に使う。
//
// ファイルはリポジトリに入れず、版を固定した外のアドレスから取る（CLAUDE.md の方針の例外。SPECIFICATION.md「機械学習のファイル」）。
//   推論の道具：jsDelivr の onnxruntime-web 1.31.1（MIT）。WebGPU（JSEP）と WebAssembly の入った ort.all（iPhone で確かめた組み合わせ。
//   ort.webgpu は別の WebAssembly（asyncify）を使う）
//   モデル：それぞれのファイル（js/depth-model.js、js/cutout.js、js/glass-model.js）に書く
// 取ったファイルは SHA-256 を確かめ、合ったものだけを端末（Cache Storage）に保存する。送るのはファイルの要求だけで、写真などは送らない。
// 同じファイルは GitHub のリリース ml-files-1 に保管してある（外のファイルが消えたときに戻すため）
const MlFiles = (() => {
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  const RUNTIME = {
    script: { url: `${ORT}ort.all.min.js`, size: 823379, sha256: '4f8c9e2241c34eda8515cee38b62ed9eb052c054a1e531591074459c8bd8ff97' },
    mjs: { url: `${ORT}ort-wasm-simd-threaded.jsep.mjs`, size: 47250, sha256: '7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3' },
    wasm: { url: `${ORT}ort-wasm-simd-threaded.jsep.wasm`, size: 29520971, sha256: '5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f' },
  };
  // Service Worker が版ごとに消すキャッシュ（doa-…）とは別の名前にする。js/app.js は iPhone で doa.ml- で始まるものを消す
  const CACHE = 'doa.ml-1';
  // アプリが使うファイル（推論の道具と、register したモデル）。これにないファイルは、前の版で使っていたものとして捨てる
  const known = new Set(Object.values(RUNTIME).map((f) => f.url));
  let runtime = null; // onnxruntime-web を読み込む Promise（ort）

  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  // モデルのファイルを、アプリが使うものとして覚える（各ファイルを読み込んだときに呼ぶ）
  const register = (...files) => { for (const f of files) known.add(f.url); };
  // 推論の道具を足した、取るファイルの一覧
  const withRuntime = (files) => [...Object.values(RUNTIME), ...files];

  // 端末に、files（と推論の道具）がすべてあるか
  async function ready(files) {
    try {
      const c = await caches.open(CACHE);
      for (const f of withRuntime(files)) if (!(await c.match(f.url))) return false;
      return true;
    } catch { return false; }
  }

  // まだ取っていないファイルの大きさの合計（バイト）
  async function missing(files) {
    let n = 0;
    try {
      const c = await caches.open(CACHE);
      for (const f of withRuntime(files)) if (!(await c.match(f.url))) n += f.size;
    } catch { for (const f of withRuntime(files)) n += f.size; }
    return n;
  }

  // ないファイルを取り、SHA-256 を確かめて保存する。onProgress(取った量, 全体)（バイト。files と推論の道具の合計）。
  // 合わなければ保存せずにエラー（'hash'）。途中で失敗しても、取り終えたファイルは残す（次はその続きから）
  async function download(files, onProgress = () => {}) {
    const all = withRuntime(files), total = all.reduce((a, f) => a + f.size, 0), c = await caches.open(CACHE);
    for (const k of await c.keys()) if (!known.has(k.url)) await c.delete(k);
    let done = 0;
    for (const f of all) {
      if (await c.match(f.url)) { done += f.size; onProgress(done, total); continue; }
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
        onProgress(done + at, total);
      }
      if (at !== f.size || hex(await crypto.subtle.digest('SHA-256', bytes)) !== f.sha256) throw new Error('hash');
      await c.put(f.url, new Response(bytes));
      done += f.size;
    }
  }

  async function read(f) {
    const r = await (await caches.open(CACHE)).match(f.url);
    if (!r) throw new Error('missing');
    return r;
  }
  const bytes = async (f) => new Uint8Array(await (await read(f)).arrayBuffer());

  // 保存したファイルから onnxruntime-web を読み込む（1回だけ）
  function load() {
    runtime ??= (async () => {
      const blobUrl = async (f, type) => URL.createObjectURL(new Blob([await (await read(f)).arrayBuffer()], { type }));
      const src = await blobUrl(RUNTIME.script, 'text/javascript');
      if (typeof document === 'undefined') importScripts(src); // 別のスレッド（pc/glass-worker.js）
      else await new Promise((resolve, reject) => {
        const s = Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error('script')) });
        document.head.append(s);
      });
      const ort = self.ort;
      if (!ort) throw new Error('ort');
      ort.env.logLevel = 'error'; // 推論の割り当ての注意（警告）は出さない
      ort.env.wasm.numThreads = 1; // 別のスレッドには、ページを cross-origin isolated にする設定が要る
      ort.env.wasm.wasmPaths = { mjs: await blobUrl(RUNTIME.mjs, 'text/javascript') };
      ort.env.wasm.wasmBinary = await (await read(RUNTIME.wasm)).arrayBuffer();
      return ort;
    })().catch((e) => { runtime = null; throw e; });
    return runtime;
  }

  // 使う動かし方の順（WebGPU があれば先に試す）
  const backends = () => ('gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm']);

  return { RUNTIME, register, ready, missing, download, bytes, load, backends };
})();

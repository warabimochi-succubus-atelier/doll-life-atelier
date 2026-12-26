// 窓のガラスを「枠で囲む」で選ぶモデル：ファイルと推論。計算は js/glass.js、ファイルの取り込みと推論の道具は js/ml-files.js
//
// モデル：Hugging Face の moonbox-dev/MobileSAM-ONNX（Apache-2.0。MobileSAM を第三者が ONNX にしたもの）の 16ビット版（版を固定したアドレス。CLAUDE.md の方針の例外）
// 推論は CPU（WebAssembly）で、別のスレッド（pc/glass-worker.js）で動かす。写真を調べる約6秒の間も、画面が止まらないように。
// WebGPU は使わない：Intel の内蔵 GPU で写真の特徴の値が狂い、何も選ばれなかった（prototypes/glass-pick/README.md）
const GlassModel = (() => {
  const BASE = 'https://huggingface.co/moonbox-dev/MobileSAM-ONNX/resolve/b9c04f7aa9855152521728def8ac956f8746ed03/fp16/';
  const ENCODER = { url: `${BASE}encoder.onnx`, size: 14073062, sha256: '69e5ab89f4aa8b10350e147dc33f3b280b6dcac1c9791cf315b818ecf2c984a3' };
  const DECODER = { url: `${BASE}decoder.onnx`, size: 16497093, sha256: '6d0602745ee8f93e8c57d9f660d824fbfec1cfd600b9ee8a060638e076feb266' };
  const EDGE = 1024; // モデルに入れる写真の長辺。窓のマスク（js/mask.js）と同じなので、点の座標をそのまま渡せる
  const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
  MlFiles.register(ENCODER, DECODER);

  const ready = () => MlFiles.ready([ENCODER, DECODER]);
  const missing = () => MlFiles.missing([ENCODER, DECODER]); // まだ取っていない大きさ（バイト）
  const download = (onProgress) => MlFiles.download([ENCODER, DECODER], onProgress);

  // モデルに入れる数にする。余り（右か下）は 0
  function tensor(rgba, w, h) {
    const out = new Float32Array(3 * EDGE * EDGE);
    for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(c * EDGE + y) * EDGE + x] = (rgba[(y * w + x) * 4 + c] - MEAN[c]) / STD[c];
    return out;
  }

  // 1枚の写真（rgba。長辺 1024）を調べるスレッドを開く。戻り値：{ ready（調べ終わる Promise）, ask({ points, labels }) → 選んだ範囲（0・1）, close() }
  function open(rgba, width, height) {
    const worker = new Worker(`pc/glass-worker.js?v=${APP_VERSION}`), waits = new Map();
    let last = 0;
    const fail = (e) => { for (const { reject } of waits.values()) reject(e); waits.clear(); };
    const call = (message) => new Promise((resolve, reject) => { waits.set(++last, { resolve, reject }); worker.postMessage({ id: last, ...message }); });
    worker.onmessage = ({ data: { id, error, value } }) => {
      const w = waits.get(id);
      waits.delete(id);
      if (error) w?.reject(new Error(error)); else w?.resolve(value);
    };
    worker.onerror = (e) => fail(new Error(e.message || 'worker'));
    return {
      ready: call({ look: { rgba, width, height } }),
      ask: ({ points, labels }) => call({ ask: { points, labels } }),
      close() { worker.terminate(); fail(new Error('closed')); },
    };
  }

  return { ENCODER, DECODER, EDGE, tensor, ready, missing, download, open };
})();

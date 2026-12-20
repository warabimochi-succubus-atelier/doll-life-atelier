// 機械学習での切り抜きの計算：モデルの一覧、モデルへの入力、出力から不透明さを作る。画面（DOM）に依存しない。
// ファイルの取り込みと推論は js/cutout-model.js。決まりは SPECIFICATION.md の「機械学習での切り抜き（案）」
//
// モデルを足すときは MODELS に1つ加える。ファイルは版を固定したアドレスから取り、SHA-256 を確かめる（CLAUDE.md の方針の例外）。
// ライセンスは、コードと重みの両方を取り入れる前に配布元で確かめる。試した結果は prototypes/ml-cutout/README.md
const Cutout = (() => {
  // runs：動く所。'browser' は PC のブラウザ（onnxruntime-web）、'electron' は Electron の外側（onnxruntime-node）だけで動く
  // input：モデルへ入れる大きさ（縦横比は変えて縮める。モデルの使い方の例と同じ）。norm：正規化。output：出力の扱い。
  // gpu：Electron の外側で GPU（DirectML）を使うか（使えないモデルは CPU で動かす。prototypes/dml-check/README.md）
  const MODELS = [
    {
      id: 'ben2', label: 'BEN2', license: 'MIT', runs: 'browser',
      // onnx-community/BEN2-ONNX の 16ビット版（219MB）。GitHub のリリース ml-files-1 に ben2-model_fp16.onnx の名前で保管してある
      file: { url: 'https://huggingface.co/onnx-community/BEN2-ONNX/resolve/c552aa82688edce09f0ac9d2e31ad53d9d629010/onnx/model_fp16.onnx', size: 219121675, sha256: 'dfdc25f421f32a0d1268e0f2ff2153d340e8f1d52d3dd16f5dc33c1ce85cedf1' },
      input: { width: 1024, height: 1024 }, norm: 'imagenet', output: 'prob', gpu: true,
    },
    {
      id: 'birefnet-lite', label: 'BiRefNet_lite', license: 'MIT', runs: 'electron',
      // onnx-community/BiRefNet_lite-ONNX の 16ビット版（115MB）。ブラウザでは WebAssembly の 4GB に入りきらず動かない。
      // DirectML では GPU が止まる PC があった（Intel Iris Xe）ので、CPU で動かす。GitHub のリリース ml-files-1 に birefnet_lite-model_fp16.onnx の名前で保管してある
      file: { url: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model_fp16.onnx', size: 114538221, sha256: 'd39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402' },
      input: { width: 1024, height: 1024 }, norm: 'imagenet', output: 'sigmoid', gpu: false,
    },
  ];
  const DEFAULT = 'ben2'; // 初めに選ぶモデル（Web のアプリと Electron。2026年12月20日に決めた）
  const NORMS = { imagenet: { mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] }, half: { mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5] } };

  // where（'browser' か 'electron'）で使えるモデル。Electron ではブラウザで動くモデルも使える
  const list = (where = 'browser') => MODELS.filter((m) => m.runs === 'browser' || m.runs === where);
  // 覚えておいたモデル id を、使えるモデルにする（使えなければ初めのモデル）
  function pick(id, where = 'browser') {
    const ms = list(where);
    return ms.find((m) => m.id === id) ?? ms.find((m) => m.id === DEFAULT) ?? ms[0] ?? null;
  }

  // RGBA の画素（model.input の大きさに縮めたもの）を、モデルの入力（[1, 3, 高さ, 幅]）にする
  function tensor(rgba, width, height, norm) {
    const { mean, std } = NORMS[norm], n = width * height, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[i * 4 + c] / 255 - mean[c]) / std[c];
    return out;
  }

  // モデルの出力を不透明さ（0〜255）にする。'prob' は 0〜1、'sigmoid' はロジット、'minmax' は最小と最大で 0〜1 に直す
  function alpha(values, output) {
    const out = new Uint8ClampedArray(values.length);
    let lo = 0, hi = 1;
    if (output === 'minmax') {
      lo = Infinity; hi = -Infinity;
      for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    const span = Math.max(hi - lo, 1e-6);
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      out[i] = Math.round(255 * (output === 'sigmoid' ? 1 / (1 + Math.exp(-v)) : (v - lo) / span)); // Uint8ClampedArray が 0〜255 に収める
    }
    return out;
  }

  // 16ビットの浮動小数点（モデルの入力の型が float16 のとき）。Uint16Array に詰める
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  function toHalf(a) {
    const h = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) {
      f32[0] = a[i];
      const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
      // 丸めは切り捨て（モデルの入力には十分）。小さすぎる数は 0、大きすぎる数は無限大
      h[i] = e <= 0 ? sign : e >= 31 ? sign | 0x7c00 : sign | (e << 10) | (m >>> 13);
    }
    return h;
  }
  // 出力が Uint16Array（16ビット）なら数に直す。ほかの型はそのまま
  function fromHalf(h) {
    if (!(h instanceof Uint16Array)) return h;
    const a = new Float32Array(h.length);
    for (let i = 0; i < h.length; i++) {
      const v = h[i], e = (v >> 10) & 31, m = v & 1023, sign = v & 0x8000 ? -1 : 1;
      a[i] = e === 0 ? sign * m * 2 ** -24 : e === 31 ? (m ? NaN : sign * Infinity) : sign * (1 + m / 1024) * 2 ** (e - 15);
    }
    return a;
  }

  return { MODELS, DEFAULT, list, pick, tensor, alpha, toHalf, fromHalf };
})();

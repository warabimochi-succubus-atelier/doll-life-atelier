// 背景の奥行き（機械学習の推定）の計算：モデルへの入力、出力のしまい方、距離に応じたぼかしの割合。画面（DOM）に依存しない。
// モデルは Depth Anything V2 Small（Apache-2.0）。出力は相対の視差（大きいほど近い）で、何 m かは分からないので、足元との比で使う。
// ファイルの取り込みと推論は js/depth-model.js
const Depth = (() => {
  const SIDE = 364; // 短い辺の大きさ（14 の倍数）。iPhone で 518 の約 3 倍速く、ぼかしでは見分けがつかなかった（prototypes/depth-check）
  const PATCH = 14;
  const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
  const FOOT = 3; // 足元の値は、まわり 7×7 の中央値で読む（草の穂などの細かい所に引っ張られないように）

  // モデルへ入れる大きさ。短い辺を SIDE にし、両辺を 14 の倍数にそろえる
  function inputSize(width, height) {
    const k = SIDE / Math.min(width, height);
    return { width: Math.max(PATCH, Math.round((width * k) / PATCH) * PATCH), height: Math.max(PATCH, Math.round((height * k) / PATCH) * PATCH) };
  }

  // RGBA の画素（inputSize の大きさに縮めたもの）を、モデルの入力（[1, 3, 高さ, 幅]。ImageNet の平均と標準偏差で正規化）にする
  function tensor(rgba, width, height) {
    const n = width * height, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
    return out;
  }

  // モデルの出力（視差）を、保存する形 { width, height, data（Uint16Array。最大を 65535 にした視差） } にする
  function pack(output, width, height) {
    let top = 0;
    for (let i = 0; i < width * height; i++) if (output[i] > top) top = output[i];
    const data = new Uint16Array(width * height);
    if (top > 0) for (let i = 0; i < data.length; i++) data[i] = Math.round((Math.max(0, output[i]) / top) * 65535);
    return { width, height, data };
  }

  // 奥行きでぼかせる構図か：アップは、足元が地面の上にないので使わない（背景の倍率や傾きは要らない）
  const ready = (part) => part !== 'up';

  // 足元の視差（背景の画素 foot を map の画素に直し、まわりの中央値）。写真の外か、0 なら null
  function footValue(map, foot, size) {
    const fx = Math.round((foot.x / size.width) * map.width - 0.5), fy = Math.round((foot.y / size.height) * map.height - 0.5);
    if (fx < 0 || fy < 0 || fx >= map.width || fy >= map.height) return null;
    const v = [];
    for (let y = Math.max(0, fy - FOOT); y <= Math.min(map.height - 1, fy + FOOT); y++) {
      for (let x = Math.max(0, fx - FOOT); x <= Math.min(map.width - 1, fx + FOOT); x++) v.push(map.data[y * map.width + x]);
    }
    v.sort((a, b) => a - b);
    const m = v[v.length >> 1];
    return m > 0 ? m : null;
  }

  // 足元が写真の下の外にあるとき（手前に寄せたとき）の視差：下の端の視差を、地面に沿って手前へ延ばす。視差は Camera.toward に比例する。
  // 背景の倍率や傾きが分からなければ、下の端の視差をそのまま使う
  function belowValue(map, foot, set) {
    const edge = { x: Math.min(set.width - 1, Math.max(0, foot.x)), y: set.height - 1 }, v = footValue(map, edge, set), r = Shot.resolve(set);
    if (v === null || !r.f || r.pitch === null) return v;
    const view = { width: set.width, height: set.height, f: r.f, pitch: r.pitch, roll: r.roll, slope: r.slope };
    const t = (p) => Camera.toward(Camera.ray(p, view), view), a = t(edge), b = t(foot);
    return a > 0 && b > a ? (v * b) / a : v;
  }

  // 奥行きでのぼかしの決め方。height は背景に置いたドールの高さ（背景の画素）、strength はスライダーの値。
  // 戻り値：{ sigma（無限遠のぼかしの標準偏差。背景の画素）, foot（足元の視差） }。使えないときは null
  function plan({ set, layout, height, map }, strength) {
    if (!map || !ready(layout.part)) return null;
    const foot = layout.foot.y >= set.height ? belowValue(map, layout.foot, set) : footValue(map, layout.foot, set);
    return foot === null ? null : { sigma: Finish.depthSigma(height, strength), foot };
  }

  // ぼかしの割合（0：足元と同じ距離〜1：無限遠）。視差 r を足元で 1 にして min(1, |1 − r|)。
  // 地面なら r は地面の式の s（Finish.depth）と同じになり、地面から立っている物も、その物の距離でぼける
  function ratio(map, foot) {
    const out = new Float32Array(map.data.length);
    for (let i = 0; i < out.length; i++) out[i] = Math.min(1, Math.abs(1 - map.data[i] / foot));
    return out;
  }

  // 段 k（1〜）のぼかした背景を、1つ前の段の上にどれだけ重ねるか（0〜255）。割合が段 k−1 と k の間なら、その間で直線的に変わる
  // （Finish.depthStops と同じ重ね方を、画素ごとの割合で決める）
  function stage(r, k) {
    const lo = Finish.DEPTH_LEVELS[k - 1], hi = Finish.DEPTH_LEVELS[k], out = new Uint8ClampedArray(r.length);
    for (let i = 0; i < r.length; i++) out[i] = ((r[i] - lo) / (hi - lo)) * 255;
    return out;
  }

  return { SIDE, inputSize, tensor, pack, ready, footValue, plan, ratio, stage };
})();

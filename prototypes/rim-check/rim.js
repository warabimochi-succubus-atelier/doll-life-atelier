// 光の縁（リムライト）の試作。切り抜きの形だけから、光の来る側の輪郭のすぐ内側に乗せる光を作る。本体のアプリには入れていない
const RimLight = (() => {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // 太さ（ドールの高さに対する標準偏差）：芯の細い光と、そのまわりの弱い光。TURN：輪郭の向きを測る幅（髪の細かい凹凸に引きずられないように広め）
  const CORE = 0.0028, SOFT = 0.011, TURN = 0.009, GRAIN = 0.006;

  // 逆光ほど強い（1）、真横で 0.65、順光に近づくと 0。z は Finish.lightVector（カメラの側が正）
  const facing = (z) => clamp(0.65 - z * (z > 0 ? 1.3 : 0.6), 0, 1);

  // 背景の明るい所の色（光の色）。明るい方から 3〜15% の平均を、いちばん強い成分が 255 になるように伸ばす。色は控えめ（半分）にする
  function lightColor(data) {
    const px = [];
    for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2]]);
    px.sort((a, b) => b[0] + b[1] + b[2] - a[0] - a[1] - a[2]);
    const part = px.slice(Math.floor(px.length * 0.03), Math.ceil(px.length * 0.15)), c = [0, 1, 2].map((k) => part.reduce((s, p) => s + p[k], 0) / part.length), max = Math.max(...c);
    return c.map((v) => 255 * (0.5 + (v / max) * 0.5));
  }

  // rgba：切り抜きの画素。height：ドールの高さ（同じ画素）。light：Finish.lightVector の戻り値か null
  // 戻り値：上に「スクリーン」で重ねる画像（RGBA の並び）。光の向きがないときと順光では null
  // own：光に髪や布の色を混ぜる割合（0〜1）。逆光の髪は光が透けて、自分の色で明るく光る
  function make(rgba, w, h, height, light, color, strength, own = 0) {
    const power = light ? facing(light.z) * strength : 0;
    if (!power) return null;
    const a = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = rgba[i * 4 + 3] / 255;
    const near = (k) => Finish.blur(a, w, h, 1, Math.max(0.6, height * k)), core = near(CORE), soft = near(SOFT), turn = near(TURN);
    // 髪や布の筋に沿わせる：まわりの平均より明るい所ほど強く光らせる
    const lum = new Float32Array(w * h), flat = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) { lum[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255; flat[i] = lum[i] * a[i]; }
    const mean = Finish.blur(flat, w, h, 1, height * GRAIN), cover = near(GRAIN);
    const side = Math.hypot(light.x, light.y) || 1, lx = light.x / side, ly = light.y / side, back = Math.max(0, -light.z);
    const out = new Uint8ClampedArray(rgba.length);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!a[i] || soft[i] > 0.995) continue;
        const gx = turn[i - 1] - turn[i + 1], gy = turn[i - w] - turn[i + w], len = Math.hypot(gx, gy);
        if (len < 1e-5) continue;
        // 輪郭の外向きと光の向きの合い方。逆光では反対側の輪郭にも少し回る
        const dot = (gx * lx + gy * ly) / len, on = clamp(dot * (1 - 0.35 * back) + 0.35 * back, 0, 1);
        const band = clamp((1 - core[i]) * 2, 0, 1) * 0.9 + clamp((1 - soft[i]) * 2, 0, 1) ** 2 * 0.5;
        const grain = clamp((lum[i] + 0.03) / (mean[i] / Math.max(0.05, cover[i]) + 0.03), 0.45, 1.6);
        const v = Math.min(1, on * band * power * grain * (0.7 + 0.3 * lum[i])) * a[i];
        const o = i * 4;
        const most = Math.max(rgba[o], rgba[o + 1], rgba[o + 2], 1);
        for (let k = 0; k < 3; k++) out[o + k] = color[k] * (1 - own + (own * rgba[o + k]) / most);
        out[o + 3] = v * 255;
      }
    }
    return out;
  }
  return { make, lightColor, facing };
})();

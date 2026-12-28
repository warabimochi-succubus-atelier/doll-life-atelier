// 切り抜きが、元の写真のどこにあったかを探す計算。画面（DOM）に依存しない。
// 写真アプリの切り抜きは余白を取って保存されるので、明るさを比べて、いちばん合う位置を求める（足元が写真の端で切れていないかを調べるため。pc/take-view.js）
const Align = (() => {
  const SAMPLES = 400; // 位置合わせで比べる切り抜きの画素の数

  const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // RGBA の並びから明るさの並び
  function gray(data) {
    const out = new Float32Array(data.length / 4);
    for (let i = 0; i < out.length; i++) out[i] = lum(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    return out;
  }

  // 平均して 1/f に縮める（端の余りは捨てる）
  function shrink(values, width, height, f) {
    const w = Math.floor(width / f), h = Math.floor(height / f), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += values[(y * f + j) * width + x * f + i];
        out[y * w + x] = s / (f * f);
      }
    }
    return { values: out, width: w, height: h };
  }

  // 切り抜き（明るさと不透明さ）が、元の写真（明るさ）のどこにあるかを探す。どちらも同じ縮尺。
  // 戻り値：{ x, y（切り抜きの左上の、元の写真での位置）, error（比べた画素の明るさの差の平均 0〜255） }。切り抜きが大きすぎれば null
  function find(orig, cut) {
    if (cut.width > orig.width || cut.height > orig.height) return null;
    // 比べる画素：不透明な所から、格子状に選ぶ（縁は元の背景の色が混ざるので、十分に不透明な所だけ）
    const pts = [], step = Math.max(1, Math.floor(Math.sqrt((cut.width * cut.height) / (SAMPLES * 4))));
    for (let y = 0; y < cut.height; y += step) for (let x = 0; x < cut.width; x += step) if (cut.alpha[y * cut.width + x] > 250) pts.push([x, y]);
    if (pts.length < 10) return null;
    const pick = pts.filter((_, i) => i % Math.ceil(pts.length / SAMPLES) === 0);
    const cost = (o, c, f, dx, dy, best) => {
      let s = 0;
      for (const [x, y] of pick) {
        const cx = Math.floor(x / f), cy = Math.floor(y / f);
        s += Math.abs(o.values[(dy + cy) * o.width + dx + cx] - c.values[cy * c.width + cx]);
        if (s >= best) return s;
      }
      return s;
    };
    // 粗く（1/f）全体を探してから、元の縮尺で周りを探す
    const f = Math.max(1, Math.min(8, Math.floor(Math.min(cut.width, cut.height) / 16)));
    const so = shrink(orig.values, orig.width, orig.height, f), sc = shrink(cut.values, cut.width, cut.height, f);
    const full = { values: orig.values, width: orig.width }, fc = { values: cut.values, width: cut.width };
    let best = Infinity, at = [0, 0];
    const coarse = pick.filter(([x, y]) => Math.floor(y / f) < sc.height && Math.floor(x / f) < sc.width); // 縮めたときに端で捨てた所は使わない
    const costCoarse = (dx, dy, b) => { let s = 0; for (const [x, y] of coarse) { s += Math.abs(so.values[(dy + Math.floor(y / f)) * so.width + dx + Math.floor(x / f)] - sc.values[Math.floor(y / f) * sc.width + Math.floor(x / f)]); if (s >= b) return s; } return s; };
    for (let dy = 0; dy <= so.height - sc.height; dy++) {
      for (let dx = 0; dx <= so.width - sc.width; dx++) {
        const s = costCoarse(dx, dy, best);
        if (s < best) { best = s; at = [dx * f, dy * f]; }
      }
    }
    best = Infinity;
    let fine = at;
    for (let dy = Math.max(0, at[1] - f - 1); dy <= Math.min(orig.height - cut.height, at[1] + f + 1); dy++) {
      for (let dx = Math.max(0, at[0] - f - 1); dx <= Math.min(orig.width - cut.width, at[0] + f + 1); dx++) {
        const s = cost(full, fc, 1, dx, dy, best);
        if (s < best) { best = s; fine = [dx, dy]; }
      }
    }
    return { x: fine[0], y: fine[1], error: best / pick.length };
  }

  return { gray, find };
})();

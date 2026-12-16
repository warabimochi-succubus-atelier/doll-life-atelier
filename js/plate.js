// 実写の影（クリーンプレート）の計算。画面（DOM）に依存しない。
// 三脚で固定して、ドールあり（ドール写真の元の写真）となし（クリーンプレート）の2枚を撮り、明るさの比から床に落ちた影を取り出す。
// 写真アプリの切り抜きは余白を取って保存されるので、切り抜きが元の写真のどこにあったか（ずれ）も、画素を比べて求める
const Plate = (() => {
  const LIMIT = 0.05; // これより薄い暗さは、写真の揺らぎとみなして捨てる
  const TINT = 0.2; // 赤・緑・青の暗くなり方の違いがこれを超える所は、影でなく物が動いた所とみなす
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
  function align(orig, cut) {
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

  // ドールありとなしの写真（RGBA。同じ大きさ）から、影の暗さ（0〜255）を取り出す。doll：ドールの所（0〜255。0 以外は使わない）
  function extract(withDoll, clean, width, height, doll = null) {
    const out = new Uint8ClampedArray(width * height);
    for (let i = 0, k = 0; i < out.length; i++, k += 4) {
      if (doll && doll[i]) continue;
      const r = (withDoll[k] + 4) / (clean[k] + 4), g = (withDoll[k + 1] + 4) / (clean[k + 1] + 4), b = (withDoll[k + 2] + 4) / (clean[k + 2] + 4);
      if (Math.max(r, g, b) - Math.min(r, g, b) > TINT) continue;
      const d = 1 - (r + g + b) / 3;
      if (d > LIMIT) out[i] = Math.round(((d - LIMIT) / (1 - LIMIT)) * 255);
    }
    return out;
  }

  // 暗さのある範囲（画素）。なければ null
  function bounds(dark, width, height, min = 8) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (dark[i] < min) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  // 2枚が三脚で同じ構図か：画素数が同じで、撮影情報の傾き（加速度）の差が小さい
  function sameFrame(a, b) {
    if (a.width !== b.width || a.height !== b.height) return false;
    const p = a.info?.accel, q = b.info?.accel;
    if (!p || !q) return true;
    const n = (v) => Math.hypot(...v), c = (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / (n(p) * n(q));
    return Math.acos(Math.min(1, c)) * (180 / Math.PI) < 1;
  }

  return { gray, shrink, align, extract, bounds, sameFrame };
})();

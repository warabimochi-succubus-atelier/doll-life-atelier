// 積もる雪の試作（本体とは別）。結果は README.md
// 塗った所は2枚のマスクに分ける：ground（地面。値 0.45 で「うっすら」、1 で「積もった」）と、dust（草・木・塀など、物の上）
const SnowCover = (() => {
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const hash = (x, y) => { let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(0, 1, x - xi), v = smooth(0, 1, y - yi);
    return (hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u) * (1 - v) + (hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u) * v;
  }
  // 1枚の値を箱でぼかす（2回）
  function blur(src, w, h, r) {
    let a = src, b = new Float32Array(src.length);
    if (r < 1) return Float32Array.from(src);
    for (let n = 0; n < 2; n++) {
      for (let y = 0; y < h; y++) {
        let s = 0;
        for (let x = -r; x <= r; x++) s += a[y * w + clamp(x, 0, w - 1)];
        for (let x = 0; x < w; x++) { b[y * w + x] = s / (2 * r + 1); s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)]; }
      }
      const c = new Float32Array(src.length);
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let y = -r; y <= r; y++) s += b[clamp(y, 0, h - 1) * w + x];
        for (let y = 0; y < h; y++) { c[y * w + x] = s / (2 * r + 1); s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
      }
      a = c;
    }
    return a;
  }

  // 雪の色：写真のいちばん明るい所（曇り空）に近い、わずかに青い白
  function snowColor(d) {
    const hist = new Uint32Array(256), n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) hist[Math.round(d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11)]++;
    let t = 255;
    for (let s = 0; t > 0 && s < n * 0.05; t--) s += hist[t];
    const v = clamp(t * 0.97, 150, 236);
    return [v * 0.982, v * 0.995, Math.min(255, v * 1.008)];
  }

  // bg：背景（ImageData）、ground・dust：マスク（0〜1、同じ大きさ）、place.horizon：地平線の高さ（割合）、depth：積もる厚さ（0〜100）
  function render(bg, { ground, dust }, place, { depth = 50 } = {}) {
    const { width: w, height: h, data: d } = bg, long = Math.max(w, h), hy = place.horizon * h, f = (26 / 43.27) * Math.hypot(w, h), n = w * h;
    const out = new Uint8ClampedArray(d), color = snowColor(d), thick = 0.012 + (depth / 100) * 0.06; // 厚さ（カメラの高さが1）
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) / 255;
    const u = long / 1600, fine = blur(lum, w, h, Math.round(2 * u)), form = blur(lum, w, h, Math.round(9 * u)), wide = blur(lum, w, h, Math.round(70 * u));

    // 地面の上の位置で決まる模様。遠くで1画素より細かくなる分は薄める
    const field = (x, y, cells, seed) => {
      const near = Math.max(1, y - hy), gx = (x - w / 2) / near, gy = f / near;
      let v = 0, all = 0;
      for (const [cell, a] of cells) {
        const px = Math.min(near * cell, (near * near * cell) / f), k = smooth(1, 4, px);
        v += a * (k ? (noise(gx / cell + seed, gy / cell + seed * 2) - 0.5) * k : 0);
        all += a;
      }
      return v / all + 0.5;
    };
    // 雪のある所 cover と、起伏 bump
    const cover = new Float32Array(n), rough = new Float32Array(n), bump = new Float32Array(n);
    const EDGE = [[0.5, 0.5], [0.16, 0.3], [0.05, 0.2]], BUMP = [[0.9, 0.6], [0.33, 0.3], [0.12, 0.07]];
    for (let y = Math.max(0, Math.ceil(hy)); y < h; y++) {
      for (let x = 0; x < w; x++) {
        // 塗った縁を、もこもこした形に崩す
        const wob = 5 * u + Math.min(16 * u, (y - hy) * 0.05), sx = clamp(Math.round(x + (noise(x / (22 * u), y / (12 * u)) - 0.5) * wob * 2), 0, w - 1), sy = clamp(Math.round(y + (noise(x / (16 * u) + 70, y / (16 * u)) - 0.5) * wob), 0, h - 1);
        const i = y * w + x, m = ground[sy * w + sx];
        if (m < 0.01) continue;
        const e = field(x, y, EDGE, 11), p = smooth(0.55, 0.95, m + (e - 0.5) * 0.5);
        // うっすら：まだらに積もる。地面の細かい凹凸で、明るい粒の上に先に見える
        const thin = smooth(0.32, 0.62, e + (lum[i] - fine[i]) * 1.6 + (m - 0.45) * 0.9) * smooth(0.06, 0.3, m) * 0.82;
        rough[i] = p;
        cover[i] = thin;
        bump[i] = field(x, y, BUMP, 31);
      }
    }
    const deep = blur(rough, w, h, Math.round(5 * u)); // 縁を丸くする
    const paint = (i, a, shade, cool) => {
      for (let c = 0; c < 3; c++) {
        const s = color[c] * shade * (c === 2 ? 1 + cool * 0.05 : 1 - cool * (c ? 0 : 0.045));
        out[i * 4 + c] += (s - out[i * 4 + c]) * a;
      }
    };
    for (let y = Math.max(0, Math.ceil(hy)); y < h; y++) {
      const near = y - hy, e = Math.round(near * thick);
      for (let x = 0; x < w; x++) {
        const i = y * w + x, j = Math.min(h - 1, y + e) * w + x, top = Math.max(cover[i] * (1 - deep[i]), smooth(0.35, 0.65, deep[j]) * Math.min(1, 0.82 + depth / 330)), raised = smooth(0.35, 0.65, deep[j]);
        const here = smooth(0.35, 0.65, deep[i]);
        // 雪の縁の手前の面（厚さ）と、その下の影
        if (e > 0 && here > raised) paint(i, here - raised, 0.7 + 0.12 * noise(x / (5 * u), y / (5 * u)), 1);
        else if (e > 0 && y - e >= 0) {
          const above = smooth(0.35, 0.65, deep[i - Math.ceil(e * 0.6) * w]) * (1 - Math.max(here, raised));
          if (above > 0) for (let c = 0; c < 3; c++) out[i * 4 + c] *= 1 - 0.35 * above;
        }
        if (top < 0.01) continue;
        // 起伏の陰影（空からの光）、下にある物の形（縁石など）、細かい粒
        const s = Math.max(1, Math.round(2 * u)), q = Math.min(n - 1, i + s * w), here2 = bump[i] > 0;
        // 地面の上の傾き（奥行き方向と左右）に直す。遠くは平らに見えるので弱める
        const calm = smooth(0.02, 0.5, near / f), slope = here2 && bump[q] ? 0.09 * Math.tanh(((((bump[i] - bump[q]) / s) * near * near) / f) * 0.9) * calm : 0;
        const side = here2 && x + s < w && bump[i + s] ? 0.05 * Math.tanh(((bump[i] - bump[i + s]) / s) * near * 0.7) * calm : 0;
        const shape = clamp((form[i] + 0.12) / (wide[i] + 0.12), 0.55, 1.35) ** 0.5, light = clamp((wide[i] + 0.2) / 0.62, 0.7, 1.1) ** 0.35;
        const grain = (hash(x, y) - 0.5) * 0.035 + (noise(x / (2.5 * u), y / (2.5 * u)) - 0.5) * 0.03;
        const shade = clamp((0.95 + slope + side + (bump[i] - 0.5) * 0.14 * (0.3 + calm)) * shape * light + grain, 0.5, 1.06);
        paint(i, top, shade, clamp((1 - shade) * 3));
      }
    }
    // 物の上：上を向いて明るい所（葉や穂の上側、塀の上）にだけ乗せる。1.5px 上がより暗ければ、上の縁とみなす
    if (dust) {
      const r = Math.max(1, Math.round(3 * u)), local = blur(lum, w, h, Math.round(14 * u)), some = depth / 100;
      for (let y = r; y < h - r; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x, m = dust[i];
          if (m < 0.02) continue;
          const lit = (lum[i] - local[i]) / (local[i] + 0.12), up = (fine[i] - fine[i + r * w]) / (local[i] + 0.12);
          const v = lit * 0.9 + up * 1.3 + (noise(x / (26 * u), y / (18 * u)) - 0.5) * 0.7 + (noise(x / (5 * u), y / (4 * u)) - 0.5) * 0.35;
          const a = smooth(0.42 - some * 0.5, 0.72 - some * 0.4, v) * smooth(0, 0.6, m) * 0.92;
          if (a > 0.01) paint(i, a, clamp(0.8 + lit * 0.25 + (hash(x, y) - 0.5) * 0.05, 0.6, 1), 0.5);
        }
      }
    }
    return { image: new ImageData(out, w, h), color, deep, thick, hy };
  }

  // ドールを置く。足は雪に沈む：列ごとの足の下の端から、雪の厚さの分だけ雪で隠す
  function place(c, cut, r, p, { sink = 0.7 } = {}) {
    const x = c.getContext('2d'), w = c.width, h = c.height, H = p.height * h, W = (H * cut.width) / cut.height, left = Math.round(p.x * w - W / 2), top = Math.round(p.y * h - H);
    const fy = Math.round(p.y * h), e = (fy - r.hy) * r.thick * sink;
    const layer = new OffscreenCanvas(w, h), y = layer.getContext('2d');
    y.imageSmoothingQuality = 'high';
    y.drawImage(cut, left, top, W, H);
    const dd = y.getImageData(0, 0, w, h), a = dd.data;
    const low = new Float32Array(w).fill(-1);
    for (let i = 0; i < w; i++) for (let j = Math.min(h - 1, fy + 4); j > fy - H * 0.09; j--) if (a[(j * w + i) * 4 + 3] > 127) { low[i] = j; break; }
    // 足元の影（青みのある、ぼけた影）：全体の淡い影と、足ごとの濃い影
    const shade = (cx, cy, rx, ry, a0) => {
      x.save();
      x.translate(cx, cy);
      x.scale(1, ry / rx);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, rx);
      for (let t = 0; t <= 1.001; t += 0.125) g.addColorStop(Math.min(1, t), `rgba(66,80,108,${a0 * (1 - t * t) ** 2})`);
      x.fillStyle = g;
      x.fillRect(-rx, -rx, rx * 2, rx * 2);
      x.restore();
    };
    shade(p.x * w, fy - H * 0.015, H * 0.3, H * 0.055, 0.3);
    for (let i = 0; i < w; i++) {
      if (low[i] < 0) continue;
      let t = i, b = 0;
      while (t < w && low[t] >= 0) b = Math.max(b, low[t++]);
      if (t - i > H * 0.012) shade((i + t) / 2, b - e * 0.75, (t - i) * 0.85, Math.max(3, (t - i) * 0.24), 0.5);
      i = t;
    }
    const soft = Math.max(1, H * 0.002);
    for (let i = 0; i < w; i++) {
      // まわり 3% の中でいちばん低い所を、その足の下の端とみなす
      let b = -1;
      for (let k = -Math.round(H * 0.02); k <= H * 0.02; k++) b = Math.max(b, low[i + k] ?? -1);
      if (b < 0) continue;
      const line = b - e * (0.85 + 0.3 * noise(i / (H * 0.025), 3));
      for (let j = Math.max(0, Math.floor(line - H * 0.03)); j <= b + 6 && j < h; j++) {
        const o = (j * w + i) * 4, k = smooth(line - soft, line + soft, j) * r.deep[Math.min(h - 1, b) * w + i];
        // 雪に触れる手前は、足が少し陰る
        if (j < line) for (let c2 = 0; c2 < 3; c2++) a[o + c2] *= 1 - 0.18 * smooth(line - H * 0.03, line, j);
        a[o + 3] *= 1 - k;
      }
    }
    y.putImageData(dd, 0, 0);
    x.drawImage(layer, 0, 0);
  }
  return { render, place, blur };
})();

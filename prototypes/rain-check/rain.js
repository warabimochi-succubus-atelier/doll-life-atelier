// 雨の演出の試作：降る雨・濡れた地面（映り込み）・曇りガラスの水滴を、素材の画像を使わずに計算で描く
const Rain = (() => {
  const LONG = 1200;
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  // 種の決まった乱数（同じ設定なら、いつも同じ雨になる）
  const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const hash = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(0, 1, x - xi), v = smooth(0, 1, y - yi);
    return (hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u) * (1 - v) + (hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u) * v;
  }
  const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.15;
  const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height);

  function blurred(src, px, stretch = 1) {
    const k = 0.25, a = canvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round((src.height * k) / stretch))), x = a.getContext('2d');
    // 端の外は透明なので、そのままぼかすと端が暗くなる。先に、少し大きく描いて埋めておく
    const m = Math.ceil(px * k * 3);
    x.filter = `blur(${px * k}px)`;
    x.drawImage(src, -m, -m, a.width + m * 2, a.height + m * 2);
    x.drawImage(src, 0, 0, a.width, a.height);
    const b = canvas(src.width, src.height), y = b.getContext('2d');
    y.imageSmoothingQuality = 'high';
    y.drawImage(a, 0, 0, b.width, b.height);
    return b;
  }

  // 地面らしさ（0〜1）。奥行きがあれば、足元の下の地面に当てはめた平面からのずれで決める（視差は地面なら画面の上で平面になる）
  function groundMask(depth, W, H, place) {
    const out = new Float32Array(W * H), h = place.horizon * H;
    let plane = null, d = null;
    if (depth) {
      const c = canvas(W, H); c.getContext('2d').drawImage(depth, 0, 0, W, H); d = pixels(c).data;
      const pts = [];
      for (let y = Math.round(h + H * 0.08); y < H - 4; y += 9) for (let x = Math.round(W * 0.3); x < W * 0.7; x += 9) pts.push([x / W, y / H, d[(y * W + x) * 4] / 255]);
      let use = pts;
      for (let i = 0; i < 4; i++) {
        plane = fitPlane(use);
        use = pts.filter(([x, y, v]) => Math.abs(plane[0] * x + plane[1] * y + plane[2] - v) < 0.05);
      }
    }
    for (let y = Math.ceil(h); y < H; y++) for (let x = 0; x < W; x++) {
      let g = smooth(0.005, 0.04, (y - h) / H);
      if (plane) {
        const p = plane[0] * x / W + plane[1] * y / H + plane[2], v = d[(y * W + x) * 4] / 255;
        g *= 1 - smooth(0.06, 0.13, Math.abs(v - p));
      }
      out[y * W + x] = g;
    }
    return out;
  }
  function fitPlane(p) {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (const [x, y, v] of p) { const r = [x, y, 1]; for (let i = 0; i < 3; i++) { b[i] += r[i] * v; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; } }
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(A);
    return [0, 1, 2].map((k) => det(A.map((r, i) => r.map((v, j) => (j === k ? b[i] : v)))) / D);
  }

  // 濡れた地面：暗く、色を濃くし、逆さの景色（背景は地平線、ドールは足元で折り返す）を映す。水たまりはくっきり、ほかは縦に流れてぼける
  function wetGround(base, doll, at, place, ground, { wet, puddle }) {
    const W = base.width, H = base.height, h = place.horizon * H, foot = place.y * H;
    const mirror = canvas(W, H), m = mirror.getContext('2d');
    m.setTransform(1, 0, 0, -1, 0, 2 * h); m.drawImage(base, 0, 0);
    // 折り返しの外（写真の上端より上）は、いちばん上の空の色で続ける
    if (2 * h < H) { m.setTransform(1, 0, 0, 1, 0, 0); m.drawImage(base, 0, 0, W, 2, 0, Math.floor(2 * h) - 1, W, H - 2 * h + 2); }
    m.setTransform(1, 0, 0, -1, 0, 2 * foot);
    m.drawImage(doll, at.x, at.y, at.width, at.height);
    const sharp = pixels(blurred(mirror, 3)).data, rough = pixels(blurred(mirror, 26, 3)).data;
    const c = canvas(W, H), x = c.getContext('2d'); x.drawImage(base, 0, 0);
    const img = x.getImageData(0, 0, W, H), o = img.data;
    for (let py = Math.ceil(h); py < H; py++) {
      const v = (py - h) / H, z = 0.35 / Math.max(v, 0.01), cos = v / Math.hypot(v, 0.72), fresnel = 0.05 + 0.95 * (1 - cos) ** 3;
      for (let px = 0; px < W; px++) {
        const i = py * W + px, g = ground[i];
        if (!g) continue;
        const gx = ((px / W - 0.5) * 0.75) * z / 0.35 * 1.6, gy = z * 1.6;
        const near = Math.exp(-(((px / W - place.x) / 0.3) ** 2 + ((py - foot - H * 0.03) / (H * 0.075)) ** 2)); // 足元には水たまりを置く（ドールが映るように）
        const n = fbm(gx * 1.5 + 11, gy * 1.5 + 5) + 0.6 * near, lim = 0.72 - puddle * 0.4, pud = puddle ? smooth(lim, lim + 0.07, n) : 0;
        const wave = (noise(gx * 38, gy * 38) - 0.5) * 5 * clamp(v * 3), j = (clamp(Math.round(py + wave), 0, H - 1) * W + clamp(Math.round(px + wave * 0.6), 0, W - 1)) * 4, k = i * 4;
        const lum = o[k] * 0.3 + o[k + 1] * 0.59 + o[k + 2] * 0.11, dark = 1 - 0.42 * wet - 0.2 * pud, f = clamp((fresnel * (0.55 + 1.0 * pud) + 0.3 * pud) * wet, 0, 0.88);
        for (let q = 0; q < 3; q++) {
          const wetColor = clamp((lum + (o[k + q] - lum) * 1.35) * dark, 0, 255), r = rough[k + q] * (1 - pud) + sharp[j + q] * pud;
          o[k + q] += (wetColor * (1 - f) + r * f - o[k + q]) * g;
        }
      }
    }
    x.putImageData(img, 0, 0);
    return c;
  }

  // 雨の筋。層ごとに、数・長さ・太さ・濃さを変える（近い筋ほど長く、太く、ぼける）
  const LAYERS = {
    far: { n: 3000, len: 0.02, w: 1, a: 0.26, blur: 0 }, mid: { n: 800, len: 0.055, w: 1.7, a: 0.36, blur: 0.4 }, near: { n: 46, len: 0.16, w: 4.5, a: 0.3, blur: 2 },
  };
  function streaks(W, H, name, amount, angle, seed) {
    const l = LAYERS[name], c = canvas(W, H), x = c.getContext('2d'), r = random(seed), s = H / 1200;
    if (l.blur) x.filter = `blur(${l.blur * s}px)`;
    x.lineCap = 'round';
    for (let i = 0; i < l.n * amount; i++) {
      const len = l.len * H * (0.6 + r() * 0.8), a = angle + (r() - 0.5) * 0.05, px = (r() * 1.3 - 0.15) * W, py = (r() * 1.2 - 0.1) * H, dx = Math.sin(a) * len, dy = Math.cos(a) * len;
      const g = x.createLinearGradient(px, py, px + dx, py + dy), al = l.a * (0.5 + r() * 0.7);
      g.addColorStop(0, 'rgba(232,238,244,0)'); g.addColorStop(0.6, `rgba(232,238,244,${al})`); g.addColorStop(1, `rgba(245,248,252,${al * 0.7})`);
      x.strokeStyle = g; x.lineWidth = l.w * s * (0.7 + r() * 0.6);
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + dx, py + dy); x.stroke();
    }
    return c;
  }
  // 遠いほど白くかすむ
  function haze(x, W, H, place, amount) {
    const h = place.horizon * H, g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(200,207,214,${0.3 * amount})`); g.addColorStop(place.horizon, `rgba(200,207,214,${0.42 * amount})`); g.addColorStop(Math.min(1, place.horizon + 0.35), 'rgba(200,207,214,0)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  }
  // 地面に当たるしぶき
  function splashes(x, W, H, place, ground, amount, seed) {
    const r = random(seed), h = place.horizon * H;
    for (let i = 0; i < 420 * amount; i++) {
      const px = r() * W, py = h + (H - h) * (0.08 + 0.92 * Math.sqrt(r())), v = (py - h) / H;
      if (ground[Math.round(clamp(py, 0, H - 1)) * W + Math.round(clamp(px, 0, W - 1))] < 0.6) continue;
      const s = (3 + r() * 6) * v * 1.8 * (H / 1200);
      x.strokeStyle = `rgba(240,244,248,${0.1 + r() * 0.12})`; x.lineWidth = Math.max(0.5, s * 0.12);
      x.beginPath(); x.ellipse(px, py, s * 1.3, s * 0.35, 0, 0, Math.PI * 2); x.stroke();
      x.fillStyle = `rgba(245,248,252,${0.25 + r() * 0.3})`;
      for (let k = 0; k < 3; k++) { x.beginPath(); x.arc(px + (r() - 0.5) * s * 1.6, py - r() * s * 1.3, Math.max(0.4, s * 0.09), 0, 7); x.fill(); }
    }
  }

  // 曇りガラス越し：全体をぼかして白く曇らせ、水滴の中だけ、逆さで縮んだ景色をくっきり見せる。流れた跡は曇りがとれる
  function glass(src, amount, seed, fog = 1) {
    const W = src.width, H = src.height, s = H / 1200, soft = blurred(src, (4 + 10 * fog) * s), sx = soft.getContext('2d');
    const clear = pixels(blurred(src, 3 * s)).data, r = random(seed);
    sx.fillStyle = `rgba(214,221,227,${0.08 + 0.18 * fog})`; sx.fillRect(0, 0, W, H);
    const img = sx.getImageData(0, 0, W, H), o = img.data, S = pixels(src).data, drops = [];
    for (let i = 0; i < 26 * amount; i++) {
      const R = (9 + r() * 11) * s, x = r() * W, y = (0.12 + r() * 0.85) * H, len = (0.08 + r() * 0.4) * H;
      let tx = x;
      for (let t = 0; t < len; t += 1) { // 流れた跡
        tx += Math.sin(t / 37 + i) * 0.12;
        const w = R * (0.75 - 0.35 * t / len), py = Math.round(y - t); if (py < 0) break;
        for (let q = -Math.ceil(w); q <= w; q++) { const px = Math.round(tx + q); if (px < 0 || px >= W) continue; const k = (py * W + px) * 4, a = (1 - smooth(0.6, 1, Math.abs(q) / w)) * 0.8 * (1 - t / len * 0.6); for (let c = 0; c < 3; c++) o[k + c] += (clear[k + c] - o[k + c]) * a; }
        if (r() < 0.012) drops.push([tx + (r() - 0.5) * w, y - t, (1.5 + r() * 3.5) * s]);
      }
      drops.push([x, y, R]);
    }
    for (let i = 0; i < 1500 * amount; i++) drops.push([r() * W, r() * H, (1 + r() ** 5 * 11) * s]);
    for (const [cx, cy, R] of drops) {
      const wob = r() * 6, ry = R * (1.05 + r() * 0.25);
      for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(H - 1, cy + ry); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(W - 1, cx + R); x++) {
        const u = (x - cx) / R, v = (y - cy) / ry, d = Math.hypot(u, v) * (1 + 0.07 * Math.sin(3 * Math.atan2(v, u) + wob));
        if (d >= 1) continue;
        const reach = 60 * s + R * 7, bend = d * d * 0.6 + 0.4;
        const qx = clamp(Math.round(cx - u * reach * bend), 0, W - 1), qy = clamp(Math.round(cy - v * reach * bend), 0, H - 1), j = (qy * W + qx) * 4, k = (y * W + x) * 4;
        const edge = 1 - 0.45 * smooth(0.72, 1, d) * (v < 0.2 ? 1 : 0.35), hi = 70 * smooth(0.32, 0, Math.hypot(u + 0.35, v + 0.4)), a = 1 - smooth(0.88, 1, d);
        for (let c = 0; c < 3; c++) o[k + c] += (clamp(S[j + c] * edge + hi, 0, 255) - o[k + c]) * a;
      }
    }
    sx.putImageData(img, 0, 0);
    return soft;
  }

  function render({ bg, cut, depth }, place, { fall = 0, wet = 0, puddle = 0, glass: g = 0, fog = 1, inside = false, angle = 0.12, seed = 7 } = {}) {
    const k = LONG / Math.max(bg.width, bg.height), W = Math.round(bg.width * k), H = Math.round(bg.height * k);
    const dh = place.height * H, dw = dh * cut.width / cut.height, at = { x: place.x * W - dw / 2, y: place.y * H - dh, width: dw, height: dh };
    const ground = wet || fall ? groundMask(depth, W, H, place) : null;
    let c = canvas(W, H), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(bg, 0, 0, W, H);
    const doll = canvas(Math.round(dw), Math.round(dh)); doll.getContext('2d').drawImage(cut, 0, 0, doll.width, doll.height);
    if (wet) { c = wetGround(c, doll, at, place, ground, { wet, puddle }); x = c.getContext('2d'); }
    if (fall) { haze(x, W, H, place, fall); x.drawImage(streaks(W, H, 'far', fall, angle, seed), 0, 0); splashes(x, W, H, place, ground, fall, seed + 3); }
    // inside：ドールは窓の内側にいて、背景だけがガラス越しに見える
    if (inside) { const w = glass(c, g, seed, fog); w.getContext('2d').drawImage(doll, at.x, at.y); return w; }
    x.save(); x.filter = fall ? 'brightness(.94) saturate(.92)' : 'none'; x.drawImage(doll, at.x, at.y); x.restore();
    if (fall) for (const [i, l] of ['mid', 'near'].entries()) x.drawImage(streaks(W, H, l, fall, angle, seed + 1 + i), 0, 0);
    return g ? glass(c, g, seed, fog) : c;
  }
  return { render, groundMask, LAYERS };
})();

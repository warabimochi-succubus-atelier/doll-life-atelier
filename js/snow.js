// 積もる雪（演出）の計算：地面に積もった雪、木や草に乗った雪、雪に沈む足。画面（DOM）に依存しない。描画は js/layers.js（SPECIFICATION.md「積もる雪」）。
// 塗った所は2枚のマスクに持つ：take.snow（地面。値で「うっすら」と「積もった」を分ける）と take.dust（木・草など、物の上）。どちらも Mask.createSingle の形
const Snow = (() => {
  const LEVEL = { thin: 0.45, deep: 1, dust: 1 }; // 塗り方ごとの、マスクに塗る強さ
  const THICK = [0.012, 0.06]; // 積もった雪の厚さ（カメラの高さが1）。積もる量 0 のときと、100 で増える分
  const EDGE = [[0.5, 0.5], [0.16, 0.3], [0.05, 0.2]]; // まだらの模様：[地面の上の大きさ（カメラの高さが1）, 強さ]
  const BUMP = [[0.9, 0.6], [0.33, 0.3], [0.12, 0.07]]; // 起伏の模様
  const WARP = [[0.45, 0.3], [0.13, 0.12]]; // 塗った縁を崩す模様：[地面の上の大きさ, ずらす幅（どちらもカメラの高さが1）]
  const MARGIN = 0.05; // 崩した縁がはみ出す分の余白（写真の長辺に対する割合）
  const TAPER = 0.4; // 縁での雪の厚さ（全体の厚さに対する割合。縁に向かって薄くなる）
  const SINK = 0.7; // 足が沈む深さ（雪の厚さに対する割合）
  const MAX_SINK = 0.05; // 足が沈む深さの上限（ドールの高さに対する割合）
  const SHADE = [66, 80, 108]; // 雪の縁の下に落ちる影の色
  // pile：積もる量（厚さと、まだらに積もる広さ）。0 なら積もらせない
  const NONE = { pile: 50 };
  const pick = (v) => ({ pile: v.pile ?? NONE.pile });

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const hash = (x, y) => { let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), p = x - xi, q = y - yi, u = p * p * (3 - 2 * p), v = q * q * (3 - 2 * q);
    return (hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u) * (1 - v) + (hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u) * v;
  }

  // 1枚の値を箱で2回ぼかす（縁の外は、縁の値が続くとみなす）
  function blur(src, w, h, radius) {
    const r = Math.min(Math.round(radius), Math.max(w, h));
    if (r < 1) return Float32Array.from(src);
    const size = 2 * r + 1, b = new Float32Array(src.length), a = Float32Array.from(src);
    for (let n = 0; n < 2; n++) {
      for (let y = 0; y < h; y++) {
        const o = y * w;
        let s = 0;
        for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, w - 1)];
        for (let x = 0; x < w; x++) { b[o + x] = s / size; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
      }
      // 縦は、列ごとの合計を持って行の順に進める（列の順に読むと遅い）
      const sums = new Float64Array(w);
      for (let y = -r; y <= r; y++) { const o = clamp(y, 0, h - 1) * w; for (let x = 0; x < w; x++) sums[x] += b[o + x]; }
      for (let y = 0; y < h; y++) {
        const o = y * w, add = Math.min(h - 1, y + r + 1) * w, drop = Math.max(0, y - r) * w;
        for (let x = 0; x < w; x++) { a[o + x] = sums[x] / size; sums[x] += b[add + x] - b[drop + x]; }
      }
    }
    return a;
  }

  // 雪の色 [r, g, b]：写真のいちばん明るい所（空）の明るさの、わずかに青い白。夕方の空の色も少し移す
  function color(rgba) {
    const hist = new Uint32Array(256), n = rgba.length / 4, sum = [0, 0, 0], lum = (i) => Math.round(rgba[i] * 0.3 + rgba[i + 1] * 0.59 + rgba[i + 2] * 0.11);
    for (let i = 0; i < rgba.length; i += 4) hist[lum(i)]++;
    let t = 255;
    for (let s = hist[255]; t > 0 && s < n * 0.05; ) s += hist[--t];
    for (let i = 0; i < rgba.length; i += 4) if (lum(i) >= t) for (let c = 0; c < 3; c++) sum[c] += rgba[i + c];
    const v = clamp(t * 0.97, 60, 236), mean = (sum[0] * 0.3 + sum[1] * 0.59 + sum[2] * 0.11) || 1;
    return [0.982, 0.995, 1.008].map((k, c) => Math.min(255, v * k * (1 + 0.35 * clamp(sum[c] / mean - 1, -0.4, 0.4))));
  }

  // 塗った所の範囲（写真を width × height に縮めた画像の画素）。どちらのマスクにも塗っていなければ null
  function area(masks, width, height) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const m of masks) {
      const b = m && Mask.bounds(m);
      if (!b) continue;
      left = Math.min(left, b.x / m.width); right = Math.max(right, (b.x + b.width) / m.width);
      top = Math.min(top, b.y / m.height); bottom = Math.max(bottom, (b.y + b.height) / m.height);
    }
    if (left === Infinity) return null;
    const e = MARGIN * Math.max(width, height), x = Math.max(0, Math.floor(left * width - e)), y = Math.max(0, Math.floor(top * height - e));
    return { x, y, width: Math.min(width, Math.ceil(right * width + e)) - x, height: Math.min(height, Math.ceil(bottom * height + e)) - y };
  }

  // マスクの値（0〜1）を、縮めた画像の位置で読む関数
  function reader(m, width, height) {
    if (!m) return null;
    const kx = m.width / width, ky = m.height / height;
    return (px, py) => {
      const x = clamp((px + 0.5) * kx - 0.5, 0, m.width - 1), y = clamp((py + 0.5) * ky - 0.5, 0, m.height - 1), x0 = x | 0, y0 = y | 0, u = x - x0, v = y - y0;
      const x1 = Math.min(m.width - 1, x0 + 1), a = y0 * m.width, b = Math.min(m.height - 1, y0 + 1) * m.width;
      return ((m.data[a + x0] * (1 - u) + m.data[a + x1] * u) * (1 - v) + (m.data[b + x0] * (1 - u) + m.data[b + x1] * u) * v) / 255;
    };
  }

  // 地面の上の長さを、写真の中の大きさに直す。view は背景のカメラ（Finish.backdrop）、k は写真を縮めた割合の逆数（元の画素 ÷ 縮めた画素）。
  // 戻り値の関数は、縮めた画素の位置の { near（横に1の長さの画素数。カメラの高さが1。0 以下なら地面の地平線より上）, right, forward（視線） } を to に入れる
  function ground(view, k) {
    const ray = (x, y) => { const q = Camera.ray({ x: (x + 0.5) * k, y: (y + 0.5) * k }, view); return [q.right / k, q.forward / k, Camera.toward(q, view) / k]; };
    // 視線は写真の中の位置の一次式なので、3点の視線から足し算で求める
    const o = ray(0, 0), px = ray(1, 0).map((v, i) => v - o[i]), py = ray(0, 1).map((v, i) => v - o[i]);
    return (x, y, to) => { to.right = o[0] + px[0] * x + py[0] * y; to.forward = o[1] + px[1] * x + py[1] * y; to.near = o[2] + px[2] * x + py[2] * y; return to; };
  }
  // 雪の厚さ（写真の中の、上への画素数）。真下を見るほど厚さは見えない
  const raised = (g, pile) => g.near * (THICK[0] + (pile / 100) * THICK[1]) * (g.forward / Math.hypot(g.forward, g.near));

  // 積もった雪の画像を作る。
  // bg：写真を width × height に縮めた RGBA、snow・dust：マスク（なければ null）、view：背景のカメラ、area：作る範囲（area の戻り値）、v：{ pile }
  // 戻り値：{ data（範囲の大きさの RGBA。背景に重ねる）, deep（地面を隠す雪のある割合。0〜255） }
  function layer({ bg, snow, dust, view, width, height, area: a }, { pile }) {
    const w = a.width, h = a.height, n = w * h, u = Math.max(width, height) / 1600, out = new Float32Array(n * 4), [cr, cg, cb] = color(bg);
    const lum = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((y + a.y) * width + x + a.x) * 4; lum[y * w + x] = (bg[s] * 0.3 + bg[s + 1] * 0.59 + bg[s + 2] * 0.11) / 255; }
    const fine = blur(lum, w, h, 2 * u);
    // 色 (r, g, b) を不透明さ q で重ねる
    const over = (i, r, g, b, q) => {
      const o = i * 4, keep = out[o + 3] * (1 - q), all = q + keep;
      out[o] = (r * q + out[o] * keep) / all; out[o + 1] = (g * q + out[o + 1] * keep) / all; out[o + 2] = (b * q + out[o + 2] * keep) / all; out[o + 3] = all;
    };
    // 雪を、明るさ shade・青み cool で重ねる
    const paint = (i, q, shade, cool) => over(i, cr * shade * (1 - cool * 0.045), cg * shade, cb * shade * (1 + cool * 0.05), q);
    const deep = snow ? cover() : new Float32Array(n);
    if (dust) dusting();
    const data = new Uint8ClampedArray(n * 4), level = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const o = i * 4; data[o] = out[o]; data[o + 1] = out[o + 1]; data[o + 2] = out[o + 2]; data[o + 3] = out[o + 3] * 255; level[i] = deep[i] * 255; }
    return { data, deep: level };

    // 地面の雪
    function cover() {
      const at = reader(snow, width, height), locate = ground(view, view.width / width), g = { right: 0, forward: 0, near: 0 };
      const form = blur(lum, w, h, 9 * u), wide = blur(lum, w, h, 70 * u), rough = new Float32Array(n), thin = new Float32Array(n), bump = new Float32Array(n), patch = new Float32Array(n), limit = MARGIN * Math.max(width, height);
      // 地面の上の位置で決まる模様。遠くで1画素より細かくなる分は薄める
      const field = (cells, seed) => {
        const gx = g.right / g.near, gy = g.forward / g.near, along = (g.near * g.near) / Math.hypot(g.forward, g.near);
        let v = 0, all = 0;
        for (const [cell, s] of cells) {
          const k = smooth(1, 4, along * cell);
          if (k) v += s * (noise(gx / cell + seed, gy / cell + seed * 2) - 0.5) * k;
          all += s;
        }
        return v / all + 0.5;
      };
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const px = x + a.x, py = y + a.y;
          locate(px, py, g);
          if (g.near <= 1) continue;
          // 塗った縁を、地面の上の大きな模様でずらしてから、少しだけもこもこさせる（ブラシの形が残らないように）
          const gx = g.right / g.near, gy = g.forward / g.near, flat = g.near / Math.hypot(g.forward, g.near), wob = 6 * u;
          let sx = (noise(px / (22 * u), py / (12 * u)) - 0.5) * wob, sy = (noise(px / (16 * u) + 70, py / (16 * u)) - 0.5) * wob;
          for (const [cell, reach] of WARP) {
            const d = Math.min(reach * g.near, limit);
            sx += (noise(gx / cell + 5, gy / cell + 60) - 0.5) * d;
            sy += (noise(gx / cell + 90, gy / cell + 33) - 0.5) * d * flat;
          }
          const m = at(px + sx, py + sy);
          const i = y * w + x, e = field(EDGE, 11);
          patch[i] = e + (lum[i] - fine[i]) * 1.6;
          bump[i] = field(BUMP, 31);
          if (m < 0.01) continue;
          rough[i] = smooth(0.55, 0.95, m + (e - 0.5) * 0.5);
          // うっすら：まだらに積もる。舗装の明るい粒の上に先に見える
          thin[i] = smooth(0.32, 0.62, patch[i] + (m - 0.45) * 0.9 + (pile - 50) * 0.004) * smooth(0.06, 0.3, m) * 0.82;
        }
      }
      // 縁を丸くして塗り残しの小さな穴を埋め、縁の周りにはうっすらと散らばった雪を足す（積もった雪が、いきなり途切れないように）
      const solid = blur(rough, w, h, 9 * u), halo = blur(rough, w, h, 22 * u);
      for (let i = 0; i < n; i++) {
        solid[i] = smooth(0.28, 0.5, solid[i]);
        if (halo[i] > 0.01 && patch[i]) thin[i] = Math.max(thin[i], smooth(0.3, 0.62, patch[i] + (halo[i] - 0.45) * 1.1) * smooth(0.01, 0.2, halo[i]) * 0.85);
      }
      const seen = new Float32Array(n); // 雪に隠れて地面の見えない割合
      const step = Math.max(1, Math.round(2 * u)), opaque = Math.min(1, 0.82 + pile / 330);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (locate(x + a.x, y + a.y, g).near <= 1) continue;
          // 厚さの分だけ、雪の面を上へ持ち上げる
          const e = Math.round(raised(g, pile) * TAPER), here = solid[i], lifted = solid[Math.min(h - 1, y + e) * w + x], top = Math.max(thin[i] * (1 - here), lifted * opaque);
          seen[i] = Math.max(here, lifted);
          if (e > 0 && here > lifted) paint(i, here - lifted, 0.8 + 0.1 * noise(x / (5 * u), y / (5 * u)), 0.6); // 縁の手前の面
          else if (e > 0 && y >= e) { // 縁の下に落ちる影
            const above = solid[i - Math.ceil(e * 0.6) * w] * (1 - Math.max(here, lifted));
            if (above > 0) over(i, SHADE[0], SHADE[1], SHADE[2], 0.25 * above);
          }
          if (top < 0.01) continue;
          // 起伏の陰影（空からの光）と、下にある物の形（縁石など）と、細かい粒。遠くは平らに見えるので弱める
          const tall = Math.hypot(g.forward, g.near), calm = smooth(0.02, 0.5, g.near / tall), q = Math.min(h - 1, y + step) * w + x, r = Math.min(w - 1, x + step) + y * w;
          const slope = bump[i] && bump[q] ? 0.09 * Math.tanh((((bump[i] - bump[q]) / step) * g.near * g.near * 0.9) / tall) * calm : 0;
          const side = bump[i] && bump[r] ? 0.05 * Math.tanh(((bump[i] - bump[r]) / step) * g.near * 0.7) * calm : 0;
          const shape = Math.sqrt(clamp((form[i] + 0.12) / (wide[i] + 0.12), 0.55, 1.35)), light = clamp((wide[i] + 0.2) / 0.62, 0.7, 1.1) ** 0.35;
          const grain = (hash(x + a.x, y + a.y) - 0.5) * 0.035 + (noise(x / (2.5 * u), y / (2.5 * u)) - 0.5) * 0.03;
          const shade = clamp((0.95 + slope + side + (bump[i] ? bump[i] - 0.5 : 0) * 0.14 * (0.3 + calm)) * shape * light + grain, 0.5, 1.06);
          paint(i, top, shade, clamp((1 - shade) * 3));
        }
      }
      return seen;
    }

    // 物の上：明るい所と、上を向いた縁（葉や穂の上側、塀の上）にだけ乗せる。空のような、明るくて模様のない所には乗せない
    function dusting() {
      const at = reader(dust, width, height), local = blur(lum, w, h, 14 * u), r = Math.max(1, Math.round(3 * u)), some = pile / 100, rough = new Float32Array(n);
      for (let i = 0; i < n; i++) rough[i] = Math.abs(lum[i] - local[i]);
      const texture = blur(rough, w, h, 14 * u);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x, px = x + a.x, py = y + a.y, m = at(px, py), free = m < 0.02 ? 0 : smooth(0.006, 0.02, texture[i]) * (1 - smooth(0.68, 0.82, local[i]));
          if (!free) continue;
          const lit = (lum[i] - local[i]) / (local[i] + 0.12), up = (fine[i] - fine[Math.min(h - 1, y + r) * w + x]) / (local[i] + 0.12);
          const v = lit * 0.9 + up * 1.3 + (noise(px / (26 * u), py / (18 * u)) - 0.5) * 0.7 + (noise(px / (5 * u), py / (4 * u)) - 0.5) * 0.35;
          const q = smooth(0.42 - some * 0.5, 0.72 - some * 0.4, v) * smooth(0, 0.6, m) * free * 0.92;
          if (q > 0.01) paint(i, q, clamp(0.8 + lit * 0.25 + (hash(px, py) - 0.5) * 0.05, 0.6, 1), 0.5);
        }
      }
    }
  }

  // 雪に沈む足：ドールの下の端の輪郭から、雪で隠れる線を決める。
  // alpha：足元の辺りのドールの不透明さ（width × height）、tall：ドールの高さ（同じ画素）、depth(x, y)：その位置の雪の厚さ（画素。雪がなければ 0）
  // 戻り値：{ line（列ごとの、これより下を隠す高さ。隠さない列は Infinity）, lift（沈んだ深さの平均）, feet（足ごとの、雪に触れる所 [{ x, y（中心）, width }]） }。沈まなければ null
  function sink(alpha, width, height, tall, depth) {
    const low = new Int32Array(width).fill(-1), line = new Float32Array(width).fill(Infinity), reach = Math.round(tall * 0.02);
    let bottom = -1;
    for (let y = height - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < width; x++) if (alpha[y * width + x] > 127) { bottom = y; break; }
    if (bottom < 0) return null;
    for (let x = 0; x < width; x++) for (let y = bottom; y > bottom - tall * 0.09 && y >= 0; y--) if (alpha[y * width + x] > 127) { low[x] = y; break; }
    let sum = 0, count = 0;
    for (let x = 0; x < width; x++) {
      // まわりでいちばん低い所を、その足の下の端とみなす
      let b = -1;
      for (let k = Math.max(0, x - reach); k <= Math.min(width - 1, x + reach); k++) b = Math.max(b, low[k]);
      const e = b < 0 ? 0 : Math.min(tall * MAX_SINK, depth(x, b) * SINK);
      if (e <= 0) continue;
      line[x] = b + 1 - e * (0.85 + 0.3 * noise(x / (tall * 0.025), 3));
      if (low[x] >= 0) { sum += e; count++; }
    }
    if (!count) return null;
    const feet = [];
    for (let x = 0; x < width; x++) {
      const from = x;
      let y = 0;
      while (x < width && low[x] >= 0 && line[x] !== Infinity) y += line[x++];
      if (x - from > tall * 0.012) feet.push({ x: (from + x) / 2, y: y / (x - from), width: x - from });
    }
    return { line, lift: sum / count, feet };
  }

  return { LEVEL, NONE, SHADE, pick, blur, color, area, ground, raised, layer, sink };
})();

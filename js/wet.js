// 濡れた地面（演出）の計算：塗った所の濡れ方と、映り込み。画面（DOM）に依存しない。描画は js/layers.js（SPECIFICATION.md「濡れた地面」）。
// 塗った所は1枚のマスク（take.wet。Mask.createSingle の形）に持ち、値で「濡れただけ」と「水たまり」を分ける
const Wet = (() => {
  const LEVEL = { damp: 0.45, puddle: 1 }; // 塗り方ごとの、マスクに塗る強さ
  const CELL = 4; // 縁のずれを求める間隔（画素）
  const DIM = 0.86; // 映った景色の明るさ（元の景色に対する割合）
  const EDGE = [0.62, 0.78]; // マスクの値がこの間で、濡れただけの所から水たまりへ変わる
  const WARP = 0.4; // 塗った縁を、自然な形に崩す幅（地面の上の長さ。カメラの高さが1）
  const FAR = { size: 0.03, cell: 0.018 }; // 遠くの縁を崩す幅と、模様の大きさ（写真の長辺に対する割合）。地面の上の模様は遠くほど細かく、丸い形が残るため
  const MARGIN = 0.06; // 崩した縁がはみ出す分の余白（写真の長辺に対する割合）
  // wet：濡れ具合（地面の暗さと、映り込みの強さ）、ripple：水面の揺れ
  const NONE = { wet: 70, ripple: 30 };
  const pick = (v) => ({ wet: v.wet ?? NONE.wet, ripple: v.ripple ?? NONE.ripple });

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const hash = (x, y) => { let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(0, 1, x - xi), v = smooth(0, 1, y - yi);
    return (hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u) * (1 - v) + (hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u) * v;
  }
  const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.15;

  // 濡れた面に映る、写真の中の点（遠くの景色とみなし、視線を面で折り返す）。面は背景の地面で、坂なら傾いている（view.slope）。
  // 地面の地平線より上の点と、映る先がカメラの後ろのときは null
  const mirror = (point, view) => { const r = Camera.ray(point, view), to = { x: 0, y: 0 }, m = reflector(view); return m.toward(r.right, r.forward, r.down) > 0 && m.project(r.right, r.forward, r.down, to) ? to : null; };
  // 面での折り返しを、画素ごとに呼べる形にする（三角関数を先に求めておく）。toward：視線が地面に近づく速さ（Camera.toward と同じ）、
  // project：視線を折り返して、写真の中の点を to に入れる（折り返した向きを Camera.project に渡すのと同じ）
  function reflector(view) {
    const c = Math.cos((view.pitch * Math.PI) / 180), s = -Math.sin((view.pitch * Math.PI) / 180), t = ((view.roll || 0) * Math.PI) / 180, cr = Math.cos(t), sr = Math.sin(t), { f } = view, cx = view.width / 2, cy = view.height / 2;
    const riseR = Camera.riseAt({ right: 1, forward: 0 }, view), riseF = Camera.riseAt({ right: 0, forward: 1 }, view), n = 1 + riseR * riseR + riseF * riseF;
    const toward = (right, forward, down) => down + riseR * right + riseF * forward;
    const project = (right, forward, down, to) => {
      const k = (2 * toward(right, forward, down)) / n, r1 = right - k * riseR, f1 = forward - k * riseF, d1 = down - k; // 面の法線（上向き）は (−riseR, −riseF, −1) の向き
      const depth = f1 * c + d1 * s;
      if (depth <= 0) return false;
      const x = (r1 * f) / depth, y = ((d1 * c - f1 * s) * f) / depth;
      to.x = x * cr - y * sr + cx;
      to.y = x * sr + y * cr + cy;
      return true;
    };
    return { toward, project, n: Math.sqrt(n) };
  }

  // 映る先が写真の外のときに読む所。左右は折り返す。上は、空の幅 sky の中で折り返しながら、いちばん上の色へ半分まで近づける（戻り値の far。0〜0.5）。雲の模様が続いて見え、枝などは薄くなる
  function inside(p, width, height, sky, out = {}) {
    let x = Math.abs(p.x) % (2 * width), y = p.y, far = 0;
    if (x >= width) x = 2 * width - x;
    if (y < 0) { far = 0.5 * smooth(0, 1, -y / sky); y = -y % (2 * sky); if (y > sky) y = 2 * sky - y; }
    out.x = clamp(Math.floor(x), 0, width - 1);
    out.y = clamp(Math.floor(y), 0, height - 1);
    out.far = far;
    return out;
  }

  // 塗った所の範囲（写真を width × height に縮めた画像の画素）。なければ null
  function area(mask, width, height) {
    const b = Mask.bounds(mask);
    if (!b) return null;
    const kx = width / mask.width, ky = height / mask.height;
    const e = MARGIN * Math.max(width, height), x = Math.max(0, Math.floor(b.x * kx - e)), y = Math.max(0, Math.floor(b.y * ky - e));
    return { x, y, width: Math.min(width, Math.ceil((b.x + b.width) * kx + e)) - x, height: Math.min(height, Math.ceil((b.y + b.height) * ky + e)) - y };
  }

  // 範囲 a の中の、濡れ方。bg は width × height に縮めた背景（RGBA）、src は映り込ませる背景（同じ大きさ。ぼかしてあることもある）、view は背景のカメラ（背景の画素）。
  // 戻り値：tone（背景に乗算する色。RGBA）、mirror（映り込む景色。RGBA）、strength（映り込みの強さ。0〜255）、puddle（水たまりらしさ。0〜255）、shift（水面の揺れ。画素。x, y の順）
  function surface({ bg, src, mask, dry = null, view, width, height, area: a }, v) {
    const n = a.width * a.height, k = view.width / width, wet = v.wet / 100;
    const tone = new Uint8ClampedArray(n * 4).fill(255), seen = new Uint8ClampedArray(n * 4), strength = new Uint8ClampedArray(n), puddle = new Uint8ClampedArray(n), shift = new Float32Array(n * 2);
    // いちばん上の色（写真の上端の平均）と、上端で折り返す幅
    const top = [0, 0, 0], line = Camera.horizon(view), sky = Math.max(1, clamp(line ? (line[0].y + line[1].y) / 2 / k : height * 0.4, height * 0.02, height) * 0.6);
    for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) top[c] += src[x * 4 + c] / width;
    const at = (x, y) => { // マスクの値（0〜1。なめらかに読む）
      const u = clamp(((x + 0.5) * mask.width) / width - 0.5, 0, mask.width - 1), w = clamp(((y + 0.5) * mask.height) / height - 0.5, 0, mask.height - 1);
      const x0 = Math.floor(u), y0 = Math.floor(w), x1 = Math.min(mask.width - 1, x0 + 1), y1 = Math.min(mask.height - 1, y0 + 1), fx = u - x0, fy = w - y0, d = mask.data, r0 = y0 * mask.width, r1 = y1 * mask.width;
      return ((d[r0 + x0] * (1 - fx) + d[r0 + x1] * fx) * (1 - fy) + (d[r1 + x0] * (1 - fx) + d[r1 + x1] * fx) * fy) / 255;
    };
    // 視線は写真の中の位置の一次式なので、3点の視線から足し算で求める（1画素ずつ Camera.ray を呼ぶと遅い）
    // 4つ目は、視線が地面に近づく速さ（平らな地面では down と同じ）
    const plane = reflector(view), ray = (x, y) => { const q = Camera.ray({ x: (x + 0.5) * k, y: (y + 0.5) * k }, view); return [q.right, q.forward, q.down, plane.toward(q.right, q.forward, q.down)]; };
    const r0 = ray(0, 0), rx = ray(1, 0).map((n1, c) => n1 - r0[c]), ry = ray(0, 1).map((n1, c) => n1 - r0[c]);
    // 塗った縁のずれ（−0.5〜0.5。x, y の順）は、CELL 画素おきに求めて間を補う
    const cols = Math.ceil(a.width / CELL) + 1, rows = Math.ceil(a.height / CELL) + 1, warp = new Float32Array(cols * rows * 2);
    for (let j = 0, i = 0; j < rows; j++) {
      for (let c = 0; c < cols; c++, i += 2) {
        const px = a.x + c * CELL, py = a.y + j * CELL, down = r0[3] + rx[3] * px + ry[3] * py;
        if (down <= 0) continue;
        const gx = (r0[0] + rx[0] * px + ry[0] * py) / down, gy = (r0[1] + rx[1] * px + ry[1] * py) / down;
        warp[i] = fbm(gx * 7 + 11, gy * 7 + 5) - 0.5;
        warp[i + 1] = fbm(gx * 7 + 31, gy * 7 + 47) - 0.5;
      }
    }
    const long = Math.max(width, height), grain = FAR.cell * long;
    const shiftAt = (x, y, c) => {
      const u = x / CELL, w = y / CELL, x0 = Math.floor(u), y0 = Math.floor(w), fx = u - x0, fy = w - y0, i = (y0 * cols + x0) * 2 + c, j = i + cols * 2;
      return (warp[i] * (1 - fx) + warp[i + 2] * fx) * (1 - fy) + (warp[j] * (1 - fx) + warp[j + 2] * fx) * fy;
    };
    const to = { x: 0, y: 0 }, spot = { x: 0, y: 0, far: 0 }, limit = (MARGIN * Math.max(width, height)) / 0.5, r = { right: 0, forward: 0, down: 0 };
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const px = a.x + x, py = a.y + y;
        const near = r0[3] + rx[3] * px + ry[3] * py;
        if (near <= 0) continue; // 地面の地平線より上は濡らさない
        r.down = r0[2] + rx[2] * px + ry[2] * py;
        r.right = r0[0] + rx[0] * px + ry[0] * py;
        r.forward = r0[1] + rx[1] * px + ry[1] * py;
        const s = (py * width + px) * 4, len = Math.sqrt(r.right * r.right + r.forward * r.forward + r.down * r.down), steep = near / len / plane.n;
        // 塗った縁を、地面の上の模様でずらして読む（遠くほど小さくずれる）
        const reach = Math.min((WARP * near) / k, limit), away = (1 - smooth(0.1, 0.35, steep)) * FAR.size * long;
        let m = at(px + shiftAt(x, y, 0) * reach + (away ? (noise(px / grain, py / grain * 2.5) - 0.5) * away : 0), py + shiftAt(x, y, 1) * reach * steep + (away ? (noise(px / grain + 50, py / grain * 2.5 + 50) - 0.5) * away * 0.4 : 0));
        const i = y * a.width + x, o = i * 4;
        if (dry) m *= 1 - dry[i] / 255;
        if (m < 0.02) continue;
        const fade = smooth(0, 0.03, steep), g = smooth(0.05, 0.3, m) * fade;
        const p = smooth(EDGE[0], EDGE[1], m) * fade;
        const fresnel = 0.05 + 0.95 * (1 - steep) ** 3, dark = 1 - (0.42 + 0.3 * p) * wet, lum = bg[s] * 0.3 + bg[s + 1] * 0.59 + bg[s + 2] * 0.11;
        for (let c = 0; c < 3; c++) {
          const v0 = Math.max(1, bg[s + c]), color = Math.max(0, lum + (v0 - lum) * (1 + 0.35 * wet)) * dark; // 濡れると、暗く、色が濃くなる
          tone[o + c] = 255 * (1 + (Math.min(1, color / v0) - 1) * g);
        }
        strength[i] = 255 * g * clamp(fresnel * (0.75 + p) * wet + 0.95 * p * wet, 0, 0.92);
        puddle[i] = 255 * p;
        if (p > 0) {
          const gx = r.right / near, gy = r.forward / near; // 地面の上の位置（カメラの高さが1）
          const wave = (v.ripple / 100) * 14 * (width / 1000) * clamp(steep * 3);
          shift[i * 2] = (noise(gx * 24 + 40, gy * 24) - 0.5) * wave * 0.6;
          shift[i * 2 + 1] = (noise(gx * 24, gy * 24 + 80) - 0.5) * wave;
        }
        let f = 0, far = 1;
        if (plane.project(r.right, r.forward, r.down, to)) {
          to.x /= k;
          to.y /= k;
          inside(to, width, height, sky, spot);
          f = (spot.y * width + spot.x) * 4;
          far = spot.far;
        }
        for (let c = 0; c < 3; c++) seen[o + c] = (src[f + c] * (1 - far) + top[c] * far) * DIM;
        seen[o + 3] = 255;
      }
    }
    // 映り込みをぼかすときに、塗っていない所の黒が混ざらないように、行ごとに隣の色で埋める
    for (let y = 0; y < a.height; y++) {
      const row = y * a.width;
      let last = -1;
      for (let x = 0; x < a.width; x++) {
        const o = (row + x) * 4;
        if (!seen[o + 3]) { if (last >= 0) seen.copyWithin(o, last, last + 4); continue; }
        if (last < 0) for (let b = 0; b < x; b++) seen.copyWithin((row + b) * 4, o, o + 4);
        last = o;
      }
    }
    return { tone, mirror: seen, strength, puddle, shift };
  }

  // 映り込みの画像（RGBA。範囲の大きさ）を作る：水たまりは sharp を揺らして、濡れただけの所は rough（縦に流れてぼけた映り込み）を見せる
  function reflect(out, sharp, rough, { strength, puddle, shift }, width, height) {
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        const o = i * 4;
        out[o + 3] = strength[i];
        if (!strength[i]) continue;
        const p = puddle[i] / 255, j = (clamp(Math.round(y + shift[i * 2 + 1]), 0, height - 1) * width + clamp(Math.round(x + shift[i * 2]), 0, width - 1)) * 4;
        for (let c = 0; c < 3; c++) out[o + c] = sharp[j + c] * p + rough[o + c] * (1 - p);
      }
    }
    return out;
  }

  // ドールを足元で上下に裏返す行列（写真の左右の傾き roll の分だけ傾いた、足元を通る線で折り返す）
  function flip(foot, roll) {
    const t = ((roll || 0) * Math.PI) / 180, nx = -Math.sin(t), ny = Math.cos(t), d = 2 * (foot.x * nx + foot.y * ny);
    return [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, d * nx, d * ny];
  }

  return { LEVEL, NONE, pick, mirror, inside, area, surface, reflect, flip };
})();

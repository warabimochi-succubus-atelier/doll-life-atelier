// 手前に重ねる所の選び方：角をつないで囲む・近い色でつながる所を選ぶ（SPECIFICATION.md「柱やアーチの奥に置く」）。画面（DOM）に依存しない。
// どちらも、選んだ強さ（0〜255）を1画素に1つ持つ配列を返す。前景マスク（js/mask.js）の whole に足して使う
const Area = (() => {
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  // ---- 近い色でつながる所 ----

  // 一辺 2r+1 の四角で広げる（grow が true）か、縮める。写真の端は、縮めるときの外側とみなさない
  function morph(src, w, h, r, grow) {
    if (r < 1) return src.slice();
    const pass = (from, count, length, step, stride) => {
      const to = new Uint8Array(from.length);
      for (let n = 0; n < count; n++) {
        const o = n * stride;
        let sum = 0;
        for (let i = 0; i < Math.min(r, length); i++) sum += from[o + i * step];
        for (let i = 0; i < length; i++) {
          if (i + r < length) sum += from[o + (i + r) * step];
          if (i - r - 1 >= 0) sum -= from[o + (i - r - 1) * step];
          const size = Math.min(length - 1, i + r) - Math.max(0, i - r) + 1;
          to[o + i * step] = (grow ? sum > 0 : sum === size) ? 1 : 0;
        }
      }
      return to;
    };
    return pass(pass(src, h, w, 1, w), w, h, w, 1);
  }

  // seeds からつながる、ok が 1 の範囲（上下左右）
  function connected(ok, w, h, seeds) {
    const out = new Uint8Array(ok.length), stack = [];
    const push = (i) => { if (ok[i] && !out[i]) { out[i] = 1; stack.push(i); } };
    seeds.forEach(push);
    while (stack.length) {
      const i = stack.pop(), x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < w * (h - 1)) push(i + w);
    }
    return out;
  }

  // 囲まれた小さい穴（しみ・模様など）を埋める。大きい穴は、壁に開いた入口や窓かもしれないので残す
  function fillHoles(m, w, h) {
    const limit = (Math.max(w, h) / 25) ** 2, out = m.slice(), seen = m.slice();
    for (let s = 0; s < m.length; s++) {
      if (seen[s]) continue;
      const hole = [s];
      let edge = false;
      seen[s] = 1;
      for (let n = 0; n < hole.length; n++) {
        const i = hole[n], x = i % w;
        if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) edge = true;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < m.length && !seen[j]) { seen[j] = 1; hole.push(j); }
      }
      if (!edge && hole.length <= limit) for (const i of hole) out[i] = 1;
    }
    return out;
  }

  // クリックした所（x, y）から、近い色でつながる所を選ぶ（0・1）。
  // tolerance：色の違いをどこまで許すか（0〜255）。cut：これより細いつながり（目地や影など）は切る（画素）
  function similar(rgba, w, h, x, y, tolerance, cut = Math.round(Math.max(w, h) / 130)) {
    x = clamp(Math.round(x), 0, w - 1); y = clamp(Math.round(y), 0, h - 1);
    const ref = [0, 0, 0]; let n = 0;
    for (let v = Math.max(0, y - 3); v <= Math.min(h - 1, y + 3); v++) {
      for (let u = Math.max(0, x - 3); u <= Math.min(w - 1, x + 3); u++, n++) for (let c = 0; c < 3; c++) ref[c] += rgba[(v * w + u) * 4 + c];
    }
    for (let c = 0; c < 3; c++) ref[c] /= n;
    let ok = new Uint8Array(w * h);
    for (let i = 0, o = 0; i < ok.length; i++, o += 4) {
      ok[i] = Math.max(Math.abs(rgba[o] - ref[0]), Math.abs(rgba[o + 1] - ref[1]), Math.abs(rgba[o + 2] - ref[2])) <= tolerance ? 1 : 0;
    }
    ok = morph(morph(ok, w, h, 1, true), w, h, 1, false); // 細かいざらつきを埋める
    const start = y * w + x;
    ok[start] = 1;
    const open = morph(morph(ok, w, h, cut, false), w, h, cut, true);
    if (!open[start]) return fillHoles(connected(ok, w, h, [start]), w, h); // 選ぶ所が細いときは、切らない
    const body = connected(open, w, h, [start]);
    // 開いて丸まった角と縁を、元の範囲の中で戻す
    const grown = morph(body, w, h, Math.max(1, Math.round(cut / 3)), true);
    for (let i = 0; i < grown.length; i++) grown[i] &= ok[i];
    return fillHoles(grown, w, h);
  }

  // 近い色でつながる所を選び、縁の1画素をならす
  function pick(rgba, w, h, x, y, tolerance) {
    const m = similar(rgba, w, h, x, y, tolerance), out = new Uint8Array(w * h);
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        let sum = 0;
        for (let j = -1; j <= 1; j++) { const row = clamp(v + j, 0, h - 1) * w; for (let i = -1; i <= 1; i++) sum += m[row + clamp(u + i, 0, w - 1)]; }
        out[v * w + u] = Math.round((sum / 9) * 255);
      }
    }
    return out;
  }

  // ---- 角をつないで囲む ----

  // points（{ x, y }。画素の座標で、画素の中心は +0.5）で囲んだ中。縁の画素は、かかっている面積の割合にする。outside なら、囲んだ外側
  const ROWS = 4; // 1画素を上下に分けて調べる数
  function polygon(w, h, points, outside = false) {
    const cover = new Float32Array(w * h);
    for (let r = 0; r < h * ROWS; r++) {
      const py = (r + 0.5) / ROWS, row = Math.floor(r / ROWS) * w, xs = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        if ((a.y <= py) !== (b.y <= py)) xs.push(a.x + ((py - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const x0 = clamp(xs[i], 0, w), x1 = clamp(xs[i + 1], 0, w);
        for (let x = Math.floor(x0); x < x1; x++) cover[row + x] += (Math.min(x + 1, x1) - Math.max(x, x0)) / ROWS;
      }
    }
    return Uint8Array.from(cover, (v) => Math.round(255 * clamp(outside ? 1 - v : v, 0, 1)));
  }

  // 選んだ所を、前景マスクに「そのまま手前にする所」として足す
  function add(mask, area) { for (let i = 0; i < area.length; i++) if (area[i] > mask.whole[i]) mask.whole[i] = area[i]; }

  return { morph, pick, polygon, add };
})();

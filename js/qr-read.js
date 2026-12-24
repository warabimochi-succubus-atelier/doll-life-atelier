// カメラの映像から QR コードを読む（PC の受け取りの窓に出る QR コードのため）。外部のライブラリを使わずに書いたもの。
// Safari には QR コードを読む機能（BarcodeDetector）がないので、自前で読む。
// 読むのは、js/qr.js・electron/qr.js が作る形だけ：誤り訂正 M、型番 1〜10、8 ビットのバイト（UTF-8）。白地に黒
const QrRead = (() => {
  const { BLOCKS, ALIGN, MASKS, formatBits } = Qr;
  const VERSIONS = 10;

  // ---- 誤り訂正（Reed-Solomon。GF(256)） ----

  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = EXP[i + 255] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  const inv = (a) => EXP[255 - LOG[a]];
  // 係数は次数の低い順
  const evaluate = (poly, x) => { let y = 0; for (let i = poly.length - 1; i >= 0; i--) y = mul(y, x) ^ poly[i]; return y; };
  function syndromes(words, n) {
    const out = [];
    for (let i = 0; i < n; i++) { let y = 0; for (const w of words) y = mul(y, EXP[i]) ^ w; out.push(y); }
    return out;
  }

  // words：データ＋誤り訂正 n 個。直した words を返す（直せなければ null）
  function correct(words, n) {
    const s = syndromes(words, n);
    if (s.every((v) => v === 0)) return words;
    // 誤りの位置の多項式（Berlekamp–Massey）
    let sigma = [1], prev = [1], len = 0, gap = 1, last = 1;
    for (let i = 0; i < n; i++) {
      let d = s[i];
      for (let j = 1; j <= len; j++) d ^= mul(sigma[j] || 0, s[i - j]);
      if (d === 0) { gap++; continue; }
      const before = sigma, k = mul(d, inv(last));
      sigma = Array.from({ length: Math.max(sigma.length, prev.length + gap) }, (_, j) => (sigma[j] || 0) ^ mul(k, prev[j - gap] || 0));
      if (2 * len <= i) { len = i + 1 - len; prev = before; last = d; gap = 1; } else gap++;
    }
    if (len * 2 > n) return null;
    const omega = Array.from({ length: n }, (_, i) => { let v = 0; for (let j = 0; j <= i; j++) v ^= mul(sigma[j] || 0, s[i - j]); return v; });
    const slope = sigma.map((_, i) => (i % 2 === 0 ? sigma[i + 1] || 0 : 0)); // 微分
    const out = [...words];
    let found = 0;
    for (let p = 0; p < words.length; p++) {
      const back = EXP[(255 - (p % 255)) % 255];
      if (evaluate(sigma, back) !== 0) continue;
      const d = evaluate(slope, back);
      if (d === 0) return null;
      out[words.length - 1 - p] ^= mul(EXP[p], mul(evaluate(omega, back), inv(d)));
      found++;
    }
    return found === len && syndromes(out, n).every((v) => v === 0) ? out : null;
  }

  // ---- 模様から文字へ ----

  // データを置かない所（位置検出・タイミング・位置合わせ・形式・型番）
  function reserved(v) {
    const size = v * 4 + 17, pos = ALIGN[v], last = pos.length - 1;
    const f = Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => x === 6 || y === 6
      || (x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8)
      || (v >= 7 && ((y < 6 && x >= size - 11) || (x < 6 && y >= size - 11)))));
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j <= last; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) f[pos[j] + dy][pos[i] + dx] = true;
      }
    }
    return f;
  }

  const bitsApart = (a, b) => { let n = 0; for (let x = a ^ b; x; x &= x - 1) n++; return n; };
  // 模様の番号。2か所の形式の情報の、近いほうを使う（3 ビットの違いまで）
  function maskOf(m) {
    const size = m.length;
    let one = 0, two = 0;
    for (let i = 0; i < 15; i++) {
      const [x, y] = i <= 5 ? [8, i] : i === 6 ? [8, 7] : i === 7 ? [8, 8] : i === 8 ? [7, 8] : [14 - i, 8];
      const [x2, y2] = i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i];
      if (m[y][x]) one |= 1 << i;
      if (m[y2][x2]) two |= 1 << i;
    }
    let best = null, apart = 4;
    for (let mask = 0; mask < 8; mask++) {
      const f = formatBits(mask), d = Math.min(bitsApart(f, one), bitsApart(f, two));
      if (d < apart) { best = mask; apart = d; }
    }
    return best;
  }

  // 黒なら true の正方形の配列（js/qr.js の encode が返す形）から、文字を読む。読めなければ null
  function decode(m) {
    const size = m.length, v = (size - 17) / 4;
    if (!Number.isInteger(v) || v < 1 || v > VERSIONS) return null;
    const mask = maskOf(m);
    if (mask === null) return null;
    const fixed = reserved(v), bits = [];
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
          if (!fixed[y][x]) bits.push(m[y][x] !== MASKS[mask](x, y) ? 1 : 0);
        }
      }
    }
    const words = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

    // 交互に並んだ符号語を、ブロックに戻す
    const [n, groups] = BLOCKS[v];
    const lengths = groups.flatMap(([count, k]) => new Array(count).fill(k)), blocks = lengths.map(() => []);
    let at = 0;
    for (let i = 0; i < Math.max(...lengths); i++) lengths.forEach((k, b) => { if (i < k) blocks[b].push(words[at++]); });
    for (let i = 0; i < n; i++) for (const b of blocks) b.push(words[at++]);
    const data = [];
    for (let i = 0; i < blocks.length; i++) {
      const fixedWords = correct(blocks[i], n);
      if (!fixedWords) return null;
      data.push(...fixedWords.slice(0, lengths[i]));
    }

    const take = (from, len) => { let x = 0; for (let i = from; i < from + len; i++) x = (x << 1) | ((data[i >>> 3] >>> (7 - (i & 7))) & 1); return x; };
    if (take(0, 4) !== 0b0100) return null; // バイト以外は読まない
    const countBits = v < 10 ? 8 : 16, count = take(4, countBits);
    if (4 + countBits + count * 8 > data.length * 8) return null;
    let text = '';
    for (let i = 0; i < count; i++) text += `%${take(4 + countBits + i * 8, 8).toString(16).padStart(2, '0')}`;
    try { return decodeURIComponent(text); } catch { return null; }
  }

  // ---- 映像から模様へ ----

  // 周りの平均より暗い所を黒にする（明るさのむらがあっても分けられるように）
  function binarize(rgba, w, h) {
    const gray = new Uint8Array(w * h), sum = new Float64Array((w + 1) * (h + 1)), dark = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        const i = y * w + x, g = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 151 + rgba[i * 4 + 2] * 28) >> 8;
        gray[i] = g;
        row += g;
        sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
      }
    }
    const r = Math.max(8, Math.round(Math.min(w, h) / 8));
    for (let y = 0; y < h; y++) {
      const top = Math.max(0, y - r), bottom = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const left = Math.max(0, x - r), right = Math.min(w, x + r + 1);
        const total = sum[bottom * (w + 1) + right] - sum[top * (w + 1) + right] - sum[bottom * (w + 1) + left] + sum[top * (w + 1) + left];
        dark[y * w + x] = gray[y * w + x] * (bottom - top) * (right - left) < total * 0.9 ? 1 : 0;
      }
    }
    return { dark, w, h, at: (x, y) => { const a = Math.floor(x), b = Math.floor(y); return a >= 0 && b >= 0 && a < w && b < h && dark[b * w + a] === 1; } };
  }

  // 黒白黒白黒が 1:1:3:1:1 か
  function finderRatio(c) {
    const total = c[0] + c[1] + c[2] + c[3] + c[4], unit = total / 7;
    if (total < 7) return false;
    const slack = unit * 0.6;
    return [0, 1, 3, 4].every((i) => Math.abs(c[i] - unit) < slack) && Math.abs(c[2] - 3 * unit) < 3 * slack;
  }

  // (x, y) を通る線の上で、5つの幅を数える。戻り値：真ん中のずれと全体の幅（合わなければ null）
  function crossCheck(img, x, y, dx, dy, limit) {
    if (!img.at(x, y)) return null;
    const walk = (s) => {
      const c = [0, 0, 0];
      let i = s, want = true;
      for (let k = 0; k < 3; k++, want = !want) {
        while (Math.abs(i) <= limit && inside(img, x + dx * i, y + dy * i) && img.at(x + dx * i, y + dy * i) === want) { c[k]++; i += s; }
        if (Math.abs(i) > limit) return null;
      }
      return c;
    };
    const a = walk(-1), b = walk(1);
    if (!a || !b) return null;
    const c = [a[2], a[1], a[0] + b[0] + 1, b[1], b[2]];
    return finderRatio(c) ? { shift: (b[0] - a[0]) / 2, total: c.reduce((p, q) => p + q, 0) } : null;
  }
  const inside = (img, x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h;

  // 位置検出の模様（3つの角の四角）の候補
  function finders(img) {
    const { dark, w, h } = img, found = [];
    for (let y = 0; y < h; y += 2) {
      const runs = []; // [始まり, 長さ, 黒か]
      for (let x = 0, start = 0; x <= w; x++) {
        if (x === w || (x > start && dark[y * w + x] !== dark[y * w + start])) { runs.push([start, x - start, dark[y * w + start]]); start = x; }
      }
      for (let i = 0; i + 4 < runs.length; i++) {
        if (!runs[i][2] || !finderRatio([0, 1, 2, 3, 4].map((k) => runs[i + k][1]))) continue;
        let x = runs[i + 2][0] + runs[i + 2][1] / 2;
        const width = runs[i + 4][0] + runs[i + 4][1] - runs[i][0];
        const v = crossCheck(img, x, y + 0.5, 0, 1, width * 1.5);
        if (!v) continue;
        const cy = y + 0.5 + v.shift, across = crossCheck(img, x, cy, 1, 0, width * 1.5);
        if (!across) continue;
        x += across.shift;
        const unit = (across.total + v.total) / 14;
        const same = found.find((f) => Math.hypot(f.x - x, f.y - cy) < f.unit * 2);
        if (same) {
          const n = same.n + 1;
          same.x += (x - same.x) / n; same.y += (cy - same.y) / n; same.unit += (unit - same.unit) / n; same.n = n;
        } else found.push({ x, y: cy, unit, n: 1 });
      }
    }
    return found.sort((a, b) => b.n - a.n).slice(0, 9);
  }

  // 直角二等辺三角形に近い3つの組を、よい順に。[左上, 右上, 左下]
  function triples(points) {
    const out = [], gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = j + 1; k < points.length; k++) {
      const p = [points[i], points[j], points[k]];
      const far = [gap(p[1], p[2]), gap(p[0], p[2]), gap(p[0], p[1])], c = far.indexOf(Math.max(...far));
      const tl = p[c], [a, b] = p.filter((_, n) => n !== c), la = gap(tl, a), lb = gap(tl, b), units = p.map((q) => q.unit);
      const score = Math.abs(la - lb) / Math.max(la, lb) + Math.abs(far[c] ** 2 - la ** 2 - lb ** 2) / far[c] ** 2 + (Math.max(...units) - Math.min(...units)) / Math.max(...units);
      if (score > 1.1 || Math.min(la, lb) < 10 * Math.min(...units)) continue;
      const right = (a.x - tl.x) * (b.y - tl.y) - (a.y - tl.y) * (b.x - tl.x) > 0;
      out.push({ score, tl, tr: right ? a : b, bl: right ? b : a });
    }
    return out.sort((a, b) => a.score - b.score).slice(0, 8);
  }

  // 模様の中心から (tx, ty) の向きへ、外の縁まで（3.5 個分）の長さから、1個の大きさを測る
  function unitAlong(img, p, q) {
    const len = Math.hypot(q.x - p.x, q.y - p.y), dx = (q.x - p.x) / len, dy = (q.y - p.y) / len;
    const reach = (s) => {
      let was = true, turns = 0;
      for (let i = 0; i < len; i += 0.25) {
        const now = img.at(p.x + dx * i * s, p.y + dy * i * s);
        if (now !== was) { was = now; if (++turns === 3) return i / 3.5; }
      }
      return null;
    };
    const a = reach(1), b = reach(-1);
    return a && b ? (a + b) / 2 : a || b || p.unit;
  }

  // 4つの点の対応から、模様の座標 → 映像の座標の変換（射影）を作る
  function projection(from, to) {
    const rows = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [u, v] = to[i];
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(rows[r][c]) > Math.abs(rows[p][c])) p = r;
      if (Math.abs(rows[p][c]) < 1e-9) return null;
      [rows[c], rows[p]] = [rows[p], rows[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const k = rows[r][c] / rows[c][c];
        for (let j = c; j < 9; j++) rows[r][j] -= k * rows[c][j];
      }
    }
    const [a, b, c, d, e, f, g, h] = rows.map((r, i) => r[8] / r[i]);
    return (x, y) => { const k = g * x + h * y + 1; return [(a * x + b * y + c) / k, (d * x + e * y + f) / k]; };
  }

  // 右下の位置合わせの模様を、予想した所の周りで探す（斜めから写したときのゆがみを直すため）
  function alignment(img, t, size) {
    const n = size - 7;
    const ux = [(t.tr.x - t.tl.x) / n, (t.tr.y - t.tl.y) / n], uy = [(t.bl.x - t.tl.x) / n, (t.bl.y - t.tl.y) / n];
    const to = (a, b) => [t.tl.x + ux[0] * a + uy[0] * b, t.tl.y + ux[1] * a + uy[1] * b];
    let best = 0, hits = [];
    const reach = Math.max(3, size / 6);
    for (let b = -reach; b <= reach; b += 0.25) {
      for (let a = -reach; a <= reach; a += 0.25) {
        let score = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (img.at(...to(size - 10 + a + dx, size - 10 + b + dy)) === (Math.max(Math.abs(dx), Math.abs(dy)) !== 1)) score++;
        if (score > best) { best = score; hits = []; }
        if (score === best) hits.push([a, b]);
      }
    }
    if (best < 22) return null;
    const near = hits.reduce((p, q) => (Math.hypot(...q) < Math.hypot(...p) ? q : p));
    const group = hits.filter((q) => Math.hypot(q[0] - near[0], q[1] - near[1]) < 1.2);
    const mean = [0, 1].map((k) => group.reduce((s, q) => s + q[k], 0) / group.length);
    return to(size - 10 + mean[0], size - 10 + mean[1]);
  }

  function sample(img, project, size) {
    const near = [[0, 0], [-0.2, 0], [0.2, 0], [0, -0.2], [0, 0.2]];
    return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => near.filter(([dx, dy]) => img.at(...project(x + 0.5 + dx, y + 0.5 + dy))).length >= 3));
  }

  // 映像（RGBA の画素）から QR コードを探して、文字を返す。なければ null
  function read(rgba, w, h) {
    const img = binarize(rgba, w, h);
    for (const t of triples(finders(img))) {
      const across = Math.hypot(t.tr.x - t.tl.x, t.tr.y - t.tl.y) / ((unitAlong(img, t.tl, t.tr) + unitAlong(img, t.tr, t.tl)) / 2);
      const down = Math.hypot(t.bl.x - t.tl.x, t.bl.y - t.tl.y) / ((unitAlong(img, t.tl, t.bl) + unitAlong(img, t.bl, t.tl)) / 2);
      const guess = Math.round(((across + down) / 2 + 7 - 17) / 4);
      for (const v of [guess, guess - 1, guess + 1]) {
        if (v < 1 || v > VERSIONS) continue;
        const size = v * 4 + 17, far = size - 3.5;
        const from = [[3.5, 3.5], [far, 3.5], [3.5, far]], to = [[t.tl.x, t.tl.y], [t.tr.x, t.tr.y], [t.bl.x, t.bl.y]];
        const corners = [[[far, far], [t.tr.x + t.bl.x - t.tl.x, t.tr.y + t.bl.y - t.tl.y]]];
        const a = v > 1 ? alignment(img, t, size) : null;
        if (a) corners.unshift([[size - 6.5, size - 6.5], a]);
        for (const [p, q] of corners) {
          const project = projection([...from, p], [...to, q]);
          const text = project && decode(sample(img, project, size));
          if (text) return text;
        }
      }
    }
    return null;
  }

  return { read, decode, correct };
})();

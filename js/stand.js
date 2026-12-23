// 切り抜きに残った、丸い台のスタンドを消す計算（SPECIFICATION.md「丸い台を消す」）。画面（DOM）に依存しない。機械学習は使わない。
// 台の縁の点から楕円を合わせ、足のなぞり・支柱の線を手がかりに、色の分布と輪郭の強さで、足と台の境目を決める（グラフカット）
const Stand = (() => {
  const MIN_RIM = 5; // 楕円を決めるのに要る、縁の点の数
  const FIT = 0.1; // 縁の点が、合わせた楕円からこの割合より離れていれば、合っていないとみなす
  const WIDTH = 280; // 計算に使う画像での、台の横幅（画素）。試作の4枚（272 画素ほど）にそろえる

  // 点 [x, y] の並び（5つ以上）を通る円錐曲線 A x² + B xy + C y² + D x + E y = 1 を最小二乗で合わせる。楕円でなければ null
  function ellipse(points) {
    const n = points.length;
    if (n < MIN_RIM) return null;
    const cx = points.reduce((s, p) => s + p[0], 0) / n, cy = points.reduce((s, p) => s + p[1], 0) / n;
    const k = Math.max(...points.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
    const M = Array.from({ length: 5 }, () => new Array(6).fill(0));
    for (const p of points) {
      const x = (p[0] - cx) / k, y = (p[1] - cy) / k, r = [x * x, x * y, y * y, x, y, 1];
      for (let i = 0; i < 5; i++) for (let j = 0; j < 6; j++) M[i][j] += r[i] * r[j];
    }
    for (let i = 0; i < 5; i++) {
      let m = i;
      for (let r = i + 1; r < 5; r++) if (Math.abs(M[r][i]) > Math.abs(M[m][i])) m = r;
      [M[i], M[m]] = [M[m], M[i]];
      if (Math.abs(M[i][i]) < 1e-12) return null;
      for (let r = 0; r < 5; r++) if (r !== i) { const t = M[r][i] / M[i][i]; for (let c = i; c < 6; c++) M[r][c] -= t * M[i][c]; }
    }
    const [A, B, C, D, E] = M.map((r, i) => r[5] / r[i]);
    const det = 4 * A * C - B * B;
    if (det <= 0) return null;
    const x0 = (B * E - 2 * C * D) / det, y0 = (B * D - 2 * A * E) / det, f = 1 + A * x0 * x0 + B * x0 * y0 + C * y0 * y0;
    if (!(A / f > 0 && C / f > 0)) return null;
    // level(x, y)：中心で 0、縁で 1、外で 1 より大きい（中心からの距離の比）
    const half = Math.sqrt((4 * C * f) / det) * k; // 横幅の半分
    return { x: x0 * k + cx, y: y0 * k + cy, half, level: (px, py) => { const x = (px - cx) / k - x0, y = (py - cy) / k - y0; return Math.sqrt((A * x * x + B * x * y + C * y * y) / f); } };
  }

  // 縁の点から楕円を決める。戻り値：{ disc } か { reason: 'few'（点が足りない）| 'shape'（楕円に合わない） }
  function fit(rim) {
    if (rim.length < MIN_RIM) return { reason: 'few' };
    const disc = ellipse(rim);
    if (!disc || rim.some(([x, y]) => Math.abs(disc.level(x, y) - 1) > FIT)) return { reason: 'shape' };
    return { disc };
  }

  // ---- 色の分布（混合ガウス） ----
  function mixture(colors, K = 5) {
    const n = colors.length / 3;
    if (n < 20) return null;
    let mean = Array.from({ length: K }, (_, i) => { const j = Math.floor(((i + 0.5) / K) * n) * 3; return [colors[j], colors[j + 1], colors[j + 2]]; });
    const label = new Uint8Array(n);
    for (let t = 0; t < 8; t++) {
      const s = mean.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < n; i++) {
        let best = 1e9;
        for (let c = 0; c < K; c++) { const d = (colors[i * 3] - mean[c][0]) ** 2 + (colors[i * 3 + 1] - mean[c][1]) ** 2 + (colors[i * 3 + 2] - mean[c][2]) ** 2; if (d < best) { best = d; label[i] = c; } }
        const a = s[label[i]]; a[0] += colors[i * 3]; a[1] += colors[i * 3 + 1]; a[2] += colors[i * 3 + 2]; a[3]++;
      }
      mean = s.map((a, c) => (a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : mean[c]));
    }
    const parts = [];
    for (let c = 0; c < K; c++) {
      let w = 0; const S = [6, 0, 0, 6, 0, 6]; // 対角に少し足して、細かすぎる分布にしない
      const q = [0, 0, 0, 0, 0, 0];
      for (let i = 0; i < n; i++) if (label[i] === c) { const x = colors[i * 3] - mean[c][0], y = colors[i * 3 + 1] - mean[c][1], z = colors[i * 3 + 2] - mean[c][2]; w++; q[0] += x * x; q[1] += x * y; q[2] += x * z; q[3] += y * y; q[4] += y * z; q[5] += z * z; }
      if (w < 5) continue;
      const [a, b, d, e, f, g] = S.map((v, i) => v + q[i] / w);
      const A = e * g - f * f, B = d * f - b * g, C = b * f - d * e, det = a * A + b * B + d * C;
      parts.push({ m: mean[c], k: Math.log(w / n) - 0.5 * Math.log(det), i: [A / det, B / det, C / det, (a * g - d * d) / det, (b * d - a * f) / det, (a * e - b * b) / det] });
    }
    // 色の出にくさ（−log 確率）
    return (r, g, b) => {
      let s = 0;
      for (const p of parts) {
        const x = r - p.m[0], y = g - p.m[1], z = b - p.m[2], v = p.i;
        s += Math.exp(p.k - 0.5 * (x * x * v[0] + 2 * x * y * v[1] + 2 * x * z * v[2] + y * y * v[3] + 2 * y * z * v[4] + z * z * v[5]));
      }
      return Math.min(40, -Math.log(s + 1e-30));
    };
  }

  // ---- グラフカット（Dinic） ----
  // 格子 w×h の4近傍と斜め。src・dst：始点・終点へのつながり、right・down・dr・dl：隣とのつながり。始点の側に残る画素が 1
  function cut(w, h, src, dst, edges) {
    const n = w * h, S = n, T = n + 1, m = edges.length / 3;
    const head = new Int32Array(n + 2).fill(-1), next = new Int32Array(m * 2 + n * 2), to = new Int32Array(m * 2 + n * 2), cap = new Float32Array(m * 2 + n * 2);
    let e = 0;
    const add = (a, b, c, d) => { to[e] = b; cap[e] = c; next[e] = head[a]; head[a] = e++; to[e] = a; cap[e] = d; next[e] = head[b]; head[b] = e++; };
    for (let i = 0; i < m; i++) add(edges[i * 3], edges[i * 3 + 1], edges[i * 3 + 2], edges[i * 3 + 2]);
    // 始点・終点の両方につながる画素は、差だけを残す（切り方は変わらない）
    for (let i = 0; i < n; i++) { const d = src[i] - dst[i]; if (d > 0) add(S, i, d, 0); else if (d < 0) add(i, T, -d, 0); }
    const level = new Int32Array(n + 2), it = new Int32Array(n + 2), queue = new Int32Array(n + 2), path = new Int32Array(n + 2), EPS = 1e-4;
    for (;;) {
      level.fill(-1); level[S] = 0; let a = 0, b = 0; queue[b++] = S;
      while (a < b) { const u = queue[a++]; for (let i = head[u]; i >= 0; i = next[i]) if (cap[i] > EPS && level[to[i]] < 0) { level[to[i]] = level[u] + 1; queue[b++] = to[i]; } }
      if (level[T] < 0) return Uint8Array.from({ length: n }, (_, i) => (level[i] >= 0 ? 1 : 0));
      it.set(head);
      let u = S, d = 0;
      for (;;) {
        if (u === T) {
          let f = Infinity, at = 0;
          for (let i = 0; i < d; i++) if (cap[path[i]] < f) f = cap[path[i]];
          for (let i = d - 1; i >= 0; i--) { cap[path[i]] -= f; cap[path[i] ^ 1] += f; if (cap[path[i]] <= EPS) at = i; }
          d = at; u = to[path[at] ^ 1];
          continue;
        }
        let i = it[u];
        while (i >= 0 && !(cap[i] > EPS && level[to[i]] === level[u] + 1)) i = next[i];
        it[u] = i;
        if (i >= 0) { path[d++] = i; u = to[i]; } else { if (u === S) break; level[u] = -1; u = to[path[--d] ^ 1]; }
      }
    }
  }

  // 境目のぎざぎざをならす：ぼかしてから、境目の幅を狭める。戻り値は消す強さ（0〜1）
  function soften(mask, w, h, sigma = 2.2) {
    const R = Math.ceil(sigma * 2.5), k = Array.from({ length: R * 2 + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * sigma * sigma))), sum = k.reduce((a, b) => a + b);
    let from = Float32Array.from(mask), to = new Float32Array(w * h);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = -R; i <= R; i++) v += k[i + R] * from[Math.min(h - 1, Math.max(0, y + dy * i)) * w + Math.min(w - 1, Math.max(0, x + dx * i))]; to[y * w + x] = v / sum; }
      [from, to] = [to, from];
    }
    return from.map((v) => { const t = Math.min(1, Math.max(0, (v - 0.2) / 0.5)); return t * t * (3 - 2 * t); });
  }

  const SMOOTH = 40, ROUNDS = 3; // 境目をなめらかにする強さと、色を覚え直す回数

  // 点 (x, y) が、折れ線 line から r 以内か
  const near = (x, y, line, r) => line.some((p, i) => {
    const q = line[Math.max(0, i - 1)], dx = p[0] - q[0], dy = p[1] - q[1], l = dx * dx + dy * dy;
    const t = l ? Math.min(1, Math.max(0, ((x - q[0]) * dx + (y - q[1]) * dy) / l)) : 0;
    return Math.hypot(x - q[0] - t * dx, y - q[1] - t * dy) <= r;
  });

  // image：{ width, height, data（RGBA） }。どの点も、この画像の画素（[x, y]）。
  // rim：台の縁の点、feet：残す足のなぞり（線の並び）、pole：支柱の上と下の点（2つなければ使わない）
  // 戻り値：{ width, height, data（消す強さ 0〜1）, disc }。楕円が合わないか、足のなぞりがなければ null
  function remove(image, { rim, feet, pole = [] }) {
    const { width: W, height: H, data } = image, { disc } = fit(rim), stem = pole.length > 1 ? pole : null;
    if (!disc || !feet.length) return null;
    // 調べる範囲：楕円と支柱を囲む四角
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    const size = disc.half, thick = size * 0.09; // thick：支柱の半分の幅の上限
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (disc.level(x, y) <= 1.12) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (stem) for (const [x, y] of stem) { x0 = Math.min(x0, x - thick * 2); x1 = Math.max(x1, x + thick * 2); y0 = Math.min(y0, y - thick); }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0 - size * 0.06)); x1 = Math.min(W - 1, Math.ceil(x1)); y1 = Math.min(H - 1, Math.ceil(y1));
    const w = x1 - x0 + 1, h = y1 - y0 + 1, n = w * h, seed = new Int8Array(n), solid = new Uint8Array(n); // seed：1 足、-1 台、0 まだ分からない
    const px = (i) => ((y0 + Math.floor(i / w)) * W + x0 + (i % w)) * 4;
    for (let i = 0; i < n; i++) {
      const x = x0 + (i % w), y = y0 + Math.floor(i / w), l = disc.level(x, y), onPole = stem && near(x, y, stem, thick);
      solid[i] = data[px(i) + 3] >= 8 ? 1 : 0;
      if (feet.some((f) => near(x, y, f, size * 0.03))) seed[i] = 1;
      else if (stem && near(x, y, stem, size * 0.02)) seed[i] = -1;
      else if (l > 1.12) seed[i] = onPole ? 0 : 1; // 台の外の不透明な所は、足や服
      else if (l > 0.93 && y > disc.y) seed[i] = -1; // 手前の縁は台
    }
    const collect = (side) => { const c = []; for (let i = 0; i < n; i++) if (solid[i] && side(i)) { const o = px(i); c.push(data[o], data[o + 1], data[o + 2]); } return c; };
    // 隣とのつながり：色の差が大きいほど切れやすい
    let sum = 0, count = 0; const pairs = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      for (const [dx, dy, len] of [[1, 0, 1], [0, 1, 1], [1, 1, Math.SQRT2], [-1, 1, Math.SQRT2]]) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X, a = px(i), b = px(j), d = (data[a] - data[b]) ** 2 + (data[a + 1] - data[b + 1]) ** 2 + (data[a + 2] - data[b + 2]) ** 2;
        if (!solid[i] || !solid[j]) continue;
        pairs.push(i, j, d, len); sum += d; count++;
      }
    }
    const beta = count / (2 * sum + 1e-9), edges = new Float64Array((pairs.length / 4) * 3);
    for (let i = 0, k = 0; i < pairs.length; i += 4) { edges[k++] = pairs[i]; edges[k++] = pairs[i + 1]; edges[k++] = (SMOOTH * Math.exp(-beta * pairs[i + 2])) / pairs[i + 3]; }
    let keep = null;
    for (let t = 0; t < ROUNDS; t++) {
      // 初めは、なぞった所（足）と、足のなぞりから離れた台の中で色を覚える。2回目からは前の結果で覚え直す
      const foot = mixture(collect(keep ? (i) => keep[i] && (disc.level(x0 + (i % w), y0 + Math.floor(i / w)) < 1.15) : (i) => seed[i] === 1 && feet.some((f) => near(x0 + (i % w), y0 + Math.floor(i / w), f, size * 0.03))));
      const stand = mixture(collect(keep ? (i) => !keep[i] : (i) => seed[i] === -1 || (seed[i] === 0 && !feet.some((f) => near(x0 + (i % w), y0 + Math.floor(i / w), f, size * 0.28)))));
      if (!foot || !stand) return null;
      const src = new Float32Array(n), dst = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        if (!solid[i]) continue;
        if (seed[i]) { (seed[i] > 0 ? src : dst)[i] = 1e6; continue; }
        const o = px(i); src[i] = stand(data[o], data[o + 1], data[o + 2]); dst[i] = foot(data[o], data[o + 1], data[o + 2]);
      }
      keep = cut(w, h, src, dst, edges);
    }
    // 離れて残った小さなかけら（台の奥の縁など）も消す：足のなぞりか、台の外の足や服につながっている所だけを残す
    const linked = new Uint8Array(n), stack = [];
    const wide = (i) => { const x = i % w, y = Math.floor(i / w); if (x < 1 || y < 1 || x > w - 2 || y > h - 2) return true; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (!keep[i + b * w + a] || !solid[i + b * w + a]) return false; return true; };
    for (let i = 0; i < n; i++) if (seed[i] === 1 && solid[i] && keep[i] && wide(i)) { linked[i] = 1; stack.push(i); }
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = Math.floor(i / w);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + a, Y = y + b, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !linked[j] && keep[j] && solid[j] && wide(j)) { linked[j] = 1; stack.push(j); } }
    }
    const thick2 = 3, body = new Uint8Array(n); // 縁の画素は「厚みがある」に入らないので、つながった所から少し広げて戻す
    for (let i = 0; i < n; i++) if (linked[i]) for (let b = -thick2; b <= thick2; b++) for (let a = -thick2; a <= thick2; a++) { const X = (i % w) + a, Y = Math.floor(i / w) + b; if (X >= 0 && Y >= 0 && X < w && Y < h) body[Y * w + X] = 1; }
    keep = keep.map((v, i) => (v && (body[i] || seed[i] === 1) ? 1 : 0));
    const out = new Uint8Array(W * H);
    // ほとんど透明な画素（台の縁の薄い残り）も、足や服から離れていれば消す
    for (let i = 0; i < n; i++) if (solid[i] ? !keep[i] : !body[i]) out[(y0 + Math.floor(i / w)) * W + x0 + (i % w)] = 1;
    return { width: W, height: H, data: soften(out, W, H), disc };
  }

  // 計算に使う画像の、切り抜きに対する倍率。disc は切り抜きの画素での楕円、max は用意できる画像の倍率の上限
  const scaleFor = (disc, max = 1) => Math.min(max, WIDTH / (2 * disc.half));

  // 消す強さを、消しマスク（js/mask.js の createSingle）に足す。すでに消した所は、消したまま
  function addTo(mask, erased) {
    const { width: w, height: h, data } = erased;
    for (let y = 0; y < mask.height; y++) {
      for (let x = 0; x < mask.width; x++) {
        const u = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / mask.width - 0.5)), v = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / mask.height - 0.5));
        const a = Math.floor(u), b = Math.floor(v), c = Math.min(w - 1, a + 1), d = Math.min(h - 1, b + 1), p = u - a, q = v - b;
        const e = (data[b * w + a] * (1 - p) + data[b * w + c] * p) * (1 - q) + (data[d * w + a] * (1 - p) + data[d * w + c] * p) * q;
        const i = y * mask.width + x;
        mask.data[i] = Math.max(mask.data[i], Math.round(e * 255));
      }
    }
    return mask;
  }

  return { MIN_RIM, ellipse, fit, remove, scaleFor, addTo };
})();

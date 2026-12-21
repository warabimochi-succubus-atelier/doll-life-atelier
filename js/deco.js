// 飾り（写真の枠、ドールの縁取り、手書き風のスタンプと文字）。書き出す画像の大きさ、枠の描き方、縁取りの形の計算、置いた物の描き方。
// 描くのは渡された Canvas の 2D コンテキストにだけで、画面（DOM）には依存しない。
// 写真の画素の位置は動かさない（SPECIFICATION.md「飾り（枠・縁取り・文字・スタンプ）」）
const Deco = (() => {
  // 写真の枠。margin：写真の外に足す紙の幅（写真の短辺に対する割合。上・右・下・左）
  const FRAMES = {
    none: { label: 'なし' },
    border: { label: 'ふち', margin: [0.045, 0.045, 0.045, 0.045] },
    instant: { label: 'インスタント写真風', margin: [0.06, 0.06, 0.26, 0.06] },
  };
  // 色（枠の紙と、縁取りの色）
  const COLORS = {
    white: { label: '白', fill: '#fffdf8' },
    cream: { label: 'クリーム', fill: '#f4ead3' },
    pink: { label: 'ピンク', fill: '#f7b9d2' },
    blue: { label: '水色', fill: '#a9d6f2' },
    mint: { label: 'ミント', fill: '#aee6c9' },
    lavender: { label: 'ラベンダー', fill: '#cdbcf2' },
    yellow: { label: 'レモン', fill: '#fbe98f' },
    black: { label: '黒', fill: '#1d1d1f' },
  };
  // ドールの縁取り
  const OUTLINES = {
    none: { label: 'なし' },
    solid: { label: 'シール風（一色）' },
    double: { label: '二重（内側が白）' },
    glow: { label: 'ふんわり光る' },
  };
  // 縁取りの太さ（ドールの高さに対する割合）
  const WIDTHS = { thin: { label: '細い', ratio: 0.008 }, normal: { label: 'ふつう', ratio: 0.015 }, thick: { label: '太い', ratio: 0.025 } };
  const NONE = { frame: 'none', color: 'white', outline: 'none', outlineColor: 'white', outlineWidth: 'normal' };

  // 飾りの値（撮影の layout.deco。前の版の撮影にはない）
  const of = (layout) => ({ ...NONE, ...(layout?.deco ?? {}) });
  const frameOf = (deco) => FRAMES[deco.frame] ?? FRAMES.none;
  const fill = (key) => (COLORS[key] ?? COLORS.white).fill;
  // 写真の外に紙を足す枠か（足すなら、風合いは紙にもかける）
  const hasMargin = (deco) => Boolean(frameOf(deco).margin);
  const hasOutline = (deco) => deco.outline !== 'none' && Boolean(OUTLINES[deco.outline]);

  // 書き出す画像の大きさと、その中の写真の位置。photo は写真だけを書き出すときの大きさ。
  // 紙を足して長辺が maxEdge を超えるときは、全体を縮める（写真も同じ割合で小さくなる）
  function box(photo, deco, maxEdge = Infinity) {
    const m = frameOf(deco).margin ?? [0, 0, 0, 0], s = Math.min(photo.width, photo.height);
    const [top, right, bottom, left] = m.map((v) => v * s);
    const width = photo.width + left + right, height = photo.height + top + bottom;
    const k = Math.min(1, maxEdge / Math.max(width, height));
    const pw = Math.round(photo.width * k), ph = Math.round(photo.height * k), px = Math.round(left * k), py = Math.round(top * k);
    return { width: px + pw + Math.round(right * k), height: py + ph + Math.round(bottom * k), photo: { x: px, y: py, width: pw, height: ph } };
  }

  // 写真の外の紙を塗る（紙を足す枠だけ）。写真を描く前に呼ぶ
  function paper(x, b, deco) {
    if (!hasMargin(deco)) return;
    x.fillStyle = fill(deco.color);
    x.fillRect(0, 0, b.width, b.height);
  }

  // 1 次元の距離の 2 乗の変換（Felzenszwalb と Huttenlocher）。f の値を、いちばん近い点までの距離の 2 乗にする（点のない所は FAR）
  const FAR = 1e20;
  function edt1(f, n, d, v, z) {
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  }

  // ドールの形（不透明さ 128 以上の画素）までの距離（画素）。alpha は width × height の不透明さ
  function distance(alpha, width, height) {
    const n = Math.max(width, height), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    const g = new Float64Array(width * height);
    for (let i = 0; i < g.length; i++) g[i] = alpha[i] >= 128 ? 0 : FAR;
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) f[y] = g[y * width + x];
      edt1(f, height, d, v, z);
      for (let y = 0; y < height; y++) g[y * width + x] = d[y];
    }
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) f[x] = g[y * width + x];
      edt1(f, width, d, v, z);
      for (let x = 0; x < width; x++) out[y * width + x] = Math.sqrt(d[x]);
    }
    return out;
  }

  // ドールの縁取りの形。alpha は切り抜きの不透明さ（width × height）、doll はドールの高さ（同じ画素）。
  // 返す値：pad（縁取りのために四方に足した幅）、width・height（足したあとの大きさ）、layers（下から順に描く { alpha, color }）
  function outline(alpha, width, height, deco, doll = height) {
    if (!hasOutline(deco)) return null;
    const r = Math.max(1, (WIDTHS[deco.outlineWidth] ?? WIDTHS.normal).ratio * doll);
    const reach = deco.outline === 'glow' ? r * 2 : r, pad = Math.ceil(reach) + 2;
    const w = width + pad * 2, h = height + pad * 2, a = new Uint8ClampedArray(w * h);
    for (let y = 0; y < height; y++) a.set(alpha.subarray(y * width, (y + 1) * width), (y + pad) * w + pad);
    const d = distance(a, w, h);
    // 輪郭から radius の所まで塗り、境目は 1 画素でなめらかにする
    const ring = (radius) => { const o = new Uint8ClampedArray(w * h); for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(1, radius - d[i] + 0.5)) * 255; return o; };
    const color = fill(deco.outlineColor);
    let layers;
    if (deco.outline === 'double') layers = [{ alpha: ring(r), color }, { alpha: ring(r * 0.5), color: COLORS.white.fill }];
    else if (deco.outline === 'glow') {
      const o = new Uint8ClampedArray(w * h);
      for (let i = 0; i < o.length; i++) { const t = Math.min(1, d[i] / reach); o[i] = 0.9 * (1 - t) * (1 - t) * 255; }
      layers = [{ alpha: o, color }];
    } else layers = [{ alpha: ring(r), color }];
    return { pad, width: w, height: h, layers };
  }

  // ---- スタンプと文字（写真の上に置く飾り） ----
  // 置いた物は layout.deco.items に、置いた順（下から上）に持つ。
  // 位置 x・y は書き出す画像全体（紙を含む）に対する割合（中心）、size は書き出す画像の短辺に対する割合（スタンプの高さ・文字の高さ）、angle は度
  const INK = '#3b2b2e'; // 手書き風の線の色
  const STAMPS = {
    star: { label: '星', color: 'yellow' },
    moon: { label: '月', color: 'yellow' },
    heart: { label: 'ハート', color: 'pink' },
    sweat: { label: '汗', color: 'blue' },
    sparkle: { label: 'キラキラ', color: 'yellow' },
    note: { label: '音符', color: 'lavender' },
    flower: { label: '花', color: 'pink' },
    anger: { label: '怒り', color: 'red' },
  };
  // 文字の書体（pc/fonts に同梱。ライセンスは同じ所の *-OFL.txt）
  const FONTS = {
    round: { label: '丸ゴシック', family: '"Zen Maru Gothic"', weight: 700 },
    hand: { label: '手書き', family: '"Yomogi"', weight: 400 },
  };
  // 文字の色（縁は白。白の文字だけ縁を線の色にする）
  const TEXT_COLORS = {
    rose: { label: '濃いピンク', fill: '#e0457b' },
    sky: { label: '青', fill: '#2f86d0' },
    leaf: { label: '緑', fill: '#2f9a63' },
    brown: { label: '茶色', fill: '#6b4a3a' },
    ink: { label: '黒', fill: '#222222' },
    white: { label: '白', fill: '#ffffff' },
  };
  const STAMP_COLORS = { ...COLORS, red: { label: '赤', fill: '#f05a6e' } };
  const SIZE = { min: 0.02, max: 0.6 };

  // 文字列から決まる 0〜1 の乱数の列（手書きの揺れを、描くたびに同じにする）
  function random(text) {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
      h ^= h >>> 15;
      return (h >>> 0) / 4294967296;
    };
  }

  const sample = (n, f) => Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2, i / n));
  const arc = (cx, cy, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const t = from + ((to - from) * i) / n; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; });
  // 二つの円（中心 0 の半径 R と、中心 (c, 0) の半径 r）の交わる点の角度（それぞれの円での角度）
  function crossing(R, c, r) {
    const x = (R * R - r * r + c * c) / (2 * c), y = Math.sqrt(Math.max(0, R * R - x * x));
    return [Math.atan2(y, x), Math.atan2(y, x - c)];
  }

  // スタンプの形（高さ 1・中心 0 の座標）。fills：閉じた形（color が null なら選んだ色、ほかは決まった色）。lines：開いた線（太さ。color が null なら選んだ色、'ink' なら線の色だけ）
  function shapeOf(shape) {
    switch (shape) {
      case 'heart': return { fills: [{ pts: sample(64, (t) => [(16 * Math.sin(t) ** 3) / 34, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 34 - 0.05]), color: null }], lines: [] };
      case 'star': {
        const pts = [];
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5, b = -Math.PI / 2 + ((i + 1) * Math.PI) / 5, r = i % 2 ? 0.22 : 0.52, q = i % 2 ? 0.52 : 0.22;
          for (let k = 0; k < 6; k++) { const s = k / 6, rr = r + (q - r) * s, aa = a + (b - a) * s; pts.push([rr * Math.cos(aa), rr * Math.sin(aa) + 0.04]); }
        }
        return { fills: [{ pts, color: null }], lines: [] };
      }
      case 'moon': {
        const R = 0.48, c = 0.2, r = 0.42, [A, B] = crossing(R, c, r);
        const outer = arc(0, 0, R, A, Math.PI * 2 - A, 40), inner = arc(c, 0, r, -B, -Math.PI * 2 + B, 40).map(([x, y]) => [x, y]);
        return { fills: [{ pts: [...outer, ...inner.slice(1, -1)], color: null }], lines: [] };
      }
      case 'sweat': return {
        fills: [{ pts: sample(60, (t) => [0.34 * Math.sin(t) * Math.sin(t / 2), -0.5 * Math.cos(t) + 0.02]), color: null }],
        lines: [{ pts: arc(0, 0.17, 0.17, Math.PI * 0.95, Math.PI * 1.35, 6), width: 0.05, color: '#ffffff' }],
      };
      case 'sparkle': {
        // 4 つの先を、中心へ大きく反った曲線（2 次ベジェ）でつなぐ
        const tips = [[0, -0.52], [0.52, 0], [0, 0.52], [-0.52, 0]], pts = [];
        tips.forEach((p, i) => {
          const q = tips[(i + 1) % 4], c = [(p[0] + q[0]) * 0.1, (p[1] + q[1]) * 0.1];
          for (let k = 0; k < 16; k++) { const t = k / 16, u = 1 - t; pts.push([u * u * p[0] + 2 * u * t * c[0] + t * t * q[0], u * u * p[1] + 2 * u * t * c[1] + t * t * q[1]]); }
        });
        return { fills: [{ pts, color: null }], lines: [] };
      }
      case 'note': return {
        fills: [{ pts: sample(36, (t) => { const x = 0.17 * Math.cos(t), y = 0.12 * Math.sin(t), a = -0.35; return [x * Math.cos(a) - y * Math.sin(a) - 0.14, x * Math.sin(a) + y * Math.cos(a) + 0.3]; }), color: null }],
        lines: [{ pts: [[0.02, 0.26], [0.03, -0.1], [0.04, -0.46]], width: 0.06, color: 'ink' }, { pts: [[0.04, -0.46], [0.16, -0.36], [0.24, -0.22], [0.18, -0.06]], width: 0.06, color: 'ink' }],
      };
      case 'flower': return {
        fills: [
          { pts: sample(90, (t) => { const r = 0.3 + 0.2 * Math.abs(Math.cos((5 * t) / 2)) ** 0.7; return [r * Math.cos(t - Math.PI / 2), r * Math.sin(t - Math.PI / 2)]; }), color: null },
          { pts: sample(24, (t) => [0.13 * Math.cos(t), 0.13 * Math.sin(t)]), color: '#ffd84d' },
        ],
        lines: [],
      };
      case 'anger': {
        // 4 つの角を、外へ反った線で描く（漫画の怒りの印）
        const corner = (sx, sy) => [[sx * 0.1, sy * 0.45], [sx * 0.14, sy * 0.2], [sx * 0.2, sy * 0.14], [sx * 0.45, sy * 0.1]];
        return { fills: [], lines: [corner(1, 1), corner(-1, 1), corner(1, -1), corner(-1, -1)].map((pts) => ({ pts, width: 0.11, color: null })) };
      }
      default: return { fills: [], lines: [] };
    }
  }

  // 手書きの揺れ：形の中心から見た距離を、なめらかに少し伸び縮みさせる
  function wobble(pts, rand, amount = 0.025) {
    const a = rand() * 6.28, b = rand() * 6.28, n = pts.length;
    return pts.map(([x, y], i) => { const s = i / n, k = 1 + amount * (0.6 * Math.sin(6.28 * 3 * s + a) + 0.4 * Math.sin(6.28 * 7 * s + b)); return [x * k, y * k]; });
  }
  // 揺らした形（描く形）。seed は置いた物の id
  function stampShape(shape, seed) {
    const rand = random(seed), { fills, lines } = shapeOf(shape);
    return { fills: fills.map((f) => ({ ...f, pts: wobble(f.pts, rand) })), lines: lines.map((l) => ({ ...l, pts: wobble(l.pts, rand, 0.02) })) };
  }

  // 点を、なめらかな線でつなぐ（点の中間を通る 2 次曲線）
  function smooth(x, pts, closed) {
    const n = pts.length, mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    if (!closed) {
      x.moveTo(...pts[0]);
      for (let i = 1; i < n - 1; i++) x.quadraticCurveTo(...pts[i], ...mid(pts[i], pts[i + 1]));
      x.lineTo(...pts[n - 1]);
      return;
    }
    x.moveTo(...mid(pts[n - 1], pts[0]));
    for (let i = 0; i < n; i++) x.quadraticCurveTo(...pts[i], ...mid(pts[i], pts[(i + 1) % n]));
    x.closePath();
  }

  // 置いた物の中心と大きさ（書き出す画像の画素）。b は box の結果
  const placeOf = (item, b) => ({ x: item.x * b.width, y: item.y * b.height, size: item.size * Math.min(b.width, b.height) });
  const fontOf = (item, px) => { const f = FONTS[item.font] ?? FONTS.round; return `${f.weight} ${Math.round(px * 100) / 100}px ${f.family}, sans-serif`; };
  const linesOf = (item) => String(item.text ?? '').split('\n');

  function drawStamp(x, item) {
    const ink = 0.05, color = (STAMP_COLORS[item.color] ?? STAMP_COLORS[STAMPS[item.shape]?.color] ?? COLORS.pink).fill;
    const { fills, lines } = stampShape(item.shape, item.id);
    x.lineJoin = x.lineCap = 'round';
    for (const f of fills) {
      x.beginPath();
      smooth(x, f.pts, true);
      x.fillStyle = f.color ?? color;
      x.fill();
      x.strokeStyle = INK;
      x.lineWidth = ink;
      x.stroke();
    }
    for (const l of lines) {
      x.beginPath();
      smooth(x, l.pts, false);
      if (l.color === '#ffffff') { x.strokeStyle = l.color; x.lineWidth = l.width; x.stroke(); continue; }
      x.strokeStyle = INK;
      x.lineWidth = l.color === 'ink' ? l.width : l.width + ink * 2;
      x.stroke();
      if (l.color === 'ink') continue;
      x.strokeStyle = l.color ?? color;
      x.lineWidth = l.width;
      x.stroke();
    }
  }

  function drawText(x, item, px) {
    const c = TEXT_COLORS[item.color] ?? TEXT_COLORS.rose, rows = linesOf(item), lead = px * 1.25;
    x.font = fontOf(item, px);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.lineJoin = 'round';
    rows.forEach((row, i) => {
      const y = (i - (rows.length - 1) / 2) * lead;
      x.strokeStyle = item.color === 'white' ? INK : '#ffffff';
      x.lineWidth = px * 0.2;
      x.strokeText(row, 0, y);
      x.fillStyle = c.fill;
      x.fillText(row, 0, y);
    });
  }

  // 置いた物を描く（写真・紙・風合いのあと、いちばん上に）
  function items(x, b, deco) {
    for (const item of deco.items ?? []) {
      const p = placeOf(item, b);
      x.save();
      x.translate(p.x, p.y);
      x.rotate(((item.angle ?? 0) * Math.PI) / 180);
      if (item.kind === 'text') drawText(x, item, p.size);
      else { x.scale(p.size, p.size); drawStamp(x, item); }
      x.restore();
    }
  }

  // 置いた物の、回す前の幅と高さ（書き出す画像の画素）。measure(text, font) は文字の幅
  function extent(item, b, measure) {
    const { size } = placeOf(item, b);
    if (item.kind !== 'text') return { width: size * 1.1, height: size * 1.1 };
    const rows = linesOf(item), font = fontOf(item, size);
    return { width: Math.max(...rows.map((r) => measure(r, font))) + size * 0.3, height: size * 1.25 * rows.length + size * 0.1 };
  }
  // 点 (px, py)（書き出す画像の画素）に当たる、いちばん上の置いた物の番号（なければ −1）
  function hit(deco, b, px, py, measure) {
    const list = deco.items ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i], p = placeOf(item, b), e = extent(item, b, measure), a = (-(item.angle ?? 0) * Math.PI) / 180;
      const dx = px - p.x, dy = py - p.y, u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(u) <= e.width / 2 && Math.abs(v) <= e.height / 2) return i;
    }
    return -1;
  }

  // 新しく置く物（真ん中より少し上。重ならないよう少しずつずらす）
  function newItem(kind, deco, props = {}) {
    const n = (deco.items ?? []).length, id = `${Date.now().toString(36)}-${n}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    const base = { id, kind, x: 0.5 + ((n % 5) - 2) * 0.06, y: 0.42 + ((n % 3) - 1) * 0.06, angle: 0 };
    return kind === 'text'
      ? { ...base, text: 'おでかけ', font: 'round', color: 'rose', size: 0.07, ...props }
      : { ...base, shape: 'heart', color: STAMPS[props.shape ?? 'heart']?.color ?? 'pink', size: 0.12, ...props };
  }
  const clampSize = (v) => Math.min(SIZE.max, Math.max(SIZE.min, v));

  return {
    FRAMES, COLORS, OUTLINES, WIDTHS, NONE, STAMPS, FONTS, TEXT_COLORS, STAMP_COLORS, SIZE,
    of, hasMargin, hasOutline, box, paper, distance, outline, shapeOf, stampShape, items, extent, hit, newItem, clampSize,
  };
})();

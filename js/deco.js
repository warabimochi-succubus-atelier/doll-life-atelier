// 飾り（写真の枠と、ドールの縁取り）。書き出す画像の大きさ、枠の描き方、縁取りの形の計算。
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

  return { FRAMES, COLORS, OUTLINES, WIDTHS, NONE, of, hasMargin, hasOutline, box, paper, distance, outline };
})();

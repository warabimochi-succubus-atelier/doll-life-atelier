// 撮影ガイドの重ね合わせの計算（仕様書「重ね合わせの改善（輪郭の線とドールを置く円柱）」）。画面（DOM）に依存しない。
// 描くのは js/guide-view.js（WebGL と SVG）。試作は prototypes/overlay-check/
const Overlay = (() => {
  const EDGE_MAX = 1024; // 輪郭を求める画像の長辺
  const CYLINDER_WIDTH = 18; // ドールを置く円柱の直径の初めの値（cm）
  const STEPS = 24; // 円柱の半円を分ける数

  // 重ね方。edge が初めの形
  const MODES = [
    { id: 'edge', label: '輪郭の線' },
    { id: 'blend', label: '半透明' },
    { id: 'split', label: '左右に分ける' },
    { id: 'flip', label: '交互に切り替え' },
  ];
  // 輪郭の線の色（RGB 0〜1）
  const EDGE_COLORS = [
    { id: 'pink', label: '桃色', rgb: [1, 0.2, 0.8] },
    { id: 'cyan', label: '水色', rgb: [0.1, 1, 1] },
    { id: 'white', label: '白', rgb: [1, 1, 1] },
    { id: 'yellow', label: '黄色', rgb: [1, 0.95, 0.1] },
  ];

  // 背景の輪郭（明るさの傾きの大きさ）。data は RGBA の並び（getImageData の data）、w・h はその大きさ。
  // 少しぼかしてから Sobel で求め、上位 1% で 255 になるようにそろえる。戻り値：0〜255 の Uint8ClampedArray（w × h）
  function edges(data, w, h) {
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const blur = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += lum[yy * w + xx]; n++; }
      }
      blur[y * w + x] = s / n;
    }
    const at = (x, y) => blur[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    const mag = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      mag[y * w + x] = Math.hypot(gx, gy);
    }
    const top = Float32Array.from(mag).sort()[Math.floor(w * h * 0.99)] || 1;
    const out = new Uint8ClampedArray(w * h);
    for (let i = 0; i < w * h; i++) out[i] = Math.round((mag[i] / top) * 255);
    return out;
  }

  // 「線の量」（0〜100）から、線にする輪郭の強さの境目（0〜1）。多いほど弱い輪郭も線にする
  const edgeThreshold = (amount) => 0.05 + (1 - amount / 100) * 0.6;

  // カメラ映像を、背景の枠いっぱいに広げる（はみ出す分は切る）ときの、映像の読み取りの縮め方 [横, 縦]。
  // 1倍より望遠の背景では、映像を拡大して写る範囲を近づける（0.5倍の背景には広げられない）。
  // bg：{ width, height, focal35 }、vw・vh：映像の大きさ、mainLens：1倍のレンズ（35mm 換算）
  function videoScale(bg, vw, vh, mainLens) {
    if (!vw || !vh) return [1, 1];
    const a = bg.width / bg.height, v = vw / vh;
    const zoom = Math.max(1, bg.focal35 ? bg.focal35 / mainLens : 1);
    return v > a ? [a / v / zoom, 1 / zoom] : [1 / zoom, v / a / zoom];
  }

  // ドールを包む円柱（直径 width、高さ height。cm）を、写真の上の足元 point の地面に立てて投影する。
  // view：Camera の view、above：カメラの高さ（cm）。
  // 上下の円を、カメラから見た輪郭の2点で手前（front）と奥（back）に分ける（どちらも同じ向きに並ぶ）。投影できなければ null
  function cylinder(point, view, above, height, width = CYLINDER_WIDTH) {
    const g = Camera.groundPoint(point, view, above);
    if (!g) return null;
    const len = Math.hypot(g.right, g.forward) || 1;
    const toward = { right: -g.right / len, forward: -g.forward / len }; // 円柱の軸からカメラへの水平の向き
    const side = { right: toward.forward, forward: -toward.right }; // それに直角（輪郭の点の向き）
    const ring = (down, from, to) => {
      const out = [];
      for (let i = 0; i <= STEPS; i++) {
        const a = from + ((to - from) * i) / STEPS;
        const p = Camera.project({
          right: g.right + (width / 2) * (Math.cos(a) * side.right + Math.sin(a) * toward.right),
          forward: g.forward + (width / 2) * (Math.cos(a) * side.forward + Math.sin(a) * toward.forward),
          down,
        }, view);
        if (!p) return null;
        out.push(p);
      }
      return out;
    };
    // 角度 0 と π が輪郭の点。0〜π はカメラ側（手前）、0〜−π は奥
    const make = (down) => {
      const front = ring(down, 0, Math.PI), back = ring(down, 0, -Math.PI);
      return front && back ? { front, back } : null;
    };
    const bottom = make(g.down), top = make(g.down - height);
    return bottom && top ? { bottom, top } : null;
  }

  return { edges, edgeThreshold, videoScale, cylinder, MODES, EDGE_COLORS, EDGE_MAX, CYLINDER_WIDTH };
})();

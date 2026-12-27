// 撮影ガイドの重ね合わせの計算（仕様書「重ね合わせの改善（輪郭の線とドールを置く円柱）」）。画面（DOM）に依存しない。
// 描くのは js/guide-view.js（WebGL と SVG）。試作は prototypes/overlay-check/
const Overlay = (() => {
  const EDGE_MAX = 1024; // 輪郭を求める画像の長辺
  const CYLINDER_WIDTH = 18; // ドールを置く円柱の直径の初めの値（cm）
  const STEPS = 24; // 円柱の半円を分ける数
  const RAD = Math.PI / 180;

  // 重ね方。edge が初めの形
  const MODES = [
    { id: 'edge', label: '輪郭の線' },
    { id: 'blend', label: '半透明' },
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

  // カメラ映像を、背景と同じ大きさで写るように重ねるときの、映像の読み取りの縮め方 [横, 縦]。
  // 持ち方（縦・横）が背景と同じなら、枠いっぱいに広げる（はみ出す分は切る）。違うなら、1 を超える向きには映像が足りず、枠が余る。
  // 1倍より望遠の背景では、映像を拡大して写る範囲を近づける（0.5倍の背景には広げられない）。
  // bg：{ width, height, focal35 }、vw・vh：映像の大きさ、mainLens：1倍のレンズ（35mm 換算）
  function videoScale(bg, vw, vh, mainLens) {
    if (!vw || !vh) return [1, 1];
    if ((bg.width > bg.height) !== (vw > vh)) { // 映像を背景と同じ向きに持ち替えたときの範囲から求める
      const [x, y] = videoScale(bg, vh, vw, mainLens);
      return [(x * vh) / vw, (y * vw) / vh];
    }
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

  // 円柱への光の当たり方。引数は cylinder と同じで、direction：カメラから見た光の来る向き（前が 0、右がプラス。度）、
  // elevation：光の高さ（度。分からなければ null）。戻り値（どれも写真の上の点）：
  //   sides  … 手前の側面を cylinder の front と同じ順に分けた、面ごとの明るさ（−1 陰 〜 1 光が正面から当たる）
  //   shadow … 地面に伸びる影の形
  //   arrow  … 光の来る向きの矢印 { from, to }（カメラの後ろから来る光などで描けなければ null）
  const ELEVATION = { unknown: 45, min: 8, max: 80 };
  function sunlight(point, view, above, height, width, direction, elevation) {
    const g = Camera.groundPoint(point, view, above);
    if (!g) return null;
    const e = Math.min(ELEVATION.max, Math.max(ELEVATION.min, elevation ?? ELEVATION.unknown)) * RAD, d = direction * RAD;
    const sun = { right: Math.sin(d), forward: Math.cos(d) }; // 光の来る水平の向き
    const len = Math.hypot(g.right, g.forward) || 1, toward = { right: -g.right / len, forward: -g.forward / len };
    const side = { right: toward.forward, forward: -toward.right };
    const sides = [];
    for (let i = 0; i < STEPS; i++) {
      const a = (Math.PI * (i + 0.5)) / STEPS, n = { right: Math.cos(a) * side.right + Math.sin(a) * toward.right, forward: Math.cos(a) * side.forward + Math.sin(a) * toward.forward };
      sides.push(n.right * sun.right + n.forward * sun.forward);
    }
    // 影：足元の円と、影の先の円を包む形。長すぎる影は、向きが分かる所までにする
    const base = Math.atan2(sun.forward, sun.right), reach = Math.min(height / Math.tan(e), height * 1.5);
    const outline = (length) => {
      const out = [];
      for (let i = 0; i <= STEPS * 2 + 1; i++) {
        const far = i > STEPS, a = base - Math.PI / 2 + (Math.PI * (far ? i - 1 : i)) / STEPS;
        const on = { right: g.right + (width / 2) * Math.cos(a) - (far ? length * sun.right : 0), forward: g.forward + (width / 2) * Math.sin(a) - (far ? length * sun.forward : 0) };
        const p = Camera.project({ ...on, down: above - Camera.riseAt(on, view) }, view);
        if (!p) return null;
        out.push(p);
      }
      return out;
    };
    // カメラの側へ伸びる影は、カメラの手前で切る
    const shadow = [1, 0.6, 0.3].reduce((found, k) => found ?? outline(reach * k), null);
    // 矢印：円柱の上のほうへ、光の来る方から差す
    const at = (r) => Camera.project({ right: g.right + r * Math.cos(e) * sun.right, forward: g.forward + r * Math.cos(e) * sun.forward, down: g.down - height * 0.7 - r * Math.sin(e) }, view);
    const to = at(width * 0.8), from = [0.65, 0.45].reduce((found, k) => found ?? at(width * 0.8 + height * k), null);
    return { sides, shadow, arrow: from && to ? { from, to } : null };
  }

  return { edges, edgeThreshold, videoScale, cylinder, sunlight, MODES, EDGE_COLORS, EDGE_MAX, CYLINDER_WIDTH };
})();

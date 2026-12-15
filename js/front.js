// 前景レイヤー（カメラのすぐ前の花や枝の、大きなぼけ）の置き方の計算。画面（DOM）に依存しない。
// 前景は、写真アプリで切り抜いた花や枝の PNG。背景写真の上に、ドールや前景マスクよりも手前に重ねる。
// 置き方：{ x, y（真ん中の位置。背景の幅・高さに対する割合）, size（高さ。背景の高さに対する割合）, rotate（度）, flip, blur, brightness, opacity }
const Front = (() => {
  const MAX = 4; // 1枚のドール写真に重ねられる前景の数
  const IMAGE_EDGE = 1600; // 保存する画像の長辺（強くぼかすので、大きい画像はいらない）
  const SIZE_RANGE = [0.1, 2];
  const SLIDERS = [
    { key: 'size', label: '大きさ', min: 10, max: 200 }, // size × 100
    { key: 'blur', label: 'ぼかし', min: 0, max: 100 },
    { key: 'brightness', label: '明るさ', min: -100, max: 100 },
    { key: 'opacity', label: '濃さ', min: 10, max: 100 },
    { key: 'rotate', label: '回転', min: -180, max: 180 },
  ];
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  // 新しく加えた前景の置き方。写真の左下の角に、背景の高さの 6 割の大きさで、強くぼかして置く（2枚目は右下、3枚目は左上…）
  const CORNERS = [[0.12, 0.9], [0.88, 0.9], [0.12, 0.1], [0.88, 0.1]];
  function initial(count) {
    const [x, y] = CORNERS[count % CORNERS.length];
    return { x, y, size: 0.6, rotate: 0, flip: count % 2 === 1, blur: 60, brightness: 0, opacity: 100 };
  }

  // 背景の画素での位置と大きさ。image：前景の画像の画素数 { width, height }
  function box(item, image, bg) {
    const height = item.size * bg.height, width = (height * image.width) / image.height;
    return { cx: item.x * bg.width, cy: item.y * bg.height, width, height, angle: (item.rotate * Math.PI) / 180 };
  }

  // ぼかしの強さ（標準偏差。背景の画素）。100 で背景の長辺の 3%
  const sigma = (item, bg) => (item.blur / 100) * 0.03 * Math.max(bg.width, bg.height);

  // ぼかす前に画像を縮める大きさ。ぼかしが標準偏差 4 画素ほどになるまで縮める（画面の見本と書き出しで同じ見た目になり、計算も軽い）。
  // 戻り値：{ width, height（縮めた画素数）, radius（縮めた画像でのぼかしの標準偏差）, pad（ぼけが外へ広がる分の余白） }
  function work(item, image, bg, limit = IMAGE_EDGE) {
    // drawn：前景の画像の1画素が、背景の何画素になるか。scale：前景の画像の1画素が、作業用の画像の何画素か
    const b = box(item, image, bg), s = sigma(item, bg), edge = Math.max(image.width, image.height), drawn = b.height / image.height;
    const scale = Math.min(1, limit / edge, drawn, s > 4 ? (4 / s) * drawn : Infinity);
    const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
    const radius = s * (width / b.width);
    return { width, height, radius, pad: Math.ceil(radius * 3) + 1 };
  }

  // 背景の点 p が前景の上にあるか（向きと反転も考える）
  function hit(item, image, bg, p) {
    const b = box(item, image, bg), dx = p.x - b.cx, dy = p.y - b.cy, c = Math.cos(-b.angle), s = Math.sin(-b.angle);
    const u = dx * c - dy * s, v = dx * s + dy * c;
    return Math.abs(u) <= b.width / 2 && Math.abs(v) <= b.height / 2;
  }

  // 動かす：真ん中が写真から少しはみ出すところまで
  const move = (item, dx, dy, bg) => ({ ...item, x: clamp(item.x + dx / bg.width, -0.3, 1.3), y: clamp(item.y + dy / bg.height, -0.3, 1.3) });

  // スライダーの値（整数）と置き方の値を行き来する
  const toSlider = (item, key) => (key === 'size' ? Math.round(item.size * 100) : item[key]);
  const fromSlider = (key, v) => (key === 'size' ? { size: clamp(v / 100, ...SIZE_RANGE) } : { [key]: v });

  // 色の画素（RGBA）を、不透明さを掛けた値にする・戻す。透明な所の色が、ぼかしで縁に黒くにじまないように
  function premultiply(d) {
    for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; d[i] *= a; d[i + 1] *= a; d[i + 2] *= a; }
  }
  function unpremultiply(d) {
    for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a) { d[i] = (d[i] * 255) / a; d[i + 1] = (d[i + 1] * 255) / a; d[i + 2] = (d[i + 2] * 255) / a; } }
  }

  return { MAX, IMAGE_EDGE, SLIDERS, initial, box, sigma, work, hit, move, toSlider, fromSlider, premultiply, unpremultiply };
})();

// 写真の上に引いた線から、カメラの傾き・太陽の向き・カメラの高さを求める（仕様書「撮影情報が足りない写真の扱い」）
// 画面（DOM）に依存しない。点はすべて、正しい向きで表示した写真の画素 { x, y }
//
// 戻り値は { ok: true, … } か { ok: false, reason }。reason：
//   short … 2つの点が近すぎる / near … 2本の縦の線が近すぎる / odd … 傾きが大きすぎる（線の引き間違い）
//   horizon … 地面の上にあるはずの点が、地平線かそれより上にある / order … 上の点が下の点より低い
//   aside … 道の線が横に伸びすぎている / steep … 坂が急すぎる（線の引き間違い）
//   range … カメラの高さが 1〜500cm に収まらない
const Lines = (() => {
  const RAD = Math.PI / 180;
  const MIN_LENGTH = 0.03; // 線の長さの下限（写真の長辺に対する割合）
  const MIN_TILT_LENGTH = 0.15; // 傾きを求める線の長さの下限。短いと、指の少しのずれが大きな誤差になる
  const MIN_SPREAD = 10; // 2本の縦の線の、カメラから見た開きの下限（度）
  const MAX_ROLL = 45, MAX_PITCH = 80;
  const MAX_ASIDE = 60; // 坂を求める線の、正面からの向きの上限（度）。横に伸びる線では、奥への坂が分からない

  // 大きさの分かる物。ground：地面の上の長さ、upright：地面からの高さ（cm）
  const OBJECTS = [
    { id: 'foot', label: '人の足跡（約25cm）', kind: 'ground', size: 25 },
    { id: 'base', label: '家の基礎の高さ（約40cm）', kind: 'upright', size: 40 },
    { id: 'bench', label: 'ベンチの座面の高さ（約40cm）', kind: 'upright', size: 40 },
    { id: 'gutter', label: '側溝のふた1枚の長さ（約50cm）', kind: 'ground', size: 50 },
    { id: 'manhole', label: 'マンホールのふたの幅（約60cm）', kind: 'ground', size: 60 },
    { id: 'note', label: '千円札の長い辺（15cm）', kind: 'ground', size: 15 },
    { id: 'a4', label: 'A4の紙の長い辺（29.7cm）', kind: 'ground', size: 29.7 },
    { id: 'ground', label: '地面の上の長さを入力', kind: 'ground', size: null },
    { id: 'upright', label: '地面からの高さを入力', kind: 'upright', size: null },
  ];
  const SIZE_RANGE = [1, 1000]; // cm

  const fail = (reason) => ({ ok: false, reason });
  const tooShort = ([a, b], { width, height }, min) => Math.hypot(a.x - b.x, a.y - b.y) < Math.max(width, height) * min;
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
  // 点へ向かう視線（カメラの座標：右・下・前）
  const sight = (p, { width, height, f }) => [p.x - width / 2, p.y - height / 2, f];
  // 写真の中の線とカメラを通る面の向き
  const plane = ([a, b], view) => unit(cross(sight(a, view), sight(b, view)));

  // 真上の向き（カメラの座標）から傾きを求める。符号は js/camera.js と同じ
  function fromUp(v) {
    const [x, y, z] = v[1] > 0 ? v.map((c) => -c) : v;
    const pitch = Math.asin(Math.max(-1, Math.min(1, z))) / RAD, roll = Math.atan2(x, -y) / RAD;
    return Math.abs(roll) > MAX_ROLL || Math.abs(pitch) > MAX_PITCH ? fail('odd') : { ok: true, pitch, roll };
  }

  // カメラの傾き。line：{ kind, points }。photo：{ width, height, f }
  //   horizon … points は水平線の上の2点
  //   vertical … points は縦の線2本の4点（1本目の2点、2本目の2点）
  function tilt({ kind, points }, photo) {
    const first = points.slice(0, 2), second = points.slice(2, 4);
    if (tooShort(first, photo, MIN_TILT_LENGTH)) return fail('short');
    // 水平線とカメラを通る面は水平なので、面の向きが真上になる
    if (kind === 'horizon') return fromUp(plane(first, photo));
    if (tooShort(second, photo, MIN_TILT_LENGTH)) return fail('short');
    // 縦の線とカメラを通る面は、どちらも真上の向きを含む。2つの面の交わりが真上になる
    const up = cross(plane(first, photo), plane(second, photo));
    return Math.hypot(...up) < Math.sin(MIN_SPREAD * RAD) ? fail('near') : fromUp(unit(up));
  }

  // 地面の坂。points：道の両端など、実際には平行で、地面に沿って奥へ伸びる線2本の4点（1本目の2点、2本目の2点）。
  // 平行な線はどちらの面にも含まれるので、2つの面の交わりが道の向きになる。道の横の向きは水平とみなす
  function slope(points, view) {
    const first = points.slice(0, 2), second = points.slice(2, 4);
    if (tooShort(first, view, MIN_TILT_LENGTH) || tooShort(second, view, MIN_TILT_LENGTH)) return fail('short');
    const along = cross(plane(first, view), plane(second, view));
    if (Math.hypot(...along) < Math.sin(MIN_SPREAD * RAD)) return fail('near');
    const v = Camera.fromCamera(along, view), k = v.forward < 0 ? -1 : 1;
    const direction = Math.atan2(v.right * k, v.forward * k) / RAD, angle = Math.atan2(-v.down * k, Math.hypot(v.right, v.forward)) / RAD;
    if (Math.abs(direction) > MAX_ASIDE) return fail('aside');
    return Math.abs(angle) > Shot.MAX_SLOPE ? fail('steep') : { ok: true, angle: Math.round(angle * 10) / 10, direction: Math.round(direction * 10) / 10 };
  }

  // 地面の点の位置（カメラの高さを 1 としたとき）。地面の上になければ null
  const onGround = (p, view) => Camera.groundPoint(p, view, 1, 1e-3);

  // カメラから見た太陽の向き（度。右がプラス）。points：[影の根元, 影の先]
  function sun(points, view) {
    if (tooShort(points, view, MIN_LENGTH)) return fail('short');
    const [from, to] = points.map((p) => onGround(p, view));
    if (!from || !to) return fail('horizon');
    // 影は太陽と反対の向きに伸びる
    return { ok: true, direction: Math.atan2(from.right - to.right, from.forward - to.forward) / RAD };
  }

  // カメラの高さ（cm）。points：ground は物の両端、upright は [地面に接している点, その真上の点]。size：物の大きさ（cm）
  function cameraHeight({ kind, points, size }, view, [min, max]) {
    if (tooShort(points, view, MIN_LENGTH / 2)) return fail('short');
    const [a, b] = points, from = onGround(a, view);
    if (!from) return fail('horizon');
    let ratio; // 物の大きさが、カメラの高さの何倍か
    if (kind === 'ground') {
      const to = onGround(b, view);
      if (!to) return fail('horizon');
      ratio = Math.hypot(to.right - from.right, to.forward - from.forward, to.down - from.down);
    } else {
      // 上の点への視線を、下の点と同じ距離まで伸ばした高さ
      const r = Camera.ray(b, view);
      ratio = from.down - (r.down * Math.hypot(from.right, from.forward)) / Math.hypot(r.right, r.forward);
      if (!(ratio > 0)) return fail('order');
    }
    const height = Math.round((size / ratio) * 10) / 10;
    return height >= min && height <= max ? { ok: true, height } : fail('range');
  }

  return { tilt, slope, sun, cameraHeight, OBJECTS, SIZE_RANGE };
})();

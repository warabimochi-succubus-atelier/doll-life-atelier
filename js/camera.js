// カメラの計算：画角と画素単位の焦点距離 f、傾き、写真の中の点の見え方
//
// 角度の符号（仕様書「傾きの読み方」。実写で確認済みなので変えない）
//   上下（pitch）：マイナスが下向き
//   左右（roll） ：撮影者から見て右に傾ける（時計回り）とマイナス
// 写真の座標は、正しい向きで表示したときの左上が原点で、x は右、y は下が正
const Camera = (() => {
  const RAD = Math.PI / 180;
  const FILM_DIAGONAL = 43.27; // 35mm フィルムの対角（mm）
  const ROLL_LIMIT = 80; // 上下の傾きがこれを超えたら、左右の傾きは意味を持たない
  // 水平に構えたときの atan2(X, Y)。Orientation（持ち方）で決まる
  const BASE_ANGLE = { 6: 180, 1: -90, 3: 90, 8: 0 };

  // 画素単位の焦点距離 f
  const focalPixels = (width, height, focal35) => (Math.hypot(width, height) / 2) / (FILM_DIAGONAL / (2 * focal35));

  // 画角（度）
  function fieldOfView(width, height, focal35) {
    const f = focalPixels(width, height, focal35);
    const angle = (size) => (2 * Math.atan(size / 2 / f)) / RAD;
    return { horizontal: angle(width), vertical: angle(height), diagonal: angle(Math.hypot(width, height)) };
  }

  // 保存されている画像の大きさを、正しい向きで表示したときの大きさに直す
  const uprightSize = (width, height, orientation) => (orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height });

  // AccelerationVector（上向きのベクトル）から傾き（度）を求める。
  // 左右は、真上・真下に近いときと、持ち方が分からないときは null
  function tilt(accel, orientation) {
    if (!accel) return null;
    const [x, y, z] = accel;
    const n = Math.hypot(x, y, z);
    if (!(n > 0)) return null;
    const pitch = Math.asin(Math.max(-1, Math.min(1, z / n))) / RAD;
    const base = BASE_ANGLE[orientation];
    if (base === undefined || Math.abs(pitch) > ROLL_LIMIT) return { pitch, roll: null };
    const raw = Math.atan2(x, y) / RAD - base;
    return { pitch, roll: ((((raw + 180) % 360) + 360) % 360) - 180 };
  }

  // 端末の向きのセンサー（DeviceOrientationEvent の beta・gamma）を、写真の AccelerationVector と同じ向きのベクトルにする。
  // 写真のベクトルは、縦に構えたとき (0, −1, 0)、カメラを真下に向けたとき (0, 0, −1) になる
  const accelFromSensor = (beta, gamma) => [
    Math.cos(beta * RAD) * Math.sin(gamma * RAD), -Math.sin(beta * RAD), -Math.cos(beta * RAD) * Math.cos(gamma * RAD),
  ];

  // ベクトルから、いちばん近い持ち方（Orientation）を選ぶ
  const holding = ([x, y]) => (Math.abs(y) >= Math.abs(x) ? (y <= 0 ? 6 : 8) : x < 0 ? 1 : 3);

  // view：{ width, height, f, pitch, roll, slope（地面の坂。下の「地面」を参照） }。roll が分からないとき（null）は 0 とみなす
  // カメラが水平なときの座標（画面の中心が原点）と、写真の座標の変換。
  // 右に傾けて撮ると（roll がマイナス）、写真の中の世界は左回りに回って写る
  function rotate(x, y, deg) {
    const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
    return { x: x * c - y * s, y: x * s + y * c };
  }
  function toImage(p, view) {
    const q = rotate(p.x, p.y, view.roll || 0);
    return { x: q.x + view.width / 2, y: q.y + view.height / 2 };
  }

  // 写真の中の点へ向かう視線：right（右）/ forward（水平に前）/ down（真下）の成分
  const ray = (point, view) => fromCamera([point.x - view.width / 2, point.y - view.height / 2, view.f], view);

  // カメラの座標（右・下・前）の向きを、水平を基準にした向きにする
  function fromCamera([x, y, z], view) {
    const p = rotate(x, y, -(view.roll || 0));
    const c = Math.cos(view.pitch * RAD), s = -Math.sin(view.pitch * RAD); // s は下向きがプラス
    return { right: p.x, forward: z * c - p.y * s, down: z * s + p.y * c };
  }

  // ray の逆：カメラから見た位置 → 写真の中の点。カメラの後ろにあって写らないときは null
  function project(v, view) {
    const c = Math.cos(view.pitch * RAD), s = -Math.sin(view.pitch * RAD);
    const depth = v.forward * c + v.down * s;
    if (depth <= 0) return null;
    const k = view.f / depth;
    return toImage({ x: v.right * k, y: (v.down * c - v.forward * s) * k }, view);
  }

  // 写真の中の水平線（地平線）。左右の端より外まで伸ばした2点で返す
  function horizon(view) {
    const a = project({ right: -1, forward: 1, down: 0 }, view), b = project({ right: 1, forward: 1, down: 0 }, view);
    if (!a || !b) return null;
    const dx = b.x - a.x, dy = b.y - a.y, k = (view.width + view.height) / Math.hypot(dx, dy);
    return [{ x: a.x - dx * k, y: a.y - dy * k }, { x: b.x + dx * k, y: b.y + dy * k }];
  }

  // 写真の中の点を見下ろす角度（俯角。度。プラスが見下ろし）
  function lookDown(point, view) {
    const r = ray(point, view);
    return Math.atan2(r.down, Math.hypot(r.right, r.forward)) / RAD;
  }

  // ---- 地面 ----
  // 地面は1枚の平らな面とみなす。view.slope：{ angle（度。プラスが上り）, direction（坂の伸びる向き。カメラの前が 0、右がプラス） }。
  // なければ水平。above は、カメラの真下の地面からの高さ（cm）

  // 水平に1進んだときに、地面が上がる量
  function slopeOf({ slope }) {
    const t = slope ? Math.tan(slope.angle * RAD) : 0, d = slope ? slope.direction * RAD : 0;
    return { right: t * Math.sin(d), forward: t * Math.cos(d) };
  }
  const riseAt = (p, view) => { const s = slopeOf(view); return s.right * p.right + s.forward * p.forward; };

  // 視線が地面に近づく速さ。0 以下なら地面に当たらない（水平な地面では、視線の真下の成分と同じ）
  const toward = (r, view) => r.down + riseAt(r, view);

  // 写真の中の点に写っている地面の位置 { right, forward, down }。地面の地平線より上なら null
  function groundPoint(point, view, above, limit = 1e-6) {
    const r = ray(point, view), t = toward(r, view);
    if (!(t > view.f * limit)) return null;
    const k = above / t;
    return { right: r.right * k, forward: r.forward * k, down: r.down * k };
  }

  // 視線と地面の間の角度（度）。水平な地面では、見下ろす角度と同じ
  function groundAngle(point, view) {
    const r = ray(point, view), s = slopeOf(view);
    return Math.asin(toward(r, view) / Math.hypot(r.right, r.forward, r.down) / Math.hypot(1, s.right, s.forward)) / RAD;
  }

  return { fromCamera, riseAt, toward, groundPoint, groundAngle, focalPixels, fieldOfView, uprightSize, tilt, accelFromSensor, holding, ray, project, horizon, lookDown };
})();

// 撮影ガイド（js/guide.js）と、端末のセンサーの読み方（js/camera.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Camera, Guide } = load();

// beta・gamma は DeviceOrientationEvent の定義どおり（画面を上にして机に置くと 0, 0。縦に立てると beta = 90）
const read = (beta, gamma) => { const a = Camera.accelFromSensor(beta, gamma), o = Camera.holding(a); return { o, ...Camera.tilt(a, o) }; };

test('センサーの値が、写真の撮影情報と同じ傾きになる', () => {
  const level = read(90, 0);
  assert.equal(level.o, 6);
  near(level.pitch, 0, 1e-9); near(level.roll, 0, 1e-9);
  // 縦に構えて、上の端を手前に 12.2° 起こす途中（beta が 90 より小さい）＝ カメラは下向き
  near(read(77.8, 0).pitch, -12.2, 1e-9);
  near(read(100, 0).pitch, 10, 1e-9);
  near(read(0, 0).pitch, -90, 1e-6); // 机に置く：カメラは真下
  // 横持ち：端末の右側が上（左に 90° 回した持ち方。Orientation 1）と、その逆（3）
  assert.equal(read(0, -90).o, 1); near(read(0, -90).pitch, 0, 1e-9); near(read(0, -90).roll, 0, 1e-9);
  assert.equal(read(0, 90).o, 3); near(read(0, 90).roll, 0, 1e-9);
  assert.equal(read(-90, 0).o, 8);
});

test('右に傾けると左右の傾きはマイナス（センサーの回転から別に作った向きで確かめる）', () => {
  // 縦に立てた端末を、撮影者から見て時計回りに 10° 回す：端末から見た真上は左へ 10° ずれる
  const s = Math.sin(10 * Math.PI / 180), c = Math.cos(10 * Math.PI / 180);
  // 端末座標（x 右、y 上）での真上 (−s, c, 0)。写真のベクトルはその逆向き
  near(Camera.tilt([s, -c, 0], 6).roll, -10, 1e-9);
  // beta = 80 に相当する回転で、gamma = 90 のとき真上は (−cos80°, sin80°, 0) = (−s, c, 0)
  near(read(80, 90).roll, -10, 1e-9);
});

test('水平線の位置：下に向けると上に、右に傾けると左下がりに写る', () => {
  const view = { width: 3000, height: 4000, f: 3000, pitch: -10, roll: 0 };
  const [a, b] = Camera.horizon(view);
  near(a.y, 2000 - 3000 * Math.tan(10 * Math.PI / 180), 1e-6); near(b.y, a.y, 1e-6);
  assert.ok(a.x < 0 && b.x > 3000);
  const [l, r] = Camera.horizon({ ...view, roll: -5 });
  assert.ok(l.y > r.y);
});

test('傾きの合わせ方の案内', () => {
  const at = (pitch, roll) => ({ pitch, roll });
  assert.deepEqual(plain(Guide.aim(at(-2, 0), at(-12, -5)).texts), ['10° 下に向ける', '5° 右に傾ける']);
  assert.deepEqual(plain(Guide.aim(at(-12, 4), at(-2, 8)).texts), ['10° 上に向ける', '4° 左に傾ける']);
  assert.equal(Guide.aim(at(-10.5, 1), at(-12, null)).ok, true);
  // 背景の傾きが分からない・真下を向いていて左右が出ないときは、合っているとは言わない
  assert.equal(Guide.aim(at(0, 0), at(null, null)).ok, false);
  assert.equal(Guide.aim(at(-85, null), at(-85, 0)).ok, false);
});

test('光の向きと硬さ', () => {
  const l = Guide.light({ sunDirection: -29, sunElevation: 21.5 }, '晴れ');
  assert.equal(l.direction, -29);
  assert.equal(l.text, 'カメラから見て左前方、高さ 22°（ドールの後ろ側から当たる光）');
  assert.match(l.quality, /レフ板/);
  assert.equal(l.elevation, 21.5);
  assert.equal(l.short, '左前方から・高さ 22°');
  assert.equal(Guide.light({ sunDirection: 0, sunElevation: 30 }, '夜').short, undefined); // 光がなければ、映像の上には出さない
  assert.match(Guide.light({ sunDirection: 135, sunElevation: null }, null).text, /右後ろ（ドールの手前側/);
  assert.equal(Guide.light({ sunDirection: 0, sunElevation: -3 }, '夕方').direction, null);
  assert.equal(Guide.light({ sunDirection: 0, sunElevation: 30 }, '夜').direction, null);
  assert.equal(Guide.light({ sunDirection: null, sunElevation: 30 }, '雨').direction, null);
  const room = Guide.light({ sunDirection: 0, sunElevation: 30 }, '室内'); // 部屋には日なたの光が入らないので、太陽の向きを使わない
  assert.equal(room.direction, null);
  assert.match(room.text, /室内/);
  assert.match(room.quality, /窓/);
  // やわらかい光で撮る背景では、直射日光を避けるよう伝える。晴れ・夕方では伝えない
  const quality = (w) => Guide.light({ sunDirection: null, sunElevation: null }, w).quality;
  for (const w of ['曇り', '雨', '日陰', '室内']) assert.match(quality(w), /直射日光/, w);
  for (const w of ['晴れ', '夕方']) assert.doesNotMatch(quality(w), /直射日光/, w);
});

test('焦点距離・構図の注意と、布の色', () => {
  assert.deepEqual(plain(Guide.tips({ focal35: 52 }).slice(0, 1)), ['背景と同じ 2倍 で撮ります']);
  assert.equal(Guide.tips({ focal35: null }).length, 1);
  const flat = (v) => Guide.cloth([v, v, v, 255, v, v, v, 255]).label;
  assert.deepEqual([30, 128, 230].map(flat), ['暗めのグレー', '中間のグレー', '明るめのグレー']);
});

test('ドールを置く位置から、撮る距離と高さ。家で取れる距離より遠ければ知らせる', () => {
  const { Shot, Exif } = load();
  const { jpeg, photo } = require('./fixtures');
  const RAD = Math.PI / 180, pitch = -10;
  const info = Exif.shooting(Exif.parse(jpeg(photo({ accel: [0, -Math.cos(pitch * RAD), Math.sin(pitch * RAD)] })).buffer).tags);
  const set = { info, width: 3024, height: 4032, manual: {}, cameraHeight: 40 };
  const r = Shot.resolve(set), view = { width: 3024, height: 4032, f: r.f, pitch: r.pitch, roll: r.roll };
  const point = Camera.project({ right: 20, forward: 150, down: 40 }, view);
  const s = Guide.spot(set, point, 120);
  assert.equal(s.ok, true); near(s.distance, Math.hypot(20, 150), 1e-6); assert.equal(s.height, 40); assert.equal(s.far, true);
  assert.equal(Guide.spot(set, point, 200).far, false);
  assert.equal(Guide.spot(set, point).far, false);
  assert.equal(Guide.spot(set, { x: 1512, y: 0 }).reason, 'horizon');
  assert.equal(Guide.spot({ ...set, info: {} }, point).reason, 'missing');
  // 倍率・傾き・カメラの高さがそろった背景だけ、すぐ撮影ガイドを開く
  assert.equal(Guide.ready({ ...set, cameraHeight: 145, cameraChosen: true }), true);
  assert.equal(Guide.ready({ ...set, cameraHeight: 145, cameraChosen: false }), false);
  assert.equal(Guide.ready({ ...set, info: {}, cameraChosen: true }), false);
});

// 画角・f・傾き・見下ろす角度（js/camera.js）と大きさガイド（js/scale.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Camera, Scale, Exif } = load();
const RAD = Math.PI / 180;
const W = 3024, H = 4032;
const view = (pitch = 0, roll = 0, focal35 = 26) => ({ width: W, height: H, f: Camera.focalPixels(W, H, focal35), pitch, roll });

test('f と画角：1倍（26mm 換算）、12MP の縦の写真', () => {
  near(Camera.focalPixels(W, H, 26), 3028.4, 0.1); // 2520 px ÷ (43.27 / 52)
  const v = Camera.fieldOfView(W, H, 26);
  near(v.diagonal, 2 * Math.atan(43.27 / 52) / RAD, 1e-9);
  near(v.horizontal, 53.1, 0.1);
  near(v.vertical, 67.3, 0.1);
  near(Camera.focalPixels(W, H, 52), 2 * Camera.focalPixels(W, H, 26), 1e-9);
});

test('Orientation 5〜8 は縦横が入れ替わる', () => {
  assert.deepEqual(plain(Camera.uprightSize(4032, 3024, 6)), { width: 3024, height: 4032 });
  assert.deepEqual(plain(Camera.uprightSize(4032, 3024, 1)), { width: 4032, height: 3024 });
});

// ---- 傾き：仕様書「傾きの読み方」の、実写で確認した値 ----
// 仕様書には計算後の角度だけがあるので、その角度になるベクトルを作って与える
const vector = (pitch, raw) => [Math.sin(raw * RAD) * Math.cos(pitch * RAD), Math.cos(raw * RAD) * Math.cos(pitch * RAD), Math.sin(pitch * RAD)];

test('上下の傾き：マイナスが下向き（見下ろしたドール −12.2°、真下の床 −87.2°）', () => {
  near(Camera.tilt(vector(-12.2, 180), 6).pitch, -12.2, 1e-9);
  near(Camera.tilt(vector(-87.2, 180), 6).pitch, -87.2, 1e-9);
  // 長さが 1 でなくても同じ
  near(Camera.tilt(vector(-12.2, 180).map((v) => v * 1.03), 6).pitch, -12.2, 1e-9);
});

test('iPhone 16 Plus の実写のベクトル（縦持ちのドール写真）：上下 −12.2°、左右 −0.5°', () => {
  const t = Camera.tilt([0.008, -0.992, -0.215], 6);
  near(t.pitch, -12.2, 0.05);
  near(t.roll, -0.5, 0.05);
});

test('左右の傾き：縦持ち 179.5° → −0.5°、横持ち −90.7° → −0.7°、右に傾けた横持ち −116.8° → −26.8°', () => {
  near(Camera.tilt(vector(0, 179.5), 6).roll, -0.5, 1e-9);
  near(Camera.tilt(vector(0, -90.7), 1).roll, -0.7, 1e-9);
  near(Camera.tilt(vector(0, -116.8), 1).roll, -26.8, 1e-9);
});

test('左右の傾き：4つの持ち方で、水平に構えると 0°。−180°〜180° に折り返す', () => {
  for (const [o, up] of [[6, [0, -1, 0]], [1, [-1, 0, 0]], [3, [1, 0, 0]], [8, [0, 1, 0]]]) near(Camera.tilt(up, o).roll, 0, 1e-9);
  near(Camera.tilt(vector(0, -179), 6).roll, 1, 1e-9);
});

test('左右の傾きは、上下が ±80° を超えたら出さない。持ち方が分からないときも出さない', () => {
  assert.equal(Camera.tilt(vector(-87.2, 180), 6).roll, null);
  assert.equal(Camera.tilt(vector(80.1, 180), 6).roll, null);
  assert.notEqual(Camera.tilt(vector(-79.9, 180), 6).roll, null);
  assert.equal(Camera.tilt(vector(-10, 180), null).roll, null);
  assert.equal(Camera.tilt(null, 6), null);
  assert.equal(Camera.tilt([0, 0, 0], 6), null);
});

test('写真のデータから傾きまでを通して計算する', () => {
  const s = Exif.shooting(Exif.parse(jpeg(photo({ accel: vector(-12.2, 179.5) })).buffer).tags);
  const t = Camera.tilt(s.accel, s.orientation);
  near(t.pitch, -12.2, 0.001);
  near(t.roll, -0.5, 0.001);
});

// ---- 写真の中の点 ----

test('右に傾けて撮ると、写真の中の水平線は左下がりになる', () => {
  const v = view(0, -10);
  const left = Camera.project({ right: -500, forward: 1000, down: 0 }, v), right = Camera.project({ right: 500, forward: 1000, down: 0 }, v);
  assert.ok(left.y > right.y);
  near(Math.atan2(left.y - right.y, right.x - left.x) / RAD, 10, 1e-9);
});

test('見下ろす角度：画面の中心はカメラの傾きと同じ、下にあるほど大きい', () => {
  near(Camera.lookDown({ x: W / 2, y: H / 2 }, view(-12.2)), 12.2, 1e-9);
  // 仕様書の式 θ = カメラの俯角 + atan((足元のy − 画面中心のy) / f) と同じ
  near(Camera.lookDown({ x: W / 2, y: H * 0.9 }, view(-2)), 2 + Math.atan(0.4 * H / view().f) / RAD, 1e-9);
});

// ---- 大きさガイド ----
const SIZE = { cameraHeight: 145, dollHeight: 60 };
const foot = { x: W / 2, y: H * 0.9 };

test('水平に撮った写真：大きさ ÷ 地平線から足元まで = 身長 ÷ カメラの高さ', () => {
  for (const y of [0.55, 0.7, 0.95]) {
    const r = Scale.doll({ x: W / 2, y: H * y }, view(), SIZE);
    near(r.height, (H * y - H / 2) * (60 / 145), 1e-6);
  }
});

test('下に向けた写真：足元と頭の俯角から別に計算した値と一致する', () => {
  for (const [pitch, expected] of [[-2, 703], [-12.2, 847], [-30, 902]]) {
    const r = Scale.doll(foot, view(pitch), SIZE), f = view().f;
    near(r.height, expected, 1);
    const d = 145 / Math.tan(r.lookDown * RAD);
    near(r.distance, d, 1e-6);
    near(r.head.y, H / 2 + f * Math.tan(Math.atan(85 / d) + pitch * RAD), 1e-6);
    near(r.head.x, W / 2, 1e-6);
  }
});

test('カメラの高さに反比例する（1.5m を 1.4m と仮定しても約7%）', () => {
  const at = (h) => Scale.doll(foot, view(), { ...SIZE, cameraHeight: h }).height;
  near(at(140) / at(150), 150 / 140, 1e-9);
});

test('左右に傾けて撮っても大きさは変わらない（足元の位置を一緒に回したとき）', () => {
  const level = Scale.doll(foot, view(-12.2), SIZE), v = view(-12.2, -26.8);
  const turned = Camera.project({ right: 0, forward: level.distance, down: 145 }, v);
  near(Scale.doll(turned, v, SIZE).height, level.height, 1e-6);
  // 左右の傾きが分からないときは 0 とみなす
  near(Scale.doll(foot, view(-12.2, null), SIZE).height, level.height, 1e-9);
});

test('置く面の高さ：40cm のベンチの上は、カメラが 40cm 低いのと同じ', () => {
  assert.deepEqual(plain(Scale.doll(foot, view(-2), { ...SIZE, surfaceHeight: 40 })), plain(Scale.doll(foot, view(-2), { ...SIZE, cameraHeight: 105 })));
});

test('求められない位置は理由を返す', () => {
  const reason = (p, v, s) => Scale.doll(p, v, { ...SIZE, ...s }).reason;
  assert.equal(reason({ x: W / 2, y: H * 0.4 }, view()), 'horizon');
  assert.equal(reason({ x: W / 2, y: H / 2 }, view()), 'horizon');
  assert.equal(reason(foot, view(), { surfaceHeight: 145 }), 'camera');
  // ほぼ真下を向いて、カメラより背の高いものを置いた
  assert.equal(reason({ x: W / 2, y: H / 2 }, view(-89), { dollHeight: 160 }), 'head');
});

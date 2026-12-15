// 基準の物の角から、カメラの高さと坂を求める計算（js/marker.js）。物を置いた様子を写真に投影して角を作り、元の値に戻ることを確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Marker, Camera } = load();
const RAD = Math.PI / 180;
const size = { width: 3024, height: 4032 };
const f = Camera.focalPixels(3024, 4032, 26);
const view = (pitch, roll = 0, slope = null) => ({ ...size, f, pitch, roll, slope });
// 物の手前の左の下の角を、カメラから forward cm 先・right cm 右に、横 W をカメラから見て右へ（turn 度だけ回して）置く
const corners = (pose, dims, v, { height, right = 0, forward, turn = 0, slope = 0 }) =>
  Marker.project({ height, x: right - dims[0] / 2, z: forward, turn: (90 + turn) * RAD, sr: 0, sf: Math.tan(slope * RAD) }, dims, pose, v);
const RANGE = [1, 500];

test('箱：上の面の4つの角と手前の下の2つの角から、カメラの高さ', () => {
  for (const [pitch, height, forward, turn] of [[-8, 40, 90, 0], [-3, 15, 70, 20], [-20, 145, 250, -15], [-8, 40, 90, 0]]) {
    const v = view(pitch, 3), points = corners('box', [15, 7, 2.5], v, { height, forward, turn });
    const r = Marker.measure({ pose: 'box', size: [7, 2.5, 15], points }, v, RANGE); // 寸法はどの順に登録してもよい
    assert.equal(r.ok, true, `${pitch} ${height}`);
    near(r.height, height, 0.1); assert.ok(r.rms < 0.5); assert.equal(r.corners.length, 6);
  }
});

test('箱：坂がはっきりしていれば、坂も求める', () => {
  const v = view(-8), points = corners('box', [20, 10, 10], v, { height: 40, forward: 90, slope: 8 });
  const r = Marker.measure({ pose: 'box', size: [20, 10, 10], points }, v, RANGE);
  assert.equal(r.ok, true);
  near(r.height, 40, 0.1); near(r.slope.angle, 8, 0.1); near(r.slope.direction, 0, 0.5);
});

test('寝かせた長方形・立てた長方形', () => {
  const v = view(-20), lying = corners('lying', [29.7, 21, 0], v, { height: 145, forward: 250 });
  const a = Marker.measure({ pose: 'lying', size: [21, 29.7], points: lying }, v, RANGE);
  assert.equal(a.ok, true); near(a.height, 145, 0.1); assert.equal(a.slope, null); // 平らなら坂は決めない（今の坂のまま）
  const w = view(0), standing = corners('standing', [12.7, 0, 10.2], w, { height: 15, forward: 70 });
  const b = Marker.measure({ pose: 'standing', size: [12.7, 10.2], points: standing }, w, RANGE);
  assert.equal(b.ok, true); near(b.height, 15, 0.1); assert.equal(b.slope, null);
});

test('坂を決められないときは、今の坂のまま高さを求める', () => {
  const v = view(-20, 0, { angle: 5, direction: 0 }), points = corners('lying', [29.7, 21, 0], v, { height: 145, forward: 250, slope: 5 });
  const r = Marker.measure({ pose: 'lying', size: [29.7, 21], points }, v, RANGE);
  assert.equal(r.ok, true); near(r.height, 145, 0.2);
});

test('角の位置のずれが小さければ、高さのずれも小さい', () => {
  const v = view(-8), points = corners('box', [15, 7, 2.5], v, { height: 40, forward: 90 });
  const moved = points.map((p, i) => ({ x: p.x + [3, -2, 4, -3, 2, -4][i], y: p.y + [-3, 2, 3, -2, 4, -3][i] }));
  const r = Marker.measure({ pose: 'box', size: [15, 7, 2.5], points: moved }, v, RANGE);
  assert.equal(r.ok, true); near(r.height, 40, 2);
});

test('合わないとき', () => {
  const v = view(-8), points = corners('box', [15, 7, 2.5], v, { height: 40, forward: 90 });
  assert.equal(Marker.measure({ pose: 'box', size: [15, 7, 2.5], points: points.slice(0, 5) }, v, RANGE).reason, 'points');
  assert.equal(Marker.measure({ pose: 'box', size: [15, 15, 15], points }, v, RANGE).reason, 'fit'); // 大きさの登録違い
  const sky = points.map((p, i) => (i === 4 ? { x: p.x, y: 10 } : p));
  assert.equal(Marker.measure({ pose: 'box', size: [15, 7, 2.5], points: sky }, v, RANGE).reason, 'horizon');
  assert.equal(Marker.measure({ pose: 'box', size: [15, 7, 2.5], points }, v, [50, 500]).reason, 'range');
});

test('形と置き方', () => {
  assert.deepEqual([...Marker.posesOf('box')], ['box']);
  assert.deepEqual([...Marker.posesOf('flat')], ['lying', 'standing']);
  assert.deepEqual([...Marker.posesOf('stick')], []);
});

test('登録の確認：名前・寸法・使い方', () => {
  const ok = Marker.check({ name: ' チョコの箱 ', shape: 'box', a: '１５', b: '7cm', c: '2.5', size: true, color: false });
  assert.deepEqual(Object.keys(ok.errors), []);
  assert.equal(ok.value.name, 'チョコの箱'); assert.deepEqual([...ok.value.dims], [15, 7, 2.5]);
  const flat = Marker.check({ name: '千円札', shape: 'flat', a: '15', b: '7.6', c: 'ignored', size: true });
  assert.deepEqual([...flat.value.dims], [15, 7.6]); assert.deepEqual(Object.keys(flat.errors), []);
  const bad = Marker.check({ name: '', shape: 'stick', a: '0.1', size: false, color: false });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['a', 'name', 'roles']);
  assert.equal(Marker.sizeText({ dims: [15, 7.6] }), '15 × 7.6 cm');
});

test('物までの距離：地面に接している面の真ん中まで', () => {
  const v = view(-8), points = corners('box', [15, 7, 2.5], v, { height: 40, right: 20, forward: 90 });
  const r = Marker.measure({ pose: 'box', size: [15, 7, 2.5], points }, v, RANGE);
  near(r.distance, Math.hypot(20, 93.5), 0.1);
});

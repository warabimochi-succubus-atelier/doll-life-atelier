// 写真の上の線からの計算（js/lines.js）。3次元の位置を写真に投影して線を作り、元の値に戻ることを確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Lines, Camera, Shot, Exif } = load();
const size = { width: 3024, height: 4032 };
const f = Camera.focalPixels(3024, 4032, 26);
const view = (pitch, roll) => ({ ...size, f, pitch, roll });
const at = (v, right, forward, down) => Camera.project({ right, forward, down }, v);
const RANGE = Shot.CAMERA_HEIGHT_RANGE;

test('水平線から、上下と左右の傾き', () => {
  for (const [pitch, roll] of [[0, 0], [-12.2, 0], [8, 0], [-5, -7], [-20, 10], [15, 30]]) {
    const v = view(pitch, roll), points = [at(v, -0.4, 1, 0), at(v, 0.4, 1, 0)];
    for (const p of [points, [points[1], points[0]]]) { // 左右どちらから引いてもよい
      const r = Lines.tilt({ kind: 'horizon', points: p }, { ...size, f });
      assert.equal(r.ok, true); near(r.pitch, pitch, 0.001); near(r.roll, roll, 0.001);
    }
  }
});

test('2本の縦の線から、上下と左右の傾き', () => {
  for (const [pitch, roll] of [[0, 0], [-12.2, 0], [8, -3], [-25, 6]]) {
    const v = view(pitch, roll);
    const points = [at(v, -120, 400, 100), at(v, -120, 400, -80), at(v, 130, 500, -80), at(v, 130, 500, 100)];
    const r = Lines.tilt({ kind: 'vertical', points }, { ...size, f });
    assert.equal(r.ok, true); near(r.pitch, pitch, 0.001); near(r.roll, roll, 0.001);
  }
});

test('傾きを求められない線', () => {
  const tilt = (kind, ...p) => Lines.tilt({ kind, points: p.map(([x, y]) => ({ x, y })) }, { ...size, f }).reason;
  assert.equal(tilt('horizon', [100, 2000], [400, 2000]), 'short');
  assert.equal(tilt('horizon', [1500, 500], [1500, 3500]), 'odd');
  assert.equal(tilt('vertical', [1500, 500], [1500, 3500], [1600, 500], [1600, 3500]), 'near');
  assert.equal(tilt('vertical', [500, 500], [500, 3500], [2500, 500], [2500, 600]), 'short');
});

test('影の線から、太陽の向き', () => {
  const v = view(-15, 4);
  for (const direction of [0, 45, 90, 135, -135, -90, -20]) {
    const a = (direction * Math.PI) / 180, len = 60;
    const from = at(v, 20, 400, 145), to = at(v, 20 - len * Math.sin(a), 400 - len * Math.cos(a), 145);
    const r = Lines.sun([from, to], v);
    assert.equal(r.ok, true, String(direction)); near(r.direction, direction, 0.01);
  }
  assert.equal(Lines.sun([{ x: 1500, y: 100 }, { x: 1500, y: 3000 }], v).reason, 'horizon');
  assert.equal(Lines.sun([{ x: 1500, y: 3000 }, { x: 1510, y: 3000 }], v).reason, 'short');
});

test('大きさの分かる物から、カメラの高さ', () => {
  for (const H of [145, 70, 15]) {
    const v = view(-15, -3), d = H * 1.8;
    const ground = Lines.cameraHeight({ kind: 'ground', size: 25, points: [at(v, 10, d, H), at(v, 10 + 15, d + 20, H)] }, v, RANGE);
    near(ground.height, H, 0.06);
    const upright = Lines.cameraHeight({ kind: 'upright', size: 10, points: [at(v, 10, d, H), at(v, 10, d, H - 10)] }, v, RANGE);
    near(upright.height, H, 0.06);
  }
  const v = view(-15, 0), p = [at(v, 0, 300, 145), at(v, 0, 300, 105)];
  assert.equal(Lines.cameraHeight({ kind: 'upright', size: 40, points: [p[1], p[0]] }, v, RANGE).reason, 'order');
  assert.equal(Lines.cameraHeight({ kind: 'upright', size: 400, points: p }, v, RANGE).reason, 'range');
  assert.equal(Lines.cameraHeight({ kind: 'ground', size: 25, points: [p[0], { x: 1500, y: 100 }] }, v, RANGE).reason, 'horizon');
});

test('撮影セットの値：線は手で入れた値より優先し、撮影情報よりは優先しない', () => {
  const empty = Exif.shooting({}), v = view(-12, 3);
  const a = Math.PI / 4;
  const manual = {
    focal35: 26, pitch: -40, sunDirection: 180,
    tiltLine: { kind: 'horizon', points: plain([at(v, -0.4, 1, 0), at(v, 0.4, 1, 0)]) },
    shadowLine: plain([at(v, 0, 400, 145), at(v, -50 * Math.sin(a), 400 - 50 * Math.cos(a), 145)]),
  };
  const r = Shot.resolve({ info: empty, ...size, manual });
  near(r.pitch, -12, 0.001); near(r.roll, 3, 0.001); near(r.sunDirection, 45, 0.01);
  // 倍率が変わると、同じ線から計算し直す
  assert.ok(Shot.resolve({ info: empty, ...size, manual: { ...manual, focal35: 52 } }).pitch > -8);
  // 倍率がなければ線は使えない
  const none = Shot.resolve({ info: empty, ...size, manual: { ...manual, focal35: null, pitch: null, sunDirection: null } });
  assert.deepEqual([none.pitch, none.roll, none.sunDirection], [null, null, null]);
  const full = Shot.resolve({ info: Exif.shooting(Exif.parse(jpeg(photo()).buffer).tags), ...size, manual });
  near(full.pitch, 0, 1e-6); near(full.sunDirection, 55, 1);
});

// 坂の地面の点。高さ H のカメラの真下から、右・前に進んだ所
const hill = (v, right, forward, H) => at(v, right, forward, H - Camera.riseAt({ right, forward }, v));

test('道の2本の線から、地面の坂', () => {
  for (const [angle, direction, pitch, roll] of [[0, 0, -8, 1], [6, 0, 1, -1], [-5, 20, -12, 4], [12, -35, 0, 0]]) {
    const v = { ...view(pitch, roll), slope: { angle, direction } }, a = direction * Math.PI / 180;
    const along = (side, far) => hill(v, side * Math.cos(a) + far * Math.sin(a), far * Math.cos(a) - side * Math.sin(a), 40);
    const points = [along(-60, 100), along(-60, 600), along(90, 600), along(90, 120)];
    const r = Lines.slope(points, { ...v, slope: null });
    assert.equal(r.ok, true); near(r.angle, angle, 0.051); near(r.direction, direction, 0.051);
  }
  const v = view(-8, 0), p = (x, y) => at(v, x, y, 40);
  assert.equal(Lines.slope([p(-60, 80), p(60, 80), p(-300, 400), p(300, 400)], v).reason, 'aside');
  assert.equal(Lines.slope([p(-60, 100), p(-60, 101), p(60, 100), p(60, 600)], v).reason, 'short');
  assert.equal(Lines.slope([{ x: 900, y: 3800 }, { x: 900, y: 1000 }, { x: 2100, y: 3800 }, { x: 2100, y: 1000 }], view(0, 0)).reason, 'steep');
});

test('坂の上の物から、カメラの高さ', () => {
  const v = { ...view(-10, 2), slope: { angle: 8, direction: 15 } }, H = 45, s = Camera.riseAt({ right: 0, forward: 1 }, v);
  const ground = Lines.cameraHeight({ kind: 'ground', size: 50 * Math.hypot(1, s), points: [hill(v, 10, 120, H), hill(v, 10, 170, H)] }, v, RANGE);
  near(ground.height, H, 0.06);
  const down = H - Camera.riseAt({ right: 20, forward: 150 }, v);
  near(Lines.cameraHeight({ kind: 'upright', size: 20, points: [at(v, 20, 150, down), at(v, 20, 150, down - 20)] }, v, RANGE).height, H, 0.06);
});

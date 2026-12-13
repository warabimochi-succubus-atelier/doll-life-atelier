// 合成の計算（js/compose.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Compose, Take, Exif } = load();
const RAD = Math.PI / 180;
const tilted = (pitch, roll = 0) => Exif.shooting(Exif.parse(jpeg(photo({
  accel: [-Math.sin(roll * RAD) * Math.cos(pitch * RAD), -Math.cos(roll * RAD) * Math.cos(pitch * RAD), Math.sin(pitch * RAD)],
})).buffer).tags);
const size = { width: 3024, height: 4032 };
const makeSet = (pitch, roll) => ({ info: tilted(pitch, roll), ...size, manual: {}, cameraHeight: 145 });
const makeTake = (pitch, roll) => ({ info: tilted(pitch, roll), ...size });
const doll = { height: 60, fullHeight: 70 };
const marks = { top: { x: 1500, y: 1000 }, foot: { x: 1500, y: 3000 } };
const box = { left: 1200, top: 1000, right: 1800, bottom: 3000 };
const layoutFor = (set, changes) => ({ ...Compose.initial(set), foot: { x: 1512, y: 4032 * 0.9 }, marks, ...changes });

test('切り抜きの印：不透明な部分の上端と、足元の真ん中', () => {
  const w = 10, h = 100, data = new Uint8Array(w * h * 4);
  const fill = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * w + x) * 4 + 3] = 255; };
  assert.equal(Compose.findMarks(data, w, h), null);
  fill(4, 6, 20, 30); fill(2, 8, 30, 70); fill(2, 4, 70, 90); fill(6, 8, 70, 90); // 頭・体・両足
  fill(0, 1, 5, 6); // 離れた1画素のごみ
  assert.deepEqual(plain(Compose.findMarks(data, w, h)), { box: { left: 2, top: 20, right: 8, bottom: 90 }, top: { x: 5, y: 20 }, foot: { x: 5, y: 90 } });
});

test('足元の印が背景の足元に、上端の印が計算した高さに来る', () => {
  const set = makeSet(-12.2), layout = layoutFor(set);
  const r = Compose.place({ set, take: makeTake(0), doll, layout, box });
  near(r.computed, 847, 1); // tests/camera.test.js と同じ条件
  near(r.height, r.computed, 1e-9);
  const foot = Compose.apply(r.matrix, marks.foot), top = Compose.apply(r.matrix, marks.top);
  near(foot.x, layout.foot.x, 1e-6); near(foot.y, layout.foot.y, 1e-6);
  near(foot.y - top.y, r.computed, 0.01); near(top.x, foot.x, 0.01);
  near(r.frame[3].x - r.frame[0].x, 600 * r.computed / 2000, 0.01);
});

test('ドール写真の左右の傾きを戻し、背景の傾きに合わせる', () => {
  // 右に 10° 傾けて撮ったドール：写真の中では、左に 10° 倒れて写る（頭が左へずれる）
  const lean = { foot: { x: 1500, y: 3000 }, top: { x: 1500 - 2000 * Math.sin(10 * RAD), y: 3000 - 2000 * Math.cos(10 * RAD) } };
  const upright = (set, changes) => {
    const r = Compose.place({ set, take: makeTake(0, -10), doll, layout: layoutFor(set, { marks: lean, ...changes }), box });
    const f = Compose.apply(r.matrix, lean.foot), t = Compose.apply(r.matrix, lean.top);
    return { angle: Math.atan2(t.x - f.x, f.y - t.y) / RAD, height: Math.hypot(t.x - f.x, t.y - f.y), r };
  };
  const level = upright(makeSet(-2));
  near(level.angle, 0, 0.001); near(level.height, level.r.computed, 0.01);
  near(upright(makeSet(-2), { flip: true }).angle, 0, 0.001);
  near(upright(makeSet(-2, -5)).angle, -5, 0.001); // 背景を右に傾けて撮ったら、背景の中では左に倒す
  near(upright(makeSet(-2), { rotation: 7 }).angle, 7, 0.001); // 手で回すのは時計回りがプラス
  near(upright(makeSet(-2), { rotation: 7, flip: true }).angle, 7, 0.001);
});

test('左右反転：足元はそのままで、左右が入れ替わる', () => {
  const set = makeSet(-2), p = { x: 1700, y: 2000 };
  const at = (flip) => Compose.apply(Compose.place({ set, take: makeTake(0), doll, layout: layoutFor(set, { flip }), box }).matrix, p);
  near(at(false).x - 1512, 1512 - at(true).x, 0.01);
  near(at(false).y, at(true).y, 0.01);
  assert.ok(at(false).x > 1512);
});

test('高さの選び方と、置く面の高さ', () => {
  const set = makeSet(-2);
  const computed = (changes, d = doll) => Compose.place({ set, take: makeTake(0), doll: d, layout: layoutFor(set, changes), box }).computed;
  assert.ok(computed({ heightMode: 'full' }) > computed({}));
  near(computed({ heightMode: 'custom', customHeight: 60 }, null), computed({}), 1e-9);
  assert.ok(computed({ surfaceHeight: 40 }) > computed({}));
});

test('計算できないときは、理由を返し、手で決めた大きさを使う', () => {
  const set = makeSet(-2);
  const at = (changes, { s = set, d = doll } = {}) => { const r = Compose.place({ set: s, take: makeTake(0), doll: d, layout: layoutFor(set, { base: 500, factor: 1.2, ...changes }), box }); return [r.reason, r.height]; };
  assert.deepEqual(at({ foot: { x: 1500, y: 500 } }), ['horizon', 600]);
  assert.deepEqual(at({}, { d: null }), ['doll', 600]);
  assert.deepEqual(at({ heightMode: 'full' }, { d: { height: 60, fullHeight: null } }), ['doll', 600]);
  assert.deepEqual(at({}, { s: { ...set, info: Exif.shooting({}) } }), ['missing', 600]);
  // 連動を外したとき：計算した大きさは分かるが、使わない
  const [reason, height] = at({ auto: false });
  assert.equal(reason, null); near(height, 600, 1e-9);
});

test('足元を見下ろす角度での照合', () => {
  const set = makeSet(-2), take = { ...makeTake(-2), cutout: { ...size }, layout: layoutFor(set, { marks: { top: marks.top, foot: { x: 1512, y: 2016 } } }) };
  const r = Compose.lookDown({ set, take });
  near(r.doll, 2, 0.001);
  near(r.bg, 2 + Math.atan(0.4 * 4032 / 3028.4) / RAD, 0.01);
  const m = Take.match(set, take);
  assert.equal(m.items[0].key, 'lookDown');
  assert.equal(m.overall, 'retake');
  // 置き方を決める前と、切り抜きの画素数が元の写真と違うときは、カメラの傾きで比べる
  assert.equal(Take.match(set, { ...take, layout: null }).items[0].key, 'pitch');
  assert.equal(Take.match(set, { ...take, cutout: { width: 900, height: 1200 } }).items[0].key, 'pitch');
});

test('書き出す大きさは長辺 4032px まで', () => {
  assert.deepEqual(plain(Compose.outputSize({ width: 3024, height: 4032 })), { width: 3024, height: 4032 });
  assert.deepEqual(plain(Compose.outputSize({ width: 5712, height: 4284 })), { width: 4032, height: 3024 });
});

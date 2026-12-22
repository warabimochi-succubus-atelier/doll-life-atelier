// 見立ての身長（js/life.js）と、それに合わせた大きさ・撮る距離
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Life, Compose, Take, Guide, Camera, Choose, Exif } = load();
const RAD = Math.PI / 180, size = { width: 3024, height: 4032 };
const info = Exif.shooting(Exif.parse(jpeg(photo({ accel: [0, -Math.cos(10 * RAD), Math.sin(-10 * RAD)] })).buffer).tags);
const set = { info, ...size, manual: {}, cameraHeight: 145 }, take = { info, ...size };
const doll = { height: 26, fullHeight: 30 }, foot = { x: 1512, y: 4032 * 0.86 };
const box = { left: 1200, top: 1000, right: 1800, bottom: 3000 }, marks = { top: { x: 1500, y: 1000 }, foot: { x: 1500, y: 3000 } };
const place = (changes, { s = set, d = doll } = {}) => Compose.place({ set: s, take, doll: d, box, layout: { ...Compose.initial(s), foot, marks, ...changes } });

test('前に保存した置き方は実物大のまま。身長を選ぶと、その身長の人と同じ大きさになる', () => {
  const real = place({}), child = place({ life: 100 }), person = place({}, { d: { height: 100 } });
  const { life, lifeAuto, ...old } = Compose.initial(set);
  assert.equal(Compose.place({ set, take, doll, box, layout: { ...old, foot, marks } }).height, real.height);
  near(child.height, person.height, 1e-6);
  near(child.grow, 100 / 26, 1e-9); near(child.life, 100, 1e-9);
  near(real.grow, 1, 1e-9); near(real.life, 26, 1e-9);
  near(place({ life: 100, factor: 1.2 }).life, 120, 1e-9);
});

test('帽子込み・座りの高さは、体の割合のまま大きくする', () => {
  near(place({ life: 104, heightMode: 'full' }).height, place({}, { d: { height: 120 } }).height, 1e-6);
  near(place({ life: 104, heightMode: 'custom', customHeight: 15 }).height, place({}, { d: { height: 60 } }).height, 1e-6);
  near(place({ life: 100, heightMode: 'custom', customHeight: 40 }, { d: null }).life, 100, 1e-9); // ドールを選んでいなければ、入れた高さを身長とみなす
});

test('まだ選んでいないとき：立って撮った背景は最後に選んだ身長（なければ 100cm）、低い位置・手持ち・大きいドールは実物大', () => {
  const at = (s, d) => place(Life.start(d), { s: { ...set, ...s }, d }).life;
  near(at({}, doll), 100, 1e-9);
  near(at({}, { ...doll, life: 160 }), 160, 1e-9);
  near(at({}, { ...doll, life: 0 }), 26, 1e-9);
  near(at({ cameraHeight: 40 }, doll), 26, 1e-9);
  near(at({ template: 'hand' }, doll), 26, 1e-9);
  near(at({}, { height: 120 }), 120, 1e-9);
  assert.equal(place({ part: 'up', life: 100 }).life, null);
});

test('家で撮る距離と高さは、大きくする倍率で割る。見下ろす角度は変わらない', () => {
  const real = Guide.spot(set, foot), small = Guide.spot(set, foot, null, 4);
  near(small.distance, real.distance / 4, 1e-9); near(small.height, 145 / 4, 1e-9);
  near(small.height / small.distance, real.height / real.distance, 1e-9);
  assert.equal(real.close, false); assert.equal(Guide.spot(set, foot, null, 10).close, true);
  assert.equal(Life.guide(set, doll), 100); assert.equal(Life.guide({ ...set, guideLife: 0 }, doll), 0);
  assert.equal(Life.guideRatio(set, null), 1);
  assert.equal(Life.guide({ ...set, cameraHeight: 40 }, doll), 0);
});

test('家と現地の比較も、大きくする倍率で割った値と比べる', () => {
  const marker = { height: 145 / 4, distance: Guide.spot(set, foot).distance / 4 }, layout = { part: 'full', foot, life: 104 };
  const r = Take.homeCompare(set, { ...take, marker, layout }, doll);
  assert.equal(r.heightOff, false); assert.equal(r.near, false); near(r.grow, 4, 1e-9);
  assert.equal(Take.homeCompare(set, { ...take, marker, layout: { part: 'full', foot } }, doll).near, true); // 実物大なら近すぎる
  assert.deepEqual(plain(Compose.distanceGap(200, 60, 4)), { far: 200, home: 60, want: 50, near: false });
});

test('見くらべて選ぶ：初めは実物大と決まった身長。選ぶと細かくなる', () => {
  const s = Choose.startLife(100, 26), o = Choose.options(s, Life.RANGE);
  assert.deepEqual(plain(o), [26, 60, 100, 130, 160]);
  assert.deepEqual(plain(Choose.options(Choose.startLife(115, 26), Life.RANGE)).length, 5);
  assert.ok(Choose.options(Choose.startLife(115, 26), Life.RANGE).includes(115));
  assert.deepEqual(plain(Life.choices(58)), [58, 100, 130, 160]);
  const next = Choose.pick(s, 160), fine = Choose.options(next, Life.RANGE);
  assert.equal(fine[2], 160); near(fine[4], 230.4, 1e-6);
  assert.equal(Choose.pick(next, fine[3]).round, 2);
});

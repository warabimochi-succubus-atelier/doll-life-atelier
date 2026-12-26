// 見立ての身長（js/life.js）と、それに合わせた大きさ・撮る距離
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Life, Compose, Take, Guide, Camera, Choose, Exif } = load();
const RAD = Math.PI / 180, size = { width: 3024, height: 4032 };
const info = Exif.shooting(Exif.parse(jpeg(photo({ accel: [0, -Math.cos(10 * RAD), Math.sin(-10 * RAD)] })).buffer).tags);
const set = { info, ...size, manual: {}, cameraHeight: 145 }, take = { info, ...size };
const doll = { height: 26 }, foot = { x: 1512, y: 4032 * 0.86 };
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

test('座りなどの高さは、体の割合のまま大きくする', () => {
  near(place({ life: 104, heightMode: 'custom', customHeight: 30 }).height, place({}, { d: { height: 120 } }).height, 1e-6);
  near(place({ life: 104, heightMode: 'custom', customHeight: 15 }).height, place({}, { d: { height: 60 } }).height, 1e-6);
  near(place({ life: 100, heightMode: 'custom', customHeight: 40 }, { d: null }).life, 100, 1e-9); // ドールを選んでいなければ、入れた高さを身長とみなす
});

test('まだ選んでいないとき：立って撮った背景は最後に選んだ身長（なければ、外は 160cm・家の中は 130cm・引きの構図は 100cm）、手持ち・大きいドールは実物大', () => {
  const at = (s, d) => place(Life.start(d, { ...set, ...s }), { s: { ...set, ...s }, d }).life;
  near(at({}, doll), 160, 1e-9);
  near(at({ weather: '室内' }, doll), 130, 1e-9);
  near(at({ story: 'hall' }, doll), 130, 1e-9);
  near(at({ weather: '曇り', story: 'walk' }, doll), 160, 1e-9);
  near(at({ template: 'far' }, doll), 100, 1e-9);
  near(at({}, { ...doll, lives: { out: 0 } }), 26, 1e-9);
  near(at({ template: 'hand' }, doll), 26, 1e-9);
  near(at({}, { height: 170 }), 170, 1e-9);
  assert.equal(place({ part: 'up', life: 100 }).life, null);
});

test('選んだ身長は、家の中と外で別々に覚える', () => {
  const home = { ...set, weather: '室内' }, d = { ...doll, lives: Life.withKept(doll, home, Life.toKeep(doll, home, 110)) };
  assert.equal(Life.kept(d, home), 110); assert.equal(Life.kept(d, set), undefined);
  assert.equal(Life.start(d, home).life, 110); assert.equal(Life.start(d, set).life, 160);
  assert.deepEqual(plain(Life.withKept(d, set, 90)), { home: 110, out: 90 });
});

test('低い位置から撮った背景でも、初めは立って撮ったときと同じ大きさに写る', () => {
  const at = (h, d = doll, more = {}) => { const s = { ...set, cameraHeight: h, ...more }; return place(Life.start(d, s), { s, d }); };
  const stand = at(145);
  for (const h of [100, 70, 40]) near(at(h).height / stand.height, 1, 0.02);
  near(at(70).life, 77, 1e-9); near(at(40).life, 44, 1e-9); near(at(40, doll, { weather: '室内' }).life, 36, 1e-9);
  near(at(15).life, 26, 1e-9); // 地面に置いて撮った背景では、実物大のほうが大きい
  near(at(200).life, 160, 1e-9);
  // 低い背景で選んだ身長は、立って撮った背景での値にして覚える
  const lowSet = { ...set, cameraHeight: 40 }, kept = (life) => ({ ...doll, lives: Life.withKept(doll, lowSet, Life.toKeep(doll, lowSet, life)) });
  near(at(40, kept(50)).life, 50, 1e-9); near(at(145, kept(50)).life, 181, 1e-9);
  near(at(40, kept(0)).life, 26, 1e-9); near(at(145, kept(0)).life, 94, 1e-9); // 実物大
});

test('0.75.1 までに置いて、大きさを選んでいない合成は変わらない', () => {
  const old = (s) => place({ life: 100, lifeAuto: true }, { s: { ...set, ...s } }).life;
  near(old({}), 100, 1e-9); near(old({ cameraHeight: 70 }), 26, 1e-9); near(old({ template: 'hand' }), 26, 1e-9);
});

test('家で撮る距離と高さは、大きくする倍率で割る。見下ろす角度は変わらない', () => {
  const real = Guide.spot(set, foot), small = Guide.spot(set, foot, null, 4);
  near(small.distance, real.distance / 4, 1e-9); near(small.height, 145 / 4, 1e-9);
  near(small.height / small.distance, real.height / real.distance, 1e-9);
  assert.equal(real.close, false); assert.equal(Guide.spot(set, foot, null, 10).close, true);
  assert.equal(Life.guide(set, doll), 160); assert.equal(Life.guide({ ...set, weather: '室内' }, doll), 160); assert.equal(Life.guide({ ...set, guideLife: 0 }, doll), 0);
  assert.equal(Life.guideRatio(set, null), 1);
  assert.equal(Life.guide(set, { height: 170 }), 0); // 160cm より大きいドールは実物大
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

test('撮影ガイドの大きさ：背景ごとの値、ドールの設定、160cm の順に使う', () => {
  const d = { ...doll, standAs: 130 };
  assert.equal(Life.guide(set, d), 130); assert.equal(Life.guide({ ...set, guideLife: null }, d), 130);
  assert.equal(Life.guide({ ...set, guideLife: 100 }, d), 100); assert.equal(Life.guide({ ...set, guideLife: 0 }, d), 0);
  assert.equal(Life.guide(set, { ...doll, standAs: 148.5 }), 148.5);
  for (const cm of [26, 20]) { assert.equal(Life.guide(set, { ...doll, standAs: cm }), 0); assert.equal(Life.guide({ ...set, guideLife: cm }, d), 0); } // 身長以下なら実物大
  assert.equal(Life.guide(set, { ...doll, standAs: 0 }), 0); assert.equal(Life.guideRatio(set, { ...doll, standAs: 0 }), 1);
  assert.equal(Life.guide(set, { ...doll, standAs: null }), 160);
  for (const s of [{ cameraHeight: 70 }, { cameraHeight: 15 }, { template: 'far' }, { template: 'hand' }, { story: 'hall' }]) assert.equal(Life.guide({ ...set, ...s }, d), 130); // カメラの高さや、前の版で選んだ場面・撮り方では変えない
});

test('PC：まだ置いていないドール写真は、背景に合わせた初めの大きさで比べる', () => {
  const cm = (s) => Life.forTake({ ...set, ...s }, {}, doll) * doll.height;
  near(cm({}), 160, 1e-9); near(cm({ weather: '室内' }), 130, 1e-9); near(cm({ story: 'hall' }), 130, 1e-9);
  near(cm({ template: 'far' }), 100, 1e-9); near(cm({ template: 'hand' }), 26, 1e-9);
  near(cm({ cameraHeight: 40 }), 44, 1e-9); near(cm({ cameraHeight: 15 }), 26, 1e-9);
});

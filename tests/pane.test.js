// 窓の中に置く（js/pane.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Pane, Mask, Compose } = load();
const w = 20, h = 20, bgSize = { width: 2000, height: 2000 };
const fill = (c) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) d.set(c, i); return d; };
const at = (d, x, y) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
const sum = (c) => c[0] + c[1] + c[2];
const NONE = [0, 0, 0, 0], ALL = [0, 0, 0, 255];
const options = (values) => ({ view: { x: 0, y: 0, k: 1 }, glass: { x: 0, y: 0, width: w, height: h }, light: { x: 10, y: 6 }, values: { reflect: 100, room: 60, warmth: 70, ...values } });
// 左半分だけがガラス
function half() { const m = fill(NONE); for (let y = 0; y < h; y++) for (let x = 0; x < w / 2; x++) m[(y * w + x) * 4 + 3] = 255; return m; }

test('ガラスの外は変えない', () => {
  const base = fill([90, 100, 110, 255]);
  Pane.compose(base, fill([240, 200, 190, 255]), fill(NONE), half(), w, h, options({}));
  assert.deepEqual(at(base, 15, 6), [90, 100, 110]);
  assert.notDeepEqual(at(base, 5, 6), [90, 100, 110]);
});

test('部屋の明かりが 0 で、ドールのいない所は、元の写真のまま', () => {
  const base = fill([90, 100, 110, 255]);
  Pane.compose(base, fill(NONE), fill(NONE), fill(ALL), w, h, options({ room: 0, reflect: 5 }));
  assert.deepEqual(at(base, 5, 6), [90, 100, 110]); // 映り込みを弱めるのは、ドールに重なる所だけ
});

test('映り込みを弱めるほど、ドールに重なる明るい景色が消える', () => {
  const shown = (reflect) => { const base = fill([230, 235, 240, 255]); Pane.compose(base, fill([60, 40, 40, 255]), fill(NONE), fill(ALL), w, h, options({ reflect })); return sum(at(base, 5, 6)); };
  assert.ok(shown(100) > shown(40) && shown(40) > shown(5));
});

test('明かりは暖かいほど赤く、強いほど明るい。影の所は暗い', () => {
  const lit = (values, shade = NONE) => { const base = fill([20, 20, 20, 255]); Pane.compose(base, fill(NONE), fill(shade), fill(ALL), w, h, options(values)); return at(base, 10, 6); };
  const cool = lit({ warmth: 0 }), warm = lit({ warmth: 100 });
  assert.ok(warm[0] - warm[2] > cool[0] - cool[2] + 30);
  assert.ok(sum(lit({ room: 100 })) > sum(lit({ room: 30 })));
  assert.ok(sum(lit({}, [0, 0, 0, 200])) < sum(lit({})));
});

test('細かさを変えても、同じ所は同じ色になる（見本と書き出し）', () => {
  const small = fill([60, 70, 80, 255]), part = fill([60, 70, 80, 255]), o = options({});
  Pane.compose(small, fill(NONE), fill(NONE), fill(ALL), w, h, o);
  Pane.compose(part, fill(NONE), fill(NONE), fill(ALL), w, h, { ...o, view: { x: 5, y: 5, k: 0.5 } });
  // part の (3, 5) の中心は背景の (6.75, 7.75)。small の (6, 7) の中心 (6.5, 7.5) の近く
  at(part, 3, 5).forEach((v, c) => near(v, at(small, 6, 7)[c], 3));
});

test('映り込みの初めの値は、顔の辺りの明るさで決まる', () => {
  const pane = { ...Pane.create(bgSize) }; pane.data.fill(255);
  const photo = fill([10, 10, 10, 255]); // 下は暗く、上（顔の辺り）だけ明るい
  for (let y = 0; y < 8; y++) for (let x = 0; x < w; x++) photo.set([220, 225, 230, 255], (y * w + x) * 4);
  const of = (y) => Pane.reflection({ data: photo, width: w, height: h }, pane, bgSize, { x: 1000, y, r: 150 });
  assert.ok(of(400) < 10);
  assert.equal(of(1500), 60);
});

test('顔の位置は、置いた向きの頭の先と足元から決まる', () => {
  const f = Pane.face([0.5, 0, 0, 0.5, 100, 200], { top: { x: 400, y: 0 }, foot: { x: 400, y: 2000 } });
  assert.deepEqual(plain(f), { x: 300, y: 300, r: 90 });
});

test('保存した窓を読み戻す。大きさの違う背景では使わない。選んだ所がなければ保存しない', () => {
  const p = Pane.create(bgSize);
  assert.equal(Pane.pack(p), null);
  p.data[5] = 255;
  Object.assign(p, { glass: false, reflect: 30, room: 10, warmth: 0 });
  const back = Pane.restore(Pane.pack(p), bgSize);
  assert.deepEqual({ ...plain({ ...back, data: null }), at: back.data[5] }, { width: 1024, height: 1024, data: null, glass: false, out: false, reflect: 30, room: 10, warmth: 0, at: 255 });
  assert.equal(Pane.restore(Pane.pack(p), { width: 1000, height: 2000 }), null);
  assert.equal(Pane.restore(null, bgSize), null);
});

test('仕上げの初めの値：背景をぼかさず、部屋の影を使う。色合わせは、ガラスがあるときだけ 0 にする', () => {
  const closed = Pane.finish({ glass: true }), open = Pane.finish({ glass: false });
  assert.deepEqual([closed.blur, closed.shadowSource, closed.brightness], [0, 'soft', 0]);
  assert.equal('brightness' in open, false);
});

test('切り抜きの切れ目が窓枠に隠れていれば、見えていない', () => {
  const s = { set: bgSize, box: { left: 0, right: 100, top: 0, bottom: 100 }, cut: { bottom: true } }, matrix = [5, 0, 0, 5, 500, 500];
  assert.equal(Compose.cutVisible(s, matrix), true);
  assert.equal(Compose.cutVisible(s, matrix, (p) => p.y < 900), false);
  assert.equal(Compose.cutVisible(s, matrix, (p) => p.x > 700), true);
});

test('窓の様子：部屋の中から外を見る窓は、ガラスを重ねず、前の版で保存した窓は変わらない', () => {
  for (const state of ['closed', 'open', 'out']) assert.equal(Pane.stateOf(Pane.fromState(state)), state);
  assert.equal(Pane.fromState('out').glass, false);
  assert.equal(Pane.stateOf({ glass: true }), 'closed');
  assert.equal(Pane.stateOf({ glass: false }), 'open');
  const p = Pane.create(bgSize);
  p.data[5] = 255;
  Object.assign(p, Pane.fromState('out'));
  assert.equal(Pane.stateOf(Pane.restore(Pane.pack(p), bgSize)), 'out');
});

test('部屋の中から外を見る窓の影：晴れと夕方は太陽の影、ほかは足元のやわらかい影', () => {
  const out = { glass: false, out: true };
  for (const weather of ['晴れ', '夕方']) assert.deepEqual(plain(Pane.finish(out, weather)), { blur: 0 });
  for (const weather of ['曇り', '雨', '日陰', '夜', null]) assert.deepEqual([Pane.finish(out, weather).shadowSource, Pane.finish(out, weather).contact], ['soft', 85]);
  assert.equal(Pane.finish({ glass: true }, '晴れ').shadowSource, 'soft'); // 部屋の中のドールには、日の影を付けない
});

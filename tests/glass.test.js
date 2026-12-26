// 窓のガラスを「枠で囲む」で選ぶ計算（js/glass.js）。図形で作った範囲で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Glass } = load();
const w = 100, h = 100;
const rect = (m, x0, y0, x1, y1, v = 1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = v; return m; };
const blank = () => new Uint8Array(w * h);
const P = (x, y) => ({ x, y }), box = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });
// 操作を1つ進める。answer：モデルの答えの代わり
const step = (state, s, answer, data = null) => Glass.apply(state, Glass.target(state, s), s, answer, w, h, data);

test('離れた小さい塊を消し、小さい穴を埋める。大きい穴と、外すとクリックした穴は残す', () => {
  const m = rect(blank(), 10, 10, 80, 80);
  rect(m, 90, 90, 94, 94); rect(m, 20, 20, 26, 26, 0); rect(m, 40, 20, 46, 26, 0); rect(m, 30, 40, 60, 70, 0);
  const c = Glass.clean(m, w, h, [P(42, 22)]), at = (x, y) => c[y * w + x];
  assert.deepEqual([at(92, 92), at(22, 22), at(42, 22), at(45, 55), at(15, 15)], [0, 1, 0, 0, 1]);
});

test('端まで続く細いすき間を埋める。広いすき間と、外すとクリックしたすき間は残す', () => {
  const m = rect(blank(), 0, 0, 100, 100);
  rect(m, 0, 20, 100, 22, 0); rect(m, 0, 40, 100, 42, 0); rect(m, 0, 60, 100, 66, 0);
  const c = Glass.clean(m, w, h, [P(70, 41)]), at = (y) => c[y * w + 50];
  assert.deepEqual([at(20), at(21), at(40), at(63)], [1, 1, 0, 0]);
});

test('枠があれば中に点を2つ置き、クリックを加える。外す所の近くには置かない', () => {
  const b = box(10, 0, 30, 100), ask = (ins, outs, v = b) => plain(Glass.prompt({ box: v, ins, outs }));
  assert.deepEqual(ask([], []), { points: [P(20, 25), P(20, 75), P(10, 0), P(30, 100)], labels: [1, 1, 2, 3] });
  assert.deepEqual(ask([P(15, 50)], [P(28, 50)]).labels, [1, 0, 1, 1, 2, 3]);
  assert.deepEqual(ask([], [P(20, 80)]).points, [P(20, 80), P(20, 25), P(10, 0), P(30, 100)]);
  assert.deepEqual(ask([P(5, 6)], [], null), { points: [P(5, 6), P(0, 0)], labels: [1, -1] });
});

test('クリックは、枠の中か近くのガラスを直す。遠ければ新しいガラスにし、外すときは何もしない', () => {
  const state = { base: null, panes: [{ box: box(0, 0, 40, 100), ins: [], outs: [], mask: blank() }, { box: box(50, 0, 80, 100), ins: [], outs: [], mask: blank() }] };
  assert.equal(Glass.target(state, { in: P(20, 50) }).at, 0);
  assert.equal(Glass.target(state, { out: P(60, 50) }).at, 1);
  assert.equal(Glass.target(state, { in: P(83, 50) }).at, 1);
  assert.equal(Glass.target(state, { in: P(95, 50) }).at, 2);
  assert.equal(Glass.target(state, { out: P(95, 50) }), null);
  assert.equal(Glass.target(Glass.EMPTY, { out: P(5, 5) }), null);
});

test('同じガラスを囲み直すと置き換え、別のガラスなら足す', () => {
  const one = step(Glass.EMPTY, { box: box(0, 0, 40, 100) }, rect(blank(), 0, 0, 60, 100));
  const again = step(one, { box: box(2, 0, 42, 98) }, rect(blank(), 0, 0, 40, 100));
  assert.equal(again.panes.length, 1);
  assert.equal(again.panes[0].mask[50 * w + 50], 0);
  assert.equal(step(again, { box: box(50, 0, 90, 100) }, rect(blank(), 50, 0, 90, 100)).panes.length, 2);
  assert.equal(one.panes[0].mask[50 * w + 50], 1); // 前の様子は書き換えない（「1つ戻す」で使う）
});

test('足すクリックでは減らさず、外すクリックでは増やさない。何も選べなければ null', () => {
  const one = step(Glass.EMPTY, { box: box(0, 0, 40, 100) }, rect(blank(), 0, 0, 40, 100));
  const more = step(one, { in: P(42, 50) }, rect(blank(), 20, 0, 50, 100)).panes[0].mask;
  assert.deepEqual([more[10], more[45], more[60]], [1, 1, 0]);
  const less = step(one, { out: P(5, 50) }, rect(blank(), 20, 0, 50, 100)).panes[0].mask;
  assert.deepEqual([less[10], less[30], less[45]], [0, 1, 0]);
  assert.equal(step(Glass.EMPTY, { box: box(0, 0, 40, 100) }, blank()), null);
});

test('前に選んであった所を残して足し、縁をならす', () => {
  const data = blank(); data[90 * w + 90] = 200;
  const one = step(Glass.EMPTY, { box: box(0, 0, 40, 100) }, rect(blank(), 0, 0, 40, 100), data);
  const two = step(one, { box: box(50, 0, 80, 100) }, rect(blank(), 50, 0, 80, 100), blank());
  const m = Glass.compose(two, w, h), at = (x, y) => m[y * w + x];
  assert.deepEqual([at(90, 90), at(20, 50), at(60, 50), at(39, 50), at(40, 50), at(45, 50)], [200, 255, 255, 170, 85, 0]);
});

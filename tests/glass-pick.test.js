// 試作（prototypes/glass-pick/glass.js）の計算。図形で作った範囲で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = 'prototypes/glass-pick/glass.js';
const G = vm.runInThisContext(`${fs.readFileSync(path.join(__dirname, '..', file), 'utf8')}\nGlass`, { filename: file });
const w = 100, h = 100;
const rect = (m, x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = v; return m; };

test('離れた小さい塊を消し、小さい穴を埋める。大きい穴と、外すとクリックした穴は残す', () => {
  const m = rect(new Uint8Array(w * h), 10, 10, 80, 80, 1);
  rect(m, 90, 90, 94, 94, 1); rect(m, 20, 20, 26, 26, 0); rect(m, 40, 20, 46, 26, 0); rect(m, 30, 40, 60, 70, 0);
  const c = G.clean(m, w, h, [[42, 22]]), at = (x, y) => c[y * w + x];
  assert.deepEqual([at(92, 92), at(22, 22), at(42, 22), at(45, 55), at(15, 15)], [0, 1, 0, 0, 1]);
});

test('枠があれば中に点を2つ置き、クリックを加える。外す所の近くには置かない', () => {
  assert.deepEqual(G.prompt([10, 0, 30, 100], [], []), { points: [[20, 25], [20, 75], [10, 0], [30, 100]], labels: [1, 1, 2, 3] });
  assert.deepEqual(G.prompt([10, 0, 30, 100], [[15, 50]], [[28, 50]]).labels, [1, 0, 1, 1, 2, 3]);
  assert.deepEqual(G.prompt([10, 0, 30, 100], [], [[20, 80]]).points, [[20, 80], [20, 25], [10, 0], [30, 100]]);
  assert.deepEqual(G.prompt(null, [[5, 6]], []), { points: [[5, 6], [0, 0]], labels: [1, -1] });
});

test('足すときは減らさず、外すときは増やさない', () => {
  assert.deepEqual([...G.merge(Uint8Array.of(1, 1, 0, 0), Uint8Array.of(1, 0, 1, 0), true)], [1, 1, 1, 0]);
  assert.deepEqual([...G.merge(Uint8Array.of(1, 1, 0, 0), Uint8Array.of(1, 0, 1, 0), false)], [1, 0, 0, 0]);
  assert.deepEqual([...G.merge(null, Uint8Array.of(0, 1), true)], [0, 1]);
});

test('奥行きの段差で止まる', () => {
  const data = new Uint16Array(w * h).fill(20000); rect(data, 50, 0, 60, 100, 40000);
  const m = G.byDepth({ width: w, height: h, data }, w, h, [[10, 10]], 0.04);
  assert.deepEqual([m[5 * w + 30], m[5 * w + 55], m[5 * w + 80]], [1, 0, 0]);
});

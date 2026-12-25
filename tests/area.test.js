// 手前に重ねる所の選び方（js/area.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Area, Mask } = load();
const w = 200, h = 150;
// 明るい空の前に、灰色の柱（x 80〜120）。柱には暗いしみがあり、となりの同じ色の塀（x 150〜）とは、高さ2画素の線でつながっている
function photo() {
  const d = new Uint8ClampedArray(w * h * 4);
  const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set([...c, 255], (y * w + x) * 4); };
  rect(0, 0, w, h, [200, 220, 240]);
  rect(80, 0, 120, h, [120, 118, 112]);
  rect(150, 0, w, h, [120, 118, 112]);
  rect(120, 70, 150, 72, [120, 118, 112]);
  rect(95, 40, 101, 46, [30, 30, 30]);
  return d;
}
const total = (a) => a.reduce((s, v) => s + v, 0) / 255;

test('クリックした柱だけを選び、しみは埋め、細い線の先へは広がらない', () => {
  const a = Area.pick(photo(), w, h, 90, 120, 35);
  near(total(a), 40 * h, 60);
  assert.equal(a[43 * w + 98], 255);
  assert.equal(a[120 * w + 170], 0);
  assert.equal(a[120 * w + 40], 0);
});

test('壁をクリックしても、壁に開いた入口は選ばない', () => {
  const d = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 0; i < w * h; i++) d.set([150, 140, 130], i * 4);
  for (let y = 40; y < 110; y++) for (let x = 70; x < 130; x++) d.set([40, 90, 60], (y * w + x) * 4);
  const a = Area.pick(d, w, h, 20, 20, 35);
  assert.equal(a[75 * w + 100], 0);
  near(total(a), w * h - 60 * 70, 60);
});

test('囲んだ中を選ぶ。縁の画素は、かかっている割合になる', () => {
  const a = Area.polygon(w, h, [{ x: 10.5, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 100 }, { x: 10.5, y: 100 }]);
  near(total(a), 49.5 * 80, 1);
  near(a[50 * w + 10], 128, 1);
  assert.equal(a[50 * w + 9], 0);
  assert.equal(a[50 * w + 11], 255);
});

test('斜めの辺でも、面積が合う。点の回る向きと、写真の外の点は問わない', () => {
  const p = [{ x: 20, y: 20 }, { x: 120, y: 40 }, { x: 60, y: 130 }];
  near(total(Area.polygon(w, h, p)), (100 * 110 - 40 * 20) / 2, 6);
  assert.deepEqual([...Area.polygon(w, h, p)], [...Area.polygon(w, h, [...p].reverse())]);
  near(total(Area.polygon(w, h, [{ x: -50, y: -50 }, { x: 100, y: -50 }, { x: 100, y: 300 }, { x: -50, y: 300 }])), 100 * h, 1);
});

test('外側を選ぶと、内側を選んだ残りになる', () => {
  const p = [{ x: 30, y: 10.3 }, { x: 90.7, y: 25 }, { x: 70, y: 120 }], a = Area.polygon(w, h, p), b = Area.polygon(w, h, p, true);
  for (let i = 0; i < a.length; i++) near(a[i] + b[i], 255, 1);
});

test('前景マスクに足しても、前に塗った所は弱めない', () => {
  const m = Mask.create({ width: 2000, height: 1500 }), area = new Uint8Array(m.whole.length);
  m.whole[0] = 200; m.color[1] = 90; area[0] = 100; area[2] = 255;
  Area.add(m, area);
  assert.deepEqual([m.whole[0], m.whole[1], m.whole[2], m.color[1]], [200, 0, 255, 90]);
});

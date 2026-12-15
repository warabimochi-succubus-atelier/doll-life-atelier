// 前景マスク（js/mask.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Mask } = load();
const bg = { width: 4032, height: 3024 };

test('マスクの大きさは、背景の長辺を 1024 画素にしたもの', () => {
  assert.deepEqual(plain(Mask.size(bg)), { width: 1024, height: 768 });
  const m = Mask.create(bg);
  assert.equal(m.color.length, 1024 * 768);
  assert.equal(Mask.bounds(m), null);
});

test('緑らしさ：草や葉は高く、空・土・肌・暗い所は低い', () => {
  assert.ok(Mask.key(70, 130, 50) > 0.95); // 草
  assert.ok(Mask.key(40, 70, 35) > 0.6); // 日陰の葉
  for (const [r, g, b] of [[150, 190, 240], [120, 95, 70], [230, 190, 170], [6, 9, 5], [128, 128, 128]]) assert.ok(Mask.key(r, g, b) < 0.05, `${r},${g},${b}`);
});

test('塗る・消す。塗る範囲は線分の周りで、縁はぼける', () => {
  const m = Mask.create(bg);
  Mask.stroke(m, { x: 100, y: 100 }, { x: 200, y: 100 }, 10, 'color');
  const at = (x, y, a = m.color) => a[y * m.width + x];
  assert.equal(at(150, 100), 255); assert.equal(at(150, 120), 0); assert.ok(at(150, 108) > 0 && at(150, 108) < 255);
  assert.equal(at(150, 100, m.whole), 0);
  assert.deepEqual(plain(Mask.bounds(m)), plain(Mask.bounds(m)));
  const b = Mask.bounds(m);
  assert.ok(b.x >= 89 && b.x + b.width <= 211 && b.y >= 89 && b.y + b.height <= 111);
  Mask.stroke(m, { x: 150, y: 100 }, { x: 150, y: 100 }, 20, 'erase');
  assert.equal(at(150, 100), 0); assert.equal(at(110, 100), 255);
  Mask.stroke(m, { x: 0, y: 0 }, { x: 0, y: 0 }, 5, 'whole');
  assert.equal(at(1, 1, m.whole), 255);
});

test('手前に描く画像：色で選んだ所は緑の画素だけ、そのまま塗った所は全部', () => {
  const px = [70, 130, 50, 255, 150, 190, 240, 255, 150, 190, 240, 255];
  const cover = [255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0];
  Mask.apply(px, cover);
  assert.ok(px[3] > 240); assert.equal(px[7], 0); assert.equal(px[11], 255);
});

test('保存したマスクは、背景の大きさが同じときだけ戻す', () => {
  const m = Mask.create(bg);
  m.whole[5] = 9;
  const r = Mask.restore({ ...m, color: Array.from(m.color), whole: Array.from(m.whole) }, bg);
  assert.equal(r.whole[5], 9);
  assert.equal(Mask.restore(m, { width: 3024, height: 4032 }), null);
  assert.equal(Mask.restore(null, bg), null);
});

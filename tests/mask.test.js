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

test('枯れ草らしさ：穂や枯れ葉は高く、砂利・アスファルト・壁・緑の草・空・暗い所は低い', () => {
  assert.ok(Mask.dryKey(232, 212, 170) > 0.95); // 穂
  assert.ok(Mask.dryKey(170, 135, 105) > 0.95); // 枯れた葉
  for (const [r, g, b] of [[150, 158, 167], [74, 74, 72], [175, 173, 170], [70, 130, 50], [150, 190, 240], [12, 8, 4]]) assert.ok(Mask.dryKey(r, g, b) < 0.05, `${r},${g},${b}`);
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
  Mask.stroke(m, { x: 500, y: 500 }, { x: 500, y: 500 }, 5, 'dry');
  assert.equal(at(500, 500, m.dry), 255); assert.equal(at(500, 500), 0); assert.equal(at(500, 500, m.whole), 0);
  Mask.stroke(m, { x: 500, y: 500 }, { x: 500, y: 500 }, 20, 'erase');
  assert.equal(at(500, 500, m.dry), 0);
});

test('枯れ草だけを塗ったマスクも、塗ってある範囲に入れる', () => {
  const m = Mask.create(bg);
  m.dry[3 * m.width + 7] = 200;
  assert.deepEqual(plain(Mask.bounds(m)), { x: 7, y: 3, width: 1, height: 1 });
});

test('手前に描く画像：色で選んだ所は緑の画素だけ、そのまま塗った所は全部', () => {
  const px = [70, 130, 50, 255, 150, 190, 240, 255, 150, 190, 240, 255];
  const cover = [255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0];
  Mask.apply(px, cover);
  assert.ok(px[3] > 240); assert.equal(px[7], 0); assert.equal(px[11], 255);
  // 枯れ草で塗った所（B）は枯れ草の色だけ。緑と両方で塗った所は、どちらかに当たれば手前にする
  const dry = [232, 212, 170, 255, 150, 158, 167, 255, 70, 130, 50, 255, 70, 130, 50, 255];
  Mask.apply(dry, [0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 0, 255, 0]);
  assert.ok(dry[3] > 240); assert.equal(dry[7], 0); assert.equal(dry[11], 0); assert.ok(dry[15] > 240);
});

test('保存したマスクは、背景の大きさが同じときだけ戻す', () => {
  const m = Mask.create(bg);
  m.whole[5] = 9;
  const r = Mask.restore({ ...m, color: Array.from(m.color), whole: Array.from(m.whole) }, bg);
  assert.equal(r.whole[5], 9);
  // 前の版で保存したマスク（dry がない）は、枯れ草を塗っていないものとして開く
  const { dry, ...old } = m, o = Mask.restore(old, bg);
  assert.equal(o.whole[5], 9); assert.equal(o.dry.length, 1024 * 768); assert.ok(!o.dry.some((v) => v));
  m.dry[8] = 7;
  assert.equal(Mask.restore(m, bg).dry[8], 7);
  assert.equal(Mask.restore(m, { width: 3024, height: 4032 }), null);
  assert.equal(Mask.restore(null, bg), null);
});

// ---- 切り抜きの消しブラシ ----
const cut = { width: 1500, height: 3000 };

test('消しマスクは、切り抜きの長辺を 1024 画素にしたもの。消す・戻す', () => {
  const m = Mask.createSingle(cut);
  assert.deepEqual([m.width, m.height, m.data.length], [512, 1024, 512 * 1024]);
  assert.equal(Mask.painted(m), false);
  Mask.strokeSingle(m, { x: 100, y: 500 }, { x: 100, y: 700 }, 8, false);
  const at = (x, y) => m.data[y * m.width + x];
  assert.equal(at(100, 600), 255); assert.equal(at(120, 600), 0); assert.ok(at(106, 600) > 0 && at(106, 600) < 255);
  assert.equal(Mask.painted(m), true);
  Mask.strokeSingle(m, { x: 100, y: 600 }, { x: 100, y: 600 }, 20, true);
  assert.equal(at(100, 600), 0); assert.equal(at(100, 520), 255);
  assert.deepEqual(plain(Mask.bounds(m)), plain(Mask.bounds(m)));
  assert.ok(Mask.bounds(m).y >= 491);
  Mask.strokeSingle(m, { x: 100, y: 450 }, { x: 100, y: 750 }, 20, true);
  assert.equal(Mask.painted(m), false);
  assert.equal(Mask.bounds(m), null);
});

test('消した強さの分だけ、切り抜きの不透明さを下げる（大きさの違う画像にも重ねられる）', () => {
  const m = { width: 4, height: 2, data: new Uint8Array([255, 0, 0, 0, 0, 0, 0, 128]) };
  const rgba = new Uint8ClampedArray(8 * 4 * 4).fill(255);
  Mask.applyErase(rgba, 8, 4, m);
  const a = (x, y) => rgba[(y * 8 + x) * 4 + 3];
  assert.deepEqual([a(0, 0), a(1, 1), a(2, 0), a(7, 3), a(6, 2)], [0, 0, 255, 127, 127]);
  assert.equal(rgba[0], 255); // 色は変えない
});

test('保存した消しマスクは、切り抜きの大きさが同じときだけ戻す', () => {
  const m = Mask.createSingle(cut);
  m.data[7] = 200;
  assert.equal(Mask.restoreSingle({ ...m, data: Array.from(m.data) }, cut).data[7], 200);
  assert.equal(Mask.restoreSingle(m, { width: 3000, height: 1500 }), null);
  assert.equal(Mask.restoreSingle(null, cut), null);
});

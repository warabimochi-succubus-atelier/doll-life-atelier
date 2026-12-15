// 書き出す範囲の切り取り（js/crop.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Crop, Compose } = load();
const size = { width: 3024, height: 4032 };

test('角を動かすと、反対の角は動かない。写真の外と小さすぎる範囲にはならない', () => {
  const r = Crop.drag(Crop.full(size), 0, { x: 500, y: 300 }, 'free', size);
  assert.deepEqual(plain(r), { x: 500, y: 300, width: 2524, height: 3732 });
  const out = Crop.drag(r, 2, { x: 9999, y: 9999 }, 'free', size);
  assert.equal(out.x + out.width, 3024); assert.equal(out.y + out.height, 4032);
  const tiny = Crop.drag(r, 2, { x: 510, y: 310 }, 'free', size);
  near(tiny.width, 3024 * Crop.MIN, 0.01); near(tiny.height, 3024 * Crop.MIN, 0.01);
});

test('縦横比を決めると、角を動かしても比を保ち、写真に収まる', () => {
  for (const id of ['1:1', '4:5', '9:16', '16:9', 'photo']) {
    const r0 = Crop.withRatio(Crop.full(size), id, size);
    near(r0.width / r0.height, Crop.ratioOf(id, size), 1e-9, id);
    for (const [corner, p] of [[0, { x: -100, y: 800 }], [2, { x: 5000, y: 3000 }], [1, { x: 2000, y: -50 }], [3, { x: 100, y: 4100 }]]) {
      const r = Crop.drag(r0, corner, p, id, size);
      near(r.width / r.height, Crop.ratioOf(id, size), 1e-9, `${id} ${corner}`);
      assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.width <= 3024 + 1e-6 && r.y + r.height <= 4032 + 1e-6, `${id} ${corner}`);
    }
  }
  assert.deepEqual(plain(Crop.withRatio(Crop.full(size), 'photo', size)), plain(Crop.full(size)));
});

test('動かす・保存した範囲を収める・全体かどうか・点が入っているか', () => {
  const r = { x: 100, y: 100, width: 1000, height: 1000 };
  assert.deepEqual(plain(Crop.move(r, -500, 5000, size)), { x: 0, y: 3032, width: 1000, height: 1000 });
  assert.deepEqual(plain(Crop.fit(null, size)), plain(Crop.full(size)));
  assert.deepEqual(plain(Crop.fit({ x: 3000, y: -5, width: 500, height: 500 }, size)), { x: 2524, y: 0, width: 500, height: 500 });
  assert.equal(Crop.isFull(Crop.full(size), size), true); assert.equal(Crop.isFull(r, size), false); assert.equal(Crop.isFull(null, size), true);
  assert.equal(Crop.countInside(r, [{ x: 50, y: 50 }, { x: 500, y: 500 }]), 1);
  assert.equal(Crop.cutsOff(r, [{ x: 500, y: 500 }]), false); assert.equal(Crop.cutsOff(r, [{ x: 500, y: 1200 }]), true);
});

test('書き出す大きさは、切り取った範囲の画素数（長辺の上限は同じ）', () => {
  assert.deepEqual(plain(Compose.outputSize({ width: 1500.4, height: 1000 })), { width: 1500, height: 1000 });
  assert.deepEqual(plain(Compose.outputSize({ width: 8064, height: 6048 })), { width: 4032, height: 3024 });
});

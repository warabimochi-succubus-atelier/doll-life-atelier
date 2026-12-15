// 前景レイヤー（js/front.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Front } = load();
const bg = { width: 3024, height: 4032 }, image = { width: 1000, height: 1500 };

test('新しい前景は、写真の角に順に置く', () => {
  const a = Front.initial(0), b = Front.initial(1);
  assert.ok(a.x < 0.5 && a.y > 0.5 && b.x > 0.5 && b.y > 0.5);
  assert.equal(a.flip, false); assert.equal(b.flip, true);
});

test('位置と大きさ：高さは背景の高さに対する割合、幅は画像の縦横比から', () => {
  const r = Front.box({ ...Front.initial(0), x: 0.5, y: 0.5, size: 0.5, rotate: 90 }, image, bg);
  assert.equal(r.cx, 1512); assert.equal(r.cy, 2016); assert.equal(r.height, 2016); near(r.width, 1344, 1e-9); near(r.angle, Math.PI / 2, 1e-12);
});

test('ぼかすときは縮めて、ぼかしの標準偏差を 4 画素ほどにする。余白はぼけが広がる分', () => {
  const item = { ...Front.initial(0), size: 0.5, blur: 100 };
  const w = Front.work(item, image, bg);
  near(Front.sigma(item, bg), 120.96, 1e-9);
  near(w.radius, 4, 0.05);
  assert.ok(w.width < 100 && w.pad >= 12);
  const sharp = Front.work({ ...item, blur: 0 }, image, bg);
  assert.equal(sharp.radius, 0); assert.equal(sharp.height, 1500); // 縮める必要がない（描く大きさは 2016 画素）
  assert.ok(Front.work({ ...item, blur: 0, size: 0.1 }, image, bg).height < 410); // 小さく描くときは、その大きさまで
});

test('前景の上の点か（回転も考える）・動かす・スライダーの値', () => {
  const item = { ...Front.initial(0), x: 0.5, y: 0.5, size: 0.25, rotate: 90 }; // 高さ 1008・幅 672 を 90° 回す
  assert.equal(Front.hit(item, image, bg, { x: 1512 + 480, y: 2016 }), true);
  assert.equal(Front.hit(item, image, bg, { x: 1512, y: 2016 + 480 }), false);
  assert.deepEqual(plain(Front.move(item, 3024, -9999, bg)), { ...plain(item), x: 1.3, y: -0.3 });
  assert.equal(Front.toSlider(item, 'size'), 25);
  assert.deepEqual(plain(Front.fromSlider('size', 500)), { size: 2 });
  assert.deepEqual(plain(Front.fromSlider('blur', 30)), { blur: 30 });
});

test('不透明さを掛けてぼかすと、透明な所の色が縁ににじまない', () => {
  const d = new Float32Array([200, 100, 50, 255, 0, 0, 0, 0]);
  Front.premultiply(d);
  const avg = Array.from({ length: 4 }, (_, k) => (d[k] + d[4 + k]) / 2); // 2画素を平均（ぼかしの代わり）
  Front.unpremultiply(avg);
  near(avg[0], 200, 1e-9); near(avg[1], 100, 1e-9); near(avg[3], 127.5, 1e-9);
});

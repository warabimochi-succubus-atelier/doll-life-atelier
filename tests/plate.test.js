// 実写の影（js/plate.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Plate } = load();

// 決まった乱数（模様のある写真を作る）
function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

test('切り抜きが、元の写真のどこにあるかを探す', () => {
  const W = 300, H = 220, rnd = random(7), orig = new Float32Array(W * H);
  // なめらかな模様（粗く縮めても特徴が残るように）
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) orig[y * W + x] = 128 + 60 * Math.sin(x / 9 + Math.sin(y / 13) * 2) + 40 * Math.cos(y / 7 - x / 23) + rnd() * 6;
  const cw = 90, ch = 120, ox = 137, oy = 61, values = new Float32Array(cw * ch), alpha = new Uint8ClampedArray(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      values[y * cw + x] = orig[(oy + y) * W + ox + x] + (rnd() - 0.5) * 4; // JPEG の揺らぎ
      alpha[y * cw + x] = Math.hypot((x - cw / 2) / (cw / 2), (y - ch / 2) / (ch / 2)) < 0.9 ? 255 : 0; // だ円の切り抜き
    }
  }
  const r = Plate.align({ values: orig, width: W, height: H }, { values, alpha, width: cw, height: ch });
  assert.deepEqual([r.x, r.y], [ox, oy]);
  assert.ok(r.error < 3);
  assert.equal(Plate.align({ values: orig, width: W, height: H }, { values, alpha, width: 400, height: 10 }), null);
});

test('影の暗さを取り出す：暗くなった所だけ。ドールの所と、色が変わった所は使わない', () => {
  const W = 4, H = 1, clean = new Uint8ClampedArray(W * 4), withDoll = new Uint8ClampedArray(W * 4);
  const set = (d, i, c) => d.set([...c, 255], i * 4);
  for (let i = 0; i < W; i++) set(clean, i, [150, 150, 150]);
  set(withDoll, 0, [150, 150, 150]); // 変わらない
  set(withDoll, 1, [90, 90, 90]); // 影（6 割の明るさ）
  set(withDoll, 2, [200, 40, 40]); // 物（色が変わった）
  set(withDoll, 3, [60, 60, 60]); // ドールの所
  const d = Plate.extract(withDoll, clean, W, H, Uint8ClampedArray.from([0, 0, 0, 255]));
  assert.equal(d[0], 0); assert.equal(d[2], 0); assert.equal(d[3], 0);
  near(d[1] / 255, (1 - 94 / 154 - 0.05) / 0.95, 0.01);
});

test('暗さのある範囲・同じ構図か', () => {
  const d = new Uint8ClampedArray(5 * 4);
  d[2 * 5 + 1] = 200; d[3 * 5 + 3] = 9;
  assert.deepEqual(plain(Plate.bounds(d, 5, 4)), { x: 1, y: 2, width: 3, height: 2 });
  assert.equal(Plate.bounds(new Uint8ClampedArray(4), 2, 2), null);
  const a = { width: 10, height: 20, info: { accel: [0, -1, 0] } };
  assert.equal(Plate.sameFrame(a, { width: 10, height: 20, info: { accel: [0, -1, 0.005] } }), true);
  assert.equal(Plate.sameFrame(a, { width: 10, height: 20, info: { accel: [0, -1, 0.1] } }), false);
  assert.equal(Plate.sameFrame(a, { width: 20, height: 10, info: {} }), false);
});

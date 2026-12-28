// 切り抜きの位置合わせ（js/align.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { Align } = load();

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
  const r = Align.find({ values: orig, width: W, height: H }, { values, alpha, width: cw, height: ch });
  assert.deepEqual([r.x, r.y], [ox, oy]);
  assert.ok(r.error < 3);
  assert.equal(Align.find({ values: orig, width: W, height: H }, { values, alpha, width: 400, height: 10 }), null);
});

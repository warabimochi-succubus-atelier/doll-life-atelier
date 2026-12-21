// 飾り（写真の枠と、ドールの縁取り。js/deco.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Deco, Compose } = load();

test('枠なし：書き出す大きさは写真のまま。前の版の撮影（deco がない）はなし', () => {
  const b = Deco.box({ width: 3024, height: 4032 }, { frame: 'none' }, Compose.MAX_EDGE);
  assert.deepEqual([b.width, b.height, b.photo.x, b.photo.y, b.photo.width, b.photo.height], [3024, 4032, 0, 0, 3024, 4032]);
  assert.deepEqual({ ...Deco.of({}) }, { ...Deco.NONE });
  assert.equal(Deco.hasOutline(Deco.of({})), false);
});

test('ふち：四方に同じ紙を足し、長辺の上限を超えれば全体を縮める', () => {
  const b = Deco.box({ width: 1000, height: 2000 }, { frame: 'border' });
  assert.deepEqual([b.photo.x, b.photo.y, b.width - b.photo.width - b.photo.x, b.height - b.photo.height - b.photo.y], [45, 45, 45, 45]);
  const big = Deco.box({ width: 3024, height: 4032 }, { frame: 'border' }, Compose.MAX_EDGE);
  assert.ok(big.height <= Compose.MAX_EDGE && big.height >= Compose.MAX_EDGE - 2);
  near(big.photo.width / big.photo.height, 3024 / 4032, 0.002);
  near(big.photo.x, big.width - big.photo.width - big.photo.x, 1);
});

test('インスタント写真風：下の紙が広い', () => {
  const b = Deco.box({ width: 1000, height: 1000 }, { frame: 'instant' });
  assert.ok(b.height - b.photo.height - b.photo.y > b.photo.y * 3);
  assert.equal(b.photo.x, b.width - b.photo.width - b.photo.x);
});

test('距離：ドールの形からのユークリッド距離', () => {
  const w = 21, h = 21, a = new Uint8ClampedArray(w * h);
  a[10 * w + 10] = 255;
  const d = Deco.distance(a, w, h);
  assert.equal(d[10 * w + 10], 0);
  near(d[10 * w + 13], 3, 1e-6);
  near(d[13 * w + 14], 5, 1e-6);
  near(d[0], Math.hypot(10, 10), 1e-6);
});

// 縦長の長方形のドール（幅 20・高さ 100）を、50 × 130 の切り抜きの真ん中に置く
const doll = () => {
  const w = 50, h = 130, a = new Uint8ClampedArray(w * h);
  for (let y = 15; y < 115; y++) for (let x = 15; x < 35; x++) a[y * w + x] = 255;
  return { a, w, h };
};

test('縁取り：シール風は、ドールの高さに対する太さだけ外へ広げる', () => {
  const { a, w, h } = doll(), o = Deco.outline(a, w, h, { ...Deco.NONE, outline: 'solid', outlineWidth: 'thick' }, 100);
  const r = 0.025 * 100, row = (65 + o.pad) * o.width, x0 = 35 + o.pad; // 右の縁のすぐ外
  assert.equal(o.layers.length, 1);
  assert.equal(o.width, w + o.pad * 2);
  assert.equal(o.layers[0].alpha[row + x0], 255); // 形から 1 画素
  assert.equal(o.layers[0].alpha[row + x0 + Math.ceil(r) + 1], 0); // 太さより外
  assert.equal(o.layers[0].alpha[row + 25 + o.pad], 255); // ドールの内側も塗る（ドールの下に描く）
  assert.equal(Deco.outline(a, w, h, Deco.NONE, 100), null);
});

test('縁取り：二重は外が選んだ色、内側が白。ふんわり光るは外へ薄くなる', () => {
  const { a, w, h } = doll();
  const two = Deco.outline(a, w, h, { ...Deco.NONE, outline: 'double', outlineColor: 'pink', outlineWidth: 'thick' }, 100);
  assert.deepEqual([...two.layers.map((l) => l.color)], [Deco.COLORS.pink.fill, Deco.COLORS.white.fill]);
  const row = (65 + two.pad) * two.width, x = 35 + two.pad + 1; // 形から 2 画素：外の色だけ
  assert.ok(two.layers[0].alpha[row + x] > 0 && two.layers[1].alpha[row + x] === 0);
  const glow = Deco.outline(a, w, h, { ...Deco.NONE, outline: 'glow' }, 100), g = glow.layers[0].alpha, gr = (65 + glow.pad) * glow.width;
  const at = (i) => g[gr + 35 + glow.pad + i]; // 形から 1・2・3 画素（届く所は 3 画素）
  assert.ok(at(0) > at(1) && at(1) > 0 && at(2) === 0);
});

// 色の基準の色の測り方と、色温度・明るさの初めの値（js/tint.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Tint, Finish } = load();

// width × height の画像を、関数 color(x, y) → [r, g, b] で塗る
function image(width, height, color) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...color(x, y), 255], (y * width + x) * 4);
  return data;
}
const square = [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }];

test('角で囲まれた面の内側の色を測る（縁の外の色は入れない）', () => {
  const data = image(100, 100, (x, y) => (x >= 20 && x < 80 && y >= 20 && y < 80 ? [120, 118, 110] : [250, 0, 0]));
  const r = Tint.sample(data, 100, 100, square);
  assert.equal(r.ok, true);
  near(r.color.r, 120, 0.01); near(r.color.g, 118, 0.01); near(r.color.b, 110, 0.01);
});

test('白く飛んだ・黒くつぶれた・日なたと日陰にまたがる・小さすぎる面は使わない', () => {
  assert.equal(Tint.sample(image(100, 100, () => [255, 255, 255]), 100, 100, square).reason, 'blown');
  assert.equal(Tint.sample(image(100, 100, () => [5, 5, 5]), 100, 100, square).reason, 'dark');
  assert.equal(Tint.sample(image(100, 100, (x) => (x < 50 ? [200, 200, 200] : [60, 60, 60])), 100, 100, square).reason, 'uneven');
  const tiny = [{ x: 10, y: 10 }, { x: 14, y: 10 }, { x: 14, y: 14 }, { x: 10, y: 14 }];
  assert.equal(Tint.sample(image(100, 100, () => [120, 120, 120]), 100, 100, tiny).reason, 'small');
});

test('Finish.adjust に初めの値を入れると、ドール写真の基準の面が背景の基準の面の色になる', () => {
  const bg = { r: 140, g: 128, b: 112 }, doll = { r: 104, g: 108, b: 112 }; // 背景は暖かい日なた、家は青みのある照明でやや暗い
  const s = Tint.suggest(bg, doll);
  assert.ok(s.warmth > 0 && s.brightness > 0 && !s.limited);
  const data = new Uint8ClampedArray([doll.r, doll.g, doll.b, 255]);
  Finish.adjust(data, 1, 1, { ...Finish.NEUTRAL, ...s }, null);
  const l = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  near(l(data), l([bg.r, bg.g, bg.b]), 4, '明るさ');
  near(data[0] / data[2], bg.r / bg.b, 0.05, '赤と青の比');
});

test('同じ色なら 0。どちらかがなければ null', () => {
  assert.deepEqual({ ...Tint.suggest({ r: 120, g: 120, b: 120 }, { r: 120, g: 120, b: 120 }) }, { brightness: 0, warmth: 0, limited: false });
  assert.equal(Tint.suggest({ r: 160, g: 120, b: 80 }, { r: 80, g: 120, b: 160 }).limited, true); // 色温度の端を超える
  assert.equal(Tint.suggest(null, { r: 1, g: 1, b: 1 }), null);
  assert.equal(Tint.suggest({ r: 1, g: 1, b: 1 }, null), null);
});

test('仕上げの初めの値：色の基準があれば、明るさと色温度だけ置き換える', () => {
  const plain = Finish.initial({ weather: '晴れ', template: null });
  const v = Finish.initial({ weather: '晴れ', template: null }, { brightness: -12, warmth: 30 });
  assert.equal('limited' in v, false);
  assert.equal(v.brightness, -12); assert.equal(v.warmth, 30);
  assert.equal(v.contrast, plain.contrast); assert.equal(v.shadow, plain.shadow);
});

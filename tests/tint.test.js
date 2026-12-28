// 色温度の初めの値の推し量り方（js/tint.js）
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
test('仕上げの初めの値：推し量った値があれば、明るさと色温度だけ置き換える', () => {
  const plain = Finish.initial({ weather: '晴れ', template: null });
  const v = Finish.initial({ weather: '晴れ', template: null }, { brightness: -12, warmth: 30 });
  assert.equal(v.brightness, -12); assert.equal(v.warmth, 30);
  assert.equal(v.contrast, plain.contrast); assert.equal(v.shadow, plain.shadow);
});

// ---- 布の色からの推測 ----

test('布の色：縁の上と左右の帯の平均。下の帯（床と影）と、色の強い布は使わない', () => {
  const W = 100, H = 100;
  const grey = image(W, H, (x, y) => (y >= 90 ? [20, 20, 20] : x > 30 && x < 70 && y > 30 ? [200, 50, 50] : [120, 118, 110]));
  const c = Tint.cloth(grey, W, H);
  near(c.r, 120, 0.01); near(c.g, 118, 0.01); near(c.b, 110, 0.01);
  assert.equal(Tint.cloth(image(W, H, () => [40, 160, 60]), W, H), null); // 緑の布
});

test('背景の光の色味：全体と置く辺りを半分ずつ', () => {
  const W = 100, H = 100;
  // 上半分は明るい青空、下半分は日陰の地面。足元は下の真ん中
  const data = image(W, H, (x, y) => (y < 50 ? [150, 180, 230] : [90, 90, 90]));
  const foot = { x: 50, y: 90 }, c = Tint.scene(data, W, H, foot);
  near(c.r, 105, 0.5); near(c.b, 125, 0.5); // 全体（120・160）と地面（90・90）の真ん中
  assert.ok(c.b > c.r, '色味には全体（空）も入る');
  const all = Tint.scene(data, W, H, null); // アップ：全体だけ
  near(all.r, 120, 0.5); near(all.b, 160, 0.5);
});

test('推測：布が背景と同じ赤と青の比になる色温度の半分にし、明るさは渡した値のままにする', () => {
  const bg = { r: 140, g: 128, b: 112 }, home = { r: 104, g: 108, b: 112 };
  const g = Tint.guess(bg, home, 10);
  assert.equal(g.brightness, 10);
  const data = new Uint8ClampedArray([home.r, home.g, home.b, 255]);
  Finish.adjust(data, 1, 1, { ...Finish.NEUTRAL, brightness: 10, warmth: g.warmth * 2 }, null);
  near(data[0] / data[2], bg.r / bg.b, 0.05, '赤と青の比');
  assert.ok(g.warmth > 0);
  // 背景に写っている物が暗くても（草・アスファルト・水面）、ドールを暗くしない。色味が同じなら色温度も同じ
  const dark = { r: bg.r / 2, g: bg.g / 2, b: bg.b / 2 };
  assert.deepEqual(Tint.guess(dark, home, 10), Tint.guess(bg, home, 10));
  assert.equal(Tint.guess(null, home), null);
  // 仕上げの初めの値で、明るさと色温度だけを置き換える
  const v = Finish.initial({ weather: '曇り', template: null }, g);
  assert.equal(v.warmth, g.warmth); assert.equal(v.contrast, Finish.initial({ weather: '曇り', template: null }).contrast);
});

// ---- 白い服を色の基準にする ----

// 真ん中に不透明な円（半径 30）があり、外は透明な切り抜き
function cutout(color) {
  const data = image(100, 100, color);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) if ((x - 50) ** 2 + (y - 50) ** 2 > 900) data[(y * 100 + x) * 4 + 3] = 0;
  return data;
}

test('白い服：タップした点の周りの、不透明な画素だけを測る', () => {
  const r = Tint.spot(cutout((x) => (x < 50 ? [200, 190, 180] : [204, 194, 184])), 100, 100, 50, 50);
  assert.equal(r.ok, true);
  near(r.color.r, 202, 2); near(r.color.b, 182, 2);
  // 縁の近くでも、透明な所の色は入れない
  const edge = Tint.spot(cutout((x, y) => ((x - 50) ** 2 + (y - 50) ** 2 > 900 ? [0, 0, 255] : [200, 190, 180])), 100, 100, 50, 21);
  assert.equal(edge.ok, true);
  near(edge.color.b, 180, 0.01);
});

test('白い服：透明な所、白く飛んだ所、しわや影のむら、色のある服は使わない', () => {
  assert.equal(Tint.spot(cutout(() => [200, 200, 200]), 100, 100, 5, 5).reason, 'small');
  assert.equal(Tint.spot(cutout(() => [255, 255, 255]), 100, 100, 50, 50).reason, 'blown');
  assert.equal(Tint.spot(cutout((x) => (x < 50 ? [220, 220, 220] : [90, 90, 90])), 100, 100, 50, 50).reason, 'uneven');
  assert.equal(Tint.spot(cutout(() => [200, 120, 140]), 100, 100, 50, 50).reason, 'color');
});

test('白い服の色温度：背景の光と同じ赤と青の比に近づけ、服の元の比は 3 割残す', () => {
  const dress = { r: 192, g: 176, b: 163 }, gray = { r: 120, g: 120, b: 120 };
  const w = Tint.white(dress, gray, 0);
  assert.ok(w < 0, '黄色い服は青へ');
  const data = new Uint8ClampedArray([dress.r, dress.g, dress.b, 255]);
  Finish.adjust(data, 1, 1, { ...Finish.NEUTRAL, warmth: w }, null);
  near(data[0] / data[2], (dress.r / dress.b) ** 0.3, 0.02, '赤と青の比');
  // 暖かい背景では、灰色の背景より暖かくする。ただし、写っている物の色にも左右されるので、差は半分にする
  const warm = { r: 140, g: 120, b: 100 }, half = Tint.white(dress, warm, 0);
  assert.ok(half > w);
  const lit = new Uint8ClampedArray([dress.r, dress.g, dress.b, 255]);
  Finish.adjust(lit, 1, 1, { ...Finish.NEUTRAL, warmth: half }, null);
  near(lit[0] / lit[2], 1.4 ** 0.5 * (dress.r / dress.b) ** 0.3, 0.02, '半分の差');
  assert.equal(Tint.white(null, gray, 0), null);
});

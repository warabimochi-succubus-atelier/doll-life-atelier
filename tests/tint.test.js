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

// ---- 色の基準がないときの推測 ----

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

test('推測：色温度だけを色の基準と同じ式で求めて半分にし、明るさは渡した値のままにする', () => {
  const bg = { r: 140, g: 128, b: 112 }, home = { r: 104, g: 108, b: 112 };
  const full = Tint.suggest(bg, home), g = Tint.guess(bg, home, full.brightness);
  assert.equal(g.guessed, true);
  assert.equal(g.brightness, full.brightness);
  near(g.warmth, full.warmth / 2, 0.51);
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
  const w = Tint.white(dress, gray, 0, true);
  assert.ok(w < 0, '黄色い服は青へ');
  const data = new Uint8ClampedArray([dress.r, dress.g, dress.b, 255]);
  Finish.adjust(data, 1, 1, { ...Finish.NEUTRAL, warmth: w }, null);
  near(data[0] / data[2], (dress.r / dress.b) ** 0.3, 0.02, '赤と青の比');
  // 背景の色味が測ったものでないときは、差を半分にする（暖かい背景でも、測ったときほどは暖かくしない）
  const warm = { r: 140, g: 120, b: 100 };
  assert.ok(Tint.white(dress, warm, 0, false) < Tint.white(dress, warm, 0, true));
  assert.equal(Tint.white(null, gray, 0, true), null);
});

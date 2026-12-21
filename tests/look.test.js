// 風合い（フィルム風の仕上げ。js/look.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Look, Finish } = load();

// width × height の灰色（明るさ value）の画像
const gray = (width, height, value) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
  return data;
};
const at = (data, width, x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const only = (v) => ({ ...Look.NONE, ...v });

test('風合い：なしなら画素を変えない', () => {
  const data = gray(20, 20, 100), copy = data.slice();
  Look.apply(data, 20, 20, Look.NONE);
  assert.deepEqual([...data], [...copy]);
  assert.equal(Look.active(Look.preset('none')), false);
  assert.equal(Look.active(Look.preset('film')), true);
});

test('色あせ：黒が持ち上がり、白が少し落ちる', () => {
  const data = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  Look.apply(data, 2, 1, only({ fade: 100 }));
  near(data[0], 0.12 * 255, 1);
  near(data[4], 0.95 * 255, 1);
  assert.equal(data[3], 255); // 不透明さは変えない
});

test('周辺を暗く：真ん中は変えず、隅を暗くする。切り取る範囲の中心で決める', () => {
  const data = gray(100, 60, 200);
  Look.apply(data, 100, 60, only({ vignette: 100 }));
  assert.deepEqual(at(data, 100, 50, 30).slice(0, 3), [200, 200, 200]);
  near(at(data, 100, 0, 0)[0], 200 * 0.65, 3);
  // 範囲を左半分にすると、その範囲の外は変えない
  const half = gray(100, 60, 200);
  Look.apply(half, 100, 60, only({ vignette: 100 }), { frame: { x: 0, y: 0, width: 50, height: 60 } });
  assert.equal(at(half, 100, 25, 30)[0], 200);
  assert.equal(at(half, 100, 99, 0)[0], 200);
  assert.ok(at(half, 100, 0, 0)[0] < 140);
});

test('色味：フィルムは影を青緑に、明るい所を暖かくする', () => {
  const data = new Uint8ClampedArray([40, 40, 40, 255, 220, 220, 220, 255]);
  Look.apply(data, 2, 1, only({ look: 'film', tone: 100 }));
  assert.ok(data[2] > data[0], '影は青が赤より強い');
  assert.ok(data[4] > data[6], '明るい所は赤が青より強い');
});

test('粒子：平均はほぼ 0 で、暗い所ほど強い。同じ種・同じ位置なら同じ粒', () => {
  const w = 200, h = 200, v = only({ grain: 100, grainSize: 'fine' });
  const stats = (value) => {
    const data = gray(w, h, value);
    Look.apply(data, w, h, v, { seed: 7 });
    let s = 0, q = 0;
    for (let i = 0; i < data.length; i += 4) { s += data[i] - value; q += (data[i] - value) ** 2; }
    const n = w * h;
    return { mean: s / n, sd: Math.sqrt(q / n - (s / n) ** 2) };
  };
  const dark = stats(60), bright = stats(220);
  near(dark.mean, 0, 0.5);
  near(dark.sd, 12 * (1 - 0.7 * 60 / 255), 1.5);
  assert.ok(bright.sd < dark.sd);
  // 種が同じなら同じ、違えば違う
  const a = gray(50, 50, 100), b = gray(50, 50, 100), c = gray(50, 50, 100);
  Look.apply(a, 50, 50, v, { seed: 1 }); Look.apply(b, 50, 50, v, { seed: 1 }); Look.apply(c, 50, 50, v, { seed: 2 });
  assert.deepEqual([...a], [...b]);
  assert.notDeepEqual([...a], [...c]);
});

test('粒子：画像の一部を、ずらして処理しても同じ場所に同じ粒が出る', () => {
  const v = only({ grain: 80, grainSize: 'coarse' });
  const whole = gray(60, 40, 120);
  Look.apply(whole, 60, 40, v, { seed: 3 });
  // 書き出す画像の (20, 10) から始まる 30×20 の部分を、その左上を 0 として処理する
  const part = gray(30, 20, 120);
  Look.apply(part, 30, 20, v, { seed: 3, x: -20, y: -10, frame: { x: 0, y: 0, width: 30, height: 20 } });
  for (const [px, py] of [[0, 0], [7, 3], [29, 19]]) assert.deepEqual(at(part, 30, px, py), at(whole, 60, px + 20, py + 10));
});

test('粒子：縮めて見る見本では弱める', () => {
  const v = only({ grain: 100, grainSize: 'fine' }), sd = (scale) => {
    const data = gray(100, 100, 100);
    Look.apply(data, 100, 100, v, { seed: 5, scale });
    let q = 0;
    for (let i = 0; i < data.length; i += 4) q += (data[i] - 100) ** 2;
    return Math.sqrt(q / 10000);
  };
  near(sd(4) / sd(1), 0.25, 0.05);
});

test('粒の場：大きい目でも標準偏差は 1 に近い', () => {
  let q = 0, n = 0;
  for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) { q += Look.grainAt(9, x + 0.5, y + 0.5, 2.5) ** 2; n++; }
  near(Math.sqrt(q / n), 1, 0.1);
});

test('仕上げの初めの値と、「初めの値に戻す」で残す値', () => {
  assert.deepEqual({ ...Look.pick(Finish.initial({ weather: '晴れ', template: null })) }, { ...Look.NONE });
  assert.deepEqual({ ...Look.pick({ ...Look.preset('old'), shadow: 10 }) }, { ...Look.preset('old') });
  // 前の版の仕上げ（値がない）はなし
  assert.deepEqual({ ...Look.pick({}) }, { ...Look.NONE });
  assert.notEqual(Look.seed('take-1'), Look.seed('take-2'));
});

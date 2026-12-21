// 質感のなじませ：ドールのくっきり具合を背景に合わせる（js/texture.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Texture } = load();

test('ぼかす：輪郭も柔らかくなり、縁が黒ずまない', () => {
  const w = 40, h = 40, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < 20 ? [200, 180, 160, 255] : [0, 0, 0, 0], (y * w + x) * 4);
  Texture.soften(data, w, h, 1.5);
  const at = (x) => data.subarray((20 * w + x) * 4, (20 * w + x) * 4 + 4);
  assert.ok(at(20)[3] > 20 && at(20)[3] < 200, `縁の不透明さ ${at(20)[3]}`); // 半透明になる
  for (const x of [18, 19, 20, 21]) { const p = at(x); if (p[3] > 10) near(p[0], 200, 3, `x ${x} の赤`); } // 色は元のまま
  assert.deepEqual([...at(5)], [200, 180, 160, 255]); // 内側は変わらない
  // 0 なら何もしない
  const copy = data.slice();
  Texture.soften(data, w, h, 0);
  assert.deepEqual([...data], [...copy]);
});

test('スライダーの値とぼかしの量', () => {
  assert.equal(Texture.sigmaOf(100), Texture.MAX_SIGMA);
  assert.equal(Texture.sigmaOf(50), Texture.MAX_SIGMA / 2);
  assert.equal(Texture.sigmaOf(0), 0);
});

test('ぼかす：決まった幅のガウスぼかし（点が広がる幅が σ になる）', () => {
  const w = 41, h = 41, data = new Float32Array(w * h);
  data[20 * w + 20] = 1;
  const out = Texture.gauss(data, w, h, 1, 1.5);
  let sum = 0, spread = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = out[y * w + x]; sum += v; spread += v * (x - 20) ** 2; }
  near(sum, 1, 1e-4);
  near(Math.sqrt(spread / sum), 1.5, 0.05);
});

test('仕上げの初めの値：くっきり具合は 0 から始める', () => {
  const { Finish } = load();
  assert.equal(Finish.initial({ weather: '晴れ', template: null }).soften, 0);
  assert.equal(Finish.initial({ weather: '曇り', template: 'hand' }).soften, 0);
  assert.ok(Finish.GROUPS.some((g) => g.items.some((i) => i.key === 'soften')));
});

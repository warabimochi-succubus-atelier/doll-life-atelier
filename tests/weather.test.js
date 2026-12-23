// 天候の推定（js/weather.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Weather, Exif } = load();
const W = 30, H = 30;
// 上 1/3 を空の色、残りを地面の色にした写真の画素
function picture(sky, ground) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d.set([...(y < H / 3 ? sky : ground), 255], (y * W + x) * 4);
  return d;
}
const blueSky = Weather.stats(picture([120, 170, 235], [90, 110, 60]), W, H);
const graySky = Weather.stats(picture([200, 200, 205], [90, 100, 80]), W, H);
const warmSky = Weather.stats(picture([250, 170, 90], [140, 90, 50]), W, H);
// LV を決める露出（F1.8・ISO 100 で、シャッター速度を変える）
const lv = (v) => ({ exposure: 1.8 ** 2 / 2 ** v, fNumber: 1.8, iso: 100 });

test('明るさ LV：露出から求める。足りなければ null', () => {
  near(Weather.lightValue({ exposure: 1 / 1000, fNumber: 1.8, iso: 50 }), 12.66, 0.01);
  near(Weather.lightValue(lv(15)), 15, 1e-9);
  assert.equal(Weather.lightValue({ exposure: null, fNumber: 1.8, iso: 100 }), null);
});

test('写真の色：青空・暖かい色', () => {
  assert.ok(blueSky.sky > 0.9 && graySky.sky === 0);
  assert.ok(warmSky.warm > 1.5 && graySky.warm < 1.1);
});

test('天候を推し量る', () => {
  const e = (info, elevation, s) => Weather.estimate(info, elevation, s).weather;
  assert.equal(e(lv(15), 50, blueSky), '晴れ');
  assert.equal(e(lv(14.2), 50, graySky), '晴れ'); // 空が写っていなくても、十分に明るければ日なた
  assert.equal(e(lv(12), 50, graySky), '曇り');
  assert.equal(e(lv(11.5), 50, blueSky), '日陰');
  assert.equal(e(lv(13), 50, blueSky), '晴れ');
  assert.equal(e(lv(13), 50, graySky), '曇り');
  assert.equal(e(lv(12), 5, warmSky), '夕方');
  assert.equal(e(lv(9), -10, graySky), '夜');
  assert.equal(e(lv(5), null, graySky), '夜');
  // 昼なのに、屋外ではありえないほど暗ければ室内。太陽の高さが分からないとき・低いときは決めない
  assert.equal(e(lv(6.6), 31, graySky), '室内');
  assert.equal(e(lv(8.9), 12, warmSky), '室内');
  assert.equal(e(lv(9), 31, graySky), '曇り');
  assert.equal(e(lv(6.6), 5, graySky), '夜');
  assert.equal(e(lv(6.6), null, graySky), '夜');
  assert.equal(e({}, 40, blueSky), '曇り'); // 露出がなく、明暗の差も小さい
  const r = Weather.estimate(lv(15.2), 50, blueSky);
  assert.equal(r.sure, true);
  assert.ok(r.reasons.join('').includes('LV 15.2'));
});

test('撮影情報から露出を読む', () => {
  const info = Exif.shooting(Exif.parse(jpeg(photo({})).buffer).tags);
  assert.ok('exposure' in info && 'fNumber' in info && 'iso' in info);
});

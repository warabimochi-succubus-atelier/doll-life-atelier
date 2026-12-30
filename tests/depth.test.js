// 背景の奥行き（js/depth.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Depth, Finish } = load();
const size = { width: 3024, height: 4032 };

// 地面だけの背景の奥行き：視差は (y − 地平線) に比例する（地平線より上は 0）
function ground(w, h, horizon) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = Math.max(0, y / h - horizon);
  return out;
}

test('入力の大きさ：短い辺を 364 にし、両辺を 14 の倍数にする', () => {
  assert.deepEqual(plain(Depth.inputSize(3024, 4032)), { width: 364, height: 490 });
  assert.deepEqual(plain(Depth.inputSize(4032, 3024)), { width: 490, height: 364 });
  const s = Depth.inputSize(1000, 3000);
  assert.equal(s.width % 14, 0);
  assert.equal(s.height % 14, 0);
});

test('入力：ImageNet の平均と標準偏差で正規化し、色ごとに並べる', () => {
  const t = Depth.tensor(new Uint8ClampedArray([255, 0, 128, 255, 0, 255, 0, 255]), 2, 1);
  assert.equal(t.length, 6);
  near(t[0], (1 - 0.485) / 0.229, 1e-5);
  near(t[1], (0 - 0.485) / 0.229, 1e-5);
  near(t[3], (1 - 0.456) / 0.224, 1e-5);
  near(t[4], (128 / 255 - 0.406) / 0.225, 1e-5);
});

test('しまい方：最大を 65535 にし、負の値は 0 にする', () => {
  const m = Depth.pack(new Float32Array([2, 1, -1, 0]), 2, 2);
  assert.deepEqual(Array.from(m.data), [65535, 32768, 0, 0]);
});

test('足元の値は、まわりの中央値で読む（細い物に引っ張られない）', () => {
  const map = { width: 20, height: 20, data: new Uint16Array(400).fill(1000) };
  map.data[10 * 20 + 10] = 60000; // 足元のちょうど上に細い物
  assert.equal(Depth.footValue(map, { x: 1588, y: 2117 }, size), 1000);
  assert.equal(Depth.footValue(map, { x: -5, y: 100 }, size), null);
  assert.equal(Depth.footValue({ ...map, data: new Uint16Array(400) }, { x: 1500, y: 2000 }, size), null);
});

test('地面だけの背景では、割合が地面の式と同じ min(1, |1 − s|) になる', () => {
  const w = 36, h = 48, horizon = 0.35, map = Depth.pack(ground(w, h, horizon), w, h);
  const footY = 0.95, foot = { x: size.width / 2, y: footY * size.height };
  const plan = Depth.plan({ set: { ...size }, layout: { part: 'full', foot }, height: 2000, map }, 50);
  assert.ok(plan);
  near(plan.sigma, Finish.depthSigma(2000, 50), 1e-9);
  const r = Depth.ratio(map, plan.foot);
  for (const y of [5, 20, 30, 40, 47]) {
    const s = Math.max(0, (y / h - horizon) / (Math.round(footY * h - 0.5) / h - horizon));
    near(r[y * w + 3], Math.min(1, Math.abs(1 - s)), 0.03, `高さ ${y}`);
  }
  assert.equal(r[0], 1); // 地平線より上は無限遠
});

test('地面から立っている物は、その物の距離でぼける（遠くの地面と同じにはならない）', () => {
  const w = 36, h = 48, d = ground(w, h, 0.35);
  for (let y = 20; y < 45; y++) d[y * w + 10] = d[44 * w + 10] * 0.8; // 足元の少し後ろに立つ棒
  const map = Depth.pack(d, w, h), foot = Depth.footValue(map, { x: (10.5 / w) * size.width, y: (44.5 / h) * size.height }, size);
  const r = Depth.ratio(map, foot);
  near(r[22 * w + 10], 0.2, 0.02); // 棒の上のほう
  assert.ok(r[22 * w + 20] > 0.8); // 同じ高さの地面は遠い
});

test('足元が写真の下の外にあるときは、下の端の視差を地面に沿って手前へ延ばす', () => {
  const w = 36, h = 48, { Exif } = load(), info = Exif.shooting({});
  const set = { ...size, info, manual: { focal35: 26, pitch: 0 } }, map = Depth.pack(ground(w, h, 0.5), w, h); // 水平に構えた背景では、地平線が真ん中
  const foot = (y, s = set) => Depth.plan({ set: s, layout: { part: 'full', foot: { x: 1512, y: size.height * y } }, height: 2000, map }, 50).foot;
  near(foot(1.5) / foot(1), 2, 0.01); // 地平線からの隔たりが2倍なら、距離は半分
  near(foot(1), foot(0.999), foot(1) * 0.05);
  assert.equal(foot(2, { ...set, manual: {} }), foot(1, { ...set, manual: {} })); // 傾きが分からなければ、下の端のまま
});

test('アップでは、奥行きでぼかさない', () => {
  const map = { width: 2, height: 2, data: new Uint16Array([1, 1, 1, 1]) };
  const at = (part, more = {}) => Depth.plan({ set: { ...size, ...more }, layout: { part, foot: { x: 10, y: 10 } }, height: 100, map }, 50);
  assert.equal(at('up'), null);
  assert.ok(at('full'));
  assert.ok(at('full', { template: 'hand' })); // 前の版で選んだ撮り方は使わない（0.99.19）
  assert.equal(Depth.plan({ set: { ...size }, layout: { part: 'full', foot: { x: 10, y: 10 } }, height: 100, map: null }, 50), null);
});

test('段の重ね方：割合が段の間なら直線的に変わる', () => {
  const r = new Float32Array([0, 0.25, 0.375, 0.5, 1]);
  assert.deepEqual(Array.from(Depth.stage(r, 2)), [0, 0, 128, 255, 255]);
  assert.deepEqual(Array.from(Depth.stage(r, 1)), [0, 255, 255, 255, 255]);
});

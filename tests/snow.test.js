// 積もる雪（js/snow.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Snow, Mask, Camera, Finish } = load();
const view = { width: 3000, height: 4000, f: 2900, pitch: -8, roll: 0 };
const W = 90, H = 120;
const picture = (at) => { const a = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) a.set([...at(i % W, Math.floor(i / W)), 255], i * 4); return a; };
const plainBg = picture((x, y) => (y < 40 ? [200, 210, 220] : [90, 88, 86]));
const painted = (mode, at = { x: 384, y: 800 }, r = 170) => { const m = Mask.createSingle(view); Mask.strokeSingle(m, at, at, r, false, Snow.LEVEL[mode]); return m; };
const layer = (masks, pile = 50, bg = plainBg) => { const all = { snow: null, dust: null, ...masks }, area = Snow.area([all.snow, all.dust], W, H); return { area, ...Snow.layer({ bg, ...all, view, width: W, height: H, area }, { pile }) }; };
const pixel = (r, x, y) => { const i = (y - r.area.y) * r.area.width + (x - r.area.x); return { rgb: [...r.data.slice(i * 4, i * 4 + 3)], a: r.data[i * 4 + 3], deep: r.deep[i] }; };

test('積もる雪：値がなければ初めの値を使い、塗った所がなければ範囲もない', () => {
  assert.deepEqual(plain(Snow.pick({})), { pile: 50 });
  assert.deepEqual(plain(Snow.pick(Finish.initial({ weather: '曇り' }))), { pile: 50 });
  assert.equal(Snow.area([null, Mask.createSingle(view)], W, H), null);
});

test('範囲：2枚のマスクの塗った所を、どちらも含む', () => {
  const a = Snow.area([painted('deep', { x: 200, y: 900 }, 30), painted('dust', { x: 600, y: 200 }, 30)], W, H);
  assert.ok(a.x <= (170 * W) / 768 && a.x + a.width >= (630 * W) / 768 && a.y <= (170 * H) / 1024 && a.y + a.height >= (930 * H) / 1024);
});

test('雪の色：空の明るさに近い、わずかに青い白。暗い写真では暗く、赤い空なら赤みが移る', () => {
  const [r, g, b] = Snow.color(plainBg);
  assert.ok(r < g && g < b && g > 190 && g < 215);
  assert.ok(Math.max(...Snow.color(picture(() => [40, 40, 50]))) < 80);
  const red = Snow.color(picture((x, y) => (y < 40 ? [230, 160, 120] : [60, 50, 50])));
  assert.ok(red[0] > red[2]);
});

test('積もった雪は地面を隠し、うっすらは隠しきらない。塗っていない所には積もらない', () => {
  const p = pixel(layer({ snow: painted('deep') }), 45, 94);
  assert.ok(p.a > 240 && p.deep > 240 && Math.min(...p.rgb) > 130, JSON.stringify(p));
  const thin = layer({ snow: painted('thin') });
  assert.ok(thin.data.filter((v, i) => i % 4 === 3).every((v) => v < 220));
  assert.ok(thin.deep.every((v) => v === 0));
  const far = layer({ snow: painted('deep', { x: 384, y: 800 }, 60) });
  assert.equal(pixel(far, far.area.x, far.area.y).a, 0);
});

test('地面の雪は、地面の地平線より上に塗っても積もらない（坂なら、坂の地平線まで積もる）', () => {
  const y = Camera.horizon(view)[0].y * (H / view.height), m = painted('deep', { x: 384, y: 350 }, 300), area = Snow.area([m], W, H);
  const top = (slope) => { const r = Snow.layer({ bg: plainBg, snow: m, dust: null, view: { ...view, slope }, width: W, height: H, area }, { pile: 50 }); return area.y + Math.floor(r.data.findIndex((v, i) => i % 4 === 3 && v > 20) / 4 / area.width); };
  assert.ok(top(null) >= y - 2, `${top(null)} ${y}`);
  assert.ok(top({ angle: 10, direction: 0 }) < y - 6);
});

test('物の上：明るい模様に乗り、暗い所と、模様のない明るい空には乗らない', () => {
  const leaves = picture((x, y) => (y < 30 ? [225, 230, 235] : (y >> 2) % 2 ? [120, 130, 90] : [30, 35, 25])), r = layer({ dust: painted('dust', { x: 384, y: 512 }, 700) }, 50, leaves);
  const mean = (test_) => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test_(y)) { s += pixel(r, x, y).a; n++; } return s / n; };
  const bright = mean((y) => y > 40 && (y >> 2) % 2), dark = mean((y) => y > 40 && !((y >> 2) % 2));
  assert.ok(bright > 60 && bright > dark * 3, `${bright} ${dark}`);
  assert.ok(mean((y) => y < 15) < 2);
  assert.ok(r.deep.every((v) => v === 0)); // 足は沈まない
});

test('積もる量：多いほど厚く、物の上にも広く乗る。真下を向くほど厚さは見えない', () => {
  const g = Snow.ground(view, 1)(1500, 3800, {});
  assert.ok(Snow.raised(g, 100) > Snow.raised(g, 50) && Snow.raised(g, 50) > Snow.raised(g, 1));
  const down = Snow.ground({ ...view, pitch: -80 }, 1)(1500, 2000, {});
  assert.ok(Snow.raised(down, 50) / down.near < Snow.raised(g, 50) / g.near / 3);
  // 横に1の長さの画素数は、地面の点の間の長さと合う
  const a = Camera.groundPoint({ x: 1500, y: 3800 }, view, 1), b = Camera.groundPoint({ x: 1500 + g.near, y: 3800 }, view, 1);
  near(b.right - a.right, 1, 0.01);
});

test('雪に沈む足：足ごとの下の端から決め、雪のない所では沈まない。深さには上限がある', () => {
  const w = 60, h = 80, alpha = new Uint8ClampedArray(w * h), fill = (x0, x1, y1) => { for (let y = 0; y <= y1; y++) for (let x = x0; x < x1; x++) alpha[y * w + x] = 255; };
  fill(10, 20, 70);
  fill(40, 50, 66);
  const r = Snow.sink(alpha, w, h, 200, () => 10);
  assert.ok(r.line[15] < 67 && r.line[15] > 60 && r.line[45] < r.line[15]);
  assert.equal(r.line[30], Infinity);
  near(r.lift, 7, 0.01);
  assert.deepEqual(plain(r.feet.map((f) => [f.x, f.width])), [[15, 10], [45, 10]]);
  assert.ok(r.feet.every((f) => f.y < 67 && f.y > 56));
  near(Snow.sink(alpha, w, h, 200, () => 500).lift, 10, 0.01);
  assert.equal(Snow.sink(alpha, w, h, 200, () => 0), null);
  const one = Snow.sink(alpha, w, h, 200, (x) => (x < 30 ? 10 : 0));
  assert.equal(one.line[45], Infinity);
  assert.equal(Snow.sink(new Uint8ClampedArray(w * h), w, h, 200, () => 10), null);
});

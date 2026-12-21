// 濡れた地面（js/wet.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Wet, Mask, Camera, Finish } = load();
const view = { width: 3000, height: 4000, f: 2900, pitch: -14, roll: 3 };
const W = 90, H = 120;
const picture = (at) => { const a = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) a.set([...at(i % W, Math.floor(i / W)), 255], i * 4); return a; };
const bg = picture((x, y) => (y < 40 ? [200, 210, 220] : [120, 100, 90]));
const painted = (mode, at = { x: 384, y: 900 }, r = 150) => { const m = Mask.createSingle(view); Mask.strokeSingle(m, at, at, r, false, Wet.LEVEL[mode]); return m; };
const wet = (mask, v = Wet.NONE) => { const area = Wet.area(mask, W, H); return { area, ...Wet.surface({ bg, src: bg, mask, view, width: W, height: H, area }, v) }; };
const at = ({ area }, x, y) => (y - area.y) * area.width + (x - area.x);

test('濡れた地面：値がなければ初めの値を使い、塗った所がなければ範囲もない', () => {
  assert.deepEqual(plain(Wet.pick({})), { wet: 70, ripple: 30 });
  assert.deepEqual(plain(Wet.pick(Finish.initial({ weather: '雨' }))), { wet: 70, ripple: 30 });
  assert.equal(Wet.area(Mask.createSingle(view), W, H), null);
});

test('塗る強さ：濡らしたあとに水たまりを重ねられ、戻すとなくなる', () => {
  const m = painted('damp'), p = { x: 384, y: 900 }, i = 900 * m.width + 384;
  assert.equal(m.data[i], Math.round(255 * Wet.LEVEL.damp));
  Mask.strokeSingle(m, p, p, 40, false, Wet.LEVEL.puddle);
  assert.equal(m.data[i], 255);
  Mask.strokeSingle(m, p, p, 150, false, Wet.LEVEL.damp); // 水たまりの上を濡らしても、水たまりのまま
  assert.equal(m.data[i], 255);
  Mask.strokeSingle(m, p, p, 200, true);
  assert.equal(m.data[i], 0);
});

test('映る先：カメラの計算（視線の上下を裏返して写す）と同じで、地平線では動かず、地平線より上は映らない', () => {
  for (const p of [{ x: 300, y: 3900 }, { x: 1500, y: 2500 }, { x: 2800, y: 3200 }]) {
    const r = Camera.ray(p, view), want = Camera.project({ ...r, down: -r.down }, view), got = Wet.mirror(p, view);
    near(got.x, want.x, 1e-6);
    near(got.y, want.y, 1e-6);
  }
  const [a, b] = Camera.horizon(view), t = (1500 - a.x) / (b.x - a.x), y = a.y + (b.y - a.y) * t, q = Wet.mirror({ x: 1500, y: y + 0.01 }, view);
  near(q.y, y, 0.1);
  assert.equal(Wet.mirror({ x: 1500, y: y - 10 }, view), null);
});

test('坂：坂の面で折り返す。坂の地平線では動かず、水平な地平線より上でも、坂の地面なら濡れる', () => {
  const up = { ...view, slope: { angle: 8, direction: 0 } }, rad = Math.PI / 180;
  // カメラの正面（写真の左右の傾きなし）では、角度で確かめられる：見下ろす角度 a の視線は、a + 2 × 8° だけ上を向く
  const flat = { ...up, roll: 0 }, y = (deg) => 2000 + 2900 * Math.tan((deg - 14) * rad); // 見下ろす角度 → 写真の中の高さ（pitch −14）
  const p = Wet.mirror({ x: 1500, y: y(20) }, flat);
  near(p.x, 1500, 1e-6);
  near(p.y, y(-20 - 16), 1e-6);
  near(Wet.mirror({ x: 1500, y: y(-7.999) }, flat).y, y(-8.001), 0.01);
  assert.ok(Wet.mirror({ x: 1500, y: y(-4) }, flat));
  assert.equal(Wet.mirror({ x: 1500, y: y(-4) }, { ...flat, slope: null }), null);
});

test('積もった雪の下は濡れて見えない。雪のない所は変わらない', () => {
  const mask = painted('damp', { x: 384, y: 900 }, 200), area = Wet.area(mask, W, H), args = { bg, src: bg, mask, view, width: W, height: H, area };
  const dry = new Uint8Array(area.width * area.height), mid = area.x + (area.width >> 1);
  for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) if (x + area.x < mid) dry[y * area.width + x] = 255;
  const a = Wet.surface(args, Wet.NONE), b = Wet.surface({ ...args, dry }, Wet.NONE), y = 105;
  const left = at({ area }, mid - 4, y), right = at({ area }, mid + 4, y);
  assert.ok(a.tone[left * 4] < 250);
  assert.equal(b.tone[left * 4], 255);
  assert.equal(b.strength[left], 0);
  assert.equal(b.tone[right * 4], a.tone[right * 4]);
  assert.equal(b.strength[right], a.strength[right]);
});

test('背景のカメラ：傾きの分からない写真でも、ドールの置き方によらず決まる', () => {
  const set = { info: {}, width: 3000, height: 4000 }, v = Finish.backdrop(set), line = Camera.horizon(v);
  near(line[0].y, 1800, 1);
  assert.equal(Finish.backdrop({ ...set, manual: { pitch: -10 } }).pitch, -10);
});

test('写真の外：左右は折り返し、上は空の幅の中で折り返して、いちばん上の色へ半分まで近づける', () => {
  assert.deepEqual(plain(Wet.inside({ x: 10, y: 20 }, W, H, 30)), { x: 10, y: 20, far: 0 });
  assert.equal(Wet.inside({ x: -10.5, y: 20 }, W, H, 30).x, 10);
  assert.equal(Wet.inside({ x: W + 9.5, y: 20 }, W, H, 30).x, W - 10);
  assert.equal(Wet.inside({ x: 10, y: -10.5 }, W, H, 30).y, 10);
  for (const y of [-29, -45, -61, -5000]) { const p = Wet.inside({ x: 10, y }, W, H, 30); assert.ok(p.y >= 0 && p.y <= 30 && p.far <= 0.5, `${y} ${p.y}`); }
});

test('濡れ方：濡らした所は暗くなり、水たまりは強く映り、塗っていない所は変えない', () => {
  const damp = wet(painted('damp')), pool = wet(painted('puddle')), i = at(damp, 45, 105);
  assert.ok(damp.tone[i * 4] < 200);
  assert.equal(damp.puddle[i], 0);
  assert.ok(damp.strength[i] > 0);
  assert.equal(pool.puddle[i], 255);
  assert.ok(pool.strength[i] > damp.strength[i] * 3);
  assert.deepEqual([...damp.tone.slice(0, 3)], [255, 255, 255]);
  assert.equal(damp.strength[0], 0);
  assert.ok(wet(painted('damp'), { wet: 30, ripple: 0 }).tone[i * 4] > damp.tone[i * 4]);
});

test('濡れ方：地平線より上を塗っても濡れない', () => {
  const r = wet(painted('puddle', { x: 384, y: 150 }, 80));
  assert.ok(r.strength.every((v) => v === 0));
  assert.ok(r.tone.every((v) => v === 255));
});

test('ドールの映り込み：足元を通る線で折り返す（足元は動かず、頭は同じだけ下へ来る）', () => {
  const foot = { x: 100, y: 500 }, apply = ([a, b, c, d, e, f], p) => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });
  const flat = Wet.flip(foot, 0), head = apply(flat, { x: 110, y: 200 });
  near(head.x, 110, 1e-9);
  near(head.y, 800, 1e-9);
  for (const roll of [0, 5, -8]) { const p = apply(Wet.flip(foot, roll), foot); near(p.x, 100, 1e-9); near(p.y, 500, 1e-9); }
  // 傾いた写真でも、真上（写真の傾きの分だけ傾いた向き）にある頭は、真下に映る
  const t = (5 * Math.PI) / 180, p = apply(Wet.flip(foot, 5), { x: 100 + 300 * Math.sin(t), y: 500 - 300 * Math.cos(t) });
  near(p.x, 100 - 300 * Math.sin(t), 1e-9);
  near(p.y, 500 + 300 * Math.cos(t), 1e-9);
});

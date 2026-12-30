// 合成の仕上げ（js/finish.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Finish, Compose, Camera, Exif } = load();
const RAD = Math.PI / 180;
const info = (pitch) => Exif.shooting(Exif.parse(jpeg(photo({ accel: [0, -Math.cos(pitch * RAD), Math.sin(pitch * RAD)] })).buffer).tags);
const size = { width: 3024, height: 4032 };
const set = { info: info(-12), ...size, manual: {}, cameraHeight: 145, weather: '晴れ' };
const take = { info: info(0), ...size };
// 幅 300・高さ 1500 の四角い「ドール」
const box = { left: 1350, top: 1500, right: 1650, bottom: 3000 };
const marks = { top: { x: 1500, y: 1500 }, foot: { x: 1500, y: 3000 } };
const mask = { width: 302, height: 403, scale: 0.1, data: new Uint8Array(302 * 403) };
for (let y = 150; y < 300; y++) for (let x = 135; x < 165; x++) mask.data[y * 302 + x] = 255;

function scene(changes = {}, s = set) {
  const layout = { ...Compose.initial(s), foot: { x: 1512, y: 2800 }, marks, ...changes };
  const { height, matrix } = Compose.place({ set: s, take, doll: { height: 60 }, layout, box });
  return { g: Finish.ground({ set: s, layout, height }), layout, height, matrix, box, mask, edge: 400 };
}
// 影の濃い部分（最大の半分以上）の範囲と重心を、足元からの画素で返す
function extent(r, foot = { x: 1512, y: 2800 }) {
  const top = Math.max(...r.data), o = { left: Infinity, right: -Infinity, up: Infinity, down: -Infinity };
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    if (r.data[y * r.width + x] < top / 2) continue;
    const X = r.x + x * r.scale - foot.x, Y = r.y + y * r.scale - foot.y;
    o.left = Math.min(o.left, X); o.right = Math.max(o.right, X); o.up = Math.min(o.up, Y); o.down = Math.max(o.down, Y);
  }
  return o;
}
const cast = (direction, elevation, softness = 0, s = scene()) => Finish.shadow({ ...s, sun: { direction, elevation }, softness });

test('手で決める影：太陽の影と同じ値から始まり、決めた向きと長さの光になる', () => {
  const sunny = { direction: 45, elevation: 45, assumed: false };
  assert.deepEqual(plain(Finish.manualFrom(sunny)), { shadowTo: -135, shadowLong: 100 });
  assert.deepEqual(plain(Finish.manualFrom({ direction: null, elevation: 45 })), { shadowTo: 135, shadowLong: 60 });
  assert.equal(Finish.manualFrom({ direction: 0, elevation: 8 }).shadowLong, 300);
  const manual = Finish.lightOf({ shadowSource: 'manual', shadowTo: -135, shadowLong: 100 }, { direction: null, elevation: 45 });
  near(manual.direction, 45, 1e-9); near(manual.elevation, 45, 1e-9);
  assert.equal(Finish.lightOf({ shadowSource: 'pseudo', shadowTo: 0, shadowLong: 10 }, sunny), sunny);
  assert.deepEqual([0, 45, 90, 135, 180, -180, -90, -20, -45].map(Finish.towardText), ['奥', '右奥', '右', '右手前', '手前', '手前', '左', '奥', '左奥']);
  // 描いた影が、決めた向きへ、決めた長さだけ伸びる
  const at = (shadowTo, shadowLong) => { const l = Finish.lightOf({ shadowSource: 'manual', shadowTo, shadowLong }, sunny); return extent(cast(l.direction, l.elevation)); };
  const right = at(90, 100), left = at(-90, 100), front = at(180, 100), back = at(0, 100), long = at(90, 200);
  assert.ok(right.right > 300 && left.left < -300 && Math.abs(right.right + left.left) < 60);
  assert.ok(front.down > 200 && back.up < -100 && back.down < 60);
  assert.ok(long.right > right.right * 1.6);
});

test('初めの値：晴れは暖かくくっきり、曇り・雨は明るく青寄りでやわらかく', () => {
  const at = (weather) => plain(Finish.initial({ weather }));
  const sunny = at('晴れ'), cloudy = at('曇り');
  assert.ok(sunny.brightness > 0 && sunny.warmth > 0 && sunny.contrast > 0);
  assert.ok(cloudy.brightness > 0 && cloudy.warmth < 0 && cloudy.contrast < 0 && cloudy.saturation === 0);
  // 曇りは向きのない影。影の濃さ（広い影）と接地影（足の輪郭に沿う影）はどちらも 30
  assert.deepEqual([sunny.shadowSource, cloudy.shadowSource, cloudy.shadow, cloudy.contact], ['pseudo', 'soft', 30, 30]);
  assert.equal(at('日陰').shadowSource, 'soft');
  assert.deepEqual(at('雨'), cloudy);
  // 室内は向きのない影で、曇りより暗く、影は濃い。色温度は変えない
  const room = at('室内');
  assert.deepEqual([room.shadowSource, room.warmth, room.contrast], ['soft', 0, 0]);
  assert.ok(room.brightness < 0 && room.shadow > cloudy.shadow && room.contact > cloudy.contact);
  assert.equal(at('夜').shadow, 0);
  // どの天候でも、すべての項目に値がある
  // （選ぶ欄の項目は、選べる値のどれか）
  const items = Finish.GROUPS.flatMap((g) => g.items).filter((i) => !['shadowTo', 'shadowLong'].includes(i.key)); // 影の向きと長さは、手で決めるときに太陽の影から作る（manualFrom）
  for (const w of ['晴れ', '曇り', '雨', '日陰', '夕方', '夜', '室内', null]) {
    for (const { key, options } of items) {
      if (options) assert.ok(options.some(([v]) => v === at(w)[key]), `${w} ${key}`);
      else assert.equal(typeof at(w)[key], 'number', `${w} ${key}`);
    }
  }
});

test('ぼかし：合計は変わらず、広がる。端は端の値が続く', () => {
  const d = new Float32Array(21 * 21); d[10 * 21 + 10] = 100;
  const b = Finish.blur(d, 21, 21, 1, 2);
  near(b.reduce((a, v) => a + v), 100, 0.01);
  assert.ok(b[10 * 21 + 10] < 10 && b[10 * 21 + 8] > 0);
  near(b[10 * 21 + 8], b[8 * 21 + 10], 1e-4);
  assert.ok(Finish.blur(new Float32Array(400).fill(50), 10, 10, 4, 3).every((v) => Math.abs(v - 50) < 1e-3));
});

test('地面の位置：ドールの高さが身長に戻る', () => {
  near(scene().g.tall, 60, 0.01);
  near(scene({ factor: 1.5 }).g.tall, 90, 0.5);
  assert.equal(scene({ foot: { x: 1512, y: 100 } }).g, null); // 地平線より上
  // 傾きの分からない写真でも、仮の角度で影を付けられる
  near(Finish.ground({ set: { ...set, info: Exif.shooting({}) }, layout: scene().layout, height: 800 }).tall, 60, 60);
});

test('影は太陽と反対の向きに伸びる', () => {
  const front = extent(cast(0, 45)), back = extent(cast(180, 45)), right = extent(cast(90, 45)), left = extent(cast(-90, 45));
  assert.ok(front.down > 200 && front.up > -30, '正面の太陽 → 手前へ');
  assert.ok(back.up < -100 && back.down < 30, '真後ろの太陽 → 奥へ');
  assert.ok(right.left < -300 && right.right < 60, '右の太陽 → 左へ');
  assert.ok(left.right > 300 && left.left > -60, '左の太陽 → 右へ');
  assert.ok(right.down - right.up > 30, '真横からの光でも、線につぶれない');
});

test('影の長さは、太陽の高さから決まる', () => {
  // 高さ 45° では、影の長さ＝身長。足元と同じ距離で真横に伸びるので、画面上の長さは身長 × f / 奥行き
  const s = scene(), depth = s.g.forward * Math.cos(12 * RAD) + s.g.above * Math.sin(12 * RAD);
  const expected = (60 * s.g.view.f) / depth;
  const base = 0.1 * s.height * Math.cos(45 * RAD); // 影の付け根の左端
  near(-extent(cast(90, 45)).left - base, expected, expected * 0.05);
  near(-extent(cast(90, 60)).left - base, expected / Math.tan(60 * RAD), expected * 0.05);
});

test('影の付け根は、ドールの足元の左右に合う', () => {
  const s = scene(), half = 0.1 * s.height;
  for (const d of [0, 30, -50, 150, 180]) {
    const r = cast(d, 89.5); // ほぼ真上からの光では、影は付け根の線だけになる
    const e = extent(r);
    near(e.left, -half, 15, `左 ${d}`); near(e.right, half, 15, `右 ${d}`);
  }
});

test('やわらかい影は薄く広がる', () => {
  const hard = cast(90, 45, 0), soft = cast(90, 45, 100);
  assert.ok(Math.max(...soft.data) < Math.max(...hard.data));
  assert.ok(soft.width * soft.scale > hard.width * hard.scale);
});

test('カメラの後ろまで伸びる影と、写真の外の影でも止まらない', () => {
  const r = cast(0, 8);
  assert.ok(r.data.every(Number.isFinite));
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width * r.scale <= 3024 + r.scale && r.y + r.height * r.scale <= 4032 + r.scale);
});

test('接地影：足元の幅だけに、足元を中心に付く', () => {
  const s = scene(), e = extent(Finish.contact(s)), half = (150 * s.height) / 1500;
  near(e.left, -half, 12); near(e.right, half, 12);
  assert.ok(e.up < 0 && e.down > 0 && e.down - e.up < s.height * 0.1);
});

test('太陽：高さが分からないときは仮の値、夜は影を付けない', () => {
  assert.deepEqual(plain(Finish.sun({ sunDirection: 45, sunElevation: null }, '晴れ')), { direction: 45, elevation: 45, assumed: true });
  assert.equal(Finish.sun({ sunDirection: 45, sunElevation: 3 }, '晴れ').elevation, 8);
  assert.equal(Finish.sun({ sunDirection: 45, sunElevation: 30 }, '夜').direction, null);
});

test('色合わせ', () => {
  const run = (v, light = null, px = [100, 120, 140, 255]) => { const d = Uint8ClampedArray.from([...px, ...px]); Finish.adjust(d, 2, 1, { ...Finish.NEUTRAL, ...v }, light); return [...d]; };
  assert.deepEqual(run({}), [100, 120, 140, 255, 100, 120, 140, 255]); // 0 なら元のまま
  assert.ok(run({ brightness: 30 })[1] > 120);
  assert.deepEqual(run({ brightness: 50 }, null, [255, 255, 255, 255]).slice(0, 3), [255, 255, 255]);
  const warm = run({ warmth: 50 }); assert.ok(warm[0] > 100 && warm[2] < 140);
  const gray = run({ saturation: -100 }); assert.ok(gray[0] === gray[1] && gray[1] === gray[2]);
  const high = run({ contrast: 50 }, null, [50, 128, 200, 255]); assert.ok(high[0] < 50 && high[2] > 200);
  const lit = run({ sunSide: 100 }, Finish.lightVector({ direction: 90, elevation: 0 }, false)); assert.ok(lit[5] > lit[1]); // 右が明るい
  assert.ok(Finish.lightVector({ direction: 90, elevation: 0 }, true).x < 0); // 反転すると、切り抜きの中では左
  assert.deepEqual(run({ brightness: 50 }, null, [9, 9, 9, 0]).slice(0, 4), [9, 9, 9, 0]);
});

test('縁の色かぶり：黒い髪の白い縁が、内側の色に近づく', () => {
  const w = 60, make = () => { const d = new Uint8ClampedArray(w * w * 4); for (let y = 10; y < 50; y++) for (let x = 10; x < 50; x++) { const rim = Math.min(x - 10, 49 - x, y - 10, 49 - y) < 2; d.set([rim ? 230 : 30, rim ? 230 : 20, rim ? 230 : 20, rim ? 180 : 255], (y * w + x) * 4); } return d; };
  const before = make(), after = make();
  Finish.defringe(after, w, w, 100, 2);
  const at = (d, x, y) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
  assert.ok(at(after, 10, 30)[0] < 60);
  assert.equal(at(after, 10, 30)[3], 180); // 不透明さは変えない
  assert.deepEqual(at(after, 30, 30), at(before, 30, 30)); // 内側は変えない
  const none = make(); Finish.defringe(none, w, w, 0, 2); assert.deepEqual([...none], [...before]);
});

test('坂の影：後ろからの光の影は、上り坂では短く、下り坂では長くなる', () => {
  const length = (angle) => {
    const s = scene({}, { ...set, slope: { angle, direction: 0 } }), r = cast(180, 45, 0, s);
    const top = Math.max(...r.data);
    let y = Infinity;
    for (let i = 0; i < r.data.length; i++) if (r.data[i] > top / 2) { y = r.y + Math.floor(i / r.width) * r.scale; break; }
    const tip = Camera.groundPoint({ x: 1512, y }, s.g.view, s.g.above);
    return (tip.forward - s.g.forward) / s.g.tall;
  };
  for (const angle of [0, 8, -8]) near(length(angle), 1 / (1 + Math.tan((angle * Math.PI) / 180)), 0.03, String(angle));
});

// 半径 r の円の切り抜き（不透明さだけ）
const disk = (n, r) => Uint8ClampedArray.from({ length: n * n }, (_, i) => (Math.hypot((i % n) - n / 2 + 0.5, Math.floor(i / n) - n / 2 + 0.5) < r ? 255 : 0));

test('ふくらみの向き：縁は外を向き、真ん中はカメラを向く', () => {
  const n = 80, s = Finish.relief(disk(n, 30), n, n), at = (x, y) => y * n + x;
  assert.ok(s.nz[at(40, 40)] > 0.99);
  assert.ok(s.nx[at(68, 40)] > 0.5 && Math.abs(s.ny[at(68, 40)]) < 0.1); // 右の縁は右を向く
  assert.ok(s.ny[at(40, 12)] < -0.5); // 上の縁は上を向く
});

test('立体的な陰影：光の側の縁が明るく、反対の縁が暗い。逆光では縁が光り、真ん中は変えない', () => {
  const n = 80, a = disk(n, 30), shape = Finish.relief(a, n, n), at = (x, y) => (y * n + x) * 4;
  const run = (light) => {
    const d = new Uint8ClampedArray(n * n * 4);
    for (let i = 0; i < n * n; i++) d.set([120, 120, 120, a[i]], i * 4);
    Finish.adjust(d, n, n, { ...Finish.NEUTRAL, sunSide: 100 }, light, shape);
    return d;
  };
  const side = run(Finish.lightVector({ direction: 90, elevation: 0 }, false));
  assert.ok(side[at(68, 40)] > 130 && side[at(12, 40)] < 110);
  assert.equal(side[at(40, 40)], 120);
  const back = run(Finish.lightVector({ direction: 0, elevation: 10 }, false));
  assert.ok(back[at(68, 40)] > 125 && back[at(12, 40)] > 125); // 両側の縁が明るい
  assert.equal(back[at(40, 40)], 120);
  const v = Finish.lightVector({ direction: 180, elevation: 0 }, false);
  assert.ok(v.z > 0.99); // 順光はカメラの側から
});

test('縁に背景の光を回り込ませる所：縁のすぐ内側だけ', () => {
  const n = 200, a = disk(n, 80), r = Finish.rim(a, n, n), at = (x, y) => y * n + x;
  assert.ok(r[at(178, 100)] > 100); // 縁のすぐ内側
  assert.equal(r[at(100, 100)], 0); // 真ん中
  assert.equal(r[at(190, 100)], 0); // 外
});

test('縁に背景の光を回り込ませる所：写真の端で切れた所には出さない', () => {
  // 下の端まで続く、幅 100 の切り抜き
  const n = 200, a = new Uint8ClampedArray(n * n), at = (x, y) => y * n + x;
  for (let y = 60; y < n; y++) for (let x = 50; x < 150; x++) a[at(x, y)] = 255;
  const r = Finish.rim(a, n, n);
  assert.equal(r[at(100, n - 1)], 0); // 下の端
  assert.ok(r[at(50, n - 1)] > 100 && r[at(100, 60)] > 100); // 左の輪郭と上の輪郭
});

test('縁に回り込ませる初めの値：夜は 0、それ以外は 25', () => {
  assert.equal(Finish.initial({ weather: '晴れ' }).wrap, 25);
  assert.equal(Finish.initial({ weather: null }).wrap, 25);
  assert.equal(Finish.initial({ weather: '夜' }).wrap, 0);
});

// ---- 距離に応じた背景ぼかし ----

test('距離に応じたぼかし：足元で 0、地平線で 1。強さはドールの高さに比例する', () => {
  const s = { ...scene(), set }, d = Finish.depth(s, 50);
  near(d.sigma, s.height * 0.0023, 1e-9);
  near(Finish.depth(s, 100).sigma, d.sigma * 2, 1e-9);
  // from は地平線の上（視線が地面に向かわない）、to は足元の2倍の速さで地面に向かう所
  const r = Finish.ground({ set, layout: s.layout, height: s.height }).view, t = (p) => Camera.toward(Camera.ray(p, r), r), t0 = t(s.layout.foot);
  near(t(d.from) / t0, 0, 1e-9);
  near(t(d.to) / t0, 2, 1e-9);
  // 傾けずに撮ったので、地平線は足元の真上。地平線は from を通る
  near(d.from.x, s.layout.foot.x, 1e-6);
  assert.ok(d.from.y < s.layout.foot.y && d.to.y > s.layout.foot.y);
  near(Camera.horizon(r)[0].y, d.from.y, 1);
});

test('距離に応じたぼかしを使わないとき：アップ・傾きが分からない背景', () => {
  assert.equal(Finish.depth({ ...scene({ part: 'up' }), set }, 50), null);
  assert.equal(Finish.depthReady({ ...set, info: { ...set.info, accel: null } }, 'full'), false);
  assert.equal(Finish.depthReady(set, 'full'), true);
  // 初めの値：距離に応じてぼかせるときは 50。新しい仕上げは blurDepth を持つ
  assert.deepEqual([Finish.initial(set, null, true).blur, Finish.initial(set, null, false).blur, Finish.initial(set).blurDepth], [50, 0, true]);
  // 前の版で選んだ撮り方は使わない（0.99.19）
  assert.deepEqual(plain(Finish.initial({ ...set, template: 'hand' }, null, true)), plain(Finish.initial(set, null, true)));
  assert.equal(Finish.depthReady({ ...set, template: 'hand' }, 'full'), true);
});

test('保存した仕上げ：前に使った実写の影は、天候に合わせた影と濃さに替える', () => {
  const first = Finish.initial({ weather: '曇り' }), saved = { ...first, shadowSource: 'real', shadow: 100, contact: 60, softness: 30, brightness: 7, wrap: 40 };
  const r = Finish.restore(first, saved);
  assert.deepEqual([r.shadowSource, r.shadow, r.contact, r.softness], ['soft', 30, 30, 70]);
  assert.deepEqual([r.brightness, r.wrap, r.blurDepth], [7, 40, true]); // 影のほかは、保存した値のまま
  assert.deepEqual(plain(Finish.restore(first, null)), plain(first));
  // ほかの影は変えない。もっと前の版の仕上げ（shadowSource・blurDepth がない）は、太陽の向きから作る影と、一様なぼかし
  assert.equal(Finish.restore(first, { ...first, shadow: 90 }).shadow, 90);
  const old = Finish.restore(first, { shadow: 40, blur: 10 });
  assert.deepEqual([old.shadowSource, old.shadow, old.blurDepth], ['pseudo', 40, false]);
});

test('段の重ね方：割合が段の間なら、その間で直線的に変わる', () => {
  // グラデーションの位置 g（0〜1）の割合は |1 − 2g|。段 k を重ねる割合を、段の値で確かめる
  const alpha = (stops, g) => {
    for (let i = 1; i < stops.length; i++) {
      const [p0, a0] = stops[i - 1], [p1, a1] = stops[i];
      if (g <= p1) return p1 === p0 ? a1 : a0 + ((a1 - a0) * (g - p0)) / (p1 - p0);
    }
    return stops.at(-1)[1];
  };
  const levels = Finish.DEPTH_LEVELS;
  for (const g of [0, 0.1, 0.3, 0.45, 0.5, 0.6, 0.8, 1]) {
    const f = Math.min(1, Math.abs(1 - 2 * g));
    let v = 0; // 重ねたあとの、ぼかしの段（段の値で）
    for (let k = 1; k < levels.length; k++) { const a = alpha(plain(Finish.depthStops(k)), g); v = v * (1 - a) + levels[k] * a; }
    near(v, f, 1e-9, `g=${g}`);
  }
});

// ---- 向きのない影（曇り） ----

test('向きのない影：前後にずれた両足のそれぞれの下に付き、手は使わない', () => {
  // 切り抜き 1000×2000（そのまま背景に置く）。左足の下端 y=2000、右足は前後にずれて y=1950、手の下端は y=1300
  const W = 1000, H = 2000, m = { width: W, height: H, scale: 1, data: new Uint8Array(W * H) };
  const fill = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m.data[y * W + x] = 255; };
  fill(400, 450, 1500, 2000); fill(550, 600, 1500, 1950); fill(200, 230, 1000, 1300);
  const layout = { marks: { top: { x: 500, y: 0 }, foot: { x: 500, y: 2000 } } };
  const r = Finish.soft({ layout, height: H, matrix: [1, 0, 0, 1, 0, 0], mask: m, shadow: 85, contact: 85, edge: 384 });
  const at = (x, y) => r.data[Math.floor((y - r.y) / r.scale) * r.width + Math.floor((x - r.x) / r.scale)] / 255;
  // 両足のすぐ下は濃い（片足だけにならない）。足の間の下は、足の下より薄い
  assert.ok(at(425, 2012) > 0.6, `左足 ${at(425, 2012)}`);
  assert.ok(at(575, 1962) > 0.6, `右足 ${at(575, 1962)}`);
  assert.ok(at(500, 1962) < at(575, 1962) - 0.1);
  // 広い影は、足（手を除く）の左右の真ん中を中心に左右同じ。下へ行くほど薄い
  near(at(200, 1960), at(800, 1960), 0.03);
  assert.ok(at(500, 2150) < at(500, 2060) && at(500, 2150) > 0.05);
  // 濃さは値に比例する。0 なら付かない
  const lighter = Finish.soft({ layout, height: H, matrix: [1, 0, 0, 1, 0, 0], mask: m, shadow: 40, contact: 0, edge: 384 });
  assert.ok(lighter.data.every((v, i) => v <= r.data[i]));
  assert.equal(Finish.soft({ layout, height: H, matrix: [1, 0, 0, 1, 0, 0], mask: m, shadow: 0, contact: 0, edge: 384 }), null);
});

test('向きのない影：奥の足が 8% より上でも付く。長いすそには付かない', () => {
  const W = 1000, H = 2000, layout = { marks: { top: { x: 500, y: 0 }, foot: { x: 450, y: 2000 } } };
  const run = (...parts) => {
    const m = { width: W, height: H, scale: 1, data: new Uint8Array(W * H) };
    for (const [x0, x1, y0, y1] of parts) for (let y = y0; y < y1; y++) m.data.fill(255, y * W + x0, y * W + x1);
    const r = Finish.soft({ layout, height: H, matrix: [1, 0, 0, 1, 0, 0], mask: m, shadow: 0, contact: 85, edge: 384 });
    return (x, y) => r.data[Math.floor((y - r.y) / r.scale) * r.width + Math.floor((x - r.x) / r.scale)] / 255;
  };
  // 奥の足の下端は、足元の 10% 上（y=1800）
  const legs = run([400, 500, 1500, 2000], [520, 640, 1500, 1800]);
  assert.ok(legs(580, 1812) > 0.5 && legs(450, 2012) > 0.5);
  // 同じ高さに広がるすそ（幅 30%）
  const hem = run([400, 500, 1500, 2000], [200, 800, 1000, 1800]);
  assert.ok(hem(700, 1812) < 0.02 && hem(450, 2012) > 0.5);
});

test('空の色：上の青い空と全体を混ぜた色の比。飛んだ所は除き、鮮やかさは 0.25 で止める', () => {
  const w = 30, h = 30, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(y < 10 ? [120, 160, 230, 255] : [130, 130, 130, 255], (y * w + x) * 4);
  // 白く飛んだ画素（無視される）
  data.set([255, 255, 255, 255], 0);
  const s = Finish.skyColor(data, w, h);
  assert.ok(s.b > 1 && s.r < 1, '青み');
  assert.ok(Math.max(Math.abs(s.r - 1), Math.abs(s.g - 1), Math.abs(s.b - 1)) <= 0.25 + 1e-9);
  // 灰色なら 1
  const gray = new Uint8ClampedArray(w * h * 4).fill(128);
  const g = Finish.skyColor(gray, w, h);
  for (const v of [g.r, g.g, g.b]) near(v, 1, 1e-6);
  // 測れる所がなければ null
  assert.equal(Finish.skyColor(new Uint8ClampedArray(w * h * 4), w, h), null);
});

test('影の側に空の色：暗くなる側だけ青みを足し、明るい側とカメラを向いた所は変えない', () => {
  // 左右に並んだ 3 画素。光は右から。左の画素は暗くなる側
  const make = () => new Uint8ClampedArray([128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255]);
  const v = { ...Finish.NEUTRAL, sunSide: 100, skyShade: 100 }, light = { x: 1, y: 0, z: 0 }, sky = { r: 0.8, g: 1, b: 1.2 };
  const shape = { nx: [-1, 0, 1], ny: [0, 0, 0], nz: [0, 1, 0] };
  const a = make();
  Finish.adjust(a, 3, 1, v, light, shape, sky);
  const b = make();
  Finish.adjust(b, 3, 1, { ...v, skyShade: 0 }, light, shape, sky);
  assert.ok(a[2] > a[0], '暗い側は青が赤より強い');
  assert.deepEqual([...a.slice(4, 12)], [...b.slice(4, 12)], '真ん中と明るい側は同じ');
  assert.equal(b[0], b[2], '値が 0 なら色は変えない');
  // 光の当たる側を明るくが 0 なら、かからない
  const c = make();
  Finish.adjust(c, 3, 1, { ...v, sunSide: 0 }, light, shape, sky);
  assert.equal(c[0], c[2]);
});

test('空の色の初めの値：晴れ 30、夕方 20、ほかは 0', () => {
  const at = (weather) => Finish.initial({ weather }).skyShade;
  assert.deepEqual(['晴れ', '夕方', '曇り', '雨', '日陰', '夜', null].map(at), [30, 20, 0, 0, 0, 0, 0]);
});

// ---- 逆光の陰・光の縁 ----

test('逆光の陰：白い画素も同じ割合で暗くし、0 なら変えない', () => {
  const make = () => new Uint8ClampedArray([255, 255, 255, 255, 120, 80, 40, 200]);
  const a = make(), b = make();
  Finish.adjust(a, 2, 1, Finish.NEUTRAL, null);
  assert.deepEqual([...a], [...make()]);
  Finish.adjust(b, 2, 1, { ...Finish.NEUTRAL, shade: 100 }, null);
  assert.ok(b[0] < 50 && b[4] < 25, `${[...b]}`);
  assert.equal(b[7], 200); // 不透明さは変えない
  // 前の版で保存した仕上げ（値がない）は変えない
  const { shade, edgeLight, ...old } = Finish.NEUTRAL, c = make();
  Finish.adjust(c, 2, 1, old, null);
  assert.deepEqual([...c], [...make()]);
});

// 灰色の円（不透明さは disk）
const gray = (n, a) => { const d = new Uint8ClampedArray(n * n * 4); for (let i = 0; i < a.length; i++) d.set([120, 110, 100, a[i]], i * 4); return d; };

test('光の縁：光の側の輪郭のすぐ内側だけに付く', () => {
  const n = 200, d = gray(n, disk(n, 80)), at = (r, x, y) => r[(y * n + x) * 4 + 3], white = [255, 255, 255];
  const right = Finish.edgeLight(d, n, n, { x: 1, y: 0, z: 0 }, white);
  assert.ok(at(right, 179, 100) > 30, `${at(right, 179, 100)}`);
  assert.equal(at(right, 21, 100), 0); // 反対側
  assert.equal(at(right, 100, 100), 0); // 真ん中
  assert.equal(at(right, 190, 100), 0); // 外
  // 逆光では横からより強く、光と直角の向きの輪郭（上）にも少し回る。反対側には付かない
  const back = Finish.edgeLight(d, n, n, { x: 0.3, y: 0, z: -0.95 }, white);
  assert.ok(at(back, 179, 100) > at(right, 179, 100));
  assert.equal(at(right, 100, 21), 0);
  assert.ok(at(back, 100, 21) > 0 && at(back, 100, 21) < at(back, 179, 100));
  assert.equal(at(back, 21, 100), 0);
});

test('光の縁：順光と、光の向きがないときは付けない', () => {
  const n = 40, d = gray(n, disk(n, 15));
  assert.equal(Finish.edgeLight(d, n, n, null, [255, 255, 255]), null);
  assert.equal(Finish.edgeLight(d, n, n, { x: 0.3, y: 0, z: 0.95 }, [255, 255, 255]), null);
  assert.equal(Finish.facing({ x: 0, y: 0, z: -1 }), 1);
});

test('光の縁：写真の端で切れた所には出さない', () => {
  const n = 200, a = new Uint8ClampedArray(n * n);
  for (let y = 60; y < n; y++) for (let x = 50; x < 150; x++) a[y * n + x] = 255;
  const r = Finish.edgeLight(gray(n, a), n, n, { x: 0, y: 0.1, z: -0.99 }, [255, 255, 255]), at = (x, y) => r[(y * n + x) * 4 + 3];
  assert.equal(at(100, n - 1), 0); // 下の端
  assert.ok(at(50, 150) > 0 && at(149, 150) > 0); // 左右の輪郭
});

test('光の縁の色：背景の明るい所の色を、白と半分ずつ混ぜる', () => {
  const d = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 100; i++) d.set(i < 20 ? [240, 180, 120, 255] : [20, 30, 60, 255], i * 4);
  const [r, g, b] = Finish.brightColor(d);
  near(r, 255, 1e-6); near(g, 255 * (0.5 + 0.75 / 2), 1e-6); near(b, 255 * 0.75, 1e-6);
});

test('逆光の陰と光の縁の初めの値：どの天候でも 0', () => {
  for (const weather of ['晴れ', '夕方', '曇り', '雨', '日陰', '夜', '室内', null]) {
    const v = Finish.initial({ weather });
    assert.deepEqual([v.shade, v.edgeLight], [0, 0], weather);
  }
});

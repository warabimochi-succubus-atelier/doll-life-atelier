// 合成の計算（js/compose.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Compose, Take, Exif } = load();
const RAD = Math.PI / 180;
const tilted = (pitch, roll = 0) => Exif.shooting(Exif.parse(jpeg(photo({
  accel: [-Math.sin(roll * RAD) * Math.cos(pitch * RAD), -Math.cos(roll * RAD) * Math.cos(pitch * RAD), Math.sin(pitch * RAD)],
})).buffer).tags);
const size = { width: 3024, height: 4032 };
const makeSet = (pitch, roll) => ({ info: tilted(pitch, roll), ...size, manual: {}, cameraHeight: 145 });
const makeTake = (pitch, roll) => ({ info: tilted(pitch, roll), ...size });
const doll = { height: 60 };
const marks = { top: { x: 1500, y: 1000 }, foot: { x: 1500, y: 3000 } };
const box = { left: 1200, top: 1000, right: 1800, bottom: 3000 };
const layoutFor = (set, changes) => ({ ...Compose.initial(set), foot: { x: 1512, y: 4032 * 0.9 }, marks, ...changes });

test('切り抜きの印：不透明な部分の上端と、足元の真ん中', () => {
  const w = 10, h = 100, data = new Uint8Array(w * h * 4);
  const fill = (x0, x1, y0, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * w + x) * 4 + 3] = 255; };
  assert.equal(Compose.findMarks(data, w, h), null);
  fill(4, 6, 20, 30); fill(2, 8, 30, 70); fill(2, 4, 70, 90); fill(6, 8, 70, 90); // 頭・体・両足
  fill(0, 1, 5, 6); // 離れた1画素のごみ
  assert.deepEqual(plain(Compose.findMarks(data, w, h)), { box: { left: 2, top: 20, right: 8, bottom: 90 }, top: { x: 5, y: 20 }, foot: { x: 5, y: 90 } });
});

test('足元の印が背景の足元に、上端の印が計算した高さに来る', () => {
  const set = makeSet(-12.2), layout = layoutFor(set);
  const r = Compose.place({ set, take: makeTake(0), doll, layout, box });
  near(r.computed, 847, 1); // tests/camera.test.js と同じ条件
  near(r.height, r.computed, 1e-9);
  const foot = Compose.apply(r.matrix, marks.foot), top = Compose.apply(r.matrix, marks.top);
  near(foot.x, layout.foot.x, 1e-6); near(foot.y, layout.foot.y, 1e-6);
  near(foot.y - top.y, r.computed, 0.01); near(top.x, foot.x, 0.01);
  near(r.frame[3].x - r.frame[0].x, 600 * r.computed / 2000, 0.01);
});

test('ドール写真の左右の傾きを戻し、背景の傾きに合わせる', () => {
  // 右に 10° 傾けて撮ったドール：写真の中では、左に 10° 倒れて写る（頭が左へずれる）
  const lean = { foot: { x: 1500, y: 3000 }, top: { x: 1500 - 2000 * Math.sin(10 * RAD), y: 3000 - 2000 * Math.cos(10 * RAD) } };
  const upright = (set, changes) => {
    const r = Compose.place({ set, take: makeTake(0, -10), doll, layout: layoutFor(set, { marks: lean, ...changes }), box });
    const f = Compose.apply(r.matrix, lean.foot), t = Compose.apply(r.matrix, lean.top);
    return { angle: Math.atan2(t.x - f.x, f.y - t.y) / RAD, height: Math.hypot(t.x - f.x, t.y - f.y), r };
  };
  const level = upright(makeSet(-2));
  near(level.angle, 0, 0.001); near(level.height, level.r.computed, 0.01);
  near(upright(makeSet(-2), { flip: true }).angle, 0, 0.001);
  near(upright(makeSet(-2, -5)).angle, -5, 0.001); // 背景を右に傾けて撮ったら、背景の中では左に倒す
  near(upright(makeSet(-2), { rotation: 7 }).angle, 7, 0.001); // 手で回すのは時計回りがプラス
  near(upright(makeSet(-2), { rotation: 7, flip: true }).angle, 7, 0.001);
});

test('左右反転：足元はそのままで、左右が入れ替わる', () => {
  const set = makeSet(-2), p = { x: 1700, y: 2000 };
  const at = (flip) => Compose.apply(Compose.place({ set, take: makeTake(0), doll, layout: layoutFor(set, { flip }), box }).matrix, p);
  near(at(false).x - 1512, 1512 - at(true).x, 0.01);
  near(at(false).y, at(true).y, 0.01);
  assert.ok(at(false).x > 1512);
});

test('枠は、足元の印が切り抜きの端に寄っていても、左右反転しても、切り抜きに重なる', () => {
  const set = makeSet(-2), side = { top: { x: 1400, y: 1000 }, foot: { x: 1700, y: 3000 } };
  for (const flip of [false, true]) {
    const r = Compose.place({ set, take: makeTake(0), doll, layout: layoutFor(set, { marks: side, flip }), box });
    const xs = [box.left, box.right].map((x) => Compose.apply(r.matrix, { x, y: box.bottom }).x).sort((a, b) => a - b);
    near(r.frame[0].x, xs[0], 1e-6); near(r.frame[3].x, xs[1], 1e-6);
  }
});

test('足元を地面の上に収める：地平線より上なら、真下の地面まで下げる', () => {
  const set = makeSet(-2), low = { x: 500, y: 3600 };
  assert.deepEqual(plain(Compose.onGround(low, set)), low);
  for (const s of [set, makeSet(-2, -10), makeSet(8)]) {
    const p = Compose.onGround({ x: 500, y: 100 }, s);
    assert.equal(p.x, 500);
    const r = Compose.place({ set: s, take: makeTake(0), doll, layout: layoutFor(s, { foot: p }), box });
    assert.equal(r.reason, null);
    near(Math.atan(145 / r.distance) / RAD, 1, 0.02); // 見下ろす角度が 1° の所
  }
  // 地面が写っていない背景と、傾きが分からない背景では、そのまま
  assert.deepEqual(plain(Compose.onGround({ x: 500, y: 100 }, makeSet(60))), { x: 500, y: 100 });
  assert.deepEqual(plain(Compose.onGround({ x: 500, y: 100 }, { ...set, info: Exif.shooting({}) })), { x: 500, y: 100 });
});

test('高さの選び方と、置く面の高さ', () => {
  const set = makeSet(-2);
  const computed = (changes, d = doll) => Compose.place({ set, take: makeTake(0), doll: d, layout: layoutFor(set, changes), box }).computed;
  near(computed({ heightMode: 'custom', customHeight: 60 }, null), computed({}), 1e-9);
  assert.ok(computed({ surfaceHeight: 40 }) > computed({}));
});

test('前の版の「帽子込み」は、同じ高さの数値にして大きさを変えない', () => {
  const at = (layout, d) => plain(Compose.withoutHat(layout, d));
  assert.deepEqual(at({ heightMode: 'full', customHeight: null, factor: 1 }, { height: 60, fullHeight: 70 }), { heightMode: 'custom', customHeight: 70, factor: 1 });
  assert.equal(at({ heightMode: 'full' }, doll).heightMode, 'height');
  assert.equal(at({ heightMode: 'full' }, null).heightMode, 'height');
  assert.deepEqual(at({ heightMode: 'height', customHeight: null }, { height: 60, fullHeight: 70 }), { heightMode: 'height', customHeight: null });
});

test('計算できないときは、理由を返し、手で決めた大きさを使う', () => {
  const set = makeSet(-2);
  const at = (changes, { s = set, d = doll } = {}) => { const r = Compose.place({ set: s, take: makeTake(0), doll: d, layout: layoutFor(set, { base: 500, factor: 1.2, ...changes }), box }); return [r.reason, r.height]; };
  assert.deepEqual(at({ foot: { x: 1500, y: 500 } }), ['horizon', 600]);
  assert.deepEqual(at({}, { d: null }), ['doll', 600]);
  assert.deepEqual(at({}, { s: { ...set, info: Exif.shooting({}) } }), ['missing', 600]);
  // 連動を外したとき：計算した大きさは分かるが、使わない
  const [reason, height] = at({ auto: false });
  assert.equal(reason, null); near(height, 600, 1e-9);
});

test('足元を見下ろす角度での照合', () => {
  const set = makeSet(-2), take = { ...makeTake(-2), cutout: { ...size }, layout: layoutFor(set, { marks: { top: marks.top, foot: { x: 1512, y: 2016 } } }) };
  const r = Compose.lookDown({ set, take });
  near(r.doll, 2, 0.001);
  near(r.bg, 2 + Math.atan(0.4 * 4032 / 3028.4) / RAD, 0.01);
  const m = Take.match(set, take);
  assert.equal(m.items[0].key, 'lookDown');
  assert.equal(m.overall, 'retake');
  // 置き方を決める前と、切り抜きの画素数が元の写真と違うときは、カメラの傾きで比べる
  assert.equal(Take.match(set, { ...take, layout: null }).items[0].key, 'pitch');
  assert.equal(Take.match(set, { ...take, cutout: { width: 900, height: 1200 } }).items[0].key, 'pitch');
});

test('切れている辺：写真の端でまっすぐ切れた辺だけを見つける', () => {
  const w = 100, h = 200;
  const cut = (shape, W = w, H = h) => {
    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (shape(x, y)) data[(y * W + x) * 4 + 3] = 255;
    return plain(Compose.findCut(data, W, H, Compose.findMarks(data, W, H).box));
  };
  const none = { bottom: false, left: false, right: false };
  // 全身：頭と体が楕円、足が2本
  const full = (x, y) => Math.hypot((x - 50) / 50, (y - 80) / 80) < 1 || (y >= 120 && (Math.abs(x - 35) < 8 || Math.abs(x - 65) < 8));
  assert.deepEqual(cut(full), none);
  // 下が切れたバストアップ
  const bust = (x, y) => Math.hypot((x - 50) / 50, (y - 200) / 200) < 1;
  assert.deepEqual(cut(bust), { ...none, bottom: true });
  // 下と左が切れている
  assert.deepEqual(cut((x, y) => bust(x + 40, y)), { ...none, bottom: true, left: true });
  // 余白のある切り抜きでは、写真の端に届いていない辺は切れていない
  assert.deepEqual(cut((x, y) => y < 200 && bust(x - 20, y), 140, 260), none);
});

test('アップ：ドール写真を撮ったときの距離のままの大きさ。身長やカメラの高さでは変わらない', () => {
  const set = makeSet(-2), cut = { bottom: true, left: true, right: false };
  const bust = { left: 0, top: 0, right: 1489, bottom: 1922 }, up = { top: { x: 500, y: 0 }, foot: { x: 700, y: 1922 } };
  const take = { ...makeTake(-2), cutout: { width: 1489, height: 1922 } };
  const state = (changes = {}) => {
    const s = { set, take, doll, box: bust, cut, ...changes };
    s.layout = { ...Compose.initial(set), part: 'up', marks: up };
    s.layout.foot = Compose.upFoot(s);
    return { s, r: Compose.place(s) };
  };
  const { s, r } = state();
  near(r.height, 1922, 1e-6); // 同じ倍率で撮ったので、1画素が1画素のまま
  near(state({ doll: null }).r.height, 1922, 1e-6);
  near(state({ set: { ...set, cameraHeight: 15 } }).r.height, 1922, 1e-6);
  // 切れ目は背景の左下の角に合う
  const corner = Compose.apply(r.matrix, { x: 0, y: 1922 });
  near(corner.x, 0, 1e-6); near(corner.y, 4032, 1e-6);
  near(r.frame[0].x, corner.x, 1e-6); near(r.frame[0].y, corner.y, 1e-6); near(r.frame[2].x, 1489, 1e-6);
  assert.equal(Compose.cutVisible(s, r.matrix), false);
  const raised = { ...s, layout: { ...s.layout, foot: { x: s.layout.foot.x, y: 3500 } } };
  assert.equal(Compose.cutVisible(s, Compose.place(raised).matrix), true);
  // 背景の画素数が違っても、写る割合は同じ
  near(state({ set: { ...set, width: 1512, height: 2016 } }).r.height, 961, 1e-6);
  // 傾けて撮ったドールでも、切れ目が見えない
  const leaning = state({ take: { ...makeTake(-2, -8), cutout: take.cutout } });
  assert.equal(Compose.cutVisible(leaning.s, leaning.r.matrix), false);
  // 倍率が分からないとき
  assert.equal(Compose.place({ ...s, set: { ...set, info: Exif.shooting({}) } }).reason, 'focal');
});

test('アップ：切り抜きが元の写真と同じ大きさなら、ドール写真と同じ構図に置く', () => {
  const set = makeSet(-2), take = { ...makeTake(-2), cutout: { ...size } };
  const s = { set, take, doll, box: { left: 300, top: 2000, right: 1800, bottom: 4032 }, cut: { bottom: true, left: false, right: false }, layout: { ...Compose.initial(set), part: 'up', marks: { top: { x: 1000, y: 2000 }, foot: { x: 1100, y: 4032 } } } };
  s.layout.foot = Compose.upFoot(s);
  const p = Compose.apply(Compose.place(s).matrix, { x: 1234, y: 2345 });
  near(p.x, 1234, 1e-6); near(p.y, 2345, 1e-6);
  // 足元が写っていないので、見下ろす角度ではなくカメラの傾きで比べる
  assert.equal(Take.match(set, { ...take, layout: s.layout }).items[0].key, 'pitch');
});

test('書き出す大きさは長辺 4032px まで', () => {
  assert.deepEqual(plain(Compose.outputSize({ width: 3024, height: 4032 })), { width: 3024, height: 4032 });
  assert.deepEqual(plain(Compose.outputSize({ width: 5712, height: 4284 })), { width: 4032, height: 3024 });
});

test('坂：その場所の地面に立つ大きさになり、上り坂では平らな地平線より上にも置ける', () => {
  const { Camera, Shot } = load();
  const slope = { angle: 7, direction: 0 }, set = { ...makeSet(-5), cameraHeight: 40, slope };
  const r = Shot.resolve(set), v = { ...size, f: r.f, pitch: r.pitch, roll: r.roll };
  const down = 40 - 200 * Math.tan(7 * RAD), foot = Camera.project({ right: 10, forward: 200, down }, v), head = Camera.project({ right: 10, forward: 200, down: down - 60 }, v);
  const p = Compose.place({ set, take: makeTake(0), doll, layout: layoutFor(set, { foot }), box });
  near(p.computed, Math.hypot(head.x - foot.x, head.y - foot.y), 0.01); near(p.distance, Math.hypot(10, 200), 0.01);
  const high = { x: 1512, y: size.height / 2 - r.f * Math.tan(8 * RAD) }; // 平らなら地平線（上 5°）より上、坂の地平線（上 12°）より下
  assert.deepEqual(plain(Compose.onGround(high, set)), high);
  assert.ok(Compose.onGround(high, { ...set, slope: null }).y > high.y);
  // 平らな坂（0°）は、坂なしと同じ
  const flat = (s) => Compose.place({ set: { ...set, slope: s }, take: makeTake(0), doll, layout: layoutFor(set), box }).computed;
  near(flat({ angle: 0, direction: 20 }), flat(null), 1e-9);
});

test('地面のます目：足元を通り、1ますの長さが地面の上の長さに合う', () => {
  const { Camera, Shot } = load();
  for (const slope of [null, { angle: 6, direction: 10 }]) {
    const set = { ...makeSet(-5, 2), cameraHeight: 40, slope }, layout = layoutFor(set), g = Compose.grid({ set, layout });
    const view = { ...size, ...Shot.resolve(set) }, at = (p) => Camera.groundPoint(p, view, 40);
    const off = ([a, b]) => Math.abs((b.x - a.x) * (layout.foot.y - a.y) - (b.y - a.y) * (layout.foot.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
    assert.equal(g.lines.filter((l) => off(l) < 0.01).length, 2); // 足元で交わる2本
    const [a, b] = g.lines.at(-18).map(at); // 横の線の1本：16ます分
    near(Math.hypot(a.right - b.right, a.forward - b.forward), 16 * g.size, 0.01);
    assert.ok(g.lines.flat().every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  }
  assert.equal(Compose.grid({ set: { ...makeSet(-5), cameraHeight: 10 }, layout: { ...layoutFor(makeSet(-5)), surfaceHeight: 10 } }), null);
});

test('家でドールを撮った距離：切り抜きが元の写真と同じ大きさなら、印への視線から求める', () => {
  const { Camera, Shot } = load();
  for (const [pitch, height, distance] of [[-12.2, 40, 120], [0, 30, 60], [-5, 100, 250]]) {
    const take = makeTake(pitch), r = Shot.resolve(take), view = { ...size, f: r.f, pitch: r.pitch, roll: r.roll };
    const foot = Camera.project({ right: 0, forward: distance, down: height }, view), top = Camera.project({ right: 0, forward: distance, down: height - 60 }, view);
    const layout = { ...Compose.initial(makeSet(0)), marks: { top, foot } };
    near(Compose.homeDistance({ take: { ...take, cutout: size }, doll, layout }), distance, 1e-6, `${pitch} ${height}`);
    // 余白を取った切り抜きでは、写っている高さからおおよそ求める
    const rough = Compose.homeDistance({ take: { ...take, cutout: { width: 900, height: 2500 } }, doll, layout });
    assert.ok(Math.abs(rough / distance - 1) < 0.15, `${rough}`);
  }
  const layout = { ...Compose.initial(makeSet(0)), marks };
  assert.equal(Compose.homeDistance({ take: { ...makeTake(0), cutout: size }, doll, layout: { ...layout, part: 'up' } }), null);
  assert.equal(Compose.homeDistance({ take: { ...makeTake(0), cutout: size }, doll: null, layout }), null);
});

test('背景の距離と家で撮った距離：半分より近ければ知らせる', () => {
  assert.equal(Compose.distanceGap(200, 101).near, false);
  assert.equal(Compose.distanceGap(200, 99).near, true);
  assert.equal(Compose.distanceGap(null, 100), null);
  assert.equal(Compose.distanceGap(200, null), null);
});

test('手前に寄せる：足元は写真の下の外まで出せて、大きくなりすぎる所と見えなくなる所で止まる', () => {
  const set = { ...makeSet(-2), cameraHeight: 160 }, H = set.height;
  const state = (changes, d = { height: 160 }) => ({ set, take: makeTake(0), doll: d, layout: layoutFor(set, changes), box });
  const tall = state({}), y = Compose.lowest(tall), at = (s, foot) => Compose.place({ ...s, layout: { ...s.layout, foot } });
  assert.ok(y > H * 2, `${y}`);
  const r = at(tall, { x: 1512, y });
  assert.ok(r.computed <= H * 3.5 + 2);
  assert.ok(Compose.apply(r.matrix, marks.top).y <= H * 0.85 + 2);
  // 実物大の小さいドールは、足元が写真の中にあるときと、あまり変わらない所で止まる（見えなくならない）
  const small = state({}, { height: 40 }), low = Compose.lowest(small);
  assert.ok(low >= H && low < y);
  if (low > H) assert.ok(Compose.apply(at(small, { x: 1512, y: low }).matrix, marks.top).y <= H * 0.85 + 2);
  // 寄せた後に小さくすると、見える所まで戻す。写真の中の足元は変えない
  assert.deepEqual(plain(Compose.keepNear(state({ foot: { x: 1512, y } }, { height: 40 }))), { x: 1512, y: low });
  assert.deepEqual(plain(Compose.keepNear(state({ foot: { x: 5, y: H } }))), { x: 5, y: H });
  // 大きさを変えずに動かすときも、上端が見える所まで
  const fixed = state({ auto: false, base: H });
  near(Compose.lowest(fixed), H * 1.85, 2);
});

test('距離で動かす：指定した距離になり、範囲の外では止まる', () => {
  for (const [pitch, roll, x] of [[-2, 0, 1512], [-8, 3, 700]]) {
    const set = { ...makeSet(pitch, roll), cameraHeight: 160 }, s = { set, take: makeTake(0), doll: { height: 160 }, layout: layoutFor(set, { foot: { x, y: 4032 * 0.9 } }), box };
    const [close, far] = Compose.distances(s), at = (d) => { const foot = Compose.atDistance(s, d); return { foot, d: Compose.place({ ...s, layout: { ...s.layout, foot } }).distance }; };
    assert.ok(close < 100 && far > 1000, `${close} ${far}`);
    for (const d of [close * 1.2, 150, 400, 1000]) near(at(d).d, d, d * 0.001);
    assert.ok(at(150).foot.y > 4032 && at(400).foot.y < at(150).foot.y);
    near(at(1).d, close, close * 0.1); // 左右の傾きがあると、止まる所が左右の位置で少し変わる
  }
  const set = makeSet(-2);
  assert.equal(Compose.distances({ set, take: makeTake(0), doll, layout: layoutFor(set, { part: 'up' }), box }), null);
});

test('足元が写真の外に出たら、写っている部分の真ん中で見下ろす角度を比べる', () => {
  const set = { ...makeSet(0), cameraHeight: 160 }, take = { ...makeTake(0), cutout: size }, H = set.height;
  const layout = layoutFor(set, { foot: { x: 1512, y: H * 2 } }), s = { set, take, doll: { height: 160 }, layout, box };
  const { Shot } = load(), u = Compose.upperOf(s, Compose.place(s));
  near(u.y, H * 0.75, 2); // 頭のてっぺんはカメラと同じ高さなので、写真の真ん中から下に写る
  near(u.share, 1 / 3, 0.01);
  const look = Compose.lookDown({ set, take: { ...take, layout: { ...layout, upper: u } } });
  assert.ok(look.bg < Compose.lookDown({ set, take: { ...take, layout } }).bg);
  near(look.bg, Math.atan((H * 0.25) / Shot.resolve(set).f) / RAD, 0.1);
  assert.equal(Compose.upperOf({ ...s, layout: layoutFor(set) }, Compose.place({ ...s, layout: layoutFor(set) })), null);
});

test('撮影ガイドでドールを置く位置を決めていれば、合成の初めの足元にする', () => {
  assert.deepEqual(plain(Compose.initial({ ...size, spot: { x: 100, y: 3000 } }).foot), { x: 100, y: 3000 });
  assert.deepEqual(plain(Compose.initial(size).foot), { x: 1512, y: 4032 * 0.92 });
});

test('右へ下る坂：右へ置くほど地面が低く、ます目は正面を向いたまま傾く', () => {
  const { Shot } = load();
  const slope = Shot.slopeFrom({ forward: 0, right: -8 }), set = { ...makeSet(-5), cameraHeight: 100, slope }, flat = { ...set, slope: null };
  const size = (s, x) => { const layout = { ...layoutFor(set), foot: { x, y: set.height * 0.8 } }; return Compose.place({ set: s, take: makeTake(0), doll, layout, box }).computed; };
  const mid = set.width / 2;
  // 真ん中では変わらず、右では地面が低い分だけ遠いので小さく、左では大きくなる
  assert.ok(Math.abs(size(set, mid) / size(flat, mid) - 1) < 0.01);
  assert.ok(size(set, set.width * 0.8) < size(flat, set.width * 0.8) * 0.99);
  assert.ok(size(set, set.width * 0.2) > size(flat, set.width * 0.2) * 1.01);
  // 横に伸びる線は右下がりになる
  const { lines } = Compose.grid({ set, layout: { ...layoutFor(set), foot: { x: mid, y: set.height * 0.8 } } });
  const [a, b] = lines[17 + 10]; // 足元を通る横の線
  assert.ok((b.y - a.y) / (b.x - a.x) > 0.05, `${a.x},${a.y} ${b.x},${b.y}`);
});

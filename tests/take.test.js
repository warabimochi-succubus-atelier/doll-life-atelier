// ドール写真のペアの確認と、背景との照合（js/take.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Take, Match, Exif } = load();
const info = (options) => Exif.shooting(Exif.parse(jpeg(photo(options)).buffer).tags);
const none = Exif.shooting({});
const RAD = Math.PI / 180;
const down = (deg) => [0, -Math.cos(deg * RAD), -Math.sin(deg * RAD)];
const size = { width: 3024, height: 4032 };
const set = { info: info({ accel: down(2) }), ...size, manual: {}, weather: '晴れ', template: null };
const keys = (r) => plain(r.items.map((x) => [x.key, x.level]));

test('切り抜きは、元の写真に収まる大きさならよい', () => {
  assert.equal(Take.fits(size, { ...size }), true);
  assert.equal(Take.fits(size, { width: 1489, height: 1922 }), true); // 余白が取られて小さくなったもの
  assert.equal(Take.fits(size, { width: 4032, height: 3024 }), false);
});

test('透明な部分の確認', () => {
  assert.equal(Take.hasTransparency([0, 0, 0, 255, 0, 0, 0, 0]), true);
  assert.equal(Take.hasTransparency([0, 0, 0, 255, 0, 0, 0, 250]), false);
});

test('背景 2°下向き、ドール 12.2°下向き → 撮り直し推奨', () => {
  const r = Take.match(set, { info: info({ accel: down(12.2) }), ...size, windowLight: false });
  assert.equal(r.overall, 'retake');
  assert.deepEqual(keys(r), [['pitch', 'retake'], ['roll', 'ok'], ['focal', 'ok']]);
  assert.match(r.items[0].message, /見下ろしすぎ.*10\.2°/);
});

test('光の向きは、窓からの日差しで撮ったときだけ比べる', () => {
  const take = { info: info({ accel: down(2) }), ...size, windowLight: true };
  assert.deepEqual(keys(Take.match(set, take)).at(-1), ['light', 'ok']);
  assert.equal(Take.match(set, { ...take, windowLight: false }).items.length, 3);
  assert.deepEqual(keys(Take.match({ ...set, weather: '夜' }, take)).at(-1), ['light', 'unknown']);
  assert.deepEqual(keys(Take.match(set, { ...take, info: info({ gps: false }) })).at(-1), ['light', 'unknown']);
});

test('光の向きの段階', () => {
  assert.deepEqual([29, 30, 59, 60, 180].map((d) => Match.light(0, d).level), ['ok', 'fix', 'fix', 'retake', 'retake']);
  assert.equal(Match.light(170, -170).level, 'ok');
  assert.match(Match.light(35, -145).message, /逆です（背景は右前方、ドールは左後ろから。差 180°）/);
});

test('引きの構図：ドールを望遠で撮った違いは問題にしない。広角側の違いは知らせる', () => {
  assert.equal(Match.focal(26, 52, 'far').level, 'ok');
  assert.match(Match.focal(26, 52, 'far').message, /引きの構図/);
  assert.equal(Match.focal(52, 26, 'far').level, 'retake');
  assert.equal(Match.focal(26, 52, 'back').level, 'retake');
});

test('撮影情報のないドール写真は比べられない', () => {
  assert.equal(Take.match(set, { info: none, ...size, windowLight: false }).overall, 'unknown');
});

test('基準にする物で測った、家と現地の比較', () => {
  const { Take: T, Camera: C, Shot: S } = load();
  const set = { info: info({ accel: down(10) }), width: 3024, height: 4032, manual: {}, cameraHeight: 40 };
  const r = S.resolve(set), view = { width: 3024, height: 4032, f: r.f, pitch: r.pitch, roll: r.roll };
  const spot = C.project({ right: 0, forward: 120, down: 40 }, view);
  assert.equal(T.homeCompare(set, { marker: null }), null);
  const near = T.homeCompare({ ...set, spot }, { marker: { height: 30, distance: 50 } });
  assert.equal(Math.round(near.field.distance), 120); assert.equal(near.heightOff, true); assert.equal(near.near, true);
  const same = T.homeCompare({ ...set, spot }, { marker: { height: 42, distance: 110 } });
  assert.equal(same.heightOff, false); assert.equal(same.near, false);
  assert.equal(T.homeCompare(set, { marker: { height: 42, distance: 110 } }).field.distance, null); // ドールを置く位置を決めていない
});

test('足元が、元の写真の下の端で切れているか', () => {
  const picture = (shape, width, height) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (shape(x, y)) data[(y * width + x) * 4 + 3] = 255;
    return { data, width, height };
  };
  // 広いスカートと、2本の細い足（足は bottom まで）
  const doll = (bottom) => (x, y) => (y >= 40 && y < 200 && Math.abs(x - 150) < 100) || (y >= 200 && y < bottom && (Math.abs(x - 120) < 12 || Math.abs(x - 180) < 12));
  const photo = { height: 400 };
  // 元の写真と同じ大きさの切り抜き
  assert.equal(Take.bottomCut(picture(doll(400), 300, 400), photo, 0), 'foot');
  assert.equal(Take.bottomCut(picture(doll(390), 300, 400), photo, 0), null);
  assert.equal(Take.bottomCut(picture((x, y) => y >= 40 && Math.abs(x - 150) < 100, 300, 400), photo, 0), 'wide');
  // 余白を取った切り抜きは、同じ画像でも、元の写真の中の位置で決まる
  const tight = picture((x, y) => doll(400)(x + 50, y + 40), 200, 360);
  assert.equal(Take.bottomCut(tight, photo, 40), 'foot');
  assert.equal(Take.bottomCut(tight, photo, 20), null);
  assert.equal(Take.bottomCut(picture(() => false, 300, 400), photo, 0), null);
});

test('切り抜きの大きさの候補：2400万画素の写真では、写真アプリが縮めて切り抜いた大きさも調べる', () => {
  assert.deepEqual(plain(Take.cutoutScales({ width: 3024, height: 4032 })), [1]);
  assert.deepEqual(plain(Take.cutoutScales({ width: 4284, height: 5712 })), [1, 4032 / 5712]);
});

test('切れているときの文：アップと決めてあれば出さない', () => {
  assert.equal(Take.cutNote(null), '');
  assert.equal(Take.cutNote('foot', 'up'), '');
  assert.match(Take.cutNote('foot'), /^足元が.*余白.*丸い台/);
  assert.match(Take.cutNote('wide'), /「アップ」として始まります/);
  assert.match(Take.cutNote('wide', 'full'), /^足元が/);
});

test('切り抜きを付け替えると、印と消した所は決め直す。置いた位置は、アップのときだけ捨てる', () => {
  assert.deepEqual(plain(Take.recut(null)), { layout: null, erase: null, white: null });
  assert.deepEqual(plain(Take.recut({ part: 'full', foot: { x: 1, y: 2 }, factor: 1.2, marks: {} }).layout), { factor: 1.2, foot: { x: 1, y: 2 }, marks: null });
  assert.deepEqual(plain(Take.recut({ part: 'up', foot: { x: 1, y: 2 }, factor: 1.2, marks: {} }).layout), { factor: 1.2, marks: null });
});

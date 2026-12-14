// 撮影情報の読み取り（js/exif.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { tiff, jpeg, png, heic, photo, ASCII, SHORT, LONG, RATIONAL } = require('./fixtures');

const { Exif } = load();
const read = (u8) => Exif.parse(u8.buffer);

function checkPhoto(r, format) {
  assert.equal(r.format, format);
  assert.equal(r.found, true);
  const s = plain(Exif.shooting(r.tags));
  assert.equal(s.model, 'iPhone 16 Plus');
  assert.equal(s.orientation, 6);
  assert.equal(s.focal35, 26);
  near(s.focal, 5.96, 1e-9);
  assert.deepEqual([s.pixelWidth, s.pixelHeight], [4032, 3024]);
  assert.deepEqual([s.lat, s.lon, s.heading, s.headingMagnetic], [35.5, 135, 123.4, false]);
  assert.deepEqual([s.time, s.timeSource], [Date.UTC(2024, 5, 21, 3), 'offset']);
  assert.deepEqual(s.accel, [0, -1, 0]);
}

test('JPEG・HEIC・PNG のどれからも同じ値を読む（バイト順は両方）', () => {
  for (const le of [false, true]) {
    const t = photo({ le });
    checkPhoto(read(jpeg(t)), 'jpeg');
    checkPhoto(read(heic(t)), 'heic');
    checkPhoto(read(png(t)), 'png');
  }
});

test('HEIC：置き場所の表（iloc）をたどる。たどれないときは全体から探す', () => {
  checkPhoto(read(heic(photo(), { marker: false })), 'heic');
  checkPhoto(read(heic(photo(), { brokenLocation: true })), 'heic');
});

test('位置情報をオフにした写真：位置と向きだけがなく、焦点距離・日時・傾きは残る', () => {
  const s = plain(Exif.shooting(read(jpeg(photo({ gps: false }))).tags));
  assert.deepEqual([s.lat, s.lon, s.heading, s.altitude], [null, null, null, null]);
  assert.equal(s.focal35, 26);
  assert.equal(s.timeSource, 'offset');
  assert.deepEqual(s.accel, [0, -1, 0]);
});

test('切り抜き PNG：eXIf にあるのは画像サイズだけ', () => {
  const r = read(png(tiff({ exif: [[0xA002, LONG, [3024]], [0xA003, LONG, [4032]]] })));
  assert.equal(r.found, true);
  assert.ok(r.pngChunks.includes('eXIf'));
  const s = plain(Exif.shooting(r.tags));
  assert.deepEqual([s.pixelWidth, s.pixelHeight], [3024, 4032]);
  for (const k of ['focal35', 'time', 'lat', 'lon', 'heading', 'accel', 'orientation']) assert.equal(s[k], null, k);
});

test('撮影情報のない写真', () => {
  for (const u8 of [jpeg(null), png(null), new Uint8Array(0), new Uint8Array(40)]) {
    const r = read(u8);
    assert.equal(r.found, false);
    assert.deepEqual(plain(r.tags), {});
  }
});

test('途中で切れたファイルや壊れた値でも止まらない', () => {
  for (const make of [jpeg, png, heic]) {
    const full = make(photo());
    for (let n = 0; n < full.length; n++) Exif.shooting(read(full.slice(0, n)).tags);
    // 1バイトずつ壊しても例外を出さない
    for (let i = 0; i < full.length; i++) {
      const broken = full.slice();
      broken[i] ^= 0xFF;
      Exif.shooting(read(broken).tags);
    }
  }
});

test('値なし（分母 0、換算焦点距離 0）は null にする', () => {
  const s = plain(Exif.shooting(read(jpeg(tiff({
    exif: [[0x920A, RATIONAL, [[0, 0]]], [0xA405, SHORT, [0]]],
    gps: [[0x0001, ASCII, 'N'], [0x0002, RATIONAL, [[0, 0], [0, 0], [0, 0]]], [0x0003, ASCII, 'E'], [0x0004, RATIONAL, [[135, 1], [0, 1], [0, 1]]]],
  }))).tags));
  assert.deepEqual([s.focal, s.focal35, s.lat, s.lon], [null, null, null, null]);
});

test('南緯・西経はマイナス、磁北基準の向きは印を付ける', () => {
  const s = plain(Exif.shooting({
    GPSLatitude: [10, 30, 0], GPSLatitudeRef: 'S', GPSLongitude: [20, 0, 36], GPSLongitudeRef: 'W',
    GPSImgDirection: 360, GPSImgDirectionRef: 'M', GPSAltitude: 5, GPSAltitudeRef: 1,
  }));
  assert.equal(s.lat, -10.5);
  near(s.lon, -20.01, 1e-9);
  assert.deepEqual([s.heading, s.headingMagnetic, s.altitude], [0, true, -5]);
});

test('撮影時刻：日時＋時差 → GPS の時刻 → この端末の時差、の順に使う', () => {
  const t = { DateTimeOriginal: '2024:01:01 08:00:00', GPSDateStamp: '2023:12:31', GPSTimeStamp: [23, 0, 5.5] };
  assert.deepEqual(plain(Exif.captureTime({ ...t, OffsetTimeOriginal: '+09:00' })), { time: Date.UTC(2023, 11, 31, 23), source: 'offset' });
  assert.deepEqual(plain(Exif.captureTime(t)), { time: Date.UTC(2023, 11, 31, 23, 0, 5), source: 'gps' });
  assert.deepEqual(plain(Exif.captureTime({ DateTimeOriginal: t.DateTimeOriginal })), { time: new Date(2024, 0, 1, 8).getTime(), source: 'device' });
  assert.equal(Exif.captureTime({ DateTimeOriginal: '0000:00:00 00:00:00' }), null);
  assert.equal(Exif.captureTime({}), null);
});

test('ピントの距離の範囲と位置。位置は、正しい向きで表示した写真での割合にする', () => {
  const at = (options) => plain(Exif.shooting(read(jpeg(photo({ focusRange: [1.5, 0.75], ...options }))).tags));
  const s = at({ subjectArea: [3024, 756, 400, 400] }); // 横 4032・縦 3024 の画像の、右寄り・上寄り
  assert.deepEqual(s.focusRange, [0.75, 1.5]);
  assert.deepEqual(s.focusPoint, { x: 0.75, y: 0.75 }); // 縦持ち：時計回りに 90° 回して表示する
  const point = (orientation) => at({ orientation, subjectArea: [3024, 756] }).focusPoint;
  assert.deepEqual([1, 3, 8].map(point), [{ x: 0.75, y: 0.25 }, { x: 0.25, y: 0.75 }, { x: 0.25, y: 0.25 }]);
  assert.equal(at({ subjectArea: [5000, 100] }).focusPoint, null); // 写真の外
  const none = plain(Exif.shooting(read(jpeg(photo())).tags));
  assert.deepEqual([none.focusRange, none.focusPoint], [null, null]);
});

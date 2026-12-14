// テスト用の写真データをバイト列で組み立てる。画像としては表示できない、撮影情報の入れ物だけのデータ。
// 実写の写真や、実際の撮影場所は使わない
const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : typeof p === 'number' ? [p] : [...p])));
const uint = (v, n, le = false) => {
  const a = [];
  for (let i = 0; i < n; i++) { a.unshift(v % 256); v = Math.floor(v / 256); }
  return le ? a.reverse() : a;
};
const signed = (v) => (v < 0 ? v + 2 ** 32 : v);

// TIFF の型。値は、有理数なら [分子, 分母] の配列、それ以外は数値の配列か文字列
const ASCII = 2, SHORT = 3, LONG = 4, RATIONAL = 5, UNDEFINED = 7, SRATIONAL = 10;
const UNIT = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 };

function encode(type, value, le) {
  if (type === ASCII) return bytes(value, 0);
  if (type === UNDEFINED) return bytes(value);
  if (type === SHORT || type === LONG) return bytes(...value.map((v) => uint(v, UNIT[type], le)));
  return bytes(...value.flatMap(([n, d]) => [uint(signed(n), 4, le), uint(signed(d), 4, le)]));
}

// 1つのディレクトリ。at は、基準の位置からこのディレクトリまでの距離
function directory(entries, at, le) {
  const head = [...uint(entries.length, 2, le)], data = [];
  const dataAt = at + 2 + entries.length * 12 + 4;
  for (const [tag, type, value] of entries) {
    const b = encode(type, value, le);
    head.push(...uint(tag, 2, le), ...uint(type, 2, le), ...uint(b.length / UNIT[type], 4, le));
    if (b.length <= 4) head.push(...b, ...Array(4 - b.length).fill(0));
    else { head.push(...uint(dataAt + data.length, 4, le)); data.push(...b, ...(b.length % 2 ? [0] : [])); }
  }
  return bytes(head, [0, 0, 0, 0], data);
}

function tiff({ ifd0 = [], exif = null, gps = null, le = false }) {
  const pointers = [...(exif ? [0x8769] : []), ...(gps ? [0x8825] : [])];
  const build = (offsets) => directory([...ifd0, ...pointers.map((tag, i) => [tag, LONG, [offsets[i]]])], 8, le);
  const exifAt = 8 + build([0, 0]).length;
  const exifDir = exif ? directory(exif, exifAt, le) : [];
  const gpsAt = exifAt + exifDir.length;
  const offsets = exif ? [exifAt, gpsAt] : [gpsAt];
  return bytes(le ? 'II' : 'MM', uint(42, 2, le), uint(8, 4, le), build(offsets), exifDir, gps ? directory(gps, gpsAt, le) : []);
}

// Apple の MakerNote（中の位置は MakerNote の先頭が基準）
const appleMakerNote = (accel, focusRange) => bytes('Apple iOS', [0, 0, 1], 'MM', directory([
  [0x0001, LONG, [16]],
  [0x0008, SRATIONAL, accel.map((v) => [Math.round(v * 1e6), 1e6])],
  ...(focusRange ? [[0x000C, RATIONAL, focusRange.map((v) => [Math.round(v * 256), 256])]] : []),
], 14, false));

const segment = (marker, body) => bytes(0xFF, marker, uint(body.length + 2, 2), body);
const jpeg = (t) => bytes([0xFF, 0xD8], segment(0xE0, bytes('JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0])), t ? segment(0xE1, bytes('Exif', [0, 0], t)) : [], [0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);

const chunk = (type, body) => bytes(uint(body.length, 4), type, body, [0, 0, 0, 0]); // CRC は読まないので 0
const png = (t) => bytes([0x89], 'PNG', [0x0D, 0x0A, 0x1A, 0x0A], chunk('IHDR', new Uint8Array(13)), t ? chunk('eXIf', t) : [], chunk('IDAT', new Uint8Array(4)), chunk('IEND', []));

// HEIC。marker が false なら "Exif\0\0" を付けない（iloc をたどらないと見つからない）
function heic(t, { marker = true, brokenLocation = false } = {}) {
  const box = (type, ...body) => { const b = bytes(...body); return bytes(uint(b.length + 8, 4), type, b); };
  const infe = (id, type) => box('infe', [2, 0, 0, 0], uint(id, 2), [0, 0], type, 0);
  const item = bytes(uint(marker ? 6 : 0, 4), marker ? bytes('Exif', [0, 0]) : [], t);
  const ftyp = box('ftyp', 'heic', [0, 0, 0, 0], 'mif1heic');
  const image = new Uint8Array(20).fill(7);
  const meta = (at) => box('meta', [0, 0, 0, 0],
    box('iinf', [0, 0, 0, 0], uint(2, 2), infe(1, 'hvc1'), infe(50, 'Exif')),
    box('iloc', [1, 0, 0, 0], [0x44, 0x00], uint(2, 2),
      uint(1, 2), [0, 0], [0, 0], uint(1, 2), uint(at, 4), uint(image.length, 4),
      uint(50, 2), [0, 0], [0, 0], uint(1, 2), uint(brokenLocation ? 0 : at + image.length, 4), uint(item.length, 4)));
  const at = ftyp.length + meta(0).length + 8;
  return bytes(ftyp, meta(at), box('mdat', image, item));
}

// iPhone の写真に似せた撮影情報。場所と日時は実際の撮影とは関係のない、切りのよい値
const ACCEL_LEVEL_PORTRAIT = [0, -1, 0];
const photo = ({ accel = ACCEL_LEVEL_PORTRAIT, orientation = 6, gps = true, le = false, focusRange = null, subjectArea = null } = {}) => tiff({
  le,
  ifd0: [[0x010F, ASCII, 'Apple'], [0x0110, ASCII, 'iPhone 16 Plus'], [0x0112, SHORT, [orientation]]],
  exif: [
    [0x9003, ASCII, '2024:06:21 12:00:00'], [0x9011, ASCII, '+09:00'],
    [0x920A, RATIONAL, [[596, 100]]], [0x927C, UNDEFINED, appleMakerNote(accel, focusRange)], ...(subjectArea ? [[0x9214, SHORT, subjectArea]] : []),
    [0xA002, LONG, [4032]], [0xA003, LONG, [3024]], [0xA405, SHORT, [26]],
    [0xA434, ASCII, 'test lens'],
  ],
  gps: gps ? [
    [0x0001, ASCII, 'N'], [0x0002, RATIONAL, [[35, 1], [30, 1], [0, 1]]],
    [0x0003, ASCII, 'E'], [0x0004, RATIONAL, [[135, 1], [0, 1], [0, 1]]],
    [0x0010, ASCII, 'T'], [0x0011, RATIONAL, [[1234, 10]]],
  ] : null,
});

module.exports = { tiff, jpeg, png, heic, photo, ASCII, SHORT, LONG, RATIONAL };

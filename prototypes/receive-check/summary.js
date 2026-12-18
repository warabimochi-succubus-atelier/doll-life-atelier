// 受け取った写真の撮影情報を、アプリと同じ読み方（js/exif.js）でまとめる。
// 位置情報は「あり・なし」だけを出し、値は出さない
// 使い方: node summary.js 写真のファイル
const fs = require('node:fs');
const { load } = require('../../tests/load.js');
const { Exif } = load();

const u8 = new Uint8Array(fs.readFileSync(process.argv[2]));
const kind = u8[0] === 0xFF && u8[1] === 0xD8 ? 'JPEG'
  : u8[0] === 0x89 && u8[1] === 0x50 ? 'PNG'
  : String.fromCharCode(...u8.subarray(4, 8)) === 'ftyp' ? `HEIF（${String.fromCharCode(...u8.subarray(8, 12))}）` : '不明';
const out = { kind, bytes: u8.length };
try {
  const parsed = Exif.parse(u8.buffer);
  const s = JSON.parse(JSON.stringify(Exif.shooting(parsed.tags)));
  Object.assign(out, {
    exif: true,
    make: s.make, model: s.model, lens: s.lens, software: s.software,
    pixels: s.pixelWidth && `${s.pixelWidth}×${s.pixelHeight}`,
    orientation: s.orientation, dateTime: s.dateTime, offset: s.offset,
    focal35: s.focal35, accel: s.accel,
    location: s.lat != null && s.lon != null ? 'あり' : 'なし',
    altitude: s.altitude != null ? 'あり' : 'なし',
    heading: s.heading != null ? 'あり' : 'なし',
    exposure: s.exposure, iso: s.iso,
  });
} catch (e) {
  Object.assign(out, { exif: false, error: String(e && e.message || e) });
}
console.log(JSON.stringify(out));

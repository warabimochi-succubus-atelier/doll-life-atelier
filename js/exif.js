// 撮影情報（EXIF）の読み取り。JPEG / HEIC / PNG（eXIf）と、Apple 独自の情報（MakerNote）に対応する。
// 画面（DOM）に依存しない。写真はこの中で読むだけで、どこにも送らない
const Exif = (() => {
  const IFD0 = { 0x010F: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0131: 'Software', 0x0132: 'DateTime', 0x8769: 'ExifIFD', 0x8825: 'GPSIFD' };
  const EXIF = { 0x829A: 'ExposureTime', 0x829D: 'FNumber', 0x8827: 'ISO', 0x9003: 'DateTimeOriginal', 0x9010: 'OffsetTime', 0x9011: 'OffsetTimeOriginal', 0x920A: 'FocalLength', 0x9214: 'SubjectArea', 0x927C: 'MakerNote', 0xA002: 'PixelXDimension', 0xA003: 'PixelYDimension', 0xA405: 'FocalLengthIn35mmFilm', 0xA433: 'LensMake', 0xA434: 'LensModel' };
  const GPS = { 0x0001: 'GPSLatitudeRef', 0x0002: 'GPSLatitude', 0x0003: 'GPSLongitudeRef', 0x0004: 'GPSLongitude', 0x0005: 'GPSAltitudeRef', 0x0006: 'GPSAltitude', 0x0007: 'GPSTimeStamp', 0x000C: 'GPSSpeedRef', 0x000D: 'GPSSpeed', 0x0010: 'GPSImgDirectionRef', 0x0011: 'GPSImgDirection', 0x0017: 'GPSDestBearingRef', 0x0018: 'GPSDestBearing', 0x001D: 'GPSDateStamp', 0x001F: 'GPSHPositioningError' };
  const APPLE = { 0x0008: 'AccelerationVector', 0x000C: 'FocusDistanceRange' };
  // TIFF の型ごとのバイト数
  const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
  const MAX_VALUES = 256; // これより長い数値の並びは読まない（使う値はどれも短い）

  const ascii = (u8, at, len) => {
    let s = '';
    for (let i = at; i < Math.min(at + len, u8.length); i++) s += String.fromCharCode(u8[i]);
    return s;
  };
  const isTiff = (u8, t) => (u8[t] === 0x4D && u8[t + 1] === 0x4D && u8[t + 2] === 0 && u8[t + 3] === 0x2A)
    || (u8[t] === 0x49 && u8[t + 1] === 0x49 && u8[t + 2] === 0x2A && u8[t + 3] === 0);

  // ---- 写真の形式ごとに、TIFF 形式の撮影情報が始まる位置を探す（なければ -1） ----

  // JPEG：APP1 区画のうち "Exif\0\0" で始まるもの。画像データ（SOS）より後ろは見ない
  function findInJpeg(u8, dv) {
    let p = 2;
    while (p + 4 <= u8.length) {
      if (u8[p] !== 0xFF) return -1;
      const marker = u8[p + 1];
      if (marker === 0xFF) { p++; continue; } // 詰め物
      if (marker === 0xDA || marker === 0xD9) return -1;
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { p += 2; continue; } // 長さを持たない区画
      const len = dv.getUint16(p + 2);
      if (len < 2) return -1;
      if (marker === 0xE1 && ascii(u8, p + 4, 6) === 'Exif\0\0' && isTiff(u8, p + 10)) return p + 10;
      p += 2 + len;
    }
    return -1;
  }

  // PNG：eXIf 区画に TIFF がそのまま入る（"Exif\0\0" は付かない）
  function findInPng(u8, dv, chunks) {
    let p = 8;
    let found = -1;
    while (p + 8 <= u8.length) {
      const len = dv.getUint32(p);
      const type = ascii(u8, p + 4, 4);
      if (!chunks.includes(type)) chunks.push(type);
      if (type === 'eXIf' && found < 0 && isTiff(u8, p + 8)) found = p + 8;
      if (type === 'IEND') break;
      p += 12 + len;
    }
    return found;
  }

  // HEIC：meta の中の iinf で種類が Exif の項目を探し、iloc で置き場所を調べる
  function findInHeic(u8, dv) {
    const boxes = (start, end) => {
      const out = [];
      let p = start;
      while (p + 8 <= end) {
        let size = dv.getUint32(p);
        let head = 8;
        if (size === 1 && p + 16 <= end) { size = Number(dv.getBigUint64(p + 8)); head = 16; }
        if (size === 0) size = end - p;
        if (size < head || p + size > end) break;
        out.push({ type: ascii(u8, p + 4, 4), start: p + head, end: p + size });
        p += size;
      }
      return out;
    };
    const meta = boxes(0, u8.length).find((b) => b.type === 'meta');
    if (!meta) return -1;
    const inner = boxes(meta.start + 4, meta.end);
    const iinf = inner.find((b) => b.type === 'iinf');
    const iloc = inner.find((b) => b.type === 'iloc');
    if (!iinf || !iloc) return -1;

    let exifId = -1;
    for (const b of boxes(iinf.start + (u8[iinf.start] === 0 ? 6 : 8), iinf.end)) {
      const v = u8[b.start];
      if (b.type !== 'infe' || v < 2) continue;
      const idLen = v === 2 ? 2 : 4;
      if (ascii(u8, b.start + 4 + idLen + 2, 4) === 'Exif') {
        exifId = idLen === 2 ? dv.getUint16(b.start + 4) : dv.getUint32(b.start + 4);
        break;
      }
    }
    if (exifId < 0) return -1;

    let p = iloc.start;
    const version = u8[p];
    const sizes = dv.getUint16(p + 4);
    const offLen = sizes >> 12, lenLen = (sizes >> 8) & 15, baseLen = (sizes >> 4) & 15, idxLen = version ? sizes & 15 : 0;
    p += 6;
    const num = (n) => {
      let v = 0;
      for (let i = 0; i < n; i++) v = v * 256 + dv.getUint8(p++);
      return v;
    };
    const count = num(version < 2 ? 2 : 4);
    for (let i = 0; i < count && p < iloc.end; i++) {
      const id = num(version < 2 ? 2 : 4);
      const method = version ? num(2) & 15 : 0;
      p += 2; // data_reference_index
      const base = num(baseLen);
      const extents = num(2);
      let first = -1;
      for (let k = 0; k < extents; k++) {
        num(idxLen);
        const off = num(offLen);
        num(lenLen);
        if (k === 0) first = base + off;
      }
      if (id !== exifId) continue;
      if (method !== 0 || first < 0 || first + 4 > u8.length) return -1;
      const t = first + 4 + dv.getUint32(first); // 先頭の 4 バイトは TIFF までの距離
      return isTiff(u8, t) ? t : -1;
    }
    return -1;
  }

  // 形式が分からないときや、HEIC の構造をたどれなかったとき："Exif\0\0" と TIFF の並びを全体から探す
  function scan(u8) {
    for (let i = 0; i + 10 <= u8.length; i++) {
      if (u8[i] === 0x45 && u8[i + 1] === 0x78 && u8[i + 2] === 0x69 && u8[i + 3] === 0x66 && u8[i + 4] === 0 && u8[i + 5] === 0 && isTiff(u8, i + 6)) return i + 6;
    }
    return -1;
  }

  function detect(u8) {
    if (u8[0] === 0xFF && u8[1] === 0xD8) return 'jpeg';
    if (u8[0] === 0x89 && ascii(u8, 1, 3) === 'PNG') return 'png';
    if (ascii(u8, 4, 4) === 'ftyp') return 'heic';
    return 'unknown';
  }

  // ---- TIFF の中身 ----

  function readValue(u8, dv, at, type, count, le) {
    if (type === 2) return ascii(u8, at, count).replace(/\0[\s\S]*$/, '').trim();
    if ((type === 1 || type === 6 || type === 7) && count > 16) return `(${count} bytes)`;
    if (count > MAX_VALUES) return `(${count} values)`;
    const ratio = (n, d) => (d ? n / d : NaN); // 分母 0 は「値なし」
    const one = {
      1: (o) => dv.getUint8(o), 6: (o) => dv.getInt8(o), 7: (o) => dv.getUint8(o),
      3: (o) => dv.getUint16(o, le), 8: (o) => dv.getInt16(o, le),
      4: (o) => dv.getUint32(o, le), 13: (o) => dv.getUint32(o, le), 9: (o) => dv.getInt32(o, le),
      5: (o) => ratio(dv.getUint32(o, le), dv.getUint32(o + 4, le)),
      10: (o) => ratio(dv.getInt32(o, le), dv.getInt32(o + 4, le)),
      11: (o) => dv.getFloat32(o, le), 12: (o) => dv.getFloat64(o, le),
    }[type];
    const a = [];
    for (let i = 0; i < count; i++) a.push(one(at + i * SIZE[type]));
    return a.length === 1 ? a[0] : a;
  }

  function formatValue(v) {
    if (Array.isArray(v)) return `[${v.map((x) => +x.toFixed(6)).join(', ')}]`;
    if (v && typeof v === 'object') return `(MakerNote ${v.length} bytes)`;
    return typeof v === 'number' ? String(+v.toFixed(6)) : v;
  }

  // base：このディレクトリの中の位置の基準（TIFF の先頭、または MakerNote の先頭）
  function readDirectory(src, base, offset, le, names, prefix, out) {
    const { u8, dv } = src;
    const dir = base + offset;
    if (dir + 2 > u8.length) return;
    const n = dv.getUint16(dir, le);
    for (let k = 0; k < n; k++) {
      const e = dir + 2 + k * 12;
      if (e + 12 > u8.length) break;
      const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
      if (!SIZE[type] || !count) continue;
      const bytes = SIZE[type] * count;
      const at = bytes <= 4 ? e + 8 : base + dv.getUint32(e + 8, le);
      if (at + bytes > u8.length) continue; // 壊れた値は飛ばす
      const value = tag === 0x927C && names === EXIF ? { offset: at, length: count } : readValue(u8, dv, at, type, count, le);
      const name = names[tag] || `0x${tag.toString(16).padStart(4, '0')}`;
      out.tags[names[tag] ? name : prefix + name] = value;
      out.raw.push(`${prefix}${name} = ${formatValue(value)}`);
    }
  }

  // 写真のデータ（ArrayBuffer）から撮影情報を読む。
  // 戻り値：{ format, found, tags（名前 → 値）, raw（一覧表示用の文字列）, pngChunks（PNG のときの区画の一覧） }
  function parse(buffer) {
    const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
    const format = detect(u8);
    const out = { format, found: false, tags: {}, raw: [], pngChunks: format === 'png' ? [] : null };
    let t = -1;
    try {
      if (format === 'jpeg') t = findInJpeg(u8, dv);
      else if (format === 'png') t = findInPng(u8, dv, out.pngChunks);
      else if (format === 'heic') t = findInHeic(u8, dv);
    } catch (e) { if (!(e instanceof RangeError)) throw e; } // 途中で切れたファイル
    if (t < 0 && (format === 'heic' || format === 'unknown')) t = scan(u8);
    if (t < 0 || t + 8 > u8.length) return out;

    out.found = true;
    const src = { u8, dv }, le = u8[t] === 0x49;
    readDirectory(src, t, dv.getUint32(t + 4, le), le, IFD0, '', out);
    if (typeof out.tags.ExifIFD === 'number') readDirectory(src, t, out.tags.ExifIFD, le, EXIF, 'Exif.', out);
    if (typeof out.tags.GPSIFD === 'number') readDirectory(src, t, out.tags.GPSIFD, le, GPS, 'GPS.', out);
    // Apple の MakerNote："Apple iOS\0" + 版(2) + バイト順(2) の後（14 バイト目）から。位置の基準は MakerNote の先頭
    const mn = out.tags.MakerNote;
    if (mn && ascii(u8, mn.offset, 9) === 'Apple iOS') readDirectory(src, mn.offset, 14, u8[mn.offset + 12] === 0x49, APPLE, 'Apple.', out);
    return out;
  }

  // ---- アプリで使う形にそろえる ----

  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const positive = (v) => (finite(v) > 0 ? v : null);
  const text = (v) => (typeof v === 'string' && v ? v : null);

  function degrees(v, ref, limit) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) return null;
    const d = v[0] + v[1] / 60 + v[2] / 3600;
    if (d > limit) return null;
    return ref === 'S' || ref === 'W' ? -d : d;
  }

  // 撮影時刻を UTC のミリ秒で返す。source：offset（日時＋時差）/ gps（GPS の時刻）/ device（この端末の時差を仮定）
  function captureTime(tags) {
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(tags.DateTimeOriginal || '');
    const valid = m && +m[1] > 0 && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31;
    const offset = tags.OffsetTimeOriginal || tags.OffsetTime;
    if (valid && /^[+-]\d\d:\d\d$/.test(offset || '')) {
      const time = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${offset}`);
      if (Number.isFinite(time)) return { time, source: 'offset' };
    }
    const g = /^(\d{4}):(\d\d):(\d\d)$/.exec(tags.GPSDateStamp || '');
    const h = tags.GPSTimeStamp;
    if (g && Array.isArray(h) && h.length === 3 && h.every(Number.isFinite)) {
      return { time: Date.UTC(+g[1], g[2] - 1, +g[3], h[0], h[1], Math.floor(h[2])), source: 'gps' };
    }
    if (valid) return { time: new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(), source: 'device' };
    return null;
  }

  // ピントの合う距離の範囲 [近い側, 遠い側]（m）。記録の順番は決まっていないので、小さい順にする
  function focusRange(v) {
    return Array.isArray(v) && v.length === 2 && v.every((x) => Number.isFinite(x) && x > 0) ? [Math.min(...v), Math.max(...v)] : null;
  }

  // ピントを合わせた位置。正しい向きで表示した写真の、幅・高さに対する割合 { x, y }。
  // SubjectArea は [中心 x, 中心 y, …（大きさ）] で、回転する前の画像の画素で書かれている
  function focusPoint({ SubjectArea: a, PixelXDimension: w, PixelYDimension: h, Orientation: o }) {
    if (!Array.isArray(a) || a.length < 2 || !(w > 0 && h > 0)) return null;
    const u = a[0] / w, v = a[1] / h;
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null;
    return { 1: { x: u, y: v }, 3: { x: 1 - u, y: 1 - v }, 6: { x: 1 - v, y: u }, 8: { x: v, y: 1 - u } }[o ?? 1] ?? null;
  }

  // タグから、計算に使う値だけを取り出す。ない値・読めない値は null
  function shooting(tags) {
    const av = tags.AccelerationVector;
    const lat = degrees(tags.GPSLatitude, tags.GPSLatitudeRef, 90);
    const lon = degrees(tags.GPSLongitude, tags.GPSLongitudeRef, 180);
    const heading = finite(tags.GPSImgDirection);
    const altitude = finite(tags.GPSAltitude);
    const when = captureTime(tags);
    return {
      make: text(tags.Make), model: text(tags.Model), lens: text(tags.LensModel), software: text(tags.Software),
      orientation: finite(tags.Orientation),
      focal: positive(tags.FocalLength), focal35: positive(tags.FocalLengthIn35mmFilm),
      pixelWidth: positive(tags.PixelXDimension), pixelHeight: positive(tags.PixelYDimension),
      dateTime: text(tags.DateTimeOriginal), offset: text(tags.OffsetTimeOriginal) || text(tags.OffsetTime),
      time: when && when.time, timeSource: when && when.source,
      // 緯度と経度は、そろっているときだけ使う
      lat: lon === null ? null : lat, lon: lat === null ? null : lon,
      altitude: altitude !== null && tags.GPSAltitudeRef === 1 ? -altitude : altitude,
      heading: heading === null || heading < 0 ? null : heading % 360,
      headingMagnetic: heading !== null && tags.GPSImgDirectionRef === 'M',
      accel: Array.isArray(av) && av.length === 3 && av.every(Number.isFinite) ? av : null,
      focusRange: focusRange(tags.FocusDistanceRange), focusPoint: focusPoint(tags),
    };
  }

  return { parse, shooting, captureTime };
})();

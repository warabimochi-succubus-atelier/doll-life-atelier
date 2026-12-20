// データの控え（PC のアプリ）：保存したデータを1つの zip にまとめる・zip から戻すための計算。画面（DOM）にも IndexedDB にも依存しない。
// 画面と保存は pc/backup-view.js と js/store.js（dump・replaceAll）。決まりは SPECIFICATION.md の「データの控え」
//
// zip の中身（圧縮しない。写真はもともと圧縮されているため）
//   doa-backup.json … 目録：{ format, version, app（アプリの版）, createdAt, dbVersion, counts, files（下の一覧）, data }
//     data は { stores: { dolls, sets, takes, refs, photos }, local: { localStorage のキー: 値 } }。
//     Blob と型付き配列（奥行きの Uint16Array など）は、{ $file: 番号 } に置き換えて files/<番号> に入れる。
//     files[番号] = { name, size, crc, type（Blob の種類）, typed（型付き配列の型） }
//   files/0, files/1, … … 写真・切り抜き・奥行きなどの中身
// zip64 は使わない（1つの控えは 4GB まで、ファイルは 65535 個まで）
const Backup = (() => {
  const FORMAT = 'doa.atelier.backup', VERSION = 1, MANIFEST = 'doa-backup.json';
  const STORES = ['dolls', 'sets', 'takes', 'refs', 'photos'];
  const TYPED = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array'];
  const LIMIT = 0xffffffff;

  // ---- CRC-32（zip と同じ） ----
  const TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    TABLE[n] = c >>> 0;
  }
  // 続けて計算するときは、前の戻り値を crc に渡す
  function crc32(bytes, crc = 0) {
    let c = ~crc >>> 0;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return ~c >>> 0;
  }

  // ---- 値を目録に入れられる形にする ----
  const isBlob = (v) => v !== null && typeof v === 'object' && typeof v.arrayBuffer === 'function' && typeof v.size === 'number' && typeof v.type === 'string' && typeof v.slice === 'function';
  const typedName = (v) => (ArrayBuffer.isView(v) && TYPED.includes(v.constructor?.name) ? v.constructor.name : null);

  // value の中の Blob と型付き配列を files に出し、{ $file: 番号 } に置き換える。数でない数（NaN など）も残す
  function pack(value, files) {
    if (isBlob(value)) return { $file: files.push({ blob: value, type: value.type }) - 1 };
    const typed = typedName(value);
    if (typed) return { $file: files.push({ bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength), typed }) - 1 };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $num: String(value) };
    if (Array.isArray(value)) return value.map((v) => pack(v, files));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = pack(v, files);
      return out;
    }
    return value;
  }
  // pack の逆。files[番号] は、Blob か型付き配列を返す（restore で作る）
  function unpack(value, files) {
    if (Array.isArray(value)) return value.map((v) => unpack(v, files));
    if (value && typeof value === 'object') {
      const keys = Object.keys(value);
      if (keys.length === 1 && keys[0] === '$file') {
        if (!Number.isInteger(value.$file) || !(value.$file in files)) throw new Error('backup-broken');
        return files[value.$file];
      }
      if (keys.length === 1 && keys[0] === '$num') return Number(value.$num);
      const out = {};
      for (const k of keys) out[k] = unpack(value[k], files);
      return out;
    }
    return value;
  }
  // 型付き配列を、files の中身（バイト）から作り直す
  function typedFrom(name, bytes) {
    if (!TYPED.includes(name)) throw new Error('backup-broken');
    const Ctor = globalThis[name], copy = new Uint8Array(bytes); // 揃った位置から始まるよう写す
    if (copy.byteLength % Ctor.BYTES_PER_ELEMENT) throw new Error('backup-broken');
    return new Ctor(copy.buffer);
  }

  // ---- 目録 ----
  // data：{ stores, local }。files：pack で出した一覧に size と crc を足したもの
  function manifest(data, files, { app, createdAt, dbVersion }) {
    const counts = Object.fromEntries(STORES.map((s) => [s, data.stores[s]?.length ?? 0]));
    return {
      format: FORMAT, version: VERSION, app, createdAt, dbVersion, counts,
      files: files.map((f, i) => ({ name: `files/${i}`, size: f.size, crc: f.crc, ...(f.type !== undefined ? { type: f.type } : {}), ...(f.typed ? { typed: f.typed } : {}) })),
      data,
    };
  }
  // 読んだ目録を確かめる。だめなら Error（'backup-format'：控えのファイルでない、'backup-newer'：新しい版の控え、'backup-broken'：中身がおかしい）
  function check(m, dbVersion) {
    if (!m || m.format !== FORMAT) throw new Error('backup-format');
    if (!(m.version <= VERSION) || !(m.dbVersion <= dbVersion)) throw new Error('backup-newer');
    if (!Array.isArray(m.files) || !m.data || typeof m.data.stores !== 'object' || m.data.stores === null) throw new Error('backup-broken');
    for (const s of Object.keys(m.data.stores)) {
      if (!STORES.includes(s) || !Array.isArray(m.data.stores[s])) throw new Error('backup-broken');
      for (const r of m.data.stores[s]) if (!r || typeof r.id !== 'string' || !r.id) throw new Error('backup-broken');
    }
    m.files.forEach((f, i) => { if (f?.name !== `files/${i}` || !Number.isSafeInteger(f.size) || f.size < 0 || !Number.isInteger(f.crc)) throw new Error('backup-broken'); });
    return m;
  }

  // ---- zip を作る ----
  const u16 = (v, n) => { v.push(n & 0xff, (n >>> 8) & 0xff); };
  const u32 = (v, n) => { v.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff); };
  function dosTime(date) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const day = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
  }
  // 名前は英数字だけ（doa-backup.json・files/<番号>）なので、1文字1バイトにする
  const ascii = (text) => Uint8Array.from(text, (ch) => { const c = ch.charCodeAt(0); if (c > 0x7e || c < 0x20) throw new Error('backup-name'); return c; });
  // entries：[{ name, data（Uint8Array か Blob）, size, crc }]。戻り値：Blob に渡す部品の配列（中身はそのまま並べる）
  function zipParts(entries, date = new Date()) {
    if (entries.length > 0xffff) throw new Error('backup-too-large');
    const { time, day } = dosTime(date), parts = [], central = [];
    let offset = 0;
    for (const e of entries) {
      const name = ascii(e.name), head = [];
      u32(head, 0x04034b50); u16(head, 20); u16(head, 0); u16(head, 0); u16(head, time); u16(head, day);
      u32(head, e.crc); u32(head, e.size); u32(head, e.size); u16(head, name.length); u16(head, 0);
      const c = [];
      u32(c, 0x02014b50); u16(c, 20); u16(c, 20); u16(c, 0); u16(c, 0); u16(c, time); u16(c, day);
      u32(c, e.crc); u32(c, e.size); u32(c, e.size); u16(c, name.length); u16(c, 0); u16(c, 0); u16(c, 0); u16(c, 0); u32(c, 0); u32(c, offset);
      central.push(new Uint8Array(c), name);
      parts.push(new Uint8Array(head), name, e.data);
      offset += head.length + name.length + e.size;
      if (offset > LIMIT) throw new Error('backup-too-large');
    }
    const size = central.reduce((a, b) => a + b.length, 0), end = [];
    u32(end, 0x06054b50); u16(end, 0); u16(end, 0); u16(end, entries.length); u16(end, entries.length); u32(end, size); u32(end, offset); u16(end, 0);
    if (offset + size > LIMIT) throw new Error('backup-too-large');
    return [...parts, ...central, new Uint8Array(end)];
  }

  // ---- zip を読む ----
  // size：zip の大きさ。readAt(位置, 長さ) → Promise<Uint8Array>。戻り値：[{ name, offset（中身の位置）, size, crc }]
  async function entries(size, readAt) {
    const tail = Math.min(size, 22 + 0xffff), buf = await readAt(size - tail, tail);
    let at = -1;
    for (let i = buf.length - 22; i >= 0; i--) if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 5 && buf[i + 3] === 6) { at = i; break; }
    if (at < 0) throw new Error('backup-format');
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const count = dv.getUint16(at + 10, true), cdSize = dv.getUint32(at + 12, true), cdOffset = dv.getUint32(at + 16, true);
    if (cdOffset + cdSize > size) throw new Error('backup-broken');
    const cd = await readAt(cdOffset, cdSize), cv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    const list = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cv.getUint32(p, true) !== 0x02014b50) throw new Error('backup-broken');
      const method = cv.getUint16(p + 10, true), crc = cv.getUint32(p + 16, true), csize = cv.getUint32(p + 20, true);
      const nameLen = cv.getUint16(p + 28, true), extraLen = cv.getUint16(p + 30, true), commentLen = cv.getUint16(p + 32, true), local = cv.getUint32(p + 42, true);
      const name = String.fromCharCode(...cd.subarray(p + 46, p + 46 + nameLen));
      if (method !== 0) throw new Error('backup-format'); // 圧縮した zip（この控えではないもの）は読まない
      list.push({ name, local, size: csize, crc });
      p += 46 + nameLen + extraLen + commentLen;
    }
    // 中身の位置は、それぞれの見出し（名前と追加の欄の長さ）の後ろ
    for (const e of list) {
      const h = await readAt(e.local, 30), hv = new DataView(h.buffer, h.byteOffset, h.byteLength);
      if (h.length < 30 || hv.getUint32(0, true) !== 0x04034b50) throw new Error('backup-broken');
      e.offset = e.local + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
      if (e.offset + e.size > size) throw new Error('backup-broken');
      delete e.local;
    }
    return list;
  }

  // ---- ファイルの名前と、localStorage のうち控えに入れるもの ----
  const fileName = (appName, date = new Date()) => {
    const pad = (n) => String(n).padStart(2, '0');
    return `${appName.replace(/\s+/g, '')}-backup-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.zip`;
  };
  // アプリの設定（doa.atelier. で始まるもの）。この PC だけの記録（GPU が止まった回数）と、iPhone のアプリの記録は入れない
  const SKIP = ['doa.atelier.gpuHung', 'doa.atelier.guideOnly'];
  const localKey = (k) => k.startsWith('doa.atelier.') && !SKIP.includes(k);

  return { FORMAT, VERSION, MANIFEST, STORES, crc32, pack, unpack, typedFrom, manifest, check, zipParts, entries, fileName, localKey };
})();

// HEIC の中の補助画像（奥行き・空のマスクなど）を切り出す。画面（DOM）に依存しない。
// 検証用（prototypes/heic-depth/）。本体のアプリからは使わない
const Heic = (() => {
  const ascii = (u8, at, n) => String.fromCharCode(...u8.subarray(at, at + n));
  const u16 = (u8, at) => (u8[at] << 8) | u8[at + 1];
  const u32 = (u8, at) => ((u8[at] << 24) >>> 0) + (u8[at + 1] << 16) + (u8[at + 2] << 8) + u8[at + 3];
  const uint = (u8, at, size) => (size === 0 ? 0 : size === 2 ? u16(u8, at) : size === 4 ? u32(u8, at) : size === 8 ? u32(u8, at) * 2 ** 32 + u32(u8, at + 4) : NaN);

  // start〜end の中の箱。{ type, at（箱の始まり）, start（中身の始まり）, end }
  function boxes(u8, start, end) {
    const out = [];
    for (let p = start; p + 8 <= end;) {
      let size = u32(u8, p), head = 8;
      const type = ascii(u8, p + 4, 4);
      if (size === 1) { size = uint(u8, p + 8, 8); head = 16; }
      if (size === 0) size = end - p;
      if (size < head || p + size > end) break;
      out.push({ type, at: p, start: p + head, end: p + size });
      p += size;
    }
    return out;
  }
  const child = (list, type) => list.find((b) => b.type === type);

  // HEIC を読む。戻り値：{ brand, primary, items: Map(id → 項目), refs: [{ type, from, to: [...] }] }
  // 項目：{ id, type, name, props: { hvcC（箱そのもの）, ispe, irot, imir, pixi, auxC }, extents, method }
  function parse(buffer) {
    const u8 = new Uint8Array(buffer), top = boxes(u8, 0, u8.length), ftyp = child(top, 'ftyp'), meta = child(top, 'meta');
    if (!ftyp || !meta) throw new Error('HEIC（HEIF）ではありません');
    const brand = ascii(u8, ftyp.start, 4), inner = boxes(u8, meta.start + 4, meta.end), items = new Map();
    const pitm = child(inner, 'pitm'), primary = pitm ? (u8[pitm.start] === 0 ? u16(u8, pitm.start + 4) : u32(u8, pitm.start + 4)) : null;

    // 項目の種類
    const iinf = child(inner, 'iinf');
    if (iinf) {
      const v = u8[iinf.start], first = iinf.start + 4 + (v === 0 ? 2 : 4);
      for (const e of boxes(u8, first, iinf.end)) {
        if (e.type !== 'infe') continue;
        const ev = u8[e.start];
        if (ev < 2) continue;
        let p = e.start + 4;
        const id = ev === 2 ? u16(u8, p) : u32(u8, p);
        p += (ev === 2 ? 2 : 4) + 2;
        const type = ascii(u8, p, 4);
        p += 4;
        let q = p;
        while (q < e.end && u8[q]) q++;
        items.set(id, { id, type, name: ascii(u8, p, q - p), props: {}, extents: [], method: 0 });
      }
    }

    // 置き場所
    const iloc = child(inner, 'iloc');
    if (iloc) {
      const v = u8[iloc.start];
      let p = iloc.start + 4;
      const offsetSize = u8[p] >> 4, lengthSize = u8[p] & 15, baseSize = u8[p + 1] >> 4, indexSize = v >= 1 ? u8[p + 1] & 15 : 0;
      p += 2;
      const count = v < 2 ? u16(u8, p) : u32(u8, p);
      p += v < 2 ? 2 : 4;
      for (let i = 0; i < count; i++) {
        const id = v < 2 ? u16(u8, p) : u32(u8, p);
        p += v < 2 ? 2 : 4;
        const method = v >= 1 ? u16(u8, p) & 15 : 0;
        if (v >= 1) p += 2;
        p += 2; // data_reference_index
        const base = uint(u8, p, baseSize);
        p += baseSize;
        const n = u16(u8, p);
        p += 2;
        const extents = [];
        for (let k = 0; k < n; k++) {
          p += indexSize;
          const offset = uint(u8, p, offsetSize);
          p += offsetSize;
          const length = uint(u8, p, lengthSize);
          p += lengthSize;
          extents.push({ offset: base + offset, length });
        }
        const it = items.get(id);
        if (it) Object.assign(it, { extents, method });
      }
    }
    const idat = child(inner, 'idat');

    // 性質（hvcC・大きさ・回転・補助画像の種類）
    const iprp = child(inner, 'iprp');
    if (iprp) {
      const parts = boxes(u8, iprp.start, iprp.end), ipco = child(parts, 'ipco'), props = ipco ? boxes(u8, ipco.start, ipco.end) : [];
      for (const ipma of parts.filter((b) => b.type === 'ipma')) {
        const v = u8[ipma.start], flags = u8[ipma.start + 3];
        let p = ipma.start + 4;
        const count = u32(u8, p);
        p += 4;
        for (let i = 0; i < count; i++) {
          const id = v < 1 ? u16(u8, p) : u32(u8, p);
          p += v < 1 ? 2 : 4;
          const n = u8[p++], it = items.get(id);
          for (let k = 0; k < n; k++) {
            let index;
            if (flags & 1) { index = u16(u8, p) & 0x7fff; p += 2; } else { index = u8[p] & 0x7f; p += 1; }
            const b = props[index - 1];
            if (!it || !b) continue;
            if (b.type === 'hvcC') it.props.hvcC = u8.subarray(b.at, b.end);
            else if (b.type === 'ispe') it.props.ispe = { width: u32(u8, b.start + 4), height: u32(u8, b.start + 8) };
            else if (b.type === 'irot') it.props.irot = u8[b.start] & 3; // 反時計回りに 90° × この数
            else if (b.type === 'imir') it.props.imir = u8[b.start] & 1;
            else if (b.type === 'pixi') it.props.pixi = Array.from(u8.subarray(b.start + 5, b.start + 5 + u8[b.start + 4]));
            else if (b.type === 'auxC') { let q = b.start + 4; while (q < b.end && u8[q]) q++; it.props.auxC = ascii(u8, b.start + 4, q - b.start - 4); }
          }
        }
      }
    }

    // 項目どうしのつながり（auxl：補助画像 → 本体、cdsc：説明 → 項目、dimg：タイル）
    const refs = [], iref = child(inner, 'iref');
    if (iref) {
      const v = u8[iref.start], idSize = v === 0 ? 2 : 4;
      for (const r of boxes(u8, iref.start + 4, iref.end)) {
        let p = r.start;
        const from = uint(u8, p, idSize);
        p += idSize;
        const n = u16(u8, p);
        p += 2;
        const to = [];
        for (let i = 0; i < n; i++, p += idSize) to.push(uint(u8, p, idSize));
        refs.push({ type: r.type, from, to });
      }
    }
    return { u8, brand, primary, items, refs, idat };
  }

  // 項目の中身（複数の区切りをつなげる）
  function data(file, item) {
    const parts = item.extents.map((e) => (item.method === 1 && file.idat ? file.u8.subarray(file.idat.start + e.offset, file.idat.start + e.offset + e.length) : file.u8.subarray(e.offset, e.offset + e.length)));
    const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
    let p = 0;
    for (const x of parts) { out.set(x, p); p += x.length; }
    return out;
  }

  // 補助画像の一覧（タイルでない hvc1 のもの）。説明（XMP）があれば text に入れる
  function auxImages(file) {
    const out = [];
    for (const it of file.items.values()) {
      if (!it.props.auxC) continue;
      const xmp = file.refs.filter((r) => r.type === 'cdsc' && r.to.includes(it.id)).map((r) => file.items.get(r.from)).find((x) => x?.type === 'mime');
      out.push({ ...it, xmp: xmp ? new TextDecoder().decode(data(file, xmp)) : '' });
    }
    return out;
  }

  // 奥行きの説明（Apple の XMP）から、値の範囲と種類を読む
  function depthInfo(xmp) {
    const get = (name) => { const m = xmp.match(new RegExp(`${name}>([^<]*)<`)) || xmp.match(new RegExp(`${name}="([^"]*)"`)); return m ? m[1] : null; };
    const min = Number(get('apdi:FloatMinValue')), max = Number(get('apdi:FloatMaxValue'));
    return { kind: get('apdi:AuxiliaryImageType'), min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null };
  }

  // WebCodecs に渡す codec の文字列（hvcC の中身から）
  function codecString(hvcC) {
    const r = hvcC.subarray(8); // 箱の見出しを除いた HEVCDecoderConfigurationRecord
    const space = r[1] >> 6, tier = (r[1] >> 5) & 1, profile = r[1] & 31;
    let compat = u32(r, 2), reversed = 0;
    for (let i = 0; i < 32; i++) { reversed = (reversed << 1) | (compat & 1); compat >>>= 1; }
    const constraints = Array.from(r.subarray(6, 12));
    while (constraints.length && !constraints[constraints.length - 1]) constraints.pop();
    return `hvc1.${['', 'A', 'B', 'C'][space]}${profile}.${(reversed >>> 0).toString(16).toUpperCase()}.${tier ? 'H' : 'L'}${r[12]}${constraints.map((c) => `.${c.toString(16).toUpperCase()}`).join('')}`;
  }

  // この項目だけを本体の画像にした、小さな HEIC を作る（Safari の画像の表示で読めるか試すため）。回転は入れない
  function rebuild(file, item) {
    const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    const be = (n, size) => { const a = new Uint8Array(size); for (let i = size - 1; i >= 0; i--) { a[i] = n & 255; n = Math.floor(n / 256); } return a; };
    const cat = (...xs) => { const out = new Uint8Array(xs.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of xs) { out.set(x, p); p += x.length; } return out; };
    const box = (type, ...body) => { const b = cat(...body); return cat(be(b.length + 8, 4), enc(type), b); };
    const full = (type, version, ...body) => box(type, new Uint8Array([version, 0, 0, 0]), ...body);
    const payload = data(file, item), { width, height } = item.props.ispe;
    const props = [item.props.hvcC, full('ispe', 0, be(width, 4), be(height, 4))];
    if (item.props.pixi) props.push(full('pixi', 0, new Uint8Array([item.props.pixi.length, ...item.props.pixi])));
    const meta = (offset) => full('meta', 0,
      full('hdlr', 0, be(0, 4), enc('pict'), be(0, 12), new Uint8Array([0])),
      full('pitm', 0, be(1, 2)),
      full('iinf', 0, be(1, 2), full('infe', 2, be(1, 2), be(0, 2), enc('hvc1'), new Uint8Array([0]))),
      full('iloc', 0, new Uint8Array([0x44, 0x00]), be(1, 2), be(1, 2), be(0, 2), be(1, 2), be(offset, 4), be(payload.length, 4)),
      box('iprp', box('ipco', ...props), full('ipma', 0, be(1, 4), be(1, 2), new Uint8Array([props.length, ...props.map((_, i) => (i === 0 ? 0x80 : 0) | (i + 1))]))));
    const ftyp = box('ftyp', enc('heic'), be(0, 4), enc('mif1'), enc('heic'));
    const size = ftyp.length + meta(0).length + 8; // mdat の中身が始まる位置
    return cat(ftyp, meta(size), box('mdat', payload));
  }

  return { parse, data, auxImages, depthInfo, codecString, rebuild };
})();
if (typeof module !== 'undefined') module.exports = Heic;

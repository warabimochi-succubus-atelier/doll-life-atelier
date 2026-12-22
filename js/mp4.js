// H.264 の映像だけの MP4 を作る（音・日時・位置情報は入れない）。画面（DOM）に依存しない。
// samples：[{ data: Uint8Array, key }]（表示する順。順番の入れ替えがないもの）、avcC：WebCodecs の decoderConfig.description
const Mp4 = (() => {
  const u8 = (...v) => Uint8Array.from(v), u16 = (v) => u8(v >>> 8, v & 255), u32 = (v) => u8(v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const zero = (n) => new Uint8Array(n);
  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  const box = (type, ...parts) => { const body = join(parts); return join([u32(body.length + 8), text(type), body]); };
  const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);
  const MATRIX = join([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));
  const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6 }, TRANSFER = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, SPACE = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 };

  function mux({ samples, avcC, width, height, fps, color = null }) {
    const scale = fps * 512, length = samples.length * 512;
    const colr = color ? [box('colr', text('nclx'), u16(PRIMARIES[color.primaries] ?? 2), u16(TRANSFER[color.transfer] ?? 2), u16(SPACE[color.matrix] ?? 2), u8(color.fullRange ? 128 : 0))] : [];
    const avc1 = box('avc1', zero(6), u16(1), zero(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1), zero(32), u16(24), u16(0xffff), box('avcC', avcC), ...colr);
    const keys = samples.flatMap((s, i) => (s.key ? [u32(i + 1)] : []));
    const ftyp = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'));
    // moov を先に置く。大きさは mdat の位置によらないので、一度作って大きさを測ってから作り直す
    const moov = (offset) => box('moov',
      full('mvhd', 0, u32(0), u32(0), u32(scale), u32(length), u32(0x10000), u16(0x100), zero(10), MATRIX, zero(24), u32(2)),
      box('trak',
        full('tkhd', 3, u32(0), u32(0), u32(1), u32(0), u32(length), zero(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width * 65536), u32(height * 65536)),
        box('mdia',
          full('mdhd', 0, u32(0), u32(0), u32(scale), u32(length), u16(0x55c4), u16(0)),
          full('hdlr', 0, u32(0), text('vide'), zero(12), text('VideoHandler\0')),
          box('minf', full('vmhd', 1, zero(8)), box('dinf', full('dref', 0, u32(1), full('url ', 1))),
            box('stbl',
              full('stsd', 0, u32(1), avc1),
              full('stts', 0, u32(1), u32(samples.length), u32(512)),
              full('stss', 0, u32(keys.length), ...keys),
              full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),
              full('stsz', 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.length))),
              full('stco', 0, u32(1), u32(offset)))))));
    const head = ftyp.length + moov(0).length + 8, body = samples.reduce((n, s) => n + s.data.length, 0);
    return join([ftyp, moov(head), u32(body + 8), text('mdat'), ...samples.map((s) => s.data)]);
  }
  return { mux };
})();

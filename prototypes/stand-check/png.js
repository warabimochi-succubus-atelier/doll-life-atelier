// 試作の確認用：8ビットの RGB・RGBA の PNG を読み書きする（追加のパッケージなし）
const fs = require('fs'), zlib = require('zlib');
function read(file, step = 1) { // step：縦横をこの数で割って平均する
  const b = fs.readFileSync(file), parts = []; let p = 8, w, h, type;
  while (p < b.length) { const n = b.readUInt32BE(p), t = b.toString('latin1', p + 4, p + 8), c = b.subarray(p + 8, p + 8 + n); if (t === 'IHDR') { w = c.readUInt32BE(0); h = c.readUInt32BE(4); type = c[9]; } if (t === 'IDAT') parts.push(c); p += 12 + n; }
  const r = zlib.inflateSync(Buffer.concat(parts)), B = type === 6 ? 4 : 3, s = w * B, o = Buffer.alloc(s * h);
  for (let y = 0; y < h; y++) { const f = r[y * (s + 1)]; for (let i = 0; i < s; i++) { const x = r[y * (s + 1) + 1 + i], a = i >= B ? o[y * s + i - B] : 0, u = y ? o[(y - 1) * s + i] : 0, q = i >= B && y ? o[(y - 1) * s + i - B] : 0; let v = 0; if (f === 1) v = a; else if (f === 2) v = u; else if (f === 3) v = (a + u) >> 1; else if (f === 4) { const e = a + u - q, A = Math.abs(e - a), U = Math.abs(e - u), Q = Math.abs(e - q); v = A <= U && A <= Q ? a : U <= Q ? u : q; } o[y * s + i] = x + v; } }
  const W = Math.floor(w / step), H = Math.floor(h / step), data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let R = 0, G = 0, L = 0, A = 0; for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) { const k = ((y * step + j) * w + x * step + i) * B, a = B === 4 ? o[k + 3] : 255; R += o[k] * a; G += o[k + 1] * a; L += o[k + 2] * a; A += a; } const k = (y * W + x) * 4; if (A) { data[k] = R / A; data[k + 1] = G / A; data[k + 2] = L / A; } data[k + 3] = A / step / step; }
  return { width: W, height: H, data };
}
function write(file, { width, height, data }) {
  const crc = (b) => { let c = -1; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const n = Buffer.alloc(4), c = Buffer.alloc(4), body = Buffer.concat([Buffer.from(t, 'latin1'), d]); n.writeUInt32BE(d.length); c.writeUInt32BE(crc(body)); return Buffer.concat([n, body, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height); for (let y = 0; y < height; y++) Buffer.from(data.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
module.exports = { read, write };

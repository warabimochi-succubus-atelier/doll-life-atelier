// QR コードを作る（PC のアプリに、iPhone の撮影ガイドを開くアドレスを出すため）。外部のライブラリを使わずに書いたもの。
// Electron の外側の electron/qr.js と同じ作り（外側はページの js/ を読めないので、2か所に置く。同じ模様になることをテストで確かめる）。
// 8 ビットのバイト（UTF-8）で入れ、誤り訂正は M、型番は 1〜10（バイトで 213 文字まで）。作り方は JIS X 0510（ISO/IEC 18004）のとおり
const Qr = (() => {
  // 型番ごとの、誤り訂正の数（1ブロックあたり）と、ブロックの分け方 [[ブロック数, データの数], ...]（誤り訂正 M）
  const BLOCKS = [
    null,
    [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]], [24, [[2, 43]]],
    [16, [[4, 27]]], [18, [[4, 31]]], [22, [[2, 38], [2, 39]]], [22, [[3, 36], [2, 37]]], [26, [[4, 43], [1, 44]]],
  ];
  // 位置合わせの模様の中心
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  // ---- Reed-Solomon（GF(256)、x^8 + x^4 + x^3 + x^2 + 1） ----

  function mul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function divisor(n) {
    const result = new Array(n).fill(0);
    result[n - 1] = 1;
    let root = 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        result[j] = mul(result[j], root);
        if (j + 1 < n) result[j] ^= result[j + 1];
      }
      root = mul(root, 0x02);
    }
    return result;
  }

  // データの符号語から、誤り訂正の符号語を作る
  function ecc(data, n) {
    const div = divisor(n);
    const result = new Array(n).fill(0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      for (let i = 0; i < n; i++) result[i] ^= mul(div[i], factor);
    }
    return result;
  }

  // ---- 符号語 ----

  const dataCount = (v) => BLOCKS[v][1].reduce((s, [n, k]) => s + n * k, 0);

  // 文字を符号語にする（バイトモード）。入らないときは null
  function codewords(bytes, v) {
    const capacity = dataCount(v) * 8;
    const countBits = v <= 9 ? 8 : 16;
    const bits = [];
    const put = (value, len) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
    put(0b0100, 4);
    put(bytes.length, countBits);
    for (const b of bytes) put(b, 8);
    if (bits.length > capacity) return null;
    put(0, Math.min(4, capacity - bits.length)); // 終わりの印
    while (bits.length % 8) bits.push(0);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    for (let pad = 0xec; out.length < capacity / 8; pad ^= 0xec ^ 0x11) out.push(pad);
    return out;
  }

  // ブロックに分けて誤り訂正を付け、交互に並べる
  function interleave(data, v) {
    const [n, groups] = BLOCKS[v];
    const blocks = [];
    let at = 0;
    for (const [count, k] of groups) {
      for (let i = 0; i < count; i++) { blocks.push(data.slice(at, at + k)); at += k; }
    }
    const eccs = blocks.map((b) => ecc(b, n));
    const out = [];
    const longest = Math.max(...blocks.map((b) => b.length));
    for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
    for (let i = 0; i < n; i++) for (const e of eccs) out.push(e[i]);
    return out;
  }

  // ---- 模様 ----

  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  // 形式の情報（誤り訂正 M = 00 と、模様の番号）の 15 ビット
  function formatBits(mask) {
    const data = (0b00 << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  // 型番の情報（7 以上）の 18 ビット
  function versionBits(v) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (v << 12) | rem;
  }

  function build(v, words, mask) {
    const size = v * 4 + 17;
    const m = Array.from({ length: size }, () => new Array(size).fill(false));
    const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => { m[y][x] = dark; fixed[y][x] = true; };
    const bit = (value, i) => ((value >>> i) & 1) !== 0;

    // タイミング
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // 位置検出（分離の白を含む）
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, d !== 2 && d !== 4);
        }
      }
    }
    // 位置合わせ
    const pos = ALIGN[v], last = pos.length - 1;
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j <= last; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    // 形式の情報
    const f = formatBits(mask);
    for (let i = 0; i <= 5; i++) set(8, i, bit(f, i));
    set(8, 7, bit(f, 6));
    set(8, 8, bit(f, 7));
    set(7, 8, bit(f, 8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(f, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(f, i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(f, i));
    set(8, size - 8, true); // いつも黒の1つ
    // 型番の情報
    if (v >= 7) {
      const vb = versionBits(v);
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + (i % 3), b = Math.floor(i / 3);
        set(a, b, bit(vb, i));
        set(b, a, bit(vb, i));
      }
    }
    // 符号語を右下から2列ずつ、上下に折り返して置く
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!fixed[y][x] && i < words.length * 8) {
            m[y][x] = bit(words[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
    // 模様をかける（決まった模様の所には、かけない）
    const fn = MASKS[mask];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && fn(x, y)) m[y][x] = !m[y][x];
    return m;
  }

  // 読み取りにくさの点数（小さいほどよい）
  function penalty(m) {
    const size = m.length;
    let score = 0;
    const lines = [];
    for (let y = 0; y < size; y++) lines.push(m[y]);
    for (let x = 0; x < size; x++) lines.push(m.map((row) => row[x]));
    const finder = [true, false, true, true, true, false, true];
    for (const line of lines) {
      // 同じ色が5つ以上続く
      let run = 1;
      for (let i = 1; i <= size; i++) {
        if (i < size && line[i] === line[i - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      // 位置検出に似た並び（前か後ろに白が4つ）
      for (let i = 0; i + 7 <= size; i++) {
        if (!finder.every((d, k) => line[i + k] === d)) continue;
        const lightBefore = [1, 2, 3, 4].every((k) => i - k < 0 || !line[i - k]);
        const lightAfter = [0, 1, 2, 3].every((k) => i + 7 + k >= size || !line[i + 7 + k]);
        if (lightBefore || lightAfter) score += 40;
      }
    }
    // 2×2 の同じ色
    for (let y = 0; y + 1 < size; y++) {
      for (let x = 0; x + 1 < size; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
      }
    }
    // 黒の割合が 50% から離れている
    const dark = m.reduce((s, row) => s + row.filter(Boolean).length, 0), total = size * size;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  }

  // 文字から QR コードを作る。戻り値は、黒なら true の正方形の配列（行の配列）
  function encode(text) {
    const bytes = Array.from(unescape(encodeURIComponent(String(text))), (c) => c.charCodeAt(0)); // UTF-8 のバイト
    for (let v = 1; v < BLOCKS.length; v++) {
      const data = codewords(bytes, v);
      if (!data) continue;
      const words = interleave(data, v);
      let best = null, bestScore = Infinity;
      for (let mask = 0; mask < 8; mask++) {
        const m = build(v, words, mask);
        const s = penalty(m);
        if (s < bestScore) { best = m; bestScore = s; }
      }
      return best;
    }
    throw new Error('QR コードに入りきりません');
  }

  // SVG にする（周りに 4 マスの白を付ける）
  function toSvg(m, cell = 8) {
    const q = 4, size = m.length + q * 2;
    let d = '';
    m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + q} ${y + q}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * cell}" height="${size * cell}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }

  return { encode, toSvg, BLOCKS, ALIGN, MASKS, formatBits }; // 後ろの4つは、読むほう（js/qr-read.js）で使う
})();

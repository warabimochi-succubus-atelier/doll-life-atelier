// カメラの映像から QR コードを読む（js/qr-read.js）と、PC のアドレスの判定（js/pc-link.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');
const { Qr, QrRead, PcLink } = load();

const ADDRESS = 'https://192.168.100.200:8770/#012345.89abcdef';

// 毎回同じになる乱数
function random(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// QR コードを、画面を写したカメラの映像のように描く：回す・斜め・明るさのむら・ぼけ・ざらつき
function photo(m, { w = 640, h = 640, cell = 8, turn = 0, tilt = 0, shade = 0, noise = 0, blur = 0, seed = 1, cx = w / 2, cy = h / 2 } = {}) {
  const rand = random(seed), n = m.length, gray = new Float64Array(w * h), cos = Math.cos(turn * Math.PI / 180), sin = Math.sin(turn * Math.PI / 180);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const px = x + ox - cx, py = y + oy - cy, k = 1 + tilt * px / w; // 横へ行くほど遠い
        const qx = (px * cos + py * sin) * k / cell + n / 2, qy = (-px * sin + py * cos) * k / cell + n / 2;
        const paper = qx > -4 && qy > -4 && qx < n + 4 && qy < n + 4;
        hit += !paper ? 0.45 : (m[Math.floor(qy)]?.[Math.floor(qx)] ? 0.1 : 0.95);
      }
      gray[y * w + x] = (hit / 4) * (1 - shade * (x + y) / (w + h));
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, count = 0;
      for (let dy = -blur; dy <= blur; dy++) for (let dx = -blur; dx <= blur; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h) { sum += gray[(y + dy) * w + x + dx]; count++; }
      const g = 255 * (sum / count + (rand() - 0.5) * noise), i = (y * w + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = g;
      out[i + 3] = 255;
    }
  }
  return out;
}

test('作った模様をそのまま読む：型番 1〜10、日本語', () => {
  for (const n of [1, 14, 20, 40, 60, 80, 100, 120, 150, 180, 213]) {
    const text = 'https://a/#'.padEnd(n, '0123456789abcdef').slice(0, n);
    assert.equal(QrRead.decode(Qr.encode(text)), text, `${n} 文字`);
  }
  assert.equal(QrRead.decode(Qr.encode('うちの子')), 'うちの子');
});

test('誤り訂正：半分までの誤りを直し、多すぎれば読まない', () => {
  const m = plain(Qr.encode(ADDRESS)), n = m.length;
  // 右下（データの所）を汚す
  const dirty = m.map((r) => [...r]);
  for (let y = n - 6; y < n - 1; y++) for (let x = n - 6; x < n - 1; x++) dirty[y][x] = !dirty[y][x];
  assert.equal(QrRead.decode(dirty), ADDRESS);
  const broken = m.map((r, y) => r.map((d, x) => (x > 9 && y > 9 ? (x * 7 + y * 3) % 5 < 2 : d)));
  assert.equal(QrRead.decode(broken), null);
  // 符号語の段階でも、10 個の誤り訂正で 5 個まで
  const words = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17, 196, 35, 39, 119, 235, 215, 231, 226, 93, 23];
  const bad = (k) => words.map((w, i) => (i % 5 === 1 && i / 5 < k ? w ^ (37 + i) : w));
  assert.deepEqual(plain(QrRead.correct(bad(5), 10)), words);
  assert.notDeepEqual(plain(QrRead.correct([...bad(5).slice(0, 25), 99], 10)), words);
});

test('映像から読む：回転・斜め・明るさのむら・ぼけ・ざらつき・小さい', () => {
  const m = Qr.encode(ADDRESS);
  const cases = {
    まっすぐ: {}, 小さい: { cell: 4 }, 大きい: { cell: 14 }, 端に寄る: { cell: 5, cx: 160, cy: 470 },
    '10°': { turn: 10 }, '30°': { turn: 30 }, '45°': { turn: 45 }, '90°': { turn: 90 }, '200°': { turn: 200 },
    斜め: { tilt: 0.35 }, 'かなり斜め': { tilt: 0.5, cell: 9 }, '斜めで回る': { tilt: 0.4, turn: 20 }, むら: { shade: 0.6 }, ぼけ: { blur: 2 }, ざらつき: { noise: 0.3 },
    全部: { turn: -12, tilt: 0.3, shade: 0.4, noise: 0.15, blur: 1, cell: 7 },
  };
  for (const [name, o] of Object.entries(cases)) assert.equal(QrRead.read(photo(m, o), 640, 640), ADDRESS, name);
  // ほかの大きさの QR コードも読む（撮影ガイドのアドレスなど）
  const long = 'https://example.test/' + 'x'.repeat(120);
  assert.equal(QrRead.read(photo(Qr.encode(long), { cell: 7, turn: 8 }), 640, 640), long);
});

test('QR コードがない映像では、何も返さない', () => {
  assert.equal(QrRead.read(new Uint8ClampedArray(320 * 240 * 4), 320, 240), null);
  const r = random(5), noise = new Uint8ClampedArray(320 * 240 * 4).map(() => r() * 255);
  assert.equal(QrRead.read(noise, 320, 240), null);
  assert.equal(QrRead.read(photo([[false]], {}), 640, 640), null);
});

test('PC のアドレス：家の中のネットワークの https だけを通す', () => {
  assert.deepEqual(plain(PcLink.parse(ADDRESS)), { origin: 'https://192.168.100.200:8770', host: '192.168.100.200:8770', code: '012345.89abcdef', url: ADDRESS });
  assert.equal(PcLink.parse('https://192.168.0.5:8770/').url, 'https://192.168.0.5:8770/'); // 前の外側の QR コード（番号なし）
  assert.equal(PcLink.parse(' 192.168.0.5 ').url, 'https://192.168.0.5:8770/');
  assert.equal(PcLink.parse('10.0.0.5:9000#123456').url, 'https://10.0.0.5:9000/#123456');
  assert.ok(PcLink.parse('172.16.0.1') && PcLink.parse('172.31.255.1'));
  for (const bad of ['', null, undefined, 'https://example.com/', '8.8.8.8', '172.32.0.1', '192.168.1.300', 'http://192.168.0.5:8770/', 'https://192.168.0.5:8770/x', 'https://example.com/192.168.0.5',
    'https://192.168.0.5@example.com/', 'https://192.168.0.5.example.com/', '192.168.0.5:99999', 'https://192.168.0.5:8770/#12345', 'https://192.168.0.5:8770/#123456.xyz', 'javascript:alert(1)']) assert.equal(PcLink.parse(bad), null, String(bad));
});

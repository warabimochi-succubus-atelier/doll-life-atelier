// QR コード（electron/qr.js と、ページ用の js/qr.js）：誤り訂正・形式の情報・型番の情報を、規格の例と比べる。模様の形を確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const Qr = require('../electron/qr');

test('誤り訂正の符号語は、規格の例（1-M の HELLO WORLD）と同じ', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(Qr.ecc(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('形式の情報（誤り訂正 M）と型番の情報は、規格の表と同じ', () => {
  const M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  M.forEach((bits, mask) => assert.equal(Qr.formatBits(mask).toString(2).padStart(15, '0'), bits, `模様 ${mask}`));
  assert.equal(Qr.versionBits(7), 0x07c94);
  assert.equal(Qr.versionBits(10), 0x0a4d3);
});

test('符号語：バイトモードの始まり・文字数・埋め草', () => {
  const words = Qr.codewords([...Buffer.from('AB')], 1);
  assert.equal(words.length, 16);
  assert.deepEqual(words.slice(0, 4), [0x40, 0x24, 0x14, 0x20]); // 0100 00000010 01000001 01000010 0000
  assert.deepEqual(words.slice(4, 6), [0xec, 0x11]);
  assert.equal(Qr.codewords(new Array(14).fill(0x41), 1).length, 16);
  assert.equal(Qr.codewords(new Array(15).fill(0x41), 1), null); // 1-M のバイトは 14 文字まで
});

test('アドレスの QR コード：大きさ、位置検出・タイミングの模様、いつも黒の1つ', () => {
  for (const [text, v] of [['https://192.168.0.200:8770/', 3], ['https://192.168.100.200:8770/' + 'x'.repeat(90), 7]]) {
    const m = Qr.encode(text);
    const size = v * 4 + 17;
    assert.equal(m.length, size, text);
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let d = -3; d <= 3; d++) {
        assert.equal(m[cy - 3][cx + d], true);
        assert.equal(m[cy][cx + d], Math.abs(d) !== 2);
      }
    }
    for (let i = 8; i < size - 8; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
    assert.equal(m[size - 8][8], true);
  }
  assert.match(Qr.toSvg(Qr.encode('x')), /^<svg [^>]*viewBox="0 0 29 29"/);
  assert.throws(() => Qr.encode('x'.repeat(300)));
});

// ページ用の js/qr.js は、外側の electron/qr.js と同じ模様を作る（2か所に置いているので、ずれないように）
test('ページ用の QR コード（js/qr.js）は、外側のものと同じ模様と SVG になる', () => {
  const { load } = require('./load');
  const Page = load().Qr;
  const texts = ['https://warabimochi-succubus-atelier.github.io/doll-outing-atelier/', 'https://192.168.10.20:8770/?k=0123456789abcdef', 'ドール', 'x'.repeat(200)];
  for (const t of texts) {
    assert.equal(JSON.stringify(Page.encode(t)), JSON.stringify(Qr.encode(t)), t);
    assert.equal(Page.toSvg(Page.encode(t)), Qr.toSvg(Qr.encode(t)), t);
  }
  assert.throws(() => Page.encode('x'.repeat(300)));
});

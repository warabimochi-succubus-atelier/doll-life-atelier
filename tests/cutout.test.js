// 機械学習での切り抜きの計算（js/cutout.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { Cutout } = load();
const plain = (x) => JSON.parse(JSON.stringify(x));

test('モデルの一覧：どのモデルも、取るファイル・入力・正規化・出力の扱い・動く所を持つ', () => {
  const ids = new Set();
  for (const m of Cutout.MODELS) {
    assert.ok(!ids.has(m.id), `${m.id} が重なっている`);
    ids.add(m.id);
    assert.match(m.file.url, /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/.+\.onnx$/);
    assert.match(m.file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(m.file.size) && m.file.size > 0);
    assert.ok(m.input.width > 0 && m.input.height > 0);
    assert.ok(['imagenet', 'half'].includes(m.norm));
    assert.ok(['prob', 'sigmoid', 'minmax'].includes(m.output));
    assert.ok(['browser', 'electron'].includes(m.runs));
    assert.ok(m.label && m.license);
  }
  // 初めに選ぶモデルはブラウザで動く
  assert.equal(Cutout.list('browser').find((m) => m.id === Cutout.DEFAULT)?.id, 'ben2');
});

test('モデルの選び方：覚えたモデルが使えなければ初めのモデル', () => {
  assert.equal(Cutout.pick('ben2').id, 'ben2');
  assert.equal(Cutout.pick('no-such').id, Cutout.DEFAULT);
  assert.equal(Cutout.pick(null).id, Cutout.DEFAULT);
  // Electron では、ブラウザで動くモデルも使える
  assert.ok(Cutout.list('electron').length >= Cutout.list('browser').length);
  assert.ok(Cutout.list('browser').every((m) => m.runs === 'browser'));
});

test('モデルへの入力：チャンネルごとに並べ、平均と標準偏差でならす', () => {
  const rgba = new Uint8ClampedArray([255, 0, 128, 255, 0, 255, 0, 255]);
  const t = Cutout.tensor(rgba, 2, 1, 'half');
  assert.deepEqual(Array.from(t, (v) => Math.round(v * 1000) / 1000), [1, -1, -1, 1, 0.004, -1]);
  const i = Cutout.tensor(rgba, 2, 1, 'imagenet');
  assert.equal(i.length, 6);
  assert.ok(Math.abs(i[0] - (1 - 0.485) / 0.229) < 1e-6);
});

test('出力から不透明さを作る', () => {
  assert.deepEqual(Array.from(Cutout.alpha(new Float32Array([0, 0.5, 1, 1.2, -0.1]), 'prob')), [0, 128, 255, 255, 0]);
  assert.deepEqual(Array.from(Cutout.alpha(new Float32Array([0, 20, -20]), 'sigmoid')), [128, 255, 0]);
  assert.deepEqual(Array.from(Cutout.alpha(new Float32Array([2, 4, 6]), 'minmax')), [0, 128, 255]);
  // すべて同じ値でも割り算で壊れない
  assert.deepEqual(plain(Array.from(Cutout.alpha(new Float32Array([3, 3]), 'minmax'))), [0, 0]);
});

test('16ビットの浮動小数点：行き来して値が保たれる', () => {
  const xs = [0, 1, -1, 0.5, 2.25, -3.75, 1024, 65504, 1e-8, 1e6];
  const back = Array.from(Cutout.fromHalf(Cutout.toHalf(new Float32Array(xs))));
  assert.deepEqual(back.slice(0, 8), [0, 1, -1, 0.5, 2.25, -3.75, 1024, 65504]);
  assert.equal(back[8], 0); // 小さすぎる数は 0
  assert.equal(back[9], Infinity); // 大きすぎる数は無限大
  assert.equal(Cutout.toHalf(new Float32Array([1]))[0], 0x3c00);
  // 16ビットでない出力はそのまま返す
  const f = new Float32Array([0.25]);
  assert.equal(Cutout.fromHalf(f), f);
});

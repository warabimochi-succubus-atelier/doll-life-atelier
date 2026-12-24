// ドールの登録内容の確認（js/doll.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Doll } = load();
const check = (name, height, fullHeight) => plain(Doll.check({ name, height, fullHeight }));

test('正しい入力は、数値にして返す', () => {
  assert.deepEqual(check(' みずき ', '58.5', ''), { value: { name: 'みずき', height: 58.5, fullHeight: null }, errors: {} });
  assert.deepEqual(check('a', '６０', '６４．２５ｃｍ').value, { name: 'a', height: 60, fullHeight: 64.3 });
});

test('足りない・読めない入力は、欄ごとに知らせる', () => {
  assert.deepEqual(Object.keys(check('  ', '', '').errors), ['name', 'height']);
  for (const h of ['abc', '-60', '4.9', '201', '1e2', '60,5']) assert.deepEqual(Object.keys(check('a', h, '').errors), ['height'], h);
  assert.deepEqual(Object.keys(check('a'.repeat(51), '60', '').errors), ['name']);
  assert.deepEqual(check('a'.repeat(50), '60', '').errors, {});
});

test('帽子込みの高さは任意。身長より低いときは知らせる', () => {
  assert.deepEqual(check('a', '60', '60').errors, {});
  assert.deepEqual(Object.keys(check('a', '60', '59.9').errors), ['fullHeight']);
  assert.deepEqual(Object.keys(check('a', '60', 'x').errors), ['fullHeight']);
});

test('初めから登録しておくドールは、そのまま登録できる値', () => {
  assert.deepEqual(plain(Doll.PRESETS.map((p) => [p.name, p.height])), [['MDD', 43.5]]);
  for (const p of Doll.PRESETS) assert.deepEqual(check(p.name, String(p.height), ''), { value: { name: p.name, height: p.height, fullHeight: null }, errors: {} });
});

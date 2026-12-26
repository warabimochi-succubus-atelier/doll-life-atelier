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

test('撮影ガイドの大きさと円柱の直径：欄があるときだけ値に入れる。空なら null', () => {
  const guide = (standAs, guideWidth) => plain(Doll.check({ name: 'a', height: '60', fullHeight: '', standAs, guideWidth }));
  assert.equal('standAs' in check('a', '60', '').value, false); // PC の画面には欄がない。前の値を消さない
  assert.deepEqual(guide('', ''), { value: { name: 'a', height: 60, fullHeight: null, standAs: null, guideWidth: null }, errors: {} });
  const v = guide('１４８．５cm', '２５').value;
  assert.equal(v.standAs, 148.5); assert.equal(v.guideWidth, 25);
  for (const s of ['x', '0', '4', '251']) assert.deepEqual(Object.keys(guide(s, '').errors), ['standAs'], s);
  for (const w of ['x', '0', '201']) assert.deepEqual(Object.keys(guide('130', w).errors), ['guideWidth'], w);
});

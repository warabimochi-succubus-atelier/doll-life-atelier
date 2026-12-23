// 「元に戻す」の記録（js/history.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');
const { History } = load();

test('変えた順と逆に、1つずつ戻す。変わっていなければ数えない', () => {
  const h = History.create();
  h.start({ x: 0 });
  assert.equal(h.any(), false);
  h.settle({ x: 0 });
  assert.equal(h.any(), false);
  h.settle({ x: 1 });
  h.settle({ x: 1 });
  h.settle({ x: 2 });
  assert.deepEqual(plain(h.undo({ x: 2 })), { x: 1 });
  assert.deepEqual(plain(h.undo({ x: 1 })), { x: 0 });
  assert.equal(h.any(), false);
  assert.equal(h.undo({ x: 0 }), null);
});

test('まだ決まっていない変更も、1回と数えて戻す', () => {
  const h = History.create();
  h.start({ x: 0 });
  assert.deepEqual(plain(h.undo({ x: 5 })), { x: 0 });
  assert.equal(h.any(), false);
});

test('別の写真を開いたら記録を捨てる。覚える数には限りがある', () => {
  const h = History.create();
  h.start(0);
  for (let i = 1; i <= 60; i++) h.settle(i);
  let n = 0, last = 60;
  for (let v = h.undo(last); v !== null; v = h.undo(last)) { last = v; n++; }
  assert.deepEqual([n, last], [50, 10]);
  h.settle(99);
  h.start(5);
  assert.equal(h.any(), false);
});

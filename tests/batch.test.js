// まとめて書き出す（js/batch.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Batch } = load();

test('書き出せるのは、切り抜きと置き方があるドール写真だけ', () => {
  assert.equal(Batch.ready({ cutout: { width: 10 }, layout: { foot: {} } }), true);
  assert.equal(Batch.ready({ cutout: { width: 10 } }), false);
  assert.equal(Batch.ready({ cutout: null, layout: { foot: {} } }), false);
});

test('選んだ動きを使えない合成は「ゆっくり寄る」にする', () => {
  const s = { set: { width: 3000, height: 4000 }, layout: { part: 'full', foot: { x: 1500, y: 3400 } }, finish: { glass: 'none', fall: 'none' }, depthMap: null };
  assert.equal(Batch.kindFor(s, 'slideRight'), 'in'); // 足元が写っている
  assert.equal(Batch.kindFor(s, 'none'), 'in'); // 雨も雪もない
  assert.equal(Batch.kindFor(s, 'left'), 'left');
  assert.equal(Batch.kindFor({ ...s, layout: { ...s.layout, part: 'up' } }, 'slideRight'), 'slideRight');
});

test('ファイルの名前：同じ日時に順番の番号を付け、枚数が多いときは桁を増やす', () => {
  const d = new Date(2026, 11, 22, 9, 5, 7);
  assert.equal(Batch.name('Atelier', d, 0, 3), 'atelier-20261222-090507-01');
  assert.equal(Batch.name('Atelier', d, 11, 120), 'atelier-20261222-090507-012');
});

test('1つが失敗しても次へ進む。やめたら残りは作らない。書き込み先が使えなければ止める', async () => {
  const error = console.error;
  console.error = () => {};
  try {
    const seen = [];
    const r = await Batch.run(['a', 'b', 'c'], async (v) => { seen.push(v); if (v === 'b') throw new Error('x'); return { v }; });
    assert.deepEqual(seen, ['a', 'b', 'c']);
    assert.deepEqual(plain(r.done.map((d) => d.item)), ['a', 'c']);
    assert.deepEqual(plain(r.failed.map((d) => d.item)), ['b']);
    assert.equal(r.stopped, false);
    let stop = false;
    const s = await Batch.run(['a', 'b', 'c'], async (v) => { stop = v === 'b'; return { v }; }, () => stop);
    assert.deepEqual([s.done.length, s.stopped], [2, true]);
    assert.equal((await Batch.run(['a', 'b'], async () => null)).stopped, true); // 途中でやめたものは、できたことにしない
    const f = await Batch.run(['a', 'b'], async () => { throw Object.assign(new Error('save'), { fatal: true }); });
    assert.deepEqual([f.done.length, f.failed.length, f.fatal.message], [0, 0, 'save']);
  } finally { console.error = error; }
});

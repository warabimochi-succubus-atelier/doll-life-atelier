// まとめて切り抜く順番待ち（js/cut-jobs.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');
const { CutJobs } = load();

const settle = async (jobs) => { while (jobs.state().running) await new Promise((r) => setTimeout(r, 1)); return jobs.state(); };

test('1枚ずつ順に処理し、失敗しても次へ進む。要らなかったものは数えるだけ', async () => {
  const seen = [];
  let at = 0, most = 0;
  const jobs = CutJobs.create(async (id) => {
    most = Math.max(most, ++at);
    await new Promise((r) => setTimeout(r, 1));
    at--;
    if (id === 'b') throw new Error('だめ');
    return id !== 'c';
  }, () => { const s = jobs.state(); seen.push(`${s.index}/${s.count}`); });
  jobs.add(['a', 'b', 'c', 'd', 'a']);
  const s = await settle(jobs);
  assert.equal(most, 1);
  assert.deepEqual(plain(s.done), ['a', 'd']);
  assert.deepEqual(plain(s.failed.map((f) => f.id)), ['b']);
  assert.equal(s.skipped, 1);
  assert.equal(s.left, 0);
  assert.deepEqual(seen.slice(0, 4), ['1/4', '2/4', '3/4', '4/4']);
  jobs.clear();
  assert.equal(jobs.state().done.length, 0);
});

test('動いている間に加えると、後ろに並ぶ。並んでいるものは重ねない', async () => {
  const order = [];
  const jobs = CutJobs.create(async (id) => { order.push(id); if (id === 'a') jobs.add(['a', 'b', 'c']); return true; });
  jobs.add(['a', 'b']);
  await settle(jobs);
  assert.deepEqual(order, ['a', 'b', 'c']);
});

test('止めると、処理している1つは終え、残りの数を返す。次は初めから数える', async () => {
  const jobs = CutJobs.create(async (id) => { if (id === 'a') jobs.stop(); return true; });
  jobs.add(['a', 'b', 'c']);
  let s = await settle(jobs);
  assert.deepEqual(plain(s.done), ['a']);
  assert.equal(s.left, 2);
  jobs.add(['b']);
  s = await settle(jobs);
  assert.deepEqual(plain(s.done), ['b']);
  assert.equal(s.left, 0);
});

test('残りも失敗する誤りでは、そこで止める', async () => {
  const jobs = CutJobs.create(async () => { throw Object.assign(new Error('gpu'), { fatal: true }); });
  jobs.add(['a', 'b', 'c']);
  const s = await settle(jobs);
  assert.equal(s.failed.length, 1);
  assert.equal(s.left, 2);
  assert.equal(s.fatal.message, 'gpu');
});

test('先にと頼んだものは、待っているものの前に並ぶ。もう並んでいれば前へ移す', async () => {
  const order = [];
  const jobs = CutJobs.create(async (id) => { order.push(id); if (id === 'a') { jobs.add(['d', 'a'], true); jobs.add(['e'], true); } return true; });
  jobs.add(['a', 'b', 'c', 'd']);
  await settle(jobs);
  assert.deepEqual(order, ['a', 'e', 'd', 'b', 'c']);
});

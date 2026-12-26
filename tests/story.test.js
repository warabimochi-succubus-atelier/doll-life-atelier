// 場面（js/story.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Story, Shot } = load();

test('場面の一覧：同じ id がなく、案内の文がそろっている', () => {
  assert.equal(new Set(Story.LIST.map((s) => s.id)).size, Story.LIST.length);
  for (const s of Story.LIST) for (const k of ['place', 'label', 'ease', 'doing', 'back', 'pose', 'gaze', 'camera']) assert.ok(s[k], `${s.id} の ${k}`);
});

test('家の中の場面で、天候が室内でないときだけ知らせる', () => {
  assert.match(Story.note('window', '曇り'), /「室内」/);
  assert.match(Story.note('hall', null), /「室内」/);
  assert.doesNotMatch(Story.note('window', '室内'), /「室内」/);
  assert.doesNotMatch(Story.note('view', '曇り'), /「室内」/);
  assert.equal(Story.note(null, '曇り'), '');
});

test('一覧の名前。前の版で選んだ、今はない構図は出さない', () => {
  assert.equal(Story.summary({ weather: '晴れ', story: 'view', template: 'far' }), '晴れ・景色を眺める・引きの構図');
  assert.equal(Story.summary({ weather: null, template: 'back' }), '');
});

test('撮り方に残すのは、計算に使う「引き」と「手持ち」だけ', () => {
  assert.deepEqual(plain(Shot.TEMPLATES.map((t) => t.id)), ['far', 'hand']);
});

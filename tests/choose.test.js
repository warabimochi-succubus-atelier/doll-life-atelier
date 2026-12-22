// 見くらべて選ぶ：並べる候補と、選んだ後の細かさ
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Choose, Compose } = load();
const range = Compose.FACTOR;

test('候補は小さい順に5つで、真ん中が今の値。範囲の外は出さない', () => {
  const o = Choose.options(Choose.start(1), range);
  assert.equal(o.length, 5);
  assert.equal(o[2], 1);
  assert.ok(o.every((v, i) => !i || v > o[i - 1]));
  const top = Choose.options(Choose.start(range[1]), range);
  assert.equal(top.length, 3);
  assert.equal(top[2], range[1]);
});

test('内側を選ぶと細かくなり、端を選ぶと同じ細かさのまま真ん中にする', () => {
  const s = Choose.start(1, true), o = Choose.options(s, range);
  assert.equal(Choose.pick(s, o[3]).round, 1);
  assert.equal(Choose.pick(s, o[2]).round, 1);
  assert.equal(Choose.pick(s, o[4]).round, 0);
  assert.equal(Choose.pick(s, o[0]).value, o[0]);
});

test('次の回の候補は、前の回の隣との間を覆う（どの大きさにもたどり着ける）', () => {
  for (const steps of Object.values(Choose.ROUNDS)) for (let i = 1; i < steps.length; i++) assert.ok(steps[i] ** 2 >= Math.sqrt(steps[i - 1]), `${steps[i - 1]} → ${steps[i]}`);
});

test('いつも合う大きさにいちばん近いものを選べば、数回で 3％ 以内になる', () => {
  for (const wide of [false, true]) {
    for (const goal of [0.3, 0.6, 0.93, 1, 1.13, 1.7, 2.9]) {
      let s = Choose.start(1, wide);
      const nearest = () => Choose.options(s, range).reduce((a, b) => (Math.abs(Math.log(b / goal)) < Math.abs(Math.log(a / goal)) ? b : a));
      for (let i = 0; i < 6; i++) s = Choose.pick(s, nearest());
      near(s.value / goal, 1, 0.03, `${goal}`);
    }
  }
});

test('色の候補は縦横3つずつで、上ほど明るく、右ほど暖かい。真ん中が今の値', () => {
  const c = Choose.colors(Choose.startColor({ brightness: 14, warmth: -25, contrast: 5 }));
  assert.equal(c.length, 9);
  assert.deepEqual({ ...c[4] }, { brightness: 14, warmth: -25 });
  assert.ok(c[1].brightness > c[4].brightness && c[7].brightness < c[4].brightness);
  assert.ok(c[3].warmth < c[4].warmth && c[5].warmth > c[4].warmth);
});

test('色の候補はスライダーの端で止め、もう端にいる側は空ける', () => {
  const near = Choose.colors(Choose.startColor({ brightness: 90, warmth: 0 }));
  assert.equal(near[1].brightness, 100);
  const edge = Choose.colors(Choose.startColor({ brightness: 100, warmth: -100 }));
  assert.deepEqual([...edge.map(Boolean)], [false, false, false, false, true, true, false, true, true]);
});

test('いちばん近い色を選び続ければ、細かい差の半分までに収まる', () => {
  for (const wide of [false, true]) {
    for (const goal of [{ brightness: 60, warmth: -80 }, { brightness: -33, warmth: 41 }, { brightness: 3, warmth: 7 }, { brightness: -100, warmth: 100 }]) {
      let s = Choose.startColor({ brightness: 0, warmth: 0 }, wide);
      const last = s.steps[s.steps.length - 1], far = (v) => Math.hypot((v.brightness - goal.brightness) / last.brightness, (v.warmth - goal.warmth) / last.warmth);
      for (let i = 0; i < 12; i++) s = Choose.pickColor(s, Choose.colors(s).filter(Boolean).reduce((a, b) => (far(b) < far(a) ? b : a)));
      assert.ok(Math.abs(s.value.brightness - goal.brightness) <= last.brightness / 2 && Math.abs(s.value.warmth - goal.warmth) <= last.warmth / 2, JSON.stringify([goal, s.value]));
    }
  }
});

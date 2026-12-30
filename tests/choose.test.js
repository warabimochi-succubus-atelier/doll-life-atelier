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

const plain = (v) => JSON.parse(JSON.stringify(v));
const finish = { shadowSource: 'soft', shadow: 50, softness: 40, contact: 50, shadowTo: 135, shadowLong: 60 };

test('影の候補：作り方で、並べる値が変わる', () => {
  const at = (f, light = true) => plain(Choose.shadows(Choose.startShadow({ ...finish, ...f }, light)));
  const soft = at({});
  assert.equal(soft.length, 9);
  assert.deepEqual(soft[4], { shadow: 50, contact: 50 });
  assert.ok(soft[1].shadow > 50 && soft[7].shadow < 50 && soft[3].contact < 50 && soft[5].contact > 50);
  const sun = at({ shadowSource: 'pseudo' });
  assert.deepEqual(sun[4], { shadow: 50, softness: 40 });
  assert.ok(sun[1].shadow > 50 && sun[5].softness > 40);
  assert.deepEqual(at({ shadowSource: 'pseudo' }, false), [{ contact: 20 }, { contact: 50 }, { contact: 80 }]); // 太陽の向きが分からない
  const hand = at({ shadowSource: 'manual' });
  assert.deepEqual(hand[4], { shadowLong: 60, shadowTo: 135, shadow: 50, softness: 40 });
  assert.ok(hand[1].shadowLong > 60 && hand[7].shadowLong < 60);
  assert.deepEqual([hand[3].shadowTo, hand[5].shadowTo], [180, 90]); // 右ほど、影が画面の右へ伸びる
  assert.deepEqual(Object.keys(at({ shadowSource: 'manual', shadow: 0 })[4]), ['shadow', 'softness']); // 影が見えないので、濃さから選ぶ
});

test('影の候補：範囲の端で止め、動かせない所と見た目が変わらない所は空ける', () => {
  const none = plain(Choose.shadows(Choose.startShadow({ ...finish, shadowSource: 'pseudo', shadow: 0 }, true)));
  assert.deepEqual(none.map(Boolean), [true, true, true, false, true, false, false, false, false]);
  for (const shadowTo of [180, -180, 90, -90, 0, -135]) for (const shadowLong of [10, 15, 300]) {
    for (const v of Choose.shadows(Choose.startShadow({ ...finish, shadowSource: 'manual', shadowTo, shadowLong }, true)).filter(Boolean)) {
      assert.ok(v.shadowTo >= -180 && v.shadowTo <= 180 && v.shadowTo % 5 === 0, `${v.shadowTo}`);
      assert.ok(v.shadowLong >= 10 && v.shadowLong <= 300 && v.shadowLong % 5 === 0, `${v.shadowLong}`);
    }
  }
  assert.ok(Choose.shadows(Choose.startShadow({ ...finish, shadowSource: 'manual', shadowLong: 10 }, true))[1].shadowLong > 10); // 短い影からも伸ばせる
});

test('影を選んだ後：向きの1回目で横を選ぶと細かくせず、真ん中を選ぶと濃さとぼかしまで進む', () => {
  let s = Choose.startShadow({ ...finish, shadowSource: 'manual' }, true);
  s = Choose.pickShadow(s, Choose.shadows(s)[5]);
  assert.equal(s.round, 0);
  s = Choose.pickShadow(s, Choose.shadows(s)[1]);
  assert.equal(s.round, 1);
  s = Choose.pickShadow(s, Choose.shadows(s)[3]);
  assert.equal(s.steps[s.round].right[0], 'softness');
  for (let i = 0; i < 4; i++) s = Choose.pickShadow(s, s.value);
  assert.equal(s.round, s.steps.length - 1);
  assert.ok(Choose.sameValues({ ...finish, ...s.value, contact: 1 }, s.value)); // 選んでいない値は比べない
  assert.ok(!Choose.sameValues(finish, s.value));
});

test('手で決める影は、どの向きにもたどり着ける', () => {
  const far = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  for (const goal of [-170, -120, -45, 0, 30, 90, 160]) {
    let s = Choose.startShadow({ ...finish, shadowSource: 'manual' }, true);
    for (let i = 0; i < 12 && s.steps[s.round].right[0] === 'shadowTo'; i++) s = Choose.pickShadow(s, [3, 4, 5].map((k) => Choose.shadows(s)[k]).reduce((a, b) => (far(b.shadowTo, goal) < far(a.shadowTo, goal) ? b : a)));
    assert.ok(far(s.value.shadowTo, goal) <= 7.5, `${goal} → ${s.value.shadowTo}`);
  }
});

test('逆光の候補：0 から始まるので、端では内側に3つ並べる。今の値はいつも候補にある', () => {
  const at = (shade, edgeLight, edge = true) => plain(Choose.backlights(Choose.startBacklight({ ...finish, shade, edgeLight }, edge)));
  const first = at(0, 0);
  assert.deepEqual(first[0], { shade: 0, edgeLight: 0 });
  assert.deepEqual(first[8], { shade: 60, edgeLight: 100 }); // 下ほど暗く、右ほど光る
  assert.ok(first[1].edgeLight > 0 && first[3].shade > 0);
  assert.deepEqual(at(0, 0, false), [{ shade: 0 }, { shade: 30 }, { shade: 60 }]); // 光の縁が付かない
  for (const shade of [0, 7, 30, 50, 85, 100]) for (const edgeLight of [0, 20, 60, 100]) {
    const c = at(shade, edgeLight);
    assert.equal(new Set(c.map((v) => JSON.stringify(v))).size, 9, `${shade} ${edgeLight}`);
    assert.equal(c.filter((v) => Choose.sameValues(v, { shade, edgeLight })).length, 1);
    assert.ok(c.every((v) => v.shade >= 0 && v.shade <= 100 && v.edgeLight >= 0 && v.edgeLight <= 100));
  }
});

test('逆光は、いちばん近いものを選び続ければ、細かい差の半分までに収まる', () => {
  for (const goal of [{ shade: 0, edgeLight: 100 }, { shade: 45, edgeLight: 30 }, { shade: 92, edgeLight: 8 }]) {
    let s = Choose.startBacklight({ shade: 0, edgeLight: 0 }, true);
    const last = s.steps.at(-1), far = (v) => Math.hypot((v.shade - goal.shade) / last.shade, (v.edgeLight - goal.edgeLight) / last.edgeLight);
    for (let i = 0; i < 12; i++) s = Choose.pickColor(s, Choose.backlights(s).reduce((a, b) => (far(b) < far(a) ? b : a)));
    assert.ok(Math.abs(s.value.shade - goal.shade) <= last.shade / 2 && Math.abs(s.value.edgeLight - goal.edgeLight) <= last.edgeLight / 2, JSON.stringify([goal, s.value]));
  }
});

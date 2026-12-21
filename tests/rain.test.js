// 雨の演出（js/rain.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Rain, Finish } = load();
const size = { width: 3000, height: 4000 };

test('雨：初めは降らず、前の版の仕上げ（値がない）でも降らない', () => {
  assert.equal(Finish.initial({ weather: '雨' }).rain, 0); // 天候が雨でも自動では付けない
  assert.equal(Rain.active(Finish.initial({ weather: '雨' })), false);
  assert.equal(Rain.active({}), false);
  assert.deepEqual(plain(Rain.pick({})), { rain: 0, rainAngle: 20 });
  assert.equal(Rain.streaks('far', size, { rain: 0, rainAngle: 0 }, 1).length, 0);
  assert.equal(Rain.splashes(size, { x: 1500, y: 3000 }, 1000, { rain: 0, rainAngle: 0 }, 1).length, 0);
});

test('雨の筋：同じ種なら同じ雨。強くすると、今の雨に筋が加わる', () => {
  const half = plain(Rain.streaks('mid', size, { rain: 50, rainAngle: 20 }, 7)), full = plain(Rain.streaks('mid', size, { rain: 100, rainAngle: 20 }, 7));
  assert.deepEqual(plain(Rain.streaks('mid', size, { rain: 50, rainAngle: 20 }, 7)), half);
  assert.equal(full.length, half.length * 2);
  assert.deepEqual(full.slice(0, half.length), half);
  assert.notDeepEqual(plain(Rain.streaks('mid', size, { rain: 50, rainAngle: 20 }, 8))[0], half[0]);
});

test('雨の向き：プラスで右へ、マイナスで左へ流れる。どちらでも写真の端まで降る', () => {
  for (const rainAngle of [-100, 100]) {
    const s = plain(Rain.streaks('near', size, { rain: 100, rainAngle }, 3));
    for (const p of s) {
      assert.equal(Math.sign(p.dx), Math.sign(rainAngle));
      near(Math.abs(Math.atan2(p.dx, p.dy)) * 180 / Math.PI, 35, 2);
    }
    const mid = plain(Rain.streaks('mid', size, { rain: 100, rainAngle }, 3)).map((p) => p.x + p.dx / 2);
    assert.ok(mid.some((x) => x < size.width * 0.05) && mid.some((x) => x > size.width * 0.95));
  }
});

test('雨の筋：背景の画素数が違っても、同じ見た目になる（長さも太さも比例する）', () => {
  const v = { rain: 40, rainAngle: 20 }, a = plain(Rain.streaks('far', size, v, 5)), b = plain(Rain.streaks('far', { width: 1500, height: 2000 }, v, 5));
  assert.equal(a.length, b.length);
  for (const k of ['x', 'y', 'dx', 'dy', 'w']) near(a[10][k], b[10][k] * 2, 0.01, k);
  assert.equal(a[10].a, b[10].a);
});

test('しぶき：足元の周りの、写真の中だけに描く', () => {
  const foot = { x: 100, y: 3900 }, s = plain(Rain.splashes(size, foot, 1000, { rain: 100, rainAngle: 0 }, 2));
  assert.ok(s.length > 20);
  for (const p of s) {
    assert.ok(p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height);
    assert.ok(Math.abs(p.x - foot.x) <= 1100 && Math.abs(p.y - foot.y) <= 240);
  }
});

test('かすみ：地平線の辺りがいちばん濃く、手前の地面にはかけない。位置は 0〜1 に収まる', () => {
  const [top, line, near0] = plain(Rain.haze({ rain: 100 }, 0.4));
  assert.ok(line[1] > top[1] && near0[1] === 0);
  near(line[0], 0.4, 1e-9);
  for (const h of [-2, 0.9, 3]) for (const [at] of plain(Rain.haze({ rain: 100 }, h))) assert.ok(at >= 0 && at <= 1);
});

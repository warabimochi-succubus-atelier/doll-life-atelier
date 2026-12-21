// 天気の演出（雨・雪）（js/fall.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Fall, Finish } = load();
const size = { width: 3000, height: 4000 };

test('雨：初めは降らず、前の版の仕上げ（値がない）でも降らない', () => {
  assert.equal(Finish.initial({ weather: '雨' }).rain, 0); // 天候が雨でも自動では付けない
  assert.equal(Fall.active(Finish.initial({ weather: '雨' })), false);
  assert.equal(Fall.active({}), false);
  assert.deepEqual(plain(Fall.pick({})), { fall: 'none', rain: 0, rainAngle: 20, flake: 50, fallSeed: 0 });
  assert.equal(Fall.streaks('far', size, { rain: 0, rainAngle: 0 }, 1).length, 0);
  assert.equal(Fall.splashes(size, { x: 1500, y: 3000 }, 1000, { rain: 0, rainAngle: 0 }, 1).length, 0);
});

test('雨の筋：同じ種なら同じ雨。強くすると、今の雨に筋が加わる', () => {
  const half = plain(Fall.streaks('mid', size, { rain: 50, rainAngle: 20 }, 7)), full = plain(Fall.streaks('mid', size, { rain: 100, rainAngle: 20 }, 7));
  assert.deepEqual(plain(Fall.streaks('mid', size, { rain: 50, rainAngle: 20 }, 7)), half);
  assert.equal(full.length, half.length * 2);
  assert.deepEqual(full.slice(0, half.length), half);
  assert.notDeepEqual(plain(Fall.streaks('mid', size, { rain: 50, rainAngle: 20 }, 8))[0], half[0]);
});

test('雨の向き：プラスで右へ、マイナスで左へ流れる。どちらでも写真の端まで降る', () => {
  for (const rainAngle of [-100, 100]) {
    const s = plain(Fall.streaks('near', size, { rain: 100, rainAngle }, 3));
    for (const p of s) {
      assert.equal(Math.sign(p.dx), Math.sign(rainAngle));
      near(Math.abs(Math.atan2(p.dx, p.dy)) * 180 / Math.PI, 35, 2);
    }
    const mid = plain(Fall.streaks('mid', size, { rain: 100, rainAngle }, 3)).map((p) => p.x + p.dx / 2);
    assert.ok(mid.some((x) => x < size.width * 0.05) && mid.some((x) => x > size.width * 0.95));
  }
});

test('雨の筋：背景の画素数が違っても、同じ見た目になる（長さも太さも比例する）', () => {
  const v = { rain: 40, rainAngle: 20 }, a = plain(Fall.streaks('far', size, v, 5)), b = plain(Fall.streaks('far', { width: 1500, height: 2000 }, v, 5));
  assert.equal(a.length, b.length);
  for (const k of ['x', 'y', 'dx', 'dy', 'w']) near(a[10][k], b[10][k] * 2, 0.01, k);
  assert.equal(a[10].a, b[10].a);
});

test('しぶき：足元の周りの、写真の中だけに描く', () => {
  const foot = { x: 100, y: 3900 }, s = plain(Fall.splashes(size, foot, 1000, { rain: 100, rainAngle: 0 }, 2));
  assert.ok(s.length > 20);
  for (const p of s) {
    assert.ok(p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height);
    assert.ok(Math.abs(p.x - foot.x) <= 1100 && Math.abs(p.y - foot.y) <= 240);
  }
});

test('かすみ：地平線の辺りがいちばん濃く、手前の地面にはかけない。位置は 0〜1 に収まる', () => {
  const [top, line, near0] = plain(Fall.haze({ rain: 100 }, 0.4));
  assert.ok(line[1] > top[1] && near0[1] === 0);
  near(line[0], 0.4, 1e-9);
  for (const h of [-2, 0.9, 3]) for (const [at] of plain(Fall.haze({ rain: 100 }, h))) assert.ok(at >= 0 && at <= 1);
});

test('0.53.0 で保存した雨（fall がない）は、雨として開く。「なし」を選べば、強さが残っていても降らない', () => {
  assert.deepEqual(plain(Fall.pick({ rain: 60, rainAngle: -40 })), { fall: 'rain', rain: 60, rainAngle: -40, flake: 50, fallSeed: 0 });
  assert.equal(Fall.active({ rain: 60 }), true);
  assert.equal(Fall.pick({ rain: 0 }).fall, 'none');
  assert.equal(Fall.active({ fall: 'none', rain: 60 }), false);
  assert.equal(Fall.active({ fall: 'snow', rain: 60 }), true);
  assert.equal('shadow' in Fall.pick({ rain: 60, shadow: 10 }), false);
});

test('雪の粒：同じ種なら同じ雪。近い層ほど大きい。大きくすると、数が減る', () => {
  const v = { fall: 'snow', rain: 100, rainAngle: 0, flake: 50 }, of = (name, more = {}) => plain(Fall.flakes(name, size, { ...v, ...more }, 4));
  const mean = (a) => a.reduce((s, f) => s + f.r, 0) / a.length;
  assert.deepEqual(of('mid'), of('mid'));
  assert.ok(mean(of('far')) < mean(of('mid')) && mean(of('mid')) < mean(of('near')));
  const big = of('mid', { flake: 100 });
  near(big[0].r / of('mid')[0].r, 2, 1e-6);
  assert.ok(big.length < of('mid').length);
  assert.deepEqual(of('mid', { rain: 50 }), of('mid').slice(0, 260)); // 弱くすると、同じ雪から粒が減る
  assert.equal(of('mid', { rain: 0 }).length, 0);
});

test('雪の向き：プラスで右へ流れる。背景の画素数が違っても同じ見た目', () => {
  const v = { fall: 'snow', rain: 100, rainAngle: 100, flake: 50 }, a = plain(Fall.flakes('far', size, v, 4)), b = plain(Fall.flakes('far', { width: 1500, height: 2000 }, v, 4));
  near(a.reduce((s, f) => s + f.angle, 0) / a.length * 180 / Math.PI, 60, 2);
  assert.equal(a.length, b.length);
  for (const k of ['x', 'y', 'r']) near(a[5][k], b[5][k] * 2, 0.01, k);
});

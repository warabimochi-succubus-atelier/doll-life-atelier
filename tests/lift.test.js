// 動きのセンサーから、下ろした距離を求める計算（js/lift.js）。なめらかに下ろす動きを作り、元の距離に戻ることを確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Lift } = load();
const G = 9.81;
// 毎回同じになる、揺れの代わりの値（-1〜1）
const noise = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return (s / 2147483647) * 2 - 1; }; };

// drop（cm）を time 秒で下ろす。sign：iPhone は -1、Android は 1。turn：下ろす間に端末が前に傾く角度（度）
function record({ drop = 60, time = 1.3, before = 0.8, after = 0.6, sign = -1, bias = 0, shake = 0, turn = 0, jitter = 0, seed = 1 } = {}) {
  const out = [], r = noise(seed), rate = 60, total = before + time + after;
  for (let i = 0; i <= total * rate; i++) {
    const t = i / rate, u = Math.min(1, Math.max(0, (t - before) / time));
    const down = (drop / 100 / time ** 2) * (60 * u - 180 * u ** 2 + 120 * u ** 3) + bias; // 躍度最小の動き
    const p = ((20 + turn * u) * Math.PI) / 180, up = [0, Math.cos(p), Math.sin(p)]; // 端末の座標での真上
    const a = up.map((v) => sign * (-down * v + shake * r())), g = up.map((v, k) => a[k] + sign * G * v);
    out.push({ t: 1000 + t * 1000 + jitter * r(), a, g });
  }
  return out;
}

test('下ろした距離と高さ：iPhone と Android の符号、傾きの変化によらない', () => {
  for (const sign of [-1, 1]) for (const drop of [20, 60, 130]) for (const turn of [0, 30]) {
    const r = Lift.measure(record({ drop, sign, turn }));
    assert.equal(r.ok, true); near(r.drop, drop, drop * 0.02 + 0.5, `${sign} ${drop}`); near(r.height, r.drop + Lift.LENS, 1e-9);
  }
});

test('手の揺れ・センサーのずれ・届く時刻の揺れがあっても、数 cm に収まる', () => {
  for (let seed = 1; seed <= 20; seed++) near(Lift.measure(record({ drop: 60, bias: 0.05, shake: 0.15, jitter: 4, seed })).drop, 60, 4, `seed ${seed}`);
});

test('測れないとき', () => {
  const reason = (o) => Lift.measure(o).reason;
  assert.equal(reason([]), 'gap');
  const cut = record(); cut.splice(80, 20);
  assert.equal(reason(cut), 'gap');
  assert.equal(reason(record({ drop: 0, shake: 0.1 })), 'still');
  assert.equal(reason(record({ drop: 200, time: 5 })), 'slow');
  assert.equal(reason(record({ drop: -60 })), 'up');
  assert.equal(reason(record({ drop: 60, time: 1.3, after: -0.5 })), 'shaky'); // 下ろしている途中で押した
});

test('止まっているかと、真ん中の値', () => {
  const s = record({ shake: 0.1 });
  assert.equal(Lift.quiet([]), false);
  assert.equal(Lift.quiet(s.slice(0, 20)), false); // まだ 0.5 秒たっていない
  assert.equal(Lift.quiet(s.slice(0, 45)), true);
  assert.equal(Lift.quiet(s.slice(0, 70)), false); // 動いている
  assert.deepEqual(plain([Lift.median([3, 1, 2]), Lift.median([4, 1])]), [2, 2.5]);
});

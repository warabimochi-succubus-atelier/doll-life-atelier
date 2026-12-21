// 窓ガラス（曇りガラスと水滴）（js/glass.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Glass, Finish } = load();
const size = { width: 3000, height: 4000 };
const v = (o) => ({ glass: 'in', fog: 50, drops: 50, glassSeed: 0, ...o });
const picture = (w, h, at) => { const a = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) a.set([...at(i % w, Math.floor(i / w)), 255], i * 4); return a; };

test('窓ガラス：初めはなしで、前の版の仕上げ（値がない）でも付かない', () => {
  assert.equal(Glass.active(Finish.initial({ weather: '雨' })), false);
  assert.equal(Glass.active({}), false);
  assert.equal(Glass.active(null), false);
  assert.deepEqual(plain(Glass.pick({ rain: 60 })), { glass: 'none', fog: 50, drops: 50, glassSeed: 0 });
  assert.equal(Glass.active(v()), true);
  assert.equal(Glass.active(v({ glass: 'out' })), true);
});

test('窓ガラス：曇りが強いほどぼけて白くなり、0 では何もしない。ぼかしは写真の大きさに比例する', () => {
  assert.equal(Glass.blurOf(size, v({ fog: 0 })), 0);
  assert.equal(Glass.veilOf(v({ fog: 0 })), 0);
  assert.ok(Glass.blurOf(size, v({ fog: 80 })) > Glass.blurOf(size, v({ fog: 30 })));
  assert.ok(Glass.veilOf(v({ fog: 80 })) > Glass.veilOf(v({ fog: 30 })));
  near(Glass.blurOf({ width: 1500, height: 2000 }, v()) * 2, Glass.blurOf(size, v()), 1e-9);
});

test('水滴：同じ種なら同じ所に付き、量を増やすと今の水滴に加わる', () => {
  const few = plain(Glass.drops(size, v({ drops: 30 }), 7)), many = plain(Glass.drops(size, v({ drops: 60 }), 7));
  assert.deepEqual(plain(Glass.drops(size, v({ drops: 30 }), 7)), few);
  assert.deepEqual(many.drops.slice(0, few.drops.length), few.drops);
  assert.deepEqual(many.runs.slice(0, few.runs.length), few.runs);
  assert.ok(many.drops.length > few.drops.length && many.runs.length > few.runs.length);
  assert.notDeepEqual(plain(Glass.drops(size, v({ drops: 30 }), 8)), few);
  assert.equal(Glass.drops(size, v({ drops: 0 }), 7).drops.length, 0);
});

test('水滴：縮めた写真でも、同じ割合の所に同じ大きさで付く', () => {
  const a = Glass.drops(size, v(), 3), b = Glass.drops({ width: 1500, height: 2000 }, v(), 3);
  assert.equal(a.drops.length, b.drops.length);
  near(a.drops[5].x, b.drops[5].x * 2, 1e-6);
  near(a.drops[5].r, b.drops[5].r * 2, 1e-6);
  near(a.runs[2].length, b.runs[2].length * 2, 1e-6);
});

test('水滴：水滴が0なら変えず、大きな水滴の中には逆さの景色（上に地面、下に空）が見える', () => {
  const w = 600, h = 800, sharp = picture(w, h, (x, y) => (y < h / 2 ? [200, 200, 200] : [40, 40, 40])), fog = picture(w, h, () => [120, 120, 120]);
  const none = fog.slice();
  Glass.apply(none, sharp, w, h, size, v({ drops: 0 }), 1);
  assert.deepEqual(none, fog);
  // 境目の近くに中心がある大きな水滴のうち、ほかの水滴と重ならないものを、いくつかの種から探す
  const k = w / size.width;
  let seen = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const set = v({ drops: 40 }), { runs, drops } = Glass.drops(size, set, seed);
    const others = [...drops, ...runs, ...runs.flatMap((r) => r.beads.map((b) => ({ x: r.x, y: r.y - b.t * r.length, r: b.r + r.r })))];
    const alone = drops.filter((d) => d.r * k > 3.5 && Math.abs(d.y - size.height / 2) < 60 && others.every((o) => o === d || Math.hypot(o.x - d.x, o.y - d.y) > (d.r + o.r) * 1.3 + 2 / k));
    if (!alone.length) continue;
    const out = fog.slice();
    Glass.apply(out, sharp, w, h, size, set, seed);
    for (const d of alone) {
      const at = (dy) => out[(Math.round(d.y * k + dy * d.r * k) * w + Math.round(d.x * k)) * 4];
      assert.ok(at(0.7) > at(-0.7), `${seed}: ${at(-0.7)} ${at(0.7)}`);
      seen++;
    }
  }
  assert.ok(seen >= 3, String(seen));
});

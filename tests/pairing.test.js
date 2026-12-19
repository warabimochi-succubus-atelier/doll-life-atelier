// 背景とドール写真の組み合わせの候補（js/pairing.js）。撮影情報は、ここで作った値だけを使う（実写の写真は使わない）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Pairing } = load();
const RAD = Math.PI / 180;
const T0 = Date.UTC(2026, 11, 19, 3, 0, 0);

// 縦持ち（Orientation 6）で、上下 pitch°・左右 roll° 傾けて、焦点距離 focal35 で撮った写真
function photo(id, { pitch = -5, roll = 0, focal35 = 26, minutes = 0, landscape = false, time = true } = {}) {
  const p = pitch * RAD, r = roll * RAD;
  // 縦持ちの基準の向き（0, −1, 0）を、左右に r 回したもの（js/camera.js の tilt の逆）
  const accel = landscape ? [-Math.cos(p), 0, Math.sin(p)] : [-Math.cos(p) * Math.sin(-r), -Math.cos(p) * Math.cos(-r), Math.sin(p)];
  return {
    id,
    info: { accel, orientation: landscape ? 1 : 6, focal35, time: time ? T0 + minutes * 60000 : null },
    width: landscape ? 4032 : 3024, height: landscape ? 3024 : 4032,
  };
}

test('1組を比べる：上下・左右の傾きと焦点距離。光の向きは比べない', () => {
  const r = Pairing.compare(photo('bg'), photo('d', { pitch: -7, roll: 1 }));
  assert.equal(r.overall, 'ok');
  assert.deepEqual(plain(r.items.map((x) => x.key)), ['pitch', 'roll', 'focal']);
  assert.ok(Math.abs(r.score - (2 / 5 + 1 / 3)) < 0.01, r.score);
  assert.equal(r.missing, false);
  assert.equal(r.turned, false);
  assert.equal(Pairing.compare(photo('bg'), photo('d', { focal35: 52 })).overall, 'retake');
  assert.equal(Pairing.compare(photo('bg'), photo('d', { pitch: -12 })).overall, 'fix');
});

test('撮影情報が足りないときは、比べられた項目だけで決める', () => {
  const doll = photo('d');
  doll.info.accel = null;
  const r = Pairing.compare(photo('bg'), doll);
  assert.equal(r.overall, 'ok');
  assert.equal(r.missing, true);
  const none = { id: 'x', info: {}, width: null, height: null };
  assert.equal(Pairing.compare(photo('bg'), none).overall, 'unknown');
});

test('合う順に並べる：持ち方 → 撮る順 → 段階 → 比べられない項目 → ずれの合計', () => {
  const bg = photo('bg', { minutes: 0 });
  const dolls = [
    photo('retake', { pitch: -20, minutes: 30 }),
    photo('fix', { pitch: -12, minutes: 30 }),
    photo('ok-far', { pitch: -8, minutes: 30 }),
    photo('ok-near', { pitch: -5.5, minutes: 30 }),
    photo('turned', { landscape: true, minutes: 30 }),
    photo('early', { minutes: -60 }),
    Object.assign(photo('missing', { minutes: 30 }), { info: { ...photo('m').info, accel: null, time: T0 + 1800000 } }),
  ];
  const order = Pairing.rank(bg, dolls, { role: 'background' }).map((r) => r.photo.id);
  assert.deepEqual(order, ['ok-near', 'ok-far', 'missing', 'fix', 'retake', 'early', 'turned']);
  // ドール写真から背景を選ぶとき：背景より前に撮ったドール写真なので、あとで撮った背景を後ろに回す
  const doll = photo('d', { minutes: 30 });
  const bgs = [photo('later', { minutes: 60 }), photo('earlier', { pitch: -9, minutes: 0 })];
  assert.deepEqual(Pairing.rank(doll, bgs, { role: 'doll' }).map((r) => r.photo.id), ['earlier', 'later']);
  // ドール → 背景の順で撮ったとき
  assert.deepEqual(Pairing.rank(doll, bgs, { role: 'doll', order: 'doll-first' }).map((r) => r.photo.id), ['later', 'earlier']);
});

test('続けて撮った写真をまとまりにする（10分以内）', () => {
  const ps = [photo('c', { minutes: 25 }), photo('a', { minutes: 0 }), photo('b', { minutes: 9 }), photo('d', { minutes: 36 }), photo('n', { time: false })];
  assert.deepEqual(plain(Pairing.groups(ps).map((g) => g.map((p) => p.id))), [['a', 'b'], ['c'], ['d'], ['n']]);
});

test('縦長か横長か', () => {
  assert.equal(Pairing.portrait(photo('a')), true);
  assert.equal(Pairing.portrait(photo('a', { landscape: true })), false);
  assert.equal(Pairing.portrait({ info: { orientation: 6 }, width: null, height: null }), true);
  assert.equal(Pairing.portrait({ info: {}, width: null, height: null }), null);
});

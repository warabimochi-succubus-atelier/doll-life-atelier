// 撮影セットの値のまとめ（js/shot.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');
const { jpeg, photo } = require('./fixtures');

const { Shot, Exif } = load();
const info = (options) => Exif.shooting(Exif.parse(jpeg(photo(options)).buffer).tags);
const empty = Exif.shooting({});
const size = { width: 3024, height: 4032 };

test('撮影情報がそろった写真：補う項目はない', () => {
  const r = Shot.resolve({ info: info(), ...size });
  assert.deepEqual(plain(r.missing), []);
  near(r.f, 3028.4, 0.1);
  near(r.pitch, 0, 1e-6); near(r.roll, 0, 1e-6);
  assert.ok(r.sunElevation > 77 && r.sunElevation < 79);
  near(r.sunDirection, 55, 1); // 方位 178° − カメラの向き 123.4°
});

test('位置情報をオフにした写真：地域と太陽の向きだけを補う', () => {
  const set = { info: info({ gps: false }), ...size };
  const before = Shot.resolve(set);
  assert.deepEqual(plain(before.missing), ['region', 'sunDirection']);
  assert.deepEqual([before.sunElevation, before.sunDirection], [null, null]);
  const after = Shot.resolve({ ...set, manual: { region: 'osaka', sunDirection: -45 } });
  assert.ok(after.sunElevation > 77 && after.sunElevation < 80);
  assert.equal(after.sunDirection, -45);
});

test('撮影情報のない写真：すべて補える', () => {
  const r = Shot.resolve({ info: empty, ...size });
  assert.deepEqual(plain(r.missing), ['focal35', 'pitch', 'time', 'region', 'sunDirection']);
  for (const k of ['focal35', 'f', 'fieldOfView', 'pitch', 'roll', 'sunElevation', 'sunDirection']) assert.equal(r[k], null, k);
  const m = Shot.resolve({ info: empty, ...size, manual: { focal35: 52, pitch: -10, time: Date.UTC(2024, 5, 21, 3), region: 'tokyo', sunDirection: 0 } });
  near(m.f, 6056.9, 0.1);
  assert.deepEqual([m.pitch, m.sunDirection], [-10, 0]);
  assert.ok(m.sunElevation > 70);
});

test('撮影情報にある値は、手で補った値より優先する', () => {
  const r = Shot.resolve({ info: info(), ...size, manual: { focal35: 52, pitch: -40, sunDirection: 180 } });
  assert.equal(r.focal35, 26);
  near(r.pitch, 0, 1e-6);
  near(r.sunDirection, 55, 1);
});

test('切り取ったかもしれない写真：縦横比が 4:3 でない', () => {
  for (const [w, h] of [[3024, 4032], [4032, 3024], [4284, 5712]]) assert.equal(Shot.maybeCropped(w, h), false);
  for (const [w, h] of [[3024, 3024], [4032, 2268], [3000, 4032 - 100]]) assert.equal(Shot.maybeCropped(w, h), true);
});

test('名前は撮影日時から付ける', () => {
  assert.equal(Shot.defaultName(info()), '2024年6月21日 12:00');
  assert.equal(Shot.defaultName(empty), null);
});

test('数値の入力', () => {
  assert.equal(Shot.parseNumber('１２０．５', [1, 500]), 120.5);
  for (const s of ['', 'a', '0', '501', '-3']) assert.equal(Shot.parseNumber(s, [1, 500]), null, s);
});

test('立って撮るときのカメラの高さを設定してあれば、新しい背景の値と「立って撮った」の値にする', () => {
  assert.deepEqual(plain(Shot.firstCamera(null)), { cameraHeight: 145, cameraChosen: false });
  assert.deepEqual(plain(Shot.firstCamera(138)), { cameraHeight: 138, cameraChosen: true });
  assert.deepEqual(plain(Shot.cameraOptions(138).map((o) => o.value)), ['', '138', '70', '40', '15', 'custom']);
  assert.equal(Shot.cameraOptions(null)[1].value, '145');
  assert.equal(Shot.cameraValue({ cameraHeight: 138, cameraChosen: true }, 138), '138');
  assert.equal(Shot.cameraValue({ cameraHeight: 145, cameraChosen: true }, 138), 'custom'); // 設定を変えても、前の背景の値は変えない
  assert.equal(Shot.cameraValue({ cameraHeight: 145, cameraChosen: false }, 138), '');
});

test('カメラの高さを選んだか：前の版の撮影セットは、初めの値のままなら選んでいないとみなす', () => {
  assert.equal(Shot.cameraUnset({ cameraHeight: 145, cameraChosen: false }), true);
  assert.equal(Shot.cameraUnset({ cameraHeight: 145 }), true);
  assert.equal(Shot.cameraUnset({ cameraHeight: 145, cameraChosen: true }), false);
  assert.equal(Shot.cameraUnset({ cameraHeight: 15 }), false);
});

test('坂を、奥と右に分ける・まとめる', () => {
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ${b}`);
  assert.deepEqual(plain(Shot.slopeParts(null)), { forward: 0, right: 0 });
  // 奥だけの坂は、前の版と同じ形（向き 0、下りは角度がマイナス）
  assert.deepEqual(plain(Shot.slopeFrom({ forward: -5, right: 0 })), { angle: -5, direction: 0 });
  for (const [forward, right] of [[0, -6], [4, 3], [-4, 3], [-8, -2]]) {
    const back = Shot.slopeParts(Shot.slopeFrom({ forward, right }));
    close(back.forward, forward); close(back.right, right);
  }
  // 道の線から求めた坂に横の傾きを足しても、ます目は道に沿わせたままにする
  assert.equal(Shot.slopeFrom({ forward: 5, right: 2 }, { angle: 6, direction: 10 }).along, 10);
  assert.equal(Shot.slopeFrom({ forward: 5, right: 3 }, Shot.slopeFrom({ forward: 5, right: 2 }, { angle: 6, direction: 10 })).along, 10);
});

test('坂の言い方', () => {
  assert.equal(Shot.slopeSay({ angle: 5, direction: 0 }), '上り坂 5.0°');
  assert.equal(Shot.slopeSay({ angle: 6, direction: 10 }), '上り坂 6.0°'); // 道の線から求めた坂
  assert.equal(Shot.slopeSay(Shot.slopeFrom({ forward: 0, right: -6 })), '坂（右へ下り 6.0°）');
  assert.equal(Shot.slopeSay(Shot.slopeFrom({ forward: 3, right: -6 })), '坂（奥へ上り 3.0°、右へ下り 6.0°）');
});

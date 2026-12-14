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

test('カメラの高さを選んだか：前の版の撮影セットは、初めの値のままなら選んでいないとみなす', () => {
  assert.equal(Shot.cameraUnset({ cameraHeight: 145, cameraChosen: false }), true);
  assert.equal(Shot.cameraUnset({ cameraHeight: 145 }), true);
  assert.equal(Shot.cameraUnset({ cameraHeight: 145, cameraChosen: true }), false);
  assert.equal(Shot.cameraUnset({ cameraHeight: 15 }), false);
});

test('ピントから試算した高さ：距離 × sin（見下ろす角度）。地平線より上や、情報がないときは null', () => {
  const a = 24 * Math.PI / 180, accel = [0, -Math.cos(a), -Math.sin(a)], focusRange = [1, 1.5];
  const at = (options) => Shot.focusHeight({ info: info({ accel, focusRange, subjectArea: [2016, 1512], ...options }), ...size });
  const [low, high] = at({}); // 写真の中央なので、見下ろす角度はカメラの傾きと同じ
  near(low, 40.67, 0.01); near(high, 61.01, 0.01);
  assert.equal(at({ accel: [0, -1, 0] }), null);
  assert.equal(at({ focusRange: null }), null);
  assert.equal(at({ subjectArea: null }), null);
  assert.equal(Shot.focusHeight({ info: empty, ...size }), null);
});

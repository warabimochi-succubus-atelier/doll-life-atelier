// 撮影情報の照合（js/match.js）とアプリの定数
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const { Match, APP_INFO, APP_VERSION } = load();

test('上下の傾き：背景 2°下向き、ドール 12°下向き → 見下ろしすぎ（差 10°）', () => {
  const r = Match.pitch(-2, -12);
  assert.equal(r.level, 'retake');
  assert.equal(r.message, 'ドールを見下ろしすぎています（差 10°）');
  assert.match(Match.pitch(-12, -2).message, /足りません/);
});

test('段階の境目', () => {
  const levels = (fn, xs) => xs.map((x) => fn(0, x).level);
  assert.deepEqual(levels(Match.pitch, [4.9, -5, 9.9, -10]), ['ok', 'fix', 'fix', 'retake']);
  assert.deepEqual(levels(Match.roll, [2.9, -3, 14.9, -15]), ['ok', 'fix', 'fix', 'retake']);
  assert.deepEqual([28, 30, 38, 39].map((x) => Match.focal(26, x).level), ['ok', 'fix', 'fix', 'retake']);
  // 表示（0.1° 単位）と判定がくい違わない
  assert.equal(Match.pitch(-2.2, -12.2).level, 'retake');
  // −179° と 179° の差は 2°
  assert.equal(Match.roll(-179, 179).level, 'ok');
});

test('焦点距離：背景 26mm、ドール 52mm', () => {
  const r = Match.focal(26, 52);
  assert.equal(r.level, 'retake');
  assert.equal(r.message, '背景は1倍（26mm）、ドールは2倍（52mm）で撮っています');
  assert.deepEqual([13, 24, 26, 77, 39].map(Match.zoomLabel), ['0.5倍', '1倍', '1倍', '3倍', '1.5倍']);
});

test('足元を決めた後は、カメラの傾きではなく見下ろす角度で比べる', () => {
  const bg = { pitch: -2, roll: 0, focal35: 26 }, doll = { pitch: -2, roll: 0, focal35: 26 };
  assert.equal(Match.compare(bg, doll).overall, 'ok');
  const r = Match.compare({ ...bg, lookDown: 30 }, { ...doll, lookDown: 2 });
  assert.equal(r.overall, 'retake');
  assert.equal(r.items[0].key, 'lookDown');
  assert.match(r.items[0].message, /足りません/);
  assert.match(Match.lookDown(2, 30).message, /見下ろしすぎ/);
});

test('情報が足りない項目は unknown。全体は、比べられた項目のいちばん悪い段階', () => {
  const r = Match.compare({ pitch: -2, roll: null, focal35: 26 }, { pitch: -8, roll: 0, focal35: undefined });
  assert.deepEqual(plain(r.items.map((x) => x.level)), ['fix', 'unknown', 'unknown']);
  assert.equal(r.overall, 'fix');
  assert.equal(Match.compare({}, {}).overall, 'unknown');
  assert.deepEqual(['ok', 'fix', 'retake', 'unknown'].map((l) => Match.LEVELS[l]), ['よく合う', '少しずれる', '合わない', '比べられない']);
});

test('アプリの名前と版', () => {
  assert.ok(APP_INFO.name && APP_INFO.shortName);
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
});

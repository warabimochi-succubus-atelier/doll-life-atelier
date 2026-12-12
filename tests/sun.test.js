// 太陽の位置（js/sun.js）。期待値は、天文計算の教科書の例題と、春分・夏至・冬至に成り立つ関係から取る
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Sun } = load();

test('赤緯と均時差：Meeus "Astronomical Algorithms" の例題（1992-10-13 0時）', () => {
  const s = Sun.solar(Date.UTC(1992, 9, 13));
  near(s.declination, -7.785, 0.01, '赤緯');
  near(s.equationOfTime, 13.71, 0.05, '均時差');
});

test('夏至・冬至・春分の赤緯', () => {
  near(Sun.solar(Date.UTC(2024, 5, 20, 20, 51)).declination, 23.44, 0.01);
  near(Sun.solar(Date.UTC(2024, 11, 21, 9, 20)).declination, -23.44, 0.01);
  near(Sun.solar(Date.UTC(2024, 2, 20, 3, 6)).declination, 0, 0.01);
});

test('東経135°・北緯35° の南中：高度 = 90° − 緯度 + 赤緯、方位 = 真南', () => {
  for (const [month, day, declination] of [[2, 20, 0], [5, 21, 23.44], [11, 21, -23.44]]) {
    // 均時差の分だけ正午からずれた時刻に南中する
    const noon = Date.UTC(2024, month, day, 3);
    const p = Sun.position(noon - Sun.solar(noon).equationOfTime * 60000, 35, 135);
    near(p.elevation, 55 + declination, 0.05, '高度');
    near(p.azimuth, 180, 0.2, '方位');
  }
});

test('午前は東、午後は西。春分の日の出は真東、日の入りは真西', () => {
  const day = Date.UTC(2024, 2, 20), eot = Sun.solar(day).equationOfTime * 60000, hour = 3600000;
  const rise = Sun.position(day - 3 * hour - eot, 35, 135), set = Sun.position(day + 9 * hour - eot, 35, 135);
  near(rise.elevation, 0, 0.2); near(rise.azimuth, 90, 0.2);
  near(set.elevation, 0, 0.2); near(set.azimuth, 270, 0.2);
  assert.ok(Sun.position(day + 15 * hour, 35, 135).elevation < -50, '真夜中は地平線の下');
});

test('南半球では北に南中する', () => {
  const t = Date.UTC(2024, 5, 21, 3);
  const p = Sun.position(t - Sun.solar(t).equationOfTime * 60000, -35, 135);
  near(p.elevation, 55 - 23.44, 0.05);
  near(Math.min(p.azimuth, 360 - p.azimuth), 0, 0.2);
});

test('カメラから見た向き', () => {
  assert.equal(Sun.relative(10, 350), 20);
  assert.equal(Sun.relative(350, 10), -20);
  assert.equal(Math.abs(Sun.relative(180, 0)), 180);
  const names = [[0, '正面（逆光）'], [-40, '左前方'], [90, '右横'], [140, '右後ろ'], [-140, '左後ろ'], [180, '真後ろ（順光）']];
  for (const [rel, name] of names) assert.equal(Sun.describe(rel), name);
});

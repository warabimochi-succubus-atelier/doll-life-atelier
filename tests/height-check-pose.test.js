// 検証ページ（prototypes/height-check/pose.js）の計算。向きを角度から作り、高さ・傾き・CSV を確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { near } = require('./load');

const file = 'prototypes/height-check/pose.js';
const ctx = vm.createContext({}); // document や window は渡さない
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), ctx, { filename: file });
const Pose = vm.runInContext('Pose', ctx);

// クォータニオンの積
const mul = (a, b) => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
const axis = (x, y, z, deg) => { const h = (deg * Math.PI) / 360, s = Math.sin(h); return { x: x * s, y: y * s, z: z * s, w: Math.cos(h) }; };
// 方位 yaw（y 軸まわり）→ 上下 pitch（x 軸。上向きが正）→ 左右 roll（z 軸。反時計回りが正）の順に回した向き
const orient = (yaw, pitch, roll) => mul(mul(axis(0, 1, 0, yaw), axis(1, 0, 0, pitch)), axis(0, 0, 1, roll));

test('水平に構えると、上下も左右も 0°', () => {
  const t = Pose.tilt({ x: 0, y: 0, z: 0, w: 1 });
  near(t.pitch, 0, 1e-9); near(t.roll, 0, 1e-9);
});

test('下に向けるとマイナス、右に傾ける（時計回り）とマイナス。方位によらない', () => {
  for (const yaw of [0, 37, -120, 180]) {
    for (const [pitch, roll] of [[-12.2, 0], [-30, -26.8], [20, 15], [-79, 40], [0, 170]]) {
      const t = Pose.tilt(orient(yaw, pitch, roll));
      near(t.pitch, pitch, 1e-6, `yaw ${yaw} の上下`);
      near(t.roll, roll, 1e-6, `yaw ${yaw} の左右`);
    }
  }
});

test('真下に近い向きでは、左右の傾きを求めない', () => {
  const t = Pose.tilt(orient(10, -85, 20));
  near(t.pitch, -85, 1e-6);
  assert.equal(t.roll, null);
});

test('長さが 1 でないクォータニオンも扱い、0 なら null', () => {
  const q = orient(0, -20, 5);
  const t = Pose.tilt({ x: q.x * 3, y: q.y * 3, z: q.z * 3, w: q.w * 3 });
  near(t.pitch, -20, 1e-6); near(t.roll, 5, 1e-6);
  assert.equal(Pose.tilt({ x: 0, y: 0, z: 0, w: 0 }), null);
});

test('1フレームの値：位置・傾き・トラッキングの状態', () => {
  const r = Pose.reading({ position: { x: 0.1, y: 2.234, z: -0.5 }, rotation: orient(0, -10, 0), trackingStatus: 'NORMAL', trackingReason: 'UNSPECIFIED' });
  near(r.y, 2.234, 1e-12);
  near(r.pitch, -10, 1e-6);
  assert.equal(r.status, 'NORMAL');
  assert.equal(r.reason, 'UNSPECIFIED');
  assert.equal(Pose.reading(null), null);
  assert.equal(Pose.reading({ position: { x: 0, y: NaN, z: 0 } }), null);
});

test('高さは、地面で0合わせしたときの y からの差に、そのときのレンズの高さを足したもの', () => {
  const ground = { y: 2.0, lensCm: 15 };
  near(Pose.height(2.0, ground), 15, 1e-9);
  near(Pose.height(2.55, ground), 70, 1e-9);
  near(Pose.height(1.95, ground), 10, 1e-9);
  assert.equal(Pose.height(2.5, null), null);
  assert.equal(Pose.height(2.5, { y: 2, lensCm: NaN }), null);
});

test('記録の間の移動：上下は上がるとプラス、水平は x と z の距離', () => {
  const m = Pose.movement({ x: 0, y: 2, z: 0 }, { x: 0.3, y: 1.8, z: -0.4 });
  near(m.vertical, -20, 1e-9);
  near(m.horizontal, 50, 1e-9);
  assert.equal(Pose.movement(null, { x: 0, y: 0, z: 0 }), null);
});

test('記録の CSV：実測との差と、前の記録からの移動', () => {
  const records = [
    { time: '2026-12-15T10:00:00.000Z', heightCm: 23.44, measuredCm: '22.5', pitch: -10.04, roll: 1.26, status: 'NORMAL', reason: '', x: 0.1, y: 2.0844, z: -0.5, startY: 2, groundY: 2, groundLensCm: 15, note: 'テーブル, 端' },
    { time: '2026-12-15T10:01:00.000Z', heightCm: null, measuredCm: '', pitch: -85, roll: null, status: 'LIMITED', reason: 'INITIALIZING', x: 0.4, y: 2.5844, z: -0.9, startY: 2, note: '"床"' },
  ];
  near(Pose.difference(records[0]), 0.94, 1e-9);
  assert.equal(Pose.difference(records[1]), null);
  const text = Pose.csv(records);
  assert.ok(text.startsWith('﻿番号,時刻,高さ(cm),実測(cm),差(cm)'));
  const lines = text.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0].split(',').length, Pose.COLUMNS.length);
  assert.equal(lines[1], '1,2026-12-15T10:00:00.000Z,23.4,22.5,0.9,-10.0,1.3,NORMAL,,0.1000,2.0844,-0.5000,2.0000,2.0000,15.0,,,,"テーブル, 端"');
  assert.equal(lines[2], '2,2026-12-15T10:01:00.000Z,,,,-85.0,,LIMITED,INITIALIZING,0.4000,2.5844,-0.9000,2.0000,,,50.0,50.0,,"""床"""');
});

test('経過の CSV：時刻は秒、出来事の行も入る', () => {
  const text = Pose.traceCsv([
    { t: 0, event: '起動', x: 0, y: 2, z: 0, pitch: 0, roll: 0, status: 'LIMITED', reason: 'INITIALIZING' },
    { t: 1234, x: 0.01, y: 2.1, z: 0, pitch: -3.21, roll: null, status: 'NORMAL', reason: 'UNSPECIFIED' },
  ]);
  const lines = text.slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], Pose.TRACE_COLUMNS.join(','));
  assert.equal(lines[1], '0.00,起動,0.0000,2.0000,0.0000,0.0,0.0,LIMITED,INITIALIZING');
  assert.equal(lines[2], '1.23,,0.0100,2.1000,0.0000,-3.2,,NORMAL,UNSPECIFIED');
});

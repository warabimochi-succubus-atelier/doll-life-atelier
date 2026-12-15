// カメラの位置と向き（8th Wall の reality.position / reality.rotation）から、高さ・傾きを求める計算と、CSV の組み立て。
// 画面（DOM）には依存させない（tests/height-check-pose.test.js で確かめる）。
//
// 座標の前提（8th Wall のドキュメントには明記がなく、実機で確かめる項目）
// - 右手系（configure の leftHandedAxes の既定が false）、y が上、カメラは −Z の向きを見て、画面の上が +Y
// - scale: 'absolute' でも、起動時のカメラは y = 2.0 m（updateCameraProjectionMatrix の origin の初期値）に置かれる
//   （iPhone 16 Plus で確認。2026年12月）。地面は y = 0 ではないので、地面で「0合わせ」をして、そこからの差で高さを出す
//   高さ = (y − 地面で合わせたときの y) × 100 + 合わせたときのレンズの高さ（cm）
//   これが正しいのは、縮尺が本当にメートルのときだけ。実測と比べて確かめる
// 傾きの符号は SPECIFICATION.md の「傾きの読み方」と同じにする
// - 上下：マイナスが下向き
// - 左右：撮影者から見て右に傾ける（時計回り・右側が下がる）とマイナス。±80° を超えて上下を向くときは求めない
const Pose = (() => {
  const DEG = 180 / Math.PI;

  // クォータニオン q（{x, y, z, w}）でベクトル v を回す
  function rotate(q, v) {
    const { x, y, z, w } = q;
    // t = 2 (q.xyz × v)、v' = v + w t + q.xyz × t
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [
      v[0] + w * tx + (y * tz - z * ty),
      v[1] + w * ty + (z * tx - x * tz),
      v[2] + w * tz + (x * ty - y * tx),
    ];
  }

  function normalize(q) {
    const n = Math.hypot(q.x, q.y, q.z, q.w);
    if (!(n > 0)) return null;
    return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
  }

  // 上下の傾き（度）と左右の傾き（度。真上・真下に近いときは null）
  function tilt(rotation) {
    const q = rotation && normalize(rotation);
    if (!q) return null;
    const forward = rotate(q, [0, 0, -1]);
    const right = rotate(q, [1, 0, 0]);
    const up = rotate(q, [0, 1, 0]);
    const pitch = Math.asin(Math.max(-1, Math.min(1, forward[1]))) * DEG;
    // 右の向きの y は cos(上下) sin(左右)、上の向きの y は cos(上下) cos(左右)
    const roll = Math.abs(pitch) > 80 ? null : Math.atan2(right[1], up[1]) * DEG;
    return { pitch, roll };
  }

  // 1フレーム分の値。position はメートル
  function reading(reality) {
    if (!reality || !reality.position) return null;
    const { x, y, z } = reality.position;
    if (![x, y, z].every(Number.isFinite)) return null;
    const t = tilt(reality.rotation);
    return {
      x, y, z,
      pitch: t ? t.pitch : null,
      roll: t ? t.roll : null,
      status: reality.trackingStatus || '',
      reason: reality.trackingReason || '',
    };
  }

  // 地面で0合わせしたときの値（ground = {y: m, lensCm}）からの高さ（cm）。0合わせ前は null
  function height(y, ground) {
    if (!ground || !Number.isFinite(ground.y) || !Number.isFinite(ground.lensCm) || !Number.isFinite(y)) return null;
    return (y - ground.y) * 100 + ground.lensCm;
  }

  // 実測との差（cm）。実測か高さがなければ null
  function difference(record) {
    const m = parseFloat(record.measuredCm);
    return Number.isFinite(m) && Number.isFinite(record.heightCm) ? record.heightCm - m : null;
  }

  // 2つの記録の間の移動（cm）：上下（a から b へ上がるとプラス）と水平
  function movement(a, b) {
    if (!a || !b) return null;
    return { vertical: (b.y - a.y) * 100, horizontal: Math.hypot(b.x - a.x, b.z - a.z) * 100 };
  }

  const fixed = (v, digits) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(digits));
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // Excel で文字化けしないよう、先頭に BOM を付ける
  const table = (columns, rows) => '﻿' + [columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';

  const COLUMNS = ['番号', '時刻', '高さ(cm)', '実測(cm)', '差(cm)', '上下の傾き(度)', '左右の傾き(度)',
    'トラッキング', '理由', 'x(m)', 'y(m)', 'z(m)', '起動時のy(m)', '地面のy(m)', '0合わせのレンズの高さ(cm)',
    '前の記録から上下(cm)', '前の記録から水平(cm)', '動かし方', 'メモ'];

  // 記録の一覧を CSV にする。高さは0合わせしたときだけ入る
  function csv(records) {
    return table(COLUMNS, records.map((r, i) => {
      const m = i > 0 ? movement(records[i - 1], r) : null;
      return [
        i + 1, r.time, fixed(r.heightCm, 1), r.measuredCm ?? '', fixed(difference(r), 1),
        fixed(r.pitch, 1), fixed(r.roll, 1), r.status, r.reason,
        fixed(r.x, 4), fixed(r.y, 4), fixed(r.z, 4), fixed(r.startY, 4), fixed(r.groundY, 4), fixed(r.groundLensCm, 1),
        fixed(m && m.vertical, 1), fixed(m && m.horizontal, 1), r.motion ?? '', r.note ?? '',
      ];
    }));
  }

  const TRACE_COLUMNS = ['経過(秒)', '出来事', 'x(m)', 'y(m)', 'z(m)', '上下の傾き(度)', '左右の傾き(度)', 'トラッキング', '理由'];

  // 経過の記録（{t: 起動からのミリ秒, event?, x, y, z, ...}）を CSV にする
  function traceCsv(trace) {
    return table(TRACE_COLUMNS, trace.map((p) => [
      fixed(p.t / 1000, 2), p.event ?? '', fixed(p.x, 4), fixed(p.y, 4), fixed(p.z, 4),
      fixed(p.pitch, 1), fixed(p.roll, 1), p.status ?? '', p.reason ?? '',
    ]));
  }

  return { rotate, tilt, reading, height, difference, movement, csv, traceCsv, COLUMNS, TRACE_COLUMNS };
})();

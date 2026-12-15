// カメラの位置と向き（8th Wall の reality.position / reality.rotation）から、高さ・傾きを求める計算と、CSV の組み立て。
// 画面（DOM）には依存させない（tests/height-check-pose.test.js で確かめる）。
//
// 座標の前提（8th Wall のドキュメントには明記がなく、実機で確かめる項目）
// - 右手系（configure の leftHandedAxes の既定が false）、y が上、カメラは −Z の向きを見て、画面の上が +Y
// - scale: 'absolute' では単位がメートル。「y の位置はカメラの地面からの実際の高さによって決まる」とあるだけで、
//   地面が y=0 とは書かれていない。そこで y をそのまま高さとして表示し、生の値も記録して実測と比べる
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
      heightCm: y * 100,
      x, y, z,
      pitch: t ? t.pitch : null,
      roll: t ? t.roll : null,
      status: reality.trackingStatus || '',
      reason: reality.trackingReason || '',
    };
  }

  // 実測との差（cm）。実測が空なら null
  function difference(record) {
    const m = parseFloat(record.measuredCm);
    return Number.isFinite(m) && Number.isFinite(record.heightCm) ? record.heightCm - m : null;
  }

  const fixed = (v, digits) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(digits));
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const COLUMNS = ['番号', '時刻', '高さ(cm)', '実測(cm)', '差(cm)', '上下の傾き(度)', '左右の傾き(度)',
    'トラッキング', '理由', 'x(m)', 'y(m)', 'z(m)', '起動時のy(m)', 'メモ'];

  // 一覧を CSV にする（Excel で文字化けしないよう、先頭に BOM を付ける）
  function csv(records) {
    const rows = records.map((r, i) => [
      i + 1, r.time, fixed(r.heightCm, 1), r.measuredCm ?? '', fixed(difference(r), 1),
      fixed(r.pitch, 1), fixed(r.roll, 1), r.status, r.reason,
      fixed(r.x, 4), fixed(r.y, 4), fixed(r.z, 4), fixed(r.startY, 4), r.note ?? '',
    ]);
    return '﻿' + [COLUMNS, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  return { rotate, tilt, reading, difference, csv, COLUMNS };
})();

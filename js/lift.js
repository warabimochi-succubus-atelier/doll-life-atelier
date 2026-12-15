// 動きのセンサーから、iPhone を下ろした距離を求める（仕様書「カメラの高さ」の、確認中の方法）。画面（DOM）に依存しない
//
// samples：DeviceMotionEvent の値の並び { t（ミリ秒）, a（acceleration。重力を除いた加速度）, g（accelerationIncludingGravity） }。a・g は [x, y, z]（m/s²）
// iPhone と Android では a・g の符号がどちらも逆だが、重力の向き（g − a）に対する a の成分を使うので、結果は同じになる
const Lift = (() => {
  const LENS = 15; // iPhone を縦に持って地面に立てたときの、地面からレンズまでの高さ（cm。撮影セットの「地面に立てて撮った」と同じ）
  const QUIET = 0.35, QUIET_TIME = 500; // 手で持って止めているとみなす揺れの大きさ（m/s²）と、続ける時間（ミリ秒）
  const MOVING = 0.25, PAD = 0.15; // 動いているとみなす揺れの大きさと、その前後に足す時間（秒）
  const MAX_GAP = 120, MAX_TIME = 4; // 値の途切れの上限（ミリ秒）と、下ろす時間の上限（秒）。長いほど誤差がたまる
  const MAX_DRIFT = 0.3; // 下ろし終わりの速さが 0 にならないずれの上限（1秒あたり m/s）
  const MIN_DROP = 5, MAX_DROP = 250; // cm

  // 真下への加速度（m/s²）
  function downward({ a, g }) {
    const v = g.map((x, i) => x - a[i]), n = Math.hypot(...v);
    return n > 0 ? -(a[0] * v[0] + a[1] * v[1] + a[2] * v[2]) / n : 0;
  }

  // 最後の 0.5 秒間、止まっているか
  function quiet(samples) {
    const end = samples.at(-1)?.t, part = samples.filter((s) => s.t >= end - QUIET_TIME);
    return samples.length > 0 && end - samples[0].t >= QUIET_TIME && part.length >= 10 && part.every((s) => Math.hypot(...s.a) < QUIET);
  }

  // 下ろした距離（cm）とカメラの高さ（cm）。samples は、止まっている所から、地面に置いて止まるまで。
  // 戻り値は { ok: true, drop, height, time（秒） } か { ok: false, reason }
  //   gap … 値が途切れた / still … 動いていない / slow … 下ろすのに時間がかかりすぎた / shaky … 揺れや衝撃でずれが大きい
  //   up … 上に動いた / range … 距離が 5〜250cm に収まらない
  function measure(samples) {
    const n = samples.length;
    if (n < 20 || samples.some((s, i) => i && s.t - samples[i - 1].t > MAX_GAP)) return { ok: false, reason: 'gap' };
    const dt = (samples[n - 1].t - samples[0].t) / (n - 1) / 1000; // 届く時刻は揺れるので、間隔は一定とみなす
    const down = samples.map(downward), w = Math.max(1, Math.round(0.1 / dt));
    const moving = down.map((_, i) => { const p = down.slice(Math.max(0, i - w), i + w + 1); return Math.sqrt(p.reduce((s, v) => s + v * v, 0) / p.length) > MOVING; });
    const pad = Math.round(PAD / dt), from = Math.max(0, moving.indexOf(true) - pad), to = Math.min(n - 1, moving.lastIndexOf(true) + pad);
    if (!moving.includes(true)) return { ok: false, reason: 'still' };
    const time = (to - from) * dt;
    if (time > MAX_TIME) return { ok: false, reason: 'slow' };
    // 速さ。始めと終わりは止まっているので、終わりが 0 になるように、一定の割合でたまったずれを引く
    const v = [0];
    for (let i = from + 1; i <= to; i++) v.push(v.at(-1) + ((down[i - 1] + down[i]) / 2) * dt);
    const drift = v.at(-1) / time;
    if (Math.abs(drift) > MAX_DRIFT) return { ok: false, reason: 'shaky' };
    const drop = v.reduce((s, x, i) => s + (x - drift * i * dt), 0) * dt * 100;
    if (drop < -MIN_DROP) return { ok: false, reason: 'up' };
    return drop >= MIN_DROP && drop <= MAX_DROP ? { ok: true, drop, height: drop + LENS, time } : { ok: false, reason: 'range' };
  }

  // 何回か測った値の真ん中
  function median(values) {
    const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  return { quiet, measure, median, LENS };
})();

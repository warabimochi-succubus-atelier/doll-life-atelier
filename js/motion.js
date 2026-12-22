// 動画の雨・雪の動き：js/fall.js の並び（静止画と同じ種・同じ位置）を、seconds 秒でぴったり元に戻るように動かす。画面（DOM）に依存しない。
// t = 0 の位置は静止画と同じ。1粒ごとに「何度目の落下か」を数え、最後の落下の次が最初の落下になるので、継ぎ目がない
const Motion = (() => {
  const SHUTTER = 1 / 60; // 雨の筋は、この秒数の間に落ちた長さとみなす（長い筋ほど速い）
  const SNOW = { far: 0.1, mid: 0.24, near: 0.6 }; // 雪の速さ（1秒に落ちる長さ。写真の高さに対する割合）
  const SWAY = { far: 0.004, mid: 0.012, near: 0.03 }; // 雪の横揺れの幅（写真の高さに対する割合）
  const SNOW_ANGLE = 60; // 向き 100 での傾き（js/fall.js の ANGLE.snow と同じ値）
  const FADE = 0.5, SPLASH = 0.35; // 雪の粒を出し入れする秒数、しぶき1回の秒数
  const mod = (a, b) => ((a % b) + b) % b;
  const smooth = (t) => { const v = Math.min(1, Math.max(0, t)); return v * v * (3 - 2 * v); };
  const rand = (seed, i, m) => Fall.random((seed + Math.imul(i + 1, 0x9e3779b1) + Math.imul(m, 0x85ebca6b)) | 0)();

  // 上から下まで落ちることを、全体で整数回くり返す動き。y は [top, top + span) を回り、落ちるたびに横の位置を変える
  function falls({ x, y, slope, speed, seconds, top, span, left, wide, seed, i }) {
    const n = Math.max(1, Math.round((speed * seconds) / span)), q0 = (y - top) / span;
    return (t) => {
      const q = q0 + (n * t) / seconds, m = Math.floor(q), yy = top + (q - m) * span, k = m % n;
      const from = k ? left + rand(seed, i, k) * wide : x;
      return { x: left + mod(from - left + slope * (yy - y), wide), y: yy };
    };
  }

  // 雨の筋。戻り値：(t) => [{ x, y, dx, dy, w, a }]
  function rain(name, size, v, seed, seconds, rate = 1) {
    const list = Fall.streaks(name, size, v, seed).map((s, i) => ({
      s, at: falls({ x: s.x, y: s.y, slope: s.dx / s.dy, speed: (s.dy / SHUTTER) * rate, seconds, top: -s.dy, span: size.height + s.dy, left: -Math.max(0, s.dx), wide: size.width + Math.abs(s.dx), seed, i }),
    }));
    return (t) => list.map(({ s, at }) => ({ ...s, ...at(t) }));
  }

  // 雪の粒。戻り値：(t) => [{ x, y, r, long, angle, a }]。遠い粒と中ほどの粒はゆっくりで、整数回にそろえると速さが一律になってしまうので、
  // 速さはそのままにし、粒ごとに違う時に、薄くして出発の位置へ戻す。近い粒は大きく、消えると目立つので、整数回にそろえる
  function snow(name, size, v, seed, seconds, rate = 1) {
    const H = size.height, r = Fall.random(seed + 611953 + Object.keys(SNOW).indexOf(name) * 7919), m = Fall.FLAKES[name].r * Math.max(size.width, H) * 3;
    const base = (v.rainAngle / 100) * SNOW_ANGLE * (Math.PI / 180), wide = size.width + m * 2, span = H + m * 2;
    const list = Fall.flakes(name, size, v, seed).map((f, i) => {
      const [rs, rp, rc, rq] = [r(), r(), r(), r()], angle = base + (f.angle - base) * 0.5, speed = SNOW[name] * H * (0.65 + rs * 0.7) * rate;
      const cycles = Math.max(1, Math.round(seconds / (2 + rc * 2.5))), p = rq * Math.PI * 2, wave = SWAY[name] * H * (0.4 + rs * 0.8);
      const sway = (t) => (Math.sin((2 * Math.PI * cycles * t) / seconds + p) - Math.sin(p)) * wave;
      if (name === 'near') {
        const at = falls({ x: f.x, y: f.y, slope: Math.tan(angle), speed: speed * Math.cos(angle), seconds, top: -m, span, left: -m, wide, seed, i });
        return (t) => { const q = at(t); return { ...f, x: q.x + sway(t), y: q.y }; };
      }
      const phase = (0.1 + rp * 0.8) * seconds, vx = speed * Math.sin(angle), vy = speed * Math.cos(angle);
      return (t) => {
        const u = mod(t + phase, seconds), d = u - phase;
        return { ...f, x: mod(f.x + vx * d + m, wide) - m + sway(t), y: mod(f.y + vy * d + m, span) - m, a: f.a * smooth(Math.min(u, seconds - u) / FADE) };
      };
    });
    return (t) => list.map((at) => at(t));
  }

  // 地面のしぶき。戻り値：(t) => [{ x, y, s, a, p（1回の中の進み。0〜1）, drops }]
  function splashes(size, foot, tall, v, seed, seconds) {
    const n = Math.max(1, Math.round(seconds / SPLASH)), sets = Array.from({ length: n }, (_, m) => Fall.splashes(size, foot, tall, v, seed + m * 15485863));
    const count = Math.max(...sets.map((s) => s.length)), r = Fall.random(seed + 32452843), phase = Array.from({ length: count }, () => r());
    return (t) => phase.flatMap((p0, i) => {
      const q = (n * t) / seconds + p0, m = Math.floor(q), s = sets[m % n][i];
      return s ? [{ ...s, p: q - m }] : [];
    });
  }

  return { rain, snow, splashes };
})();

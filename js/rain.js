// 雨（演出）の計算：降る雨の筋・地面のしぶき・遠くのかすみを決める。画面（DOM）に依存しない。描画は js/layers.js。
// 位置と大きさは背景の画素で決め、乱数の種はドール写真の id から作るので、見本と書き出しで同じ所に同じ雨が降る（SPECIFICATION.md「雨の演出」）
const Rain = (() => {
  // 筋の層。n：雨の強さ 100 での数、len・w：長さと太さ（背景の長辺に対する割合）、a：濃さ、soft：縁をぼかすか。
  // far はドールの後ろ、mid と near はドールの前に描く。近い層ほど長く、太くする
  const LAYERS = {
    far: { n: 3600, len: 0.02, w: 0.00085, a: 0.28, soft: false },
    mid: { n: 1000, len: 0.055, w: 0.0014, a: 0.36, soft: false },
    near: { n: 60, len: 0.16, w: 0.0036, a: 0.26, soft: true },
  };
  const ANGLE = 35; // 雨の向き 100 での傾き（度。プラスで、落ちながら右へ流れる）
  const HAZE = 0.5; // 雨の強さ 100 での、地平線の辺りのかすみの濃さ
  const SPLASH = 160; // 雨の強さ 100 での、しぶきの数
  const NONE = { rain: 0, rainAngle: 20 };

  // 仕上げのうち、雨の値だけ（「初めの値に戻す」で残すため）
  const pick = (v) => ({ rain: v.rain ?? 0, rainAngle: v.rainAngle ?? NONE.rainAngle });
  const active = (v) => Boolean(v && v.rain > 0);

  // 種から順に取る 0〜1 の乱数
  const random = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // 層 name の筋の並び。[{ x, y（上の端）, dx, dy, w（太さ）, a（濃さ） }]（背景の画素）。size は背景の大きさ、v は仕上げの値（pick の形）。
  // 1本に使う乱数の数を決めてあるので、強さを上げると前の雨に筋が加わり、向きを変えると同じ雨が傾く
  function streaks(name, size, v, seed) {
    const l = LAYERS[name], long = Math.max(size.width, size.height), r = random(seed + Object.keys(LAYERS).indexOf(name) * 7919), out = [];
    const base = (v.rainAngle / 100) * ANGLE * (Math.PI / 180), n = Math.round(l.n * (v.rain / 100) * ((size.width * size.height) / (long * long * 0.75)));
    for (let i = 0; i < n; i++) {
      const [rx, ry, rl, ra, rw, rt] = [r(), r(), r(), r(), r(), r()];
      const len = l.len * long * (0.6 + rl * 0.8), angle = base + (rt - 0.5) * 0.05;
      const dx = Math.sin(angle) * len, dy = Math.cos(angle) * len;
      out.push({ x: rx * (size.width + Math.abs(dx)) - Math.max(0, dx), y: ry * (size.height + dy) - dy, dx, dy, w: l.w * long * (0.7 + rw * 0.6), a: l.a * (0.5 + ra * 0.7) });
    }
    return out;
  }

  // 足元の周りの地面に当たるしぶき。[{ x, y, s（大きさ）, a, drops: [{ x, y, r }] }]（背景の画素）。
  // どこが地面かは分からないので、確かに地面と言える足元の周りだけに描く。foot は足元、tall は画面上のドールの高さ。奥（上）ほど小さく、弱くする
  function splashes(size, foot, tall, v, seed) {
    const r = random(seed + 104729), out = [], n = Math.round(SPLASH * (v.rain / 100));
    for (let i = 0; i < n; i++) {
      const t = r() * Math.PI * 2, d = Math.sqrt(r()), k = r(), a = r(), around = [0, 1, 2].map(() => ({ x: r() - 0.5, y: r() }));
      const x = foot.x + Math.cos(t) * d * tall * 1.1, y = foot.y + Math.sin(t) * d * tall * 0.24, s = tall * (0.008 + k * 0.012) * (1 + Math.sin(t) * d * 0.3);
      if (x < 0 || y < 0 || x > size.width || y > size.height) continue;
      out.push({ x, y, s, a: (0.35 + a * 0.35) * (1 - d * d * 0.8), drops: around.map((p) => ({ x: x + p.x * s * 1.6, y: y - p.y * s * 1.4, r: s * 0.1 })) });
    }
    return out;
  }

  // かすみの濃さ。背景の上から下への [位置（0〜1）, 濃さ（0〜1）]。horizon は地平線の高さ（0〜1）。遠い（地平線に近い）ほど濃く、手前の地面にはかけない
  function haze(v, horizon) {
    const h = Math.min(0.95, Math.max(0.05, horizon)), a = HAZE * (v.rain / 100);
    return [[0, a * 0.7], [h, a], [Math.min(1, h + 0.35), 0]];
  }

  return { LAYERS, NONE, pick, active, streaks, splashes, haze };
})();

// 窓ガラス（演出）の計算：ガラスの曇り・水滴・水滴の流れた跡。画面（DOM）に依存しない。描画は js/layers.js（動画では js/video-fx.js が同じ式を GPU で描く）。
// 水滴の位置と大きさは背景の画素で決め、乱数の種はドール写真の id から作るので、見本と書き出しで同じ所に同じ水滴が付く（SPECIFICATION.md「曇りガラス」）
const Glass = (() => {
  const REF = 1200; // 大きさの基準にする、背景の長辺。下の長さは、この長辺での画素
  const BLUR = 18, CURVE = 1.4; // 曇り 100 でのぼかしの標準偏差と、効き方（弱い所を細かく選べるように、曇りの 1.4 乗に比例させる）
  const VEIL = 0.36; // 曇り 100 で重ねる白さ
  const RUNS = 44, DROPS = 2800; // 水滴の量 100 での、流れた水滴・付いた水滴の数
  const REACH = 60; // 水滴の中に映る景色の広さ（中心からの長さ）
  // glass：'none'・'in'（ドールは窓の内側。背景だけがガラス越し）・'out'（ドールも窓の外）、fog：曇り、drops：水滴の量、glassSeed：水滴の位置
  const NONE = { glass: 'none', fog: 50, drops: 50, glassSeed: 0 };

  // 仕上げのうち、窓ガラスの値だけ（「初めの値に戻す」で残すため）
  const pick = (v) => Object.fromEntries(Object.keys(NONE).map((k) => [k, v[k] ?? NONE[k]]));
  const active = (v) => Boolean(v && (v.glass === 'in' || v.glass === 'out'));

  // ぼかしの標準偏差（背景の画素）と、重ねる白さ（0〜1）
  const blurOf = (size, v) => (BLUR * (v.fog / 100) ** CURVE * Math.max(size.width, size.height)) / REF;
  const veilOf = (v) => VEIL * (v.fog / 100);

  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // 水滴の並び（背景の画素）。runs：流れた水滴 [{ x, y（今の位置）, r, length（流れた跡の長さ）, phase, beads: [{ t（跡の中の位置 0〜1）, dx, r }] }]、
  // drops：付いた水滴 [{ x, y, r, tall（縦の伸び）, phase（形のゆがみ） }]。1つに使う乱数の数を決めてあるので、量を増やすと今の水滴に加わる
  function drops(size, v, seed) {
    const long = Math.max(size.width, size.height), s = long / REF, area = (size.width * size.height) / (long * long * 0.75), amount = (v.drops / 100) * area;
    const a = Fall.random(seed + 700001), b = Fall.random(seed + 800011), runs = [], out = [];
    for (let i = 0; i < Math.round(RUNS * amount); i++) {
      const [rx, ry, rr, rl, rp] = [a(), a(), a(), a(), a()], r = (8 + rr * 10) * s;
      const beads = Array.from({ length: 6 }, () => ({ t: a(), dx: (a() - 0.5) * r, r: (1.5 + a() * 3) * s }));
      runs.push({ x: rx * size.width, y: (0.1 + ry * 0.88) * size.height, r, length: (0.08 + rl * 0.4) * size.height, phase: rp * 6, beads });
    }
    for (let i = 0; i < Math.round(DROPS * amount); i++) {
      const [rx, ry, rr, rt, rp] = [b(), b(), b(), b(), b()];
      out.push({ x: rx * size.width, y: ry * size.height, r: (1 + rr ** 5 * 11) * s, tall: 1.05 + rt * 0.25, phase: rp * 6 });
    }
    return { runs, drops: out };
  }
  // 流れた跡の、下から t（背景の画素）上がった所の x。まっすぐでなく、ゆるく曲がる
  const wander = (run, t, s) => run.x + (Math.sin(t / (37 * s) + run.phase) - Math.sin(run.phase)) * 4 * s;

  // out（曇ったガラス越しの景色。RGBA。width × height）に、水滴と流れた跡を描く（書き換える）。sharp は同じ大きさの、ガラスのない景色。
  // 水滴はレンズになって、逆さに縮んだ景色を見せる。流れた跡は曇りがとれて、景色が見える
  function apply(out, sharp, width, height, size, v, seed) {
    const k = width / size.width, s = Math.max(size.width, size.height) / REF, { runs, drops: small } = drops(size, v, seed), reach = REACH * s * k;
    const clear = v.fog / 100; // 曇っていないガラスでは、跡は見えない
    const drop = (cx, cy, r, tall, phase) => {
      if (r < 0.6) return;
      const ry = r * tall, wide = reach + r * 7;
      for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(height - 1, cy + ry); y++) {
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(width - 1, cx + r); x++) {
          const u = (x - cx) / r, w = (y - cy) / ry, d = Math.hypot(u, w) * (1 + 0.07 * Math.sin(3 * Math.atan2(w, u) + phase));
          if (d >= 1) continue;
          const bend = (d * d * 0.6 + 0.4) * wide;
          const qx = Math.min(width - 1, Math.max(0, Math.round(cx - u * bend))), qy = Math.min(height - 1, Math.max(0, Math.round(cy - w * bend)));
          const from = (qy * width + qx) * 4, to = (y * width + x) * 4;
          // 上の縁は暗く、左上に光の点を置く
          const edge = 1 - 0.45 * smooth(0.72, 1, d) * (w < 0.2 ? 1 : 0.35), light = 70 * (1 - smooth(0, 0.32, Math.hypot(u + 0.35, w + 0.4))), a = 1 - smooth(0.85, 1, d);
          for (let c = 0; c < 3; c++) out[to + c] += (Math.min(255, sharp[from + c] * edge + light) - out[to + c]) * a;
        }
      }
    };
    for (const run of runs) {
      const long = run.length * k;
      for (let t = 0; t < long; t++) {
        const y = Math.round(run.y * k - t);
        if (y < 0) break;
        if (y >= height) continue;
        const cx = wander(run, t / k, s) * k, w = run.r * k * (0.75 - (0.35 * t) / long), strength = clear * 0.75 * (1 - (t / long) * 0.7);
        for (let x = Math.max(0, Math.floor(cx - w)); x <= Math.min(width - 1, cx + w); x++) {
          const i = (y * width + x) * 4, a = strength * (1 - smooth(0.55, 1, Math.abs(x - cx) / w));
          for (let c = 0; c < 3; c++) out[i + c] += (sharp[i + c] - out[i + c]) * a;
        }
      }
    }
    for (const d of small) drop(d.x * k, d.y * k, d.r * k, d.tall, d.phase);
    for (const run of runs) {
      for (const b of run.beads) { const t = b.t * run.length; drop((wander(run, t, s) + b.dx) * k, (run.y - t) * k, b.r * k, 1.1, run.phase); }
      drop(run.x * k, run.y * k, run.r * k, 1.2, run.phase);
    }
  }

  return { REF, REACH, NONE, pick, active, blurOf, veilOf, drops, wander, apply };
})();

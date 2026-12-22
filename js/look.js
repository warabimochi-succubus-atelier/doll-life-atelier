// 風合い（フィルム風の仕上げ）の計算：重ねたあとの画面全体に、色味・色あせ・周辺の暗さ・粒子をかける。画面（DOM）に依存しない。
// 画素の位置は動かさない（ドールの形は変わらない）。粒子は、書き出す画像の画素の位置から乱数を決めるので、
// 動画では js/video-fx.js が同じ式を GPU で描く。
// 見本と書き出し、どこを拡大して見ても、同じ場所に同じ粒が出る（SPECIFICATION.md「風合い（フィルム風の仕上げ）」）
const Look = (() => {
  const REF = 4032; // 粒の大きさの基準にする、書き出す画像の長辺（画素）
  const SIZES = { fine: 1, normal: 1.6, coarse: 2.5 }; // 粒の場の目の大きさ（REF の画像での画素）
  const GRAIN = 12; // 粒子 100 での粒の標準偏差（0〜255 の明るさ）
  const FADE_LOW = 0.12, FADE_HIGH = 0.05; // 色あせ 100 で、黒を持ち上げる量・白を落とす量（0〜1）
  const VIGNETTE = 0.35; // 周辺を暗く 100 で、隅を暗くする割合

  // 色味：影の色と明るい所の色（掛ける倍率 [赤, 緑, 青]）と、彩度の変え方（色味 100 で）。どれも仮の値
  const TONES = {
    film: { shadow: [0.92, 1.02, 1.08], light: [1.08, 1.02, 0.9], saturation: 0 }, // 影は青緑、明るい所は暖かく
    old: { shadow: [1.08, 1, 0.85], light: [1.1, 1.04, 0.82], saturation: -60 }, // 全体を暖かく黄色く、色を薄く
  };
  // 選ぶ値の組（風合い・粒の大きさ・粒子・色あせ・色味・周辺を暗く）
  const PRESETS = {
    none: { grainSize: 'normal', grain: 0, fade: 0, tone: 0, vignette: 0 },
    film: { grainSize: 'normal', grain: 35, fade: 20, tone: 30, vignette: 20 },
    old: { grainSize: 'coarse', grain: 50, fade: 40, tone: 50, vignette: 35 },
  };
  const NONE = { look: 'none', ...PRESETS.none };

  // 風合いの値の組（仕上げに入れる値）。look は 'none'・'film'・'old'
  const preset = (look) => ({ look, ...(PRESETS[look] ?? PRESETS.none) });
  // 仕上げのうち、風合いの値だけ（「初めの値に戻す」で残すため）
  const pick = (v) => ({ look: v.look ?? 'none', grainSize: v.grainSize ?? 'normal', grain: v.grain ?? 0, fade: v.fade ?? 0, tone: v.tone ?? 0, vignette: v.vignette ?? 0 });
  // 何か変えるか
  const active = (v) => Boolean(v && (v.grain > 0 || v.fade > 0 || v.tone > 0 || v.vignette > 0));

  // 文字列（ドール写真の id）から決まる種
  function seed(text) {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return h >>> 0;
  }

  // 位置 (i, j) と k から決まる 0〜1 の乱数（順に取らないので、どこから見ても同じ値）
  function rand(s, i, j, k) {
    let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul((s + k) | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  // 平均 0・標準偏差 1 に近い乱数（一様な乱数 4 つの和）
  const normal = (s, i, j) => (rand(s, i, j, 0) + rand(s, i, j, 1) + rand(s, i, j, 2) + rand(s, i, j, 3) - 2) * Math.sqrt(3);

  // 粒の場の値（平均 0・標準偏差 1）。(x, y) は書き出す画像の画素、cell は目の大きさ（画素）。
  // 目が 1 画素ほどなら目ごとの乱数のまま、大きければ周りの4つの目をなめらかにつなぐ（つないでも標準偏差が 1 になるよう割る）
  function grainAt(s, x, y, cell) {
    const u = x / cell, v = y / cell, i = Math.floor(u), j = Math.floor(v);
    if (cell <= 1.05) return normal(s, i, j);
    const smooth = (t) => t * t * (3 - 2 * t), a = smooth(u - i), b = smooth(v - j);
    const w = [(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b];
    const sum = w[0] * normal(s, i, j) + w[1] * normal(s, i + 1, j) + w[2] * normal(s, i, j + 1) + w[3] * normal(s, i + 1, j + 1);
    return sum / Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2] + w[3] * w[3]);
  }

  // 式に使う値。long は書き出す画像の長辺、scale は1画素に当たる書き出す画像の画素。
  // tone・sat：色味の強さと彩度、shadow・light：影と明るい所の色、lo・hi：黒と白の行き先、vig：隅を暗くする割合、cell：粒の目の大きさ、amp：粒の強さ（0〜1 の明るさ）
  function constants(v, long, scale) {
    const { shadow, light, saturation } = TONES[v.look] ?? TONES.film, tone = v.tone / 100, cell = (SIZES[v.grainSize] ?? SIZES.normal) * (long / REF);
    return {
      tone, sat: 1 + (saturation / 100) * tone, shadow, light, lo: FADE_LOW * (v.fade / 100), hi: 1 - FADE_HIGH * (v.fade / 100), vig: VIGNETTE * (v.vignette / 100), cell,
      // 縮めて見ている見本では、粒が平均されて弱く見えるのが本当なので、そのぶん弱める
      amp: (GRAIN * (v.grain / 100) * Math.min(1, cell / scale)) / 255,
    };
  }

  // data（RGBA の並び。width × height）に風合いをかける（書き換える）。v は仕上げの値（pick の形）。
  // 画素 (px, py) は、書き出す画像の画素 ((px − x) × scale, (py − y) × scale) に当たる。long は書き出す画像の長辺。
  // frame：かける範囲（切り取る範囲。data の画素）。周辺の暗さは、この範囲の中心と隅で決める。なければ全体
  function apply(data, width, height, v, { seed: s = 0, scale = 1, x = 0, y = 0, long = REF, frame = null } = {}) {
    if (!active(v)) return;
    const f = frame ?? { x: 0, y: 0, width, height };
    const x0 = Math.max(0, Math.floor(f.x)), y0 = Math.max(0, Math.floor(f.y)), x1 = Math.min(width, Math.ceil(f.x + f.width)), y1 = Math.min(height, Math.ceil(f.y + f.height));
    const tone = constants(v, long, scale), { tone: t, sat, lo, hi, vig, cell, amp } = tone;
    const cx = f.x + f.width / 2, cy = f.y + f.height / 2, hw = f.width / 2, hh = f.height / 2;
    // 画面の1画素が粒の目より大きい（縮めて見ている）ときは、目をつながず目ごとの乱数で足りる（なめらかさは見えないので、軽くする）
    const grainOf = scale >= cell ? (gx, gy) => normal(s, Math.floor(gx / cell), Math.floor(gy / cell)) : (gx, gy) => grainAt(s, gx, gy, cell);
    for (let py = y0; py < y1; py++) {
      const dy = (py + 0.5 - cy) / hh, oy = (py + 0.5 - y) * scale;
      for (let px = x0; px < x1; px++) {
        const i = (py * width + px) * 4;
        let r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        if (t) {
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, ws = (1 - l) ** 2, wl = l * l;
          r *= 1 + t * (ws * (tone.shadow[0] - 1) + wl * (tone.light[0] - 1));
          g *= 1 + t * (ws * (tone.shadow[1] - 1) + wl * (tone.light[1] - 1));
          b *= 1 + t * (ws * (tone.shadow[2] - 1) + wl * (tone.light[2] - 1));
          if (sat !== 1) { const m = 0.2126 * r + 0.7152 * g + 0.0722 * b; r = m + (r - m) * sat; g = m + (g - m) * sat; b = m + (b - m) * sat; }
        }
        if (lo || hi !== 1) { r = lo + (hi - lo) * r; g = lo + (hi - lo) * g; b = lo + (hi - lo) * b; }
        if (vig) {
          const dx = (px + 0.5 - cx) / hw, d = Math.sqrt(dx * dx + dy * dy) / Math.SQRT2;
          const k = 1 - vig * (d <= 0.4 ? 0 : d >= 1 ? 1 : ((d - 0.4) / 0.6) ** 2 * (3 - 2 * ((d - 0.4) / 0.6)));
          r *= k; g *= k; b *= k;
        }
        if (amp) {
          // 明るさだけに乗せる。暗い所と中くらいの所に多く、明るい所に少なく
          const l = Math.min(1, Math.max(0, 0.2126 * r + 0.7152 * g + 0.0722 * b));
          const n = amp * (1 - 0.7 * l) * grainOf((px + 0.5 - x) * scale, oy);
          r += n; g += n; b += n;
        }
        data[i] = r * 255; data[i + 1] = g * 255; data[i + 2] = b * 255; // Uint8ClampedArray なので丸めて 0〜255 に収まる
      }
    }
  }

  return { REF, SIZES, PRESETS, NONE, preset, pick, active, seed, grainAt, constants, apply };
})();

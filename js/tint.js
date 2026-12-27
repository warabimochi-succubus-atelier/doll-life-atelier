// ドール写真の色温度の初めの値を、背景の色味と、ドール写真の布か白い服の色から推し量る計算。画面（DOM）に依存しない
const Tint = (() => {
  const MIN_SAMPLES = 30;
  const BLOWN = 250, DARK = 12; // これ以上（以下）の画素は、白く飛んでいる（黒くつぶれている）とみなす（0〜255）
  const LIMIT = 0.05; // 飛んだ・つぶれた画素がこの割合を超えたら使わない
  const WARM_GAIN = 0.15; // Finish.adjust の色温度 100 で、赤と青にかける倍率の変化

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // ---- どれも仮の値。実写で調整する ----
  const GUESS = 0.5; // 推し量った差のこの割合だけを初めの値にする（確かではないので控えめに）
  const BAND = 0.1; // ドール写真の布を測る、縁の帯の幅（短辺に対する割合）。下の帯は床と影があるので使わない
  const CLOTH_CHROMA = 0.25; // 布の色の鮮やかさ（(最大 − 最小) ÷ 最大）がこれを超えたら、光の色が分からない布（緑・青の布や色のある壁）
  const NEAR = { left: 0.15, right: 0.15, up: 0.3, down: 0.05 }; // ドールを置く辺り：足元から、画像の幅・高さに対するこの割合の範囲
  const SPOT = 0.03; // 白い服を測る円の半径（切り抜きの短辺に対する割合）
  const FOLD = 0.25; // 白い服の明るさのばらつき（標準偏差 ÷ 平均）の上限。布のしわがあるので、緩くする
  const KEEP = 0.3; // 白い服の、元の赤と青の比を残す割合（生成りの服もあるので、真っ白にはしない。試作と同じ）

  // 範囲の中の、飛んでいない・つぶれていない画素の平均。boxes は { x0, y0, x1, y1 }（画素。x1・y1 は含まない）の並び。足りなければ null
  function average(data, width, height, boxes) {
    let n = 0, r = 0, g = 0, b = 0;
    for (const box of boxes) {
      const x0 = Math.max(0, Math.floor(box.x0)), x1 = Math.min(width, Math.ceil(box.x1)), y0 = Math.max(0, Math.floor(box.y0)), y1 = Math.min(height, Math.ceil(box.y1));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4, R = data[i], G = data[i + 1], B = data[i + 2];
          if (Math.max(R, G, B) >= BLOWN || luma(R, G, B) <= DARK) continue;
          n++; r += R; g += G; b += B;
        }
      }
    }
    return n < MIN_SAMPLES ? null : { r: r / n, g: g / n, b: b / n };
  }

  // 背景の光の色味：全体と、ドールを置く辺りの平均を半分ずつ。明るさは、写っている物（草やアスファルト、水面など）の色で決まり、光の強さを表さないので使わない。
  // foot は足元（この画像の画素）か null（アップなど。全体だけを使う）。戻り値は色 { r, g, b } か null
  function scene(data, width, height, foot = null) {
    const all = average(data, width, height, [{ x0: 0, y0: 0, x1: width, y1: height }]);
    const near = foot && average(data, width, height, [{ x0: foot.x - width * NEAR.left, x1: foot.x + width * NEAR.right, y0: foot.y - height * NEAR.up, y1: foot.y + height * NEAR.down }]);
    if (!all || !near) return all;
    return { r: (all.r + near.r) / 2, g: (all.g + near.g) / 2, b: (all.b + near.b) / 2 };
  }

  // ドール写真の布の色（縁の上と左右の帯）。光の色が分からない布なら null
  function cloth(data, width, height) {
    const band = Math.max(1, Math.round(Math.min(width, height) * BAND));
    const c = average(data, width, height, [{ x0: 0, y0: 0, x1: width, y1: band }, { x0: 0, y0: band, x1: band, y1: height - band }, { x0: width - band, y0: band, x1: width, y1: height - band }]);
    if (!c) return null;
    const max = Math.max(c.r, c.g, c.b);
    return (max - Math.min(c.r, c.g, c.b)) / max > CLOTH_CHROMA ? null : c;
  }

  // 明るさ brightness にしたあとで、色 from の赤と青の比が ratio になる色温度（端で止める前の値。Finish.adjust と同じ式）
  function warmthFor(from, ratio, brightness) {
    const e = clamp(2 ** (-brightness / 100), 2 ** -1, 2), k = ratio / ((from.r / 255) ** e / (from.b / 255) ** e);
    return (((k - 1) / (k + 1)) / WARM_GAIN) * 100;
  }

  // 背景の光とドール写真の布の色から、色温度の初めの値を推し量る。布が背景の光と同じ赤と青の比になる値の、GUESS の割合だけにする。
  // 明るさは推し量らず、渡された値（天候に合わせた値）をそのまま使う
  function guess(bg, home, brightness = 0) {
    if (!bg || !home || !(bg.b > 0) || !(home.r > 0 && home.b > 0)) return null;
    return { brightness, warmth: Math.round(clamp(warmthFor(home, bg.r / bg.b, brightness), -100, 100) * GUESS) || 0 };
  }

  // 切り抜きの白い服の色を、タップした点 (x, y)（画素）の周りの円で測る。不透明な画素だけを使う。
  // 戻り値：{ ok: true, color: { r, g, b }（0〜255 の平均）, count } または { ok: false, reason: 'small' | 'blown' | 'dark' | 'uneven' | 'color'（白や灰色でない） }
  function spot(data, width, height, x, y) {
    const r = Math.max(4, Math.round(Math.min(width, height) * SPOT));
    let n = 0, R = 0, G = 0, B = 0, l = 0, l2 = 0, blown = 0, dark = 0;
    for (let Y = Math.max(0, Math.round(y - r)); Y <= Math.min(height - 1, Math.round(y + r)); Y++) {
      for (let X = Math.max(0, Math.round(x - r)); X <= Math.min(width - 1, Math.round(x + r)); X++) {
        const i = (Y * width + X) * 4;
        if ((X - x) ** 2 + (Y - y) ** 2 > r * r || data[i + 3] < 250) continue;
        const L = luma(data[i], data[i + 1], data[i + 2]);
        n++; R += data[i]; G += data[i + 1]; B += data[i + 2]; l += L; l2 += L * L;
        if (Math.max(data[i], data[i + 1], data[i + 2]) >= BLOWN) blown++;
        if (L <= DARK) dark++;
      }
    }
    if (n < MIN_SAMPLES) return { ok: false, reason: 'small' };
    if (blown / n > LIMIT) return { ok: false, reason: 'blown' };
    if (dark / n > LIMIT) return { ok: false, reason: 'dark' };
    const mean = l / n, sd = Math.sqrt(Math.max(0, l2 / n - mean * mean));
    if (sd / mean > FOLD) return { ok: false, reason: 'uneven' };
    const color = { r: R / n, g: G / n, b: B / n }, max = Math.max(color.r, color.g, color.b);
    if ((max - Math.min(color.r, color.g, color.b)) / max > CLOTH_CHROMA) return { ok: false, reason: 'color' };
    return { ok: true, color, count: n };
  }

  // ドール写真の白い服が、背景の光と同じ赤と青の比になる色温度（−100〜100）。白い服の元の比は KEEP だけ残す。
  // light：背景の光の色。写っている物の色に左右されるので、比の差を半分にする。
  // brightness：一緒に使う明るさの値（Finish.adjust と同じ式で、明るさを変えたあとの色で比べる）
  function white(dress, light, brightness) {
    if (!dress || !light || !(dress.b > 0) || !(light.b > 0)) return null;
    const target = (light.r / light.b) ** 0.5 * (dress.r / dress.b) ** KEEP;
    return Math.round(clamp(warmthFor(dress, target, brightness), -100, 100)) || 0;
  }

  return { average, scene, cloth, guess, spot, white };
})();

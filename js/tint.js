// 色の基準（グレーカードなど）の色を測り、ドール写真の色温度と明るさの初めの値を決める計算。
// 色の基準がないときは、背景の色味と、ドール写真の布の色から色温度だけを推し量る（guess）。画面（DOM）に依存しない
const Tint = (() => {
  const INSET = 0.25; // 角から、面の真ん中へこの割合だけ内側の範囲を測る（縁や影を避ける）
  const MAX_SAMPLES = 40000; // 測る画素の数の上限（大きく写ったときは間引く）
  const MIN_SAMPLES = 30;
  const BLOWN = 250, DARK = 12; // これ以上（以下）の画素は、白く飛んでいる（黒くつぶれている）とみなす（0〜255）
  const LIMIT = 0.05; // 飛んだ・つぶれた画素がこの割合を超えたら使わない
  const UNEVEN = 0.18; // 明るさのばらつき（標準偏差 ÷ 平均）がこれを超えたら、日なたと日陰にまたがっているとみなす
  const WARM_GAIN = 0.15; // Finish.adjust の色温度 100 で、赤と青にかける倍率の変化

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // 点 p が多角形 poly の内側か
  function inside(p, poly) {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  }

  // 角（画像の画素）で囲まれた面の色を測る。data は RGBA の並び（getImageData の data）。
  // 戻り値：{ ok: true, color: { r, g, b }（0〜255 の平均）, count } または { ok: false, reason: 'small' | 'blown' | 'dark' | 'uneven' }
  function sample(data, width, height, corners) {
    const c = { x: corners.reduce((s, p) => s + p.x, 0) / corners.length, y: corners.reduce((s, p) => s + p.y, 0) / corners.length };
    const poly = corners.map((p) => ({ x: c.x + (p.x - c.x) * (1 - INSET), y: c.y + (p.y - c.y) * (1 - INSET) }));
    const x0 = Math.max(0, Math.floor(Math.min(...poly.map((p) => p.x)))), x1 = Math.min(width - 1, Math.ceil(Math.max(...poly.map((p) => p.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...poly.map((p) => p.y)))), y1 = Math.min(height - 1, Math.ceil(Math.max(...poly.map((p) => p.y))));
    const step = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / MAX_SAMPLES)));
    let n = 0, r = 0, g = 0, b = 0, l = 0, l2 = 0, blown = 0, dark = 0;
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        if (!inside({ x: x + 0.5, y: y + 0.5 }, poly)) continue;
        const i = (y * width + x) * 4, R = data[i], G = data[i + 1], B = data[i + 2], L = luma(R, G, B);
        n++; r += R; g += G; b += B; l += L; l2 += L * L;
        if (Math.max(R, G, B) >= BLOWN) blown++;
        if (L <= DARK) dark++;
      }
    }
    if (n < MIN_SAMPLES) return { ok: false, reason: 'small' };
    if (blown / n > LIMIT) return { ok: false, reason: 'blown' };
    if (dark / n > LIMIT) return { ok: false, reason: 'dark' };
    const mean = l / n, sd = Math.sqrt(Math.max(0, l2 / n - mean * mean));
    if (sd / mean > UNEVEN) return { ok: false, reason: 'uneven' };
    return { ok: true, color: { r: r / n, g: g / n, b: b / n }, count: n };
  }

  // 背景とドール写真の色の基準から、ドールの明るさと色温度の初めの値（Finish の −100〜100）を決める。
  // Finish.adjust と同じ式で、ドール写真の基準の面が背景の基準の面と同じ明るさ・同じ赤と青の比になるようにする。どちらかがなければ null
  function suggest(bg, doll) {
    if (!bg || !doll) return null;
    const lb = luma(bg.r, bg.g, bg.b) / 255, ld = luma(doll.r, doll.g, doll.b) / 255;
    if (!(lb > 0 && lb < 1 && ld > 0 && ld < 1)) return null;
    const gamma = Math.log(lb) / Math.log(ld), brightness = clamp(-100 * Math.log2(gamma), -100, 100);
    const e = clamp(gamma, 2 ** -1, 2); // 明るさを限りまで動かしたときは、その値で色を比べる
    const k = (bg.r / bg.b) / ((doll.r / 255) ** e / (doll.b / 255) ** e);
    const warmth = clamp((((k - 1) / (k + 1)) / WARM_GAIN) * 100, -100, 100);

    // limited：スライダーの端で止まった（家の照明の色が強すぎて、色温度だけでは合わせきれない）
    const raw = Math.abs(-100 * Math.log2(gamma)) > 100 || Math.abs((((k - 1) / (k + 1)) / WARM_GAIN) * 100) > 100;
    return { brightness: Math.round(brightness) || 0, warmth: Math.round(warmth) || 0, limited: raw };
  }

  // ---- 色の基準がないときの推測（どれも仮の値。実写で調整する） ----
  const GUESS = 0.5; // 推し量った差のこの割合だけを初めの値にする（確かではないので控えめに）
  const BAND = 0.1; // ドール写真の布を測る、縁の帯の幅（短辺に対する割合）。下の帯は床と影があるので使わない
  const CLOTH_CHROMA = 0.25; // 布の色の鮮やかさ（(最大 − 最小) ÷ 最大）がこれを超えたら、色の基準にならない布（緑・青の布や色のある壁）
  const NEAR = { left: 0.15, right: 0.15, up: 0.3, down: 0.05 }; // ドールを置く辺り：足元から、画像の幅・高さに対するこの割合の範囲
  const SPOT = 0.03; // 白い服を測る円の半径（切り抜きの短辺に対する割合）
  const FOLD = 0.25; // 白い服の明るさのばらつき（標準偏差 ÷ 平均）の上限。布のしわがあるので、色の基準の面より緩くする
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

  // ドール写真の布の色（縁の上と左右の帯）。色の基準にならない布なら null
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
    return { brightness, warmth: Math.round(clamp(warmthFor(home, bg.r / bg.b, brightness), -100, 100) * GUESS) || 0, limited: false, guessed: true };
  }

  // 切り抜きの白い服の色を、タップした点 (x, y)（画素）の周りの円で測る。不透明な画素だけを使う。
  // 戻り値：sample と同じ形。reason には、白や灰色でないときの 'color' もある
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
  // light：背景の光の色。measured が false（背景全体の平均など、写っている物の色に左右される）なら、比の差を半分にする。
  // brightness：一緒に使う明るさの値（Finish.adjust と同じ式で、明るさを変えたあとの色で比べる）
  function white(dress, light, brightness, measured) {
    if (!dress || !light || !(dress.b > 0) || !(light.b > 0)) return null;
    const target = (light.r / light.b) ** (measured ? 1 : 0.5) * (dress.r / dress.b) ** KEEP;
    return Math.round(clamp(warmthFor(dress, target, brightness), -100, 100)) || 0;
  }

  return { sample, suggest, inside, average, scene, cloth, guess, spot, white };
})();

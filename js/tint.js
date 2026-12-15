// 色の基準（グレーカードなど）の色を測り、ドール写真の色温度と明るさの初めの値を決める計算。画面（DOM）に依存しない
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

  return { sample, suggest, inside };
})();

// 背景写真から天候を推し量る計算。画面（DOM）に依存しない。
// 使うもの：露出（明るさ LV）、太陽の高さ（撮った日時と場所から）、写真の色（青空か、暖かい色か、明暗の差）。
// どれも目安で、決めるのは利用者。雨と曇りは写真からは見分けられないので、曇りとする。
// 明るい部屋も曇りと見分けられない（昼なのに屋外ではありえない暗さのときだけ、室内とする）
const Weather = (() => {
  // 撮影時の明るさ（LV。ISO 100 に直した EV）。露出が分からなければ null
  function lightValue({ exposure, fNumber, iso }) {
    if (!(exposure > 0 && fNumber > 0 && iso > 0)) return null;
    return Math.log2((fNumber * fNumber) / exposure) - Math.log2(iso / 100);
  }

  // 写真の色の特徴。data は RGBA の並び（縮小した写真）。
  // sky：上 1/3 の明るい画素のうち、青空の色の割合。warm：中くらい以上の明るさの画素の、赤と青の比。spread：明るさの広がり（上下 5% を除いた幅 0〜1）
  function stats(data, width, height) {
    let skyAll = 0, skyBlue = 0, r = 0, b = 0, n = 0;
    const lum = [];
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        const R = data[i], G = data[i + 1], B = data[i + 2], L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
        lum.push(L);
        if (y < height / 3 && L > 120) { skyAll++; if (B > R + 20 && B >= G) skyBlue++; }
        if (L > 60 && L < 245) { r += R; b += B; n++; }
      }
    }
    lum.sort((p, q) => p - q);
    const at = (q) => lum[Math.min(lum.length - 1, Math.floor(q * lum.length))];
    return { sky: skyAll ? skyBlue / skyAll : 0, warm: n && b ? r / b : 1, spread: (at(0.95) - at(0.05)) / 255 };
  }

  const BRIGHT_SUN = 13.5; // これ以上なら日なた（LV）
  const BRIGHT_SKY = 12.5; // 青空が見えていて、これ以上なら日なた。これより暗ければ日陰
  const DAY = 12, ROOM = 9; // 太陽がこの高さ（度）以上なのに、明るさがこれより暗ければ室内（LV。曇りの屋外や木陰でも、ふつう 9 より明るい）
  const NIGHT = 7; // これより暗ければ夜
  const BLUE = 0.3; // 上の明るい所のうち、これ以上が青空の色なら、晴れた空とみなす
  const WARM = 1.15; // これ以上暖かい色なら、夕方の光とみなす

  // 天候を推し量る。info：撮影情報、elevation：太陽の高さ（度。分からなければ null）、s：stats の戻り値。
  // 戻り値：{ weather, reasons（決めた理由の文の並び）, sure（露出が分かっていて、目安から十分に離れているか） }
  function estimate(info, elevation, s) {
    const lv = lightValue(info), reasons = [];
    const lvText = lv === null ? null : `明るさ LV ${lv.toFixed(1)}`;
    const blue = s.sky >= BLUE, warm = s.warm >= WARM;
    if (elevation !== null && elevation >= DAY && lv !== null && lv < ROOM) {
      return { weather: '室内', reasons: [`太陽が高い（高さ ${Math.round(elevation)}°）のに暗い`, lvText], sure: lv < ROOM - 0.5 };
    }
    if ((elevation !== null && elevation < -4) || (lv !== null && lv < NIGHT)) {
      if (elevation !== null && elevation < -4) reasons.push(`太陽が沈んでいる（高さ ${Math.round(elevation)}°）`);
      if (lv !== null && lv < NIGHT) reasons.push(`${lvText}（とても暗い）`);
      return { weather: '夜', reasons, sure: true };
    }
    if (elevation !== null && elevation < DAY && (warm || (lv !== null && lv < 12))) {
      reasons.push(`太陽が低い（高さ ${Math.round(elevation)}°）`);
      if (warm) reasons.push('写真が暖かい色');
      return { weather: '夕方', reasons, sure: elevation < 8 };
    }
    if (elevation === null && warm && lv !== null && lv < 12.5) return { weather: '夕方', reasons: ['写真が暖かい色', `${lvText}（やや暗い）`], sure: false };
    if (lv === null) {
      // 露出が分からないときは、写真の色だけで決める
      const sunny = blue && s.spread > 0.6;
      const why = sunny ? '青空が写っていて、明暗の差が大きい' : blue ? '青空は写っているが、明暗の差が小さい' : '青空が少ない';
      return { weather: sunny ? '晴れ' : '曇り', reasons: ['撮影情報に露出がない', why], sure: false };
    }
    if (lv >= BRIGHT_SUN || (blue && lv >= BRIGHT_SKY)) {
      reasons.push(`${lvText}（明るい）`);
      if (blue) reasons.push('青空が写っている');
      return { weather: '晴れ', reasons, sure: lv >= BRIGHT_SUN + 0.5 };
    }
    if (blue) return { weather: '日陰', reasons: ['青空が写っている', `${lvText}（日なたより暗い）`], sure: lv < BRIGHT_SKY - 0.5 };
    return { weather: '曇り', reasons: [`${lvText}（日なたより暗い）`, '青空が少ない'], sure: lv < BRIGHT_SKY - 0.5 };
  }

  return { lightValue, stats, estimate };
})();

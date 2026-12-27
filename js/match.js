// 撮影情報の照合：背景写真とドール写真のずれを3段階で判定する（仕様書「撮影情報の照合」）
//   ok … このままでよい / fix … 合成で補正できる / retake … 撮り直し推奨 / unknown … 情報が足りない
const Match = (() => {
  // 段階の境目：[fix になる値, retake になる値]。仮の値で、実写で調整する
  const LIMITS = {
    pitch: [5, 10], // 上下の傾きの差、見下ろす角度の差（度）
    roll: [3, 15], // 左右の傾きの差（度）
    focal: [1.15, 1.5], // 焦点距離の比
    light: [30, 60], // 光の向きの差（度）
  };
  const MAIN_LENS = 26; // 1倍のレンズの 35mm 換算焦点距離（iPhone 16 Plus）
  const ZOOMS = [0.5, 1, 2, 3, 5];

  const known = (...vs) => vs.every((v) => typeof v === 'number' && Number.isFinite(v));
  const level = (v, [fix, retake]) => (v >= retake ? 'retake' : v >= fix ? 'fix' : 'ok');
  // 表示する桁（0.1 度）にそろえてから判定する（「差 10°」と出ているのに 10° 未満の判定、とならないように）
  const round1 = (v) => Math.round(v * 10) / 10;
  const missing = (key) => ({ key, level: 'unknown', diff: null, message: '撮影情報が足りないため比べられません' });

  // 倍率の言い方。よくある倍率に近ければそれに寄せる（機種によって 24mm や 26mm が 1倍のため）
  function zoomLabel(focal35) {
    const z = focal35 / MAIN_LENS;
    const near = ZOOMS.find((v) => Math.abs(z / v - 1) <= 0.1);
    return `${near || round1(z)}倍`;
  }

  function pitch(bg, doll) {
    if (!known(bg, doll)) return missing('pitch');
    const diff = round1(doll - bg);
    const lv = level(Math.abs(diff), LIMITS.pitch);
    const message = lv === 'ok' ? '上下の傾きはほぼ同じです'
      : `${diff < 0 ? 'ドールを見下ろしすぎています' : 'ドールの見下ろし方が足りません'}（差 ${Math.abs(diff)}°）${lv === 'fix' ? '。後ろ姿や引きなど、目立ちにくい構図なら使えます' : ''}`;
    return { key: 'pitch', level: lv, diff, message };
  }

  // 足元を決めた後：足元を見下ろす角度（Camera.lookDown。プラスが見下ろし）どうしを比べる。
  // カメラの傾きが同じでも、写真の中の位置が違えば見下ろす角度は変わるため
  function lookDown(bg, doll) {
    if (!known(bg, doll)) return missing('lookDown');
    const r = pitch(-bg, -doll);
    return { ...r, key: 'lookDown', message: r.level === 'ok' ? '見下ろす角度はほぼ同じです' : r.message };
  }

  function roll(bg, doll) {
    if (!known(bg, doll)) return missing('roll');
    const diff = round1(((((doll - bg + 180) % 360) + 360) % 360) - 180);
    const lv = level(Math.abs(diff), LIMITS.roll);
    const message = lv === 'ok' ? '左右の傾きはほぼ同じです'
      : `左右の傾きが違います（差 ${Math.abs(diff)}°）${lv === 'fix' ? '。合成のときに回転で補正できます' : ''}`;
    return { key: 'roll', level: lv, diff, message };
  }

  // template：撮影セットの構図（Shot.TEMPLATES の id）
  function focal(bg, doll, template) {
    if (!known(bg, doll) || bg <= 0 || doll <= 0) return missing('focal');
    const ratio = Math.max(bg, doll) / Math.min(bg, doll);
    const lv = level(ratio, LIMITS.focal);
    const name = (v) => `${zoomLabel(v)}（${Math.round(v)}mm）`;
    // 引きの構図は、ガイドで「離れてズームで撮る」と案内している。遠近感を決めるのは倍率ではなく距離なので、望遠側の違いは問題にしない
    if (template === 'far' && doll > bg && lv !== 'ok') {
      return { key: 'focal', level: 'ok', diff: ratio, message: `背景は${name(bg)}、ドールは${name(doll)}ですが、引きの構図なのでこのままで使えます` };
    }
    const message = lv === 'ok' ? '焦点距離はほぼ同じです' : `背景は${name(bg)}、ドールは${name(doll)}で撮っています`;
    return { key: 'focal', level: lv, diff: ratio, message };
  }

  // カメラから見た光の向き（度。右がプラス）どうしを比べる。ドールを窓からの日差しで撮ったときだけ意味がある
  function light(bg, doll) {
    if (!known(bg, doll)) return { ...missing('light'), message: '太陽の向きが分からないか、日の出ていない時間や室内の背景のため比べられません' };
    const diff = Math.round(Math.abs(((((doll - bg + 180) % 360) + 360) % 360) - 180));
    const lv = level(diff, LIMITS.light);
    const side = (v) => Sun.describe(v).replace(/（.*）/, '');
    const message = lv === 'ok' ? '光の向きはほぼ同じです'
      : `光の向きが${diff >= 150 ? '逆です' : '違います'}（背景は${side(bg)}、ドールは${side(doll)}から。差 ${diff}°）${lv === 'fix' ? '。後ろ姿や引きなど、目立ちにくい構図なら使えます' : ''}`;
    return { key: 'light', level: lv, diff, message };
  }

  // まとめて比べる。bg / doll：{ pitch, roll, focal35, lookDown, light }。
  // template：撮影セットの構図。windowLight：ドールを窓からの日差しで撮ったか（撮ったときだけ光の向きを比べる）
  // lookDown が両方にあれば、上下の傾きの代わりにそれで判定する。
  // overall：いちばん悪い段階。比べられる項目が1つもなければ unknown
  function compare(bg, doll, { template = null, windowLight = false } = {}) {
    const items = [
      known(bg.lookDown, doll.lookDown) ? lookDown(bg.lookDown, doll.lookDown) : pitch(bg.pitch, doll.pitch),
      roll(bg.roll, doll.roll),
      focal(bg.focal35, doll.focal35, template),
      ...(windowLight ? [light(bg.light, doll.light)] : []),
    ];
    const overall = ['retake', 'fix', 'ok'].find((l) => items.some((x) => x.level === l)) || 'unknown';
    return { overall, items };
  }

  const LEVELS = { ok: 'よく合う', fix: '少しずれる', retake: '合わない', unknown: '比べられない' }; // 一覧に出す、全体の合う度合い

  return { pitch, lookDown, roll, focal, light, compare, zoomLabel, LIMITS, LEVELS };
})();

// 背景とドール写真の組み合わせの候補：撮影情報の傾き・倍率が合う順に並べる（仕様書「6. 背景とドール写真の組み合わせの候補」）。
// 画面（DOM）に依存しない
//
// 写真は { id, info（Exif.shooting の戻り値）, width, height（正しい向きでの画素数。分からなければ null）, manual（撮影セットで手で補った値。なくてよい） }
const Pairing = (() => {
  // ずれの合計で割る値。照合の「このままでよい」の境目（js/match.js の LIMITS）。仮の決め方で、実写で調整する
  const SCALE = { pitch: Match.LIMITS.pitch[0], roll: Match.LIMITS.roll[0], focal: Match.LIMITS.focal[0] - 1 };
  const GROUP_MS = 10 * 60 * 1000; // 続けて撮ったとみなす間（仮の値）
  const LEVELS = ['ok', 'fix', 'retake', 'unknown']; // 並べる順

  // 縦長か（true）横長か（false）。分からなければ null
  function portrait({ info, width, height }) {
    if (width > 0 && height > 0 && width !== height) return width < height;
    const o = info?.orientation;
    return o === 6 || o === 8 ? true : o === 1 || o === 3 ? false : null;
  }

  // 背景とドール写真を1組比べる。足元の位置はまだ決まっていないので、見下ろす角度ではなくカメラの上下の傾きで比べる。光の向きは比べない。
  // 戻り値：{ overall（いちばん悪い段階。比べられる項目がなければ unknown）, score（ずれの合計）, items（Match の結果）, missing（比べられない項目があるか）, turned（持ち方が違うか） }
  function compare(bg, doll) {
    const b = Shot.resolve({ manual: {}, ...bg }), d = Shot.resolve({ manual: {}, ...doll });
    const items = [Match.pitch(b.pitch, d.pitch), Match.roll(b.roll, d.roll), Match.focal(b.focal35, d.focal35)];
    const known = items.filter((x) => x.level !== 'unknown');
    const overall = ['retake', 'fix', 'ok'].find((l) => known.some((x) => x.level === l)) || 'unknown';
    const part = { pitch: (x) => Math.abs(x.diff) / SCALE.pitch, roll: (x) => Math.abs(x.diff) / SCALE.roll, focal: (x) => (x.diff - 1) / SCALE.focal };
    const score = known.reduce((s, x) => s + part[x.key](x), 0);
    const pb = portrait(bg), pd = portrait(doll);
    return { overall, score, items, missing: known.length < items.length, turned: pb !== null && pd !== null && pb !== pd };
  }

  const time = (p) => (Number.isFinite(p.info?.time) ? p.info.time : null);

  // target に合う順に others を並べる。role：target が 'background'（others はドール写真）か 'doll'（others は背景）か。
  // 撮る順は背景 → ドール（ドール → 背景の順は将来。order: 'doll-first'）。
  // 並べ方（前のものほど優先）：持ち方が同じ → 撮る順に合う（背景 → ドールなら、背景より前に撮ったドール写真は後ろ）
  //   → 段階（このままでよい・補正できる・撮り直し推奨・比べられない） → 比べられない項目がない → ずれの合計が小さい
  // 戻り値：[{ photo, overall, score, items, missing, turned, early（撮る順に合わない） }]
  function rank(target, others, { role, order = 'background-first' }) {
    const rows = others.map((photo) => {
      const [bg, doll] = role === 'background' ? [target, photo] : [photo, target];
      const tb = time(bg), td = time(doll);
      const early = tb !== null && td !== null && (order === 'background-first' ? td < tb : td > tb);
      return { photo, ...compare(bg, doll), early };
    });
    const key = (r) => [r.turned ? 1 : 0, r.early ? 1 : 0, LEVELS.indexOf(r.overall), r.missing ? 1 : 0, r.score];
    return rows.sort((a, b) => {
      const ka = key(a), kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
      return 0;
    });
  }

  // 撮影日時が近い（前の写真から GROUP_MS 以内）写真を、続けて撮ったまとまりにする。
  // 戻り値：まとまりの配列（撮った順）。撮影日時がない写真は、1枚ずつのまとまりにして後ろに置く
  function groups(photos) {
    const timed = photos.filter((p) => time(p) !== null).sort((a, b) => time(a) - time(b));
    const out = [];
    for (const p of timed) {
      const last = out.at(-1);
      if (last && time(p) - time(last.at(-1)) <= GROUP_MS) last.push(p);
      else out.push([p]);
    }
    return [...out, ...photos.filter((p) => time(p) === null).map((p) => [p])];
  }

  return { compare, rank, groups, portrait, GROUP_MS };
})();

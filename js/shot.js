// 撮影セット：背景写真の撮影情報と、手で補った値から、計算に使う値をまとめる（仕様書「撮影セット」）
// 画面（DOM）に依存しない
const Shot = (() => {
  // カメラの高さの選択肢（cm）
  const CAMERA_HEIGHTS = [{ value: 145, label: '立って撮った' }, { value: 70, label: 'しゃがんで撮った' }, { value: 40, label: 'ひざより低く構えた' }, { value: 15, label: '地面に立てて撮った' }];
  const CAMERA_HEIGHT_RANGE = [1, 500];
  // カメラの高さをまだ選んでいないか（初めの値のまま）。選んだかどうかを残していない、前の版の撮影セットも含む
  const cameraUnset = (set) => !set.cameraChosen && set.cameraHeight === CAMERA_HEIGHTS[0].value;
  const WEATHERS = ['晴れ', '曇り', '雨', '日陰', '夕方', '夜'];
  const TEMPLATES = [
    { id: 'back', label: '後ろ姿', ease: '◎', text: 'ドールが風景を眺める構図。顔の光合わせがいりません' },
    { id: 'ground', label: '全身で接地', ease: '◯', text: '地面・石・ベンチに立つ、または座る構図。影と大きさが大切です' },
    { id: 'far', label: '引きの構図', ease: '◎', text: '風景が主役で、ドールは小さめ。細部の差が目立ちません' },
    { id: 'hand', label: '手持ち', ease: '◯', text: '手でドールを持って撮る構図。背景をぼかす前提です' },
    { id: 'eye', label: 'ドール目線', ease: '◯', text: '低い位置から、ドールの目の高さで撮る構図。寄りに向きます' },
  ];
  // 撮影情報が足りないときの選択肢。太陽の高さを知るには、おおまかな地域で足りる
  const ZOOMS = [{ value: 13, label: '0.5倍' }, { value: 26, label: '1倍' }, { value: 52, label: '2倍' }];
  const REGIONS = [
    { id: 'sapporo', label: '札幌', lat: 43.1, lon: 141.3 }, { id: 'sendai', label: '仙台', lat: 38.3, lon: 140.9 },
    { id: 'tokyo', label: '東京', lat: 35.7, lon: 139.7 }, { id: 'nagoya', label: '名古屋', lat: 35.2, lon: 136.9 },
    { id: 'osaka', label: '大阪', lat: 34.7, lon: 135.5 }, { id: 'hiroshima', label: '広島', lat: 34.4, lon: 132.5 },
    { id: 'fukuoka', label: '福岡', lat: 33.6, lon: 130.4 }, { id: 'naha', label: '那覇', lat: 26.2, lon: 127.7 },
  ];
  // カメラから見た太陽の向き（右がプラス）
  const SUN_DIRECTIONS = [
    { value: 0, label: '正面（逆光）' }, { value: 45, label: '右前方' }, { value: 90, label: '右横' }, { value: 135, label: '右後ろ' },
    { value: 180, label: '真後ろ（順光）' }, { value: -135, label: '左後ろ' }, { value: -90, label: '左横' }, { value: -45, label: '左前方' },
  ];

  const has = (v) => v !== null && v !== undefined;
  const first = (...vs) => { const v = vs.find(has); return v === undefined ? null : v; };

  // 縦横比が 4:3（標準カメラの写真）でない写真。切り取ってあると、画角と大きさの計算がずれる
  const maybeCropped = (width, height) => Math.abs(Math.max(width, height) / Math.min(width, height) - 4 / 3) > 0.01;

  // set：{ info（Exif.shooting の戻り値）, width, height（正しい向きで表示したときの画素数）, manual }
  // manual：{ focal35, pitch, region, time, sunDirection, tiltLine, shadowLine }。撮影情報にある値は、そちらを使う。
  //   tiltLine { kind, points } と shadowLine [根元, 先] は写真の上に引いた線（js/lines.js）。数値や選択より優先する。
  //   計算した値ではなく線を残すのは、倍率などを後から変えても正しく計算し直せるように
  // 戻り値：計算に使う値（分からないものは null）と、missing（撮影情報になく、手で補う項目）
  function resolve({ info, width, height, manual = {} }) {
    const tilt = Camera.tilt(info.accel, info.orientation);
    const focal35 = first(info.focal35, manual.focal35);
    const region = REGIONS.find((r) => r.id === manual.region);
    const place = has(info.lat) ? info : region;
    const time = first(info.time, manual.time);
    const sun = place && has(time) ? Sun.position(time, place.lat, place.lon) : null;
    const f = focal35 ? Camera.focalPixels(width, height, focal35) : null;
    const line = !tilt && f && manual.tiltLine ? Lines.tilt(manual.tiltLine, { width, height, f }) : null;
    const pitch = tilt ? tilt.pitch : line?.ok ? line.pitch : first(manual.pitch);
    const roll = tilt ? tilt.roll : line?.ok ? line.roll : null;
    const shadow = !has(info.heading) && f && pitch !== null && manual.shadowLine ? Lines.sun(manual.shadowLine, { width, height, f, pitch, roll }) : null;
    const missing = [];
    if (!has(info.focal35)) missing.push('focal35');
    if (!tilt) missing.push('pitch');
    if (!has(info.time)) missing.push('time');
    if (!has(info.lat)) missing.push('region');
    if (!has(info.heading)) missing.push('sunDirection');
    return {
      focal35,
      f,
      fieldOfView: focal35 ? Camera.fieldOfView(width, height, focal35) : null,
      pitch,
      roll,
      sunElevation: sun ? sun.elevation : null,
      sunDirection: has(info.heading) ? (sun ? Sun.relative(sun.azimuth, info.heading) : null) : shadow?.ok ? shadow.direction : first(manual.sunDirection),
      fromLine: { tilt: Boolean(line?.ok), sun: Boolean(shadow?.ok) }, // 引いた線から求めた値か
      missing,
    };
  }

  // ピントの距離と位置から試算した、カメラの高さの範囲 [低い側, 高い側]（cm）。ピントの位置が地面のときだけ正しい。
  // 精度を実写で確かめるための表示用で、大きさの計算には使わない。求められないときは null
  function focusHeight(set) {
    const { focusRange, focusPoint } = set.info, { f, pitch, roll } = resolve(set);
    if (!focusRange || !focusPoint || !f || pitch === null) return null;
    const { width, height } = set, down = Camera.lookDown({ x: focusPoint.x * width, y: focusPoint.y * height }, { width, height, f, pitch, roll });
    return down < 1 ? null : focusRange.map((d) => d * 100 * Math.sin((down * Math.PI) / 180));
  }

  // 値の言い方
  const degrees = (v) => `${Math.abs(v).toFixed(1)}°`;
  const pitchText = (v) => (Math.abs(v) < 0.05 ? '水平' : `${degrees(v)} ${v < 0 ? '下向き' : '上向き'}`);
  const rollText = (v) => (Math.abs(v) < 0.05 ? '水平' : `${degrees(v)} ${v < 0 ? '右' : '左'}に傾き`);
  const sunText = (v) => Sun.describe(v).replace(/(（.*）)?$/, 'から$1');

  // 撮影セットの最初の名前：撮影日時（写真に書かれた現地の時刻のまま）。なければ null
  function defaultName(info) {
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/.exec(info.dateTime || '');
    return m && +m[1] > 0 ? `${m[1]}年${+m[2]}月${+m[3]}日 ${m[4]}:${m[5]}` : null;
  }

  // 入力欄の文字を数値にする。範囲の外や、読めないときは null
  function parseNumber(text, [min, max]) {
    const s = String(text ?? '').normalize('NFKC').trim();
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const v = Math.round(Number(s) * 10) / 10;
    return v >= min && v <= max ? v : null;
  }

  return { resolve, focusHeight, degrees, pitchText, rollText, sunText, maybeCropped, defaultName, parseNumber, CAMERA_HEIGHTS, CAMERA_HEIGHT_RANGE, cameraUnset, WEATHERS, TEMPLATES, ZOOMS, REGIONS, SUN_DIRECTIONS };
})();

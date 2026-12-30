// 撮影セット：背景写真の撮影情報と、手で補った値から、計算に使う値をまとめる（仕様書「撮影セット」）
// 画面（DOM）に依存しない
const Shot = (() => {
  // カメラの高さの選択肢（cm）
  const CAMERA_HEIGHTS = [{ value: 145, label: '立って撮った' }, { value: 70, label: 'しゃがんで撮った' }, { value: 40, label: 'ひざより低く構えた' }, { value: 15, label: '地面に立てて撮った' }];
  // 選択肢。立って撮った高さは、設定で決めた値 standing（cm。決めていなければ null）にする
  const cameraHeights = (standing) => CAMERA_HEIGHTS.map((h, i) => (i === 0 && standing ? { ...h, value: standing } : h));
  const cameraOptions = (standing) => [{ value: '', label: `選んでください（今は約${CAMERA_HEIGHTS[0].value}cmで計算）`, disabled: true },
    ...cameraHeights(standing).map((h) => ({ value: String(h.value), label: `${h.label}（約${h.value}cm）`, disabled: false })), { value: 'custom', label: '数値で入力', disabled: false }];
  // 選択肢のうち、その撮影セットで選んでいるもの
  const cameraValue = (set, standing) => (cameraUnset(set) ? '' : cameraHeights(standing).some((h) => h.value === set.cameraHeight) ? String(set.cameraHeight) : 'custom');
  // 新しい撮影セットの高さ。設定で決めてあれば、選んだものとして扱う
  const firstCamera = (standing) => ({ cameraHeight: standing ?? CAMERA_HEIGHTS[0].value, cameraChosen: Boolean(standing) });
  const BODY_GAP = 10; // 立って構えたカメラは、身長よりこれだけ低いとみなす（cm。設定の「あなたの身長」）
  const CAMERA_HEIGHT_RANGE = [1, 500];
  // カメラの高さをまだ選んでいないか（初めの値のまま）。選んだかどうかを残していない、前の版の撮影セットも含む
  const cameraUnset = (set) => !set.cameraChosen && set.cameraHeight === CAMERA_HEIGHTS[0].value;
  const MAX_SLOPE = 30; // 地面の坂の上限（±度）
  const WEATHERS = ['晴れ', '曇り', '雨', '日陰', '夕方', '夜', '室内'];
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

  // set：{ info（Exif.shooting の戻り値）, width, height（正しい向きで表示したときの画素数）, manual, slope（背景の地面の坂 { angle, direction, along }。along は slopeFrom を参照。js/camera.js の「地面」を参照。なければ平ら） }
  // manual：{ focal35, pitch, region, time, sunDirection, tiltLine, shadowLine }。撮影情報にある値は、そちらを使う。
  //   tiltLine { kind, points } と shadowLine [根元, 先] は写真の上に引いた線（js/lines.js）。数値や選択より優先する。
  //   計算した値ではなく線を残すのは、倍率などを後から変えても正しく計算し直せるように
  // 戻り値：計算に使う値（分からないものは null）と、missing（撮影情報になく、手で補う項目）
  function resolve({ info, width, height, manual = {}, slope: ground = null }) {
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
    const slope = ground?.angle && pitch !== null ? ground : null; // 平らなら null
    const shadow = !has(info.heading) && f && pitch !== null && manual.shadowLine ? Lines.sun(manual.shadowLine, { width, height, f, pitch, roll, slope }) : null;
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
      slope,
      sunElevation: sun ? sun.elevation : null,
      sunDirection: has(info.heading) ? (sun ? Sun.relative(sun.azimuth, info.heading) : null) : shadow?.ok ? shadow.direction : first(manual.sunDirection),
      fromLine: { tilt: Boolean(line?.ok), sun: Boolean(shadow?.ok) }, // 引いた線から求めた値か
      missing,
    };
  }

  // 値の言い方
  const degrees = (v) => `${Math.abs(v).toFixed(1)}°`;
  const pitchText = (v) => (Math.abs(v) < 0.05 ? '水平' : `${degrees(v)} ${v < 0 ? '下向き' : '上向き'}`);
  const rollText = (v) => (Math.abs(v) < 0.05 ? '水平' : `${degrees(v)} ${v < 0 ? '右' : '左'}に傾き`);
  const slopeText = (v) => (Math.abs(v) < 0.05 ? '平ら' : `${v > 0 ? '上り坂' : '下り坂'} ${degrees(v)}`);
  // 坂を、奥への坂と右への坂（度。プラスが上り）に分ける・まとめる。along は地面のます目を沿わせる向き（道の線から求めたときの道の向き。坂の向きと同じなら持たない）
  const RAD = Math.PI / 180, tan = (v) => Math.tan(v * RAD), atan = (v) => Math.atan(v) / RAD;
  const slopeParts = (slope) => ({ forward: slope ? atan(tan(slope.angle) * Math.cos(slope.direction * RAD)) : 0, right: slope ? atan(tan(slope.angle) * Math.sin(slope.direction * RAD)) : 0 });
  function slopeFrom({ forward, right }, before = null) {
    const along = before ? before.along ?? before.direction : 0;
    if (Math.abs(right) < 0.05) return { angle: forward, direction: 0, ...(along ? { along } : {}) };
    return { angle: atan(Math.hypot(tan(forward), tan(right))), direction: Math.atan2(tan(right), tan(forward)) / RAD, along };
  }
  // 坂の言い方。横へ傾く坂は、奥と右に分けて言う
  function slopeSay(slope) {
    const { forward, right } = slopeParts(slope), part = (name, v) => (Math.abs(v) < 0.05 ? '' : `${name}${v > 0 ? '上り' : '下り'} ${degrees(v)}`);
    if (slope?.along === undefined || Math.abs(right) < 0.05) return slopeText(slope?.along === undefined ? slope?.angle ?? 0 : forward);
    return `坂（${[part('奥へ', forward), part('右へ', right)].filter(Boolean).join('、')}）`;
  }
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

  // 画面に出す、撮影情報と計算した値の一覧 [名前, 文]。分からないものは null
  function facts(set) {
    const r = resolve(set), info = set.info;
    const sun = [
      r.sunDirection === null ? null : sunText(r.sunDirection),
      r.sunElevation === null ? null : r.sunElevation < 0 ? '太陽は沈んでいます' : `高さ ${degrees(r.sunElevation)}`,
    ].filter(Boolean).join('、');
    return [
      ['撮影日時', info.dateTime ? info.dateTime.replace(/^(\d+):(\d+):(\d+)/, '$1/$2/$3') : null],
      ['機種', info.model],
      ['焦点距離', r.focal35 ? `${Match.zoomLabel(r.focal35)}（35mm換算 ${Math.round(r.focal35)}mm）` : null],
      ['画角', r.fieldOfView ? `横 ${degrees(r.fieldOfView.horizontal)}・縦 ${degrees(r.fieldOfView.vertical)}` : null],
      ['上下の傾き', r.pitch === null ? null : pitchText(r.pitch)],
      ['左右の傾き', r.roll === null ? null : rollText(r.roll)],
      ['地面の坂', r.slope ? slopeSay(r.slope) : '平ら（とみなす）'],
      ['太陽の光', sun || null],
      ['位置情報', info.lat === null ? 'なし' : 'あり（太陽の計算だけに使います）'],
    ];
  }

  return { resolve, facts, degrees, pitchText, rollText, slopeText, slopeSay, slopeParts, slopeFrom, sunText, maybeCropped, defaultName, parseNumber, CAMERA_HEIGHTS, cameraOptions, cameraValue, firstCamera, BODY_GAP, CAMERA_HEIGHT_RANGE, MAX_SLOPE, cameraUnset, WEATHERS, ZOOMS, REGIONS, SUN_DIRECTIONS };
})();

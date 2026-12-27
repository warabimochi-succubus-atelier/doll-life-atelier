// 撮影ガイドの計算と文（仕様書「撮影ガイド」）。画面（DOM）に依存しない
const Guide = (() => {
  const AIM = 2; // 背景との傾きの差がこれ以内なら、合っているとみなす（度）。照合（js/match.js）の境目より厳しくする

  // 今の傾き now と背景の傾き target（どちらも { pitch, roll }）の差。
  // x：右に傾ける分がプラス、y：下に向ける分がプラス（度）。比べられないものは null
  function aim(now, target) {
    const y = now.pitch === null || target.pitch === null ? null : now.pitch - target.pitch;
    // 背景の左右の傾きが分からないときは、水平に合わせる
    const x = now.roll === null ? null : (((now.roll - (target.roll ?? 0) + 180) % 360 + 360) % 360) - 180;
    const say = (v, plus, minus) => `${Math.round(Math.abs(v))}° ${v > 0 ? plus : minus}`;
    const texts = [];
    if (y !== null && Math.abs(y) > AIM) texts.push(say(y, '下に向ける', '上に向ける'));
    if (x !== null && Math.abs(x) > AIM) texts.push(say(x, '右に傾ける', '左に傾ける'));
    return { x, y, ok: x !== null && y !== null && !texts.length, texts };
  }

  // やわらかい光で撮る背景で、直射日光を避ける案内
  const NO_SUN = '。直射日光がドールに当たらない所で撮ります（服や足に付いた日差しの跡は、合成では消せません）';
  // 光の硬さの提案。夜はまだ決めていない（仕様書「未決事項」）
  const LIGHTS = {
    晴れ: '小さく強いライトを1灯。反対側に白いレフ板を置きます',
    曇り: '窓際のやわらかい光か、ディフューザー越しの光にします' + NO_SUN,
    夕方: '低い位置から、暖色寄りのライトを当てます',
    室内: '窓際のやわらかい光で撮ります。背景の写真で窓や照明がある側から、光が当たるように向けます' + NO_SUN,
  };
  LIGHTS.雨 = LIGHTS.日陰 = LIGHTS.曇り;

  // 光の向き。resolved は Shot.resolve の戻り値。
  // direction：カメラから見た向き（矢印用。出せないときは null）、elevation：高さ（direction があるときだけ。分からなければ null）、text：向きの説明、short：映像の上に出す短い説明（なければ出さない）、quality：光の硬さの提案
  function light(resolved, weather) {
    const { sunDirection: d, sunElevation: e } = resolved;
    const quality = LIGHTS[weather] ?? null;
    if (weather === '室内') return { direction: null, text: '室内の背景です。太陽の向きは使いません', short: '背景の窓や照明の側から', quality };
    if (weather === '夜' || (e !== null && e < 0)) return { direction: null, text: '太陽の光がない時間の背景です', quality };
    if (d === null) return { direction: null, text: '太陽の向きが分かりません。背景の足りない情報を補ってください', quality };
    const side = Math.abs(d) < 75 ? 'ドールの後ろ側から当たる光' : Math.abs(d) <= 105 ? 'ドールの真横から当たる光' : 'ドールの手前側から当たる光';
    return { direction: d, elevation: e, short: `${Sun.describe(d).replace(/（.*）/, '')}から${e === null ? '' : `・高さ ${Math.round(e)}°`}`, text: `カメラから見て${Sun.describe(d).replace(/（.*）/, '')}${e === null ? '' : `、高さ ${Math.round(e)}°`}（${side}）`, quality };
  }

  // 焦点距離と余白の注意
  function tips(resolved) {
    const out = [];
    if (resolved.focal35) out.push(`背景と同じ ${Match.zoomLabel(resolved.focal35)} で撮ります`);
    out.push('全身を撮るときは、靴の底まで写るように、足の下に余白を空けます');
    return out;
  }

  // 切り抜き用の布の色。背景の明るさに近いグレーを選ぶ。data は RGBA の並び（getImageData の data）
  function cloth(data) {
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    const v = sum / (data.length / 4);
    return v < 85 ? { label: '暗めのグレー', color: '#4a4a4a' } : v < 170 ? { label: '中間のグレー', color: '#808080' } : { label: '明るめのグレー', color: '#c4c4c4' };
  }

  // 背景（撮影セット）から、写真の上の点と地面の上の点を行き来する Camera の view を作る。倍率か上下の傾きが分からなければ null
  function viewOf(set) {
    const r = Shot.resolve(set);
    return r.f && r.pitch !== null ? { width: set.width, height: set.height, f: r.f, pitch: r.pitch, roll: r.roll, slope: r.slope } : null;
  }

  // 背景の上でドールを置く位置 point から、家で撮るときのカメラからドールまでの水平の距離と、カメラの高さ（cm）を求める。
  // grow：ドールを実物の何倍に置くか（見立ての身長。js/life.js）。距離も高さもこの倍率で割ると、同じ見え方になる
  // limit：家で取れる距離（cm。決めていなければ null）。far：それより遠い
  // close：ピントが合いにくいほど近い
  // 求められないときは { ok: false, reason }（missing 背景の倍率か傾きが不明 / horizon 地面でない位置）
  const CLOSE = 35; // cm
  function spot(set, point, limit = null, grow = 1) {
    const view = viewOf(set);
    if (!view) return { ok: false, reason: 'missing' };
    const g = Camera.groundAngle(point, view) >= 1 ? Camera.groundPoint(point, view, set.cameraHeight) : null; // 地平線のすぐ下は地面とみなさない（合成と同じ）
    if (!g) return { ok: false, reason: 'horizon' };
    const distance = Math.hypot(g.right, g.forward) / grow;
    return { ok: true, distance, height: set.cameraHeight / grow, close: distance < CLOSE, far: limit > 0 && distance > limit };
  }

  // 撮影ガイドに要る値（倍率・傾き・カメラの高さ）がそろっているか。そろっていなければ、先に背景の設定で補ってもらう
  const ready = (set) => Boolean(viewOf(set)) && !Shot.cameraUnset(set);

  return { aim, light, tips, cloth, spot, ready, view: viewOf, AIM };
})();

// 見立ての身長：ドールを、身長何cmの人としてその場に立たせるか（仕様書「大きさガイド」の「見立ての身長」）。画面（DOM）に依存しない
//
// 実物大のドールは、人を撮るように撮った背景ではとても小さく写る。身長を見立てた倍率だけ大きくすると、奥に置けば小さく、手前なら大きくなるまま、主役の大きさになる。
// 家で撮るときは、逆にカメラの高さとドールまでの距離をこの倍率で割ると、背景と同じ見え方（遠近感と見下ろす角度）になる
//   layout.life … 見立ての身長（cm。0 は実物大）、layout.lifeAuto … まだ選んでいない（2：低い位置から撮った背景では、カメラの高さに合わせて小さくする。true：0.75.1 までに置いたもので、低い位置なら実物大）
//   どちらもない置き方（0.65.0 より前に保存したもの）は実物大
const Life = (() => {
  const OPTIONS = [{ cm: 60, label: '妖精のよう' }, { cm: 100, label: '小さな子ども' }, { cm: 130, label: '小学生くらい' }, { cm: 160, label: '人の等身大' }];
  // 初めの身長（cm）と、立つ位置（写真の上の端からの割合）・大きさを計算できないときの仮の高さ（写真の高さに対する割合）。見本を見くらべて決めた（0.76.0）。
  // 引きの構図は風景が主役なので小さめ
  const FIRST = { home: { cm: 130, y: 0.92, tall: 0.45 }, out: { cm: 160, y: 0.92, tall: 0.55 }, far: { cm: 100, y: 0.85, tall: 0.3 } };
  const RANGE = [5, 250]; // 選べる範囲（cm）
  const STANDING = 145; // 立って撮ったカメラの高さ（cm）。初めの身長は、この高さで撮った背景での値
  const OLD_STANDING = 100; // 0.75.1 までの決まり：カメラがこれより低い背景は、初めは実物大（cm）
  const GUIDE_FIRST = 160; // 撮影ガイドの大きさの初めの値（cm）
  const SAME = 1.15; // 実物大との比がこれより小さい候補は、実物大と見分けにくいので出さない

  // 背景の種類：引きの構図（far）・家の中（home。天候が「室内」か、家の中の場面）・外（out）
  const kind = (set) => (set.template === 'far' ? 'far' : set.weather === '室内' || Story.isHome(set.story) ? 'home' : 'out');
  const first = (set) => FIRST[kind(set)];
  // ドールごとに、最後に選んだ身長を背景の種類ごとに覚える（doll.lives）。選んでいなければ undefined
  const kept = (doll, set) => doll?.lives?.[kind(set)];
  const withKept = (doll, set, value) => ({ ...doll.lives, [kind(set)]: value });
  // 写真に写る大きさは「身長 ÷ カメラの高さ」で決まる。低い位置から撮った背景では、身長も同じ割合で小さくすると、立って撮ったときと同じ大きさに写る
  const low = (set) => Math.min(1, set.cameraHeight / STANDING);
  // 選んだ身長 life（cm。0 は実物大）を、立って撮った背景での値に直す（doll.lives に覚える値）
  const toKeep = (doll, set, life) => (low(set) < 1 ? (life || doll.height) / low(set) : life);
  // 新しく置くときの値
  const start = (doll, set) => ({ life: kept(doll, set) ?? first(set).cm, lifeAuto: 2 });

  // ドールの実際の身長（cm）。ドールを選んでいなければ、数値で入れた高さ。分からなければ null
  const body = (layout, doll) => doll?.height ?? (layout?.heightMode === 'custom' ? layout.customHeight : null) ?? null;

  const scale = (cm, real) => (cm > 0 && real > 0 ? cm / real : 1);
  // まだ選んでいないときの身長。手持ちの構図と、この身長より大きいドールは実物大
  function auto(cm, set, real) {
    const fit = Math.min(RANGE[1], Math.round(cm * low(set)));
    return set.template === 'hand' || fit < real ? 0 : fit;
  }
  const oldAuto = (cm, set, real) => (set.cameraHeight < OLD_STANDING || set.template === 'hand' || cm < real ? 0 : cm);

  // 実物の何倍にするか
  function ratio({ set, layout, doll }) {
    const real = body(layout, doll), cm = layout.life ?? 0;
    return scale(layout.lifeAuto === 2 ? auto(cm, set, real) : layout.lifeAuto ? oldAuto(cm, set, real) : cm, real);
  }

  // 撮影ガイド（iPhone）で使う身長（cm。0 は実物大）。背景ごとに選んだ guideLife、なければドールの設定 standAs（まだなければ GUIDE_FIRST）。
  // カメラの高さや、前の版で選んだ場面・撮り方では変えない（低い位置から撮った背景で大きく写るのは、人を撮るときと同じ。調整は PC で行う）。ドールの身長以下なら実物大
  function guide(set, doll) {
    const cm = set.guideLife ?? doll?.standAs ?? GUIDE_FIRST;
    return cm <= (doll?.height ?? 0) ? 0 : cm;
  }
  const guideRatio = (set, doll) => scale(guide(set, doll), doll?.height);

  // 家でどう撮ったかを比べるときの倍率。もう置いてあればその大きさ、まだなら背景に合わせた初めの身長（PC）
  const forTake = (set, take, doll) => (take.layout ? ratio({ set, layout: take.layout, doll }) : scale(auto(first(set).cm, set, doll?.height ?? 0), doll?.height));

  // 見くらべて選ぶときの、初めの候補（cm。小さい順）。real は実際の身長で、実物大を表す
  const choices = (real) => [real, ...OPTIONS.map((o) => o.cm).filter((cm) => cm > real * SAME)];
  const label = (cm) => OPTIONS.find((o) => o.cm === cm)?.label ?? '';

  return { OPTIONS, FIRST, GUIDE_FIRST, RANGE, first, kept, withKept, toKeep, start, body, ratio, guide, guideRatio, forTake, choices, label };
})();

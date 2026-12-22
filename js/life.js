// 見立ての身長：ドールを、身長何cmの人としてその場に立たせるか（仕様書「大きさガイド」の「見立ての身長」）。画面（DOM）に依存しない
//
// 実物大のドールは、人を撮るように撮った背景ではとても小さく写る。身長を見立てた倍率だけ大きくすると、奥に置けば小さく、手前なら大きくなるまま、主役の大きさになる。
// 家で撮るときは、逆にカメラの高さとドールまでの距離をこの倍率で割ると、背景と同じ見え方（遠近感と見下ろす角度）になる
//   layout.life … 見立ての身長（cm。0 は実物大）、layout.lifeAuto … まだ選んでいない（背景を低い位置から撮ったなら実物大にする）
//   どちらもない置き方（0.65.0 より前に保存したもの）は実物大
const Life = (() => {
  const OPTIONS = [{ cm: 60, label: '妖精のよう' }, { cm: 100, label: '小さな子ども' }, { cm: 130, label: '小学生くらい' }, { cm: 160, label: '人の等身大' }];
  const DEFAULT = 100;
  const RANGE = [5, 250]; // 選べる範囲（cm）
  const STANDING = 100; // カメラがこれより低い背景は、ドールに合わせて低く構えて撮ったとみなし、初めは実物大にする（cm）
  const SAME = 1.15; // 実物大との比がこれより小さい候補は、実物大と見分けにくいので出さない

  // 新しく置くときの値。ドールごとに、最後に選んだ身長（doll.life）を使う
  const start = (doll) => ({ life: doll?.life ?? DEFAULT, lifeAuto: true });

  // ドールの実際の身長（cm）。ドールを選んでいなければ、数値で入れた高さ。分からなければ null
  const body = (layout, doll) => doll?.height ?? (layout?.heightMode === 'custom' ? layout.customHeight : null) ?? null;

  const scale = (cm, real) => (cm > 0 && real > 0 ? cm / real : 1);
  // まだ選んでいないときの身長。低い位置から撮った背景・手持ちの構図・もともと大きいドールは実物大
  const auto = (cm, set, real) => (set.cameraHeight < STANDING || set.template === 'hand' || cm < real ? 0 : cm);

  // 実物の何倍にするか
  function ratio({ set, layout, doll }) {
    const real = body(layout, doll), cm = layout.life ?? 0;
    return scale(layout.lifeAuto ? auto(cm, set, real) : cm, real);
  }

  // 撮影ガイドで使う身長（cm。0 は実物大）。背景ごとに選んだ guideLife、なければ初めの値
  const guide = (set, doll) => set.guideLife ?? auto(DEFAULT, set, doll?.height ?? 0);
  const guideRatio = (set, doll) => scale(guide(set, doll), doll?.height);

  // 家でどう撮ったかを比べるときの倍率。もう置いてあればその大きさ、まだなら撮影ガイドの身長
  const forTake = (set, take, doll) => (take.layout ? ratio({ set, layout: take.layout, doll }) : guideRatio(set, doll));

  // 見くらべて選ぶときの、初めの候補（cm。小さい順）。real は実際の身長で、実物大を表す
  const choices = (real) => [real, ...OPTIONS.map((o) => o.cm).filter((cm) => cm > real * SAME)];
  const label = (cm) => OPTIONS.find((o) => o.cm === cm)?.label ?? '';

  return { OPTIONS, DEFAULT, RANGE, STANDING, start, body, ratio, guide, guideRatio, forTake, choices, label };
})();

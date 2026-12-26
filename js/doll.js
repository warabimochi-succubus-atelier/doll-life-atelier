// ドールの登録内容の確認（仕様書「ドール登録」）。画面（DOM）に依存しない
const Doll = (() => {
  const NAME_MAX = 50;
  const MIN = 5, MAX = 200; // 身長・高さとして受け付ける範囲（cm）
  const WIDTH = [1, 200]; // 撮影ガイドの円柱の直径（cm）

  // 初めから登録しておくドール。身長はボークスの公式ページ「DDボディサイズと種類」の値（2026年12月24日に確かめた。ベースボディ2.0）
  const PRESETS = [{ id: 'preset-mdd', name: 'MDD', height: 43.5 }];

  // 入力した文字を cm の数値にする（全角の数字と「cm」も読む。0.1cm 単位）。空なら null、読めなければ NaN
  function parseCm(text) {
    const s = String(text ?? '').normalize('NFKC').trim().replace(/\s*cm$/i, '');
    if (!s) return null;
    return /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 10) / 10 : NaN;
  }

  const inRange = (v) => v >= MIN && v <= MAX;

  // 入力欄の文字 { name, height, fullHeight } を確かめる。
  // 戻り値：{ value: { name, height, fullHeight }, errors: { 欄の名前: 文 } }。errors が空なら保存できる
  // fullHeight は帽子・ヘッドドレス込みの高さ（任意。ないときは null）
  // 撮影ガイドの初めの値（iPhone の画面だけにある欄。欄がなければ value に入れず、前の値を残す）：
  //   standAs … 何cmの人として立たせるか（cm。0 は実物大、null は背景に合わせて自動。js/life.js）、guideWidth … 円柱の直径（cm。null は初めの値）
  function check(input) {
    const value = { name: String(input.name ?? '').trim(), height: parseCm(input.height), fullHeight: parseCm(input.fullHeight) };
    const errors = {};
    if (!value.name) errors.name = '名前を入力してください';
    else if ([...value.name].length > NAME_MAX) errors.name = `名前は${NAME_MAX}文字までにしてください`;
    if (value.height === null) errors.height = '身長を入力してください';
    else if (!inRange(value.height)) errors.height = `身長は${MIN}〜${MAX}の数値（cm）で入力してください`;
    if (value.fullHeight !== null) {
      if (!inRange(value.fullHeight)) errors.fullHeight = `高さは${MIN}〜${MAX}の数値（cm）で入力してください`;
      else if (!errors.height && value.fullHeight < value.height) errors.fullHeight = '身長より低くなっています';
    }
    if (input.standAs !== undefined) value.standAs = input.standAs === '' ? null : Number(input.standAs);
    if (input.guideWidth !== undefined) {
      value.guideWidth = parseCm(input.guideWidth);
      if (value.guideWidth !== null && !(value.guideWidth >= WIDTH[0] && value.guideWidth <= WIDTH[1])) errors.guideWidth = `直径は${WIDTH[0]}〜${WIDTH[1]}の数値（cm）で入力してください`;
    }
    return { value, errors };
  }

  return { check, parseCm, NAME_MAX, PRESETS };
})();

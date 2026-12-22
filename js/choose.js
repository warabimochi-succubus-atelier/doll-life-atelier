// 見くらべて選ぶ：今の値を真ん中に、少し変えた候補を並べ、選んだものを中心に、だんだん細かい候補を出す。画面（DOM）に依存しない。
// 倍率で変える値（ドールの大きさ）に使う
const Choose = (() => {
  // 隣の候補との倍率。順に細かくする。次の回の候補が、前の回の隣との間を覆うように決めてある。
  // wide：もとの大きさが当てにならないとき（計算できないとき）
  const ROUNDS = { normal: [1.2, 1.05], wide: [1.4, 1.1, 1.05] };
  const SIDE = 2; // 真ん中の左右に並べる数

  const start = (value, wide = false) => ({ value, steps: ROUNDS[wide ? 'wide' : 'normal'], round: 0 });

  // 並べる候補（小さい順）。range の外に出るものは除く
  function options({ value, steps, round }, [min, max]) {
    return Array.from({ length: SIDE * 2 + 1 }, (_, i) => value * steps[round] ** (i - SIDE)).filter((v, i) => i === SIDE || (v >= min && v <= max));
  }

  // 候補を選んだ後の状態。端を選んだら、もっと先が合うかもしれないので、細かくせずにそこを真ん中にする
  function pick(state, value) {
    const far = Math.abs(Math.log(value / state.value)) > Math.log(state.steps[state.round]) * (SIDE - 0.5);
    return { ...state, value, round: far ? state.round : Math.min(state.round + 1, state.steps.length - 1) };
  }

  return { ROUNDS, start, options, pick };
})();

// 見くらべて選ぶ：今の値を真ん中に、少し変えた候補を並べ、選んだものを中心に、だんだん細かい候補を出す。画面（DOM）に依存しない。
// 倍率で変える値（ドールの大きさ）は1列に、明るさと色温度は縦横に並べる
const Choose = (() => {
  // 隣の候補との倍率。順に細かくする。次の回の候補が、前の回の隣との間を覆うように決めてある。
  // wide：もとの大きさが当てにならないとき（計算できないとき）
  const ROUNDS = { normal: [1.2, 1.05], wide: [1.4, 1.1, 1.05] };
  const SIDE = 2; // 真ん中の左右に並べる数

  // 見立ての身長（cm）。1回目は、実物大と決まった身長（Life.choices）を並べ、選んだ後は倍率で細かくする
  const LIFE_STEPS = [null, 1.2, 1.05];
  const startLife = (value, real) => ({ value, real, steps: LIFE_STEPS, round: 0 });

  const start = (value, wide = false) => ({ value, steps: ROUNDS[wide ? 'wide' : 'normal'], round: 0 });

  // 並べる候補（小さい順）。range の外に出るものは除く
  function options({ value, steps, round, real }, [min, max]) {
    if (steps[round] === null) { // 今の値が候補になければ、いちばん近いものと入れ替える（実物大は残す）
      const list = Life.choices(real), far = (v) => Math.abs(Math.log(v / value));
      if (list.some((v) => far(v) < 0.005)) return list;
      const near = list.length > 1 ? list.slice(1).reduce((a, b) => (far(b) < far(a) ? b : a)) : null;
      return [...list.filter((v) => v !== near), value].sort((a, b) => a - b);
    }
    return Array.from({ length: SIDE * 2 + 1 }, (_, i) => value * steps[round] ** (i - SIDE)).filter((v, i) => i === SIDE || (v >= min && v <= max));
  }

  // 候補を選んだ後の状態。端を選んだら、もっと先が合うかもしれないので、細かくせずにそこを真ん中にする
  function pick(state, value) {
    if (state.steps[state.round] === null) return { ...state, value, round: state.round + 1 };
    const far = Math.abs(Math.log(value / state.value)) > Math.log(state.steps[state.round]) * (SIDE - 0.5);
    return { ...state, value, round: far ? state.round : Math.min(state.round + 1, state.steps.length - 1) };
  }

  // ---- 明るさと色温度（スライダーの値。-100〜100） ----

  // 隣の候補との差。色は少しの差でも見分けられるので、選ぶたびに半分にする。wide：初めの値が当てにならないとき（夜の背景など）
  const COLOR_ROUNDS = {
    normal: [{ brightness: 24, warmth: 30 }, { brightness: 12, warmth: 15 }],
    wide: [{ brightness: 40, warmth: 48 }, { brightness: 20, warmth: 24 }, { brightness: 10, warmth: 12 }],
  };
  const LIMIT = 100;
  const sameColor = (a, b) => a.brightness === b.brightness && a.warmth === b.warmth;

  const startColor = ({ brightness, warmth }, wide = false) => ({ value: { brightness, warmth }, steps: COLOR_ROUNDS[wide ? 'wide' : 'normal'], round: 0 });

  // 縦横3つずつの候補（上ほど明るく、右ほど暖かい。真ん中が今の値）。スライダーの端を超えるものは端で止め、もう端にいて動かせない所は null
  function colors({ value, steps, round }) {
    const step = steps[round], move = (key, by) => Math.min(LIMIT, Math.max(-LIMIT, value[key] + by * step[key]));
    return [1, 0, -1].flatMap((up) => [-1, 0, 1].map((right) => {
      const v = { brightness: move('brightness', up), warmth: move('warmth', right) };
      return (up && v.brightness === value.brightness) || (right && v.warmth === value.warmth) ? null : v;
    }));
  }

  const pickColor = (state, value) => ({ ...state, value, round: Math.min(state.round + 1, state.steps.length - 1) });

  return { ROUNDS, start, startLife, options, pick, COLOR_ROUNDS, sameColor, startColor, colors, pickColor };
})();

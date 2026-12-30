// 見くらべて選ぶ：今の値を真ん中に、少し変えた候補を並べ、選んだものを中心に、だんだん細かい候補を出す。画面（DOM）に依存しない。
// 倍率で変える値（ドールの大きさ）は1列に、明るさと色温度、影の2つの値は縦横に並べる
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

  // 選んだ後の状態（色と逆光）：選ぶたびに次の細かさへ進む
  const pickColor = (state, value) => ({ ...state, value, round: Math.min(state.round + 1, state.steps.length - 1) });

  // ---- 影（仕上げの値） ----

  // 縦（up）と横（right）に並べる値と、隣の候補との差。long だけは倍率。選ぶたびに次へ進む。影の作り方で、効く値が違う
  const SHADOW_ROUNDS = {
    soft: [{ up: ['shadow', 24], right: ['contact', 30] }, { up: ['shadow', 12], right: ['contact', 15] }], // 向きのない影：ぼかしは使わない
    cast: [{ up: ['shadow', 24], right: ['softness', 30] }, { up: ['shadow', 12], right: ['softness', 15] }], // 太陽の向きから作る影
    contact: [{ right: ['contact', 30] }, { right: ['contact', 15] }], // 太陽の向きが分からず、接地影だけが付くとき
  };
  const TOWARD_ROUNDS = [{ up: ['shadowLong', 1.4], right: ['shadowTo', 45] }, { up: ['shadowLong', 1.15], right: ['shadowTo', 15] }]; // 手で決める影：先に向きと長さを決める
  const LONG = [10, 300];

  // light：太陽か手で決めた光の向きがあるか（なければ、地面に伸びる影は付かない）。影の濃さが 0 なら、向きは見えないので濃さから選ぶ
  function startShadow(finish, light) {
    const kind = finish.shadowSource === 'soft' ? 'soft' : light ? 'cast' : 'contact';
    const steps = [...(finish.shadowSource === 'manual' && finish.shadow ? TOWARD_ROUNDS : []), ...SHADOW_ROUNDS[kind]];
    const keys = new Set(steps.flatMap((s) => [s.up, s.right]).filter(Boolean).map(([key]) => key));
    return { value: Object.fromEntries([...keys].map((key) => [key, finish[key]])), steps, round: 0 };
  }

  function moveShadow(value, [key, step], by) {
    const v = value[key], five = (n) => Math.round(n / 5) * 5;
    if (!by) return v;
    if (key === 'shadowTo') { // 右の候補ほど、影が画面の右へ伸びる（手前へ伸びる影は、回す向きが逆になる）
      const to = v + by * step * (Math.abs(v) > 90 ? -1 : 1);
      return to > 180 ? to - 360 : to <= -180 ? to + 360 : to;
    }
    if (key === 'shadowLong') return Math.min(LONG[1], Math.max(LONG[0], by > 0 ? Math.max(v + 5, five(v * step)) : Math.min(v - 5, five(v / step))));
    return Math.min(LIMIT, Math.max(0, v + by * step));
  }

  // 縦横3つずつの候補（縦に並べる値がなければ、横の3つだけ）。真ん中が今の値。動かせない所と、見た目が変わらない所は null
  function shadows({ value, steps, round }) {
    const { up, right } = steps[round];
    return (up ? [1, 0, -1] : [0]).flatMap((y) => [-1, 0, 1].map((x) => {
      const v = { ...value };
      if (up) v[up[0]] = moveShadow(value, up, y);
      v[right[0]] = moveShadow(value, right, x);
      const stuck = (y && v[up[0]] === value[up[0]]) || (x && v[right[0]] === value[right[0]]);
      return stuck || (x && right[0] === 'softness' && !v.shadow) ? null : v; // 濃さが 0 なら、ぼかしを変えても同じ
    }));
  }

  const sameValues = (a, b) => Object.keys(b).every((key) => a[key] === b[key]);

  // 向きの1回目で横の候補を選んだら、もっと先が合うかもしれないので、細かくせずにそこを真ん中にする
  function pickShadow(state, value) {
    const far = state.steps[state.round] === TOWARD_ROUNDS[0] && value.shadowTo !== state.value.shadowTo;
    return { ...state, value, round: far ? state.round : Math.min(state.round + 1, state.steps.length - 1) };
  }

  // ---- 逆光の陰と光の縁（仕上げの値） ----

  const BACKLIGHT_ROUNDS = [{ shade: 30, edgeLight: 50 }, { shade: 15, edgeLight: 25 }];

  // edge：光の縁が付くか（付かなければ、陰だけを選ぶ）
  const startBacklight = ({ shade, edgeLight }, edge) => ({ value: edge ? { shade, edgeLight } : { shade }, steps: BACKLIGHT_ROUNDS, round: 0 });

  // 縦横3つずつの候補（下ほど暗く、右ほど縁が光る。縁が付かなければ、陰だけを横に3つ）。
  // どちらも 0 から始まるので、今の値を真ん中にすると半分も並ばない。端では、今の値を含めて内側に3つ並べる
  function backlights({ value, steps, round }) {
    const three = (key) => {
      const step = steps[round][key], v = value[key], from = v - step < 0 ? 0 : v + step > LIMIT ? -2 : -1;
      return [0, 1, 2].map((i) => Math.min(LIMIT, Math.max(0, v + (from + i) * step)));
    };
    return three('shade').flatMap((shade) => ('edgeLight' in value ? three('edgeLight').map((edgeLight) => ({ shade, edgeLight })) : [{ shade }]));
  }

  return { ROUNDS, start, startLife, options, pick, COLOR_ROUNDS, sameColor, startColor, colors, pickColor, SHADOW_ROUNDS, startShadow, shadows, sameValues, pickShadow, startBacklight, backlights };
})();

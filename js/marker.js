// 基準の物（寸法を登録した身近な物）の角から、カメラの高さと地面の坂を求める（仕様書 Version 1.1「同じ物での大きさの基準」）。
// 画面（DOM）に依存しない。カメラの傾きと倍率（撮影情報）は分かっているものとし、
// カメラの高さ・坂・物の位置と向きを、写真の中の角の位置にいちばん合うように決める（最小二乗）
//
// 戻り値は { ok: true, … } か { ok: false, reason }。reason：
//   points … 点の数が足りない / horizon … 地面にあるはずの点が、地平線かそれより上にある
//   fit … 角の位置と物の大きさが合わない（点の合わせ間違いか、大きさの登録違い）
//   steep … 坂が急すぎる / range … カメラの高さが 1〜500cm に収まらない
const Marker = (() => {
  const RAD = Math.PI / 180;
  const TAP = 0.0015; // 角を合わせるときのずれの目安（写真の長辺に対する割合）。ばらつきの見積もりに使う
  const MAX_FIT = 0.01; // 角の位置のずれ（二乗平均）の上限（写真の長辺に対する割合）
  const MAX_SLOPE_SPREAD = 2; // 坂のばらつき（度）がこれより大きければ、坂は決めない（今の坂のまま）

  // 物の形。dims は登録する寸法の数
  const SHAPES = {
    box: { label: '箱（直方体）', dims: 3 },
    flat: { label: '平らな長方形（お札・カード・紙）', dims: 2 },
    stick: { label: '細長い物（長さだけ）', dims: 1 },
  };

  // 置き方。points は合わせる角の名前（この順に合わせる）、corners は物の座標（横 W・奥行き D・高さ T）での角の位置、
  // ground は地面に接している2点（初めの値に使う。2点の間が横 W）、slope は坂を求めるか、dims は寸法の割り当て方
  const perms = (list) => (list.length <= 1 ? [list] : list.flatMap((v, i) => perms([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [v, ...p])));
  const POSES = {
    box: {
      shape: 'box', label: '箱を置く',
      points: ['上の面の奥の左', '上の面の奥の右', '上の面の手前の右', '上の面の手前の左', '手前の左の下', '手前の右の下'],
      corners: ([W, D, T]) => [[0, D, T], [W, D, T], [W, 0, T], [0, 0, T], [0, 0, 0], [W, 0, 0]],
      edges: [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [2, 5], [4, 5]],
      ground: [4, 5], slope: true, dims: (s) => perms(s),
    },
    lying: {
      shape: 'flat', label: '地面に寝かせる',
      points: ['奥の左', '奥の右', '手前の右', '手前の左'],
      corners: ([W, D]) => [[0, D, 0], [W, D, 0], [W, 0, 0], [0, 0, 0]],
      edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
      ground: [3, 2], slope: true, dims: ([a, b]) => [[a, b, 0], [b, a, 0]],
    },
    standing: {
      shape: 'flat', label: 'カメラに向けて立てる',
      points: ['下の左', '下の右', '上の右', '上の左'],
      corners: ([W, , T]) => [[0, 0, 0], [W, 0, 0], [W, 0, T], [0, 0, T]],
      edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
      ground: [0, 1], slope: false, dims: ([a, b]) => [[a, 0, b], [b, 0, a]],
    },
  };

  // ---- 物の置き方から、写真の中の角の位置 ----

  // q：{ height, x, z, turn, sr, sf }（カメラの高さ、物の手前の左の下の角の位置（右・前）、物の横の向き、坂（右・前へ1進んだときに上がる量））
  function frame(q) {
    const { height, x, z, turn, sr, sf } = q;
    const n = Math.hypot(sr, sf, 1), up = [-sr / n, -sf / n, -1 / n]; // 地面の上向き（右・前・下）
    const t = [Math.sin(turn), Math.cos(turn), -(sr * Math.sin(turn) + sf * Math.cos(turn))], tn = Math.hypot(...t);
    const e1 = t.map((v) => v / tn);
    const e2 = [e1[1] * up[2] - e1[2] * up[1], e1[2] * up[0] - e1[0] * up[2], e1[0] * up[1] - e1[1] * up[0]]; // 奥へ
    return { o: [x, z, height - sr * x - sf * z], e1, e2, up };
  }
  function place(q, [W, D, T], pose) {
    const { o, e1, e2, up } = frame(q);
    return POSES[pose].corners([W, D, T]).map(([a, b, c]) => ({
      right: o[0] + a * e1[0] + b * e2[0] + c * up[0], forward: o[1] + a * e1[1] + b * e2[1] + c * up[1], down: o[2] + a * e1[2] + b * e2[2] + c * up[2],
    }));
  }

  // 写真の中の角の位置。カメラの後ろに回ったものは null
  const project = (q, dims, pose, view) => place(q, dims, pose).map((p) => Camera.project(p, view));

  // ---- 最小二乗（Levenberg–Marquardt） ----

  const KEYS = ['height', 'x', 'z', 'turn', 'sr', 'sf'];
  function residuals(q, dims, pose, points, view) {
    const far = Math.max(view.width, view.height);
    return project(q, dims, pose, view).flatMap((p, i) => (p ? [p.x - points[i].x, p.y - points[i].y] : [far, far]));
  }

  // 連立一次方程式 A x = b（A は対称で小さい）。解けなければ null
  function solve(A, b) {
    const n = b.length, m = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      if (!(Math.abs(m[p][c]) > 1e-12)) return null;
      [m[c], m[p]] = [m[p], m[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const k = m[r][c] / m[c][c];
        for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
      }
    }
    return m.map((row, i) => row[n] / row[i]);
  }

  // J（残差を値で微分したもの。数値で求める）と、JᵀJ・Jᵀr
  function normal(q, keys, dims, pose, points, view) {
    const r0 = residuals(q, dims, pose, points, view);
    const cols = keys.map((k) => {
      const h = k === 'turn' || k === 'sr' || k === 'sf' ? 1e-5 : Math.max(1e-4, q.height * 1e-5);
      const r1 = residuals({ ...q, [k]: q[k] + h }, dims, pose, points, view);
      return r1.map((v, i) => (v - r0[i]) / h);
    });
    const JtJ = cols.map((a) => cols.map((b) => a.reduce((s, v, i) => s + v * b[i], 0)));
    const Jtr = cols.map((a) => a.reduce((s, v, i) => s + v * r0[i], 0));
    return { r0, JtJ, Jtr, cost: r0.reduce((s, v) => s + v * v, 0) };
  }

  function fit(q, keys, dims, pose, points, view) {
    let lambda = 1e-3, cur = normal(q, keys, dims, pose, points, view);
    for (let i = 0; i < 200; i++) {
      const A = cur.JtJ.map((row, a) => row.map((v, b) => v + (a === b ? lambda * (v || 1) : 0)));
      const step = solve(A, cur.Jtr.map((v) => -v));
      if (!step) break;
      const next = { ...q };
      keys.forEach((k, j) => { next[k] += step[j]; });
      if (!(next.height > 0)) { lambda *= 10; continue; }
      const trial = normal(next, keys, dims, pose, points, view);
      if (trial.cost < cur.cost) {
        const done = cur.cost - trial.cost < cur.cost * 1e-12;
        q = next; cur = trial; lambda = Math.max(1e-9, lambda / 3);
        if (done) break;
      } else {
        lambda *= 4;
        if (lambda > 1e9) break;
      }
    }
    return { q, ...cur };
  }

  // ---- 求める ----

  // marker：{ pose（POSES の名前）, size（登録した寸法 cm の並び）, points（合わせた角。POSES の順） }
  // view：{ width, height, f, pitch, roll, slope }（slope は今の坂。坂を決められないときは、この値のまま高さを求める）。
  // range：カメラの高さとして受け付ける範囲 [min, max]
  // 戻り値：{ ok, height（cm）, spread（高さのばらつきの目安 cm）, slope（求めた坂 { angle, direction }。決められなければ null で、今の坂のまま）,
  //   rms（角の位置のずれ 画素）, corners（合わせ込んだ角の、写真の中の位置）, edges（角を結ぶ線） }
  function measure({ pose, size, points }, view, [min, max]) {
    const def = POSES[pose];
    if (!def || points?.length !== def.points.length) return { ok: false, reason: 'points' };
    const [ia, ib] = def.ground, flat = { ...view, slope: null };
    const ga = Camera.groundPoint(points[ia], flat, 1), gb = Camera.groundPoint(points[ib], flat, 1);
    if (!ga || !gb) return { ok: false, reason: 'horizon' };
    const unitWidth = Math.hypot(gb.right - ga.right, gb.forward - ga.forward);
    if (!(unitWidth > 0)) return { ok: false, reason: 'fit' };
    const t = view.slope ? Math.tan(view.slope.angle * RAD) : 0, d = view.slope ? view.slope.direction * RAD : 0;
    const kept = { sr: t * Math.sin(d), sf: t * Math.cos(d) }; // 今の坂
    const far = Math.max(view.width, view.height), sigma = far * TAP, FIXED = KEYS.slice(0, 4);

    // 寸法の割り当て方ごとに、今の坂のまま合わせ込み、いちばん合うものを選ぶ
    let best = null;
    for (const dims of def.dims(size)) {
      const h0 = dims[0] / unitWidth;
      const q0 = { height: h0, x: ga.right * h0, z: ga.forward * h0, turn: Math.atan2(gb.right - ga.right, gb.forward - ga.forward), ...kept };
      const r = fit(q0, FIXED, dims, pose, points, view);
      if (!best || r.cost < best.cost) best = { ...r, dims, keys: FIXED };
    }

    // 坂も動かして合わせ込み、明らかによく合う（ずれの二乗の和が、角のずれの目安の 9.21 倍以上減る。自由度2で 99%）ときだけ使う。
    // 平らな物を遠くから撮ると、坂とカメラの高さを入れ替えても同じように合う答えがあるため
    let slope = null;
    if (def.slope) {
      const r = fit(best.q, KEYS, best.dims, pose, points, view), cov = inverse(r.JtJ);
      const a = cov?.[4][4] ?? Infinity, b = cov?.[4][5] ?? 0, c = cov?.[5][5] ?? Infinity;
      const spread = Math.atan(sigma * Math.sqrt(Math.max(0, (a + c) / 2 + Math.sqrt(((a - c) / 2) ** 2 + b * b)))) / RAD;
      if ((best.cost - r.cost) / sigma ** 2 >= 9.21 && spread <= MAX_SLOPE_SPREAD) {
        let angle = Math.atan(Math.hypot(r.q.sr, r.q.sf)) / RAD, direction = Math.atan2(r.q.sr, r.q.sf) / RAD;
        if (Math.abs(direction) > 90) { direction -= Math.sign(direction) * 180; angle = -angle; } // 坂の向きは前か横で表す
        if (Math.abs(angle) > Shot.MAX_SLOPE) return { ok: false, reason: 'steep' };
        slope = { angle: Math.round(angle * 10) / 10, direction: Math.round(direction * 10) / 10 };
        best = { ...r, dims: best.dims, keys: KEYS };
      }
    }

    const rms = Math.sqrt(best.cost / (points.length * 2));
    if (!(rms <= far * MAX_FIT)) return { ok: false, reason: 'fit' };
    const height = Math.round(best.q.height * 10) / 10;
    if (!(height >= min && height <= max)) return { ok: false, reason: 'range' };
    const cov = inverse(best.JtJ);
    return {
      ok: true, height, spread: cov ? sigma * Math.sqrt(Math.max(0, cov[0][0])) : null, slope, rms, distance: distanceOf(best.q, best.dims),
      corners: project(best.q, best.dims, pose, view), edges: def.edges,
    };
  }

  // カメラから、物が地面に接している面の真ん中までの水平の距離（cm）
  function distanceOf(q, [W, D]) {
    const { o, e1, e2 } = frame(q);
    return Math.hypot(o[0] + (W / 2) * e1[0] + (D / 2) * e2[0], o[1] + (W / 2) * e1[1] + (D / 2) * e2[1]);
  }

  // 小さい対称行列の逆行列。解けなければ null
  function inverse(A) {
    const cols = A.map((_, i) => solve(A, A.map((__, j) => (i === j ? 1 : 0))));
    return cols.some((c) => !c) ? null : A.map((_, i) => cols.map((c) => c[i]));
  }

  // 登録できる置き方（形ごと）
  const posesOf = (shape) => Object.keys(POSES).filter((k) => POSES[k].shape === shape);

  // ---- 登録 ----

  const NAME_MAX = 50, DIM = [0.5, 200]; // 寸法として受け付ける範囲（cm）
  const DIM_LABELS = { box: ['1つ目の辺', '2つ目の辺', '3つ目の辺'], flat: ['長い辺', '短い辺'], stick: ['長さ'] };

  // 入力 { name, shape, a, b, c, size, color }（a〜c は寸法の文字、size・color は役目の選択）を確かめる。
  // 戻り値：{ value: { name, shape, dims, roles: { size, color } }, errors: { 欄の名前: 文 } }
  function check(input) {
    const shape = SHAPES[input.shape] ? input.shape : 'box', n = SHAPES[shape].dims;
    const name = String(input.name ?? '').trim(), keys = ['a', 'b', 'c'].slice(0, n);
    const dims = keys.map((k) => Doll.parseCm(input[k]));
    const value = { name, shape, dims, roles: { size: Boolean(input.size), color: Boolean(input.color) } };
    const errors = {};
    if (!name) errors.name = '名前を入力してください';
    else if ([...name].length > NAME_MAX) errors.name = `名前は${NAME_MAX}文字までにしてください`;
    keys.forEach((k, i) => {
      const v = dims[i];
      if (v === null) errors[k] = `${DIM_LABELS[shape][i]}を入力してください`;
      else if (!(v >= DIM[0] && v <= DIM[1])) errors[k] = `${DIM[0]}〜${DIM[1]}の数値（cm）で入力してください`;
    });
    if (!value.roles.size && !value.roles.color) errors.roles = '使い方を1つ以上選んでください';
    return { value, errors };
  }

  // 一覧に出す寸法の文
  const sizeText = ({ dims }) => `${dims.join(' × ')} cm`;

  return { measure, project, posesOf, check, sizeText, SHAPES, POSES, DIM_LABELS, TAP };
})();

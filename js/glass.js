// 窓のガラスを「枠で囲む」で選ぶ計算（SPECIFICATION.md「窓の中に置く」）。画面（DOM）に依存しない。モデルの推論は js/glass-model.js
// 範囲は、窓のマスク（js/mask.js の size。長辺 1024 画素）と同じ大きさの 0・1 の配列。点は { x, y }（マスクの画素）
//
// 選んでいる様子 state：{ base（枠で囲む前に選んであった所。0〜255 か null）, panes（枠で囲んだガラス。{ box, ins, outs, mask }） }。書き換えず、操作のたびに新しく作る（「1つ戻す」で前の物に戻せるように）
const Glass = (() => {
  const EMPTY = { base: null, panes: [] };
  const NEAR = 0.15; // 枠の外でも、枠の大きさのこの割合までのクリックは、そのガラスを直すものとみなす
  const SAME = 0.5; // 重なりがこれより大きい枠は、同じガラスの囲み直しとみなす

  // m（0・1）の、値が v でつながる塊を順に渡す（上下左右）。edge：写真の端に触れているか
  function blobs(m, w, h, v, each) {
    const seen = new Uint8Array(m.length);
    for (let s = 0; s < m.length; s++) {
      if (seen[s] || m[s] !== v) continue;
      const list = [s];
      let edge = false;
      seen[s] = 1;
      for (let n = 0; n < list.length; n++) {
        const i = list[n], x = i % w;
        if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) edge = true;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < m.length && !seen[j] && m[j] === v) { seen[j] = 1; list.push(j); }
      }
      each(list, edge);
    }
  }

  // 選んだ範囲を整える：離れた小さい塊（全体の 2% 未満）を消し、細いすき間（長辺の 1.6%、16 画素まで）と、囲まれた小さい穴（5% 未満）を埋める。
  // 細いすき間は、ガラスの向こうの手すりや壁の下の線などが選ばれずに残ったもので、そのままだとドールに線が入る。outs：外すとクリックした所（そこのすき間と穴は埋めない）
  function clean(m, w, h, outs = []) {
    const out = Uint8Array.from(m, (v) => (v ? 1 : 0)), total = out.reduce((a, b) => a + b, 0);
    const keep = new Set(outs.map((p) => Math.floor(p.y) * w + Math.floor(p.x)));
    blobs(out, w, h, 1, (list) => { if (list.length < total * 0.02) for (const i of list) out[i] = 0; });
    const r = Math.round(Math.max(w, h) / 128), closed = Area.morph(Area.morph(out, w, h, r, true), w, h, r, false), gaps = closed.map((v, i) => (v && !out[i] ? 1 : 0));
    blobs(gaps, w, h, 1, (list) => { if (!list.some((i) => keep.has(i))) for (const i of list) out[i] = 1; });
    blobs(out, w, h, 0, (list, edge) => { if (!edge && list.length < total * 0.05 && !list.some((i) => keep.has(i))) for (const i of list) out[i] = 1; });
    return out;
  }

  // モデルに渡す点と印。枠があれば、中の上寄りと下寄りに点を自動で置く
  // （ガラスの中は空・山・壁と色が変わるので、2か所を示すと1枚のガラスとして選ばれやすい）。印：1 選ぶ、0 外す、2・3 枠の角、-1 なし
  function prompt({ box, ins, outs }) {
    const points = [...ins, ...outs], labels = [...ins.map(() => 1), ...outs.map(() => 0)];
    if (box) {
      const x = (box.x0 + box.x1) / 2, tall = box.y1 - box.y0;
      for (const v of [0.25, 0.75]) {
        const y = box.y0 + tall * v;
        if (!outs.some((p) => Math.hypot(p.x - x, p.y - y) < tall * 0.12)) { points.push({ x, y }); labels.push(1); }
      }
      points.push({ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y1 });
      labels.push(2, 3);
    } else { points.push({ x: 0, y: 0 }); labels.push(-1); }
    return { points, labels };
  }

  // 選び直した範囲 next を、前の範囲 prev に合わせる。足すクリックでは減らさず、外すクリックでは増やさない
  // （モデルの答えだけに置き換えると、直していない所まで変わる）
  const merge = (prev, next, added) => (prev ? next.map((v, i) => (added ? v | prev[i] : v & prev[i])) : next);

  const boxOf = (a, b) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });
  const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
  function overlap(a, b) {
    const both = area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
    return both / (area(a) + area(b) - both || 1);
  }
  // 点が、枠から外へどれだけ離れているか（枠の大きさに対する割合。中なら 0）
  const away = (b, p) => Math.max(0, (b.x0 - p.x) / (b.x1 - b.x0), (p.x - b.x1) / (b.x1 - b.x0), (b.y0 - p.y) / (b.y1 - b.y0), (p.y - b.y1) / (b.y1 - b.y0));

  // 操作 step（{ box }、{ in: 点 }、{ out: 点 }）が、どのガラスのものかを決める。
  // 戻り値：{ at（panes の番号。新しいガラスなら panes.length）, pane（モデルに聞く box・ins・outs と、前の範囲 mask） }。外すガラスがなければ null
  function target({ panes }, step) {
    if (step.box) {
      const at = panes.findIndex((p) => p.box && overlap(p.box, step.box) > SAME);
      return { at: at < 0 ? panes.length : at, pane: { box: step.box, ins: [], outs: [], mask: null } };
    }
    const p = step.in ?? step.out, far = panes.map((q) => (q.box ? away(q.box, p) : Infinity)), best = Math.min(...far, NEAR);
    let at = far.lastIndexOf(best);
    if (at < 0) at = panes.findLastIndex((q) => !q.box); // クリックだけで選んだガラス
    if (at < 0) return step.in ? { at: panes.length, pane: { box: null, ins: [p], outs: [], mask: null } } : null;
    const q = panes[at];
    return { at, pane: { ...q, ins: step.in ? [...q.ins, p] : q.ins, outs: step.out ? [...q.outs, p] : q.outs } };
  }

  // モデルの答え answer（0・1）を取り込んだ、新しい state。選べた所がなければ null。data：枠で囲む前に選んであった所（初めの1枚のときだけ使う）
  function apply(state, { at, pane }, step, answer, w, h, data) {
    const mask = clean(merge(pane.mask, answer, Boolean(step.in)), w, h, pane.outs);
    if (!mask.includes(1)) return null;
    const panes = state.panes.slice();
    panes[at] = { ...pane, mask };
    return { base: state.panes.length ? state.base : data?.slice() ?? null, panes };
  }

  // 選んだガラスを合わせた、窓のマスク（0〜255）。縁の1画素をならす
  function compose({ base, panes }, w, h) {
    const m = new Uint8Array(w * h), out = base ? base.slice() : new Uint8Array(w * h);
    for (const { mask } of panes) for (let i = 0; i < m.length; i++) m[i] |= mask[i];
    for (let y = 0; y < h; y++) {
      const ya = Math.max(0, y - 1) * w, yb = y * w, yc = Math.min(h - 1, y + 1) * w;
      for (let x = 0; x < w; x++) {
        const a = Math.max(0, x - 1), c = Math.min(w - 1, x + 1);
        const v = Math.round(((m[ya + a] + m[ya + x] + m[ya + c] + m[yb + a] + m[yb + x] + m[yb + c] + m[yc + a] + m[yc + x] + m[yc + c]) / 9) * 255);
        if (v > out[yb + x]) out[yb + x] = v;
      }
    }
    return out;
  }

  return { EMPTY, clean, prompt, merge, boxOf, target, apply, compose };
})();

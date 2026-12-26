// ガラスを選ぶ計算（試作）。画面（DOM）に依存しない
const Glass = (() => {
  // m（0・1）の、値が v でつながる塊を順に渡す（上下左右）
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

  // 選んだ範囲を整える：離れた小さい塊（全体の 2% 未満）を消し、囲まれた小さい穴（5% 未満）を埋める。outs：外すとクリックした所（埋めない）
  function clean(m, w, h, outs = []) {
    const out = Uint8Array.from(m, (v) => (v ? 1 : 0)), total = out.reduce((a, b) => a + b, 0);
    const keep = new Set(outs.map(([x, y]) => Math.floor(y) * w + Math.floor(x)));
    blobs(out, w, h, 1, (list) => { if (list.length < total * 0.02) for (const i of list) out[i] = 0; });
    blobs(out, w, h, 0, (list, edge) => { if (!edge && list.length < total * 0.05 && !list.some((i) => keep.has(i))) for (const i of list) out[i] = 1; });
    return out;
  }

  // モデルに渡す点。box：[x0, y0, x1, y1] か null、ins・outs：足す・外すとクリックした所。枠があれば、中の上寄りと下寄りに点を自動で置く
  // （ガラスの中は空・山・壁と色が変わるので、2か所を示すと1枚のガラスとして選ばれやすい）。印：1 選ぶ、0 外す、2・3 枠の角、-1 なし
  function prompt(box, ins, outs) {
    const points = [...ins, ...outs], labels = [...ins.map(() => 1), ...outs.map(() => 0)];
    if (box) {
      const [x0, y0, x1, y1] = box, cx = (x0 + x1) / 2;
      const near = ([x, y]) => outs.some(([u, v]) => Math.hypot(u - x, v - y) < (y1 - y0) * 0.12);
      for (const v of [0.25, 0.75]) { const p = [cx, y0 + (y1 - y0) * v]; if (!near(p)) { points.push(p); labels.push(1); } }
      points.push([x0, y0], [x1, y1]);
      labels.push(2, 3);
    } else { points.push([0, 0]); labels.push(-1); }
    return { points, labels };
  }

  // 選び直した範囲 next を、前の範囲 prev に合わせる。足すクリックでは減らさず、外すクリックでは増やさない
  // （モデルの答えだけに置き換えると、直していない所まで変わる）
  const merge = (prev, next, added) => (prev ? next.map((v, i) => (added ? v | prev[i] : v & prev[i])) : next);

  // 奥行きの段差で囲まれた範囲（比べるため。ガラスを平らな面と見る写真が多く、使わないことにした）。
  // depth：{ width, height, data }（視差）、points：[x, y]（w×h の画素）、step：隣との差の割合がこれより大きい所を境とみなす
  function byDepth({ width: dw, height: dh, data }, w, h, points, step) {
    const ok = new Uint8Array(dw * dh), out = new Uint8Array(dw * dh), stack = [];
    for (let y = 0; y < dh; y++) {
      for (let x = 0; x < dw; x++) {
        let lo = Infinity, hi = 0;
        for (let v = Math.max(0, y - 1); v <= Math.min(dh - 1, y + 1); v++) {
          for (let u = Math.max(0, x - 1); u <= Math.min(dw - 1, x + 1); u++) { const d = data[v * dw + u]; if (d < lo) lo = d; if (d > hi) hi = d; }
        }
        ok[y * dw + x] = hi - lo <= step * hi ? 1 : 0;
      }
    }
    const push = (i) => { if (ok[i] && !out[i]) { out[i] = 1; stack.push(i); } };
    for (const [x, y] of points) push(Math.floor((y / h) * dh) * dw + Math.floor((x / w) * dw));
    while (stack.length) {
      const i = stack.pop(), x = i % dw;
      if (x) push(i - 1);
      if (x < dw - 1) push(i + 1);
      if (i >= dw) push(i - dw);
      if (i < dw * (dh - 1)) push(i + dw);
    }
    const big = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) big[y * w + x] = out[Math.floor(((y + 0.5) / h) * dh) * dw + Math.floor(((x + 0.5) / w) * dw)];
    return big;
  }

  return { clean, prompt, merge, byDepth };
})();

// 合成の「見くらべて選ぶ」：大きさや色を変えた見本を並べ、いちばん自然に見えるものを選んでもらう。候補の決め方は js/choose.js
(() => {
  const $ = (s) => document.querySelector(s);
  const THUMB = 520; // 見本の長辺（画素）
  const keep = (v, min, max) => Math.min(max, Math.max(min, v));

  // 1つの画面を組み立てる。部品の id は `${name}-choose` などにそろえる
  //   start(s) … 初めの状態、options(state) … 並べる候補 { value, label, name, now }（null は空き）、pick(state, value) … 選んだ後の状態
  //   area(s, options) … 見本に写す範囲（背景の画素）、change(s, value) … 値を変えた合成の状態の写し
  //   apply(value) … 選んだ値を合成に入れる、read(s) … 今の値（選ぶ前に戻すため）、same(a, b) … 同じ値か
  function setup({ name, start, options, pick, area, change, apply, read, same }) {
    const at = (part) => $(`#${name}-${part}`), dialog = at('dialog'), list = at('options');
    let s = null, state = null, past = []; // s：開いたときの合成の状態、past：前の回の候補（1つ前に戻るため）
    let undo = null; // 選ぶ前の値 { id, value }
    let drawing = 0;

    const open = () => dialog.open && ComposeView.current() === s;
    const forget = () => { undo = null; at('undo').hidden = true; };

    async function show() {
      const ticket = ++drawing, cells = options(state), a = area(s, cells), k = THUMB / Math.max(a.width, a.height);
      const items = cells.map((o) => {
        if (!o) return { box: document.createElement('span') };
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(a.width * k), height: Math.round(a.height * k) });
        const box = Object.assign(document.createElement('button'), { type: 'button', className: 'choice-option' });
        box.setAttribute('aria-label', o.name);
        box.classList.toggle('now', o.now);
        box.append(canvas, Object.assign(document.createElement('span'), { textContent: o.label }));
        box.addEventListener('click', () => { if (!open()) return; past.push(state); state = pick(state, o.value); show(); });
        return { box, canvas, o };
      });
      list.replaceChildren(...items.map((i) => i.box));
      at('back').hidden = !past.length;
      for (const { canvas, o } of items) {
        if (!o) continue;
        await new Promise((r) => setTimeout(r)); // 1枚ずつ画面に出す
        if (ticket !== drawing || !open()) return;
        Scene.sample(change({ ...s, layout: structuredClone(s.layout) }, o.value), canvas, a);
      }
    }

    at('choose').addEventListener('click', () => {
      s = ComposeView.current();
      if (!s) return;
      state = start(s);
      past = [];
      dialog.showModal();
      show();
    });
    at('back').addEventListener('click', () => { if (past.length) { state = past.pop(); show(); } });
    at('cancel').addEventListener('click', () => dialog.close());
    at('done').addEventListener('click', () => {
      const before = open() && read(s);
      if (before && !same(before, state.value)) {
        undo = { id: s.take.id, value: before };
        apply(state.value);
        at('undo').hidden = false;
      }
      dialog.close();
    });
    dialog.addEventListener('close', () => { if (dialog.open) return; drawing++; list.replaceChildren(); s = null; }); // 知らせは遅れて届くことがある。もう開き直していれば何もしない
    addEventListener('hashchange', () => { if (dialog.open) dialog.close(); });
    at('undo').addEventListener('click', () => {
      if (undo && ComposeView.current()?.take.id === undo.id) apply(undo.value);
      forget();
    });
    addEventListener('composechange', () => { if (undo && ComposeView.current().take.id !== undo.id) forget(); }); // 別の写真を開いた
  }

  // ---- 大きさ ----

  const AROUND = 2.6; // 見本に写す範囲の高さ。いちばん大きい候補のドールの高さの何倍か
  setup({
    name: 'size',
    start: (s) => Choose.start(s.layout.factor, s.placed.computed === null),
    options: (state) => Choose.options(state, Compose.FACTOR).map((value) => {
      const now = value === state.value, percent = Math.round((value / state.value) * 100);
      return { value, now, label: now ? '選んでいる大きさ' : `${percent}%`, name: now ? '選んでいる大きさ' : `選んでいる大きさの ${percent}%` };
    }),
    pick: Choose.pick,
    // 書き出す範囲の中で、ドールのまわりだけにする。ドールが小さくても、まわりの物と比べられるように
    area(s, cells) {
      const tall = s.placed.height * (cells[cells.length - 1].value / s.layout.factor);
      const c = Crop.fit(s.layout.crop, s.set), k = Math.min(1, (tall * AROUND) / c.height), width = c.width * k, height = c.height * k, { foot } = s.layout;
      return { x: keep(foot.x - width / 2, c.x, c.x + c.width - width), y: keep(foot.y - height * 0.82, c.y, c.y + c.height - height), width, height };
    },
    change(s, factor) { s.layout.factor = factor; return s; },
    apply: (factor) => ComposeView.setSize(factor),
    read: (s) => s.layout.factor,
    same: (a, b) => a === b,
  });
  // 大きさを計算できないときは案内を出す
  addEventListener('composechange', () => { $('#size-guess').hidden = ComposeView.current().placed.computed !== null; });

  // ---- 明るさと色温度 ----

  const BUST = 0.62; // 見本に写す高さ。写っているドールの高さの何割か（顔と服が大きく見えるように、上のほうだけにする）
  const WIDE = 1.9; // 見本の横の長さ（高さの何倍まで）
  const words = ({ brightness, warmth }, now) => [brightness > now.brightness ? '明るめ' : brightness < now.brightness ? '暗め' : '', warmth > now.warmth ? '暖かめ' : warmth < now.warmth ? '青め' : ''].filter(Boolean).join('・');
  setup({
    name: 'color',
    // 夜の背景など、初めの値を決める手がかりがないときは広く探す
    start: (s) => Choose.startColor(s.finish, s.set.weather === '夜' || (!s.set.weather && !Scene.tintOf(s, s.layout))),
    options: (state) => Choose.colors(state).map((value) => {
      if (!value) return null;
      const now = Choose.sameColor(value, state.value), label = now ? '選んでいる色' : words(value, state.value);
      return { value, now, label, name: label };
    }),
    pick: Choose.pickColor,
    area(s) {
      const c = Crop.fit(s.layout.crop, s.set), { left, right, top, bottom } = s.box, [a, b, cc, d, e, f] = s.placed.matrix;
      const points = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => ({ x: a * x + cc * y + e, y: b * x + d * y + f }));
      const xs = points.map((p) => p.x), ys = points.map((p) => p.y), clip = (v, from, size) => keep(v, from, from + size);
      const x0 = clip(Math.min(...xs), c.x, c.width), x1 = clip(Math.max(...xs), c.x, c.width), y0 = clip(Math.min(...ys), c.y, c.height), y1 = clip(Math.max(...ys), c.y, c.height);
      if (x1 - x0 < 1 || y1 - y0 < 1) return c; // ドールが書き出す範囲の外にある
      const height = Math.min(c.height, Math.max((y1 - y0) * BUST, c.height * 0.05)), width = Math.min(c.width, height * WIDE);
      return { x: keep((x0 + x1 - width) / 2, c.x, c.x + c.width - width), y: keep(y0 - height * 0.08, c.y, c.y + c.height - height), width, height };
    },
    change: (s, { brightness, warmth }) => ({ ...s, finish: { ...s.finish, brightness, warmth } }),
    apply: (value) => ComposeView.setColor(value),
    read: (s) => ({ brightness: s.finish.brightness, warmth: s.finish.warmth, touched: Boolean(s.touched) }),
    same: Choose.sameColor,
  });
})();

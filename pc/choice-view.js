// 合成の「見くらべて選ぶ」：大きさ・色・影・逆光のなじませを変えた見本を並べ、いちばん自然に見えるものを選んでもらう。候補の決め方は js/choose.js
(() => {
  const $ = (s) => document.querySelector(s);
  const THUMB = 520, LARGE = 1000; // 見本の長辺（画素）。大きく出すときは LARGE まで細かく描く
  const SMALL = 110; // 低い窓でも、見本の高さをこれより小さくしない（はみ出す分はスクロールする）
  const keep = (v, min, max) => Math.min(max, Math.max(min, v));

  // 1つの画面を組み立てる。部品の id は `${name}-choose` などにそろえる
  //   start(s) … 初めの状態、options(state) … 並べる候補 { value, label, name, now }（null は空き）、pick(state, value) … 選んだ後の状態
  //   area(s, options, state) … 見本に写す範囲（背景の画素）、change(s, value, state) … 値を変えた合成の状態の写し
  //   apply(value, state) … 選んだ値を合成に入れる、same(s, value, state) … 変わっていないか。state.first は、開いたときの value
  //   hint(state) … 見本の並び方の説明（回によって変わるときだけ）
  function setup({ name, start, options, pick, area, change, apply, same, hint }) {
    const at = (part) => $(`#${name}-${part}`), dialog = at('dialog'), list = at('options');
    let s = null, state = null, past = []; // s：開いたときの合成の状態、past：前の回の候補（1つ前に戻るため）
    let drawing = 0;

    const open = () => dialog.open && ComposeView.current() === s;

    // 見本を、窓に収まるいちばん大きい大きさにする。縦横に並べるもの（grid）は3列、ほかは見本の形に合う列の数を選ぶ
    let shape = null; // 見本の縦横 { width, height }
    function fit() {
      const first = list.querySelector('.choice-option');
      if (!first || !shape) return 0;
      const count = list.children.length, set = (cols, w) => { list.style.setProperty('--cols', cols); list.style.setProperty('--w', `${w}px`); };
      set(1, 1);
      const gap = parseFloat(getComputedStyle(list).columnGap), side = first.offsetWidth - first.clientWidth + 2 * parseFloat(getComputedStyle(first).paddingLeft);
      const below = first.offsetHeight - first.firstChild.offsetHeight; // 見本の下の文と余白
      const width = list.clientWidth, height = innerHeight - 32 - (dialog.scrollHeight - list.offsetHeight) - 4;
      const sizes = (list.classList.contains('grid') ? [3] : [1, 2, 3, 4, 5]).filter((cols) => cols <= Math.max(3, count)).map((cols) => {
        const rows = Math.ceil(count / cols), w = (width - gap * (cols - 1)) / cols - side, h = Math.max(SMALL, (height - gap * (rows - 1)) / rows - below);
        return { cols, w: Math.floor(Math.min(w, (h * shape.width) / shape.height)) };
      });
      const best = sizes.reduce((a, b) => (b.w > a.w ? b : a));
      set(best.cols, best.w);
      return best.w;
    }
    addEventListener('resize', () => { if (dialog.open) fit(); });

    async function show() {
      const ticket = ++drawing, cells = options(state), a = area(s, cells, state), k = THUMB / Math.max(a.width, a.height);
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
      if (hint) at('hint').textContent = hint(state);
      shape = a;
      const large = keep((fit() * devicePixelRatio) / a.width, k, LARGE / Math.max(a.width, a.height));
      for (const { canvas } of items) if (canvas) Object.assign(canvas, { width: Math.round(a.width * large), height: Math.round(a.height * large) });
      at('back').hidden = !past.length;
      for (const { canvas, o } of items) {
        if (!o) continue;
        await new Promise((r) => setTimeout(r)); // 1枚ずつ画面に出す
        if (ticket !== drawing || !open()) return;
        Scene.sample(change({ ...s, layout: structuredClone(s.layout) }, o.value, state), canvas, a);
      }
    }

    at('choose').addEventListener('click', () => {
      s = ComposeView.current();
      if (!s) return;
      state = start(s);
      state.first = state.value;
      past = [];
      dialog.showModal();
      show();
    });
    at('back').addEventListener('click', () => { if (past.length) { state = past.pop(); show(); } });
    at('cancel').addEventListener('click', () => dialog.close());
    at('done').addEventListener('click', () => {
      if (open() && !same(s, state.value, state)) apply(state.value, state); // 選ぶ前には、見本の上の「元に戻す」で戻せる
      dialog.close();
    });
    dialog.addEventListener('close', () => { if (dialog.open) return; drawing++; list.replaceChildren(); s = null; }); // 知らせは遅れて届くことがある。もう開き直していれば何もしない
    addEventListener('hashchange', () => { if (dialog.open) dialog.close(); });
  }

  // ---- 大きさ ----

  // 「何cmの人として立たせるか」で選べるときは身長（cm）で、選べないとき（アップ・大きさを計算できないなど）は倍率で並べる。
  // 身長の1回目は、背景によって合う大きさが大きく違うので、書き出す範囲の全体を写す
  const AROUND = 2.6; // 見本に写す範囲の高さ。いちばん大きい候補のドールの高さの何倍か
  const whole = (state) => state.real && state.round === 0;
  const near = (a, b) => Math.abs(a - b) < 0.5;
  const setTo = (s, state, value) => Object.assign(s.layout, state.real ? { life: near(value, state.real) ? 0 : value, lifeAuto: false, factor: 1 } : { factor: value });
  setup({
    name: 'size',
    start: (s) => (ComposeView.byLife() ? Choose.startLife(s.placed.life, Life.body(s.layout, s.doll)) : Choose.start(s.layout.factor, s.placed.computed === null)),
    options: (state) => Choose.options(state, state.real ? Life.RANGE : Compose.FACTOR).map((value) => {
      const now = state.real ? near(value, state.value) : value === state.value;
      if (state.real) {
        const real = near(value, state.real), text = real ? '実物大' : Life.label(Math.round(value)), label = `${Math.round(value)}cm${text ? `：${text}` : ''}`;
        return { value, now, label, name: `身長 ${label}${now ? '（選んでいる大きさ）' : ''}` };
      }
      const percent = Math.round((value / state.value) * 100);
      return { value, now, label: now ? '選んでいる大きさ' : `${percent}%`, name: now ? '選んでいる大きさ' : `選んでいる大きさの ${percent}%` };
    }),
    pick: Choose.pick,
    // 2回目からは、書き出す範囲の中で、ドールのまわりだけにする。ドールが小さくても、まわりの物と比べられるように
    area(s, cells, state) {
      const c = Crop.fit(s.layout.crop, s.set);
      if (whole(state)) return c;
      const tall = s.placed.height * (cells[cells.length - 1].value / (state.real ? s.placed.life : s.layout.factor));
      const k = Math.min(1, (tall * AROUND) / c.height), width = c.width * k, height = c.height * k, { foot } = s.layout;
      return { x: keep(foot.x - width / 2, c.x, c.x + c.width - width), y: keep(foot.y - height * 0.82, c.y, c.y + c.height - height), width, height };
    },
    change(s, value, state) { setTo(s, state, value); return s; },
    apply: (value, state) => ComposeView.setSize(state.real ? { life: value } : { factor: value }),
    // まだ選んでいないときは、同じ大きさでも「選んだ」ことを残す
    same: ({ layout }, value, state) => !(state.real && layout.lifeAuto) && near(value * 1000, state.first * 1000),
  });
  // 大きさを計算できないときは案内を出す
  addEventListener('composechange', () => { $('#size-guess').hidden = ComposeView.current().placed.computed !== null; });

  // ---- 明るさと色温度 ----

  const BUST = 0.62; // 見本に写す高さ。写っているドールの高さの何割か（顔と服が大きく見えるように、上のほうだけにする）
  const WIDE = 1.9; // 見本の横の長さ（高さの何倍まで）
  // ドールの上のほう（写っている高さの part）を、左右の背景も入れて写す範囲
  function upper(s, part) {
    const c = Crop.fit(s.layout.crop, s.set), { left, right, top, bottom } = s.box, [a, b, cc, d, e, f] = s.placed.matrix;
    const points = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => ({ x: a * x + cc * y + e, y: b * x + d * y + f }));
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y), clip = (v, from, size) => keep(v, from, from + size);
    const x0 = clip(Math.min(...xs), c.x, c.width), x1 = clip(Math.max(...xs), c.x, c.width), y0 = clip(Math.min(...ys), c.y, c.height), y1 = clip(Math.max(...ys), c.y, c.height);
    if (x1 - x0 < 1 || y1 - y0 < 1) return c; // ドールが書き出す範囲の外にある
    const height = Math.min(c.height, Math.max((y1 - y0) * part, c.height * 0.05)), width = Math.min(c.width, height * WIDE);
    return { x: keep((x0 + x1 - width) / 2, c.x, c.x + c.width - width), y: keep(y0 - height * 0.08, c.y, c.y + c.height - height), width, height };
  }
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
    area: (s) => upper(s, BUST),
    change: (s, { brightness, warmth }) => ({ ...s, finish: { ...s.finish, brightness, warmth } }),
    apply: (value) => ComposeView.setFinish(value),
    same: (s, value) => Choose.sameColor(s.finish, value),
  });

  // ---- 影 ----

  const lightOf = ({ set, finish }) => Finish.lightOf(finish, Finish.sun(Shot.resolve(set), set.weather));
  // 影が付くか：アップでは付けない。向きのある影と接地影は、足元が地面の上にあるときだけ付く
  const shaded = ({ set, layout, placed, finish }) => layout.part !== 'up' && (finish.shadowSource === 'soft' || Boolean(Finish.ground({ set, layout, height: placed.height })));
  const NAMES = { shadow: ['薄め', '濃いめ'], softness: ['くっきり', 'ぼかし強め'], contact: ['足元は薄め', '足元は濃いめ'], shadowLong: ['短め', '長め'] };
  const say = (v, now) => Object.keys(v).filter((key) => v[key] !== now[key]).map((key) => (key === 'shadowTo' ? `${Finish.towardText(v[key])}（${v[key]}°）` : NAMES[key][v[key] > now[key] ? 1 : 0])).join('・');
  const ROWS = { shadow: '上ほど濃い影', shadowLong: '上ほど長い影' }, COLUMNS = { softness: '右ほどぼかした影', contact: '右ほど足元の濃い影', shadowTo: '左右で影の伸びる向きが違うもの' };
  setup({
    name: 'shadow',
    start: (s) => Choose.startShadow({ ...Finish.manualFrom(lightOf(s)), ...s.finish }, lightOf(s).direction !== null),
    options: (state) => Choose.shadows(state).map((value) => {
      if (!value) return null;
      const now = Choose.sameValues(value, state.value), label = now ? '選んでいる影' : say(value, state.value);
      return { value, now, label, name: label };
    }),
    pick: Choose.pickShadow,
    hint({ steps, round }) {
      const { up, right } = steps[round], toward = right[0] === 'shadowTo';
      return `${[up && ROWS[up[0]], COLUMNS[right[0]]].filter(Boolean).join('、')}です。${toward ? '背景に写っている物の影と、同じ向きと長さになるものを選びます。真ん中の影でよければ、それを選ぶと次へ進み、最後に濃さとぼかしを選びます。' : '見本を選ぶと、その近くの影がまた並びます。'}ちょうどよくなったら「この影にする」を押してください。`;
    },
    // 足元のまわり。地面に伸びる影は、影の先まで見えるように広く写す
    area(s, cells, { value }) {
      const c = Crop.fit(s.layout.crop, s.set), { foot } = s.layout, cast = 'softness' in value;
      const height = Math.min(c.height, Math.max(s.placed.height * (cast ? 1.1 : 0.5), c.height * 0.05)), width = Math.min(c.width, height * WIDE);
      return { x: keep(foot.x - width / 2, c.x, c.x + c.width - width), y: keep(foot.y - height * (cast ? 0.6 : 0.68), c.y, c.y + c.height - height), width, height };
    },
    change: (s, value) => ({ ...s, finish: { ...s.finish, ...value } }),
    apply: (value) => ComposeView.setFinish(value),
    same: (s, value) => Choose.sameValues(s.finish, value),
  });
  addEventListener('composechange', () => { $('#shadow-choice').hidden = !shaded(ComposeView.current()); });

  // ---- 逆光の陰と光の縁 ----

  const FACE = 0.38; // 見本に写す高さ。光の縁は細いので、顔が入る範囲で、色より大きく写す
  // 光の縁が付くか。false：光がカメラの後ろにある（順光）、null：光の向きがない（向きのない影・太陽の向きが分からない）
  const edgeOf = (s) => (s.finish.shadowSource === 'soft' || lightOf(s).direction === null ? null : Finish.facing(Finish.lightVector(lightOf(s), s.layout.flip)) > 0);
  const STRENGTH = [[0, 'なし'], [35, '弱め'], [65, '中くらい'], [100, '強め']], strength = (v) => STRENGTH.find(([top]) => v <= top)[1];
  setup({
    name: 'backlight',
    start: (s) => Choose.startBacklight(s.finish, Boolean(edgeOf(s))),
    options: (state) => Choose.backlights(state).map((value) => {
      const now = Choose.sameValues(value, state.value), text = [`陰 ${value.shade}`, 'edgeLight' in value ? `光の縁 ${value.edgeLight}` : ''].filter(Boolean).join('・');
      const name = [`陰は${strength(value.shade)}`, 'edgeLight' in value ? `光の縁は${strength(value.edgeLight)}` : ''].filter(Boolean).join('、');
      return { value, now, label: now ? `選んでいるもの（${text}）` : text, name: `${now ? '選んでいるもの：' : ''}${name}（${text}）` };
    }),
    pick: Choose.pickColor,
    hint: ({ value }) => `${'edgeLight' in value ? '下ほどドールが暗く、右ほど太陽の側の輪郭が光ります。' : '右ほどドールが暗くなります。光の向きが分からないか、向きのない影を使っているため、光の縁は付きません。'}見本を選ぶと、その近くのものがまた並びます。顔が暗くなりすぎない所で、「これにする」を押してください。`,
    area: (s) => upper(s, FACE),
    change: (s, value) => ({ ...s, finish: { ...s.finish, ...value } }),
    apply: (value) => ComposeView.setFinish(value),
    same: (s, value) => Choose.sameValues(s.finish, value),
  });
  // 順光と分かっている写真では選べない。枠は残して、理由と、実際は逆光のときの直し方を出す
  addEventListener('composechange', () => {
    const s = ComposeView.current(), front = edgeOf(s) === false;
    $('#backlight-choose').disabled = front;
    $('#backlight-why').hidden = !front;
    $('#backlight-why').textContent = !front ? ''
      : s.finish.shadowSource === 'manual' ? '手で決めた影が奥へ伸びている（光がカメラの後ろにある順光）ため、使えません。実際は逆光なら、「影の伸びる向き」を手前にしてください。'
        : '太陽がカメラの後ろにある（順光）写真なので、使えません。実際は逆光なら、「影の作り方」で「向きと長さを手で決める」を選び、影を手前へ伸ばしてください。';
  });
})();

// 合成の「見くらべて選ぶ」：ドールの大きさを変えた見本を並べ、いちばん自然に見えるものを選んでもらう。候補の決め方は js/choose.js
(() => {
  const $ = (s) => document.querySelector(s);
  const dialog = $('#size-dialog'), list = $('#size-options');
  const THUMB = 520; // 見本の長辺（画素）
  const AROUND = 2.6; // 見本に写す範囲の高さ。いちばん大きい候補のドールの高さの何倍か
  let s = null, state = null, past = []; // s：開いたときの合成の状態、past：前の回の候補（1つ前に戻るため）
  let undo = null; // 選ぶ前の倍率 { id, factor }
  let drawing = 0;

  const open = () => dialog.open && ComposeView.current() === s;

  // 見本に写す範囲（背景の画素）。書き出す範囲の中で、ドールのまわりだけにする。ドールが小さくても、まわりの物と比べられるように
  function areaOf(tall) {
    const c = Crop.fit(s.layout.crop, s.set), k = Math.min(1, (tall * AROUND) / c.height), width = c.width * k, height = c.height * k, { foot } = s.layout;
    const keep = (v, min, max) => Math.min(max, Math.max(min, v));
    return { x: keep(foot.x - width / 2, c.x, c.x + c.width - width), y: keep(foot.y - height * 0.82, c.y, c.y + c.height - height), width, height };
  }

  async function show() {
    const ticket = ++drawing, values = Choose.options(state, Compose.FACTOR), last = values[values.length - 1];
    const area = areaOf(s.placed.height * (last / s.layout.factor)), k = THUMB / Math.max(area.width, area.height);
    const items = values.map((v) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(area.width * k), height: Math.round(area.height * k) });
      const now = v === state.value, percent = Math.round((v / state.value) * 100);
      const label = Object.assign(document.createElement('span'), { textContent: now ? '選んでいる大きさ' : `${percent}%` });
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'size-option' });
      button.setAttribute('aria-label', now ? '選んでいる大きさ' : `選んでいる大きさの ${percent}%`);
      button.classList.toggle('now', now);
      button.append(canvas, label);
      button.addEventListener('click', () => { if (!open()) return; past.push(state); state = Choose.pick(state, v); show(); });
      return { v, canvas, button };
    });
    list.replaceChildren(...items.map((i) => i.button));
    $('#size-back').hidden = !past.length;
    for (const { v, canvas } of items) {
      await new Promise((r) => setTimeout(r)); // 1枚ずつ画面に出す
      if (ticket !== drawing || !open()) return;
      Scene.sample({ ...s, layout: { ...structuredClone(s.layout), factor: v } }, canvas, area);
    }
  }

  $('#size-choose').addEventListener('click', () => {
    s = ComposeView.current();
    if (!s) return;
    state = Choose.start(s.layout.factor, s.placed.computed === null);
    past = [];
    dialog.showModal();
    show();
  });
  $('#size-back').addEventListener('click', () => { if (past.length) { state = past.pop(); show(); } });
  $('#size-cancel').addEventListener('click', () => dialog.close());
  $('#size-done').addEventListener('click', () => {
    if (open()) {
      undo = { id: s.take.id, factor: s.layout.factor };
      ComposeView.setSize(state.value);
      $('#size-undo').hidden = undo.factor === state.value;
    }
    dialog.close();
  });
  dialog.addEventListener('close', () => { if (dialog.open) return; drawing++; list.replaceChildren(); s = null; }); // 知らせは遅れて届くことがある。もう開き直していれば何もしない
  addEventListener('hashchange', () => { if (dialog.open) dialog.close(); });

  $('#size-undo').addEventListener('click', () => {
    if (undo && ComposeView.current()?.take.id === undo.id) ComposeView.setSize(undo.factor);
    undo = null;
    $('#size-undo').hidden = true;
  });
  // 合成が変わるたびに：別の写真を開いたら「戻す」を消し、大きさを計算できないときは案内を出す
  addEventListener('composechange', () => {
    const now = ComposeView.current();
    if (undo && now.take.id !== undo.id) { undo = null; $('#size-undo').hidden = true; }
    $('#size-guess').hidden = now.placed.computed !== null;
  });
})();

// 合成の「丸い台を消す」：切り抜きの足元を大きく見せ、台の縁・残す足・支柱を教えてもらって、ドールスタンドを消す。計算は js/stand.js
(() => {
  const $ = (s) => document.querySelector(s);
  const LOWER = 0.42; // 初めに見せる範囲の高さ。切り抜きのドールの高さの何割か（足元から）
  const GRAB = 9; // 置いた点を、この近さで押したら動かす（画面の px）
  const SHORT = 0.12; // 足のなぞりが、台の横幅の半分のこの割合より短ければ、色を覚えるのに足りない
  const STEPS = ['rim', 'feet', 'pole'];
  const dialog = $('#stand-dialog'), canvas = $('#stand-canvas');

  // s：開いたときの合成の状態、area：見せている範囲（切り抜きの画素）、rim・pole：点、feet：線の並び、order：足した順（1つ戻すため）
  let s = null, area = null, step = 'rim', rim = [], feet = [], pole = [], order = [];
  let line = null, held = null, result = null, shown = null, note = '', ticket = 0, busy = false;
  let undo = null; // 消す前のマスク { s：そのときの合成の状態, before }

  const open = () => Boolean(s) && dialog.open && ComposeView.current() === s;
  const list = () => (step === 'rim' ? rim : pole);

  function view() {
    const { width, height } = Pad.size(canvas), k = Math.min(width / area.width, height / area.height);
    return { k, x: (width - area.width * k) / 2 - area.x * k, y: (height - area.height * k) / 2 - area.y * k };
  }
  const toCut = (e) => { const r = canvas.getBoundingClientRect(), v = view(); return [(e.clientX - r.left - v.x) / v.k, (e.clientY - r.top - v.y) / v.k]; };

  // 初めに見せる範囲：ドールの下の部分を、余白を付けて。縦横の比は、窓の広さに合わせて Canvas が決める
  function lower() {
    const { left, right, top, bottom } = s.fullBox, height = (bottom - top) * LOWER, pad = height * 0.05;
    return { x: left - pad, y: bottom - height, width: right - left + pad * 2, height: height + pad };
  }

  // ---- 描画 ----

  function draw() {
    if (!open()) return;
    const { dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), v = view(), { cutout } = s.take;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, canvas.width, canvas.height);
    x.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);
    x.imageSmoothingQuality = 'high';
    x.drawImage(s.cut, 0, 0, cutout.width, cutout.height);
    if (shown) x.drawImage(shown, 0, 0, cutout.width, cutout.height);
    const px = 1 / v.k, { disc } = Stand.fit(rim);
    if (disc) Pad.stroke(x, 1.5 * px, () => outline(x, disc), step !== 'rim');
    for (const f of [...feet, ...(line ? [line] : [])]) {
      x.lineCap = x.lineJoin = 'round';
      for (const [style, w] of [['rgba(0,0,0,.5)', 7], ['#5fe08a', 4]]) { x.strokeStyle = style; x.lineWidth = w * px; x.beginPath(); f.forEach((p, i) => (i ? x.lineTo(...p) : x.moveTo(...p))); x.stroke(); }
    }
    if (pole.length > 1) Pad.stroke(x, 1.5 * px, () => { x.moveTo(...pole[0]); x.lineTo(...pole[1]); });
    for (const [points, color] of [[rim, '#ffd54a'], [pole, '#ff8ac2']]) {
      for (const p of points) { x.beginPath(); x.arc(...p, 5 * px, 0, Math.PI * 2); x.fillStyle = color; x.fill(); x.strokeStyle = 'rgba(0,0,0,.7)'; x.lineWidth = 1.5 * px; x.stroke(); }
    }
  }

  // 楕円の線：中心から向きごとに、縁（level が 1）までの距離を求める
  function outline(x, disc) {
    for (let i = 0; i <= 90; i++) {
      const t = (i / 90) * Math.PI * 2, c = Math.cos(t), d = Math.sin(t), r = disc.half / disc.level(disc.x + c * disc.half, disc.y + d * disc.half);
      x[i ? 'lineTo' : 'moveTo'](disc.x + c * r, disc.y + d * r);
    }
  }

  // ---- 案内 ----

  function guide() {
    const { reason } = Stand.fit(rim), left = Stand.MIN_RIM - rim.length;
    if (busy) return '計算しています…';
    if (note) return note;
    if (reason === 'few') return step === 'rim' ? `台の縁を、離して${Stand.MIN_RIM}か所以上押してください（あと${left}か所）。足やすそに隠れた所と、写真の端で切れた所は飛ばします。` : `先に「1. 台の縁」で、縁を${Stand.MIN_RIM}か所以上押してください。`;
    if (reason) return '縁の点が、楕円に合っていません。点を台の縁まで動かすか、「1つ戻す」で押し直してください。';
    if (!feet.length) return step === 'feet' ? '残す足の中を、足首からつま先まで、片足ずつ1本の線でなぞってください。足と台の境目（輪郭）はなぞりません。線の色を足の色として覚え、境目はアプリが見つけます。' : '点線が台の縁に合っていたら、「2. 残す足」を押して足の中をなぞってください。';
    if (!result) return '台と足を分けられませんでした。足のなぞりを足すか、点を直してください。';
    if (step === 'pole' && pole.length < 2) return '支柱の、見えている所の上と下を押してください。';
    return '青い所が消えます。足が青くなっていたら、その青い所の中をなぞり足します。支柱が残っていたら、「3. 支柱」で上と下を押します。よければ「消す」を押してください。';
  }

  function refresh() {
    for (const b of dialog.querySelectorAll('[data-stand]')) b.setAttribute('aria-pressed', String(b.dataset.stand === step));
    $('#stand-status').textContent = guide();
    $('#stand-samples').hidden = step !== 'feet';
    $('#stand-back').disabled = !order.length;
    $('#stand-done').disabled = busy || !result;
    draw();
  }

  // ---- 計算 ----

  const release = () => { if (shown) shown.width = shown.height = 0; shown = null; };

  // 点となぞりから、消す所を決める。1〜2秒かかるので、「計算しています」を出してから始める
  async function solve() {
    const mine = ++ticket, { disc } = Stand.fit(rim);
    result = null;
    release();
    busy = Boolean(disc && feet.length);
    refresh();
    if (!busy) return;
    await new Promise((r) => setTimeout(r, 60));
    if (mine !== ticket || !open()) return;
    try {
      const { cutout } = s.take, k = Stand.scaleFor(disc, s.cut.width / cutout.width), move = (points) => points.map(([x, y]) => [x * k, y * k]);
      const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(cutout.width * k)), height: Math.max(1, Math.round(cutout.height * k)) }), x = c.getContext('2d', { willReadFrequently: true });
      x.imageSmoothingQuality = 'high';
      x.drawImage(s.cut, 0, 0, c.width, c.height);
      const image = x.getImageData(0, 0, c.width, c.height);
      result = Stand.remove(image, { rim: move(rim), feet: feet.map(move), pole: move(pole) });
      if (result) {
        for (let i = 0; i < result.data.length; i++) { const o = i * 4, a = image.data[o + 3]; image.data[o] = 40; image.data[o + 1] = 120; image.data[o + 2] = 255; image.data[o + 3] = result.data[i] * a * 0.75; }
        x.putImageData(image, 0, 0);
        shown = c;
      } else c.width = c.height = 0;
    } catch (e) { console.error(e); result = null; }
    busy = false;
    refresh();
  }

  // ---- 操作 ----

  Pad.drag(canvas, open, {
    start(e) {
      const p = toCut(e);
      note = '';
      if (step === 'feet') { line = [p]; draw(); return; }
      const near = GRAB / view().k;
      held = list().findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= near);
      if (held >= 0) return;
      if (step === 'pole' && pole.length > 1) { pole = []; order = order.filter((o) => o !== 'pole'); }
      held = list().push(p) - 1;
      order.push(step);
      draw();
    },
    move(e) {
      const p = toCut(e);
      if (line) line.push(p); else if (held !== null) list()[held] = p;
      draw();
    },
    end(e, moved, cancelled) {
      if (line) {
        const f = line, { disc } = Stand.fit(rim), long = f.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - f[i - 1][0], p[1] - f[i - 1][1]) : 0), 0);
        line = null;
        if (cancelled) { draw(); return; }
        if (long < (disc?.half ?? s.fullBox.right - s.fullBox.left) * SHORT) { note = 'なぞりが短すぎます。マウスのボタンを押したまま、足の中に、足首からつま先まで線を引いてください。'; refresh(); return; }
        feet.push(f);
        order.push('feet');
      }
      held = null;
      solve();
    },
  }, 0);

  for (const b of dialog.querySelectorAll('[data-stand]')) b.addEventListener('click', () => { step = b.dataset.stand; note = ''; refresh(); });
  $('#stand-back').addEventListener('click', () => {
    const last = order.pop();
    if (!last) return;
    ({ rim, feet, pole })[last].pop();
    step = last;
    note = '';
    solve();
  });

  $('#stand-open').addEventListener('click', () => {
    s = ComposeView.current();
    if (!s) return;
    area = lower();
    [step] = STEPS;
    rim = []; feet = []; pole = []; order = []; line = held = null; note = '';
    canvas.style.setProperty('--ratio', area.width / area.height);
    dialog.showModal();
    solve();
  });
  $('#stand-cancel').addEventListener('click', () => dialog.close());
  $('#stand-done').addEventListener('click', () => {
    if (open() && result) {
      const before = ComposeView.erased(), { width, height } = Mask.size(s.take.cutout);
      const mask = before ? { ...before, data: before.data.slice() } : { width, height, data: new Uint8Array(width * height) };
      undo = { s, before };
      ComposeView.setErased(Stand.addTo(mask, result));
      $('#stand-undo').hidden = false;
    }
    dialog.close();
  });
  dialog.addEventListener('close', () => { if (dialog.open) return; ticket++; busy = false; result = null; release(); s = null; });
  addEventListener('hashchange', () => { if (dialog.open) dialog.close(); });
  addEventListener('resize', draw);

  const forget = () => { undo = null; $('#stand-undo').hidden = true; };
  $('#stand-undo').addEventListener('click', () => {
    if (undo && ComposeView.current() === undo.s) ComposeView.setErased(undo.before);
    forget();
  });
  // 消した後に、消しブラシでなぞった・すべて戻した・合成を開き直した（切り抜きを選び直したかもしれない）ときは、「消す前に戻す」を出さない（後からなぞった所まで失わないように）
  addEventListener('erasechange', forget);
  addEventListener('composechange', () => { if (undo && ComposeView.current() !== undo.s) forget(); });
})();

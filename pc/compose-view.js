// 合成の画面：背景の足元を決めてドールを置き、向きや大きさを直して書き出す
const ComposeView = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8]; // 見本の倍率（全体を出した大きさに対して）。Ctrl＋ホイールでは、間の倍率にもなる
  const SAVE_DELAY = 400;

  const REASONS = {
    missing: '背景の倍率か上下の傾きが分からないため、大きさを計算できません。うちの子撮影セットで補うか、「見くらべて選ぶ」で合わせてください。',
    focal: '背景かドール写真の倍率が分からないため、大きさを計算できません。「見くらべて選ぶ」で合わせてください。',
    doll: '高さが決まっていないため、大きさを計算できません。「切り抜きの高さ」で決めるか、「見くらべて選ぶ」で合わせてください。',
    camera: '置く面がカメラより高いため、大きさを計算できません。',
    horizon: '足元が地平線より上にあります。地面の上に置くと、大きさを計算します。',
    head: 'この位置では、ドールの頭がカメラの後ろに来ます。足元をもっと上に置いてください。',
  };

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  // なぞっている道具（'fg'：前景、'pane'：窓のガラス、'erase'：切り抜きの消しブラシ、'sharp'：くっきり残す所。なぞっていなければ false）、前回の指の位置（背景の画素）、保存を待つタイマー
  let painting = false, stroke = null, eraseTimer = 0, sharpTimer = 0;
  const TOOLS = ['fg', 'pane', 'erase', 'sharp'];
  const editLabel = (tool, on) => (tool === 'fg' || tool === 'pane' ? (on ? '選び終える' : '選ぶ') : on ? 'なぞり終える' : 'なぞる');
  let dragging = false; // 合成の写真をドラッグしている途中か（その間は、置き方を「元に戻す」のために覚えない）
  let panel = 'size'; // 選んでいる操作のまとまり（pc/compose-pc.js が知らせる）。ドールを動かせるのは「大きさと向き」だけ
  const movable = () => panel === 'size' && !painting;
  let cropping = false, grab = null; // トリミングの範囲を決めているか（「トリミング」を選んでいる間）。動かしている角（0〜3）か 'move' と、動かし始めの範囲
  // { set, take, doll, dolls, layout, finish, touched（仕上げを変えたか）, box, sides（切り抜きが写真の端で切れている辺。box と sides は消したあとの切り抜きで決める）,
  //   fullBox（消す前の box）, pixels（印を調べる縮小した切り抜きの画素）, eraseMask（なぞっている消しマスク）, erase（描くのに使う写し）,
  //   sharpMask（なぞっている、くっきり残す所）, sharp（描くのに使う写し）, bg, cut（画面用の Canvas）, layers, placed }
  let now = null;
  let zoom = 1, center = null; // 見本の倍率と、拡大しているときの画面の中心（背景の画素。全体を出しているときは null）
  let frame = 0, saveTimer = null, result = null;

  // ---- 読み込み ----

  async function show(id) {
    leave();
    const ticket = opening;
    $('#compose-body').hidden = true;
    $('#compose-missing').hidden = true;
    $('#compose-loading').hidden = false;
    $('#compose-missing-take').href = `#take/${id}`;
    const s = await load(id).catch((e) => { console.error(e); return null; });
    if (ticket !== opening) return;
    $('#compose-loading').hidden = true;
    if (!s) { $('#compose-missing').hidden = false; return; }
    now = s;
    $('#topbar-back').href = `#set/${s.set.id}`;
    depthError = '';
    message('');
    fill();
    setZoom(1);
    $('#compose-body').hidden = false;
    update(false);
    if (panel === 'crop') setCropping(true);
    kept.clear();
    history.start(placement());
    showUndo();
    // 初めの配置のままでよいときも「まとめて書き出す」に出せるように、開いたことを残す。置き方は保存しない（ドールや天候を後で選んだとき、初めの大きさが変わるように）
    if (!s.take.layout && !s.take.seen) Store.updateTake(id, { seen: true }).catch((e) => console.error(e));
    ComposeSwitch.show(s.take);
    ComposeSource.show(s.take);
    checkDepthMissing();
    checkGlassFiles();
    autoDepth(s);
  }

  // 保存してある合成を読む（まとめて書き出す画面も使う。pc/batch-view.js）
  async function load(id) {
    const take = await Store.take(id);
    if (!take?.cutout) return null;
    const [set, dolls, bg, cut] = await Promise.all([Store.set(take.setId), Store.dolls(), Store.photo(take.setId), Store.photo(id)]);
    if (!set || !bg || !cut) return null;
    const depth = await Store.depth(set.id).catch((e) => { console.error(e); return null; });
    const s = await Scene.open({ set, take, doll: dolls.find((d) => d.id === take.dollId) ?? null, bg, cut, depth });
    return s && { ...s, dolls, touched: Boolean(take.finish) };
  }

  // 待っている保存を、すぐに始める
  function save() {
    flush();
    for (const t of Object.keys(PICKS)) if (PICKS[t].timer) savePick(t);
    if (eraseTimer) saveErase();
    if (sharpTimer) saveSharp();
  }

  function leave() {
    save();
    ComposeSwitch.hide();
    ComposeSource.hide();
    opening++;
    cropping = painting = false;
    grab = stroke = null;
    points = [];
    for (const p of Object.values(PICKS)) p.past.length = 0;
    forgetGlass();
    for (const t of TOOLS) {
      $(`#${t}-edit`).setAttribute('aria-pressed', 'false');
      $(`#${t}-edit`).textContent = editLabel(t, false);
      $(`#${t}-hint`).hidden = true;
    }
    for (const t of Object.keys(PICKS)) showPick(t);
    clearTimeout(tellTimer);
    tellTimer = null;
    if ($('#export-start').open) $('#export-start').close();
    now?.layers.dispose();
    if (now) for (const c of [now.bg, now.cut, now.eraseShown, now.eraseImage?.canvas, now.sharpShown]) if (c) c.width = c.height = 0; // iPhone の Safari が Canvas のメモリを早く返すように
    now = null;
    kept.clear();
    for (const name of ['finish', 'erase', 'sharp']) forgetBefore(name);
    dropBase();
    grabbed = null;
    cancelAnimationFrame(frame);
    frame = 0;
    closeResult();
  }

  // ---- 設定の表示と保存 ----

  function fill() {
    const { layout, doll, dolls, set } = now;
    $('#compose-stage').style.setProperty('--ratio', set.width / set.height);
    $('#compose-fixed').checked = !layout.auto;
    $('#compose-flip').checked = layout.flip;
    $('#crop-ratio').value = layout.cropRatio ?? 'free';
    $('#compose-doll').replaceChildren(...[{ id: '', name: '選んでください' }, ...dolls].map((d) => Object.assign(document.createElement('option'), { value: d.id, textContent: d.name })));
    $('#compose-doll').value = doll?.id ?? '';
    $('#compose-who-buttons').replaceChildren(...dolls.map((d) => el('button', { type: 'button', className: 'btn btn-small', textContent: `${d.name}（${d.height} cm）`, onclick: () => {
      $('#compose-doll').value = d.id;
      $('#compose-doll').dispatchEvent(new Event('change'));
    } })));
    $('#compose-who-none').hidden = dolls.length > 0;
    fillPart();
    chooseItem(item.full && layout.part === 'up' ? 'factor' : item.key);
    fillCamera();
    fillHeight();
    $('#compose-custom-cm').value = layout.customHeight ?? '';
    $('#compose-surface').value = layout.surfaceHeight || '';
    for (const e of ['#compose-custom-error', '#compose-surface-error']) $(e).hidden = true;
    fillFinish();
    picked = -1;
    fillDeco();
  }

  // 写っている範囲で変わる、画面の文と欄
  function fillPart() {
    const up = now.layout.part === 'up';
    $('#compose-part').value = now.layout.part;
    $('#compose-hint').textContent = up ? '左の見本をドラッグすると、ドールが動きます。切り抜きの切れ目は、写真の端の外に出します。' : '左の見本をドラッグすると、ドールが動きます。奥（上）へ動かすと小さく、手前（下）へ動かすと大きくなります。';
    for (const b of $('#adjust-items').children) b.hidden = up && ITEMS.find((i) => i.key === b.dataset.key).full;
    $('#compose-fixed-field').hidden = $('#compose-grid-field').hidden = $('#compose-camera-field').hidden = $('#marks-details').hidden = up;
  }

  function fillCamera() {
    const { id, cameraHeight } = now.set, standing = Store.standingHeight(), camera = Shot.cameraValue(now.set, standing);
    $('#compose-camera').replaceChildren(...Shot.cameraOptions(standing).map((o) => Object.assign(document.createElement('option'), { value: o.value, textContent: o.label, disabled: o.disabled })));
    $('#compose-camera').value = camera;
    $('#compose-camera-custom').hidden = camera !== 'custom';
    $('#compose-camera-cm').value = cameraHeight;
    $('#compose-camera-error').hidden = true;
    $('#compose-camera-line').href = `#line/${id}/height/${now.take.id}`;
    $('#compose-slope-line').href = `#line/${id}/slope/${now.take.id}`;
  }

  function fillHeight() {
    const { layout, doll } = now;
    const options = [['height', doll ? `身長（${doll.height} cm）` : '身長'], ['custom', '数値で入力（座り・手持ちなど）']];
    $('#compose-height').replaceChildren(...options.map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
    $('#compose-height').value = layout.heightMode;
    $('#compose-custom').hidden = layout.heightMode !== 'custom';
  }

  // 背景のドールまでの距離と、家でドールを撮った距離を比べる（遠近感）
  function showDistance(p) {
    const gap = now.layout.part === 'up' ? null : Compose.distanceGap(p.distance, Compose.homeDistance(now), p.grow ?? 1), el = $('#compose-distance');
    el.hidden = !gap;
    if (!gap) return;
    const m = (cm) => (cm < 100 ? `約 ${Math.round(cm)}cm` : `約 ${(cm / 100).toFixed(1)}m`), big = p.grow > 1.02;
    const want = big ? `この大きさに合う距離（${m(gap.want)}。背景での${m(gap.far)}を、ドールの大きさに縮めた値）` : `背景のドールまでの距離（${m(gap.far)}）`;
    el.textContent = gap.near
      ? `家でドールを撮った距離（${m(gap.home)}）が、${want}よりかなり近いため、遠近感が合わないことがあります。撮り直すときは、カメラの高さをドールに対して同じに保ち、できるだけ離れて撮ってください。`
      : big ? `家でドールを撮った距離は${m(gap.home)}、この大きさに合う距離は${m(gap.want)}です。` : `家でドールを撮った距離は${m(gap.home)}、背景のドールまでは${m(gap.far)}です。`;
    el.dataset.level = gap.near ? 'fix' : 'ok';
  }

  // 手前に寄せるとドール写真を引き伸ばすので、ぼやけやすい大きさになったら知らせる
  const STRETCH = 2; // 書き出す画像で、切り抜きの1画素がこの倍率を超えたら知らせる（仮の目安）
  function showStretch({ matrix: [a, b] }) {
    const { set, layout } = now, scale = Math.hypot(a, b) * (Scene.box(now).width / Crop.fit(layout.crop, set).width), el = $('#compose-stretch');
    el.hidden = layout.part === 'up' || scale <= STRETCH;
    el.textContent = el.hidden ? '' : `ドール写真を約 ${scale.toFixed(1)}倍に引き伸ばしているので、ぼやけて見えることがあります。もっと寄せたいときは、ドールに近づいて撮った写真を使うときれいです。`;
  }

  function message(text) {
    $('#compose-error').textContent = text;
    $('#compose-error').hidden = !text;
  }

  // 大きさを「何cmの人として立たせるか」で決められるか（全身で、大きさと身長が分かり、位置に連動させているとき）
  const byLife = () => now.layout.auto && now.placed.life !== null;
  const isReal = (p) => Math.abs(p.grow - 1) < 0.01;
  const lifeText = (p) => (isReal(p) ? `実物大（${Math.round(p.life)}cm）です。` : `身長 ${Math.round(p.life)}cm の人の大きさです（実物大の約 ${p.grow.toFixed(1)}倍）。`);

  // ドールごとに、最後に選んだ身長を、背景の種類（家の中・外）ごとに覚える（undefined は、まだ選んでいない）。
  // value は、立って撮った背景での値（Life.toKeep）
  function keepLife(value) {
    if (!now.doll || Life.kept(now.doll, now.set) === value) return;
    now.doll.lives = Life.withKept(now.doll, now.set, value);
    dollLife = now.doll;
  }

  // 見立ての身長を決める（cm。0 か実際の身長なら実物大）。次に加える写真の初めの値にもする
  function setLife(cm) {
    const real = Life.body(now.layout, now.doll), life = !cm || Math.abs(cm - real) < 0.5 ? 0 : clamp(cm, ...Life.RANGE);
    Object.assign(now.layout, { life, lifeAuto: false, factor: 1 });
    if (now.doll) keepLife(Life.toKeep(now.doll, now.set, life));
    update();
  }

  // 背景の画素 p が、窓のガラスの中か
  function inPane(p) {
    const m = now.window, k = m.width / now.set.width, x = Math.floor(p.x * k), y = Math.floor(p.y * k);
    return x >= 0 && y >= 0 && x < m.width && y < m.height && m.data[y * m.width + x] > 127;
  }

  // 計算し直して描く。save が true なら、少し待ってからまとめて保存する
  function update(save = true) {
    const { layout } = now;
    const p = Scene.place(now);
    dispatchEvent(new Event('composechange')); // 見くらべて選ぶ・丸い台を消すの画面に知らせる
    const ratio = p.computed ? Math.round((p.height / p.computed) * 100) : null;
    const up = layout.part === 'up', open = up && Compose.cutVisible({ ...now, cut: now.sides }, p.matrix, Mask.painted(now.window) ? inPane : null);
    const { upper } = layout; // 手前に寄せて、足元が写真の外に出ているとき
    const where = up ? 'ドールを撮ったときと同じ距離に置いています' : `カメラの高さ ${now.set.cameraHeight}cm、${Shot.resolve(now.set).slope ? `${Shot.slopeText(now.set.slope.angle)}、` : ''}ドールまで約 ${(p.distance / 100).toFixed(1)}m${upper ? `（足元は写真の外。上から約 ${Math.round(upper.share * 100)}% が写ります）` : ''}`;
    // 大きさを変えずに動かしたとき、その場所の大きさと大きく違えば、浮いて見えやすいことを知らせる
    const floating = !up && !layout.auto && (p.reason === 'horizon' || (ratio !== null && (ratio < 80 || ratio > 125)));
    const unset = !up && Shot.cameraUnset(now.set);
    // ドールを選んでいないために大きさが決まらないときは、見本のすぐ上で選べるようにする
    const who = p.reason === 'doll' && !now.doll && layout.heightMode === 'height';
    $('#compose-who').hidden = !who;
    $('#compose-info').textContent = (unset ? '「背景を撮ったカメラの高さ」を選んでください。立って撮った高さで仮に計算しています。' : '') + (who ? '写っているドールを選んでいないため、大きさは仮の値です。' : p.reason ? REASONS[p.reason] : `${where}。${byLife() ? lifeText(p) : ratio === 100 ? '計算どおりの大きさです。' : `計算した大きさの ${ratio}% です。`}`)
      + (floating ? 'この場所に立つ大きさと違うため、浮いて見えることがあります。' : '')
      + (open ? '切り抜きの切れ目が写真の中に見えています。写真の端の外まで動かしてください。' : '');
    $('#compose-info').classList.toggle('warn', Boolean(p.reason) || open || unset || floating);
    brief = who ? '大きさは仮の値です' : p.reason ? '大きさを計算できません'
      : `${byLife() ? (isReal(p) ? `実物大（${Math.round(p.life)}cm）` : `身長 ${Math.round(p.life)}cm の人の大きさ`) : ratio === 100 ? '計算どおりの大きさ' : `計算した大きさの ${ratio}%`}${up ? '' : `・ドールまで約 ${(p.distance / 100).toFixed(1)}m`}`;
    showBrief();
    $('#size-real').hidden = !byLife() || isReal(p);
    // 距離は、位置に連動した大きさを計算できるときだけ動かせる
    const far = !up && layout.auto && p.distance !== null;
    $('#adjust-items').querySelector('[data-key=distance]').hidden = !far;
    if (!far && item.key === 'distance') chooseItem('factor');
    fillItem();
    const look = Take.match(now.set, { ...now.take, layout }).items[0];
    $('#compose-look').hidden = look.key !== 'lookDown' && !up;
    $('#compose-look').textContent = look.message;
    $('#compose-look').dataset.level = look.level;
    showStretch(p);
    showDistance(p);
    finishNotes();
    fillPane();
    showCrop();
    draw();
    settleSoon();
    if (!save) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, SAVE_DELAY);
  }

  // 見本の下の1行：今の大きさの要約。text を渡すと、しばらくその文に替える
  let brief = '', tellTimer = null;
  function showBrief() { if (!tellTimer && $('#compose-sum').textContent !== brief) $('#compose-sum').textContent = brief; }
  function tell(text) {
    clearTimeout(tellTimer);
    $('#compose-sum').textContent = text;
    tellTimer = setTimeout(() => { tellTimer = null; showBrief(); }, 4000);
  }

  // ---- 元に戻す・やり直す ----
  // 合成で変えたことを、1回の操作ごとに覚える（合成を開いている間だけ）：置き方・トリミング・飾り（layout）、仕上げ、写っているドール、
  // 消した所・くっきり残す所・手前に重ねる所・窓の中。
  // カメラの高さと坂は撮影セットの値だが、この画面で変えた分は同じように戻す（ほかの合成にも、戻した値が反映される）
  const SET_KEYS = ['cameraHeight', 'cameraChosen', 'slope'];
  const history = History.create();
  // マスクは大きいので、記録には版の番号だけを入れ、写しは番号ごとに1つだけ持つ
  const kept = new Map(); // 版の番号 → マスクの写し（変えない）
  const MASKS = {
    erase: { now: () => now.erase, copy: (m) => m }, // now.erase と now.sharp は、なぞり終えるたびに作る写し
    sharp: { now: () => now.sharp, copy: (m) => m },
    fg: { now: () => now.foreground, copy: (m) => PICKS.fg.copy(m) },
    pane: { now: () => now.window, copy: (m) => PICKS.pane.copy(m) },
  };
  const paneValues = (m) => m && { glass: m.glass, out: m.out, reflect: m.reflect, room: m.room, warmth: m.warmth };
  function placement() {
    const { upper, ...layout } = now.layout, masks = {}; // upper は置くたびに計算する値
    let added = false;
    for (const [key, { now: get, copy }] of Object.entries(MASKS)) {
      const m = get();
      masks[key] = m?.version ?? 0;
      if (m && !kept.has(m.version)) { kept.set(m.version, copy(m)); added = true; }
    }
    if (added && kept.size > 8) dropMasks(masks);
    return {
      layout, set: Object.fromEntries(SET_KEYS.map((k) => [k, now.set[k]])), doll: now.doll?.id ?? null, keep: Life.kept(now.doll, now.set),
      finish: now.touched ? now.finish : null, masks, pane: paneValues(now.window), // 手で変えていない仕上げは、戻すときに決め直す（奥行きの推定が終わったときなどに変わるため）
    };
  }
  // 記録にも今の状態にもないマスクの写しを捨てる
  function dropMasks(current) {
    const used = new Set([current, ...history.all().map((v) => v.masks)].flatMap((m) => Object.values(m)));
    for (const id of kept.keys()) if (!used.has(id)) kept.delete(id);
  }
  const showUndo = () => { $('#compose-undo').disabled = !history.any(); $('#compose-redo').disabled = !history.anyAhead(); };
  // 変え終わったら覚える（ドラッグの途中と、スライダーを動かしている途中は、離すまで待つ）
  let holding = false, settleTimer = null;
  const busy = () => dragging || sliding || holding;
  function settle() {
    if (!now || busy()) return;
    clearTimeout(settleTimer);
    settleTimer = null;
    history.settle(placement());
    showUndo();
  }
  function settleSoon() { clearTimeout(settleTimer); settleTimer = setTimeout(settle, SAVE_DELAY); }
  addEventListener('pointerdown', (e) => {
    holding = false;
    settle(); // 続けて押したときも、前の操作と分けて数える
    holding = Boolean(e.target.closest?.('#compose-body')) && e.target.matches('input[type=range], canvas');
  }, true);
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { if (holding) { holding = false; settleSoon(); } }, true);

  function travel(way) {
    if (!now || busy()) return;
    const to = history[way](placement());
    if (to) restore(to);
    showUndo();
  }
  function restore(to) {
    const { layout } = now, chosen = picked, { masks } = placement();
    for (const k of Object.keys(layout)) delete layout[k];
    Object.assign(layout, to.layout);
    if (to.doll !== (now.doll?.id ?? null)) now.doll = now.dolls.find((d) => d.id === to.doll) ?? null;
    if (SET_KEYS.some((k) => JSON.stringify(to.set[k]) !== JSON.stringify(now.set[k]))) {
      const old = Object.fromEntries(SET_KEYS.map((k) => [k, to.set[k]])); // 値のなかった項目は undefined に戻す
      now.set = { ...now.set, ...old };
      setChanges = { ...setChanges, ...old };
    }
    keepLife(to.keep);
    points = [];
    for (const key of Object.keys(MASKS)) if (to.masks[key] !== masks[key]) restoreMask(key, kept.get(to.masks[key]) ?? null);
    if (now.window && to.pane && JSON.stringify(to.pane) !== JSON.stringify(paneValues(now.window))) { Object.assign(now.window, to.pane); savePickSoon('pane'); }
    now.touched = Boolean(to.finish);
    now.finish = to.finish ?? Scene.initialFinish(now, layout);
    for (const name of ['finish', 'erase', 'sharp']) forgetBefore(name);
    fill();
    picked = chosen;
    fillDeco();
    for (const t of Object.keys(PICKS)) showPick(t);
    update();
    history.amend(placement());
  }
  function restoreMask(key, m) {
    if (key === 'erase') {
      now.eraseMask = m && { width: m.width, height: m.height, data: m.data.slice() };
      now.erase = m;
      forgetErased();
      fitErased();
      clearTimeout(eraseTimer);
      eraseTimer = setTimeout(saveErase, SAVE_DELAY);
      dispatchEvent(new Event('erasechange'));
    } else if (key === 'sharp') {
      now.sharpMask = m && { width: m.width, height: m.height, data: m.data.slice() };
      now.sharp = m;
      forgetSharp();
      clearTimeout(sharpTimer);
      sharpTimer = setTimeout(saveSharp, SAVE_DELAY);
    } else {
      const { field, copy, past } = PICKS[key];
      now[field] = m && copy(m);
      past.length = 0; // 「1つ戻す」の記録とは、つながらなくなる
      if (key === 'pane') { glassPast.length = 0; glass = Glass.EMPTY; }
      savePickSoon(key);
    }
  }
  $('#compose-undo').addEventListener('click', () => travel('undo'));
  $('#compose-redo').addEventListener('click', () => travel('redo'));

  // ---- キー：Ctrl＋Z・Ctrl＋Y（Ctrl＋Shift＋Z）で元に戻す・やり直す。文字を入力している間は、入力欄の働きのまま ----
  const typing = () => document.activeElement?.matches('textarea, input:not([type=range], [type=checkbox], [type=radio], [type=button])');
  const usable = () => Boolean(now) && !document.querySelector('dialog[open]');
  addEventListener('keydown', (e) => {
    if (!usable() || typing() || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase(), way = key === 'z' ? (e.shiftKey ? 'redo' : 'undo') : key === 'y' && !e.shiftKey ? 'redo' : null;
    if (!way) return;
    e.preventDefault();
    travel(way);
  });

  let dollLife = null; // 見立ての身長（lives）をまだ保存していないドール
  let setChanges = null; // まだ保存していない、撮影セットの値（カメラの高さと坂）
  function flush() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    settle();
    const { take, layout, doll, finish, touched, set } = now;
    if (dollLife) {
      Store.saveDoll({ lives: dollLife.lives }, dollLife).catch((e) => { console.error(e); message('ドールの大きさの好みを保存できませんでした。端末の空き容量を確かめてください。'); });
      dollLife = null;
    }
    if (setChanges) {
      Store.updateSet(set.id, setChanges).catch((e) => {
        console.error(e);
        message('カメラの高さや坂を保存できませんでした。端末の空き容量を確かめてください。');
      });
      setChanges = null;
    }
    // 仕上げを変えるまでは保存しない（撮影セットの天候を変えたら、初めの値も変わるように）
    Store.updateTake(take.id, { layout: structuredClone(layout), finish: touched ? { ...finish } : null, dollId: doll?.id ?? null }).catch((e) => {
      console.error(e);
      message('置き方を保存できませんでした。端末の空き容量を確かめてください。');
    });
  }

  // ---- 描画 ----

  // 画面（CSS の px）と背景の画素の関係：画面 = 背景 × k + (x, y)
  function viewport() {
    const { set } = now, { width, height } = Pad.size($('#compose-canvas'));
    const k = Math.max(width / set.width, height / set.height) * zoom; // 端の1列が描かれずに残らないように、大きいほうに合わせる
    const offset = (size, full, at) => Math.min(0, Math.max(size - full * k, size / 2 - at * k));
    return center ? { k, x: offset(width, set.width, center.x), y: offset(height, set.height, center.y) } : { k, x: 0, y: 0 };
  }

  function draw() { frame ||= requestAnimationFrame(() => { frame = 0; if (now) { drawStage(); drawMarks(); } }); }

  function drawStage() {
    const canvas = $('#compose-canvas'), { dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), v = viewport();
    canvas.classList.toggle('free', movable() || onItem()); // ドールや、置いた飾りを動かせるときのカーソル
    canvas.classList.toggle('idle', !movable() && !painting && !cropping);
    // 置いた飾りを動かしている間は、その下が変わらないので、一度描いたものを使い回す（写真を描き直すと重い）
    if (grabbed?.base && (grabbed.base.width !== canvas.width || grabbed.base.height !== canvas.height)) dropBase(); // 途中で窓の大きさが変わった
    if (grabbed?.base) {
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.drawImage(grabbed.base, 0, 0);
      drawItems(x, dpr, v);
      return;
    }
    x.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);
    // 前景や窓をブラシでなぞっている間は、なぞる前のまま描き（色の印だけを足す）、離したときに作り直す（毎回作り直すと重い）
    const { held } = now;
    now.layers.paint(x, held ? { ...now, [held.field]: held.version === null ? null : { ...now[held.field], version: held.version } } : now);
    const sizing = panel === 'size'; // ます目と枠は、大きさを決めるときだけ出す
    const grid = sizing && ($('#compose-grid').checked || gridTimer) ? Compose.grid(now) : null;
    if (grid) {
      for (const [style, w] of [['rgba(0,0,0,.45)', 2.4], ['rgba(255,255,255,.85)', 1]]) {
        x.strokeStyle = style;
        x.lineWidth = w / v.k;
        x.beginPath();
        for (const [a, b] of grid.lines) { x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); }
        x.stroke();
      }
    }
    $('#compose-grid-label').textContent = `地面のます目を表示${grid ? `（1ます ${grid.size}cm）` : ''}`;
    if (sizing && $('#compose-frame').checked && now.placed.frame) {
      Pad.stroke(x, 1.5 / v.k, () => { now.placed.frame.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.closePath(); });
    }
    if (PICKS[painting]) {
      // 囲む・クリックで選ぶ間は、ドールに隠れた柱や窓枠も見えるように、背景をドールの上に薄く重ねる
      if (picking()) { x.save(); x.globalAlpha = 0.65; x.drawImage(now.bg, 0, 0, now.set.width, now.set.height); x.restore(); }
      drawSelection(x);
      drawPoints(x, v.k);
      if (boxing()) drawBoxes(x, v.k);
    }
    if (painting === 'erase') drawErased(x);
    if (painting === 'sharp') drawSharp(x);
    drawCrop(x, v);
    if (grabbed) {
      grabbed.base = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
      grabbed.base.getContext('2d').drawImage(canvas, 0, 0);
    }
    if (!painting) drawItems(x, dpr, v); // なぞる・選ぶ間は、下の写真が隠れないように出さない
  }

  // 背景を、前景マスクの大きさに縮めた画素
  function maskPixels() {
    if (!now.maskBg) {
      const { width, height } = Mask.size(now.set), c = Object.assign(document.createElement('canvas'), { width, height }), cx = c.getContext('2d', { willReadFrequently: true });
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(now.bg, 0, 0, width, height);
      now.maskBg = cx.getImageData(0, 0, width, height).data;
      c.width = c.height = 0;
    }
    return now.maskBg;
  }

  // 選んでいる間は、選んだ所を色で示す（マスクの大きさで作る）
  function drawSelection(x) {
    const { field, strength, color } = PICKS[painting], m = now[field];
    if (!m) return;
    if (now.selection?.version !== m.version) {
      const c = now.selection?.canvas ?? Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d');
      const image = cx.createImageData(m.width, m.height), d = image.data, b = maskPixels();
      for (let i = 0, o = 0; o < b.length; i++, o += 4) {
        const a = strength(m, i, b[o], b[o + 1], b[o + 2]);
        if (!a) continue;
        [d[o], d[o + 1], d[o + 2]] = color; d[o + 3] = Math.round(a * 150);
      }
      cx.putImageData(image, 0, 0);
      now.selection = { version: m.version, canvas: c };
    }
    x.drawImage(now.selection.canvas, 0, 0, now.set.width, now.set.height);
  }

  // なぞる道具を選ぶ（TOOLS のどれか。やめるときは false）
  function setPainting(tool) {
    painting = tool;
    for (const t of TOOLS) {
      const on = tool === t;
      $(`#${t}-edit`).setAttribute('aria-pressed', String(on));
      $(`#${t}-edit`).textContent = editLabel(t, on);
      $(`#${t}-hint`).hidden = !on;
    }
    points = [];
    for (const t of Object.keys(PICKS)) showPick(t);
    if (tool === 'pane') startGlass();
    if (tool) $('#compose-canvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    draw();
  }

  // ---- 「すべて戻す」「初めの値に戻す」などの直後の「元に戻す」 ----
  // 押す前の値を1つだけ覚え、同じ物を次に変えたときと、画面を離れたときに忘れる
  const before = {}; // 'finish'・'erase'・'sharp' → 押す前の値
  function remember(name, value) { before[name] = value; $(`#${name}-undo`).hidden = false; }
  function forgetBefore(name) { delete before[name]; $(`#${name}-undo`).hidden = true; }

  // ---- 切り抜きの消しブラシ ----

  // なぞっている間は、消す所を青で示す（消しマスクの大きさで作り、ドールと同じ置き方で描く）。切り抜きの不透明な所ほど濃く示す
  function drawErased(x) {
    const m = now.eraseMask, { cutout } = now.take;
    if (!m) return;
    if (!now.eraseShown) {
      if (!now.cutAlpha) {
        const c = Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d', { willReadFrequently: true });
        cx.drawImage(now.cut, 0, 0, m.width, m.height);
        const d = cx.getImageData(0, 0, m.width, m.height).data;
        now.cutAlpha = new Uint8Array(m.width * m.height).map((_, i) => d[i * 4 + 3]);
        c.width = c.height = 0;
      }
      const c = Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d');
      const image = cx.createImageData(m.width, m.height), d = image.data;
      for (let i = 0, o = 0; i < m.data.length; i++, o += 4) {
        if (!m.data[i]) continue;
        d[o] = 40; d[o + 1] = 120; d[o + 2] = 255; d[o + 3] = Math.round((m.data[i] / 255) * (0.3 + (0.7 * now.cutAlpha[i]) / 255) * 170);
      }
      cx.putImageData(image, 0, 0);
      now.eraseShown = c;
    }
    x.save();
    x.transform(...now.placed.matrix);
    x.drawImage(now.eraseShown, 0, 0, cutout.width, cutout.height);
    x.restore();
  }

  // 消しマスクを、指の位置 a から b までなぞる（背景の画素）。置き方の逆変換で切り抜きの画素に直す。ブラシの太さは画面の大きさで決める
  function eraseTo(a, b) {
    const { cutout } = now.take, [ma, mb, mc, md, me, mf] = now.placed.matrix, det = ma * md - mb * mc;
    if (!det) return;
    now.eraseMask ??= Mask.createSingle(cutout);
    const m = now.eraseMask, s = m.width / cutout.width, { k } = viewport();
    const toCut = (p) => { const x = p.x - me, y = p.y - mf; return { x: ((md * x - mc * y) / det) * s, y: ((ma * y - mb * x) / det) * s }; };
    const radius = (((3 + Number($('#erase-size').value) * 0.3) / k) / Math.sqrt(Math.abs(det))) * s;
    Mask.strokeSingle(m, toCut(a), toCut(b), radius, $('#erase-mode').value === 'restore');
    forgetErased();
    draw();
  }
  function forgetErased() { if (now.eraseShown) now.eraseShown.width = now.eraseShown.height = 0; now.eraseShown = null; }

  // 指を離したとき：ドールから消し、消したあとの切り抜きで枠と印を決め直す（印を手で動かしていれば、印はそのまま）
  function finishErase() {
    forgetBefore('erase');
    now.erase = Scene.snapshot(now.eraseMask);
    const { auto } = now, next = fitErased();
    if (next) {
      const same = (p, q) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01, { marks } = now.layout;
      if (same(marks.top, auto.top) && same(marks.foot, auto.foot)) now.layout.marks = { top: next.top, foot: next.foot };
    }
    update();
    clearTimeout(eraseTimer);
    eraseTimer = setTimeout(saveErase, SAVE_DELAY);
  }
  // 消したあとの切り抜きで、枠を決め直す。すべて消したときは、前の枠のままにして null を返す
  function fitErased() {
    const next = Scene.scan(now.pixels, now.take.cutout, now.erase);
    if (next) Object.assign(now, { auto: next, box: next.box, sides: next.sides });
    return next;
  }

  // 消しマスクの写し（まだ消していなければ null）と、消しマスクを丸ごと入れ替える（丸い台を消す。pc/stand-view.js）
  const erased = () => (now.eraseMask ? { width: now.eraseMask.width, height: now.eraseMask.height, data: now.eraseMask.data.slice() } : null);
  function setErased(mask) {
    now.eraseMask = mask;
    forgetErased();
    finishErase();
  }

  function saveErase() {
    clearTimeout(eraseTimer);
    eraseTimer = 0;
    const { take, erase } = now ?? {};
    if (!take) return;
    const value = erase ? { width: erase.width, height: erase.height, data: erase.data.slice() } : null;
    take.erase = value;
    Store.updateTake(take.id, { erase: value }).then(() => { $('#erase-error').hidden = true; }).catch((e) => {
      console.error(e);
      $('#erase-error').hidden = false;
    });
  }

  // ---- 背景をくっきり残す所 ----
  // now.sharp は描くのに使う写し、now.sharpMask はなぞっているマスク、now.sharpShown は見本に出す印

  function forgetSharp() { if (now.sharpShown) now.sharpShown.width = now.sharpShown.height = 0; now.sharpShown = null; }

  // なぞっている間は、塗った所を黄色で示す（マスクの大きさで作る）
  function drawSharp(x) {
    const m = now.sharpMask;
    if (!m) return;
    if (!now.sharpShown) {
      const c = Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d'), image = cx.createImageData(m.width, m.height), d = image.data;
      for (let i = 0, o = 0; i < m.data.length; i++, o += 4) {
        if (!m.data[i]) continue;
        d[o] = 255; d[o + 1] = 200; d[o + 2] = 0; d[o + 3] = Math.round((m.data[i] / 255) * 150);
      }
      cx.putImageData(image, 0, 0);
      now.sharpShown = c;
    }
    x.drawImage(now.sharpShown, 0, 0, now.set.width, now.set.height);
  }

  // 指の位置 a から b までなぞる（背景の画素）。ブラシの太さは画面の大きさで決める
  function sharpTo(a, b) {
    const { set } = now, back = $('#sharp-mode').value === 'restore', { k } = viewport();
    if (back && !now.sharpMask) return;
    const m = (now.sharpMask ??= Mask.createSingle(set)), s = m.width / set.width, radius = ((4 + Number($('#sharp-size').value) * 0.36) / k) * s;
    Mask.strokeSingle(m, { x: a.x * s, y: a.y * s }, { x: b.x * s, y: b.y * s }, radius, back);
    forgetSharp();
    draw();
  }

  function finishSharp() {
    forgetBefore('sharp');
    now.sharp = Scene.snapshot(now.sharpMask);
    draw();
    settleSoon();
    clearTimeout(sharpTimer);
    sharpTimer = setTimeout(saveSharp, SAVE_DELAY);
  }

  function saveSharp() {
    clearTimeout(sharpTimer);
    sharpTimer = 0;
    const { take, sharp: m } = now ?? {};
    if (!take) return;
    take.sharp = m ? { width: m.width, height: m.height, data: m.data.slice() } : null;
    Store.updateTake(take.id, { sharp: take.sharp }).then(() => { $('#sharp-error').hidden = true; }).catch((e) => {
      console.error(e);
      $('#sharp-error').hidden = false;
    });
  }

  // 消した所を、不透明さに消した強さを持つ画像にする（印の画面で使う）
  function eraseImage() {
    const e = now.erase;
    if (!e) return null;
    if (now.eraseImage?.version !== e.version) {
      const c = now.eraseImage?.canvas ?? document.createElement('canvas');
      Object.assign(c, { width: e.width, height: e.height });
      const cx = c.getContext('2d'), image = cx.createImageData(e.width, e.height);
      for (let i = 0; i < e.data.length; i++) image.data[i * 4 + 3] = e.data[i];
      cx.putImageData(image, 0, 0);
      now.eraseImage = { version: e.version, canvas: c };
    }
    return now.eraseImage.canvas;
  }

  // ---- 背景の中で選ぶ所（手前に重ねる・窓の中に置く） ----
  // 選び方（なぞる・角をつないで囲む・クリック）は共通で、選んだ所を入れるマスクだけが違う。欄の部品の id は、道具の名前で始める

  const PICKS = {
    // 手前に重ねる：now.foreground（前景マスク。js/mask.js）
    fg: {
      field: 'foreground', color: [255, 40, 140], past: [], timer: 0,
      hints: {
        color: '左の見本をなぞります。手前に重ねる所は桃色で示します。細い草は見本を拡大してからなぞると楽です。',
        corner: '手前に来る柱などの角を、左の見本で順にクリックします。初めの角をもう一度クリックするか、「囲みを閉じる」で決まります。ドールは薄く表示します。',
        outside: 'ドールが見える開いた所（アーチの内側）の角を、順にクリックします。足元の地面は、影が切れないように広めに囲みます。初めの角をもう一度クリックするか、「囲みを閉じる」で、外側がすべて手前になります。',
        pick: '手前に来る柱や壁をクリックします。色の近い、つながった所を選びます。日なたと陰に分かれているときは、それぞれクリックします。ドールは薄く表示します。',
        erase: '手前に重ねるのをやめる所をなぞります。',
      },
      create: () => Mask.create(now.set),
      add: (m, area) => Area.add(m, area),
      stroke: (m, a, b, radius, mode) => Mask.stroke(m, a, b, radius, mode),
      copy: (m) => ({ ...m, color: m.color.slice(), dry: m.dry.slice(), whole: m.whole.slice() }),
      strength: (m, i, r, g, b) => Mask.strength(r, g, b, m.color[i], m.dry[i], m.whole[i]),
      pack: (m) => (Mask.bounds(m) ? { width: m.width, height: m.height, color: m.color.slice(), dry: m.dry.slice(), whole: m.whole.slice() } : null),
      changed: () => {},
    },
    // 窓の中に置く：now.window（js/pane.js）
    pane: {
      field: 'window', color: [0, 150, 255], past: [], timer: 0,
      hints: {
        box: 'ガラスを1枚ずつ、左の見本でドラッグして囲みます。ぴったりか、少し大きめに囲みます。足りない所はクリックで足し、はみ出した所は右クリックで外します。',
        corner: 'ガラスの角を、左の見本で順にクリックします。窓枠・桟・カーテンは囲みに入れません。初めの角をもう一度クリックするか、「囲みを閉じる」で決まります。',
        pick: 'ガラスをクリックします。色の近い、つながった所を選びます。景色が明るく映ったガラスは「角をつないで囲む」が向いています。',
        whole: '左の見本のガラスをなぞります。選んだ所は青で示します。',
        erase: '選びすぎた所をなぞります。',
      },
      create: () => Pane.create(now.set),
      add: (m, area) => Pane.add(m, area),
      stroke: (m, a, b, radius, mode) => Mask.strokeSingle(m, a, b, radius, mode === 'erase'),
      copy: (m) => ({ ...m, data: m.data.slice() }),
      strength: (m, i) => m.data[i] / 255,
      pack: (m) => Pane.pack(m),
      changed: () => changedPane(),
      revive: (m, { glass, reflect, room, warmth }) => Object.assign(m, { glass, reflect, room, warmth }), // 「1つ戻す」で戻すのは選んだ所だけ
    },
  };
  let points = []; // 囲んでいる途中の角（背景の画素）
  const modeOf = (t) => $(`#${t}-mode`).value;
  const brushed = (t) => !['box', 'corner', 'outside', 'pick'].includes(modeOf(t)); // なぞって選ぶ選び方か
  const picking = () => Boolean(PICKS[painting]) && !brushed(painting); // 囲む・クリックで選んでいる途中か

  // 指の位置 a から b までなぞる（背景の画素）。ブラシの太さは画面の大きさで決める（拡大していれば細かく塗れる）
  function pickStroke(t, a, b) {
    const { field, create, stroke: paint } = PICKS[t], m = (now[field] ??= create()), s = m.width / now.set.width;
    const radius = ((4 + Number($(`#${t}-size`).value) * 0.36) / viewport().k) * s;
    paint(m, { x: a.x * s, y: a.y * s }, { x: b.x * s, y: b.y * s }, radius, modeOf(t));
    Scene.stamp(m);
    draw();
  }
  function showPick(t, text = `${PICKS[t].hints[modeOf(t)] ?? PICKS[t].hints.color}終わったら「選び終える」を押します。`) {
    const mode = modeOf(t), lines = mode === 'corner' || mode === 'outside', mine = painting === t ? points : [];
    $(`#${t}-size-field`).hidden = !brushed(t);
    $(`#${t}-near-field`).hidden = mode !== 'pick';
    $(`#${t}-close`).hidden = !lines || painting !== t;
    $(`#${t}-close`).disabled = mine.length < 3;
    $(`#${t}-undo`).disabled = !PICKS[t].past.length && !mine.length;
    $(`#${t}-hint`).textContent = text;
    if (t === 'pane') showGlassFiles();
  }
  // 変える前のマスクを覚える
  function keepPick(t) {
    const { field, copy, past } = PICKS[t], m = now[field];
    past.push(m ? copy(m) : null);
    if (past.length > 10) past.shift();
    if (t !== 'pane') return;
    glassPast.push(glass);
    if (glassPast.length > past.length) glassPast.shift();
    glass = Glass.EMPTY; // ほかの選び方で変えたら、枠で囲んだガラスを直す続きはできない（枠で囲んだときは、このあとで入れる）
  }
  function savePickSoon(t) { settleSoon(); clearTimeout(PICKS[t].timer); PICKS[t].timer = setTimeout(() => savePick(t), SAVE_DELAY); }
  function addArea(t, area) {
    const { field, create, add, changed } = PICKS[t];
    keepPick(t);
    now[field] ??= create();
    add(now[field], area);
    Scene.stamp(now[field]);
    savePickSoon(t);
    changed();
  }
  function closeCorners(t) {
    if (!now || points.length < 3) return;
    const { width, height } = Mask.size(now.set), s = width / now.set.width;
    addArea(t, Area.polygon(width, height, points.map((p) => ({ x: p.x * s, y: p.y * s })), modeOf(t) === 'outside'));
    points = [];
    showPick(t, '選びました。続けて、ほかの所も選べます。違っていたら「1つ戻す」を押します。終わったら「選び終える」を押します。');
    draw();
  }
  function pickAt(t, p) {
    const { set } = now;
    if (p.x < 0 || p.y < 0 || p.x >= set.width || p.y >= set.height) return;
    const { width, height } = Mask.size(set), s = width / set.width;
    const area = Area.pick(maskPixels(), width, height, p.x * s, p.y * s, Number($(`#${t}-near`).value));
    addArea(t, area);
    showPick(t, area.reduce((n, v) => n + v, 0) / 255 / area.length > 0.4
      ? '広がりすぎたようです。「1つ戻す」を押し、「クリックで広がる範囲」を小さくしてください。'
      : '選びました。はみ出したら「1つ戻す」、足りなければ続けてクリックします。うまく選べないときは「角をつないで囲む」を使ってください。');
    draw();
  }
  // 囲む・クリックで選ぶの、押したとき。p は背景の画素
  function pressPick(t, p) {
    if (modeOf(t) === 'pick') { pickAt(t, p); return; }
    const first = points[0], { set } = now;
    if (points.length > 2 && Math.hypot(first.x - p.x, first.y - p.y) * viewport().k < 14) { closeCorners(t); return; }
    points.push({ x: clamp(p.x, 0, set.width), y: clamp(p.y, 0, set.height) });
    showPick(t);
    draw();
  }
  // ---- ガラスを枠で囲む（機械学習。計算は js/glass.js、モデルは js/glass-model.js） ----

  let glass = Glass.EMPTY, frameBox = null; // glass：枠で囲んだガラス。frameBox：囲んでいる途中の枠 { from, to }（背景の画素）
  const glassPast = []; // PICKS.pane.past と対になる、変える前の glass
  let glassEye = null, glassWork = Promise.resolve(); // glassEye：今の背景を調べているスレッド
  let glassFiles = { missing: null, part: null, text: '' }; // missing：まだ取っていない大きさ（バイト。調べ終わるまで null）。part：取っている間の割合
  const boxing = () => painting === 'pane' && modeOf('pane') === 'box';
  const GLASS_FAILED = 'ガラスを選べませんでした。もう一度試すか、「角をつないで囲む」を使ってください。';

  function forgetGlass() {
    glassEye?.close();
    glassEye = frameBox = null;
    glass = Glass.EMPTY;
    glassPast.length = 0;
  }
  function showGlassFiles() {
    const { missing, part, text } = glassFiles, bar = $('#pane-files-progress');
    $('#pane-files').hidden = modeOf('pane') !== 'box' || !(missing || part !== null);
    $('#pane-files-text').textContent = text || `初めて使うときは、機械学習のファイル（約 ${MB(missing)} MB）をダウンロードします（写真は送りません）。`;
    bar.hidden = part === null;
    bar.value = part ?? 0;
    $('#pane-files-get').hidden = part !== null;
  }
  async function checkGlassFiles() {
    if (glassFiles.part !== null) return;
    const first = glassFiles.missing === null, missing = await GlassModel.missing(), mode = $('#pane-mode');
    glassFiles = { ...glassFiles, missing };
    if (first && !missing && mode.value === 'corner' && !points.length) { mode.value = 'box'; showPick('pane'); } // ファイルがあれば、初めの選び方にする
    showGlassFiles();
    if (first) startGlass(); // 調べ終わる前に「選ぶ」を押していた
  }
  async function getGlassFiles() {
    if (glassFiles.part !== null) return;
    const say = (part, text) => { glassFiles = { ...glassFiles, part, text }; showGlassFiles(); };
    say(0, '機械学習のファイルをダウンロードしています…');
    try {
      await GlassModel.download((done, total) => say(done / total, `機械学習のファイルをダウンロードしています… ${MB(done)} / ${MB(total)} MB`));
      say(null, '');
    } catch (e) {
      console.error(e);
      say(null, e.message === 'hash' ? 'ダウンロードしたファイルが、決まった中身と違いました。使わずに捨てました。「角をつないで囲む」を使ってください。'
        : 'ダウンロードできませんでした。通信できる所で、もう一度押してください。');
    }
    await checkGlassFiles();
    checkDepthMissing(); // 推論の道具は、奥行きの推定と共通
    startGlass();
  }
  // 「枠で囲む」で選び始めたら、背景を調べておく（1枚に1回、数秒かかる）
  function startGlass() {
    if (!now || !boxing() || glassFiles.part !== null || glassFiles.missing === null) return;
    if (glassFiles.missing) { showPick('pane', '先に、上の「ファイルをダウンロードする」を押します。'); return; }
    if (glassEye) return;
    const s = now, { width, height } = Mask.size(s.set), eye = (glassEye = GlassModel.open(maskPixels(), width, height));
    showPick('pane', '写真を調べています…（数秒かかります。待たずに囲み始められます）');
    eye.ready.then(() => { if (now === s && boxing() && !glass.panes.length && !glassAsking) showPick('pane'); }, (e) => {
      if (glassEye !== eye) return; // 画面を離れて閉じた
      console.error(e);
      eye.close();
      glassEye = null;
      if (now === s && boxing()) showPick('pane', GLASS_FAILED);
      checkGlassFiles(); // 保存したファイルが消えていることがある
    });
  }
  let glassAsking = 0; // 答えを待っている操作の数
  // 枠・クリックを1つ進める。step：{ box }、{ in }、{ out }（マスクの画素）。前の操作が終わるのを待って、順に行う
  function pickGlass(step) {
    const s = now;
    startGlass();
    if (!glassEye) return;
    glassAsking++;
    showPick('pane', '選んでいます…');
    glassWork = glassWork.then(async () => {
      if (now !== s || !glassEye) return;
      const { width, height } = Mask.size(s.set), eye = glassEye, to = Glass.target(glass, step), before = glass;
      if (!to) { showPick('pane', '枠で囲んだガラスの中を右クリックすると、そこを外します。先に囲んだ所や塗った所は「戻す（なぞる）」で消します。'); return; }
      await eye.ready;
      const answer = await eye.ask(Glass.prompt(to.pane));
      if (now !== s || glass !== before) return; // 待っている間に、画面を離れたか、ほかの操作で変えた
      const next = Glass.apply(glass, to, step, answer, width, height, s.window?.data);
      if (!next) { showPick('pane', '選べませんでした。囲み直すか、ガラスの中をクリックしてください。'); return; }
      keepPick('pane');
      glass = next;
      s.window ??= PICKS.pane.create();
      s.window.data = Glass.compose(glass, width, height);
      Scene.stamp(s.window);
      savePickSoon('pane');
      changedPane();
      showPick('pane', '選びました。足りない所はクリック、はみ出した所は右クリックします。ほかのガラスは、続けて囲みます。違っていたら「1つ戻す」を押します。終わったら「選び終える」を押します。');
    }).catch((e) => {
      if (now !== s) return;
      console.error(e);
      showPick('pane', GLASS_FAILED);
    }).finally(() => { glassAsking--; if (now) draw(); });
  }
  const onMask = (p) => { const { width, height } = Mask.size(now.set), k = width / now.set.width; return { x: clamp(p.x * k, 0, width - 1), y: clamp(p.y * k, 0, height - 1) }; };
  const inPhoto = (p) => p.x >= 0 && p.y >= 0 && p.x < now.set.width && p.y < now.set.height;
  // 囲んでいる途中の枠と、クリックした所
  function drawBoxes(x, k) {
    const s = now.set.width / Mask.size(now.set).width;
    for (const { ins, outs } of glass.panes) {
      for (const [list, color] of [[ins, '#1fae5a'], [outs, '#e23b3b']]) {
        for (const p of list) { x.beginPath(); x.arc(p.x * s, p.y * s, 5 / k, 0, Math.PI * 2); x.fillStyle = color; x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 2 / k; x.stroke(); }
      }
    }
    if (frameBox) { const b = Glass.boxOf(frameBox.from, frameBox.to); Pad.stroke(x, 2 / k, () => x.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)); }
  }
  $('#pane-files-get').addEventListener('click', getGlassFiles);
  $('#compose-canvas').addEventListener('contextmenu', (e) => {
    if (!now || !boxing()) return;
    e.preventDefault();
    const p = toPhoto(e);
    if (!dragging && inPhoto(p)) pickGlass({ out: onMask(p) });
  });

  // 囲んでいる途中の角と線
  function drawPoints(x, k) {
    if (!points.length) return;
    Pad.stroke(x, 2 / k, () => points.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))));
    points.forEach((p, i) => {
      x.beginPath();
      x.arc(p.x, p.y, (i ? 4 : 7) / k, 0, Math.PI * 2);
      x.fillStyle = '#fff';
      x.fill();
      x.strokeStyle = '#d00e57';
      x.lineWidth = 2 / k;
      x.stroke();
    });
  }

  function savePick(t) {
    const p = PICKS[t], { take } = now ?? {};
    clearTimeout(p.timer);
    p.timer = 0;
    if (!take) return;
    const m = now[p.field], value = m ? p.pack(m) : null;
    take[p.field] = value;
    settleSoon();
    Store.updateTake(take.id, { [p.field]: value }).then(() => { $(`#${t}-error`).hidden = true; }).catch((e) => {
      console.error(e);
      $(`#${t}-error`).hidden = false;
    });
  }

  // ---- 窓の中に置く ----

  const paneSliders = new Map();
  $('#pane-sliders').append(...Pane.SLIDERS.map(({ key, label }) => {
    const input = el('input', { type: 'range', id: `pane-${key}`, min: 0, max: 100, step: 1 }), output = el('output', {});
    input.addEventListener('input', () => { if (now?.window) setPane({ [key]: Number(input.value) }); });
    paneSliders.set(key, { input, output });
    return el('div', { className: 'slider' }, el('label', { htmlFor: input.id, textContent: label }), output, input);
  }));
  // ガラス・映り込み・明かりを変える
  function setPane(values) {
    const before = Pane.stateOf(now.window);
    Object.assign(now.window, values);
    savePickSoon('pane');
    changedPane(before !== Pane.stateOf(now.window));
  }
  // 選んだ所や値が変わったとき。仕上げを手で変えていなければ、初めの値を窓の中に合わせて決め直す
  function changedPane(refill = true) {
    if (refill && !now.touched) { now.finish = Scene.initialFinish(now, now.layout); fillFinish(); }
    update(false);
  }
  function fillPane() {
    const m = Mask.painted(now.window) ? now.window : null;
    $('#pane-body').hidden = !m;
    if (!m) return;
    $('#pane-glass').value = Pane.stateOf(m);
    $('#pane-sliders').hidden = $('#pane-auto').hidden = !m.glass;
    for (const [key, { input, output }] of paneSliders) {
      const v = key === 'reflect' ? now.reflect : m[key];
      input.value = v;
      output.textContent = key === 'reflect' && m.reflect === null ? `${v}（自動）` : String(v);
    }
    $('#pane-auto').disabled = m.reflect === null;
    $('#pane-touched').hidden = !now.touched || !(now.finish.blur || (now.finish.shadowSource === 'pseudo' && !m.out));
  }

  // 切り取る範囲の外を暗くする。範囲を決めている間は、枠と四隅の印も描く
  function drawCrop(x, v) {
    const { set, layout } = now;
    if (!cropping && Crop.isFull(layout.crop, set)) return;
    const r = Crop.fit(layout.crop, set);
    x.fillStyle = cropping ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.4)';
    x.beginPath();
    x.rect(0, 0, set.width, set.height);
    x.rect(r.x, r.y, r.width, r.height);
    x.fill('evenodd');
    if (!cropping) return;
    Pad.stroke(x, 2 / v.k, () => x.rect(r.x, r.y, r.width, r.height));
    const s = 22 / v.k;
    for (const c of corners(r)) {
      x.fillStyle = '#fff';
      x.fillRect(c.x - s / 2, c.y - s / 2, s, s);
      x.strokeStyle = '#d00e57';
      x.lineWidth = 3 / v.k;
      x.strokeRect(c.x - s / 2, c.y - s / 2, s, s);
    }
  }
  const corners = (r) => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }];

  // 書き出す大きさと、ドールが切れていないかを知らせる
  function showCrop() {
    const { set, layout, placed } = now, r = Crop.fit(layout.crop, set), size = Scene.box(now), full = Crop.isFull(layout.crop, set);
    $('#crop-size').textContent = `${full ? 'トリミングしていません。' : ''}書き出す大きさ：${size.width}×${size.height}`;
    const warn = placed.frame && !full && Crop.cutsOff(r, placed.frame) && layout.part !== 'up' && !layout.upper ? 'ドールの一部が範囲の外に出ています。' : '';
    $('#crop-warning').textContent = warn;
    $('#crop-warning').hidden = !warn;
  }

  function setCropping(on) {
    cropping = on;
    if (on) setZoom(1);
    for (const c of $('#compose-zoom').querySelectorAll('button, select')) c.disabled = on;
    if (!on) setZoom(zoom); // 使えないボタンを決め直す // 四隅の印がいつも見えるように、全体を出しておく
    if (on) $('#compose-canvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    draw();
  }

  // 操作のまとまりを替えたら、なぞる・選ぶのをやめる（別の操作のつもりのドラッグで、切り抜きなどを変えないように）。
  // 「トリミング」では、すぐに範囲を決められるようにする
  addEventListener('panelchange', ({ detail }) => {
    panel = detail;
    clearTimeout(tellTimer);
    tellTimer = null;
    if (!now) return;
    showBrief();
    if (painting) setPainting(false);
    setCropping(panel === 'crop');
  });

  // 置いたスタンプと文字。位置と大きさは書き出す画像（Scene.box）に対する割合なので、トリミングの範囲に合わせて、書き出しと同じ所に描く
  function drawItems(x, dpr, v) {
    const deco = Deco.of(now.layout);
    if (!deco.items?.length) return;
    const r = Crop.fit(now.layout.crop, now.set), b = Scene.box(now), k = (v.k * r.width) / b.width; // k：書き出す画像の1画素の、画面での大きさ
    x.save();
    x.setTransform(dpr * k, 0, 0, dpr * k, dpr * (v.x + r.x * v.k), dpr * (v.y + r.y * v.k));
    x.beginPath();
    x.rect(0, 0, b.width, b.height);
    x.clip();
    Deco.items(x, b, deco);
    x.restore();
    // 「飾り」では、選んでいる物を点線で囲む（書き出しには描かない）
    const item = panel === 'deco' ? deco.items[picked] : null;
    if (!item) return;
    const e = Deco.extent(item, b, measure);
    x.save();
    x.setTransform(dpr * k, 0, 0, dpr * k, dpr * (v.x + r.x * v.k), dpr * (v.y + r.y * v.k));
    x.translate(item.x * b.width, item.y * b.height);
    x.rotate(((item.angle ?? 0) * Math.PI) / 180);
    Pad.stroke(x, 1.5 / k, () => x.rect(-e.width / 2, -e.height / 2, e.width, e.height));
    x.restore();
  }

  // 画面の点（PointerEvent）を背景の画素にする
  function toPhoto(e) {
    const r = $('#compose-canvas').getBoundingClientRect(), v = viewport();
    return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k };
  }
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  const brushes = { fg: (a, b) => pickStroke('fg', a, b), pane: (a, b) => pickStroke('pane', a, b), erase: (a, b) => eraseTo(a, b), sharp: (a, b) => sharpTo(a, b) };
  let origin = null;
  function moveFoot(p) {
    const { set, layout } = now;
    // アップは、下を背景の外へはみ出させる。全身も、足元を写真の外まで出して手前に寄せられる（止める所は Compose.lowest。Scene.place が決める）
    const below = layout.part === 'up' ? now.placed.height * 0.9 : Infinity;
    const foot = { x: clamp(p.x, 0, set.width), y: clamp(p.y, 0, set.height + below) };
    layout.foot = layout.part !== 'up' && layout.auto ? Compose.onGround(foot, set) : foot; // 大きさを変えずに動かすときは、台の上などにも置けるように止めない
    update();
  }
  // ドラッグで、指の動いた分だけ動かす（指でドールが隠れないように）。押して離しただけでは動かさない（気づかずに立ち位置を変えてしまうため。0.75.0）
  // 範囲を決めている間は、四隅の印の近く（画面で 32px 以内）なら角を、内側なら範囲を動かす
  Pad.drag($('#compose-canvas'), () => Boolean(now), {
    start: (e) => {
      dragging = true;
      if (boxing()) { const p = toPhoto(e); frameBox = { from: p, to: p }; return; }
      if (picking()) { pressPick(painting, toPhoto(e)); return; }
      if (PICKS[painting]) { const { field } = PICKS[painting]; keepPick(painting); now.held = { field, version: now[field]?.version ?? null }; }
      if (painting) { stroke = toPhoto(e); brushes[painting](stroke, stroke); return; }
      if (panel === 'deco') { grabItem(e); return; }
      if (!cropping) { origin = movable() ? now.layout.foot : null; return; }
      const r = Crop.fit(now.layout.crop, now.set), p = toPhoto(e), { k } = viewport();
      const near = corners(r).map((c) => Math.hypot(c.x - p.x, c.y - p.y) * k), i = near.indexOf(Math.min(...near));
      grab = near[i] <= 32 ? { corner: i, rect: r } : Crop.countInside(r, [p]) ? { corner: 'move', rect: r } : null;
    },
    move: (e, dx, dy) => {
      const { k } = viewport();
      if (boxing()) { if (frameBox) { frameBox.to = toPhoto(e); draw(); } return; }
      if (picking()) return;
      if (painting) { const p = toPhoto(e); if (stroke) brushes[painting](stroke, p); stroke = p; return; }
      if (panel === 'deco') { moveItem(dx / k, dy / k); return; }
      if (!cropping && !origin) { tell('ドールを動かすには、「大きさと向き」を選びます。'); return; }
      if (!cropping) { moveFoot({ x: origin.x + dx / k, y: origin.y + dy / k }); return; }
      if (!grab) return;
      const { set, layout } = now;
      layout.crop = grab.corner === 'move' ? Crop.move(grab.rect, dx / k, dy / k, set) : Crop.drag(grab.rect, grab.corner, toPhoto(e), layout.cropRatio ?? 'free', set);
      update();
    },
    end: (e, moved, cancelled) => {
      dragging = false;
      if (boxing() && frameBox) {
        const { from, to } = frameBox;
        frameBox = null;
        if (cancelled) { draw(); return; }
        if (!moved) { if (inPhoto(from)) pickGlass({ in: onMask(from) }); return; }
        const box = Glass.boxOf(onMask(from), onMask(to));
        if (box.x1 - box.x0 > 4 && box.y1 - box.y0 > 4) pickGlass({ box });
        draw();
        return;
      }
      frameBox = null;
      if (grabbed) { dropBase(); grabbed = null; update(); }
      draw(); // 前景のブラシでは、手前に重ねる草を作り直す
      if (picking()) return;
      if (PICKS[painting]) { stroke = null; delete now.held; savePickSoon(painting); showPick(painting); PICKS[painting].changed(); return; }
      if (painting) { stroke = null; if (painting === 'erase') { finishErase(); dispatchEvent(new Event('erasechange')); } else finishSharp(); return; }
      if (cropping) { grab = null; return; }
      settle();
    },
  });

  $('#crop-ratio').append(...Crop.RATIOS.map((r) => Object.assign(document.createElement('option'), { value: r.id, textContent: r.label })));
  $('#crop-ratio').addEventListener('change', (e) => {
    if (!now) return;
    const { layout, set } = now;
    layout.cropRatio = e.target.value;
    layout.crop = Crop.withRatio(Crop.fit(layout.crop, set), layout.cropRatio, set);
    if (Crop.isFull(layout.crop, set)) layout.crop = null;
    update();
  });
  for (const t of TOOLS) $(`#${t}-edit`).addEventListener('click', () => { if (now) setPainting(painting === t ? false : t); });
  $('#erase-clear').addEventListener('click', () => {
    if (!now?.eraseMask) return;
    const old = erased();
    setErased(null);
    remember('erase', old);
    dispatchEvent(new Event('erasechange'));
  });
  $('#erase-undo').addEventListener('click', () => {
    if (!now || !before.erase) return;
    setErased(before.erase);
    dispatchEvent(new Event('erasechange'));
  });
  $('#sharp-clear').addEventListener('click', () => {
    if (!now?.sharpMask) return;
    const old = now.sharpMask;
    now.sharpMask = null;
    forgetSharp();
    finishSharp();
    remember('sharp', old);
  });
  $('#sharp-undo').addEventListener('click', () => {
    if (!now || !before.sharp) return;
    now.sharpMask = before.sharp;
    forgetSharp();
    finishSharp();
  });

  for (const [t, p] of Object.entries(PICKS)) {
    const mine = () => painting === t && points.length;
    $(`#${t}-clear`).addEventListener('click', () => {
      if (mine()) points = [];
      if (now?.[p.field]) {
        keepPick(t);
        now[p.field] = null;
        savePick(t);
        p.changed();
      }
      showPick(t);
      if (now) draw();
    });
    $(`#${t}-mode`).addEventListener('change', () => { if (mine()) points = []; showPick(t); if (t === 'pane') startGlass(); if (now) draw(); });
    $(`#${t}-close`).addEventListener('click', () => closeCorners(t));
    // 囲んでいる途中なら最後の角を、そうでなければ最後に選んだ所を戻す
    $(`#${t}-undo`).addEventListener('click', () => {
      if (!now) return;
      if (mine()) points.pop();
      else if (p.past.length) {
        const old = now[p.field];
        now[p.field] = p.past.pop();
        if (t === 'pane') glass = glassPast.pop();
        if (old && now[p.field]) p.revive?.(now[p.field], old);
        if (now[p.field]) Scene.stamp(now[p.field]);
        savePick(t);
        p.changed();
      }
      showPick(t);
      draw();
    });
  }
  $('#pane-glass').addEventListener('change', (e) => { if (now?.window) setPane(Pane.fromState(e.target.value)); });
  $('#pane-auto').addEventListener('click', () => { if (now?.window) setPane({ reflect: null }); });
  $('#crop-reset').addEventListener('click', () => {
    if (!now) return;
    Object.assign(now.layout, { crop: null, cropRatio: 'free' });
    $('#crop-ratio').value = 'free';
    update();
  });

  // ---- 操作 ----

  // 見本の倍率を変える。at は動かさずに残す点（見本の左上からの画面の px）。なければ、拡大し始めはドールの写っている所、後は今の中心のまま
  $('#compose-zoom-size').append(...ZOOMS.map((z) => el('option', { value: z, textContent: z === 1 ? '全体' : `${z}倍` })), el('option', { value: 'free', hidden: true }));
  function setZoom(to, at = null) {
    const { layout, placed, set } = now, next = clamp(to, 1, ZOOMS.at(-1)), { width, height } = Pad.size($('#compose-canvas'));
    if (next < 1.02) { zoom = 1; center = null; }
    else {
      const v = viewport(), k = (v.k * next) / zoom;
      if (at) center = { x: (at.x - v.x) / v.k + (width / 2 - at.x) / k, y: (at.y - v.y) / v.k + (height / 2 - at.y) / k };
      else if (!center) {
        const top = layout.foot.y - (placed?.height ?? 0); // 足元が写真の外にあるときは、写っている所の真ん中にする
        center = { x: layout.foot.x, y: (top + Math.min(layout.foot.y, set.height)) / 2 };
      }
      zoom = next;
      holdCenter();
    }
    const list = $('#compose-zoom-size'), known = ZOOMS.find((z) => Math.abs(z - zoom) < 0.01), free = list.lastElementChild;
    free.textContent = `${zoom.toFixed(1)}倍`;
    list.value = known ?? 'free';
    $('#compose-zoom-out').disabled = zoom === 1;
    $('#compose-zoom-in').disabled = zoom === ZOOMS.at(-1);
    draw();
  }
  // 中心を、写真の外が見えない範囲に収める（端まで動かした後、すぐに反対へ動かせるように）
  function holdCenter() {
    const { set } = now, { width, height } = Pad.size($('#compose-canvas')), { k } = viewport();
    const hold = (v, full, size) => clamp(v, Math.min(full, size / k) / 2, full - Math.min(full, size / k) / 2);
    center = { x: hold(center.x, set.width, width), y: hold(center.y, set.height, height) };
  }
  $('#compose-zoom-size').addEventListener('change', (e) => { if (now) setZoom(Number(e.target.value)); });
  $('#compose-zoom-in').addEventListener('click', () => { if (now) setZoom(ZOOMS.find((z) => z > zoom + 0.01) ?? zoom); });
  $('#compose-zoom-out').addEventListener('click', () => { if (now) setZoom(ZOOMS.findLast((z) => z < zoom - 0.01) ?? 1); });
  // Ctrl＋ホイール（タッチパッドのピンチ）：指している所を残して拡大・縮小する
  const stage = $('#compose-stage');
  stage.addEventListener('wheel', (e) => {
    if (!now || !e.ctrlKey) return;
    e.preventDefault(); // 画面全体の拡大にしない
    if (cropping || dragging || pan) return;
    const r = $('#compose-canvas').getBoundingClientRect();
    setZoom(zoom * Math.exp(-clamp(e.deltaY, -100, 100) * 0.002), { x: e.clientX - r.left, y: e.clientY - r.top });
  }, { passive: false });
  // スペース＋ドラッグか、中ボタンのドラッグ：表示する所を動かす。ドールや飾りをつかむ前に受け取る
  let space = false, pan = null; // pan：動かし始めの { id, x, y, center }
  const showPan = () => { stage.classList.toggle('pan', space); stage.classList.toggle('panning', Boolean(pan)); };
  addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (!space && (!usable() || typing() || !stage.matches(':hover'))) return;
    space = true;
    e.preventDefault(); // 画面を送ったり、選んでいるボタンを押したりしない
    showPan();
  }, true);
  addEventListener('keyup', (e) => { if (e.code === 'Space' && space) { space = false; e.preventDefault(); showPan(); } }, true);
  addEventListener('blur', () => { space = false; showPan(); }); // ほかの窓に移ると、離したことが届かない
  stage.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // 中ボタンの自動スクロールにしない
  stage.addEventListener('pointerdown', (e) => {
    if (pan) { e.stopPropagation(); return; }
    if (!now || dragging || !(e.button === 1 || (space && e.button === 0))) return;
    e.stopPropagation();
    pan = { id: e.pointerId, x: e.clientX, y: e.clientY, center };
    stage.setPointerCapture(e.pointerId);
    showPan();
  }, true);
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pan?.id) return;
    e.stopPropagation();
    if (!now || !center || !pan.center) return; // 全体を出しているときは、動かす先がない
    const { k } = viewport();
    center = { x: pan.center.x - (e.clientX - pan.x) / k, y: pan.center.y - (e.clientY - pan.y) / k };
    holdCenter();
    draw();
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    stage.addEventListener(type, (e) => { if (e.pointerId === pan?.id) { e.stopPropagation(); pan = null; showPan(); } }, true);
  }
  $('#compose-frame').addEventListener('change', draw);

  const bind = (id, event, change) => $(id).addEventListener(event, (e) => { if (now) { change(now.layout, e.target); update(); } });
  bind('#compose-flip', 'change', (l, t) => {
    l.flip = t.checked;
    if (l.part === 'up') l.foot = { ...l.foot, x: now.set.width - l.foot.x }; // 背景の端に合わせた切れ目が、反対側の端に来るように
  });
  bind('#compose-part', 'change', (l, t) => {
    setZoom(1);
    Scene.startPart(now, t.value);
    if (!now.touched) now.finish = Scene.initialFinish(now, l); // 全身とアップでは、背景のぼかし方が違う
    fill();
  });

  // カメラの高さは撮影セットの値。ここでも変えられるようにし、すぐに保存する
  function saveCamera(cameraHeight) {
    changeSet({ cameraHeight, cameraChosen: true });
    flush();
  }
  function changeSet(changes) {
    now.set = { ...now.set, ...changes };
    setChanges = { ...setChanges, ...changes };
    update();
  }

  // ---- 写真のすぐ下の調整 ----
  // 合成を見ながら1つずつ動かす。get・set はスライダーの値、step はボタン1回分（by は −1 か 1）、full は足元まで写っているときだけの項目
  const round = (v, unit) => Math.round(v / unit) * unit;
  const setSlope = (angle) => changeSet({ slope: { angle: clamp(round(angle, 0.5), -20, 20), direction: now.set.slope?.direction ?? 0 } });
  const setSurface = (v) => { now.layout.surfaceHeight = v; $('#compose-surface').value = v || ''; $('#compose-surface-error').hidden = true; update(); };
  const setHeight = (v) => { changeSet({ cameraHeight: v, cameraChosen: true }); fillCamera(); };
  const setFactor = (v) => { now.layout.factor = clamp(v, ...Compose.FACTOR); update(); };
  const setDistance = (v) => { now.layout.foot = Compose.atDistance(now, v); update(); };
  const setRotation = (v) => { now.layout.rotation = clamp(v, -Compose.ROTATION, Compose.ROTATION); update(); };
  const ITEMS = [
    { key: 'camera', label: 'カメラの高さ', full: true, range: [Math.log(5), Math.log(200), 0.005], get: () => Math.log(now.set.cameraHeight), set: (v) => setHeight(Math.round(Math.exp(v))), step: (by) => setHeight(clamp(Math.round(now.set.cameraHeight) + by, ...Shot.CAMERA_HEIGHT_RANGE)), text: () => `${now.set.cameraHeight}cm`, hint: '高くするとドールは小さく、低くすると大きくなります。ます目の大きさを、道や物と見比べてください。この背景を使う、すべての合成に反映されます。' },
    { key: 'slope', label: '地面の坂', full: true, range: [-20, 20, 0.5], get: () => now.set.slope?.angle ?? 0, set: setSlope, step: (by) => setSlope((now.set.slope?.angle ?? 0) + by * 0.5), text: () => Shot.slopeText(now.set.slope?.angle ?? 0), hint: '奥へ上る坂は右、下る坂は左へ動かします。ます目が地面に沿うように合わせてください。この背景を使う、すべての合成に反映されます。' },
    { key: 'surface', label: '置く面の高さ', full: true, range: [0, 100, 1], get: () => now.layout.surfaceHeight, set: setSurface, step: (by) => setSurface(clamp(now.layout.surfaceHeight + by, ...Compose.SURFACE_RANGE)), text: () => `${now.layout.surfaceHeight}cm`, hint: 'ベンチや石の上に置くときの、地面からの高さです。地面に置くなら 0cm にします。' },
    { key: 'factor', label: '大きさ', range: [-2, 2, 0.01], get: () => Math.log2(now.layout.factor), set: (v) => setFactor(Math.abs(v) < 0.03 ? 1 : 2 ** v), step: (by) => setFactor(Math.round(now.layout.factor * 100 + by) / 100), text: () => `${Math.round(now.layout.factor * 100)}%`, hint: '計算した大きさからの微調整です。大きく違うときは、先にカメラの高さを合わせてください。' }, // 100% の近くでは 100% にそろえる
    { key: 'distance', label: '距離', full: true, get range() { const [near, far] = Compose.distances(now) ?? [100, 1000]; return [Math.log(near), Math.log(Math.max(far, now.placed.distance ?? 0)), 0.005]; }, get: () => Math.log(now.placed.distance ?? 100), set: (v) => setDistance(Math.exp(v)), step: (by) => setDistance(now.placed.distance * 1.03 ** by), text: () => (now.placed.distance === null ? '' : now.placed.distance < 100 ? `約 ${Math.round(now.placed.distance)}cm` : `約 ${(now.placed.distance / 100).toFixed(1)}m`), hint: 'カメラからドールまでの距離です。左へ動かすと手前に寄り、足元が写真の外に出て、腰から上、胸から上へと大きく写ります。' },
    { key: 'rotation', label: '回転', range: [-45, 45, 0.5], get: () => now.layout.rotation, set: setRotation, step: (by) => setRotation(now.layout.rotation + by * 0.5), text: () => `${now.layout.rotation > 0 ? '+' : ''}${now.layout.rotation}°`, hint: '傾きは自動で合わせてあります。必要なときだけ動かしてください。' },
  ];
  // 「大きさ」の中身。身長で決められるときは、倍率の代わりに身長（cm）で動かす
  const LIFE = { label: '大きさ（何cmの人として立たせるか）', range: [Math.log(Life.RANGE[0]), Math.log(Life.RANGE[1]), 0.005], get: () => Math.log(now.placed.life), set: (v) => setLife(Math.round(Math.exp(v))), step: (by) => setLife(clamp(Math.round(now.placed.life) + by, ...Life.RANGE)), text: () => `${Math.round(now.placed.life)}cm`, hint: '100cm で小さな子ども、160cm で人の等身大くらいです。ドールの実際の身長にすると実物大になります。' };
  let item = ITEMS.find((i) => i.key === 'factor'), gridTimer = null; // カメラの高さと坂はほかの合成にも効くので、初めは大きさを選んでおく
  const control = () => (item.key === 'factor' && byLife() ? LIFE : item);

  function chooseItem(key) {
    item = ITEMS.find((i) => i.key === key);
    sliding = false;
    for (const b of $('#adjust-items').children) b.setAttribute('aria-pressed', String(b.dataset.key === key));
    if (now.placed) fillItem(); // 開いた直後は、置いた後の update が書く
  }
  function fillItem() {
    const input = $('#adjust-range'), c = control(), [min, max, step] = c.range;
    if (!sliding) Object.assign(input, { min, max, step });
    $('#adjust-label').textContent = c.label;
    if (!sliding) input.value = c.get(); // 動かしている間は、つまみを指からずらさない
    input.setAttribute('aria-valuetext', c.text());
    $('#adjust-value').textContent = c.text();
    $('#adjust-hint').textContent = item.full && !now.layout.auto ? '「大きさを変えずに動かす」を選んでいるので、ドールの大きさは変わりません。' : c.hint;
  }
  // 地面に関わる値を動かしている間と、その少し後まで、ます目を出す
  function showGrid() {
    if (!item.full) return;
    clearTimeout(gridTimer);
    gridTimer = setTimeout(() => { gridTimer = null; if (now) draw(); }, 1500);
  }
  let sliding = false, slideFoot = null; // slideFoot：動かし始めの足元。大きさなどを変える途中で、寄せすぎとして戻した足元を、戻したままにしない
  $('#adjust-items').append(...ITEMS.map(({ key, label }) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    b.dataset.key = key;
    b.addEventListener('click', () => { chooseItem(key); showGrid(); draw(); });
    return b;
  }));
  $('#adjust-range').addEventListener('input', (e) => { if (now) { if (!sliding) slideFoot = now.layout.foot; sliding = true; now.layout.foot = slideFoot; showGrid(); control().set(Number(e.target.value)); } });
  $('#adjust-range').addEventListener('change', () => { sliding = false; if (now) { fillItem(); flush(); settle(); } });
  for (const [id, by] of [['#adjust-less', -1], ['#adjust-more', 1]]) $(id).addEventListener('click', () => { if (now) { showGrid(); control().step(by); } });
  for (const type of ['pointerup', 'pointercancel']) $('#adjust-range').addEventListener(type, () => { sliding = false; settle(); }); // 元の位置に戻して離すと change が来ない
  $('#compose-grid').addEventListener('change', draw);
  $('#compose-camera').addEventListener('change', (e) => {
    const custom = e.target.value === 'custom';
    $('#compose-camera-custom').hidden = !custom;
    $('#compose-camera-error').hidden = true;
    if (custom) { $('#compose-camera-cm').value = now.set.cameraHeight; $('#compose-camera-cm').focus(); } else saveCamera(Number(e.target.value));
  });
  $('#compose-camera-cm').addEventListener('change', (e) => {
    const v = Shot.parseNumber(e.target.value, Shot.CAMERA_HEIGHT_RANGE);
    $('#compose-camera-error').hidden = v !== null;
    if (v !== null) { e.target.value = v; saveCamera(v); }
  });

  bind('#compose-fixed', 'change', (l, t) => {
    l.auto = !t.checked;
    if (l.auto) l.foot = Compose.onGround(l.foot, now.set);
  });
  bind('#compose-height', 'change', (l, t) => { l.heightMode = t.value; $('#compose-custom').hidden = t.value !== 'custom'; });
  bind('#compose-doll', 'change', (l, t) => { now.doll = now.dolls.find((d) => d.id === t.value) ?? null; if (l.lifeAuto) Object.assign(l, Life.start(now.doll, now.set)); fillHeight(); });
  $('#compose-reset').addEventListener('click', () => {
    Object.assign(now.layout, { factor: 1, rotation: 0, auto: true, ...Life.start(now.doll, now.set) });
    $('#compose-fixed').checked = false;
    if (now.layout.part !== 'up') now.layout.foot = Compose.onGround(now.layout.foot, now.set);
    update();
  });

  // 数値の入力欄。読めないときは知らせて、値を変えない。空なら empty にする
  function bindNumber(input, error, range, empty, set) {
    $(input).addEventListener('change', (e) => {
      const text = e.target.value.trim(), v = text ? Shot.parseNumber(text, range) : empty;
      const bad = Boolean(text) && v === null;
      $(error).hidden = !bad;
      if (bad) return;
      if (text) e.target.value = v;
      set(now.layout, v);
      update();
    });
  }
  bindNumber('#compose-custom-cm', '#compose-custom-error', Compose.HEIGHT_RANGE, null, (l, v) => { l.customHeight = v; });
  bindNumber('#compose-surface', '#compose-surface-error', Compose.SURFACE_RANGE, 0, (l, v) => { l.surfaceHeight = v; });

  // ---- 仕上げ ----

  const sliders = new Map(); // 項目の名前 → { input, output, signed }
  const notes = {}; // グループの名前 → 説明の文の要素
  $('#finish-groups').append(...Finish.GROUPS.flatMap(({ id, title, items }) => {
    const body = items.map(({ key, label, signed, min = signed ? -100 : 0, max = 100, step = 1 }) => {
      const input = el('input', { type: 'range', id: `finish-${key}`, min, max, step }), output = el('output', {});
      input.addEventListener('input', () => {
        if (!now) return;
        now.finish[key] = Number(input.value);
        forgetBefore('finish');
        now.touched = true;
        showValue(key);
        update();
      });
      sliders.set(key, { input, output, signed });
      return el('div', { className: 'slider' }, el('label', { htmlFor: input.id, textContent: label }), output, input);
    });
    body.push(notes[id] = el('p', { className: 'finish-note', hidden: true }));
    return [el('h4', { textContent: title }), ...body];
  }));
  sliders.get('brightness').input.closest('.slider').before($('#color-choice'));
  notes.edge.after($('#depth-box')); // 奥行きの推定は背景のぼかしのためのものなので、そのすぐ下に置く

  function showValue(key) {
    const { output, signed } = sliders.get(key), v = now.finish[key];
    if (v === undefined) return; // 影を手で決めるまでは、向きと長さの値がない
    output.textContent = key === 'shadowTo' ? `${Finish.towardText(v)}（${v}°）` : key === 'shadowLong' ? `${v}%` : signed && v > 0 ? `+${v}` : String(v);
  }

  function fillFinish() {
    const { weather } = now.set, tint = Scene.tintOf(now, now.layout);
    for (const [key, { input }] of sliders) { input.value = now.finish[key] ?? 0; showValue(key); }
    $('#finish-source').value = now.finish.shadowSource;
    showShadowSliders();
    const rest = weather === '夜' ? '夜の背景に合わせた初めの値は、まだありません。明るさと色温度は、色合わせの「見くらべて選ぶ」で合わせられます。' : weather ? `天候「${weather}」に合わせた値から始めています。` : 'うちの子撮影セットで天候を選ぶと、天候に合わせた値から始められます。';
    const others = `ほかは、${weather && weather !== '夜' ? `天候「${weather}」に合わせた値から始めています` : '標準の値から始めています'}。`;
    const near = now.layout.part === 'up' ? '' : 'のドールを置く辺り';
    $('#finish-weather').textContent = !tint ? rest
      : tint.white ? `色温度は、ドール写真の白い服が背景${near}の色味（控えめにしています）と同じ色味になるように決めています。明るさは、${weather && weather !== '夜' ? `天候「${weather}」に合わせた値です` : '標準の値です'}。${others}`
      : `色温度は、背景${near}の色味とドール写真の布の色から推し量った値です（控えめにしています）。${others}`;
  }

  // 影が付かない理由などを知らせる
  function finishNotes() {
    const { set, layout, placed, finish } = now, sun = Finish.lightOf(finish, Finish.sun(Shot.resolve(set), set.weather));
    const note = layout.part === 'up' ? '足元が写っていないアップでは、地面の影を付けません。'
      : !finish.shadow && !finish.contact ? ''
      : finish.shadowSource === 'soft' ? '向きのない、やわらかい影を足元に付けています（曇り・雨・日陰・室内の光）。「影の濃さ」で服の下の広い影、「接地影」で足の輪郭に沿う影の濃さを変えます。'
      : !Finish.ground({ set, layout, height: placed.height }) ? '足元が地面の上にないため、影を付けられません。'
        : !finish.shadow ? ''
          : finish.shadowSource === 'manual' ? '影の向きと長さは、手で決めた値です。「光の当たる側を明るく」も、この影になる光の向きで付けます。'
          : sun.direction === null ? `${Guide.light(Shot.resolve(set), set.weather).text}。太陽の影は付きません。`
            : sun.assumed ? '太陽の高さが分からないため、45° とみなして影を付けています。' : '';
    notes.shadow.textContent = note;
    notes.shadow.hidden = !note;
    // 影の側に空の色：背景から測った色と、かからないときの理由を出す
    const sky = finish.skyShade ? now.layers.sky() : null;
    const tone = sky && (sky.b - sky.r > 0.04 ? '青み' : sky.r - sky.b > 0.04 ? '暖かみ' : 'ほぼ白');
    const color = !finish.skyShade ? ''
      : !finish.sunSide ? '影の側に空の色を乗せるには、「光の当たる側を明るく」を 1 以上にしてください（その式で暗くなる所に乗せます）。'
        : sun.direction === null ? '太陽の向きが分からないため、影の側に空の色は乗りません。'
          : !sky ? '背景から空の色を測れませんでした。'
            : `背景の上のほう（空）から測った色（${tone}）を、ドールの影の側に乗せています。`;
    notes.color.textContent = color;
    notes.color.hidden = !color;
    const blur = !finish.blur ? ''
      : !finish.blurDepth ? '前の版で保存した仕上げなので、背景全体を同じ強さでぼかしています。「初めの値に戻す」と、足元はくっきり、遠くほどぼかすようになります。'
        : Depth.plan({ set, layout, height: placed.height, map: now.depthMap }, finish.blur) ? '背景のぼかしは、推定した奥行きから、足元と同じ距離をくっきり残し、遠くほど強くかけます。ドールのすぐ後ろの草や物も、その距離に合わせてぼけます。残したい所は、「消す・重ねる」の「くっきり残す」でなぞります。'
        : Finish.depth({ set, layout, height: placed.height }, finish.blur) ? '背景のぼかしは、足元と同じ距離をくっきり残し、遠くほど強くかけます（地面の傾きから決めています）。ドールのすぐ後ろの草や物がぼけるときは、「消す・重ねる」の「くっきり残す」でなぞるか、奥行きを推定します。'
          : layout.part === 'up' ? 'アップでは、背景全体を同じ強さでぼかします。'
              : Finish.depthReady(set, layout.part) ? '足元が地面の上にないため、背景全体を同じ強さでぼかしています。'
                : '背景の倍率か上下の傾きが分からないため、背景全体を同じ強さでぼかしています。';
    notes.edge.textContent = blur;
    notes.edge.hidden = !blur;
    const soft = finish.soften ? 'ドールを輪郭ごと少しぼかしています。背景を等倍で見比べながら決めてください（見本の上の倍率）。' : '';
    notes.texture.textContent = soft;
    notes.texture.hidden = !soft;
    showDepth();
  }

  // ---- 背景の奥行きの推定（機械学習。js/depth-model.js） ----

  let depthBusy = null, depthError = ''; // depthBusy：推定している間だけ { setId, text（様子）, part（取ったファイルの割合。取っていなければ null） }
  let depthMissing = 0; // まだ取っていない機械学習のファイルの大きさ（バイト）
  const MB = (n) => Math.round(n / 1e6);

  // 推定のボタンと様子。距離に応じてぼかせる構図で出す（背景のぼかしが 0 でも出す：撮影情報がなく、初めの値が 0 の背景でも推定できるように）
  function showDepth() {
    const s = now, box = $('#depth-box');
    if (!s) return;
    box.hidden = !(s.finish.blurDepth && Depth.ready(s.layout.part));
    const busy = depthBusy?.setId === s.set.id ? depthBusy : null, bar = $('#depth-progress');
    $('#depth-run').hidden = Boolean(s.depthMap || depthBusy);
    bar.hidden = !busy || busy.part === null;
    bar.value = busy?.part ?? 0;
    $('#depth-status').textContent = busy ? busy.text
      : s.depthMap ? 'この背景の奥行きは推定してあります。'
        : depthBusy ? 'ほかの背景の奥行きを推定しています。終わると、この背景を推定します。'
          : depthError || `機械学習で背景の奥行きを推定すると、ドールのすぐ後ろの草や物も距離に合わせてぼかせます。${depthMissing ? `初めての推定では、機械学習のファイル（約 ${MB(depthMissing)} MB）をダウンロードします（写真は送りません）。2回目からは、背景を開くと自動で推定します。` : ''}`;
  }

  // まだ取っていないファイルの大きさを調べ直す（推論の道具は切り抜きと共通なので、先に取り終えていることがある）
  async function checkDepthMissing() {
    depthMissing = await DepthModel.missing();
    showDepth();
  }

  // 機械学習のファイルが端末にあれば、まだ推定していない背景を自動で推定する
  async function autoDepth(s) {
    if (s.depthMap || !s.finish.blurDepth || !Depth.ready(s.layout.part) || !(await DepthModel.ready())) return;
    if (now === s) estimateDepth();
  }

  // 推定している間に、画面を離れたり、同じ撮影セットを開き直したりすることがある。そのとき now は別の物になるので、撮影セットの id で確かめる。
  // 背景の画像（s.bg）は離れると片付けられるため、モデルに入れる大きさの写しを先に作っておく
  async function estimateDepth() {
    const s = now;
    if (!s || depthBusy) return;
    const setId = s.set.id, here = () => now?.set.id === setId;
    const status = (text, part = null) => { depthBusy = { setId, text, part }; showDepth(); };
    depthError = '';
    status('背景の奥行きを推定しています…');
    try {
      const small = Object.assign(document.createElement('canvas'), Depth.inputSize(s.set.width, s.set.height)), x = small.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(s.bg, 0, 0, small.width, small.height);
      if (!(await DepthModel.ready())) {
        status('機械学習のファイルをダウンロードしています…', 0);
        await DepthModel.download((done, total) => status(`機械学習のファイルをダウンロードしています… ${MB(done)} / ${MB(total)} MB`, done / total));
        depthMissing = 0;
      }
      status('背景の奥行きを推定しています…');
      const map = await DepthModel.estimate(small, s.set);
      small.width = small.height = 0;
      if (await Store.set(setId)) await Store.saveDepth(setId, map); // 推定の間に消された撮影セットの分は、残さない
      if (here()) {
        now.depthMap = Scene.withVersion(map);
        if (!now.touched) { now.finish = Scene.initialFinish(now, now.layout); fillFinish(); }
        update(false);
      }
    } catch (e) {
      console.error(e);
      if (here()) {
        depthError = e.message === 'hash' ? 'ダウンロードしたファイルが、決まった中身と違いました。推定をやめ、今までのぼかし方を使います。'
          : '奥行きを推定できませんでした。通信できる所で、もう一度試してください。それまでは今までのぼかし方を使います。';
      }
    } finally {
      depthBusy = null;
      showDepth();
      if (now && !here()) autoDepth(now); // 待っていた、ほかの背景
    }
  }
  $('#depth-run').addEventListener('click', estimateDepth);

  $('#finish-source').addEventListener('change', (e) => {
    if (!now) return;
    now.finish.shadowSource = e.target.value;
    forgetBefore('finish');
    now.touched = true;
    if (e.target.value === 'manual') {
      // 初めて選んだときは、太陽の影と同じ向きと長さから始める。影のない仕上げ（夜など）では、濃さも付ける
      now.finish = { ...Finish.manualFrom(Finish.sun(Shot.resolve(now.set), now.set.weather)), ...now.finish, shadow: now.finish.shadow || 40 };
    }
    fillFinish();
    update();
  });
  // 影の作り方で使わない項目を隠す：影のぼかしは向きのない影で、向きと長さは手で決めるとき以外で使わない
  function showShadowSliders() {
    const source = now.finish.shadowSource, hide = (key, v) => { sliders.get(key).input.closest('.slider').hidden = v; };
    hide('softness', source === 'soft');
    for (const key of ['shadowTo', 'shadowLong']) hide(key, source !== 'manual');
  }
  $('#finish-reset').addEventListener('click', () => {
    const old = { finish: { ...now.finish }, touched: now.touched };
    now.finish = Scene.initialFinish(now, now.layout);
    now.touched = false;
    remember('finish', old);
    fillFinish();
    update();
  });
  $('#finish-undo').addEventListener('click', () => {
    if (!now || !before.finish) return;
    Object.assign(now, before.finish);
    forgetBefore('finish');
    fillFinish();
    update();
  });
  $('#finish-plain').addEventListener('click', () => { remember('finish', { finish: { ...now.finish }, touched: now.touched }); Object.assign(now.finish, Finish.NEUTRAL); now.touched = true; fillFinish(); update(); });

  // ---- 切り抜きの印 ----

  // 印の画面：切り抜きの不透明な部分を、余白を付けて表示する。画面 = 切り抜き × k + (x, y)
  function marksView() {
    const c = $('#marks-canvas'), b = now.box, pad = 24;
    const k = Math.min((c.clientWidth - pad * 2) / (b.right - b.left), (c.clientHeight - pad * 2) / (b.bottom - b.top));
    return { k, x: (c.clientWidth - (b.right + b.left) * k) / 2, y: (c.clientHeight - (b.bottom + b.top) * k) / 2 };
  }

  function drawMarks() {
    const canvas = $('#marks-canvas');
    if (!canvas.clientWidth) return; // 折りたたんである
    const { width, height, dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), v = marksView(), { cutout } = now.take;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, width, height);
    x.drawImage(now.cut, v.x, v.y, cutout.width * v.k, cutout.height * v.k);
    const erased = eraseImage();
    if (erased) {
      x.globalCompositeOperation = 'destination-out';
      x.drawImage(erased, v.x, v.y, cutout.width * v.k, cutout.height * v.k);
      x.globalCompositeOperation = 'source-over';
    }
    x.font = '700 13px sans-serif';
    for (const [key, label] of [['top', '上端'], ['foot', '足元']]) {
      const p = now.layout.marks[key], px = p.x * v.k + v.x, py = p.y * v.k + v.y;
      Pad.stroke(x, 1.5, () => { x.moveTo(0, py); x.lineTo(width, py); });
      x.fillStyle = '#d00e57';
      x.beginPath();
      x.arc(px, py, 8, 0, 7);
      x.fill();
      x.fillRect(4, py - 10, 38, 20);
      x.fillStyle = '#fff';
      x.fillText(label, 10, py + 5);
    }
  }

  let held = null; // 動かしている印
  Pad.drag($('#marks-canvas'), () => Boolean(now), {
    start: (e) => {
      const y = e.clientY - $('#marks-canvas').getBoundingClientRect().top, v = marksView(), { marks } = now.layout;
      const gap = (key) => Math.abs(marks[key].y * v.k + v.y - y);
      held = gap('top') <= gap('foot') ? 'top' : 'foot';
      origin = marks[held];
    },
    move: (e, dx, dy) => {
      const { k } = marksView(), { cutout } = now.take, { marks } = now.layout;
      const p = { x: clamp(origin.x + dx / k, 0, cutout.width), y: clamp(origin.y + dy / k, 0, cutout.height) };
      // 上端と足元が入れ替わらないようにする
      const gap = (now.box.bottom - now.box.top) * 0.05;
      p.y = held === 'top' ? Math.min(p.y, marks.foot.y - gap) : Math.max(p.y, marks.top.y + gap);
      now.layout.marks = { ...marks, [held]: p };
      update();
    },
    end: () => {},
  }, 0);
  $('#marks-reset').addEventListener('click', () => { now.layout.marks = { top: now.auto.top, foot: now.auto.foot }; update(); });
  $('#marks-details').addEventListener('toggle', draw);
  addEventListener('resize', draw);

  // ---- 飾り ----

  const options = (id, table) => $(id).append(...Object.entries(table).map(([value, t]) => el('option', { value, textContent: t.label })));
  options('#deco-outline', Deco.OUTLINES);
  options('#deco-outline-color', Deco.COLORS);
  options('#deco-outline-width', Deco.WIDTHS);
  options('#deco-font', Deco.FONTS);
  const DECO = { outline: '#deco-outline', outlineColor: '#deco-outline-color', outlineWidth: '#deco-outline-width' };
  let picked = -1; // 選んでいる置いた物の番号

  // 文字の幅を測る（当たり判定と、選んだ物の囲み）
  const measurer = document.createElement('canvas').getContext('2d');
  const measure = (text, font) => { measurer.font = font; return measurer.measureText(text).width; };
  // 同梱の書体を読み込んでから描き直す（読み込む前は、ほかの書体で描かれる）
  Promise.all(Object.values(Deco.FONTS).map((f) => document.fonts.load(`${f.weight} 32px ${f.family}`))).then(() => { if (now) draw(); }, () => {});

  // スタンプか文字を足して、選ぶ
  function addItem(make) {
    if (!now) return;
    setZoom(1); // 拡大していると、置いた所が見えないことがある
    changeDeco((deco) => { deco.items.push(make(deco)); picked = deco.items.length - 1; });
  }
  // 飾りの値を変える。縁取りも置いた物もなければ持たない
  function changeDeco(change) {
    const deco = structuredClone(Deco.of(now.layout));
    deco.items ??= [];
    change(deco);
    if (deco.outline === 'none' && !deco.items.length) delete now.layout.deco;
    else now.layout.deco = deco;
    fillDeco();
    update();
  }

  function fillDeco() {
    const deco = Deco.of(now.layout), item = deco.items?.[picked];
    if (!item) picked = -1;
    for (const [key, id] of Object.entries(DECO)) $(id).value = deco[key];
    $('#deco-outline-color').disabled = $('#deco-outline-width').disabled = deco.outline === 'none';
    $('#deco-item').hidden = !item;
    if (!item) return;
    const text = item.kind === 'text';
    $('#deco-item-name').textContent = text ? `選んでいる文字：${item.text.replace(/\n/g, ' ')}（上の「文字」の欄で直せます）` : `選んでいるスタンプ：${Deco.STAMPS[item.shape]?.label ?? ''}`;
    const colors = text ? Deco.TEXT_COLORS : Deco.STAMP_COLORS, select = $('#deco-item-color');
    if (select.dataset.kind !== item.kind) { select.replaceChildren(); options('#deco-item-color', colors); select.dataset.kind = item.kind; }
    select.value = item.color;
    if (text) { $('#deco-text').value = item.text; $('#deco-font').value = item.font; }
    $('#deco-item-size').value = Math.round(item.size * 100);
    $('#deco-item-size-value').textContent = `${Math.round(item.size * 100)}%`;
    $('#deco-item-angle').value = Math.round(item.angle ?? 0);
    $('#deco-item-angle-value').textContent = `${Math.round(item.angle ?? 0)}°`;
  }
  for (const id of Object.values(DECO)) {
    $(id).addEventListener('change', () => {
      if (!now) return;
      changeDeco((deco) => { for (const [key, i] of Object.entries(DECO)) deco[key] = $(i).value; });
    });
  }

  // スタンプを置く
  $('#deco-stamps').append(...Object.entries(Deco.STAMPS).map(([shape, s]) => {
    const button = el('button', { type: 'button', className: 'btn btn-small', textContent: s.label });
    button.addEventListener('click', () => addItem((deco) => Deco.newItem('stamp', deco, { shape })));
    return button;
  }));
  // 文字を置く。文字を選んでいるときは、欄を直すとその文字が変わる
  $('#deco-add-text').addEventListener('click', () => {
    const text = $('#deco-text').value.trim();
    if (!now || !text) return;
    addItem((deco) => Deco.newItem('text', deco, { text, font: $('#deco-font').value }));
  });
  const pickedText = () => { const item = now && Deco.of(now.layout).items?.[picked]; return item?.kind === 'text' ? item : null; };
  $('#deco-text').addEventListener('input', () => { const text = $('#deco-text').value; if (pickedText() && text.trim()) changeDeco((deco) => { deco.items[picked].text = text; }); });
  $('#deco-font').addEventListener('change', () => { if (pickedText()) changeDeco((deco) => { deco.items[picked].font = $('#deco-font').value; }); });
  $('#deco-item-color').addEventListener('change', () => changeDeco((deco) => { deco.items[picked].color = $('#deco-item-color').value; }));
  $('#deco-item-size').addEventListener('input', () => changeDeco((deco) => { deco.items[picked].size = Deco.clampSize(Number($('#deco-item-size').value) / 100); }));
  $('#deco-item-angle').addEventListener('input', () => changeDeco((deco) => { deco.items[picked].angle = Number($('#deco-item-angle').value); }));
  $('#deco-item-front').addEventListener('click', () => changeDeco((deco) => { deco.items.push(...deco.items.splice(picked, 1)); picked = deco.items.length - 1; }));
  $('#deco-item-copy').addEventListener('click', () => changeDeco((deco) => {
    const item = deco.items[picked];
    deco.items.push({ ...item, id: Deco.newItem(item.kind, deco).id, x: Math.min(0.95, item.x + 0.04), y: Math.min(0.95, item.y + 0.04) });
    picked = deco.items.length - 1;
  }));
  $('#deco-item-delete').addEventListener('click', () => changeDeco((deco) => { deco.items.splice(picked, 1); picked = -1; }));

  // 左の写真の上で、置いた物を選んで動かす（「飾り」を選んでいる間。ドラッグは上の Pad.drag から呼ぶ）
  let grabbed = null, over = false; // grabbed：動かしている物（{ from：動かし始めの位置, base：その下の絵 }）。over：指しているのが置いた物か
  const onItem = () => panel === 'deco' && (Boolean(grabbed) || over);
  function dropBase() { if (grabbed?.base) { grabbed.base.width = grabbed.base.height = 0; grabbed.base = null; } }
  function itemAt(e) {
    const p = toPhoto(e), r = Crop.fit(now.layout.crop, now.set), b = Scene.box(now);
    if (!Crop.countInside(r, [p])) return -1; // 書き出す範囲の外は、描いていない
    return Deco.hit(Deco.of(now.layout), b, ((p.x - r.x) * b.width) / r.width, ((p.y - r.y) * b.height) / r.height, measure);
  }
  function grabItem(e) {
    picked = itemAt(e);
    const item = Deco.of(now.layout).items?.[picked];
    over = Boolean(item);
    grabbed = item ? { from: { x: item.x, y: item.y } } : null;
    fillDeco();
    draw();
  }
  // dx・dy：動かし始めからの、背景の画素での動き
  function moveItem(dx, dy) {
    if (!grabbed) { if (Deco.of(now.layout).items?.length) tell('動かすスタンプや文字の上から、ドラッグしてください。'); return; }
    const r = Crop.fit(now.layout.crop, now.set), item = now.layout.deco.items[picked];
    item.x = clamp(grabbed.from.x + dx / r.width, 0, 1);
    item.y = clamp(grabbed.from.y + dy / r.height, 0, 1);
    draw();
  }
  $('#compose-canvas').addEventListener('pointermove', (e) => {
    if (!now || panel !== 'deco' || grabbed) return;
    const on = itemAt(e) >= 0;
    if (on !== over) { over = on; $('#compose-canvas').classList.toggle('free', on); $('#compose-canvas').classList.toggle('idle', !on); }
  });

  // ---- 書き出し ----

  // 書き出すファイルの名前。ext は拡張子
  function fileName(ext) {
    const d = new Date(), pad = (n) => String(n).padStart(2, '0');
    return `${APP_INFO.filePrefix}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
  }

  function closeResult() {
    if (result) URL.revokeObjectURL(result.url);
    result = null;
    $('#export-image').removeAttribute('src');
    $('#export-download').removeAttribute('href');
  }

  // 押すとすぐに「できあがった写真」に並ぶので、形式と大きさを確かめてから書き出す
  const start = $('#export-start');
  $('#export-open').addEventListener('click', () => {
    if (!now) return;
    const { width, height } = Scene.box(now);
    $('#export-start-size').textContent = `大きさ：${width}×${height}${Crop.isFull(now.layout.crop, now.set) ? '' : '（トリミングした範囲）'}`;
    start.showModal();
  });
  $('#export-start-cancel').addEventListener('click', () => start.close());
  start.addEventListener('cancel', (e) => { if ($('#compose-export').disabled) e.preventDefault(); }); // 書き出している途中は閉じない
  $('#compose-export').addEventListener('click', async (e) => {
    const button = e.currentTarget, s = now, ticket = opening, type = $('#compose-type').value;
    button.disabled = $('#export-start-cancel').disabled = true;
    button.textContent = '書き出し中…';
    message('');
    try {
      const r = await Scene.render(s, { bg: await Store.photo(s.set.id), cut: await Store.photo(s.take.id), type });
      if (ticket !== opening) return;
      const name = fileName(type === 'image/png' ? 'png' : 'jpg');
      closeResult();
      result = { file: new File([r.blob], name, { type }), url: URL.createObjectURL(r.blob) };
      $('#export-image').src = result.url;
      $('#export-size').textContent = `${r.width}×${r.height}・${(r.blob.size / 1048576).toFixed(1)} MB`;
      $('#export-download').href = result.url;
      $('#export-download').download = name;
      $('#export-share').hidden = !navigator.canShare?.({ files: [result.file] });
      $('#export-error').hidden = true;
      start.close();
      $('#export-dialog').showModal();
      dispatchEvent(new CustomEvent('exported', { detail: result.file })); // 「できあがった写真」に並べる（pc/compose-pc.js）
    } catch (err) {
      console.error(err);
      if (ticket === opening) { start.close(); message('画像を書き出せませんでした。ほかのアプリやタブを閉じて、もう一度試してください。'); }
    } finally {
      button.disabled = $('#export-start-cancel').disabled = false;
      button.textContent = '書き出す';
    }
  });
  $('#export-share').addEventListener('click', async () => {
    try { await navigator.share({ files: [result.file] }); } catch (e) {
      if (e.name === 'AbortError') return; // 共有をやめた
      console.error(e);
      $('#export-error').hidden = false;
    }
  });
  $('#export-close').addEventListener('click', () => $('#export-dialog').close());
  $('#export-dialog').addEventListener('close', closeResult);

  // アプリを切り替えたときに、待っている保存を済ませる
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  // current：開いている合成の状態（開いていなければ null）。見くらべて選ぶ（pc/choice-view.js）と丸い台を消す（pc/stand-view.js）が使う
  $('#size-real').addEventListener('click', () => { if (now) { chooseItem('factor'); setLife(0); } });

  // setSize：大きさを決めて、スライダーに出す（見くらべて選ぶ。pc/choice-view.js）。{ life：見立ての身長 cm } か { factor：倍率 } か、選ぶ前の値 { layout, keep：ドールが覚えていた身長 }
  const setSize = ({ life, factor, layout, keep }) => {
    chooseItem('factor');
    if (layout) { Object.assign(now.layout, layout); keepLife(keep); update(); } else if (life) setLife(life); else setFactor(factor);
  };
  // setColor：明るさと色温度を決めて、スライダーに出す。touched は、仕上げを手で変えたものとして保存するか。
  // 選ぶ前に戻すときは選ぶ前のまま（false）を渡すが、その間にほかの仕上げを変えていれば、変えたものとして保存する
  function setColor({ brightness, warmth, touched = true }) {
    Object.assign(now.finish, { brightness, warmth });
    forgetBefore('finish');
    const first = Scene.initialFinish(now, now.layout);
    now.touched = touched || Object.keys(first).some((k) => now.finish[k] !== first[k]);
    fillFinish();
    update();
  }

  return { show, save, leave, load, fileName, current: () => now, byLife, setSize, setColor, erased, setErased };
})();

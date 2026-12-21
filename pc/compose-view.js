// 合成の画面：背景の足元を決めてドールを置き、向きや大きさを直して書き出す
const ComposeView = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const PREVIEW = 2048; // 画面に描くための画像の長辺（画素）。書き出しには元の画像を使う
  const CUT = 1280; // 見本でドールの仕上げを処理するときの、切り抜きの長辺の上限（画素）
  const SHADOW = 384, SHADOW_EXPORT = 1280; // 影を計算する大きさ（見本と書き出し）
  const SCAN = 1024; // 切り抜きの印を決めるときに調べる画像の長辺（画素）
  const ZOOM = 3; // 「拡大して見る」の倍率
  const SAVE_DELAY = 400;

  const REASONS = {
    missing: '背景の倍率か上下の傾きが分からないため、大きさを計算できません。撮影セットで補うか、手で合わせてください。',
    focal: '背景かドール写真の倍率が分からないため、大きさを計算できません。手で合わせてください。',
    doll: '高さが決まっていないため、大きさを計算できません。「切り抜きの高さ」で決めるか、手で合わせてください。',
    camera: '置く面がカメラより高いため、大きさを計算できません。',
    horizon: '足元が地平線より上にあります。地面の上に置くと、大きさを計算します。',
    head: 'この位置では、ドールの頭がカメラの後ろに来ます。足元をもっと上に置いてください。',
  };

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  // なぞっている道具（'fg'：前景、'erase'：切り抜きの消しブラシ、'sharp'：くっきり残す所、'wet'：濡らす所、'snow'：雪を積もらせる所。なぞっていなければ false）、前回の指の位置（背景の画素）、保存を待つタイマー。
  // fgVersion：前景を描き直すかを決める番号（消して作り直しても重ならない）。singleVersion：消した所・くっきり残す所・濡らす所を描き直すかを決める番号
  let painting = false, stroke = null, fgTimer = 0, fgVersion = 0, eraseTimer = 0, singleVersion = 0;
  const TOOLS = ['fg', 'erase', 'sharp', 'wet', 'snow'];
  // 背景に重なる1枚のマスクの道具と、その道具で塗るマスク（雪は、地面と物の上の2枚）。COLORS：なぞる間に示す、マスクごとの色
  const SINGLES = { sharp: ['sharp'], wet: ['wet'], snow: ['snow', 'dust'] };
  const COLORS = { sharp: [255, 200, 0], wet: [0, 180, 230], snow: [255, 80, 150], dust: [150, 80, 255] };
  const MASKS = Object.values(SINGLES).flat();
  const singleTimers = { sharp: 0, wet: 0, snow: 0 };
  const withVersion = (m) => (m ? Object.assign(m, { version: ++fgVersion }) : null);
  // 描くのに使う、1枚だけのマスクの写し（塗った所がなければ null）。なぞる間は写さず、指を離したときに描き直す（毎回描き直すと重いため）
  const snapshot = (m) => (Mask.painted(m) ? { width: m.width, height: m.height, data: m.data.slice(), version: ++singleVersion } : null);
  let dragging = false; // 合成の写真をドラッグしている途中か（その間は風合いを省いて軽くする）
  let moving = false, frontFrom = null, frontTimer = 0; // 手前のぼけを動かしている途中か。動かし始めの置き方
  let cropping = false, grab = null; // 切り取る範囲を決めている途中か。動かしている角（0〜3）か 'move' と、動かし始めの範囲
  // { set, take, doll, dolls, layout, finish, touched（仕上げを変えたか）, box, sides（切り抜きが写真の端で切れている辺。box と sides は消したあとの切り抜きで決める）,
  //   fullBox（消す前の box）, pixels（印を調べる縮小した切り抜きの画素）, eraseMask（なぞっている消しマスク）, erase（描くのに使う写し）,
  //   sharpMask（なぞっている、くっきり残す所）, sharp（描くのに使う写し）, wetMask・wet（濡らす所。同じ）, snowMask・snow（雪を積もらせる地面。同じ）, dustMask・dust（雪を乗せる物。同じ）, bg, cut（画面用の Canvas）, layers, placed }
  let now = null;
  let center = null; // 拡大して見るときの、画面の中心（背景の画素）。拡大していなければ null
  let frame = 0, saveTimer = null, result = null;

  // ---- 読み込み ----

  async function show(id) {
    leave();
    const ticket = opening;
    $('#compose-body').hidden = true;
    $('#compose-missing').hidden = true;
    $('#compose-loading').hidden = false;
    $('#compose-back').href = `#take/${id}`;
    const s = await load(id).catch((e) => { console.error(e); return null; });
    if (ticket !== opening) return;
    $('#compose-loading').hidden = true;
    if (!s) { $('#compose-missing').hidden = false; return; }
    now = s;
    depthError = '';
    message('');
    fill();
    $('#compose-body').hidden = false;
    update(false);
    checkDepthMissing();
    autoDepth(s);
  }

  async function load(id) {
    const take = await Store.take(id);
    if (!take?.cutout) return null;
    const [set, dolls, bgBlob, cutBlob] = await Promise.all([Store.set(take.setId), Store.dolls(), Store.photo(take.setId), Store.photo(id)]);
    if (!set || !bgBlob || !cutBlob) return null;
    const bg = Photo.reduce(await Photo.decode(bgBlob), PREVIEW);
    const img = await Photo.decode(cutBlob), pixels = scanPixels(img), full = scan(pixels, take.cutout);
    if (!full) return null;
    const eraseMask = Mask.restoreSingle(take.erase, take.cutout), erase = snapshot(eraseMask);
    const singles = Object.fromEntries(MASKS.flatMap((n) => { const m = Mask.restoreSingle(take[n], set); return [[`${n}Mask`, m], [n, snapshot(m)]]; }));
    const marks = (erase && scan(pixels, take.cutout, erase)) || full;
    const layout = { ...Compose.initial(set), ...take.layout }, colors = await loadColors(set, take);
    const depthMap = await Store.depth(set.id).then((m) => m && { ...m, version: ++depthVersion }).catch((e) => { console.error(e); return null; });
    layout.marks ??= { top: marks.top, foot: marks.foot };
    const doll = dolls.find((d) => d.id === take.dollId) ?? null, { box, sides } = marks;
    // まだ決めていなければ（前の版で保存した置き方も）、切り抜きの下端が切れているかどうかで決める
    if (!take.layout?.part && sides.bottom) startPart({ set, take, doll, layout, box, sides }, 'up');
    const cut = Photo.reduce(img, PREVIEW);
    const layers = Layers.create({ bg, bgSize: set, cut, cutSize: take.cutout, box: full.box, cutScale: Math.min(1, CUT / Math.max(take.cutout.width, take.cutout.height)), shadowEdge: SHADOW });
    return {
      set, take, dolls, doll, layout, depthMap, auto: marks, box, sides, fullBox: full.box, pixels, eraseMask, erase, ...singles, bg, cut, layers, foreground: withVersion(Mask.restore(take.foreground, set)),
      fronts: await loadFronts(take), front: 0,
      // 前の版で保存した仕上げは見た目を変えない：blurDepth がなければ背景を一様にぼかし、shadowSource がなければ太陽の向きから作る影（初めの値から引き継がない）
      colors, finish: { ...initialFinish({ set, take, colors, depthMap }, layout), ...take.finish, ...(take.finish ? { blurDepth: Boolean(take.finish.blurDepth), shadowSource: take.finish.shadowSource ?? 'pseudo', ...Fall.pick(take.finish) } : {}) }, touched: Boolean(take.finish), plate: await loadPlate(take),
    };
  }

  // 写っている範囲を決める。全身とアップでは置く場所が違うので、位置・大きさ・向きを初めに戻す
  function startPart(s, part) {
    Object.assign(s.layout, { part, factor: 1, rotation: 0, auto: true, flip: false });
    s.layout.foot = part === 'up' ? Compose.upFoot({ ...s, cut: s.sides }) : Compose.initial(s.set).foot;
  }

  // 切り抜きの印を調べるための、縮小した切り抜きの画素
  function scanPixels(img) {
    const c = Photo.reduce(img, SCAN), { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height), r = { data, width: c.width, height: c.height };
    c.width = c.height = 0;
    return r;
  }

  // 切り抜きの印・枠と、切れている辺を、切り抜きの画素で返す。erase（消しマスク）があれば、消したあとの切り抜きで決める
  function scan(px, { width, height }, erase = null) {
    let { data } = px;
    if (erase) { data = data.slice(); Mask.applyErase(data, px.width, px.height, erase); }
    const m = Compose.findMarks(data, px.width, px.height), sides = m && Compose.findCut(data, px.width, px.height, m.box);
    const kx = width / px.width, ky = height / px.height;
    if (!m) return null;
    const point = (p) => ({ x: p.x * kx, y: p.y * ky });
    return { sides, top: point(m.top), foot: point(m.foot), box: { left: m.box.left * kx, right: m.box.right * kx, top: m.box.top * ky, bottom: m.box.bottom * ky } };
  }

  function leave() {
    flush();
    opening++;
    if (fgTimer) saveForeground();
    if (eraseTimer) saveErase();
    for (const t of Object.keys(SINGLES)) if (singleTimers[t]) saveSingle(t);
    if (frontTimer) saveFronts();
    cropping = painting = moving = false;
    frontFrom = null;
    $('#front-move').setAttribute('aria-pressed', 'false');
    $('#front-move').textContent = '動かす';
    $('#front-hint').hidden = true;
    grab = stroke = null;
    for (const t of TOOLS) {
      $(`#${t}-edit`).setAttribute('aria-pressed', 'false');
      $(`#${t}-edit`).textContent = 'なぞる';
      $(`#${t}-hint`).hidden = true;
    }
    $('#crop-edit').setAttribute('aria-pressed', 'false');
    $('#crop-edit').textContent = '範囲を決める';
    $('#crop-hint').hidden = true;
    now?.layers.dispose();
    if (now) for (const c of [now.bg, now.cut, now.eraseShown, now.eraseImage?.canvas, ...MASKS.map((n) => now[`${n}Shown`])]) if (c) c.width = c.height = 0; // iPhone の Safari が Canvas のメモリを早く返すように
    now = center = null;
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
    fillFronts();
    $('#compose-doll').replaceChildren(...[{ id: '', name: '選んでください' }, ...dolls].map((d) => Object.assign(document.createElement('option'), { value: d.id, textContent: d.name })));
    $('#compose-doll').value = doll?.id ?? '';
    fillPart();
    chooseItem(item.full && layout.part === 'up' ? 'factor' : item.key);
    fillCamera();
    fillHeight();
    $('#compose-custom-cm').value = layout.customHeight ?? '';
    $('#compose-surface').value = layout.surfaceHeight || '';
    for (const e of ['#compose-custom-error', '#compose-surface-error']) $(e).hidden = true;
    fillFinish();
    showFolds(true);
    picked = -1;
    fillDeco();
    setZoom(false);
  }

  // 写っている範囲で変わる、画面の文と欄
  function fillPart() {
    const up = now.layout.part === 'up';
    $('#compose-part').value = now.layout.part;
    $('#compose-hint').textContent = up ? 'ドラッグでドールを動かします。切り抜きの切れ目は、写真の端の外に出します。' : 'ドールの足元を置きたい場所を選びます。ドラッグで少しずつ動かせます。奥（上）へ動かすと小さく、手前（下）へ動かすと大きくなります。';
    for (const b of $('#adjust-items').children) b.hidden = up && ITEMS.find((i) => i.key === b.dataset.key).full;
    $('#compose-fixed-field').hidden = $('#compose-grid-field').hidden = $('#compose-camera-field').hidden = $('#marks-details').hidden = up;
  }

  function fillCamera() {
    const { id, cameraHeight } = now.set, preset = Shot.CAMERA_HEIGHTS.some((h) => h.value === cameraHeight);
    $('#compose-camera').value = Shot.cameraUnset(now.set) ? '' : preset ? String(cameraHeight) : 'custom';
    $('#compose-camera-custom').hidden = preset;
    $('#compose-camera-cm').value = cameraHeight;
    $('#compose-camera-error').hidden = true;
    $('#compose-camera-line').href = `#line/${id}/height/${now.take.id}`;
    $('#compose-slope-line').href = `#line/${id}/slope/${now.take.id}`;
  }

  function fillHeight() {
    const { layout, doll } = now;
    const options = [['height', doll ? `身長（${doll.height} cm）` : '身長'], ['custom', '数値で入力（座り・手持ちなど）']];
    if (doll?.fullHeight) options.splice(1, 0, ['full', `帽子込み（${doll.fullHeight} cm）`]);
    else if (layout.heightMode === 'full') layout.heightMode = 'height'; // 帽子込みの高さのないドールに変えたとき
    $('#compose-height').replaceChildren(...options.map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
    $('#compose-height').value = layout.heightMode;
    $('#compose-custom').hidden = layout.heightMode !== 'custom';
  }

  // 背景のドールまでの距離と、家でドールを撮った距離を比べる（遠近感）
  function showDistance(p) {
    const gap = now.layout.part === 'up' ? null : Compose.distanceGap(p.distance, Compose.homeDistance(now)), el = $('#compose-distance');
    el.hidden = !gap;
    if (!gap) return;
    const m = (cm) => `約 ${(cm / 100).toFixed(1)}m`;
    el.textContent = gap.near
      ? `家でドールを撮った距離（${m(gap.home)}）が、背景のドールまでの距離（${m(gap.far)}）よりかなり近いため、遠近感が合わないことがあります。撮り直すときは、カメラの高さをドールに対して同じに保ち、できるだけ離れて撮ってください。`
      : `家でドールを撮った距離は${m(gap.home)}、背景のドールまでは${m(gap.far)}です。`;
    el.dataset.level = gap.near ? 'fix' : 'ok';
  }

  function message(text) {
    $('#compose-error').textContent = text;
    $('#compose-error').hidden = !text;
  }

  // 計算し直して描く。save が true なら、少し待ってからまとめて保存する
  function update(save = true) {
    const { layout } = now;
    const p = Compose.place(now);
    now.placed = p;
    if (layout.auto && p.computed) layout.base = p.computed; // 連動を外したときや計算できない位置に動かしたときに、大きさが急に変わらないように
    const ratio = p.computed ? Math.round((p.height / p.computed) * 100) : null;
    const up = layout.part === 'up', open = up && Compose.cutVisible({ ...now, cut: now.sides }, p.matrix);
    const where = up ? 'ドールを撮ったときと同じ距離に置いています' : `カメラの高さ ${now.set.cameraHeight}cm、${Shot.resolve(now.set).slope ? `${Shot.slopeText(now.set.slope.angle)}、` : ''}ドールまで約 ${(p.distance / 100).toFixed(1)}m`;
    // 大きさを変えずに動かしたとき、その場所の大きさと大きく違えば、浮いて見えやすいことを知らせる
    const floating = !up && !layout.auto && (p.reason === 'horizon' || (ratio !== null && (ratio < 80 || ratio > 125)));
    const unset = !up && Shot.cameraUnset(now.set);
    $('#compose-info').textContent = (unset ? '「背景を撮ったカメラの高さ」を選んでください。立って撮った高さで仮に計算しています。' : '') + (p.reason ? REASONS[p.reason] : `${where}。${ratio === 100 ? '計算どおりの大きさです。' : `計算した大きさの ${ratio}% です。`}`)
      + (floating ? 'この場所に立つ大きさと違うため、浮いて見えることがあります。' : '')
      + (open ? '切り抜きの切れ目が写真の中に見えています。写真の端の外まで動かしてください。' : '');
    $('#compose-info').classList.toggle('warn', Boolean(p.reason) || open || unset || floating);
    fillItem();
    const look = Take.match(now.set, { ...now.take, layout }).items[0];
    $('#compose-look').hidden = look.key !== 'lookDown' && !up;
    $('#compose-look').textContent = look.message;
    $('#compose-look').dataset.level = look.level;
    showDistance(p);
    finishNotes();
    showCrop();
    draw();
    if (!save) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, SAVE_DELAY);
  }

  let setChanges = null; // まだ保存していない、撮影セットの値（カメラの高さと坂）
  function flush() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    const { take, layout, doll, finish, touched, set } = now;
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
    const { set } = now, c = $('#compose-canvas'), { width, height } = Pad.size(c), zoom = center ? ZOOM : 1;
    const k = Math.max(width / set.width, height / set.height) * zoom; // 端の1列が描かれずに残らないように、大きいほうに合わせる
    const offset = (size, full, at) => Math.min(0, Math.max(size - full * k, size / 2 - at * k));
    return center ? { k, x: offset(width, set.width, center.x), y: offset(height, set.height, center.y) } : { k, x: 0, y: 0 };
  }

  function draw() { frame ||= requestAnimationFrame(() => { frame = 0; if (now) { now.quick = Boolean(dragging); drawStage(); drawFinish(); drawDeco(); drawMarks(); } }); }

  function drawStage() {
    const canvas = $('#compose-canvas'), { dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), v = viewport();
    x.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);
    // 前景のブラシでなぞっている間は、なぞる前の前景のまま描き（桃色の印だけを足す）、離したときに作り直す（毎回作り直すと重い）
    now.layers.paint(x, now.fgHeld === undefined ? now : { ...now, foreground: now.fgHeld === null ? null : { ...now.foreground, version: now.fgHeld } });
    if (!dragging) drawLook(x, dpr * v.k, dpr * v.x, dpr * v.y); // 風合いは重い（100 万画素で 0.1 秒ほど）ので、ドラッグの間は省く
    const grid = $('#compose-grid').checked || gridTimer ? Compose.grid(now) : null;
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
    if ($('#compose-frame').checked && now.placed.frame) {
      Pad.stroke(x, 1.5 / v.k, () => { now.placed.frame.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.closePath(); });
    }
    if (moving) drawFrontFrame(x, 1.5 / v.k);
    if (painting === 'fg') drawSelection(x);
    if (painting === 'erase') drawErased(x);
    if (SINGLES[painting]) for (const n of SINGLES[painting]) drawSingle(x, n);
    drawCrop(x, v);
  }

  // 動かしている間は、選んでいる手前のぼけを点線で囲む（ぼけていて、どれを動かすのか分かりにくいため）
  function drawFrontFrame(x, width) {
    const f = now.fronts[now.front];
    if (!f) return;
    const b = Front.box(f, f, now.set);
    x.save();
    x.translate(b.cx, b.cy);
    x.rotate(b.angle);
    Pad.stroke(x, width, () => x.rect(-b.width / 2, -b.height / 2, b.width, b.height));
    x.restore();
  }

  // なぞっている間は、手前に重ねる所を桃色で示す（マスクの大きさで作る）
  function drawSelection(x) {
    const m = now.foreground;
    if (!m) return;
    if (now.selection?.version !== m.version) {
      if (!now.maskBg) {
        const c = Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d', { willReadFrequently: true });
        cx.drawImage(now.bg, 0, 0, m.width, m.height);
        now.maskBg = cx.getImageData(0, 0, m.width, m.height).data;
        c.width = c.height = 0;
      }
      const c = now.selection?.canvas ?? Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d');
      const image = cx.createImageData(m.width, m.height), d = image.data, b = now.maskBg;
      for (let i = 0, o = 0; i < m.color.length; i++, o += 4) {
        const a = Mask.strength(b[o], b[o + 1], b[o + 2], m.color[i], m.dry[i], m.whole[i]);
        if (!a) continue;
        d[o] = 255; d[o + 1] = 40; d[o + 2] = 140; d[o + 3] = Math.round(a * 150);
      }
      cx.putImageData(image, 0, 0);
      now.selection = { version: m.version, canvas: c };
    }
    x.drawImage(now.selection.canvas, 0, 0, now.set.width, now.set.height);
  }

  // なぞる道具を選ぶ（TOOLS のどれか。やめるときは false）
  function setPainting(tool) {
    painting = tool;
    if (tool && cropping) setCropping(false);
    if (tool && moving) setMoving(false);
    for (const t of TOOLS) {
      const on = tool === t;
      $(`#${t}-edit`).setAttribute('aria-pressed', String(on));
      $(`#${t}-edit`).textContent = on ? 'なぞり終える' : 'なぞる';
      $(`#${t}-hint`).hidden = !on;
    }
    if (tool) $('#compose-canvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    draw();
  }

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
    if (now.eraseShown) now.eraseShown.width = now.eraseShown.height = 0;
    now.eraseShown = null;
    draw();
  }

  // 指を離したとき：ドールから消し、消したあとの切り抜きで枠と印を決め直す（印を手で動かしていれば、印はそのまま）
  function finishErase() {
    now.erase = snapshot(now.eraseMask);
    const next = scan(now.pixels, now.take.cutout, now.erase);
    if (next) { // すべて消したときは、前の枠と印のまま
      const same = (p, q) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01, { marks } = now.layout;
      if (same(marks.top, now.auto.top) && same(marks.foot, now.auto.foot)) now.layout.marks = { top: next.top, foot: next.foot };
      Object.assign(now, { auto: next, box: next.box, sides: next.sides });
    }
    update();
    clearTimeout(eraseTimer);
    eraseTimer = setTimeout(saveErase, SAVE_DELAY);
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

  // ---- 背景に重なる1枚のマスクの道具（くっきり残す所・濡らす所・雪を積もらせる所） ----
  // t は道具の名前、n はマスクの名前。now[n] は描くのに使う写し、now[`${n}Mask`] はなぞっているマスク、now[`${n}Shown`] は見本に出す印

  const forget = (key) => { if (now[key]) now[key].width = now[key].height = 0; now[key] = null; };

  // なぞっている間は、塗った所を色で示す（マスクの大きさで作る）
  function drawSingle(x, n) {
    const m = now[`${n}Mask`], shown = `${n}Shown`;
    if (!m) return;
    if (!now[shown]) {
      const c = Object.assign(document.createElement('canvas'), { width: m.width, height: m.height }), cx = c.getContext('2d'), image = cx.createImageData(m.width, m.height), d = image.data, [r, g, b] = COLORS[n];
      for (let i = 0, o = 0; i < m.data.length; i++, o += 4) {
        if (!m.data[i]) continue;
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = Math.round((m.data[i] / 255) * 150);
      }
      cx.putImageData(image, 0, 0);
      now[shown] = c;
    }
    x.drawImage(now[shown], 0, 0, now.set.width, now.set.height);
  }

  // 指の位置 a から b までなぞる（背景の画素）。ブラシの太さは画面の大きさで決める
  function singleTo(t, a, b) {
    const { set } = now, mode = $(`#${t}-mode`).value, back = mode === 'restore', { k } = viewport();
    for (const n of back ? SINGLES[t].filter((m) => now[`${m}Mask`]) : [mode === 'dust' ? 'dust' : t]) {
      const m = (now[`${n}Mask`] ??= Mask.createSingle(set)), s = m.width / set.width, radius = ((4 + Number($(`#${t}-size`).value) * 0.36) / k) * s;
      Mask.strokeSingle(m, { x: a.x * s, y: a.y * s }, { x: b.x * s, y: b.y * s }, radius, back, { wet: Wet, snow: Snow }[t]?.LEVEL[mode] ?? 1);
      forget(`${n}Shown`);
    }
    draw();
  }

  function finishSingle(t) {
    for (const n of SINGLES[t]) now[n] = snapshot(now[`${n}Mask`]);
    if (t !== 'sharp') { finishNotes(); if (SINGLES[t].some((n) => now[n])) folds[t].box.open = true; }
    draw();
    clearTimeout(singleTimers[t]);
    singleTimers[t] = setTimeout(() => saveSingle(t), SAVE_DELAY);
  }

  function saveSingle(t) {
    clearTimeout(singleTimers[t]);
    singleTimers[t] = 0;
    const take = now?.take;
    if (!take) return;
    const values = Object.fromEntries(SINGLES[t].map((n) => [n, now[n] ? { width: now[n].width, height: now[n].height, data: now[n].data.slice() } : null]));
    Object.assign(take, values);
    Store.updateTake(take.id, values).then(() => { $(`#${t}-error`).hidden = true; }).catch((e) => {
      console.error(e);
      $(`#${t}-error`).hidden = false;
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

  // 前景を、指の位置 a から b までなぞる（背景の画素）。ブラシの太さは画面の大きさで決める（拡大していれば細かく塗れる）
  function paintTo(a, b) {
    const { set } = now;
    now.foreground ??= Mask.create(set);
    const m = now.foreground, s = m.width / set.width, { k } = viewport();
    const radius = ((4 + Number($('#fg-size').value) * 0.36) / k) * s;
    Mask.stroke(m, { x: a.x * s, y: a.y * s }, { x: b.x * s, y: b.y * s }, radius, $('#fg-mode').value);
    withVersion(m);
    draw();
  }

  function saveForeground() {
    clearTimeout(fgTimer);
    fgTimer = 0;
    const { take, foreground: m } = now ?? {};
    if (!take) return;
    const value = m && Mask.bounds(m) ? { width: m.width, height: m.height, color: m.color.slice(), dry: m.dry.slice(), whole: m.whole.slice() } : null;
    take.foreground = value;
    Store.updateTake(take.id, { foreground: value }).then(() => { $('#fg-error').hidden = true; }).catch((e) => {
      console.error(e);
      $('#fg-error').hidden = false;
    });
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

  // 書き出す大きさと、基準の物が残っていないか・ドールが切れていないかを知らせる
  function showCrop() {
    const { set, layout, placed } = now, r = Crop.fit(layout.crop, set), size = outputBox(now), full = Crop.isFull(layout.crop, set);
    $('#crop-size').textContent = `${full ? '切り取っていません。' : ''}書き出す大きさ：${size.width}×${size.height}`;
    const marker = (set.marker?.points ?? set.tint?.points) ?? null;
    const left = marker && !full ? Crop.countInside(r, marker) : 0;
    const warn = [
      left ? '基準にした物の角が、まだ範囲の中にあります。' : '',
      placed.frame && !full && Crop.cutsOff(r, placed.frame) && layout.part !== 'up' ? 'ドールの一部が範囲の外に出ています。' : '',
    ].join('');
    $('#crop-warning').textContent = warn;
    $('#crop-warning').hidden = !warn;
  }

  function setCropping(on) {
    cropping = on;
    if (on && painting) setPainting(false);
    if (on && moving) setMoving(false);
    if (on && center) setZoom(false);
    $('#crop-edit').setAttribute('aria-pressed', String(on));
    $('#crop-edit').textContent = on ? '範囲を決め終える' : '範囲を決める';
    $('#crop-hint').hidden = !on;
    if (on) $('#compose-canvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    draw();
  }

  // 仕上げの欄の見本：スライダーを動かす間も見えるように、ドールの周りだけを出す
  function drawFinish() {
    const canvas = $('#finish-canvas');
    if (!canvas.clientWidth) return; // 欄が隠れている
    const { width, height, dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), { set, layout, placed } = now;
    const k = Math.max(width / set.width, height / set.height, (height * 0.7) / placed.height);
    const offset = (size, full, at) => Math.min(0, Math.max(size - full * k, size / 2 - at * k));
    const ox = dpr * offset(width, set.width, layout.foot.x), oy = dpr * offset(height, set.height, layout.foot.y - placed.height * 0.4);
    x.setTransform(dpr * k, 0, 0, dpr * k, ox, oy);
    now.layers.paint(x, now);
    drawLook(x, dpr * k, ox, oy);
  }

  // 風合いを、描いた見本の切り取る範囲の中にかける（js/look.js）。Canvas の画素 = 背景の画素 × k + (ox, oy)
  function drawLook(x, k, ox, oy) {
    const r = Crop.fit(now.layout.crop, now.set), size = Compose.outputSize(r);
    const photo = { x: r.x * k + ox, y: r.y * k + oy, width: r.width * k, height: r.height * k };
    lookOn(x, photo, photo, size.width / photo.width, Math.max(size.width, size.height));
  }

  // Canvas の area（画素）に風合いをかける。photo は写真の位置（粒の位置の基準）、scale は Canvas の1画素に当たる書き出す画像の画素、
  // long は書き出す写真の長辺。周辺の暗さは area の中心と隅で決める
  function lookOn(x, area, photo, scale, long) {
    const { finish, take } = now, c = x.canvas;
    if (!Look.active(finish)) return;
    const left = Math.max(0, Math.floor(area.x)), top = Math.max(0, Math.floor(area.y)), w = Math.min(c.width, Math.ceil(area.x + area.width)) - left, h = Math.min(c.height, Math.ceil(area.y + area.height)) - top;
    if (w <= 0 || h <= 0) return;
    const image = x.getImageData(left, top, w, h);
    Look.apply(image.data, w, h, finish, {
      seed: Look.seed(take.id), scale, x: photo.x - left, y: photo.y - top, long,
      frame: { x: area.x - left, y: area.y - top, width: area.width, height: area.height },
    });
    x.putImageData(image, left, top);
  }

  // 書き出す画像の大きさと、その中の写真の位置（飾りの枠を含める）
  const outputBox = (s) => Deco.box(Compose.outputSize(Crop.fit(s.layout.crop, s.set)), Deco.of(s.layout), Compose.MAX_EDGE);

  // 書き出す画像のうち、スタンプと文字の下（紙・写真・風合い）を描く。このあと Deco.items を重ねる（風合いをかけず、くっきり残す）。x は、書き出す画像の画素で描けるように変換したコンテキスト。
  // device：Canvas の1画素に当たる書き出す画像の画素と、その変換（風合いを Canvas の画素でかけるため）
  function compose(x, s, layers, b, device) {
    const crop = Crop.fit(s.layout.crop, s.set), deco = Deco.of(s.layout), p = b.photo;
    Deco.paper(x, b, deco);
    x.save();
    x.beginPath();
    x.rect(p.x, p.y, p.width, p.height);
    x.clip();
    // 切り取る範囲だけを描く（計算は切り取る前の写真の画素のまま）
    x.translate(p.x, p.y);
    x.scale(p.width / crop.width, p.height / crop.height);
    x.translate(-crop.x, -crop.y);
    layers.paint(x, s);
    x.restore();
    // 風合い：紙を足す枠では紙にもかける（紙ごと古びる）
    const { k, ox, oy } = device, at = (r) => ({ x: r.x * k + ox, y: r.y * k + oy, width: r.width * k, height: r.height * k });
    const photo = at(p), area = Deco.hasMargin(deco) ? at({ x: 0, y: 0, width: b.width, height: b.height }) : photo;
    lookOn(x, area, photo, 1 / k, Math.max(p.width, p.height));
  }

  // 飾りの欄の見本：書き出す画像全体を、枠ごと縮めて出す
  function drawDeco() {
    const canvas = $('#deco-canvas');
    if (!canvas.clientWidth) return; // 欄が隠れている
    const { width, height, dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), b = outputBox(now);
    const k = Math.min(width / b.width, height / b.height) * dpr, ox = (width * dpr - b.width * k) / 2, oy = (height * dpr - b.height * k) / 2;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, canvas.width, canvas.height);
    // 置いた物を動かしている間は、その下が変わらないので、一度描いたものを使い回す（写真と風合いを描き直すと重い）
    if (grabbed?.base && (grabbed.base.width !== canvas.width || grabbed.base.height !== canvas.height)) grabbed.base = null; // 途中で窓の大きさが変わった
    const base = grabbed?.base;
    if (base) x.drawImage(base, 0, 0);
    x.setTransform(k, 0, 0, k, ox, oy);
    if (!base) {
      compose(x, now, now.layers, b, { k, ox, oy });
      if (grabbed) {
        grabbed.base = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
        grabbed.base.getContext('2d').drawImage(canvas, 0, 0);
      }
    }
    Deco.items(x, b, Deco.of(now.layout));
    decoView = { k: k / dpr, ox: ox / dpr, oy: oy / dpr, box: b };
    // 選んでいる物を点線で囲む（書き出しには描かない）
    const item = Deco.of(now.layout).items?.[picked];
    if (!item) return;
    const e = Deco.extent(item, b, measure), w = 1.5 / k;
    x.save();
    x.translate(item.x * b.width, item.y * b.height);
    x.rotate(((item.angle ?? 0) * Math.PI) / 180);
    for (const [style, dash] of [['rgba(0,0,0,.6)', []], ['#fff', [6 / k, 4 / k]]]) {
      x.strokeStyle = style;
      x.lineWidth = dash.length ? w : w * 2.5;
      x.setLineDash(dash);
      x.strokeRect(-e.width / 2, -e.height / 2, e.width, e.height);
    }
    x.restore();
  }

  // 画面の点（PointerEvent）を背景の画素にする
  function toPhoto(e) {
    const r = $('#compose-canvas').getBoundingClientRect(), v = viewport();
    return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k };
  }
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  const brushes = { fg: (a, b) => paintTo(a, b), erase: (a, b) => eraseTo(a, b), sharp: (a, b) => singleTo('sharp', a, b), wet: (a, b) => singleTo('wet', a, b), snow: (a, b) => singleTo('snow', a, b) };
  let origin = null;
  function moveFoot(p) {
    const { set, layout } = now;
    const below = layout.part === 'up' ? now.placed.height * 0.9 : 0; // アップは、下を背景の外へはみ出させる
    const foot = { x: clamp(p.x, 0, set.width), y: clamp(p.y, 0, set.height + below) };
    layout.foot = layout.part !== 'up' && layout.auto ? Compose.onGround(foot, set) : foot; // 大きさを変えずに動かすときは、台の上などにも置けるように止めない
    update();
  }
  // タップした位置に足元を置く（足元のないアップでは、ドラッグだけ）。ドラッグでは、指の動いた分だけ動かす（指でドールが隠れないように）
  // 範囲を決めている間は、四隅の印の近く（画面で 32px 以内）なら角を、内側なら範囲を動かす
  Pad.drag($('#compose-canvas'), () => Boolean(now), {
    start: (e) => {
      dragging = true;
      if (moving) { pickFront(toPhoto(e)); const f = now.fronts[now.front]; frontFrom = f ? { ...f } : null; draw(); return; } // 動かすたびに f を書き換えるので、動かし始めの値を写しておく
      if (painting === 'fg') now.fgHeld = now.foreground?.version ?? null;
      if (painting) { stroke = toPhoto(e); brushes[painting](stroke, stroke); return; }
      if (!cropping) { origin = now.layout.foot; return; }
      const r = Crop.fit(now.layout.crop, now.set), p = toPhoto(e), { k } = viewport();
      const near = corners(r).map((c) => Math.hypot(c.x - p.x, c.y - p.y) * k), i = near.indexOf(Math.min(...near));
      grab = near[i] <= 32 ? { corner: i, rect: r } : Crop.countInside(r, [p]) ? { corner: 'move', rect: r } : null;
    },
    move: (e, dx, dy) => {
      const { k } = viewport();
      if (moving) {
        if (frontFrom) { Object.assign(now.fronts[now.front], Front.move(frontFrom, dx / k, dy / k, now.set)); draw(); }
        return;
      }
      if (painting) { const p = toPhoto(e); if (stroke) brushes[painting](stroke, p); stroke = p; return; }
      if (!cropping) { moveFoot({ x: origin.x + dx / k, y: origin.y + dy / k }); return; }
      if (!grab) return;
      const { set, layout } = now;
      layout.crop = grab.corner === 'move' ? Crop.move(grab.rect, dx / k, dy / k, set) : Crop.drag(grab.rect, grab.corner, toPhoto(e), layout.cropRatio ?? 'free', set);
      update();
    },
    end: (e, moved, cancelled) => {
      dragging = false;
      draw(); // ドラッグの間は省いていた風合いをかけ直す（前景のブラシでは、手前に重ねる草も作り直す）
      if (moving) { frontFrom = null; changedFronts(); return; }
      if (painting === 'fg') { stroke = null; delete now.fgHeld; clearTimeout(fgTimer); fgTimer = setTimeout(saveForeground, 400); return; }
      if (painting) { stroke = null; if (painting === 'erase') finishErase(); else finishSingle(painting); return; }
      if (cropping) { grab = null; return; }
      if (!moved && !cancelled && now.layout.part !== 'up') moveFoot(toPhoto(e));
    },
  });

  $('#crop-ratio').append(...Crop.RATIOS.map((r) => Object.assign(document.createElement('option'), { value: r.id, textContent: r.label })));
  $('#crop-ratio').addEventListener('change', (e) => {
    if (!now) return;
    const { layout, set } = now;
    layout.cropRatio = e.target.value;
    layout.crop = Crop.withRatio(Crop.fit(layout.crop, set), layout.cropRatio, set);
    if (Crop.isFull(layout.crop, set)) layout.crop = null;
    if (layout.crop && !cropping) setCropping(true);
    update();
  });
  $('#crop-edit').addEventListener('click', () => { if (now) setCropping(!cropping); });
  for (const t of TOOLS) $(`#${t}-edit`).addEventListener('click', () => { if (now) setPainting(painting === t ? false : t); });
  $('#erase-clear').addEventListener('click', () => {
    if (!now?.eraseMask) return;
    now.eraseMask = null;
    if (now.eraseShown) now.eraseShown.width = now.eraseShown.height = 0;
    now.eraseShown = null;
    finishErase();
  });
  for (const t of Object.keys(SINGLES)) {
    $(`#${t}-clear`).addEventListener('click', () => {
      if (!now || !SINGLES[t].some((n) => now[`${n}Mask`])) return;
      for (const n of SINGLES[t]) { now[`${n}Mask`] = null; forget(`${n}Shown`); }
      finishSingle(t);
    });
  }

  // ---- 手前のぼけ（前景レイヤー） ----

  // 保存してある前景の画像を読む。読めない画像は飛ばす
  async function loadFronts(take) {
    const list = await Promise.all((take.fronts ?? []).map(async (f) => {
      try { return { ...f, img: await Photo.decode(f.image) }; } catch (e) { console.error(e); return null; }
    }));
    return list.filter(Boolean);
  }

  const frontSliders = new Map();
  $('#front-sliders').append(...Front.SLIDERS.map(({ key, label, min, max }) => {
    const input = el('input', { type: 'range', id: `front-${key}`, min, max, step: 1 }), output = el('output', {});
    input.addEventListener('input', () => {
      const f = now?.fronts[now.front];
      if (!f) return;
      Object.assign(f, Front.fromSlider(key, Number(input.value)));
      output.textContent = input.value;
      changedFronts();
    });
    frontSliders.set(key, { input, output });
    return el('div', { className: 'slider' }, el('label', { htmlFor: input.id, textContent: label }), output, input);
  }));

  function fillFronts() {
    const { fronts } = now, f = fronts[now.front];
    $('#front-add').hidden = fronts.length >= Front.MAX;
    $('#front-body').hidden = !f;
    $('#front-list').replaceChildren(...fronts.map((_, i) => el('option', { value: i, textContent: `前景 ${i + 1}` })));
    if (!f) { if (moving) setMoving(false); return; }
    $('#front-list').value = now.front;
    for (const [key, { input, output }] of frontSliders) { input.value = Front.toSlider(f, key); output.textContent = input.value; }
    $('#front-flip').checked = Boolean(f.flip);
  }

  function changedFronts() {
    draw();
    clearTimeout(frontTimer);
    frontTimer = setTimeout(saveFronts, 400);
  }
  function saveFronts() {
    clearTimeout(frontTimer);
    frontTimer = 0;
    const { take, fronts } = now ?? {};
    if (!take) return;
    const value = fronts.map(({ img, ...rest }) => rest);
    take.fronts = value;
    Store.updateTake(take.id, { fronts: value }).then(() => { $('#front-error').hidden = true; }).catch((e) => {
      console.error(e);
      $('#front-error').textContent = '手前のぼけを保存できませんでした。端末の空き容量を確かめてください。';
      $('#front-error').hidden = false;
    });
  }

  // 押さえた所にある前景（上に重なっているものから）を選ぶ
  function pickFront(p) {
    for (let i = now.fronts.length - 1; i >= 0; i--) {
      if (Front.hit(now.fronts[i], now.fronts[i], now.set, p)) { now.front = i; fillFronts(); return; }
    }
  }

  function setMoving(on) {
    moving = on;
    if (on && cropping) setCropping(false);
    if (on && painting) setPainting(false);
    $('#front-move').setAttribute('aria-pressed', String(on));
    $('#front-move').textContent = on ? '動かし終える' : '動かす';
    $('#front-hint').hidden = !on;
    draw(); // 選んでいる前景の囲みを出す・消す
    if (on) $('#compose-canvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  Photo.bindPicker($('#front-file'), $('#front-error'), async (file) => {
    const id = now?.take.id;
    if (!id) return;
    const { img } = await Photo.read(file);
    if (!Take.hasTransparency(await Photo.pixels(img, 64))) throw Photo.fail('透明な部分がありません。写真アプリで花や枝を切り抜いて保存した画像を選んでください。');
    const image = await Photo.thumbnail(img, 'image/png', Front.IMAGE_EDGE), small = await Photo.decode(image);
    if (now?.take.id !== id || now.fronts.length >= Front.MAX) return;
    now.fronts.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, image, width: small.naturalWidth, height: small.naturalHeight, img: small, ...Front.initial(now.fronts.length) });
    now.front = now.fronts.length - 1;
    fillFronts();
    try { saveFronts(); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
    draw();
  });
  $('#front-list').addEventListener('change', (e) => { if (now) { now.front = Number(e.target.value); fillFronts(); draw(); } });
  $('#front-flip').addEventListener('change', (e) => { const f = now?.fronts[now.front]; if (f) { f.flip = e.target.checked; changedFronts(); } });
  $('#front-move').addEventListener('click', () => { if (now) setMoving(!moving); });
  $('#front-delete').addEventListener('click', () => {
    if (!now?.fronts[now.front]) return;
    now.fronts.splice(now.front, 1);
    now.front = Math.max(0, now.front - 1);
    fillFronts();
    changedFronts();
  });
  $('#fg-clear').addEventListener('click', () => {
    if (!now?.foreground) return;
    now.foreground = null;
    saveForeground();
    draw();
  });
  $('#crop-reset').addEventListener('click', () => {
    if (!now) return;
    Object.assign(now.layout, { crop: null, cropRatio: 'free' });
    $('#crop-ratio').value = 'free';
    setCropping(false);
    update();
  });

  // ---- 操作 ----

  function setZoom(on) {
    const { layout, placed } = now;
    center = on ? { x: layout.foot.x, y: layout.foot.y - (placed?.height ?? 0) / 2 } : null;
    $('#compose-zoom').setAttribute('aria-pressed', String(on));
    $('#compose-zoom').textContent = on ? '全体を見る' : '拡大して見る';
  }
  $('#compose-zoom').addEventListener('click', () => { if (cropping) setCropping(false); setZoom(!center); draw(); });
  $('#compose-frame').addEventListener('change', draw);

  const bind = (id, event, change) => $(id).addEventListener(event, (e) => { if (now) { change(now.layout, e.target); update(); } });
  bind('#compose-flip', 'change', (l, t) => {
    l.flip = t.checked;
    if (l.part === 'up') l.foot = { ...l.foot, x: now.set.width - l.foot.x }; // 背景の端に合わせた切れ目が、反対側の端に来るように
  });
  bind('#compose-part', 'change', (l, t) => {
    startPart(now, t.value);
    if (!now.touched) now.finish = initialFinish(now, l); // 全身とアップでは、背景のぼかし方が違う
    fill();
  });

  // カメラの高さは撮影セットの値。ここでも変えられるようにし、すぐに保存する
  $('#compose-camera').append(Object.assign(document.createElement('option'), { value: '', textContent: '選んでください（今は約145cmで計算）', disabled: true }), ...Shot.CAMERA_HEIGHTS.map((h) => Object.assign(document.createElement('option'), { value: h.value, textContent: `${h.label}（約${h.value}cm）` })), Object.assign(document.createElement('option'), { value: 'custom', textContent: '数値で入力' }));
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
  const setRotation = (v) => { now.layout.rotation = clamp(v, -Compose.ROTATION, Compose.ROTATION); update(); };
  const ITEMS = [
    { key: 'camera', label: 'カメラの高さ', full: true, range: [Math.log(5), Math.log(200), 0.005], get: () => Math.log(now.set.cameraHeight), set: (v) => setHeight(Math.round(Math.exp(v))), step: (by) => setHeight(clamp(Math.round(now.set.cameraHeight) + by, ...Shot.CAMERA_HEIGHT_RANGE)), text: () => `${now.set.cameraHeight}cm`, hint: '高くするとドールは小さく、低くすると大きくなります。ます目の大きさを、道や物と見比べてください。' },
    { key: 'slope', label: '地面の坂', full: true, range: [-20, 20, 0.5], get: () => now.set.slope?.angle ?? 0, set: setSlope, step: (by) => setSlope((now.set.slope?.angle ?? 0) + by * 0.5), text: () => Shot.slopeText(now.set.slope?.angle ?? 0), hint: '奥へ上る坂は右、下る坂は左へ動かします。ます目が地面に沿うように合わせてください。' },
    { key: 'surface', label: '置く面の高さ', full: true, range: [0, 100, 1], get: () => now.layout.surfaceHeight, set: setSurface, step: (by) => setSurface(clamp(now.layout.surfaceHeight + by, ...Compose.SURFACE_RANGE)), text: () => `${now.layout.surfaceHeight}cm`, hint: 'ベンチや石の上に置くときの、地面からの高さです。地面に置くなら 0cm にします。' },
    { key: 'factor', label: '大きさ', range: [-2, 2, 0.01], get: () => Math.log2(now.layout.factor), set: (v) => setFactor(Math.abs(v) < 0.03 ? 1 : 2 ** v), step: (by) => setFactor(Math.round(now.layout.factor * 100 + by) / 100), text: () => `${Math.round(now.layout.factor * 100)}%`, hint: '計算した大きさからの微調整です。大きく違うときは、先にカメラの高さを合わせてください。' }, // 100% の近くでは 100% にそろえる
    { key: 'rotation', label: '回転', range: [-45, 45, 0.5], get: () => now.layout.rotation, set: setRotation, step: (by) => setRotation(now.layout.rotation + by * 0.5), text: () => `${now.layout.rotation > 0 ? '+' : ''}${now.layout.rotation}°`, hint: '傾きは自動で合わせてあります。必要なときだけ動かしてください。' },
  ];
  let item = ITEMS[0], gridTimer = null;

  function chooseItem(key) {
    item = ITEMS.find((i) => i.key === key);
    sliding = false;
    for (const b of $('#adjust-items').children) b.setAttribute('aria-pressed', String(b.dataset.key === key));
    const [min, max, step] = item.range;
    Object.assign($('#adjust-range'), { min, max, step });
    $('#adjust-label').textContent = item.label;
    fillItem();
  }
  function fillItem() {
    const input = $('#adjust-range');
    if (!sliding) input.value = item.get(); // 動かしている間は、つまみを指からずらさない
    input.setAttribute('aria-valuetext', item.text());
    $('#adjust-value').textContent = item.text();
    $('#adjust-hint').textContent = item.full && !now.layout.auto ? '「大きさを変えずに動かす」を選んでいるので、ドールの大きさは変わりません。' : item.hint;
  }
  // 地面に関わる値を動かしている間と、その少し後まで、ます目を出す
  function showGrid() {
    if (!item.full) return;
    clearTimeout(gridTimer);
    gridTimer = setTimeout(() => { gridTimer = null; if (now) draw(); }, 1500);
  }
  let sliding = false;
  $('#adjust-items').append(...ITEMS.map(({ key, label }) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    b.dataset.key = key;
    b.addEventListener('click', () => { chooseItem(key); showGrid(); draw(); });
    return b;
  }));
  $('#adjust-range').addEventListener('input', (e) => { if (now) { sliding = true; showGrid(); item.set(Number(e.target.value)); } });
  $('#adjust-range').addEventListener('change', () => { sliding = false; if (now) { fillItem(); flush(); } });
  for (const [id, by] of [['#adjust-less', -1], ['#adjust-more', 1]]) $(id).addEventListener('click', () => { if (now) { showGrid(); item.step(by); } });
  for (const type of ['pointerup', 'pointercancel']) $('#adjust-range').addEventListener(type, () => { sliding = false; }); // 元の位置に戻して離すと change が来ない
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
  bind('#compose-doll', 'change', (l, t) => { now.doll = now.dolls.find((d) => d.id === t.value) ?? null; fillHeight(); });
  $('#compose-reset').addEventListener('click', () => {
    Object.assign(now.layout, { factor: 1, rotation: 0, auto: true });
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
  const choices = new Map(); // 選ぶ欄の項目の名前 → select
  const notes = {}; // グループの名前 → 説明の文の要素
  const folds = {}; // 畳める組の名前 → { box（details）, head（summary）, title }
  $('#finish-groups').append(...Finish.GROUPS.flatMap(({ id, title, fold, items }) => {
    const body = items.map(({ key, label, signed, options }) => {
      if (options) {
        const select = el('select', { id: `finish-${key}` }, ...options.map(([value, text]) => el('option', { value, textContent: text })));
        select.addEventListener('change', () => {
          if (!now) return;
          now.finish[key] = select.value;
          if (key === 'fall') { if (select.value !== 'none' && !now.finish.rain) now.finish.rain = Fall.START; fillFinish(); } // 選んだら、すぐ降って見えるように
          if (key === 'glass') showGlass();
          if (key === 'look') { Object.assign(now.finish, Look.preset(select.value)); fillFinish(); } // 風合いを選ぶと、値の組が入る
          now.touched = true;
          update();
        });
        choices.set(key, select);
        return el('div', { className: 'field' }, el('label', { htmlFor: select.id, textContent: label }), select);
      }
      const input = el('input', { type: 'range', id: `finish-${key}`, min: signed ? -100 : 0, max: 100, step: 1 }), output = el('output', {});
      input.addEventListener('input', () => {
        if (!now) return;
        now.finish[key] = Number(input.value);
        now.touched = true;
        showValue(key);
        update();
      });
      sliders.set(key, { input, output, signed });
      return el('div', { className: 'slider' }, el('label', { htmlFor: input.id, textContent: label }), output, input);
    });
    body.push(notes[id] = el('p', { className: 'finish-note', hidden: true }));
    if (!fold) return [el('h4', { textContent: title }), ...body];
    const head = el('summary', { textContent: title }), box = el('details', { className: 'finish-fold' }, head, ...body);
    folds[id] = { box, head, title };
    return [box];
  }));
  notes.edge.after($('#depth-box')); // 奥行きの推定は背景のぼかしのためのものなので、そのすぐ下に置く

  // 使っている演出の組
  function usedFolds() {
    const { finish, wet, snow, dust } = now;
    return { fall: Fall.active(finish), wet: Boolean(wet && Wet.pick(finish).wet), snow: Boolean((snow || dust) && Snow.pick(finish).pile), glass: Glass.active(finish), look: Look.active(finish) };
  }
  // 見出しに、使っているかどうかを出す。open を渡すと、使っている組だけを開く
  function showFolds(open = false) {
    for (const [id, used] of Object.entries(usedFolds())) {
      const { box, head, title } = folds[id];
      head.textContent = used ? `${title}（使用中）` : title;
      if (open) box.open = used;
    }
  }

  function showValue(key) {
    const { output, signed } = sliders.get(key), v = now.finish[key];
    output.textContent = signed && v > 0 ? `+${v}` : String(v);
  }

  // 仕上げの初めの値。実写の影があれば、それを撮ったときの濃さで使う。距離に応じてぼかせるなら、背景のぼかしを 50 から始める
  // s は { set, take, colors, depthMap }。奥行きの推定があれば、背景の倍率や傾きが分からなくても距離に応じてぼかせる
  const initialFinish = (s, layout) => ({ ...Finish.initial(s.set, tintOf(s, layout), Finish.depthReady(s.set, layout.part) || Boolean(s.depthMap && Depth.ready(s.set, layout.part))), ...(s.take.plate ? { shadowSource: 'real', shadow: 100 } : {}) });
  async function loadPlate(take) {
    if (!take.plate) return null;
    try { return { ...take.plate, img: await Photo.decode(take.plate.image) }; } catch (e) { console.error(e); return null; }
  }

  // 明るさと色温度の初めの値。背景とドール写真の両方で測った色の基準があればそれから、なければ背景の光とドール写真の布の色から推し量る。
  // どちらもできなければ null（天候メモの値を使う）。夜の背景は人工の光で推し量れないので、推し量らない。
  // ドール写真で白い服を測ってあれば、色温度はそれで決める（両方の色の基準があるときは、そちらを優先する）。明るさはそのまま
  function tintOf({ set, take, colors }, layout) {
    const base = Tint.suggest(set.tint?.color, take.tint?.color) ?? (set.weather === '夜' ? null : guessOf(colors, layout));
    if (!take.white || set.weather === '夜' || (base && !base.guessed)) return base;
    const light = set.tint?.color ?? sceneOf(colors, layout);
    const brightness = base ? base.brightness : Finish.initial(set).brightness;
    const warmth = Tint.white(take.white.color, light, brightness, Boolean(set.tint));
    return warmth === null ? base : { brightness, warmth, limited: false, guessed: Boolean(base), white: true };
  }
  const COLOR_SIZE = 128; // 推し量るのに使う縮小画像の大きさ（縦横。平均を取るだけなので小さくてよい）

  // 背景の画素と、ドール写真の布の色（グリーンバックの布や、色の強い布なら null）。縮小画像から測る
  async function loadColors(set, take) {
    try {
      const [bg, doll] = await Promise.all([Photo.decode(set.thumb), Photo.decode(take.thumb)]);
      const home = take.cutout?.key ? null : Tint.cloth(await Photo.pixels(doll, COLOR_SIZE), COLOR_SIZE, COLOR_SIZE);
      return { bg: await Photo.pixels(bg, COLOR_SIZE), home, sx: COLOR_SIZE / set.width, sy: COLOR_SIZE / set.height };
    } catch (e) { console.error(e); return null; }
  }

  // 全身では足元の辺りの光を使う。アップでは背景全体
  function sceneOf(colors, layout) {
    if (!colors) return null;
    const foot = layout.part === 'up' ? null : { x: layout.foot.x * colors.sx, y: layout.foot.y * colors.sy };
    return Tint.scene(colors.bg, COLOR_SIZE, COLOR_SIZE, foot);
  }
  const guessOf = (colors, layout) => (colors?.home ? Tint.guess(sceneOf(colors, layout), colors.home) : null);

  function fillFinish() {
    const { set, take } = now, { weather } = set, tint = tintOf(now, now.layout);
    for (const [key, { input }] of sliders) { input.value = now.finish[key]; showValue(key); }
    for (const [key, select] of choices) select.value = now.finish[key];
    $('#finish-source').querySelector('[value="real"]').hidden = !now.plate;
    $('#finish-source').value = now.finish.shadowSource === 'real' && !now.plate ? 'pseudo' : now.finish.shadowSource;
    showSoftness();
    showFall();
    showGlass();
    const rest = weather === '夜' ? '夜の背景に合わせた初めの値は、まだありません。手で調整してください。' : weather ? `天候「${weather}」に合わせた値から始めています。` : '撮影セットで天候を選ぶと、天候に合わせた値から始められます。';
    const one = (!tint || tint.guessed) && (set.tint || take.tint) ? `色の基準は${set.tint ? 'ドール写真' : '背景'}でまだ測っていないため、明るさと色温度にも使えません。` : '';
    const others = `ほかは、${weather && weather !== '夜' ? `天候「${weather}」に合わせた値から始めています` : '標準の値から始めています'}。`;
    const near = now.layout.part === 'up' ? '' : 'のドールを置く辺り';
    $('#finish-weather').textContent = !tint ? one + rest
      : tint.white ? `色温度は、ドール写真の白い服が${set.tint ? '背景の色の基準' : `背景${near}の色味（控えめにしています）`}と同じ色味になるように決めています。明るさは、${tint.guessed ? `背景${near}の明るさとドール写真の布の色から推し量った値です` : weather && weather !== '夜' ? `天候「${weather}」に合わせた値です` : '標準の値です'}。${one}${others}`
      : tint.guessed ? `明るさと色温度は、背景${now.layout.part === 'up' ? '' : 'のドールを置く辺り'}の明るさと色味、ドール写真の布の色から推し量った値です（控えめにしています）。${one || '色の基準（グレーカードなど）を背景とドール写真の両方に写して測ると、より確かになります。'}${others}`
      : `明るさと色温度は、背景とドール写真の色の基準から決めています${tint.limited ? '（差が大きく、スライダーの端で止めています。家の照明の色が強すぎるかもしれません）' : ''}。${others}`;
  }

  // 影が付かない理由などを知らせる
  function finishNotes() {
    const { set, layout, placed, finish } = now, sun = Finish.sun(Shot.resolve(set), set.weather);
    const note = layout.part === 'up' ? '足元が写っていないアップでは、地面の影を付けません。'
      : now.plate && finish.shadowSource === 'real' ? '実写の影を使っています（影の濃さ 100 で、撮ったときの濃さ）。影の向きは家で撮ったときのままなので、背景の太陽の向きと合っているかを確かめてください。接地影は付けません。'
      : !finish.shadow && !finish.contact ? ''
      : finish.shadowSource === 'soft' ? (set.template === 'hand' ? '手で持つ構図では、影を付けません。'
        : '向きのない、やわらかい影を足元に付けています（曇り・雨・日陰の光）。「影の濃さ」で服の下の広い影、「接地影」で足の輪郭に沿う影の濃さを変えます。')
      : !Finish.ground({ set, layout, height: placed.height }) ? '足元が地面の上にないため、影を付けられません。'
        : !finish.shadow ? ''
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
            : set.template === 'hand' ? '手で持つ構図では、背景全体を同じ強さでぼかします。'
              : Finish.depthReady(set, layout.part) ? '足元が地面の上にないため、背景全体を同じ強さでぼかしています。'
                : '背景の倍率か上下の傾きが分からないため、背景全体を同じ強さでぼかしています。';
    notes.edge.textContent = blur;
    notes.edge.hidden = !blur;
    const soft = finish.soften ? 'ドールを輪郭ごと少しぼかしています。背景を等倍で見比べながら決めてください（「拡大して見る」）。' : '';
    notes.texture.textContent = soft;
    notes.texture.hidden = !soft;
    const what = finish.fall === 'snow' ? '雪' : '雨', splash = finish.fall === 'rain' && !now.snow && layout.part !== 'up' && set.template !== 'hand';
    const fall = !Fall.active(finish) ? '' : `遠い${what}はドールの後ろに、近い${what}は前に降らせ、遠くをかすませています。${splash ? '足元にはしぶきを描いています。' : ''}顔に重なるときは「降り方」を動かします。`;
    notes.fall.textContent = fall;
    notes.fall.hidden = !fall;
    showFolds();
    for (const key of ['wet', 'ripple']) sliders.get(key).input.closest('.slider').hidden = !now.wet;
    notes.wet.textContent = now.wet ? `遠くの景色は正しい位置に映りますが、すぐ近くに立つ物（電柱や壁）の映る位置はずれます。${now.snow ? '「積もった」雪の下は、濡れて見えません。' : ''}` : '「消す・重ねる」の「地面を濡らす」で地面をなぞると、濡れて景色が映り込みます。';
    notes.wet.hidden = false;
    sliders.get('pile').input.closest('.slider').hidden = !now.snow && !now.dust;
    notes.snow.textContent = now.snow || now.dust ? '右ほど厚く、広く積もります。0 で消えます。降る雪は「天気の演出」で足せます。' : '「消す・重ねる」の「雪を積もらせる」で地面や木をなぞると、雪が積もります。';
    notes.snow.hidden = false;
    const glass = finish.glass === 'in' ? `ドールは窓の内側にいるので、影・背景のぼかし・「手前に重ねる」で塗った所は使いません。${layout.part === 'up' ? '' : '全身では足元が浮いて見えることがあります。アップの構図か、切り取りで足元を外すのが向きます。'}`
      : finish.glass === 'out' ? 'ドールもガラス越しに見えます。顔が見えにくいときは、「曇り」を下げるか、「水滴の位置を変える」を動かします。' : '';
    notes.glass.textContent = glass;
    notes.glass.hidden = !glass;
    const look = finish.grain ? '粒子は、縮めて見ている見本では弱く見えます。「拡大して見る」で、書き出す画像と同じ粒を確かめられます。' : '';
    notes.look.textContent = look;
    notes.look.hidden = !look;
    showDepth();
  }

  // ---- 背景の奥行きの推定（機械学習。js/depth-model.js） ----

  let depthVersion = 0, depthBusy = null, depthError = ''; // depthBusy：推定している間だけ { setId, text（様子）, part（取ったファイルの割合。取っていなければ null） }
  let depthMissing = 0; // まだ取っていない機械学習のファイルの大きさ（バイト）
  const MB = (n) => Math.round(n / 1e6);

  // 推定のボタンと様子。距離に応じてぼかせる構図で出す（背景のぼかしが 0 でも出す：撮影情報がなく、初めの値が 0 の背景でも推定できるように）
  function showDepth() {
    const s = now, box = $('#depth-box');
    if (!s) return;
    box.hidden = !(s.finish.blurDepth && Depth.ready(s.set, s.layout.part));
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
    if (s.depthMap || !s.finish.blurDepth || !Depth.ready(s.set, s.layout.part) || !(await DepthModel.ready())) return;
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
        now.depthMap = { ...map, version: ++depthVersion };
        if (!now.touched) { now.finish = initialFinish(now, now.layout); fillFinish(); }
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

  $('#finish-source').addEventListener('change', (e) => { if (!now) return; now.finish.shadowSource = e.target.value; now.touched = true; showSoftness(); update(); });
  // 向きのない影では、影のぼかしは使わない
  function showSoftness() { sliders.get('softness').input.closest('.slider').hidden = now.finish.shadowSource === 'soft'; }
  // 天気の演出では、選んだものに使うスライダーだけを出す
  function showFall() {
    const { fall } = now.finish, uses = { rain: fall !== 'none', rainAngle: fall !== 'none', flake: fall === 'snow', fallSeed: fall !== 'none' };
    for (const [key, on] of Object.entries(uses)) sliders.get(key).input.closest('.slider').hidden = !on;
  }
  function showGlass() { for (const key of ['fog', 'drops', 'glassSeed']) sliders.get(key).input.closest('.slider').hidden = !Glass.active(now.finish); }
  // 天気の演出・濡れた地面・積もった雪・窓ガラス・風合いは好みの演出なので、初めの値に戻しても変えない（変えていれば、仕上げを変えたものとして保存する）
  // 積もった雪は作り直すのに時間がかかるので、スライダーを動かす間は粗く作り、離したら作り直す
  sliders.get('pile').input.addEventListener('input', () => { if (now) now.snowQuick = true; });
  sliders.get('pile').input.addEventListener('change', () => { if (now?.snowQuick) { now.snowQuick = false; draw(); } });
  $('#finish-reset').addEventListener('click', () => {
    const look = Look.pick(now.finish), fall = Fall.pick(now.finish), glass = Glass.pick(now.finish), wet = Wet.pick(now.finish), snow = Snow.pick(now.finish);
    now.finish = { ...initialFinish(now, now.layout), ...wet, ...snow, ...fall, ...glass, ...look };
    now.touched = fall.fall !== 'none' || Glass.active(glass) || wet.wet !== Wet.NONE.wet || wet.ripple !== Wet.NONE.ripple || snow.pile !== Snow.NONE.pile || Look.active(look) || look.look !== 'none';
    fillFinish();
    update();
  });
  $('#finish-plain').addEventListener('click', () => { Object.assign(now.finish, Finish.NEUTRAL); now.touched = true; fillFinish(); update(); });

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
  options('#deco-frame', Deco.FRAMES);
  options('#deco-color', Deco.COLORS);
  options('#deco-outline', Deco.OUTLINES);
  options('#deco-outline-color', Deco.COLORS);
  options('#deco-outline-width', Deco.WIDTHS);
  options('#deco-font', Deco.FONTS);
  const DECO = { frame: '#deco-frame', color: '#deco-color', outline: '#deco-outline', outlineColor: '#deco-outline-color', outlineWidth: '#deco-outline-width' };
  let picked = -1, decoView = null; // 選んでいる置いた物の番号と、飾りの見本の変換（画面の点 = 書き出す画像の画素 × k + (ox, oy)）

  // 文字の幅を測る（当たり判定と、選んだ物の囲み）
  const measurer = document.createElement('canvas').getContext('2d');
  const measure = (text, font) => { measurer.font = font; return measurer.measureText(text).width; };
  // 同梱の書体を読み込んでから描き直す（読み込む前は、ほかの書体で描かれる）
  Promise.all(Object.values(Deco.FONTS).map((f) => document.fonts.load(`${f.weight} 32px ${f.family}`))).then(() => { if (now) draw(); }, () => {});

  // 飾りの値を変える。枠も縁取りも置いた物もなければ持たない
  function changeDeco(change) {
    const deco = structuredClone(Deco.of(now.layout));
    deco.items ??= [];
    change(deco);
    if (deco.frame === 'none' && deco.outline === 'none' && !deco.items.length) delete now.layout.deco;
    else now.layout.deco = deco;
    fillDeco();
    update();
  }

  function fillDeco() {
    const deco = Deco.of(now.layout), item = deco.items?.[picked];
    if (!item) picked = -1;
    for (const [key, id] of Object.entries(DECO)) $(id).value = deco[key];
    $('#deco-color').disabled = deco.frame === 'none';
    $('#deco-outline-color').disabled = $('#deco-outline-width').disabled = deco.outline === 'none';
    $('#deco-hint').textContent = Deco.hasMargin(deco)
      ? '紙を足した分だけ、書き出す画像が大きくなります（長辺の上限を超えるときは、全体を縮めます）。風合いをかけているときは、紙にもかかります。' : '';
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
    button.addEventListener('click', () => { if (now) changeDeco((deco) => { deco.items.push(Deco.newItem('stamp', deco, { shape })); picked = deco.items.length - 1; }); });
    return button;
  }));
  // 文字を置く。文字を選んでいるときは、欄を直すとその文字が変わる
  $('#deco-add-text').addEventListener('click', () => {
    const text = $('#deco-text').value.trim();
    if (!now || !text) return;
    changeDeco((deco) => { deco.items.push(Deco.newItem('text', deco, { text, font: $('#deco-font').value })); picked = deco.items.length - 1; });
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

  // 見本の上で、置いた物を選んで動かす
  const toBox = (e) => { const r = $('#deco-canvas').getBoundingClientRect(), v = decoView; return { x: (e.clientX - r.left - v.ox) / v.k, y: (e.clientY - r.top - v.oy) / v.k }; };
  let grabbed = null, decoFrame = 0; // grabbed：動かしている物（{ from：動かし始めの位置, base：その下の絵 }）
  function dropBase() { if (grabbed?.base) grabbed.base.width = grabbed.base.height = 0; }
  Pad.drag($('#deco-canvas'), () => Boolean(now && decoView), {
    start: (e) => {
      const p = toBox(e), deco = Deco.of(now.layout);
      picked = Deco.hit(deco, decoView.box, p.x, p.y, measure);
      grabbed = picked >= 0 ? { from: { x: deco.items[picked].x, y: deco.items[picked].y } } : null;
      fillDeco();
      draw();
    },
    move: (e, dx, dy) => {
      if (!grabbed) return;
      const { box: b, k } = decoView, clamp01 = (v) => Math.min(1, Math.max(0, v));
      const item = now.layout.deco.items[picked];
      item.x = clamp01(grabbed.from.x + dx / k / b.width);
      item.y = clamp01(grabbed.from.y + dy / k / b.height);
      decoFrame ||= requestAnimationFrame(() => { decoFrame = 0; if (now) drawDeco(); }); // 左の見本には出ないので、飾りの見本だけを描き直す
    },
    end: () => { if (grabbed) { dropBase(); grabbed = null; update(); } },
  });

  // ---- 書き出し ----

  async function render(type) {
    const s = now, crop = Crop.fit(s.layout.crop, s.set), b = outputBox(s), size = { width: b.width, height: b.height };
    const c = Object.assign(document.createElement('canvas'), size);
    let layers = null;
    try {
      const x = c.getContext('2d');
      if (!x) throw new Error('context');
      const [bg, cut] = [await Photo.decode(await Store.photo(s.set.id)), await Photo.decode(await Store.photo(s.take.id))];
      await Promise.all(Object.values(Deco.FONTS).map((f) => document.fonts.load(`${f.weight} 32px ${f.family}`))).catch(() => {});
      // 切り抜きは、書き出す画像の中での大きさまで縮めてから処理する
      const { fullBox: box } = s, [a, bb] = s.placed.matrix, cutScale = Math.min(1, Math.hypot(a, bb) * (b.photo.width / crop.width));
      layers = Layers.create({ bg, bgSize: s.set, cut, cutSize: s.take.cutout, box, cutScale, shadowEdge: SHADOW_EXPORT });
      compose(x, s, layers, b, { k: 1, ox: 0, oy: 0 });
      Deco.items(x, b, Deco.of(s.layout));
      // Canvas から作る画像には、元の写真の撮影情報（位置情報など）は入らない
      const blob = await new Promise((resolve) => c.toBlob(resolve, type, 0.92));
      if (!blob || blob.type !== type) throw new Error('toBlob');
      return { blob, ...size };
    } finally {
      layers?.dispose();
      c.width = c.height = 0;
    }
  }

  function closeResult() {
    if (result) URL.revokeObjectURL(result.url);
    result = null;
    $('#export-image').removeAttribute('src');
    $('#export-download').removeAttribute('href');
  }

  $('#compose-export').addEventListener('click', async (e) => {
    const button = e.currentTarget, ticket = opening, type = $('#compose-type').value;
    button.disabled = true;
    button.textContent = '書き出し中…';
    message('');
    try {
      const r = await render(type);
      if (ticket !== opening) return;
      const d = new Date(), pad = (n) => String(n).padStart(2, '0');
      const name = `${APP_INFO.shortName.toLowerCase()}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${type === 'image/png' ? 'png' : 'jpg'}`;
      closeResult();
      result = { file: new File([r.blob], name, { type }), url: URL.createObjectURL(r.blob) };
      $('#export-image').src = result.url;
      $('#export-size').textContent = `${r.width}×${r.height}・${(r.blob.size / 1048576).toFixed(1)} MB`;
      $('#export-download').href = result.url;
      $('#export-download').download = name;
      $('#export-share').hidden = !navigator.canShare?.({ files: [result.file] });
      $('#export-error').hidden = true;
      $('#export-dialog').showModal();
    } catch (err) {
      console.error(err);
      if (ticket === opening) message('画像を書き出せませんでした。ほかのアプリやタブを閉じて、もう一度試してください。');
    } finally {
      button.disabled = false;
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

  return { show, leave };
})();

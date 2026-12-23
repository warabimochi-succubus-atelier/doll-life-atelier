// ドール写真の画面：背景との照合の結果、機械学習での切り抜き、切り抜き PNG の読み込み、グリーンバックでの切り抜き、ドールの選択
const TakeView = (() => {
  const $ = (s) => document.querySelector(s);
  const LABELS = { ok: 'このままでよい', fix: '合成で補正できる', retake: '撮り直し推奨', unknown: '比べられない' };
  // 見下ろす角度と光の向きは合成では直せないので、真ん中の段階の言い方を変える
  const FIX_LABEL = { pitch: '構図によっては使える', lookDown: '構図によっては使える', light: '構図によっては使える' };
  const NAMES = { pitch: '上下の傾き', lookDown: '見下ろす角度', roll: '左右の傾き', focal: '焦点距離', light: '光の向き' };
  const OVERALL = {
    ok: 'この写真は、そのまま合成に使えます', fix: '少しずれがありますが、合成に使えます',
    retake: '撮り直しをおすすめします', unknown: '比べられる撮影情報がありません',
  };

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  let set = null, take = null, dolls = [], urls = [];
  let original = null; // 元のドール写真（Blob。取り込むときに保存したもの。前の版で取り込んだドール写真にはない）

  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
  };
  const release = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
  const imageUrl = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
  function showError(text) {
    $('#take-error').textContent = text;
    $('#take-error').hidden = !text;
  }

  async function show(id) {
    leave();
    const ticket = opening;
    $('#take-body').hidden = true;
    $('#take-missing').hidden = true;
    $('#take-back').href = '#sets';
    let t, s, list = [];
    try {
      t = await Store.take(id);
      if (t) [s, list, original] = await Promise.all([Store.set(t.setId), Store.dolls(), Store.original(id)]);
    } catch (e) { console.error(e); }
    if (ticket !== opening) return;
    if (!t || !s) { $('#take-missing').hidden = false; return; }
    take = t;
    set = s;
    dolls = list;
    $('#take-back').href = `#set/${s.id}`;
    showError('');
    $('#cutout-error').hidden = true;
    $('#key-error').hidden = true;
    $('#ml-error').hidden = true;
    $('#ml-reload').hidden = true;
    $('#take-window').checked = take.windowLight;
    $('#take-doll').replaceChildren(el('option', { value: '', textContent: '選んでください' }), ...dolls.map((d) => el('option', { value: d.id, textContent: `${d.name}（${d.height} cm）` })));
    $('#take-doll').value = dolls.some((d) => d.id === take.dollId) ? take.dollId : '';
    $('#take-no-doll').hidden = dolls.length > 0;
    render();
    checkMissing(); // 奥行きの推定で、共通の推論の道具を先に取り終えていることがある
    $('#take-body').hidden = false;
  }

  function leave() {
    opening++;
    picking = false;
    closeKey();
    closeMl();
    set = take = original = null;
    release();
    for (const i of ['#take-bg', '#take-original', '#cutout-photo']) $(i).removeAttribute('src');
  }

  function matchRow(x) {
    const badge = el('span', { className: 'badge', textContent: (x.level === 'fix' && FIX_LABEL[x.key]) || LABELS[x.level] });
    badge.dataset.level = x.level;
    return el('li', {}, el('div', { className: 'match-head' }, el('b', { textContent: NAMES[x.key] }), badge), el('p', { textContent: x.message }));
  }

  function render() {
    release();
    $('#take-bg').src = imageUrl(set.thumb);
    $('#take-original').src = imageUrl(take.thumb);

    const r = Take.match(set, take), overall = $('#take-overall');
    overall.textContent = OVERALL[r.overall];
    overall.dataset.level = r.overall;
    $('#take-items').replaceChildren(...r.items.map(matchRow));
    // 元の写真に撮影情報がないときは、選び方を案内する
    $('#take-no-info').hidden = Boolean(take.info.focal35 || take.info.accel);

    const c = take.cutout;
    $('#cutout-photo').hidden = !c;
    if (c) $('#cutout-photo').src = imageUrl(c.thumb);
    const odd = Boolean(c) && !Take.fits(take, c);
    $('#cutout-warning').hidden = !odd;
    if (odd) $('#cutout-warning').textContent = `元の写真（${take.width}×${take.height}）より切り抜き（${c.width}×${c.height}）のほうが大きくなっています。別の写真の切り抜きかもしれません。`;
    showCut();
    showRef();
    showWhite();
    showPlate();
    $('#take-compose').hidden = !c;
    $('#take-compose').href = `#compose/${take.id}`;
    $('#cutout-text').textContent = c ? '切り抜きを選び直す' : '切り抜きを読み込む';
    const model = c?.model && (Cutout.MODELS.find((m) => m.id === c.model)?.label ?? c.model);
    $('#cutout-source').textContent = model ? `機械学習（${model}）で切り抜きました。` : c?.key ? 'グリーンバックで切り抜きました。' : '';
    $('#cutout-source').hidden = !model && !c?.key;
    // 元の写真を保存してあれば、選び直さずに切り抜ける
    $('#key-pick').hidden = Boolean(original);
    $('#key-run').hidden = !original;
    showMl();
  }

  // 足元が元の写真の端で切れていれば知らせる。画像を読んで調べるので、切り抜きか消した所が変わったときだけ調べ直す
  const CUT_SCAN = 800; // 調べるときの、元の写真の長辺（画素）
  const CUT_ERROR = 15; // 切り抜きを元の写真の中に見つけられたとみなす、明るさの差の上限（合っていれば 3 ほど、大きさが違うと 20 を超える）
  let cutKey = '', cutFound = null;
  async function showCut() {
    const t = take, show = () => { const text = Take.cutNote(cutFound, t.layout?.part ?? null); $('#cutout-cut').textContent = text; $('#cutout-cut').hidden = !text; };
    const c = t.cutout, key = c ? [t.id, c.width, c.height, c.thumb.size, t.erase ? t.erase.data.reduce((a, v) => a + v, 0) : 0].join() : '';
    if (key === cutKey) { show(); return; }
    cutKey = key;
    cutFound = null;
    show();
    if (!c || !Take.fits(t, c)) return;
    try {
      const found = await findCut(t);
      if (take?.id !== t.id || cutKey !== key) return;
      cutFound = found;
      show();
    } catch (e) { console.error(e); if (cutKey === key) cutKey = ''; }
  }
  async function findCut(t) {
    const k = Math.min(1, CUT_SCAN / Math.max(t.width, t.height)), size = (v) => Math.max(1, Math.round(v * k));
    const same = t.cutout.width === t.width && t.cutout.height === t.height, photo = { width: size(t.width), height: size(t.height) };
    if (!same && !t.preview) return null; // 前の版で読み込んだドール写真には、位置を比べる縮小版がない
    const img = await Photo.decode(await Store.photo(t.id));
    const read = (scale) => { const width = size(t.cutout.width / scale), height = size(t.cutout.height / scale); return { width, height, data: pixelsOf(img, width, height) }; };
    let cut = null, y = 0;
    if (same) cut = read(1);
    else {
      const original = { values: Plate.gray(pixelsOf(await Photo.decode(t.preview), photo.width, photo.height)), ...photo };
      let error = CUT_ERROR;
      for (const scale of Take.cutoutScales(t)) {
        const c = read(scale), alpha = Uint8ClampedArray.from({ length: c.width * c.height }, (_, n) => c.data[n * 4 + 3]);
        const at = Plate.align(original, { values: Plate.gray(c.data), alpha, width: c.width, height: c.height });
        if (at && at.error < error) { error = at.error; cut = c; y = at.y; }
      }
      if (!cut) return null;
    }
    const erase = Scene.snapshot(Mask.restoreSingle(t.erase, t.cutout));
    if (erase) Mask.applyErase(cut.data, cut.width, cut.height, erase);
    return Take.bottomCut(cut, photo, y);
  }

  // 基準にする物での比較。物の角を合わせるには、元の写真の縮小版が要る（前の版で読み込んだドール写真にはないので、選び直してもらう）
  function showRef() {
    const r = Take.homeCompare(set, take, dolls.find((d) => d.id === take.dollId) ?? null), el = $('#take-ref-result'), m = (cm) => (cm < 100 ? `${Math.round(cm)}cm` : `${(cm / 100).toFixed(1)}m`);
    $('#take-ref-measure').hidden = !take.preview;
    $('#take-ref-measure').href = `#line/${take.id}/home`;
    $('#take-ref-measure').textContent = take.marker || take.tint ? '物の角を合わせ直す' : '元の写真で物の角を合わせる';
    $('#take-preview-pick').hidden = Boolean(take.preview);
    const color = $('#take-tint-result');
    color.textContent = set.tint && take.tint ? '色の基準：背景とドール写真の両方で測りました。合成で、明るさと色温度の初めの値に使います。'
      : take.tint ? '色の基準：背景ではまだ測っていません。撮影セットの「登録した物（箱・お札など）の角から求める」で、背景でも測ってください。'
        : set.tint ? '色の基準：背景で測っています。この写真でも色の基準の角を合わせると、明るさと色温度の初めの値に使えます。' : '';
    color.hidden = !color.textContent;
    if (!r) {
      el.textContent = take.preview ? '' : '物の角を合わせるには、このドール写真の元の写真を、もう一度選んでください（前の版で読み込んだ写真のため）。';
      el.dataset.level = 'unknown';
      el.hidden = !el.textContent;
      return;
    }
    el.hidden = false;
    const there = r.grow > 1.02 ? '合わせる目安' : '現地';
    const height = `カメラの高さ：家 ${Math.round(r.home.height)}cm、${there} ${Math.round(r.field.height)}cm`
      + (r.heightOff ? `（家のほうが${r.heightGap > 0 ? '高い' : '低い'}ため、見下ろす角度が変わります。撮り直すときは、${there}の高さに合わせてください）` : '（ほぼ同じです）');
    const distance = r.field.distance === null ? `ドールまでの距離：家 ${m(r.home.distance)}（現地は、撮影ガイドか合成でドールを置く位置を決めると比べられます）`
      : `ドールまでの距離：家 ${m(r.home.distance)}、${there} ${m(r.field.distance)}` + (r.near ? '（家のほうがかなり近いため、遠近感が合わないことがあります）' : '');
    el.textContent = `${height}。${distance}。${r.grow > 1.02 ? `目安は、現地のカメラの高さと距離を、ドールの大きさに縮めた値です（実物の約 ${r.grow.toFixed(1)}倍に置くため）。` : ''}`;
    el.dataset.level = r.heightOff || r.near ? 'fix' : 'ok';
  }

  // ---- 白い服を色の基準にする ----
  // 切り抜きの白い服をタップすると、その周りの色を測って保存する（take.white：{ x, y（切り抜きの幅・高さに対する 0〜1）, color }）。
  // 合成で、色温度の初めの値に使う。服が白いかはアプリでは決められないので、利用者が選ぶ

  const WHITE_REASONS = {
    small: 'ドールの外か、縁に近すぎます。白い服の真ん中あたりを選んでください。',
    blown: '白く飛んでいて、色を測れません。影になっていない、少し暗めの所を選んでください。',
    dark: '暗すぎて、色を測れません。影になっていない所を選んでください。',
    uneven: '明るさのむらが大きすぎます（しわや影にかかっています）。平らな所を選んでください。',
    color: '白や灰色ではないようです。白い服の所を選んでください。',
  };
  let picking = false;

  function showWhite(error = '') {
    const c = take.cutout, w = take.white;
    $('#white-box').hidden = !c;
    $('#cutout-wrap').classList.toggle('picking', picking);
    $('#white-mark').hidden = !c || !w || picking;
    if (w) Object.assign($('#white-mark').style, { left: `${w.x * 100}%`, top: `${w.y * 100}%` });
    $('#white-text').textContent = picking ? '切り抜きの白い服（影やしわのない平らな所）を選んでください。'
      : w ? '白い服を色の基準にしています（白い丸の所）。合成で、白い服が背景の光と同じ色味になるように、色温度の初めの値を決めます。'
        : 'ドールが白い服を着ていれば、その色を色の基準にできます。色温度の初めの値が、より確かになります。';
    $('#white-pick').textContent = picking ? 'やめる' : w ? '白い服を選び直す' : '白い服を選んで色の基準にする';
    $('#white-delete').hidden = !w || picking;
    $('#white-error').textContent = error;
    $('#white-error').hidden = !error;
  }

  $('#white-pick').addEventListener('click', () => { picking = !picking; showWhite(); });
  $('#white-delete').addEventListener('click', () => change({ white: null }));
  $('#cutout-photo').addEventListener('click', async (e) => {
    if (!picking || !take?.cutout) return;
    const t = take, box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    try {
      // 切り抜きの長辺 512px の縮小版で測る（平均を取るだけなので足りる）
      const img = await Photo.decode(await Store.photo(t.id)), k = Math.min(1, 512 / Math.max(t.cutout.width, t.cutout.height));
      const w = Math.max(1, Math.round(t.cutout.width * k)), h = Math.max(1, Math.round(t.cutout.height * k));
      const r = Tint.spot(pixelsOf(img, w, h), w, h, x * w, y * h);
      if (take?.id !== t.id) return;
      if (!r.ok) { showWhite(WHITE_REASONS[r.reason]); return; }
      picking = false;
      await save({ white: { x, y, color: r.color } });
    } catch (err) {
      console.error(err);
      showWhite('色を測れませんでした。もう一度試してください。');
    }
  });

  // ---- 実写の影（クリーンプレート） ----

  function showPlate() {
    const p = take.plate, ready = take.preview && take.cutout;
    $('#plate-photo').hidden = !p;
    if (p) $('#plate-photo').src = imageUrl(p.image);
    $('#plate-text').hidden = !p && ready;
    $('#plate-text').textContent = p ? '取り出した影です（黒い所が影）。合成の「仕上げ」で、太陽の向きから作る影の代わりに使います。'
      : !take.preview ? '先に「基準にする物で比べる」の「元の写真を選び直す」で、このドール写真の元の写真を選び直してください（前の版で読み込んだ写真のため）。'
        : '先に切り抜きを読み込んでください。影の所と、ドールの所を見分けるのに使います。';
    $('#plate-pick').hidden = !ready;
    $('#plate-label').textContent = p ? 'ドールのいない写真を選び直す' : 'ドールのいない写真を読み込む';
    $('#plate-delete').hidden = !p;
  }

  // 画像を w × h の Canvas に描いて、画素を読む
  function pixelsOf(img, w, h) {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, h);
    const data = x.getImageData(0, 0, w, h).data;
    c.width = c.height = 0;
    return data;
  }

  Photo.bindPicker($('#plate-file'), $('#plate-error'), async (file) => {
    const t = take, { info, width, height, img } = await Photo.read(file);
    if (!Plate.sameFrame(t, { width, height, info })) throw Photo.fail('ドール写真と同じ構図の写真ではないようです。三脚で固定したまま、ドールだけをどけて撮った写真を選んでください。');
    // 元の写真の縮小版の大きさで比べる（影はやわらかいので、この大きさで足りる）
    const original = await Photo.decode(t.preview), pw = original.naturalWidth, ph = original.naturalHeight, k = pw / t.width;
    const withDoll = pixelsOf(original, pw, ph), clean = pixelsOf(img, pw, ph);
    // 切り抜きが元の写真のどこにあったか
    const cutImg = await Photo.decode(await Store.photo(t.id)), cw = Math.max(1, Math.round(t.cutout.width * k)), ch = Math.max(1, Math.round(t.cutout.height * k));
    const cut = pixelsOf(cutImg, cw, ch), alpha = Uint8ClampedArray.from({ length: cw * ch }, (_, i) => cut[i * 4 + 3]);
    const same = t.cutout.width === t.width && t.cutout.height === t.height;
    const at = same ? { x: 0, y: 0, error: 0 } : Plate.align({ values: Plate.gray(withDoll), width: pw, height: ph }, { values: Plate.gray(cut), alpha, width: cw, height: ch });
    if (!at || at.error > 25) throw Photo.fail('切り抜きが、元の写真のどこにあるか見つかりませんでした。このドール写真の切り抜きか確かめてください。');
    // ドールの所（少し広げる）は影に入れない
    const doll = new Float32Array(pw * ph);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const X = at.x + x, Y = at.y + y; if (X < pw && Y < ph) doll[Y * pw + X] = alpha[y * cw + x] / 255; }
    const grown = Finish.blur(doll, pw, ph, 1, Math.max(2, pw * 0.003), false).map((v) => (v > 0.02 ? 1 : 0));
    const dark = Finish.blur(Float32Array.from(Plate.extract(withDoll, clean, pw, ph, grown)), pw, ph, 1, 1, false);
    const box = Plate.bounds(dark, pw, ph);
    if (!box) throw Photo.fail('影が見つかりませんでした。2枚の間に明るさが変わっていないか、床に影が落ちているかを確かめてください。');
    const c = Object.assign(document.createElement('canvas'), { width: box.width, height: box.height }), x = c.getContext('2d'), image = x.createImageData(box.width, box.height);
    for (let y = 0; y < box.height; y++) for (let xx = 0; xx < box.width; xx++) image.data[(y * box.width + xx) * 4 + 3] = dark[(box.y + y) * pw + box.x + xx];
    x.putImageData(image, 0, 0);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    c.width = c.height = 0;
    if (!blob) throw Photo.fail('影を保存できませんでした。');
    if (take?.id !== t.id) return;
    // 影の画像は縮小版の画素（box）で持ち、scale で元の写真の画素に、offset で切り抜きの画素に直す
    const plate = { image: blob, ...box, scale: 1 / k, offset: { x: at.x / k, y: at.y / k } };
    try { await save({ plate }); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
  });
  $('#plate-delete').addEventListener('click', () => change({ plate: null }));

  async function save(changes, blob) {
    const id = take.id;
    showError('');
    const item = await Store.updateTake(id, changes, blob);
    if (take?.id !== id) return;
    take = item;
    render();
  }

  async function change(changes) {
    try { await save(changes); } catch (e) {
      console.error(e);
      showError('保存できませんでした。もう一度試してください。');
    }
  }

  Photo.bindPicker($('#cutout-file'), $('#cutout-error'), async (file) => {
    const id = take.id;
    const { cutout, blob } = await Imports.readCutout(file);
    if (take?.id !== id) return; // 読み込みの間に別の画面へ移った
    await useCutout(cutout, blob);
  });

  // 切り抜きを保存する（読み込んだときも、グリーンバックで切り抜いたときも）。more はほかに一緒に保存するもの
  async function useCutout(cutout, blob, more = {}) {
    // 印と写っている範囲は、新しい切り抜きから決め直す。置いた位置などは残す（アップの位置は切り抜きの形で決まるので残さない）
    const { part, foot, ...rest } = take.layout ?? {};
    const layout = take.layout ? { ...rest, ...(part === 'up' ? {} : { foot }), marks: null } : null;
    // 消しブラシで消した所は、前の切り抜きに付けたものなので捨てる
    try { await save({ ...more, cutout, layout, erase: null, white: null }, blob); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
  }

  // 読み込んだドール写真と同じ写真か（画素数と撮った日時）
  const sameOriginal = (t, { info, width, height }) => width === t.width && height === t.height && !(info.time && t.info.time && info.time !== t.info.time);
  const OTHER_PHOTO = '読み込んだドール写真とは別の写真です。同じ写真を選んでください。';

  // 選んでもらった元の写真を、次から選ばずに済むよう保存する（前の版で取り込んだドール写真）。縮小版もなければ残す
  async function keepOriginal(id, { blob, img }) {
    const preview = take.preview ? null : await Photo.preview(img);
    await Store.saveOriginal(id, blob);
    if (take?.id !== id) return;
    original = blob;
    if (preview) await save({ preview });
    else render();
  }

  // ---- 機械学習で切り抜く（モデルの一覧は js/cutout.js、推論は js/cutout-model.js） ----
  // 元の写真の画素数のまま切り抜き、縮小版で見せる。「この切り抜きを使う」で保存する

  const MODEL_KEY = 'doa.atelier.cutoutModel'; // 選んだモデル（端末ごと）
  const MB = (n) => Math.round(n / 1e6);
  let mlBusy = null; // 切り抜いている間だけ { id（ドール写真）, text（様子）, part（取ったファイルの割合。取っていなければ null） }
  let mlResult = null; // { id, canvas（元の画素数）, model }
  let mlMissing = null; // 選んだモデルで、まだ取っていないファイルの大きさ（バイト。調べ終わるまで null）
  let mlUnder = null; // 下地にする撮影セットの背景 { setId, img }

  function chosenModel() {
    let id = null;
    try { id = localStorage.getItem(MODEL_KEY); } catch { /* 覚えておけないときは初めのモデル */ }
    return Cutout.pick(id, CutoutModel.where);
  }

  // モデルが2つ以上あるときだけ、選ぶ欄を出す（Electron では、ブラウザで動かない BiRefNet_lite も選べる）
  const models = Cutout.list(CutoutModel.where);
  $('#ml-model').replaceChildren(...models.map((m) => el('option', { value: m.id, textContent: m.label })));
  $('#ml-model').value = chosenModel()?.id ?? '';
  $('#ml-model-field').hidden = models.length < 2;
  $('#ml-model').addEventListener('change', (e) => {
    try { localStorage.setItem(MODEL_KEY, e.target.value); } catch (err) { console.error(err); }
    checkMissing();
  });

  async function checkMissing() {
    const m = chosenModel();
    mlMissing = null;
    const n = await CutoutModel.missing(m);
    if (chosenModel() !== m) return;
    mlMissing = n;
    showMl();
  }
  checkMissing();

  function showMl() {
    if (!take) return;
    const busy = mlBusy?.id === take.id, bar = $('#ml-progress'), again = take.cutout ? '切り抜き直す' : '切り抜く';
    $('#ml-run').hidden = !original || busy || Boolean(mlBusy);
    $('#ml-pick').hidden = Boolean(original) || busy || Boolean(mlBusy);
    $('#ml-run').textContent = `機械学習で${again}`;
    $('#ml-pick span').textContent = `元の写真を選んで機械学習で${again}`;
    $('#ml-model').disabled = Boolean(mlBusy);
    bar.hidden = !busy || mlBusy.part === null;
    bar.value = (busy && mlBusy.part) || 0;
    if (mlBusy) { $('#ml-status').textContent = busy ? mlBusy.text : 'ほかのドール写真を切り抜いています。終わると、このドール写真も切り抜けます。'; return; }
    const parts = [];
    if (!original) parts.push('このドール写真は前の版で取り込んだので、元の写真が保存されていません。元の写真を選ぶと切り抜けます（選んだ写真は、次から選ばずに済むよう保存します）。');
    if (mlMissing) parts.push(`初めての切り抜きでは、機械学習のファイル（約 ${MB(mlMissing)} MB）をダウンロードします（写真は送りません）。`);
    const m = chosenModel();
    parts.push(CutoutModel.native ? `1枚に ${m && CutoutModel.triesGpu(m) ? '10〜30' : '15〜40'} 秒ほどかかります。`
      : CutoutModel.usesGpu() ? '1枚に 10〜30 秒ほどかかります。'
      : MlFiles.backends().includes('webgpu') ? 'この PC では前に GPU が続けて止まったので、GPU を使わずに切り抜きます。1枚に 1〜2 分かかり、そのあいだ画面が止まります。'
        : 'このブラウザでは GPU を使えないため、1枚に 1〜2 分かかり、そのあいだ画面が止まります。');
    $('#ml-status').textContent = parts.join('');
  }

  function closeMl() {
    if (mlResult) mlResult.canvas.width = mlResult.canvas.height = 0;
    mlResult = null;
    $('#ml-panel').hidden = true;
  }

  async function runMl(blob) {
    if (mlBusy || !take) return;
    const id = take.id, m = chosenModel();
    const status = (text, part = null) => { mlBusy = { id, text, part }; showMl(); }; // 画面を離れて戻っても、様子を出せるように覚えておく
    let step = 'download';
    closeMl();
    $('#ml-error').hidden = true;
    $('#ml-reload').hidden = true;
    status(`${m.label} で切り抜いています…`);
    try {
      if (!(await CutoutModel.ready(m))) {
        status('機械学習のファイルをダウンロードしています…', 0);
        await CutoutModel.download(m, (done, total) => status(`機械学習のファイルをダウンロードしています… ${MB(done)} / ${MB(total)} MB`, done / total));
        mlMissing = 0;
      }
      step = 'run';
      status(`${m.label} で切り抜いています…`);
      await new Promise((resolve) => setTimeout(resolve, 30)); // 様子を先に描く（GPU がないときは、切り抜きのあいだ画面が止まる）
      const img = await Photo.decode(blob);
      const started = performance.now();
      const { canvas, backend } = await CutoutModel.run(m, img, { width: img.naturalWidth, height: img.naturalHeight });
      const took = Math.round((performance.now() - started) / 1000);
      if (take?.id !== id) { canvas.width = canvas.height = 0; return; }
      mlResult = { id, canvas, model: m };
      // Electron の外側で GPU が使えず CPU で切り抜いたとき（次からも CPU になることがある）
      const cpu = CutoutModel.native && CutoutModel.triesGpu(m) && backend === 'cpu' ? 'GPU で切り抜けなかったので、CPU で切り抜きました。' : '';
      // 使ったものとかかった時間（設定の「動かし方」を変えたときに比べられるように）
      const used = `（${['webgpu', 'dml'].includes(backend) ? 'GPU' : 'CPU'} で ${took} 秒）`;
      $('#ml-panel-text').textContent = `機械学習（${m.label}）で切り抜きました${used}。${cpu}よければ「この切り抜きを使う」を押します。ドールスタンドやいらない物が残ったら、使ったあとで合成の画面の「切り抜きを消す」で消せます。`;
      await drawMl();
      $('#ml-panel').hidden = false;
      $('#ml-panel').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      console.error(e);
      if (take?.id === id) {
        // GPU が止まると、ページを読み込み直すまで切り抜けない（js/cutout-model.js）
        $('#ml-reload').hidden = e.code !== 'gpu-lost';
        $('#ml-error').textContent = e.message === 'hash' ? 'ダウンロードしたファイルが、決まった中身と違いました。時間をおいて、もう一度試してください。'
          : e.code === 'gpu-lost' ? `GPU の処理が止まり、切り抜けませんでした（初めての切り抜きで起きることがあります）。「ページを読み込み直す」を押してから、もう一度切り抜いてください。${e.again ? '続けて止まったので、次からは GPU を使わずに切り抜きます（1枚に 1〜2 分かかり、そのあいだ画面が止まります）。' : ''}`
          : step === 'download' ? '機械学習のファイルをダウンロードできませんでした。通信できる所で、もう一度試してください（取り終えた分は残ります）。'
            : `切り抜けませんでした。もう一度試してください。（${String(e.message).split('\n')[0].slice(0, 120)}）`;
        $('#ml-error').hidden = false;
      }
    } finally {
      mlBusy = null;
      showMl();
    }
  }

  // 切り抜きを、長辺 PREVIEW の縮小版で見せる
  async function drawMl() {
    const r = mlResult;
    if (!r) return;
    const k = Math.min(1, PREVIEW / Math.max(r.canvas.width, r.canvas.height)), w = Math.max(1, Math.round(r.canvas.width * k)), h = Math.max(1, Math.round(r.canvas.height * k));
    let under = null;
    if ($('#ml-under').value === 'set') {
      if (mlUnder?.setId !== set.id) mlUnder = { setId: set.id, img: await Photo.decode(set.thumb) };
      under = mlUnder.img;
    }
    if (mlResult !== r) return;
    const c = $('#ml-canvas'), x = c.getContext('2d');
    c.width = w; c.height = h;
    if (under) {
      const s = Math.max(w / under.naturalWidth, h / under.naturalHeight), bw = under.naturalWidth * s, bh = under.naturalHeight * s;
      x.drawImage(under, (w - bw) / 2, (h - bh) / 2, bw, bh);
    }
    x.imageSmoothingQuality = 'high';
    x.drawImage(r.canvas, 0, 0, w, h);
  }
  $('#ml-under').addEventListener('change', drawMl);
  $('#ml-reload').addEventListener('click', () => location.reload());
  $('#ml-cancel').addEventListener('click', closeMl);

  $('#ml-run').addEventListener('click', () => { if (original) runMl(original); });
  Photo.bindPicker($('#ml-file'), $('#ml-error'), async (file) => {
    const id = take.id, read = await Photo.read(file);
    if (!sameOriginal(take, read)) throw Photo.fail(OTHER_PHOTO);
    await keepOriginal(id, read);
    if (take?.id === id) runMl(read.blob);
  });

  $('#ml-use').addEventListener('click', async () => {
    const r = mlResult, button = $('#ml-use'), text = button.textContent;
    if (!r || take?.id !== r.id) return;
    button.disabled = true;
    button.textContent = '保存中…';
    $('#ml-error').hidden = true;
    try {
      await new Promise((resolve) => setTimeout(resolve, 30)); // 「保存中…」を先に描く
      const blob = await new Promise((resolve) => r.canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw Photo.fail('切り抜きを保存できませんでした。');
      const thumb = await Photo.thumbnail(r.canvas, 'image/png');
      if (mlResult !== r || take?.id !== r.id) return;
      await useCutout({ width: r.canvas.width, height: r.canvas.height, thumb, model: r.model.id }, blob);
      closeMl();
    } catch (e) {
      console.error(e);
      $('#ml-error').textContent = e.userMessage || '切り抜きを保存できませんでした。';
      $('#ml-error').hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = text;
    }
  });

  // ---- グリーンバックで切り抜く ----
  // 画面では長辺 1024px の縮小版で切り抜いて見せ、「この切り抜きを使う」で元の画素数のまま切り抜く

  const PREVIEW = 1024;
  let keyed = null; // { id, img, width, height, data（縮小版の画素）, w, h, cloth, under（撮影セットの背景） }
  let keyFrame = 0;

  const keySettings = () => ({ strength: Number($('#key-strength').value), softness: Number($('#key-softness').value) });

  function closeKey() {
    keyed = null;
    cancelAnimationFrame(keyFrame);
    $('#key-panel').hidden = true;
    $('#key-note').hidden = true;
  }

  // 元の写真を選んだとき（前の版で取り込んだドール写真）は、次から選ばずに済むよう保存する
  Photo.bindPicker($('#key-file'), $('#key-error'), async (file) => {
    const id = take.id, read = await Photo.read(file);
    if (!sameOriginal(take, read)) throw Photo.fail(OTHER_PHOTO);
    await keepOriginal(id, read);
    if (take?.id === id) await openKey(read);
  });
  // 保存した元の写真で切り抜く
  $('#key-run').addEventListener('click', async () => {
    if (!original) return;
    const id = take.id;
    $('#key-error').hidden = true;
    try {
      const img = await Photo.decode(original);
      if (take?.id === id) await openKey({ width: img.naturalWidth, height: img.naturalHeight, img });
    } catch (e) {
      console.error(e);
      $('#key-error').textContent = e.userMessage || '元の写真を読み込めませんでした。';
      $('#key-error').hidden = false;
    }
  });

  async function openKey({ width, height, img }) {
    const id = take.id;
    if (Key.tooLarge(width, height)) throw Photo.fail('画素数が多すぎて切り抜けません（48MP で撮った写真など）。カメラの設定を 12MP か 24MP にして撮った写真を使ってください。');
    const k = Math.min(1, PREVIEW / Math.max(width, height)), w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
    const data = pixelsOf(img, w, h), cloth = Key.screen(data, w, h);
    if (!cloth) throw Photo.fail('布の色が見つかりません。緑か青の布を、写真の縁まで写るように敷いて撮った写真を選んでください。');
    const under = await Photo.decode(set.thumb);
    if (take?.id !== id) return;
    const key = take.cutout?.key ?? Key.DEFAULTS;
    $('#key-strength').value = key.strength;
    $('#key-softness').value = key.softness;
    keyed = { id, img, width, height, data, w, h, cloth, under };
    $('#key-panel').hidden = false;
    drawKey();
    $('#key-panel').scrollIntoView({ block: 'nearest' });
  }

  function drawKey() {
    if (!keyed) return;
    const { data, w, h, cloth, under } = keyed, settings = keySettings();
    $('#key-strength-value').textContent = settings.strength;
    $('#key-softness-value').textContent = settings.softness;
    const pixels = new Uint8ClampedArray(data), r = Key.cut(pixels, w, h, cloth, settings);
    const layer = Object.assign(document.createElement('canvas'), { width: w, height: h });
    layer.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
    const c = $('#key-canvas'), x = c.getContext('2d');
    c.width = w; c.height = h;
    if ($('#key-under').value === 'set') {
      // 背景を、切り抜きの画面いっぱいに広げて描く（はみ出す所は切る）
      const s = Math.max(w / under.naturalWidth, h / under.naturalHeight), bw = under.naturalWidth * s, bh = under.naturalHeight * s;
      x.drawImage(under, (w - bw) / 2, (h - bh) / 2, bw, bh);
    }
    x.drawImage(layer, 0, 0);
    layer.width = layer.height = 0;
    const note = !r.found ? 'ドールが見つかりません。「切り抜きの強さ」を下げてください。'
      : r.warnHoles ? 'ドールの中に、透明に抜けた所があります。腕と体の間などのすき間でなければ、髪・服・アイに布と近い色があります。青の布（緑の髪や服なら）で撮り直してください。' : '';
    $('#key-note').textContent = note;
    $('#key-note').hidden = !note;
    $('#key-use').disabled = !r.found;
  }
  const redrawKey = () => { cancelAnimationFrame(keyFrame); keyFrame = requestAnimationFrame(drawKey); };
  for (const i of ['#key-strength', '#key-softness', '#key-under']) $(i).addEventListener('input', redrawKey);
  $('#key-cancel').addEventListener('click', closeKey);

  $('#key-use').addEventListener('click', async () => {
    const k = keyed, button = $('#key-use'), text = button.textContent;
    if (!k || take?.id !== k.id) return;
    const settings = keySettings();
    button.disabled = true;
    button.textContent = '切り抜き中…';
    $('#key-error').hidden = true;
    const c = Object.assign(document.createElement('canvas'), { width: k.width, height: k.height });
    try {
      await new Promise((resolve) => setTimeout(resolve, 30)); // 「切り抜き中…」を先に描く
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(k.img, 0, 0);
      const image = x.getImageData(0, 0, k.width, k.height), r = Key.cut(image.data, k.width, k.height, k.cloth, settings);
      if (!r.found) throw Photo.fail('ドールが見つかりません。「切り抜きの強さ」を下げてください。');
      x.putImageData(image, 0, 0);
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      if (!blob) throw Photo.fail('切り抜きを保存できませんでした。');
      const thumb = await Photo.thumbnail(c, 'image/png');
      const more = take.preview ? {} : { preview: await Photo.preview(k.img) };
      if (keyed !== k || take?.id !== k.id) return;
      const key = { blue: k.cloth.blue, color: k.cloth.color, ...settings };
      await useCutout({ width: k.width, height: k.height, thumb, key }, blob, more);
      closeKey();
    } catch (e) {
      console.error(e);
      $('#key-error').textContent = e.userMessage || '切り抜けませんでした。';
      $('#key-error').hidden = false;
    } finally {
      c.width = c.height = 0;
      button.disabled = !keyed;
      button.textContent = text;
    }
  });

  // 元の写真を選び直す：読み込んだときと同じ写真か（画素数と撮った日時）を確かめて、縮小版を残す
  Photo.bindPicker($('#take-preview-file'), $('#take-preview-error'), async (file) => {
    const id = take.id, read = await Photo.read(file);
    if (!sameOriginal(take, read)) throw Photo.fail(OTHER_PHOTO);
    try { await keepOriginal(id, read); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
  });

  $('#take-window').addEventListener('change', (e) => change({ windowLight: e.target.checked }));
  $('#take-doll').addEventListener('change', (e) => change({ dollId: e.target.value || null }));

  $('#take-delete').addEventListener('click', () => $('#take-delete-dialog').showModal());
  $('#take-delete-cancel').addEventListener('click', () => $('#take-delete-dialog').close());
  $('#take-delete-ok').addEventListener('click', async () => {
    const t = take;
    $('#take-delete-dialog').close();
    if (!t) return;
    try {
      await Store.deleteTake(t.id);
      location.hash = `set/${t.setId}`;
    } catch (e) {
      console.error(e);
      showError('削除できませんでした。もう一度試してください。');
    }
  });

  return { show, leave };
})();

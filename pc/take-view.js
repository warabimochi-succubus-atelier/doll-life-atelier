// ドール写真のダイアログ：切り抜き前と後の写真、機械学習での切り抜き、切り抜き PNG の読み込み、背景との照合、ドールの選択、削除。
// 撮影セットの画面の「⋯」、切り抜きがまだのドール写真、合成の画面の「切り抜きを直す」から開く（data-open-take か、#take/ドール写真の id へのリンク）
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

  const dialog = $('#take-dialog');
  let opening = 0; // 読み込みの途中で別の写真を開いたときに、古い結果を捨てるための番号
  let set = null, take = null, dolls = [], urls = [];
  let changed = false, own = false; // 開いてから、保存した値が変わったか（合成の画面に戻ったら開き直す）。自分で保存した知らせを出している途中か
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

  async function open(id) {
    leave();
    const ticket = opening;
    if (location.hash === `#compose/${id}`) ComposeView.save(); // 待っている保存を先に始める（次の読み取りは、書き込みの後になる）
    let t, s, list = [];
    try {
      t = await Store.take(id);
      if (t) [s, list, original] = await Promise.all([Store.set(t.setId), Store.dolls(), Store.original(id)]);
    } catch (e) { console.error(e); }
    if (ticket !== opening) return;
    if (!t || !s) return;
    take = t;
    set = s;
    dolls = list;
    showError('');
    $('#cutout-error').hidden = true;
    $('#ml-error').hidden = true;
    $('#ml-reload').hidden = true;
    $('#take-window').checked = take.windowLight;
    $('#take-doll').replaceChildren(el('option', { value: '', textContent: '選んでください' }), ...dolls.map((d) => el('option', { value: d.id, textContent: `${d.name}（${d.height} cm）` })));
    $('#take-doll').value = dolls.some((d) => d.id === take.dollId) ? take.dollId : '';
    $('#take-no-doll').hidden = dolls.length > 0;
    render();
    checkMissing(); // 奥行きの推定で、共通の推論の道具を先に取り終えていることがある
    $('#take-match').open = false;
    if (!dialog.open) dialog.showModal();
    $('#take-body').scrollTop = 0;
    dispatchEvent(new CustomEvent('takeopened', { detail: take })); // 切り抜きがまだなら、自動で切り抜く（pc/cut-queue.js）
  }

  function leave() {
    opening++;
    picking = changed = false;
    closeMl();
    set = take = original = null;
    release();
    for (const i of ['#take-original', '#cutout-photo']) $(i).removeAttribute('src');
  }

  function matchRow(x) {
    const badge = el('span', { className: 'badge', textContent: (x.level === 'fix' && FIX_LABEL[x.key]) || LABELS[x.level] });
    badge.dataset.level = x.level;
    return el('li', {}, el('div', { className: 'match-head' }, el('b', { textContent: NAMES[x.key] }), badge), el('p', { textContent: x.message }));
  }

  function render() {
    release();
    $('#take-original').src = imageUrl(take.thumb);

    const r = Take.match(set, take), overall = $('#take-overall');
    overall.textContent = OVERALL[r.overall];
    overall.dataset.level = r.overall;
    $('#take-items').replaceChildren(...r.items.map(matchRow));
    // 元の写真に撮影情報がないときは、選び方を案内する
    $('#take-no-info').hidden = Boolean(take.info.focal35 || take.info.accel);

    const c = take.cutout;
    $('#cutout-photo').hidden = !c;
    $('#cutout-none').hidden = Boolean(c);
    if (c) $('#cutout-photo').src = imageUrl(c.thumb);
    const odd = Boolean(c) && !Take.fits(take, c);
    $('#cutout-warning').hidden = !odd;
    if (odd) $('#cutout-warning').textContent = `元の写真（${take.width}×${take.height}）より切り抜き（${c.width}×${c.height}）のほうが大きくなっています。別の写真の切り抜きかもしれません。`;
    $('#cutout-erased').hidden = !(c && take.erase?.data.some((v) => v > 0)); // 切り抜き直すと消える（Take.recut）
    showCut();
    showWhite();
    $('#take-compose').hidden = !c || location.hash === `#compose/${take.id}`; // その写真の合成から開いたときは、閉じれば戻る
    $('#cutout-text').textContent = c ? '切り抜きを選び直す' : '切り抜きを読み込む';
    // key：0.99.20 までのグリーンバックでの切り抜き（今もそのまま使える）
    const model = c?.model && (Cutout.MODELS.find((m) => m.id === c.model)?.label ?? c.model);
    $('#cutout-source').textContent = model ? `機械学習（${model}）で切り抜きました${mlUsed?.id === take.id ? mlUsed.text : '。'}` : c?.key ? 'グリーンバックで切り抜きました。' : '';
    $('#cutout-source').hidden = !model && !c?.key;
    showMl();
  }

  // 足元が元の写真の端で切れていれば知らせる（調べ方は pc/foot-cut.js）
  let cutKey = 0;
  async function showCut() {
    const t = take, mine = ++cutKey;
    $('#cutout-cut').hidden = true;
    if (!t.cutout) return;
    const found = await FootCut.find(t);
    if (take?.id !== t.id || cutKey !== mine) return;
    const text = t.layout?.upper ? '' : Take.cutNote(found, t.layout?.part ?? null); // 手前に寄せて足元が写真の外にあれば、切れていてよい
    $('#cutout-cut').textContent = text;
    $('#cutout-cut').hidden = !text;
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
      const r = Tint.spot(FootCut.pixelsOf(img, w, h), w, h, x * w, y * h);
      if (take?.id !== t.id) return;
      if (!r.ok) { showWhite(WHITE_REASONS[r.reason]); return; }
      picking = false;
      await save({ white: { x, y, color: r.color } });
    } catch (err) {
      console.error(err);
      showWhite('色を測れませんでした。もう一度試してください。');
    }
  });

  async function save(changes, blob) {
    const id = take.id;
    showError('');
    const item = await Store.updateTake(id, changes, blob);
    if (take?.id !== id) return;
    take = item;
    changed = true;
    render();
    announce(id);
  }
  // 後ろの画面（撮影セットの一覧、合成の画面の並び）に、変わったことを知らせる
  function announce(id) {
    own = true;
    dispatchEvent(new CustomEvent('takesaved', { detail: id }));
    own = false;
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
    if (take?.id !== id) return; // 読み込みの間に閉じた
    await useCutout(cutout, blob);
  });

  // 切り抜きを保存する（読み込んだときも、機械学習で切り抜き直したときも）
  async function useCutout(cutout, blob) {
    mlUsed = null;
    try { await save({ ...Take.recut(take.layout), cutout }, blob); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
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
  // 元の写真の画素数のまま切り抜く。初めての切り抜きは、自動の切り抜きと同じようにそのまま保存する（ダイアログを閉じても残る）。
  // 切り抜き直したときは、縮小版で見せ、「この切り抜きを使う」で置き換える

  const PREVIEW = 1024; // 見せるときの縮小版の長辺
  const MB = (n) => Math.round(n / 1e6);
  let mlBusy = null; // 切り抜いている間だけ { id（ドール写真）, again（切り抜き直しているか）, text（様子）, part（取ったファイルの割合。取っていなければ null） }
  let mlResult = null; // { id, canvas（元の画素数）, model }
  let mlUsed = null; // そのまま保存した切り抜きの { id, text（GPU・CPU とかかった時間） }
  let mlMissing = null; // 選んだモデルで、まだ取っていないファイルの大きさ（バイト。調べ終わるまで null）
  let mlUnder = null; // 下地にする撮影セットの背景 { setId, img }

  const chosenModel = CutoutModel.chosen;

  // モデルが2つ以上あるときだけ、選ぶ欄を出す（Electron では、ブラウザで動かない BiRefNet_lite も選べる）
  const models = Cutout.list(CutoutModel.where);
  $('#ml-model').replaceChildren(...models.map((m) => el('option', { value: m.id, textContent: m.label })));
  $('#ml-model').value = chosenModel()?.id ?? '';
  $('#ml-model-field').hidden = models.length < 2;
  $('#ml-model').addEventListener('change', (e) => {
    CutoutModel.choose(e.target.value);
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
    const queue = CutQueue.running(); // まとめて切り抜いている間（pc/cut-queue.js）
    $('#ml-run').hidden = !original || Boolean(mlBusy) || queue;
    $('#ml-pick').hidden = Boolean(original) || Boolean(mlBusy) || queue;
    $('#ml-run').textContent = `機械学習で${again}`;
    $('#ml-pick span').textContent = `元の写真を選んで機械学習で${again}`;
    $('#ml-model').disabled = Boolean(mlBusy) || queue;
    bar.hidden = !busy || mlBusy.part === null;
    bar.value = (busy && mlBusy.part) || 0;
    showBusy();
    if (mlBusy) { $('#ml-status').textContent = busy ? mlBusy.text : 'ほかのドール写真を切り抜いています。終わると、このドール写真も切り抜けます。'; return; }
    if (queue) { $('#ml-status').textContent = CutQueue.now() === take.id ? 'このドール写真を切り抜いています。終わると、ここに出ます。' : CutQueue.has(take.id) ? 'まとめて切り抜いています。順番が来ると、このドール写真も切り抜きます。' : 'ほかのドール写真をまとめて切り抜いています。終わると、このドール写真も切り抜けます。'; return; }
    const parts = [];
    if (!original) parts.push('このドール写真は前の版で取り込んだので、元の写真が保存されていません。元の写真を選ぶと切り抜けます（選んだ写真は、次から選ばずに済むよう保存します）。');
    if (mlMissing) parts.push(`初めての切り抜きでは、機械学習のファイル（約 ${MB(mlMissing)} MB）をダウンロードします（写真は送りません）。`);
    const m = chosenModel();
    parts.push(CutoutModel.native || CutoutModel.usesGpu() ? `1枚に ${CutBusy.usual(m)}ほどかかります。`
      : MlFiles.backends().includes('webgpu') ? 'この PC では前に GPU が続けて止まったので、GPU を使わずに切り抜きます。1枚に 1〜2 分かかり、そのあいだ画面が止まります。'
        : 'このブラウザでは GPU を使えないため、1枚に 1〜2 分かかり、そのあいだ画面が止まります。');
    $('#ml-status').textContent = parts.join('');
  }

  // 切り抜いている間、写真の上と切り抜きの欄に、回る印と経った秒数を出す
  function showBusy() {
    const on = Boolean(take) && (mlBusy?.id === take.id || CutQueue.now() === take.id);
    $('#ml-busy').hidden = $('#take-cutting').hidden = !on;
    const cutting = on && CutBusy.now() === take.id; // まだなら、ファイルを取っているか、前の1枚が終わるのを待っている
    $('#ml-busy-text').textContent = cutting ? CutBusy.text() : '準備しています…';
    $('#take-cutting-text').textContent = cutting ? '切り抜いています…' : '準備しています…';
  }
  addEventListener('cuttick', showBusy);

  addEventListener('cutqueuechange', () => { showMl(); if (!CutQueue.running()) checkMissing(); });
  // 開いているドール写真を、まとめての切り抜きが切り抜いたとき
  addEventListener('takesaved', async (e) => {
    if (own || take?.id !== e.detail) return;
    const t = await Store.take(e.detail);
    if (t && take?.id === t.id) { take = t; changed = true; render(); }
  });

  function closeMl() {
    if (mlResult) mlResult.canvas.width = mlResult.canvas.height = 0;
    mlResult = null;
    $('#ml-panel').hidden = true;
  }

  async function runMl(blob) {
    if (mlBusy || !take) return;
    const id = take.id, m = chosenModel(), first = !take.cutout;
    const status = (text, part = null) => { mlBusy = { id, again: !first, text, part }; showMl(); }; // 閉じて開き直しても、様子を出せるように覚えておく
    let step = 'download', free = null;
    closeMl();
    CutQueue.dismiss();
    $('#ml-error').hidden = true;
    $('#ml-reload').hidden = true;
    status(`${m.label} で切り抜いています…`);
    try {
      free = await CutoutModel.acquire();
      if (!(await CutoutModel.ready(m))) {
        status('機械学習のファイルをダウンロードしています…', 0);
        await CutoutModel.download(m, (done, total) => status(`機械学習のファイルをダウンロードしています… ${MB(done)} / ${MB(total)} MB`, done / total));
        mlMissing = 0;
      }
      step = 'run';
      CutBusy.begin(id, m);
      status(`${m.label} で切り抜いています…`);
      await new Promise((resolve) => setTimeout(resolve, 30)); // 様子を先に描く（GPU がないときは、切り抜きのあいだ画面が止まる）
      const img = await Photo.decode(blob);
      const started = performance.now();
      const { canvas, backend } = await CutoutModel.run(m, img, { width: img.naturalWidth, height: img.naturalHeight });
      const took = Math.round((performance.now() - started) / 1000);
      // Electron の外側で GPU が使えず CPU で切り抜いたとき（次からも CPU になることがある）
      const cpu = CutoutModel.native && CutoutModel.triesGpu(m) && backend === 'cpu' ? 'GPU で切り抜けなかったので、CPU で切り抜きました。' : '';
      // 使ったものとかかった時間（設定の「動かし方」を変えたときに比べられるように）
      const used = `（${['webgpu', 'dml'].includes(backend) ? 'GPU' : 'CPU'} で ${took} 秒）`;
      if (first) {
        mlUsed = { id, text: `${used}。${cpu}` };
        let kept = false;
        try { kept = await CutQueue.keep(id, canvas, m); } catch (e) { canvas.width = canvas.height = 0; throw e; }
        if (kept) { canvas.width = canvas.height = 0; return; }
        mlUsed = null; // 切り抜いている間に、ほかの切り抜きを付けた。見比べて選んでもらう
      }
      if (take?.id !== id) { canvas.width = canvas.height = 0; return; }
      mlResult = { id, canvas, model: m };
      $('#ml-panel-text').textContent = `機械学習（${m.label}）で切り抜きました${used}。${cpu}よければ「この切り抜きを使う」を押します（押すまで、前の切り抜きのままです）。ドールスタンドやいらない物が残ったら、使ったあとで合成の画面の「切り抜きを消す」で消せます。`;
      await drawMl();
      $('#ml-panel').hidden = false;
      $('#ml-panel').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      console.error(e);
      if (take?.id === id) {
        // GPU が止まると、ページを読み込み直すまで切り抜けない（js/cutout-model.js）
        $('#ml-reload').hidden = e.code !== 'gpu-lost';
        $('#ml-error').textContent = e.userMessage ?? CutoutModel.explain(e, step);
        $('#ml-error').hidden = false;
      }
    } finally {
      if (step === 'run') CutBusy.end();
      free?.();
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

  $('#take-window').addEventListener('change', (e) => change({ windowLight: e.target.checked }));
  $('#take-doll').addEventListener('change', (e) => change({ dollId: e.target.value || null }));

  $('#take-delete').addEventListener('click', () => $('#take-delete-dialog').showModal());
  $('#take-delete-cancel').addEventListener('click', () => $('#take-delete-dialog').close());
  $('#take-delete-ok').addEventListener('click', async () => {
    const t = take;
    $('#take-delete-dialog').close();
    if (!t) return;
    const composing = location.hash === `#compose/${t.id}`;
    if (composing) ComposeView.leave(); // 消した後に、置き方などを保存しないように
    try {
      await Store.deleteTake(t.id);
    } catch (e) {
      console.error(e);
      changed = true; // 閉じたら、合成を開き直す
      showError('削除できませんでした。もう一度試してください。');
      return;
    }
    changed = false;
    if (dialog.open) dialog.close();
    if (composing) location.hash = `set/${t.setId}`; else dispatchEvent(new CustomEvent('takesaved', { detail: t.id }));
  });

  // ---- 開く・閉じる ----

  // 切り抜き直した結果は、「この切り抜きを使う」を押すまで残らない。閉じると失うときは、先に確かめる（初めての切り抜きは、閉じても続く）
  let next = null; // 確かめたあとに行うこと
  const close = () => dialog.close();
  function ask(then) {
    const busy = Boolean(take) && mlBusy?.id === take.id && mlBusy.again;
    if (!busy && !mlResult) { then(); return; }
    next = then;
    $('#take-leave-text').textContent = `${busy ? '切り抜き直している途中です。' : '新しい切り抜きを、まだ使っていません。'}閉じると新しい結果は残らず、前の切り抜きのままになります。`;
    $('#take-leave-dialog').showModal();
  }
  $('#take-leave-cancel').addEventListener('click', () => $('#take-leave-dialog').close());
  $('#take-leave-ok').addEventListener('click', () => { $('#take-leave-dialog').close(); next?.(); });
  $('#take-close').addEventListener('click', () => ask(close));
  dialog.addEventListener('cancel', (e) => { if (e.target === dialog) { e.preventDefault(); ask(close); } });
  $('#take-compose').addEventListener('click', () => ask(() => {
    const { id } = take;
    changed = false; // 合成の画面は、これから読む
    close();
    location.hash = `compose/${id}`;
  }));
  dialog.addEventListener('close', () => {
    const id = take?.id, again = changed && location.hash === `#compose/${id}`;
    leave();
    if (again) ComposeView.show(id);
    // 開いている間に一覧を作り直すと、押したボタンがなくなっている
    if (id && document.activeElement === document.body) document.querySelector(`#take-list [data-open-take="${id}"]`)?.focus({ preventScroll: true });
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-open-take], a[href^="#take/"]');
    if (!b || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(b.dataset.openTake ?? b.hash.split('/')[1]);
  });

  // #take/ドール写真の id を直に開いたとき（前の版の画面のアドレスなど）：撮影セットの画面を出してから、ダイアログを開く
  let wanted = null;
  async function route(id) {
    const t = await Store.take(id).catch((e) => { console.error(e); return null; });
    if (location.hash !== `#take/${id}`) return;
    wanted = t;
    location.replace(t ? `#set/${t.setId}` : '#sets');
  }
  addEventListener('takesshown', () => {
    const t = wanted;
    wanted = null;
    if (t && location.hash === `#set/${t.setId}`) open(t.id);
  });

  return { route, NAMES };
})();

// ドール写真をまとめて切り抜く：順番に機械学習で切り抜いて保存し、画面の右下に様子を出す（ほかの画面へ移っても続く）。順番待ちは js/cut-jobs.js
const CutQueue = (() => {
  const $ = (s) => document.querySelector(s);
  const MB = (n) => Math.round(n / 1e6);
  let text = '', part = null; // 処理している1枚の様子と、取ったファイルの割合（取っていなければ null）
  let lone = []; // 開いている撮影セットの、切り抜きがまだのドール写真
  const held = new Set(); // 自動では切り抜かないドール写真（失敗した・止めた・元の写真がない。ページを開いている間だけ覚える）

  // 切り抜く前に知らせること（取るファイルの大きさと、GPU を使えないときの遅さ）
  const slow = !CutoutModel.native && !CutoutModel.usesGpu();
  let missing = 0; // 機械学習のファイルで、まだ取っていない大きさ（バイト）
  const note = () => [missing ? `初めてなので、機械学習のファイル（約 ${MB(missing)} MB）をダウンロードします（写真は送りません）。` : '', slow ? 'GPU を使えないため、1枚に 1〜2 分かかり、そのあいだ画面が止まります。' : ''].join('');
  async function check() {
    try { missing = await CutoutModel.missing(CutoutModel.chosen()); } catch (e) { console.error(e); }
    render();
  }

  // 自動で切り抜くか（端末ごとに覚える）。GPU を使えないブラウザでは、切り抜きのあいだ画面が止まるので、初めは切っておく
  const AUTO_KEY = 'doa.pc.autoCut';
  const auto = () => (localStorage.getItem(AUTO_KEY) ?? (slow ? 'off' : 'on')) === 'on';
  const setAuto = (on) => localStorage.setItem(AUTO_KEY, on ? 'on' : 'off');

  // 開いた撮影セット・ドール写真のダイアログの、切り抜きがまだのものを自動で切り抜く。機械学習のファイルをまだ取っていなければ、
  // 開いただけで大きなダウンロードが始まらないよう、何もしない（ボタンか取り込みで一度切り抜くと、次から自動になる）
  async function autoAdd(ids, first = false) {
    await check();
    if (!auto() || missing) return;
    const ready = [];
    for (const id of ids) {
      if (held.has(id)) continue;
      try { if (await Store.original(id)) ready.push(id); else held.add(id); } catch (e) { console.error(e); }
    }
    if (ready.length && auto() && !jobs.state().stopping) jobs.add(ready.filter((id) => !held.has(id)), first);
  }
  // 頼まれて切り抜く（「まとめて切り抜く」のボタン）
  function add(ids) {
    for (const id of ids) held.delete(id);
    jobs.add(ids);
  }

  const say = (t, p = null) => { text = t; part = p; render(); };
  const stopAll = (e) => Object.assign(e, { fatal: true });

  // 切り抜きがまだで、消されてもいないドール写真（どちらかなら null）
  const wanted = async (id) => { const t = await Store.take(id); return t && !t.cutout ? t : null; };

  // 切り抜いた結果を、そのドール写真の初めての切り抜きとして保存する。保存したら true、切り抜いている間に切り抜きが付いた・消されたときは false。
  // ドール写真のダイアログの「機械学習で切り抜く」（pc/take-view.js）でも使う
  async function keep(id, canvas, model) {
    const small = await Photo.pixels(canvas, 64);
    if (!small.some((v, i) => i % 4 === 3 && v >= 128)) throw Photo.fail('ドールが見つかりませんでした。');
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw Photo.fail('切り抜きを保存できませんでした。');
    const cutout = { width: canvas.width, height: canvas.height, thumb: await Photo.thumbnail(canvas, 'image/png'), model: model.id };
    const latest = await wanted(id);
    if (!latest) return false;
    try { await Store.updateTake(id, { ...Take.recut(latest.layout), cutout }, png); } catch (e) { throw stopAll(Photo.fail(Photo.SAVE_FAILED, e)); }
    dispatchEvent(new CustomEvent('takesaved', { detail: id }));
    return true;
  }

  // 1枚切り抜いて保存する。もう切り抜きがある・消された写真は飛ばす（待っている間に、手で切り抜きを付けたとき）
  async function cut(id) {
    say('準備しています…');
    const free = await CutoutModel.acquire(); // ドール写真のダイアログで切り抜いている間は待つ
    let canvas = null, step = '';
    try {
      if (!(await wanted(id))) return false;
      const blob = await Store.original(id), model = CutoutModel.chosen();
      if (!blob) throw Photo.fail('元の写真が保存されていません。ドール写真の「⋯」で、元の写真を選んで切り抜いてください。');
      step = 'download';
      if (!(await CutoutModel.ready(model))) {
        say('機械学習のファイルをダウンロードしています…', 0);
        await CutoutModel.download(model, (done, total) => say(`機械学習のファイルをダウンロードしています… ${MB(done)} / ${MB(total)} MB`, done / total));
      }
      step = 'run';
      CutBusy.begin(id, model);
      say(`${model.label} で切り抜いています…`);
      await new Promise((resolve) => setTimeout(resolve, 30)); // 様子を先に描く（GPU がないときは、切り抜きのあいだ画面が止まる）
      const img = await Photo.decode(blob);
      ({ canvas } = await CutoutModel.run(model, img, { width: img.naturalWidth, height: img.naturalHeight }));
      return await keep(id, canvas, model);
    } catch (e) {
      console.error(e);
      held.add(id);
      e.userMessage ??= CutoutModel.explain(e, step);
      if (step === 'download' || e.code === 'gpu-lost') stopAll(e);
      if (e.fatal) hold();
      throw e;
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      if (step === 'run') CutBusy.end();
      free();
    }
  }

  const hold = () => { for (const id of jobs.state().waiting) held.add(id); }; // 残りを自動で始め直さない
  const jobs = CutJobs.create(cut, () => { render(); dispatchEvent(new Event('cutqueuechange')); });

  function render() {
    const s = jobs.state(), over = s.done.length + s.failed.length;
    $('#cut-queue').hidden = !s.running && !over && !s.left;
    $('#cut-auto').checked = auto();
    $('#cut-all').hidden = !lone.length;
    const rest = lone.filter((id) => id !== s.now && !s.waiting.includes(id));
    $('#cut-all').disabled = !rest.length;
    $('#cut-all').textContent = rest.length ? `切り抜きがまだの ${rest.length} 枚を、機械学習でまとめて切り抜く` : 'まとめて切り抜いています…';
    $('#cut-all-note').textContent = rest.length ? note() : '';
    mark();
    if ($('#cut-queue').hidden) return;
    $('#cut-queue-title').textContent = s.running ? `ドール写真を切り抜いています（${s.index} / ${s.count} 枚目）` : s.fatal ? '切り抜きを止めました' : `${s.done.length} 枚を切り抜きました`;
    $('#cut-queue-text').textContent = s.running ? (s.stopping ? 'この1枚が終わったら止めます…' : text)
      : [s.fatal && s.done.length ? `${s.done.length} 枚は切り抜きました。` : '', s.left ? `${s.left} 枚は、まだ切り抜いていません（うちの子撮影セットの画面から続きを切り抜けます）。` : '',
        s.done.length ? '仕上がりを確かめ、うまく切り抜けていなければ、ドール写真の「⋯」から切り抜き直してください。' : ''].join('');
    $('#cut-queue-spinner').hidden = !s.running;
    showTime();
    const bad = s.failed.map((f) => f.error.userMessage);
    $('#cut-queue-error').textContent = bad.length ? `${s.fatal ? '' : `${bad.length} 枚は切り抜けませんでした：`}${[...new Set(bad)].join(' ')}` : '';
    $('#cut-queue-error').hidden = !bad.length;
    const bar = $('#cut-queue-progress');
    bar.hidden = !s.running || (part === null && s.count < 2); // 1枚だけのときは 0 のまま動かず、止まって見えるので出さない
    bar.value = part ?? (s.count ? (s.index - 1) / s.count : 0);
    $('#cut-queue-stop').hidden = !s.running;
    $('#cut-queue-stop').disabled = s.stopping;
    $('#cut-queue-reload').hidden = s.fatal?.code !== 'gpu-lost';
    $('#cut-queue-close').hidden = s.running;
  }

  function showTime() {
    const now = jobs.state().now, time = now !== null && now === CutBusy.now() ? CutBusy.text() : '';
    $('#cut-queue-time').textContent = time;
    $('#cut-queue-time').hidden = !time;
  }
  // 撮影セットの画面のドール写真の一覧で、切り抜いている写真と順番待ちの写真に印を付ける
  function mark() {
    const s = jobs.state();
    for (const a of document.querySelectorAll('#take-list a.set')) {
      const id = a.getAttribute('href').split('/')[1], sub = a.querySelector('.set-sub');
      const state = id === s.now || id === CutBusy.now() ? 'now' : s.waiting.includes(id) ? 'waiting' : '';
      if ((a.dataset.cut ?? '') === state) continue;
      a.dataset.usual ??= sub.textContent;
      a.dataset.cut = state;
      sub.textContent = { now: '切り抜いています…', waiting: '切り抜きの順番待ちです' }[state] ?? a.dataset.usual;
    }
  }
  addEventListener('cuttick', () => { showTime(); mark(); });

  $('#cut-queue-stop').addEventListener('click', () => { hold(); jobs.stop(); });
  $('#cut-queue-close').addEventListener('click', jobs.clear);
  // すべて切り抜けた知らせは、別の画面へ移ったら閉じる。失敗や残りがあるときは、続きの操作が要るので「閉じる」まで残す
  addEventListener('hashchange', () => { const s = jobs.state(); if (!s.running && !s.failed.length && !s.left) jobs.clear(); });
  $('#cut-queue-reload').addEventListener('click', () => location.reload());
  $('#cut-all').addEventListener('click', () => add(lone));
  $('#cut-auto').addEventListener('change', (e) => { setAuto(e.target.checked); if (e.target.checked) autoAdd(lone); });
  // 撮影セットの画面が、ドール写真の一覧を出したとき（js/set-view.js）
  addEventListener('takesshown', (e) => { lone = e.detail.filter((t) => !t.cutout).map((t) => t.id); mark(); autoAdd(lone); });
  // ドール写真のダイアログが開いたとき（pc/take-view.js）。見ている写真なので、先に切り抜く
  addEventListener('takeopened', (e) => { if (!e.detail.cutout) autoAdd([e.detail.id], true); });

  const has = (id) => { const s = jobs.state(); return s.now === id || s.waiting.includes(id); };
  // 撮影セットやドール写真を開くと、自動で切り抜きが始まるか
  const onOpen = () => auto() && !missing;
  // 終わった知らせを閉じる（ドール写真のダイアログで切り抜き始めると、「まだ切り抜いていません」の枚数が合わなくなるため）
  const dismiss = () => { if (!jobs.state().running) jobs.clear(); };
  return { check, onOpen, keep, dismiss, has, now: () => jobs.state().now, running: () => jobs.state().running };
})();

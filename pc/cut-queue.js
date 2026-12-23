// ドール写真をまとめて切り抜く：順番に機械学習で切り抜いて保存し、画面の右下に様子を出す（ほかの画面へ移っても続く）。順番待ちは js/cut-jobs.js
const CutQueue = (() => {
  const $ = (s) => document.querySelector(s);
  const MB = (n) => Math.round(n / 1e6);
  let text = '', part = null; // 処理している1枚の様子と、取ったファイルの割合（取っていなければ null）
  let setOf = new Map(); // ドール写真の id → 撮影セットの id（終わったときに開く所）
  let lone = []; // 開いている撮影セットの、切り抜きがまだのドール写真

  // 切り抜く前に知らせること（取るファイルの大きさと、GPU を使えないときの遅さ）
  const slow = !CutoutModel.native && !CutoutModel.usesGpu();
  let missing = 0; // 機械学習のファイルで、まだ取っていない大きさ（バイト）
  const note = () => [missing ? `初めてなので、機械学習のファイル（約 ${MB(missing)} MB）をダウンロードします（写真は送りません）。` : '', slow ? 'GPU を使えないため、1枚に 1〜2 分かかり、そのあいだ画面が止まります。' : ''].join('');
  async function check() {
    try { missing = await CutoutModel.missing(CutoutModel.chosen()); } catch (e) { console.error(e); }
    render();
  }

  const say = (t, p = null) => { text = t; part = p; render(); };
  const stopAll = (e) => Object.assign(e, { fatal: true });

  // 1枚切り抜いて保存する。もう切り抜きがある・消された写真は飛ばす（待っている間に、手で切り抜きを付けたとき）
  async function cut(id) {
    say('準備しています…');
    const free = await CutoutModel.acquire(); // ドール写真の画面で切り抜いている間は待つ
    let canvas = null, step = '';
    try {
      const wanted = async () => { const t = await Store.take(id); return t && !t.cutout ? t : null; };
      const t = await wanted();
      if (!t) return false;
      setOf.set(id, t.setId);
      const blob = await Store.original(id), model = CutoutModel.chosen();
      if (!blob) throw Photo.fail('元の写真が保存されていません。ドール写真の画面で、元の写真を選んで切り抜いてください。');
      step = 'download';
      if (!(await CutoutModel.ready(model))) {
        say('機械学習のファイルをダウンロードしています…', 0);
        await CutoutModel.download(model, (done, total) => say(`機械学習のファイルをダウンロードしています… ${MB(done)} / ${MB(total)} MB`, done / total));
      }
      step = 'run';
      say(`${model.label} で切り抜いています…`);
      await new Promise((resolve) => setTimeout(resolve, 30)); // 様子を先に描く（GPU がないときは、切り抜きのあいだ画面が止まる）
      const img = await Photo.decode(blob);
      ({ canvas } = await CutoutModel.run(model, img, { width: img.naturalWidth, height: img.naturalHeight }));
      const small = await Photo.pixels(canvas, 64);
      if (!small.some((v, i) => i % 4 === 3 && v >= 128)) throw Photo.fail('ドールが見つかりませんでした。');
      const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw Photo.fail('切り抜きを保存できませんでした。');
      const cutout = { width: canvas.width, height: canvas.height, thumb: await Photo.thumbnail(canvas, 'image/png'), model: model.id };
      const latest = await wanted();
      if (!latest) return false;
      try { await Store.updateTake(id, { ...Take.recut(latest.layout), cutout }, png); } catch (e) { throw stopAll(Photo.fail(Photo.SAVE_FAILED, e)); }
      dispatchEvent(new CustomEvent('takesaved', { detail: id }));
      return true;
    } catch (e) {
      console.error(e);
      e.userMessage ??= CutoutModel.explain(e, step);
      throw step === 'download' || e.code === 'gpu-lost' ? stopAll(e) : e;
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      free();
    }
  }

  const jobs = CutJobs.create(cut, () => { render(); dispatchEvent(new Event('cutqueuechange')); });

  function render() {
    const s = jobs.state(), over = s.done.length + s.failed.length;
    $('#cut-queue').hidden = !s.running && !over && !s.left;
    $('#cut-all').hidden = !lone.length;
    const rest = lone.filter((id) => id !== s.now && !s.waiting.includes(id));
    $('#cut-all').disabled = !rest.length;
    $('#cut-all').textContent = rest.length ? `切り抜きがまだの ${rest.length} 枚を、機械学習でまとめて切り抜く` : 'まとめて切り抜いています…';
    $('#cut-all-note').textContent = rest.length ? note() : '';
    if ($('#cut-queue').hidden) return;
    $('#cut-queue-title').textContent = s.running ? `ドール写真を切り抜いています（${s.index} / ${s.count} 枚目）` : s.fatal ? '切り抜きを止めました' : `${s.done.length} 枚を切り抜きました`;
    $('#cut-queue-text').textContent = s.running ? (s.stopping ? 'この1枚が終わったら止めます…' : text)
      : [s.fatal && s.done.length ? `${s.done.length} 枚は切り抜きました。` : '', s.left ? `${s.left} 枚は、まだ切り抜いていません（撮影セットの画面から続きを切り抜けます）。` : '',
        s.done.length ? '仕上がりを確かめ、うまく切り抜けていなければ、ドール写真の画面で切り抜き直してください。' : ''].join('');
    const bad = s.failed.map((f) => f.error.userMessage);
    $('#cut-queue-error').textContent = bad.length ? `${s.fatal ? '' : `${bad.length} 枚は切り抜けませんでした：`}${[...new Set(bad)].join(' ')}` : '';
    $('#cut-queue-error').hidden = !bad.length;
    const bar = $('#cut-queue-progress');
    bar.hidden = !s.running;
    bar.value = part ?? (s.count ? (s.index - 1) / s.count : 0);
    $('#cut-queue-stop').hidden = !s.running;
    $('#cut-queue-stop').disabled = s.stopping;
    const id = s.done.at(-1) ?? s.failed.at(-1)?.id;
    $('#cut-queue-open').hidden = s.running || !setOf.has(id);
    if (setOf.has(id)) $('#cut-queue-open').href = `#set/${setOf.get(id)}`;
    $('#cut-queue-reload').hidden = s.fatal?.code !== 'gpu-lost';
    $('#cut-queue-close').hidden = s.running;
  }

  $('#cut-queue-stop').addEventListener('click', jobs.stop);
  $('#cut-queue-close').addEventListener('click', jobs.clear);
  $('#cut-queue-reload').addEventListener('click', () => location.reload());
  $('#cut-all').addEventListener('click', () => jobs.add(lone));
  // 撮影セットの画面が、ドール写真の一覧を出したとき（js/set-view.js）
  addEventListener('takesshown', (e) => { lone = e.detail.filter((t) => !t.cutout).map((t) => t.id); check(); });

  const has = (id) => { const s = jobs.state(); return s.now === id || s.waiting.includes(id); };
  return { slow, note, check, add: jobs.add, has, running: () => jobs.state().running };
})();

// 合成の画面の、ドール写真についての部品：背景と合わない・足元が切れているときの知らせ、切り抜き前の写真を見る窓、「切り抜きを直す」の行き先。
// 撮影セットから、ドール写真のダイアログを通らずに合成を開けるので、撮り直したほうがよい写真をここでも知らせる
const ComposeSource = (() => {
  const $ = (s) => document.querySelector(s);
  const RECHECK = 1500; // 切り抜きを消してから、足元を調べ直すまでの時間（ミリ秒。消した所の保存を待つ）
  const dialog = $('#source-dialog'), img = $('#source-photo');
  let take = null, found = null, timer = 0, url = '';

  function render() {
    const now = ComposeView.current();
    if (!take || now?.take.id !== take.id) return;
    const { layout, set } = now, r = Take.match(set, { ...take, layout });
    // まだ置き方を決めていない写真が「アップ」で始まったときは、切れているからアップになったことを知らせる
    const part = !take.layout && layout.part === 'up' ? null : layout.part;
    const bad = r.overall === 'retake' ? r.items.filter((x) => x.level === 'retake').map((x) => TakeView.NAMES[x.key]) : [];
    for (const [id, text] of [
      ['#compose-match', bad.length ? `背景と合わない所があります（${bad.join('・')}）。撮り直しをおすすめします。くわしくは「切り抜きを直す」の「背景との照合」に出ます。` : ''],
      ['#compose-foot', layout.upper ? '' : Take.cutNote(found, part)],
    ]) {
      $(id).textContent = text;
      $(id).hidden = !text;
    }
  }

  async function check() {
    const t = take, r = await FootCut.find(t);
    if (take !== t) return;
    found = r;
    render();
  }

  function show(t) {
    take = t;
    found = null;
    $('#compose-photo').hidden = false;
    $('#compose-recut').dataset.openTake = t.id;
    render();
    check();
  }
  function hide() {
    take = found = null;
    clearTimeout(timer);
    if (dialog.open) dialog.close();
    for (const id of ['#compose-photo', '#compose-match', '#compose-foot']) $(id).hidden = true;
  }

  addEventListener('composechange', render);
  addEventListener('erasechange', () => {
    clearTimeout(timer);
    const id = take?.id;
    if (id) timer = setTimeout(async () => {
      const t = await Store.take(id).catch((e) => { console.error(e); return null; });
      if (t && take?.id === id) { take = t; check(); }
    }, RECHECK);
  });

  // 切り抜き前の写真。縮小版（長辺 2048px）を見せ、前の版で取り込んだ写真でなければ、一覧の縮小画像にする
  const release = () => { if (url) URL.revokeObjectURL(url); url = ''; img.removeAttribute('src'); };
  $('#compose-source').addEventListener('click', () => {
    if (!take) return;
    release();
    url = URL.createObjectURL(take.preview ?? take.thumb);
    img.src = url;
    dialog.showModal();
  });
  $('#source-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', release);

  return { show, hide };
})();

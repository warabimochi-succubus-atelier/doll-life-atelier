// 合成の画面の、PC だけの部分。操作のまとまり（タブ）の切り替え、注意の件数、書き出した画像を「できあがった写真」に並べること。
// 合成そのものは pc/compose-view.js が動かす
(() => {
  const $ = (s) => document.querySelector(s);

  // ---- 操作のまとまり ----
  const tabs = [...document.querySelectorAll('.pc-tabs [data-panel]')];
  for (const t of tabs) {
    t.addEventListener('click', () => {
      for (const b of tabs) b.setAttribute('aria-pressed', String(b === t));
      dispatchEvent(new CustomEvent('panelchange', { detail: t.dataset.panel })); // 見本のドラッグの働きを変える（pc/compose-view.js）
      for (const p of document.querySelectorAll('.pc-tab-panel')) p.hidden = p.dataset.panel !== t.dataset.panel;
      // 隠れていた見本（仕上げ・切り抜きの高さ）は大きさが 0 のまま描かれているので、描き直してもらう
      dispatchEvent(new Event('resize'));
    });
  }
  // 窓が狭いと並びが2段になるので、欄の中の見本を残す位置を合わせる
  const bar = $('.compose-tabs');
  new ResizeObserver(() => bar.parentElement.style.setProperty('--tabs', `${bar.offsetHeight}px`)).observe(bar);

  // ---- 注意の件数 ----
  // 全文は「大きさと向き」にあるので、ほかの操作を選んでいても気づけるように、見本の下に件数を出す
  const box = $('#compose-notes'), warn = $('#compose-warn');
  function count() {
    const match = !$('#compose-match').hidden;
    const list = [...box.querySelectorAll('p:not([hidden])')].filter((p) => p.textContent && (p.classList.contains('warn') || ['fix', 'retake'].includes(p.dataset.level)))
      .filter((p) => !(match && p.id === 'compose-look' && p.dataset.level === 'retake')); // 同じ項目を「合わない所」でも知らせている
    warn.hidden = !list.length;
    const text = `⚠ 注意 ${list.length} 件`, title = list.map((p) => p.textContent).join('\n');
    if (warn.textContent !== text) warn.textContent = text;
    warn.title = title;
  }
  new MutationObserver(count).observe(box, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'data-level'] });
  warn.addEventListener('click', () => {
    tabs.find((t) => t.dataset.panel === 'size').click();
    box.scrollIntoView({ block: 'center' });
    box.focus({ preventScroll: true });
  });

  // ---- 書き出した画像を「できあがった写真」に並べる ----
  let last = null; // 今の窓に出している画像。並べ終わる前に次を書き出したとき、前の結果を出さないようにする
  const state = (text) => { $('#export-send-state').textContent = text; };
  addEventListener('exported', async ({ detail: file }) => {
    last = file;
    state('「できあがった写真」に並べています…');
    let text;
    try {
      const { sent, kept } = await Outbox.send(file);
      if (kept) text = sent ? '「できあがった写真」に並べました。iPhone の撮影ガイドの「送る・受け取る」で開くページの「完成した画像を見る」で受け取れます。' : '「できあがった写真」に並べました。iPhone へはまだ送れていません。後から「できあがった写真」の「iPhone へ送る」で送れます。';
      else text = `「できあがった写真」に並べられませんでした。${sent ? 'iPhone では受け取れます。' : ''}PC の空き容量を確かめ、「ファイルに保存」で保存してください。`;
    } catch (e) {
      console.error(e);
      text = '「できあがった写真」に並べられませんでした。「ファイルに保存」で保存してください。';
    }
    if (last === file) state(text);
  });
  $('#export-photos').addEventListener('click', () => $('#export-dialog').close());
  $('#export-dialog').addEventListener('close', () => { last = null; state(''); });
})();

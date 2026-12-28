// 合成の画面の、PC だけの部分。操作のまとまり（タブ）の切り替えと、書き出した画像を iPhone へ送ること。
// 合成そのものは pc/compose-view.js が動かす
(() => {
  const $ = (s) => document.querySelector(s);

  // ---- 操作のまとまり ----
  const tabs = [...document.querySelectorAll('.pc-tabs [data-panel]')];
  for (const t of tabs) {
    t.addEventListener('click', () => {
      for (const b of tabs) b.setAttribute('aria-pressed', String(b === t));
      for (const p of document.querySelectorAll('.pc-tab-panel')) p.hidden = p.dataset.panel !== t.dataset.panel;
      // 隠れていた見本（仕上げ・切り抜きの高さ）は大きさが 0 のまま描かれているので、描き直してもらう
      dispatchEvent(new Event('resize'));
    });
  }

  // ---- iPhone へ送る ----
  // 書き出した画像は、pc/compose-view.js が「ファイルに保存」のリンク（blob: の URL と名前）に入れている
  const state = (text) => { $('#export-send-state').textContent = text; };
  $('#export-send').addEventListener('click', async () => {
    const link = $('#export-download'), button = $('#export-send');
    if (!link.href) return;
    button.disabled = true;
    let sent = false;
    state('送っています…');
    try {
      const blob = await (await fetch(link.href)).blob();
      const kept = await Outbox.send(new File([blob], link.download, { type: blob.type }));
      sent = true; // 同じ写真が2枚並ばないように、窓を閉じるまで押せなくする
      state(`送りました。iPhone の撮影ガイドの「送る・受け取る」で開くページの「完成した画像を見る」で受け取れます。${kept ? '「できあがった写真」にも並びます。' : '「できあがった写真」に残せなかったので、「ファイルに保存」もしておいてください。'}`);
    } catch (e) {
      if (!e.offline) console.error(e);
      state(e.offline ? Outbox.OFFLINE : e.userMessage || '送れませんでした。');
    } finally {
      button.disabled = sent;
    }
  });
  $('#export-dialog').addEventListener('close', () => { state(''); $('#export-send').disabled = false; });
})();

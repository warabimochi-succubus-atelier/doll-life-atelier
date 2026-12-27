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
  // PC に入れて使うアプリでは、受け取りをアプリが動かす（別に起動する物はない）
  const OFFLINE = window.doaNative?.showReceive ? '写真の受け取りが動いていません。「写真を取り込む」の「iPhone 用の QR コードを出す」で理由を確かめてください。' : '受け取りサーバーにつながりません。この PC で受け取りサーバーを起動してから、もう一度押してください。';
  const state = (text) => { $('#export-send-state').textContent = text; };
  $('#export-send').addEventListener('click', async () => {
    const link = $('#export-download'), button = $('#export-send');
    if (!link.href) return;
    button.disabled = true;
    state('送っています…');
    try {
      const blob = await (await fetch(link.href)).blob();
      await Receive.send(new File([blob], link.download, { type: blob.type }));
      state('送り出しに置きました。iPhone の撮影ガイドの「送る・受け取る」で開くページの「完成した画像を見る」で受け取れます。');
    } catch (e) {
      if (!e.offline) console.error(e);
      state(e.offline ? OFFLINE : e.userMessage || '送れませんでした。');
    } finally {
      button.disabled = false;
    }
  });
  $('#export-dialog').addEventListener('close', () => state(''));
})();

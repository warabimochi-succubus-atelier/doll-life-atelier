// 「このアプリについて」の窓：左上のアプリ名を押すと開く。iPhone と PC で共通
(() => {
  const $ = (s) => document.querySelector(s);
  const dialog = $('#about-dialog');
  $('#about-open').addEventListener('click', () => {
    dialog.showModal();
    dialog.focus({ preventScroll: true }); // 下のリンクに移ると、低い画面で先頭が隠れる
    dialog.scrollTop = 0;
  });
  $('#about-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // 窓の外を押したとき

  // PC に入れて使うアプリは、守りのため外のページを開かない。開けるのは GitHub のリリースのページだけなので、ほかのリンクは出さない
  if (window.doaNative) {
    $('#about-manual').hidden = true;
    $('.about-credit a').replaceWith('MIT License');
    $('#about-github').addEventListener('click', (e) => { e.preventDefault(); window.doaNative.openReleases(); });
  }
})();

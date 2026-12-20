// iPhone の撮影ガイド（PWA）を入れるための QR コードを出す（PC のアプリ）。
// アドレスは、このページと同じ場所の index.html（公開しているアプリなら GitHub Pages のアドレス）。QR コードは js/qr.js で作る
const GuideQrView = (() => {
  const $ = (s) => document.querySelector(s);
  const url = new URL('./', location.href).href;
  // この PC の中のアドレス（開発中など）は、iPhone から開けない
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  let made = false;

  function open() {
    if (!made) {
      $('#guide-qr').src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(Qr.toSvg(Qr.encode(url)))}`;
      $('#guide-qr-url').textContent = url;
      $('#guide-qr-local').hidden = !local;
      made = true;
    }
    $('#guide-qr-dialog').showModal();
  }

  document.querySelectorAll('[data-guide-qr]').forEach((b) => b.addEventListener('click', open));
  $('#guide-qr-close').addEventListener('click', () => $('#guide-qr-dialog').close());

  return { url };
})();

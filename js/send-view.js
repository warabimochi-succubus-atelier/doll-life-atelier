// 「送る・受け取る」の画面：PC の受け取りの窓の QR コードをカメラで読み、PC の受け取りのページ（tools/receive/page.html）を枠の中に開く。
// 写真を選んで送るのは枠の中のページ。このアプリは写真にも通信にも触れない（公開しているページから PC へは直接つながらないため）
const SendView = (() => {
  const $ = (s) => document.querySelector(s);
  const KEY = 'doa.atelier.pcLink'; // 最後に開いた PC（アドレスと番号）。この端末にだけ置く
  const READ_EVERY_MS = 120, READ_SIZE = 640, SLOW_MS = 6000;
  const CAMERA_ERRORS = { NotAllowedError: Guide.denied('カメラ', Boolean(navigator.standalone) || matchMedia('(display-mode: standalone)').matches), NotFoundError: 'カメラが見つかりません。下の「QR コードが読めないとき」を使ってください。', NotReadableError: 'ほかのアプリがカメラを使っています。閉じてから、もう一度押してください。' };

  let stream = null, timer = 0, ticket = 0; // ticket：カメラの準備を待つ間にやめたか
  let link = null, ready = false, slow = 0, permitting = false;

  const saved = () => { try { return PcLink.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const remember = (l) => { try { localStorage.setItem(KEY, l.url); } catch (e) { console.error(e); } };

  function error(text = '') { $('#send-error').textContent = text; $('#send-error').hidden = !text; }
  function render() {
    const last = saved();
    $('#send-start').hidden = Boolean(stream || link);
    $('#send-scan').hidden = !stream;
    $('#send-open').hidden = !link;
    $('#send-last').hidden = !last;
    if (last) $('#send-last-host').textContent = last.host;
    $('#send-slow').hidden = !(link && !ready && slow === -1);
  }

  // ---- QR コードを読む ----

  function stopCamera() {
    ticket++;
    clearTimeout(timer);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    $('#send-video').srcObject = null;
  }

  async function scan() {
    error();
    if (!navigator.mediaDevices?.getUserMedia) return error('カメラを使えません。下の「QR コードが読めないとき」を使ってください。');
    stopCamera();
    const mine = ticket, button = $('#send-read');
    button.disabled = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      if (mine !== ticket) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      s.getVideoTracks()[0].addEventListener('ended', () => { if (stream === s) { stopCamera(); render(); } });
      $('#send-found').textContent = 'PC に出ている QR コード全体を、枠に入れてください';
      render();
      const video = $('#send-video');
      video.srcObject = s;
      await video.play();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = READ_SIZE;
      const g = canvas.getContext('2d', { willReadFrequently: true });
      const look = () => {
        if (mine !== ticket) return;
        const w = video.videoWidth, h = video.videoHeight, side = Math.min(w, h);
        if (side) {
          g.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, READ_SIZE, READ_SIZE); // 見えている正方形と同じ範囲
          const text = QrRead.read(g.getImageData(0, 0, READ_SIZE, READ_SIZE).data, READ_SIZE, READ_SIZE);
          const found = text && PcLink.parse(text);
          if (found) return open(found);
          if (text) $('#send-found').textContent = '違う QR コードです。PC のアプリの「iPhone 用の QR コードを出す」で出る QR コードを読んでください';
        }
        timer = setTimeout(look, READ_EVERY_MS);
      };
      look();
    } catch (e) {
      if (mine !== ticket) return;
      console.error(e);
      stopCamera();
      render();
      error(CAMERA_ERRORS[e.name] || 'カメラを始められませんでした。もう一度押すか、下の「QR コードが読めないとき」を使ってください。');
    } finally { button.disabled = false; }
  }

  // ---- 受け取りのページを開く ----

  function load() {
    ready = false;
    clearTimeout(slow);
    const frame = document.createElement('iframe');
    frame.title = 'PC の受け取りのページ';
    frame.allow = 'web-share'; // 完成した画像を「写真に保存」するときの共有の画面
    frame.referrerPolicy = 'no-referrer';
    frame.src = link.url;
    $('#send-frame').replaceChildren(frame);
    // 開けたかどうかは、ページからの知らせ（外側の版 1.5.2 から）でしか分からない。しばらく来なければ、許可のしかたを出す
    slow = setTimeout(() => { slow = -1; render(); }, SLOW_MS);
  }

  function open(l) {
    stopCamera();
    error();
    link = l;
    remember(l);
    $('#send-host').textContent = l.host;
    $('#send-permit').href = l.url;
    load();
    render();
    scrollTo(0, 0);
  }

  function close() {
    clearTimeout(slow);
    link = null;
    ready = permitting = false;
    $('#send-frame').replaceChildren();
    render();
  }

  addEventListener('message', (e) => {
    if (!link || e.origin !== link.origin || e.source !== $('#send-frame iframe')?.contentWindow || e.data !== 'doa-receive-ready') return;
    ready = true;
    clearTimeout(slow);
    render();
  });
  // 許可のために別の画面で開いて戻ったら、枠の中を開き直す
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (stream) { stopCamera(); render(); } return; }
    if (permitting && link && !ready) { permitting = false; load(); render(); }
  });

  $('#send-read').addEventListener('click', scan);
  $('#send-cancel').addEventListener('click', () => { stopCamera(); render(); });
  $('#send-again').addEventListener('click', () => { const l = saved(); if (l) open(l); });
  $('#send-close').addEventListener('click', close);
  $('#send-permit').addEventListener('click', () => { permitting = true; });
  $('#send-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const l = PcLink.parse($('#send-address').value);
    $('#send-address').setAttribute('aria-invalid', String(!l));
    $('#send-address-error').hidden = Boolean(l);
    if (l) open(l);
  });

  return {
    show: render,
    // ほかの画面へ移るとき：カメラは止める。枠はそのまま残す（送っている途中の写真を止めないため）
    leave() { if (stream) stopCamera(); else ticket++; },
  };
})();

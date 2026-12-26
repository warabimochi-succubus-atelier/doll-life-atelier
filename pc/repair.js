// 新旧のファイルが混ざって、開いたときに画面のプログラムが途中で止まったら、ファイルをすべて取り直して開き直す。
// 公開が切り替わる途中に開くと、古い pc.html と新しい pc/*.js のような組み合わせになることがある（知らせと「更新する」は pc/update-view.js）。
// ほかのファイルが壊れていても動くように、js/update.js のほかには何も使わず、pc.html の初めに読む
const Repair = (() => {
  const PAGE = 'pc.html';
  const KEY = 'doa.pc.repair'; // 開き直した回数と時刻（この窓だけ。くり返し続けないため）
  const WAITS = [0, 8_000]; // 開き直すまでの待ち時間。2回目は、公開の切り替えが終わるのを待つ
  const FORGET = 10 * 60_000;
  const SW_WAIT = 30_000;
  let broken = false;

  async function text(url, cache) {
    const r = await fetch(url, { cache });
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.text();
  }

  // iPhone のアプリ（index.html）も開いたことのあるブラウザでは、共通のファイル（js/）を Service Worker が返すので、先に入れ替える
  async function updateWorker() {
    const sw = navigator.serviceWorker;
    if (!sw?.controller) return;
    const reg = await sw.getRegistration();
    await reg?.update();
    const next = reg?.installing ?? reg?.waiting;
    if (!next) return;
    await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('service worker timeout')), SW_WAIT);
      sw.addEventListener('controllerchange', resolve, { once: true });
      const step = () => { if (next.state === 'installed') next.postMessage('skipWaiting'); else if (next.state === 'redundant') reject(new Error('service worker failed')); };
      next.addEventListener('statechange', step);
      step();
    });
  }

  // ページと、ページが読むファイルを、すべてサーバーから取り直す（次に開くと、それが使われる）
  async function refresh() {
    const again = (u) => text(u, 'reload').catch(async () => { await new Promise((resolve) => setTimeout(resolve, 1000)); return text(u, 'reload'); }); // 1つだけ届かないことがあるので、1回は取り直す
    await updateWorker();
    await Promise.all(Update.files(await again(PAGE)).map(again));
  }

  function say(message, button) {
    document.querySelector('#starting')?.remove(); // 起動中の表示を片付け、知らせだけにする
    document.querySelector('#update-text').textContent = message;
    document.querySelector('#update-now').hidden = !button;
    document.querySelector('#update-notice').hidden = false;
  }

  async function repair() {
    let last = null;
    try { last = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* 読めなければ、初めてとみなす */ }
    const count = last && Date.now() - last.at < FORGET ? last.count : 0;
    const failed = () => say('画面を読み込めませんでした。インターネットにつながっているか確かめ、少し待ってから「更新する」を押してください。', true);
    if (count >= WAITS.length) { failed(); return; }
    say('画面のファイルを読み込み直しています…', false);
    try {
      await new Promise((resolve) => setTimeout(resolve, WAITS[count]));
      await refresh();
      sessionStorage.setItem(KEY, JSON.stringify({ count: count + 1, at: Date.now() }));
      location.reload();
    } catch (e) { console.error(e); failed(); }
  }

  // このサイトのファイルが、読み込みの間に止まったか・届かなかったか（ブラウザの拡張機能のエラーなどは数えない）
  function onError(e) {
    const file = e.filename || (['SCRIPT', 'LINK'].includes(e.target?.tagName) ? e.target.src || e.target.href : '');
    if (file.startsWith(`${location.origin}/`)) broken = true;
  }
  addEventListener('error', onError, true);
  addEventListener('load', () => {
    removeEventListener('error', onError, true);
    if (broken) repair(); else sessionStorage.removeItem(KEY);
  }, { once: true });

  return { PAGE, text, refresh, broken: () => broken };
})();

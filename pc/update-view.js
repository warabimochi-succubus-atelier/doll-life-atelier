// 新しい版の知らせ：公開しているアプリに新しい版があれば画面の上に出し、「更新する」でファイルをすべて取り直して開き直す。
// GitHub Pages はファイルを10分ほどブラウザに使い回させるので、公開の直後は、読み込み直しても前の版のままだったり、新旧のファイルが混ざったりするため
(() => {
  const $ = (s) => document.querySelector(s);
  const PAGE = 'pc.html', VERSION = 'js/version.js';
  const WHOLE_KEY = 'doa.pc.wholeVersion'; // ファイルがそろっていることを確かめた版
  const INTERVAL = 60_000; // 窓に戻るたびに確かめるときの、いちばん短い間隔
  const SW_WAIT = 30_000;
  let found = null; // 知らせている版
  let checked = -Infinity, updating = false;

  async function text(url, cache) {
    const r = await fetch(url, { cache });
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.text();
  }

  function offer(version) {
    found = version;
    $('#update-text').textContent = '画面の新しい版があります。「更新する」を押すと入れ替わります。';
    $('#update-notice').hidden = false;
  }

  // 新しい版があるか、サーバーに直接確かめる（つながらないときは、次の機会に確かめる）
  async function check() {
    if (updating || performance.now() - checked < INTERVAL) return;
    checked = performance.now();
    try {
      const latest = Update.version(await text(VERSION, 'no-store'));
      if (updating) return;
      if (latest && Update.newer(latest, APP_VERSION)) offer(latest);
      else if (!found) await checkWhole();
    } catch (e) { console.warn(e); }
  }

  // 版が変わって初めて開いたときだけ、読んだファイル（ブラウザに残っているもの）がサーバーと同じか確かめる。違えば、新旧が混ざっている
  async function checkWhole() {
    if (navigator.serviceWorker?.controller || localStorage.getItem(WHOLE_KEY) === APP_VERSION) return;
    const urls = [PAGE, ...Update.files(await text(PAGE, 'force-cache'))].filter((u) => !u.endsWith('.png'));
    const same = await Promise.all(urls.map(async (u) => { const used = await text(u, 'force-cache'); return used === await text(u, 'reload'); }));
    if (updating) return;
    if (same.every(Boolean)) localStorage.setItem(WHOLE_KEY, APP_VERSION); else offer(APP_VERSION);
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

  async function update() {
    if (updating) return;
    const busy = CutQueue.running() ? '切り抜き' : BatchView.running() ? '書き出し' : '';
    if (busy) { $('#update-text').textContent = `${busy}の途中です。終わってから「更新する」を押してください。`; return; }
    updating = true;
    $('#update-now').disabled = true;
    $('#update-text').textContent = '新しい版を読み込んでいます…';
    try {
      await updateWorker();
      await Promise.all(Update.files(await text(PAGE, 'reload')).map((u) => text(u, 'reload')));
      // 読み込み直したときに使われるファイルが、知らせた版になっているか
      const got = Update.version(await text(VERSION, 'force-cache'));
      if (!got || Update.newer(found, got)) throw new Error(`version ${got}, expected ${found}`);
      ComposeView.leave(); // 待っている保存を始める
      await Promise.all([Store.sets(), Store.dolls(), Store.take('')]); // 始めた保存が終わるまで待つ（同じ保存場所の読み取りは、書き込みの後になる）
      location.reload();
    } catch (e) {
      console.error(e);
      $('#update-text').textContent = '新しい版を読み込めませんでした。インターネットにつながっているか確かめ、少し待ってからもう一度押してください。';
      $('#update-now').disabled = false;
      updating = false;
    }
  }

  $('#update-now').addEventListener('click', update);
  addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  check();
})();

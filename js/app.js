// 画面の動き
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  for (const el of $$('[data-app-name]')) el.textContent = APP_INFO.name;
  for (const el of $$('[data-app-version]')) el.textContent = APP_VERSION;

  // ---- 画面の切り替え（URL の # で決める） ----
  const VIEWS = $$('.view').map((v) => v.dataset.view);
  function showView() {
    const [hash, id, option, from] = location.hash.slice(1).split('/'); // 例：#sets、#set/撮影セットの id、#line/撮影セットの id/tilt（合成の画面から開いたときは、その後に /ドール写真の id）
    const name = VIEWS.includes(hash) ? hash : VIEWS[0];
    const tab = ['set', 'line', 'guide', 'take', 'compose'].includes(name) ? 'sets' : name; // 詳細・線を引く画面・撮影ガイド・ドール写真・合成も、撮影セットのタブの中
    for (const d of $$('dialog[open]')) d.close(); // ブラウザの「戻る」で移ったとき
    for (const v of $$('.view')) v.hidden = v.dataset.view !== name;
    for (const a of $$('[data-tab]')) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    scrollTo(0, 0);
    if (name !== 'compose') ComposeView.leave(); // 待っている保存を始めてから、次の画面で読む
    if (name === 'settings') SettingsView.render();
    if (name === 'set') SetView.showDetail(id);
    else SetView.leave();
    if (name === 'line') LineView.show(id, option, from);
    else LineView.leave();
    if (name === 'guide') GuideView.show(id);
    else GuideView.leave();
    if (name === 'take') TakeView.show(id);
    else TakeView.leave();
    if (name === 'compose') ComposeView.show(id);
    if (name === 'sets') SetView.showList();
  }
  addEventListener('hashchange', showView);

  // ---- 案内と、新しい版への切り替え ----
  let waiting = null, lost = false;
  function notice(text) {
    $('#notice-text').textContent = text;
    $('#notice').hidden = false;
  }
  $('#notice-reload').addEventListener('click', () => {
    if (waiting && !lost) waiting.postMessage('skipWaiting'); // 切り替わったら controllerchange で読み込み直す
    else location.reload();
  });
  Store.onLost = () => { lost = true; notice('別のタブで新しい版が開かれたため、この画面では保存できません。'); };

  if ('serviceWorker' in navigator) {
    const offer = (w) => { waiting = w; if (!lost) notice('新しい版があります。'); };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (waiting) location.reload(); // 初めて入ったときは読み込み直さない
    });
    // 版の確認で、ブラウザのキャッシュに残った古い js/version.js を使わない
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
          if (w.state === 'activated') SettingsView.render();
        });
      });
      // ホーム画面から開いたままのときも、画面に戻ったら新しい版を確かめる
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch((e) => console.error(e));
  }

  showView();
})();

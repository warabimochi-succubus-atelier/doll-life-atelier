// iPhone のアプリ（撮影ガイド）の画面の動き。編集・仕上げの画面は PC のアプリ（pc.html・pc/app.js）
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  for (const el of $$('[data-app-name]')) el.textContent = APP_INFO.name;
  for (const el of $$('[data-app-version]')) el.textContent = `v${APP_VERSION}`;

  // ---- 画面の切り替え（URL の # で決める） ----
  const VIEWS = $$('.view').map((v) => v.dataset.view);
  let last = ''; // 1つ前の画面（# の後ろ）
  function showView() {
    document.activeElement?.blur?.(); // 書きかけの入力欄を、前の画面があるうちに保存させる（「戻る」では、欄を離れる前に画面が変わるため）
    const [hash, id] = location.hash.slice(1).split('/'); // 例：#sets、#set/背景の id、#guide/背景の id
    // 前の版の画面（線を引く・ドール写真・合成）の場所は、背景の一覧にする
    const name = hash === 'dolls' ? 'settings' : VIEWS.includes(hash) ? hash : VIEWS[0]; // ドールの登録は、0.97.5 で設定の画面へ移した
    const tab = ['set', 'guide'].includes(name) ? 'sets' : name; // 背景の詳細とガイドも、「ドール撮影ガイド」のタブの中
    for (const d of $$('dialog[open]')) d.close(); // ブラウザの「戻る」で移ったとき
    for (const v of $$('.view')) v.hidden = v.dataset.view !== name;
    for (const a of $$('[data-tab]')) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    // 背景の詳細とガイドでは、上の帯をアプリ名から戻るボタンに替える。
    // 撮影ガイドから開いた背景の詳細は、撮影ガイドへ戻す（読み込んだ後などに開いたときは一覧へ戻し、「撮影ガイドを開く」で進む）
    const toGuide = name === 'set' && last === `guide/${id}`;
    last = location.hash.slice(1);
    $('#topbar-back').href = toGuide ? `#guide/${id}` : '#sets';
    $('#topbar-back span').textContent = toGuide ? '撮影ガイド' : '背景の一覧';
    $('#set-guide').hidden = toGuide;
    for (const e of $$('[data-in-guide]')) e.hidden = toGuide; // カメラの高さと天候は撮影ガイドにもあるので、重ねて出さない
    const inner = name !== tab;
    $('#topbar-back').hidden = !inner;
    $('.brand-heading').hidden = inner;
    scrollTo(0, 0);
    if (name === 'settings') SettingsView.render();
    if (name === 'set') SetView.showDetail(id);
    else SetView.leave();
    if (name === 'guide') GuideView.show(id);
    else GuideView.leave();
    if (name === 'send') SendView.show();
    else SendView.leave();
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

  // ---- 撮影ガイドだけにした版で、初めて開いたときの片付け ----
  // iPhone に残っていた編集のデータ（ドール写真・切り抜き・合成の設定・推定した奥行き・基準にする物・機械学習のファイル）を消す。
  // 背景とドールは残す。PC のブラウザでは index.html と pc.html が同じ保存場所を使うので、iPhone・iPad で開いたときだけ消す
  const CLEARED_KEY = 'doa.atelier.guideOnly';
  const ML_CACHE = 'doa.ml-'; // js/ml-files.js の CACHE（PC のアプリが使う機械学習のファイル）
  const onPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  async function clearEditing() {
    if (!onPhone) { $('#phone-on-pc').hidden = false; return; }
    try { if (localStorage.getItem(CLEARED_KEY)) return; } catch { return; } // 覚えておけないときは、毎回消さないように何もしない
    try {
      const n = await Store.clearEditing();
      let ml = 0;
      if (self.caches) for (const k of await caches.keys()) if (k.startsWith(ML_CACHE) && await caches.delete(k)) ml++;
      localStorage.setItem(CLEARED_KEY, String(Date.now()));
      if (n.takes || n.refs || ml) $('#phone-cleared').hidden = false;
    } catch (e) { console.error(e); }
  }

  clearEditing();
  showView();
})();

// PC のアプリの画面の切り替え（URL の # で決める）。撮影セット・線・ドール写真・合成・ドール・設定は、iPhone のアプリと同じ画面のファイル（js/*-view.js）が動かす
(() => {
  const $$ = (s) => [...document.querySelectorAll(s)];
  for (const e of $$('[data-app-name]')) e.textContent = APP_INFO.name;
  for (const e of $$('[data-app-version]')) e.textContent = `v${APP_VERSION}`;

  const VIEWS = $$('.view').map((v) => v.dataset.view);
  function showView() {
    document.activeElement?.blur?.(); // 書きかけの入力欄を、前の画面があるうちに保存させる（「戻る」では、欄を離れる前に画面が変わるため）
    const [hash, id, option, from] = location.hash.slice(1).split('/'); // 例：#receive、#set/撮影セットの id、#line/撮影セットの id/tilt
    // 撮影ガイドは iPhone で使う。PC では撮影セットの詳細を出す
    if (hash === 'guide') { location.replace(`#set/${id}`); return; }
    const name = hash === 'dolls' ? 'settings' : VIEWS.includes(hash) ? hash : VIEWS[0]; // ドールの登録は、0.99.5 で設定の画面へ移した
    const tab = ['set', 'line', 'take', 'compose', 'batch'].includes(name) ? 'sets' : name; // 詳細・線を引く画面・ドール写真・合成・まとめて書き出す画面も、撮影セットのタブの中
    for (const d of $$('dialog[open]')) d.close(); // ブラウザの「戻る」で移ったとき
    for (const v of $$('.view')) v.hidden = v.dataset.view !== name;
    for (const a of $$('[data-tab]')) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    scrollTo(0, 0);
    if (name !== 'compose') ComposeView.leave(); // 待っている保存を始めてから、次の画面で読む
    if (name === 'receive') ReceiveView.show();
    if (name === 'settings') { DollView.render(); SettingsView.render(); CutoutSettingsView.render(); }
    if (name === 'set') SetView.showDetail(id);
    else SetView.leave();
    if (name === 'line') LineView.show(id, option, from);
    else LineView.leave();
    if (name === 'take') TakeView.show(id);
    else TakeView.leave();
    if (name === 'compose') ComposeView.show(id);
    if (name === 'batch') BatchView.show();
    else BatchView.leave();
    if (name === 'sets') SetView.showList();
    if (name === 'photos') PhotosView.show();
  }
  addEventListener('hashchange', showView);

  // 同じ保存場所を、ほかのタブ（index.html など）が新しい版で開いたとき
  Store.onLost = () => {
    document.querySelector('#notice-text').textContent = '別のタブで新しい版が開かれたため、この画面では保存できません。';
    document.querySelector('#notice').hidden = false;
  };
  document.querySelector('#notice-reload').addEventListener('click', () => location.reload());

  // PC のアプリの外側（Electron。electron/）の版。この画面が必要とする版より古いときは、入れ直すよう知らせる。
  // 外側を変えて画面がその機能を使うようになったら、ここを上げる（electron/package.json の version 以下にする。テストで確かめる）
  const SHELL_MIN = '1.1.0';
  if (window.doaNative && Update.newer(SHELL_MIN, String(window.doaNative.version))) {
    document.querySelector('#shell-notice').hidden = false;
    document.querySelector('#shell-releases').addEventListener('click', () => window.doaNative.openReleases());
  }

  document.querySelector('#starting')?.remove(); // 起動中の表示を片付ける
  showView();
})();

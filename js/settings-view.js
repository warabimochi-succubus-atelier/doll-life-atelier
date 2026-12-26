// 設定の画面（iPhone の index.html と PC の pc.html で共通）。オフライン動作の行がない画面（PC）では、それを確かめない
const SettingsView = (() => {
  const $ = (s) => document.querySelector(s);
  async function render() {
    if ($('#offline-state')) {
      const usable = 'serviceWorker' in navigator;
      const active = usable && (await navigator.serviceWorker.getRegistration().catch(() => null))?.active;
      $('#offline-state').textContent = active ? '準備できています' : usable ? '準備中です' : 'この開き方では使えません（https で開くと使えます）';
    }
    const storage = navigator.storage;
    const kept = storage?.persisted ? await storage.persisted().catch(() => false) : null;
    $('#persist-state').textContent = kept === null ? 'この開き方では確かめられません' : kept ? '有効' : '無効（端末の空きが少ないときなどに、ブラウザがデータを消すことがあります）';
    $('#persist').hidden = kept !== false;
  }
  // 数値を1つ入れる欄（cm。空欄なら決めない）。欄のない画面では何もしない（家で取れる距離は iPhone だけ）
  function number(id, range, value, save) {
    const input = $(`#${id}`);
    if (!input) return;
    input.value = value ?? '';
    input.addEventListener('change', () => {
      const text = input.value.trim(), v = text ? Shot.parseNumber(text, range) : null, bad = Boolean(text) && v === null;
      input.setAttribute('aria-invalid', bad);
      $(`#${id}-error`).hidden = !bad;
      if (!bad) { input.value = v ?? ''; save(v); }
    });
  }
  number('standing-height', Store.STANDING_RANGE, Store.standingHeight(), Store.setStandingHeight);
  number('home-distance', Store.HOME_RANGE, Store.homeDistance(), Store.setHomeDistance);
  $('#persist').addEventListener('click', async () => {
    const ok = await navigator.storage.persist().catch(() => false);
    await render();
    if (!ok) $('#persist-state').textContent = 'ブラウザに許可されませんでした。ホーム画面に追加すると、許可されやすくなります';
  });

  return { render };
})();

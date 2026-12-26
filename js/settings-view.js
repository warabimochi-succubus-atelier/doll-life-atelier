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
  // 数値を1つ入れる欄（cm。空欄なら決めない）。gap：欄の値が、保存する値よりこれだけ大きい。shown：値を出し直すときに呼ぶ。欄のない画面では何もしない（家で取れる距離は iPhone だけ）
  function number(id, range, value, save, gap = 0, shown = () => {}) {
    const input = $(`#${id}`);
    if (!input) return;
    input.value = value === null ? '' : value + gap;
    shown(value);
    input.addEventListener('change', () => {
      const text = input.value.trim(), v = text ? Shot.parseNumber(text, range.map((r) => r + gap)) : null, bad = Boolean(text) && v === null;
      input.setAttribute('aria-invalid', bad);
      $(`#${id}-error`).hidden = !bad;
      if (!bad) { const kept = v === null ? null : v - gap; input.value = v ?? ''; save(kept); shown(kept); }
    });
  }
  // 欄は身長、保存するのはカメラの高さ（0.87.2 までは、カメラの高さをそのまま入れていた）
  number('standing-height', Store.STANDING_RANGE, Store.standingHeight(), Store.setStandingHeight, Shot.BODY_GAP, (cm) => {
    $('#standing-height-now').textContent = cm === null ? '入れると、背景ごとにカメラの高さを選ばなくて済みます。' : `立って撮った背景は、カメラの高さを ${cm}cm として計算します。`;
  });
  number('home-distance', Store.HOME_RANGE, Store.homeDistance(), Store.setHomeDistance);
  $('#persist').addEventListener('click', async () => {
    const ok = await navigator.storage.persist().catch(() => false);
    await render();
    if (!ok) $('#persist-state').textContent = 'ブラウザに許可されませんでした。ホーム画面に追加すると、許可されやすくなります';
  });

  return { render };
})();

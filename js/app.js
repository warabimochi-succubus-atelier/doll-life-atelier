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
    if (name === 'settings') renderSettings();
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

  // ---- ドール ----
  const FIELDS = ['name', 'height', 'fullHeight'];
  const form = $('#doll-form'), dialog = $('#doll-dialog'), deleteDialog = $('#delete-dialog');
  let editing = null; // 編集中のドール。新しく登録するときは null
  let busy = false;

  function dollRow(d) {
    const li = document.createElement('li'), b = document.createElement('button');
    const name = document.createElement('span'), size = document.createElement('span');
    b.type = 'button'; b.className = 'doll'; name.className = 'doll-name'; size.className = 'doll-size';
    name.textContent = d.name;
    for (const text of [`${d.height} cm`, d.fullHeight === null ? '' : `帽子込み ${d.fullHeight} cm`].filter(Boolean)) {
      const line = document.createElement('span');
      line.textContent = text;
      size.append(line);
    }
    b.append(name, size);
    b.addEventListener('click', () => openDoll(d));
    li.append(b);
    return li;
  }

  async function renderDolls() {
    try {
      const list = await Store.dolls();
      $('#doll-list').replaceChildren(...list.map(dollRow));
      $('#doll-empty').hidden = list.length > 0;
      $('#doll-load-error').hidden = true;
    } catch (e) {
      console.error(e);
      $('#doll-load-error').hidden = false;
    }
  }

  function showErrors(errors) {
    for (const f of FIELDS) {
      const p = $(`#doll-${f}-error`);
      p.textContent = errors[f] || '';
      p.hidden = !errors[f];
      form.elements[f].setAttribute('aria-invalid', String(Boolean(errors[f])));
    }
  }

  function showSaveError(text) {
    $('#doll-save-error').textContent = text;
    $('#doll-save-error').hidden = !text;
  }

  function openDoll(doll) {
    editing = doll;
    $('#doll-dialog-title').textContent = doll ? 'ドールを編集' : 'ドールを登録';
    $('#doll-delete').hidden = !doll;
    for (const f of FIELDS) form.elements[f].value = doll?.[f] ?? '';
    showErrors({});
    showSaveError('');
    dialog.showModal();
  }

  // 保存・削除の間は、もう一度押しても重ねて行わない
  async function change(action, failed) {
    if (busy) return;
    busy = true;
    try {
      await action();
      dialog.close();
      await renderDolls();
    } catch (e) {
      console.error(e);
      showSaveError(failed);
    } finally {
      busy = false;
    }
  }

  $('#doll-add').addEventListener('click', () => openDoll(null));
  $('#doll-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { value, errors } = Doll.check(Object.fromEntries(FIELDS.map((f) => [f, form.elements[f].value])));
    showErrors(errors);
    const first = FIELDS.find((f) => errors[f]);
    if (first) { form.elements[first].focus(); return; }
    change(() => Store.saveDoll(value, editing), '保存できませんでした。端末の空き容量を確かめて、もう一度試してください。');
  });

  $('#doll-delete').addEventListener('click', () => {
    $('#delete-text').textContent = `「${editing.name}」の登録を消します。元に戻せません。`;
    deleteDialog.showModal();
  });
  $('#delete-cancel').addEventListener('click', () => deleteDialog.close());
  $('#delete-ok').addEventListener('click', () => {
    deleteDialog.close();
    change(() => Store.deleteDoll(editing.id), '削除できませんでした。もう一度試してください。');
  });

  // ---- 設定 ----
  async function renderSettings() {
    const usable = 'serviceWorker' in navigator;
    const active = usable && (await navigator.serviceWorker.getRegistration().catch(() => null))?.active;
    $('#offline-state').textContent = active ? '準備できています' : usable ? '準備中です' : 'この開き方では使えません（https で開くと使えます）';
    const storage = navigator.storage;
    const kept = storage?.persisted ? await storage.persisted().catch(() => false) : null;
    $('#persist-state').textContent = kept === null ? 'この開き方では確かめられません' : kept ? '有効' : '無効（端末の空きが少ないときなどに、ブラウザがデータを消すことがあります）';
    $('#persist').hidden = kept !== false;
  }
  $('#home-distance').value = Store.homeDistance() ?? '';
  $('#home-distance').addEventListener('change', () => {
    const input = $('#home-distance'), text = input.value.trim(), v = text ? Shot.parseNumber(text, Store.HOME_RANGE) : null;
    const bad = Boolean(text) && v === null;
    input.setAttribute('aria-invalid', bad);
    $('#home-distance-error').hidden = !bad;
    if (!bad) Store.setHomeDistance(v);
  });
  $('#persist').addEventListener('click', async () => {
    const ok = await navigator.storage.persist().catch(() => false);
    await renderSettings();
    if (!ok) $('#persist-state').textContent = 'ブラウザに許可されませんでした。ホーム画面に追加すると、許可されやすくなります';
  });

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
          if (w.state === 'activated') renderSettings();
        });
      });
      // ホーム画面から開いたままのときも、画面に戻ったら新しい版を確かめる
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch((e) => console.error(e));
  }

  showView();
  renderDolls();
})();

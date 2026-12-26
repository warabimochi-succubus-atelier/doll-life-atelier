// ドールの一覧と登録の画面（iPhone の index.html と PC の pc.html で共通）
const DollView = (() => {
  const $ = (s) => document.querySelector(s);
  const form = $('#doll-form'), dialog = $('#doll-dialog'), deleteDialog = $('#delete-dialog');
  const FIELDS = ['name', 'height', 'fullHeight', 'standAs', 'guideWidth'].filter((f) => form.elements[f]); // standAs と guideWidth は撮影ガイドの値なので、iPhone の画面だけにある
  if (form.elements.standAs) {
    form.elements.standAs.append(...[['', '自動（背景に合わせる）'], ['0', '実物大'], ...Life.OPTIONS.map((o) => [String(o.cm), `${o.cm}cm（${o.label}）`])]
      .map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
    form.elements.guideWidth.placeholder = `空欄なら ${Overlay.CYLINDER_WIDTH}`;
  }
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

  async function render() {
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
      if (!p) continue; // 選ぶ欄には誤りがない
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
      await render();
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

  render();
  return { render };
})();

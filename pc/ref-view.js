// 基準にする物（寸法を登録した身近な物）の一覧と登録の画面。ドールのタブの中に出す
const RefView = (() => {
  const $ = (s) => document.querySelector(s);
  const FIELDS = ['name', 'a', 'b', 'c'];
  const HINTS = {
    box: '定規で3つの辺を測ります。どの辺から入れても構いません。上の面と手前の面の角を使うので、地面に置いたときに上の面がまっすぐ見える箱を選んでください。',
    flat: '定規で長い辺と短い辺を測ります。地面に寝かせても、カメラに向けて立てても使えます。低い位置から撮るときは、立てたほうが正確です。',
    stick: 'リップクリームなど、長さだけが分かる物です。「側溝のふたや足跡の大きさから求める」の物の一覧に出ます。坂は求められません。',
  };
  const form = $('#ref-form'), dialog = $('#ref-dialog'), deleteDialog = $('#ref-delete-dialog');
  let editing = null, busy = false;

  function row(item) {
    const li = document.createElement('li'), b = document.createElement('button');
    const name = document.createElement('span'), size = document.createElement('span');
    b.type = 'button'; b.className = 'doll'; name.className = 'doll-name'; size.className = 'doll-size';
    name.textContent = item.name;
    const roles = [item.roles?.size && '大きさ', item.roles?.color && '色'].filter(Boolean).join('・');
    for (const text of [Marker.sizeText(item), `${Marker.SHAPES[item.shape].label.replace(/（.*）/, '')}・${roles}の基準`]) {
      const line = document.createElement('span');
      line.textContent = text;
      size.append(line);
    }
    b.append(name, size);
    b.addEventListener('click', () => open(item));
    li.append(b);
    return li;
  }

  async function render() {
    try {
      const list = await Store.refs();
      $('#ref-list').replaceChildren(...list.map(row));
      $('#ref-empty').hidden = list.length > 0;
    } catch (e) {
      console.error(e);
      $('#ref-empty').hidden = true;
    }
  }

  // 形に合わせて、寸法の欄の数と名前を変える
  function showShape() {
    const shape = form.elements.shape.value, labels = Marker.DIM_LABELS[shape];
    ['a', 'b', 'c'].forEach((k, i) => {
      $(`#ref-${k}-field`).hidden = i >= labels.length;
      if (labels[i]) $(`#ref-${k}-label`).textContent = `${labels[i]}（cm）`;
    });
    $('#ref-shape-hint').textContent = HINTS[shape];
  }

  function showErrors(errors) {
    for (const f of [...FIELDS, 'roles']) {
      const p = $(`#ref-${f}-error`);
      p.textContent = errors[f] || '';
      p.hidden = !errors[f];
      if (f !== 'roles') form.elements[f].setAttribute('aria-invalid', String(Boolean(errors[f])));
    }
  }

  function showSaveError(text) {
    $('#ref-save-error').textContent = text;
    $('#ref-save-error').hidden = !text;
  }

  function open(item) {
    editing = item;
    $('#ref-dialog-title').textContent = item ? '登録した物を編集' : '基準にする物を登録';
    $('#ref-delete').hidden = !item;
    form.elements.name.value = item?.name ?? '';
    form.elements.shape.value = item?.shape ?? 'box';
    ['a', 'b', 'c'].forEach((k, i) => { form.elements[k].value = item?.dims[i] ?? ''; });
    form.elements.size.checked = item ? Boolean(item.roles?.size) : true;
    form.elements.color.checked = Boolean(item?.roles?.color);
    showShape();
    showErrors({});
    showSaveError('');
    dialog.showModal();
  }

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

  form.elements.shape.append(...Object.entries(Marker.SHAPES).map(([value, s]) => Object.assign(document.createElement('option'), { value, textContent: s.label })));
  form.elements.shape.addEventListener('change', showShape);
  $('#ref-add').addEventListener('click', () => open(null));
  $('#ref-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const el = form.elements;
    const { value, errors } = Marker.check({ name: el.name.value, shape: el.shape.value, a: el.a.value, b: el.b.value, c: el.c.value, size: el.size.checked, color: el.color.checked });
    showErrors(errors);
    const first = FIELDS.find((f) => errors[f]);
    if (first) { el[first].focus(); return; }
    if (errors.roles) return;
    change(() => Store.saveRef(value, editing), '保存できませんでした。端末の空き容量を確かめて、もう一度試してください。');
  });
  $('#ref-delete').addEventListener('click', () => {
    $('#ref-delete-text').textContent = `「${editing.name}」の登録を消します。元に戻せません。`;
    deleteDialog.showModal();
  });
  $('#ref-delete-cancel').addEventListener('click', () => deleteDialog.close());
  $('#ref-delete-ok').addEventListener('click', () => {
    deleteDialog.close();
    change(() => Store.deleteRef(editing.id), '削除できませんでした。もう一度試してください。');
  });

  render();
  return { render };
})();

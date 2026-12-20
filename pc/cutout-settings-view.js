// 設定の画面の「機械学習での切り抜き」（PC に入れて使うアプリだけ）。モデルごとの動かし方（自動・GPU・CPU）と、GPU の様子。
// 動かし方は js/cutout-model.js が覚え、外側（electron/cutout.js）に渡す。ブラウザと前の版の外側では出さない
const CutoutSettingsView = (() => {
  const $ = (s) => document.querySelector(s);
  const LABELS = { auto: '自動', gpu: 'GPU', cpu: 'CPU' };
  const card = $('#cutout-settings');
  card.hidden = !CutoutModel.choosable;
  if (!CutoutModel.choosable) return { render() {} };

  // モデルごとの選ぶ欄。「自動」の中身（GPU か CPU か）も書く
  const models = Cutout.list(CutoutModel.where);
  $('#cutout-modes').replaceChildren(...models.map((m) => {
    const field = document.createElement('div'), label = document.createElement('label'), select = document.createElement('select');
    field.className = 'field';
    select.id = `cutout-mode-${m.id}`;
    label.htmlFor = select.id;
    label.textContent = `${m.label} の動かし方`;
    select.append(...CutoutModel.MODES.map((v) => Object.assign(document.createElement('option'), {
      value: v, textContent: v === 'auto' ? `自動（${m.gpu ? 'GPU。だめなら CPU' : 'CPU'}）` : v === 'gpu' ? 'GPU（だめなら CPU）' : LABELS[v],
    })));
    select.value = CutoutModel.mode(m);
    select.addEventListener('change', () => CutoutModel.setMode(m, select.value));
    field.append(label, select);
    return field;
  }));

  async function render() {
    $('#cutout-settings-error').hidden = true;
    for (const m of models) $(`#cutout-mode-${m.id}`).value = CutoutModel.mode(m);
    try {
      const s = await CutoutModel.state();
      const why = s.lastError ? `（${s.lastError}）` : '';
      $('#cutout-gpu-state').textContent = !s.dml ? 'この PC では使えません（CPU で切り抜きます）'
        : s.failures >= s.limit ? `GPU で続けて切り抜けなかったので、「自動」では CPU を使っています${why}。ドライバーを更新したときなどは、記録を消すと GPU を試し直します`
          : s.off ? `GPU で切り抜けなかったので、アプリを起動し直すまで「自動」では CPU を使います${why}`
            : s.failures ? `使えます（前に ${s.failures} 回、GPU で切り抜けませんでした${why}）` : '使えます';
      $('#cutout-reset').hidden = !s.dml || (!s.failures && !s.off);
    } catch (e) {
      console.error(e);
      $('#cutout-gpu-state').textContent = '確かめられませんでした';
    }
  }

  $('#cutout-reset').addEventListener('click', async () => {
    try {
      await CutoutModel.reset();
      await render();
    } catch (e) {
      $('#cutout-settings-error').textContent = `記録を消せませんでした。（${String(e.message).slice(0, 120)}）`;
      $('#cutout-settings-error').hidden = false;
    }
  });

  return { render };
})();

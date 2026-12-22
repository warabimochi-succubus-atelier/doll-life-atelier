// 合成の「動画」のタブ：動き・長さを選んで、短い動画（MP4）を作り、ファイルに保存する。計算と描画は js/video.js
(() => {
  const $ = (s) => document.querySelector(s);
  const option = ([value, { label }]) => Object.assign(document.createElement('option'), { value, textContent: label });
  $('#video-kind').append(...Object.entries(Video.KINDS).map(option));
  $('#video-amount').append(...Object.entries(Video.AMOUNTS).map(option));
  $('#video-seconds').append(...Video.SECONDS.map((n) => option([n, { label: `${n}秒` }])));
  $('#video-amount').value = 'normal';
  $('#video-seconds').value = 6;

  let kind = null; // 選んだ動き。選ぶまでは、作れるもののうちの初めの選択を使う
  let url = null, making = null; // making：作っている間だけ { stop }
  let able = null; // この端末で動画を作れるか（まだ調べていなければ null）

  // 合成が変わるたびに、選べる動きと案内を直す
  function fill() {
    const s = ComposeView.current();
    if (!s || making) return;
    const feet = Video.feetSeen(s);
    for (const o of $('#video-kind').options) o.disabled = Boolean(Video.blocked(s, o.value));
    const now = kind && !Video.blocked(s, kind) ? kind : feet ? 'in' : 'slideRight';
    $('#video-kind').value = now;
    $('#video-feet').hidden = !feet;
    $('#video-amount-field').hidden = $('#video-turn-field').hidden = now === 'none';
    const missing = Video.missing(s);
    $('#video-missing').hidden = !missing.length;
    $('#video-missing').textContent = `次の仕上げは、まだ動画には入りません：${missing.join('、')}。`;
    $('#video-make').disabled = able === false;
    $('#video-unable').hidden = able !== false;
  }

  const error = (text) => { $('#video-error').textContent = text; $('#video-error').hidden = !text; };

  async function make() {
    const s = ComposeView.current(), button = $('#video-make'), job = { stop: false };
    if (!s) return;
    const controls = [...document.querySelectorAll('.pc-tab-panel[data-panel="video"] select')];
    making = job;
    for (const c of controls) c.disabled = true;
    button.textContent = 'やめる';
    error('');
    const state = (text) => { $('#video-state').textContent = text; };
    state('準備しています…');
    let v = null;
    const over = () => job.stop || ComposeView.current() !== s; // やめたか、別の画面に移った
    try {
      const [bg, cut] = await Promise.all([Store.photo(s.set.id), Store.photo(s.take.id)]);
      if (over()) return;
      v = await Video.open(s, { bg, cut, kind: $('#video-kind').value, amount: $('#video-amount').value, turn: $('#video-turn').value === 'back', seconds: Number($('#video-seconds').value) });
      if (over()) return;
      const r = await Video.encode(v, (p) => { state(`作っています… ${Math.round(p * 100)}%`); return !over(); });
      if (!r || over()) return;
      close();
      url = URL.createObjectURL(r.blob);
      $('#video-result').src = $('#video-download').href = url;
      $('#video-download').download = ComposeView.fileName('mp4');
      $('#video-size').textContent = `${v.width}×${v.height}・${v.seconds}秒・${(r.blob.size / 1048576).toFixed(1)} MB`;
      $('#video-dialog').showModal();
    } catch (e) {
      console.error(e);
      if (!over()) error('動画を作れませんでした。ほかのアプリやタブを閉じて、もう一度試してください。');
    } finally {
      v?.dispose();
      making = null;
      for (const c of controls) c.disabled = false;
      button.textContent = '動画を作る';
      state('');
      fill();
    }
  }

  function close() {
    if (url) URL.revokeObjectURL(url);
    url = null;
    $('#video-result').removeAttribute('src');
    $('#video-result').load(); // 動画のメモリを返す
    $('#video-download').removeAttribute('href');
  }

  $('#video-kind').addEventListener('change', (e) => { kind = e.target.value; fill(); });
  $('#video-make').addEventListener('click', () => { if (making) making.stop = true; else make(); });
  $('#video-close').addEventListener('click', () => $('#video-dialog').close());
  $('#video-dialog').addEventListener('close', () => { if (!$('#video-dialog').open) close(); }); // 知らせが遅れて届き、もう次の動画を開いていれば何もしない
  addEventListener('composechange', fill); // pc/compose-view.js が、合成を開いたときと値が変わったときに知らせる
  Video.supported().then((v) => { able = v; fill(); });
})();

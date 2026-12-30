// 撮影セットの画面：背景写真の読み込み、一覧、詳細（撮影情報の表示と、手で補う入力）。
// PC（pc.html）と iPhone（index.html。「背景」と呼び、メニュー名は「ドール撮影ガイド」）で使う。iPhone の画面には、ドール写真の一覧と線を引く画面への入口がない
const SetView = (() => {
  const $ = (s) => document.querySelector(s);
  const withTakes = Boolean($('#take-list')); // ドール写真を扱う画面（PC）か

  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
  };

  // 画面に出している画像の URL。表示を切り替えるときに解放する（解放しないと写真がメモリに残り続ける）
  const urls = { list: [], detail: [] };
  function release(group) { urls[group].splice(0).forEach((u) => URL.revokeObjectURL(u)); }
  function imageUrl(group, blob) {
    const u = URL.createObjectURL(blob);
    urls[group].push(u);
    return u;
  }

  // ---- 背景写真の読み込み（iPhone だけ。PC では「写真を取り込む」の画面で行う） ----

  if (!withTakes) Photo.bindPicker($('#set-file'), $('#set-import-error'), async (file) => {
    const item = await Imports.background(file, file.name);
    location.hash = Guide.ready(item) && !Shot.maybeCropped(item.width, item.height) ? `guide/${item.id}` : `set/${item.id}`; // 補うものがなければ、すぐ撮影ガイドを開く
  });

  // ---- 一覧 ----

  async function showList() {
    let list, dolls = []; // dolls：撮影セットごとのドール写真（PC）
    try {
      list = await Store.sets();
      if (withTakes) dolls = await Promise.all(list.map((s) => Store.takes(s.id)));
    } catch (e) {
      console.error(e);
      $('#set-load-error').hidden = false;
      return;
    }
    $('#set-load-error').hidden = true;
    release('list');
    $('#set-empty').hidden = list.length > 0;
    $('#set-list').replaceChildren(...list.map((s, i) => el('li', {},
      starts(s, el('a', { className: 'set', href: !withTakes && Guide.ready(s) ? `#guide/${s.id}` : `#set/${s.id}` },
        withTakes ? pairThumbs(s, dolls[i]) : thumbImage(s),
        el('span', { className: 'set-name', textContent: s.name }),
        el('span', { className: 'set-sub', textContent: withTakes ? [dolls[i].length ? `ドール写真 ${dolls[i].length} 枚` : 'ドール写真はまだです', s.weather].filter(Boolean).join('・') : s.weather ?? '' }))),
      ...(withTakes ? [] : [deleteButton(s)]))));
  }

  // 一覧の1つ分の画像（PC）：背景 ＋ ドール写真（新しい順。2枚以上なら、STACK 枚まで重ねる。残りの枚数は pc/pair-peek.js が使う）。まだのときは「ドール写真を選ぶ」の枠にし、押すとセットを開いて、選ぶ窓まで出す
  const STACK = 3;
  let pickFor = null; // 開いたら、ドール写真を選ぶ窓を出す撮影セットの id
  function pairThumbs(item, takes) {
    const plus = el('span', { textContent: '＋' });
    plus.setAttribute('aria-hidden', 'true');
    return el('span', { className: 'pair-thumbs' }, thumbImage(item), plus,
      takes.length > 1 ? stack(takes) : takes.length ? takeImage('list', takes[0]) : el('span', { className: 'pair-slot', textContent: 'ドール写真を選ぶ', onclick: () => { pickFor = item.id; } }));
  }
  function stack(takes) {
    const front = takes.slice(0, STACK), e = el('span', { className: 'pair-stack' }, ...front.map((t) => takeImage('list', t)));
    e.dataset.count = front.length;
    e.dataset.more = takes.length - front.length;
    return e;
  }
  const takeImage = (group, t) => el('img', { src: imageUrl(group, t.cutout ? t.cutout.thumb : t.thumb), alt: 'ドール写真', className: t.cutout ? 'checker' : '' });

  // 撮影ガイドへのリンクに、開くとすぐカメラが始まるか（足元を決めてあるか）を付ける。始まるときだけ、押したときにセンサーの許可を求める（js/guide-view.js）
  const starts = (item, a) => { a.toggleAttribute('data-starts', Boolean(item.spot)); return a; };

  // 一覧の画像。iPhone の Safari では、名前などを保存した直後に読んだ画像が表示できないことがあるので、少し待って読み直す
  const RETRY_MS = [200, 600, 1500];
  function thumbImage(item) {
    const img = el('img', { src: imageUrl('list', item.thumb), alt: '' });
    let tries = 0;
    img.addEventListener('error', () => {
      if (tries >= RETRY_MS.length) return;
      setTimeout(async () => {
        try {
          const again = img.isConnected && await Store.set(item.id);
          if (again && img.isConnected) img.src = imageUrl('list', again.thumb); // 待つ間に一覧を作り直していたら、何もしない
        } catch (e) { console.error(e); }
      }, RETRY_MS[tries++]);
    });
    return img;
  }

  // 一覧の写真の右上の、削除のボタン（iPhone だけ。PC では撮影セットの詳細から消す）
  function deleteButton(item) {
    const button = el('button', { type: 'button', className: 'set-remove', onclick: () => askDelete(item) });
    button.setAttribute('aria-label', `「${item.name}」を削除`);
    button.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5"/></svg>';
    return button;
  }

  // ---- 詳細 ----

  let current = null; // 表示中の撮影セット
  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号

  async function showDetail(id) {
    const ticket = ++opening, pick = pickFor === id;
    pickFor = null;
    current = null;
    release('detail');
    $('#set-body').hidden = true;
    $('#set-photo').removeAttribute('src');
    $('#set-missing').hidden = true;
    let item, blob, takes;
    try { [item, blob, takes] = await Promise.all([Store.set(id), Store.photo(id), withTakes ? Store.takes(id) : []]); } catch (e) { console.error(e); }
    if (ticket !== opening) return;
    if (!item || !blob) { $('#set-missing').hidden = false; return; }
    current = item;
    $('#set-photo').src = imageUrl('detail', blob);
    $('#set-guide').href = `#guide/${id}`;
    starts(item, $('#set-guide'));
    for (const mode of ['tilt', 'sun', 'height', 'slope']) { const a = $(`#line-${mode}`); if (a) a.href = `#line/${id}/${mode}`; }
    $('#set-name').value = item.name;
    showStatus('');
    $('#set-cropped').hidden = !Shot.maybeCropped(item.width, item.height);
    const standing = Store.standingHeight(), camera = Shot.cameraValue(item, standing);
    $('#set-camera').replaceChildren(...Shot.cameraOptions(standing).map((o) => el('option', { value: o.value, textContent: o.label, disabled: o.disabled })));
    $('#set-camera').value = camera;
    $('#set-camera-custom').hidden = camera !== 'custom';
    if ($('#set-camera-hint')) $('#set-camera-hint').hidden = standing !== null;
    $('#set-camera-cm').value = item.cameraHeight;
    $('#set-camera-error').hidden = true;
    $('#set-weather').value = item.weather ?? '';
    if (!item.weatherGuess) guessWeather(item, blob);
    if (withTakes) {
    }
    // iPhone では、天候を畳んでおく。決まっていないときだけ開いておく
    if ($('#set-weather-box')) $('#set-weather-box').open = !item.weather;
    fillManual();
    if (withTakes) showTakes(takes);
    render();
    $('#set-body').hidden = false;
    if (pick && !takes.length) $('#take-pick').click();
  }

  // 切り抜きがあれば合成へ、まだならドール写真のダイアログを開く（pc/take-view.js）。切り抜く前の写真は、マウスを合わせたときに見せる（pc/pair-peek.js）
  function takeLink(t, ...children) {
    const a = el('a', { className: 'set', href: `#${t.cutout ? 'compose' : 'take'}/${t.id}` }, ...children);
    a.dataset.before = imageUrl('detail', t.thumb);
    return a;
  }

  // ドール写真の右上の「⋯」。押すと、ドール写真のダイアログを開く（data-open-take。pc/take-view.js）
  function takeMenu(t, i) {
    const button = el('button', { type: 'button', className: 'set-remove', title: '切り抜きのやり直し・削除など' });
    button.dataset.openTake = t.id;
    button.setAttribute('aria-label', `ドール写真 ${i + 1} の切り抜き・削除など`);
    button.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3"/></svg>';
    return button;
  }

  // ドール写真の一覧（PC）。まとめての切り抜き（pc/cut-queue.js）にも知らせる
  let badges = []; // 一覧のドール写真と、合う度合いの印 { take, badge }
  function showTakes(takes) {
    badges = takes.map((take) => ({ take, badge: el('span', { className: 'badge' }) }));
    $('#take-none').hidden = takes.length > 0;
    $('#take-next').hidden = !takes.length;
    $('#take-list').replaceChildren(...badges.map(({ take: t, badge }, i) => el('li', {},
      takeLink(t,
        takeImage('detail', t),
        el('span', { className: 'set-match' }, badge),
        el('span', { className: 'set-sub', textContent: t.cutout ? '切り抜きあり' : '切り抜きはまだです' })), takeMenu(t, i))),
      // 最後の枠から、さらに加える
      ...(takes.length ? [el('li', {}, el('button', { type: 'button', className: 'pair-more', textContent: '＋ ドール写真を加える', onclick: () => $('#take-pick').click() }))] : []));
    showMatches();
    dispatchEvent(new CustomEvent('takesshown', { detail: takes }));
  }
  // 背景と合う度合い。ドール写真のダイアログの「背景との照合」と同じ計算。背景の値（補った傾きなど）を変えたときも出し直す
  function showMatches() {
    for (const { take, badge } of badges) {
      const { overall } = Take.match(current, take);
      badge.textContent = Match.LEVELS[overall];
      badge.dataset.level = overall;
    }
  }
  // 開いている間に、まとめての取り込み・切り抜きで、ドール写真が増えたり変わったりしたとき
  if (withTakes) addEventListener('takesaved', async () => {
    const id = current?.id;
    if (!id) return;
    const takes = await Store.takes(id);
    if (current?.id === id) showTakes(takes);
  });

  function leave() {
    opening++;
    current = null;
    badges = [];
    if (withTakes) $('#set-photo-dialog').close();
    release('detail');
    $('#set-photo').removeAttribute('src');
  }

  // 撮影情報と計算した値の一覧（dt と dd）。撮影ガイドの「背景の情報」でも使う
  const factList = (item) => Shot.facts(item).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v ?? '不明', className: v === null ? 'unknown' : '' })]);

  const LACK = { focal35: 'カメラの倍率', pitch: '上下の傾き', time: '撮影した日時', region: '地域', sunDirection: '太陽の方向' };

  // 計算した値の一覧と、補う入力欄の表示
  function render() {
    showGuess();
    const r = Shot.resolve(current);
    $('#set-facts').replaceChildren(...factList(current));
    for (const f of document.querySelectorAll('[data-missing]')) f.hidden = !r.missing.includes(f.dataset.missing);
    $('#set-manual').hidden = r.missing.length === 0;
    // 補う欄はドール写真の下にあって見えにくいので、足りないときは上でも知らせる（PC）
    if (withTakes) {
      const given = (v) => v !== undefined && v !== null, lack = r.missing.filter((k) => !given(current.manual[k]) && !given(current.manual[LINE[k]])); // missing は、手で補った後も入っている
      $('#set-lack').hidden = lack.length === 0;
      $('#set-lack-text').textContent = `この背景には、足りない撮影情報があります（${lack.map((k) => LACK[k]).join('・')}）。補うと、大きさや光の向きがより確かになります。`;
    }
    // 引いた線から求めた値を使っているとき
    const { tiltLine, shadowLine } = current.manual;
    $('#manual-tilt-line').hidden = !tiltLine;
    $('#manual-tilt-line').textContent = r.fromLine.tilt ? `写真の線から求めた値（${Shot.pitchText(r.pitch)}）を使っています。数値を入力すると、そちらに替わります。` : '引いた線から傾きを求められません。カメラの倍率を選ぶか、線を引き直してください。';
    $('#manual-sun-line').hidden = !shadowLine;
    $('#manual-sun-line').textContent = r.fromLine.sun ? `写真の影から求めた向き（${Shot.sunText(r.sunDirection)}）を使っています。上で選ぶと、そちらに替わります。` : '引いた線から太陽の向きを求められません。カメラの倍率と傾きを補うか、線を引き直してください。';
    if (withTakes) {
      showMatches();
    }
    // 畳んだままでも、今の天候が分かるようにする（iPhone）
    if ($('#set-weather-now')) $('#set-weather-now').textContent = current.weather ? `${current.weather}${current.weatherAuto ? '（写真から自動）' : ''}` : '選んでください';
  }

  // 保存の結果を画面の下に出す。うまくいったときは少しで消し、失敗は次の操作まで残す
  let statusTimer = null;
  function showStatus(text, failed = false) {
    const p = $('#set-saved');
    clearTimeout(statusTimer);
    p.textContent = text;
    p.classList.toggle('error', failed);
    if (text && !failed) statusTimer = setTimeout(() => { p.textContent = ''; }, 1500);
  }

  // 変更をすぐに保存する
  async function save(changes) {
    const id = current.id;
    current = { ...current, ...changes };
    render();
    try {
      await Store.updateSet(id, changes);
      if (current?.id === id) showStatus('保存しました');
    } catch (e) {
      console.error(e);
      if (current?.id === id) showStatus('保存できませんでした。端末の空き容量を確かめて、もう一度変更してください。', true);
    }
  }

  const option = (value, label) => el('option', { value, textContent: label });
  $('#set-weather').append(option('', '選んでください'), ...Shot.WEATHERS.map((w) => option(w, w)));
  $('#manual-focal35').append(option('', '選んでください'), ...Shot.ZOOMS.map((z) => option(z.value, z.label)));
  $('#manual-region').append(option('', '選んでください'), ...Shot.REGIONS.map((r) => option(r.id, r.label)));
  $('#manual-sunDirection').append(option('', '選んでください'), ...Shot.SUN_DIRECTIONS.map((d) => option(d.value, d.label)));
  if (withTakes) $('#set-lack-go').addEventListener('click', () => {
    $('#set-manual').scrollIntoView({ block: 'center' });
    $('#set-manual').querySelector('[data-missing]:not([hidden]) :is(input, select)')?.focus({ preventScroll: true });
  });
  // 背景を押すと、大きく見せる（PC）
  if (withTakes) {
    const dialog = $('#set-photo-dialog'), large = $('#set-photo-large');
    $('#set-photo-open').addEventListener('click', () => { large.src = $('#set-photo').src; dialog.showModal(); });
    $('#set-photo-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => large.removeAttribute('src'));
  }
  $('#set-name').addEventListener('change', (e) => {
    const name = e.target.value.trim().slice(0, 100);
    if (name) save({ name });
    else e.target.value = current.name;
  });
  $('#set-weather').addEventListener('change', (e) => save({ weather: e.target.value || null, weatherAuto: false }));
  $('#set-weather-use').addEventListener('click', () => { if (current?.weatherGuess) save({ weather: current.weatherGuess.weather, weatherAuto: true }); });

  // 写真から推し量った天候を出す。前の版で読み込んだ背景では、写真から推し量り直して残す
  function showGuess() {
    const g = current.weatherGuess, el = $('#set-weather-guess');
    $('#set-weather').value = current.weather ?? '';
    el.hidden = $('#set-weather-use').hidden = true;
    if (!g) return;
    const why = `（${g.reasons.join('、')}${g.sure ? '' : '。はっきりしません'}）`;
    if (current.weather === g.weather) {
      if (!current.weatherAuto) return;
      el.textContent = `写真から推し量って「${g.weather}」にしました${why}。違うときは選び直してください。雨の日は「雨」を、家の中は「室内」を選んでください（写真からは曇りと見分けられないことがあります）。`;
    } else {
      el.textContent = `写真から推し量ると「${g.weather}」です${why}。`;
      $('#set-weather-use').hidden = false;
    }
    el.hidden = false;
  }
  async function guessWeather(item, blob) {
    try {
      const [img, buffer] = await Promise.all([Photo.decode(item.thumb), blob.arrayBuffer()]);
      const info = { ...item.info, ...Exif.shooting(Exif.parse(buffer).tags) };
      const guess = Weather.estimate(info, Shot.resolve(item).sunElevation, Weather.stats(await Photo.pixels(img, 64), 64, 64));
      if (current?.id !== item.id) return;
      current = { ...current, info, weatherGuess: guess };
      showGuess();
      await Store.updateSet(item.id, { info, weatherGuess: guess });
    } catch (e) { console.error(e); }
  }
  $('#set-camera').addEventListener('change', (e) => {
    const custom = e.target.value === 'custom';
    $('#set-camera-custom').hidden = !custom;
    $('#set-camera-error').hidden = true;
    if (custom) { $('#set-camera-cm').value = current.cameraHeight; $('#set-camera-cm').focus(); } else save({ cameraHeight: Number(e.target.value), cameraChosen: true });
  });
  $('#set-camera-cm').addEventListener('change', (e) => {
    const v = Shot.parseNumber(e.target.value, Shot.CAMERA_HEIGHT_RANGE);
    $('#set-camera-error').hidden = v !== null;
    if (v !== null) { e.target.value = v; save({ cameraHeight: v, cameraChosen: true }); }
  });

  // 手で補う値
  const pad = (n) => String(n).padStart(2, '0');
  function fillManual() {
    const m = current.manual;
    $('#manual-focal35').value = m.focal35 ?? '';
    $('#manual-region').value = m.region ?? '';
    $('#manual-sunDirection').value = m.shadowLine ? '' : m.sunDirection ?? '';
    $('#manual-pitch').value = m.tiltLine || m.pitch === undefined || m.pitch === null ? '' : Math.abs(m.pitch);
    $('#manual-pitch-side').value = m.pitch > 0 ? 'up' : 'down';
    $('#manual-pitch-error').hidden = true;
    const d = m.time === undefined || m.time === null ? null : new Date(m.time);
    $('#manual-time').value = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  }
  // 数値や選択で決めたときは、前に引いた線を使うのをやめる
  const LINE = { pitch: 'tiltLine', sunDirection: 'shadowLine' };
  const saveManual = (key, value) => save({ manual: { ...current.manual, [key]: value, ...(LINE[key] && value !== null ? { [LINE[key]]: null } : {}) } });
  for (const key of ['focal35', 'sunDirection']) $(`#manual-${key}`).addEventListener('change', (e) => saveManual(key, e.target.value === '' ? null : Number(e.target.value)));
  $('#manual-region').addEventListener('change', (e) => saveManual('region', e.target.value || null));
  $('#manual-time').addEventListener('change', (e) => {
    const t = new Date(e.target.value).getTime(); // この端末の時差で読む
    saveManual('time', Number.isFinite(t) ? t : null);
  });
  function changePitch() {
    const text = $('#manual-pitch').value.trim(), v = Shot.parseNumber(text, [0, 90]);
    $('#manual-pitch-error').hidden = !text || v !== null;
    if (!text) saveManual('pitch', null);
    else if (v !== null) saveManual('pitch', $('#manual-pitch-side').value === 'down' && v ? -v : v);
  }
  $('#manual-pitch').addEventListener('change', changePitch);
  $('#manual-pitch-side').addEventListener('change', changePitch);

  // 削除（PC は詳細から、iPhone は一覧から）
  let removing = null; // 消すかを確かめている撮影セット
  function askDelete(item) {
    removing = item;
    $('#set-delete-text').textContent = `「${item.name}」${withTakes ? 'と、読み込んだ背景写真・ドール写真' : ''}を消します。元に戻せません（写真アプリの写真は消えません）。`;
    $('#set-delete-dialog').showModal();
  }
  $('#set-delete')?.addEventListener('click', () => askDelete(current));
  $('#set-delete-cancel').addEventListener('click', () => $('#set-delete-dialog').close());
  $('#set-delete-ok').addEventListener('click', async () => {
    const id = removing?.id, inList = !current;
    removing = null; // 続けて押しても、重ねて行わない
    $('#set-delete-dialog').close();
    if (!id) return;
    if (inList) $('#set-import-error').hidden = true;
    try {
      await Store.deleteSet(id);
      if (inList) await showList();
      else location.hash = 'sets';
    } catch (e) {
      console.error(e);
      const text = '削除できませんでした。もう一度試してください。';
      if (inList) { $('#set-import-error').textContent = text; $('#set-import-error').hidden = false; }
      else showStatus(text, true);
    }
  });

  return { showList, showDetail, leave, factList };
})();

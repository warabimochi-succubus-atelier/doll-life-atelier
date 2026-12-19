// PC のアプリの画面：受け取った写真の一覧、組み合わせの候補、撮影セットへの取り込み、完成画像の送り出し
(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return e;
  };
  for (const e of document.querySelectorAll('[data-app-name]')) e.textContent = APP_INFO.name;

  const LEVEL = { ok: 'よく合う', fix: '少しずれる', retake: '合わない', unknown: '比べられない' };
  const MATCH_TEXT = { ok: 'このままでよい', fix: '補正できる・構図によっては使える', retake: '撮り直し推奨', unknown: '比べられない' };

  // received：受け取った写真（背景とドール写真。切り抜きはドール写真の cutout に付ける）。sets：取り込んだ撮影セット
  // 1枚の写真：{ key, kind（background / doll / set）, name, info, width, height, manual, blob, url, cutout（{ name, blob, url }）, set, received }
  let received = [], sets = [], online = false, busy = false;
  let pick = { background: null, doll: null }, focus = null; // 選んだ写真の key。focus：最後に選んだほう（もう一方の一覧を合う順に並べる）
  let done = null; // 取り込んだ結果の知らせ：{ text, href }
  const urls = [];
  const url = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

  function shooting(buffer) {
    try { return Exif.shooting(Exif.parse(buffer).tags); } catch (e) { console.error(e); return {}; }
  }
  // 正しい向きでの画素数（撮影情報から。分からなければ null）
  function size(info) {
    if (!(info.pixelWidth > 0 && info.pixelHeight > 0)) return { width: null, height: null };
    return Camera.uprightSize(info.pixelWidth, info.pixelHeight, info.orientation);
  }
  const shows = (type) => type === 'image/jpeg' || type === 'image/png'; // HEIC は Chrome・Edge で表示できない

  async function readPhoto(p) {
    const blob = await Receive.file(p.name);
    const info = shooting(await blob.arrayBuffer());
    return { key: `r:${p.name}`, kind: p.kind, name: p.name, info, ...size(info), manual: {}, blob, url: shows(p.type) ? url(blob) : null, received: p.received, cutout: null };
  }

  async function load() {
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    $('#received-error').hidden = true;
    $('#server-state').textContent = '受け取りサーバーを確かめています…';
    try {
      sets = (await Store.sets()).map((s) => ({ key: `s:${s.id}`, kind: 'set', name: s.name, info: s.info, width: s.width, height: s.height, manual: s.manual || {}, set: s, url: s.thumb ? url(s.thumb) : null }));
    } catch (e) {
      console.error(e);
      sets = [];
      showError('取り込んだ撮影セットを読み込めませんでした。');
    }
    try {
      const { photos, folder } = await Receive.list();
      const list = await Promise.all(photos.filter((p) => p.kind !== 'cutout').map(readPhoto));
      for (const c of photos.filter((p) => p.kind === 'cutout')) {
        const doll = list.find((p) => p.name === c.pair);
        if (doll) { const blob = await Receive.file(c.name); doll.cutout = { name: c.name, blob, url: url(blob) }; }
      }
      received = list;
      online = true;
      $('#server-state').textContent = `受け取りサーバーにつながっています。置き場所：${folder}`;
    } catch (e) {
      if (!e.offline) console.error(e); // 受け取りサーバーを起動していないのは、ふつうのこと
      received = [];
      online = false;
      $('#server-state').textContent = '';
      if (!e.offline) showError(e.userMessage || '受け取った写真を読み込めませんでした。');
    }
    $('#server-help').hidden = online;
    // 消えた写真の選択は外す
    for (const k of ['background', 'doll']) if (pick[k] && !find(pick[k])) pick[k] = null;
    render();
  }

  const find = (key) => [...received, ...sets].find((p) => p.key === key) || null;
  function showError(text) {
    $('#received-error').textContent = text;
    $('#received-error').hidden = false;
  }

  // ---- 一覧 ----

  const when = (t) => (Number.isFinite(t) ? new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '撮影日時なし');
  function facts(p) {
    const r = Shot.resolve({ manual: {}, ...p });
    const portrait = Pairing.portrait(p);
    return [
      portrait === null ? null : portrait ? '縦' : '横',
      r.focal35 ? Match.zoomLabel(r.focal35) : '倍率なし',
      Number.isFinite(r.pitch) ? `上下 ${r.pitch.toFixed(1)}°` : '傾きなし',
      Number.isFinite(r.roll) ? `左右 ${r.roll.toFixed(1)}°` : null,
    ].filter(Boolean).join('・');
  }

  // row：Pairing.rank の結果（合う順に並べたとき）。role：row の photo から見た相手（background / doll）
  function card(p, row = null, group = 0) {
    const selected = pick[p.kind === 'set' ? 'background' : p.kind] === p.key;
    const b = el('button', { type: 'button', className: 'pc-photo' });
    b.setAttribute('aria-pressed', String(selected));
    b.append(...[
      p.url ? el('img', { src: p.url, alt: '', loading: 'lazy' }) : el('span', { className: 'pc-noimg', textContent: 'HEIC は PC で表示できません' }),
      el('span', { className: 'pc-photo-text' },
        el('span', { className: 'pc-photo-name', textContent: p.kind === 'set' ? p.name : when(p.info.time) }),
        el('span', { className: 'pc-photo-facts', textContent: facts(p) }),
        p.cutout ? el('span', { className: 'pc-photo-facts', textContent: '切り抜きあり' }) : null,
        group > 1 ? el('span', { className: 'pc-photo-facts', textContent: `続けて撮った ${group} 枚の1枚` }) : null,
        row ? badges(row, p.kind === 'doll' ? 'doll' : 'background') : null),
      p.cutout?.url ? el('img', { src: p.cutout.url, alt: '切り抜き', className: 'pc-cut', loading: 'lazy' }) : null,
    ].filter(Boolean));
    b.addEventListener('click', () => choose(p));
    return el('li', {}, b);
  }

  function badges(row, kind) {
    const out = el('span', { className: 'pc-badges' }, el('span', { className: `pc-badge ${row.overall}`, textContent: LEVEL[row.overall] }));
    if (row.turned) out.append(el('span', { className: 'pc-badge retake', textContent: '持ち方が違う' }));
    if (row.early) out.append(el('span', { className: 'pc-badge fix', textContent: kind === 'doll' ? '背景より前に撮った' : 'ドールより後に撮った' }));
    if (row.missing && row.overall !== 'unknown') out.append(el('span', { className: 'pc-badge unknown', textContent: '一部比べられない' }));
    return out;
  }

  function render() {
    const bgs = received.filter((p) => p.kind === 'background'), dolls = received.filter((p) => p.kind === 'doll');
    const bg = find(pick.background), doll = find(pick.doll);
    $('#columns').hidden = false;
    $('#delete-all').disabled = !online || received.length === 0 || busy;

    // 背景：ドール写真を選んだら、合う順に並べる
    const byDoll = focus === 'doll' && doll;
    const rankBg = (list) => (byDoll ? Pairing.rank(doll, list, { role: 'doll' }).map((r) => card(r.photo, r)) : list.map((p) => card(p)));
    $('#bg-list').replaceChildren(...rankBg(bgs));
    $('#set-list').replaceChildren(...rankBg(sets));
    $('#bg-empty').hidden = bgs.length > 0 || !online;
    $('#set-empty').hidden = sets.length > 0;
    $('#bg-order').textContent = byDoll ? `選んだドール写真（${when(doll.info.time)}）に合う順` : '';

    // ドール写真：背景を選んだら合う順に、選んでいなければ続けて撮ったまとまりごとに並べる
    const groups = Pairing.groups(dolls), groupOf = new Map(groups.flatMap((g) => g.map((p) => [p.key, g.length])));
    const byBg = focus === 'background' && bg;
    $('#doll-list').replaceChildren(...(byBg
      ? Pairing.rank(bg, dolls, { role: 'background' }).map((r) => card(r.photo, r, groupOf.get(r.photo.key)))
      : groups.flatMap((g) => g.map((p) => card(p, null, g.length)))));
    $('#doll-empty').hidden = dolls.length > 0 || !online;
    $('#doll-order').textContent = byBg ? `選んだ背景（${bg.kind === 'set' ? bg.name : when(bg.info.time)}）に合う順` : dolls.length ? '撮った順（続けて撮った写真をまとめています）' : '';

    renderPanel(bg, doll);
  }

  function renderPanel(bg, doll) {
    const parts = [];
    if (done) parts.push(el('div', { className: 'pc-done', role: 'status' }, el('p', { textContent: done.text }), done.href ? el('a', { className: 'btn btn-small', href: done.href, target: '_blank', rel: 'noopener', textContent: '開く' }) : null));
    if (!bg && !doll) {
      parts.push(el('p', { className: 'hint', textContent: '背景かドール写真を選ぶと、もう一方の一覧を、傾きと倍率が合う順に並べます。' }));
    }
    if (bg) parts.push(summary('背景', bg));
    if (doll) parts.push(summary('ドール写真', doll));
    if (bg && doll) {
      const c = Pairing.compare(bg, doll);
      parts.push(el('ul', { className: 'pc-match' }, ...c.items.map((x) => el('li', { className: x.level }, el('span', { className: `pc-badge ${x.level}`, textContent: MATCH_TEXT[x.level] }), ` ${x.message}`))));
      if (c.turned) parts.push(el('p', { className: 'error', textContent: '持ち方（縦・横）が違います。' }));
    }
    const actions = el('div', { className: 'pc-actions' });
    if (bg && doll) {
      actions.append(button(bg.kind === 'set' ? `撮影セット「${bg.name}」に加える` : '背景を撮影セットにして、ドール写真を加える', 'btn-primary', () => importPair(bg, doll)));
    } else if (bg && bg.kind === 'background') {
      actions.append(button('撮影セットとして取り込む', 'btn-primary', () => importPair(bg, null)));
    } else if (doll) {
      parts.push(el('p', { className: 'hint', textContent: '加える撮影セットか、背景を選んでください。' }));
    }
    if (bg?.kind === 'set') actions.append(el('a', { className: 'btn', href: `index.html#set/${bg.set.id}`, target: '_blank', rel: 'noopener', textContent: '撮影セットを開く' }));
    for (const p of [bg, doll]) if (p && p.kind !== 'set') actions.append(button(`${p.kind === 'doll' ? 'ドール写真' : '背景'}を消す`, 'btn-danger', () => removeOne(p)));
    if (actions.childElementCount) parts.push(actions);
    $('#panel').replaceChildren(...parts);
  }

  function summary(title, p) {
    return el('div', { className: 'pc-summary' },
      el('h4', { textContent: `${title}${p.kind === 'set' ? `（撮影セット「${p.name}」）` : ''}` }),
      p.url ? el('img', { src: p.url, alt: '' }) : null,
      el('p', { className: 'hint', textContent: `${when(p.info.time)}・${facts(p)}${p.cutout ? '・切り抜きあり' : ''}` }));
  }

  function button(text, cls, action) {
    const b = el('button', { type: 'button', className: `btn ${cls}`, textContent: text, disabled: busy });
    b.addEventListener('click', action);
    return b;
  }

  function choose(p) {
    const k = p.kind === 'set' ? 'background' : p.kind;
    pick[k] = pick[k] === p.key ? null : p.key;
    focus = pick[k] ? k : pick.background ? 'background' : pick.doll ? 'doll' : null;
    done = null;
    render();
  }

  // ---- 取り込みと、消すこと ----

  // 取り込んで保存できたら、受け取りサーバーから消す（保存に失敗したら消さない）
  async function importPair(bg, doll) {
    if (busy) return;
    busy = true;
    done = { text: '取り込んでいます…' };
    render();
    const leftover = [];
    const forget = async (name) => { try { await Receive.remove(name); } catch (e) { console.error(e); leftover.push(name); } };
    try {
      let set = bg.set;
      if (!set) {
        set = await Imports.background(bg.blob, bg.name);
        await forget(bg.name);
        pick.background = `s:${set.id}`;
      }
      let take = null, note = '';
      if (doll) {
        take = await Imports.take(set.id, doll.blob);
        if (doll.cutout) {
          try { await Imports.cutout(take.id, doll.cutout.blob); } catch (e) { console.error(e); note = `切り抜きは取り込めませんでした（${e.userMessage || e.message}）。撮影セットの画面で選び直してください。`; }
        }
        await forget(doll.name); // 組の切り抜きも一緒に消える
        pick.doll = null;
      }
      const text = doll ? `撮影セット「${set.name}」にドール写真を加えました。` : `撮影セット「${set.name}」を作りました。`;
      done = { text: [text, note, leftover.length ? `受け取りサーバーから消せなかった写真があります（${leftover.join('、')}）。一覧から消してください。` : ''].filter(Boolean).join(''), href: take ? `index.html#take/${take.id}` : `index.html#set/${set.id}` };
      focus = pick.background ? 'background' : null;
    } catch (e) {
      console.error(e);
      done = { text: e.userMessage || '取り込めませんでした。' };
    } finally {
      busy = false;
    }
    await load();
  }

  function confirmDelete(text) {
    const d = $('#confirm');
    $('#confirm-text').textContent = text;
    d.returnValue = '';
    d.showModal();
    return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
  }

  async function removeOne(p) {
    const extra = p.cutout ? '組の切り抜きも消します。' : '';
    if (!(await confirmDelete(`受け取った${p.kind === 'doll' ? 'ドール写真' : '背景'}（${when(p.info.time)}）を消します。${extra}元に戻せません（ゴミ箱には入りません）。iPhone の写真アプリの写真は残ります。`))) return;
    try { await Receive.remove(p.name); done = null; } catch (e) { console.error(e); showError(e.userMessage || '消せませんでした。'); }
    await load();
  }

  $('#delete-all').addEventListener('click', async () => {
    if (!(await confirmDelete(`受け取った写真をすべて（${received.length} 枚と、組の切り抜き）消します。元に戻せません（ゴミ箱には入りません）。iPhone の写真アプリの写真は残ります。`))) return;
    try { await Receive.removeAll(); done = null; } catch (e) { console.error(e); showError(e.userMessage || '消せませんでした。'); }
    await load();
  });
  $('#reload').addEventListener('click', () => { load(); loadOutbox(); });

  // ---- 送り出し ----

  async function loadOutbox() {
    let list = [];
    try { list = await Receive.outbox(); } catch (e) { if (!e.offline) console.error(e); }
    $('#outbox-list').replaceChildren(...list.map((o) => {
      const del = el('button', { type: 'button', className: 'btn btn-small btn-danger', textContent: '消す' });
      del.addEventListener('click', async () => {
        try { await Receive.removeOutbox(o.name); } catch (e) { showOutboxError(e); }
        loadOutbox();
      });
      return el('li', {}, el('span', { className: 'grow', textContent: `${o.name}（${(o.bytes / 1048576).toFixed(1)} MB）` }), del);
    }));
    $('#outbox-empty').hidden = list.length > 0 || !online;
  }
  function showOutboxError(e) {
    console.error(e);
    $('#outbox-error').textContent = e.userMessage || '送り出せませんでした。';
    $('#outbox-error').hidden = false;
  }

  $('#outbox-file').addEventListener('change', async (e) => {
    const input = e.target, files = [...input.files];
    $('#outbox-error').hidden = true;
    for (const f of files) {
      try { await Receive.send(f); } catch (err) { showOutboxError(Object.assign(err, { userMessage: `${f.name}：${err.userMessage || '送り出せませんでした。'}` })); }
    }
    input.value = '';
    loadOutbox();
  });

  load().then(loadOutbox);
})();

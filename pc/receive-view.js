// PC のアプリの「受け取った写真」の画面：受け取った写真の一覧、組み合わせの候補、撮影セットへの取り込み、完成画像の送り出し
const ReceiveView = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return e;
  };

  const LEVEL = { ok: 'よく合う', fix: '少しずれる', retake: '合わない', unknown: '比べられない' };
  const MATCH_TEXT = { ok: 'このままでよい', fix: '補正できる・構図によっては使える', retake: '撮り直し推奨', unknown: '比べられない' };

  // received：受け取った写真（背景とドール写真。切り抜きはドール写真の cutout に付ける）。sets：取り込んだ撮影セット
  // 1枚の写真：{ key, kind（background / doll / set）, name, info, width, height, manual, blob, url, cutout（{ name, blob, url }）, set, received }
  let received = [], sets = [], online = false, busy = false;
  let pick = { background: null, doll: null }; // 選んだ写真の key
  // 基準（doll：ドール写真から合う背景を探す / background：背景から合うドール写真を探す）。基準でないほうの一覧を合う順に並べる
  const BASE_KEY = 'doa.pc.base';
  let base = localStorage.getItem(BASE_KEY) === 'background' ? 'background' : 'doll';
  const other = (k) => (k === 'doll' ? 'background' : 'doll');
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

  // 一覧に出す縮小画像。元の写真（数 MB）をそのまま並べると、選ぶたびの描き直しが遅くなる
  async function small(blob, type, max) {
    try { return url(await Photo.thumbnail(await Photo.decode(blob), type, max)); } catch (e) { console.error(e); return null; }
  }

  async function readPhoto(p) {
    const blob = await Receive.file(p.name);
    const info = shooting(await blob.arrayBuffer());
    return { key: `r:${p.name}`, kind: p.kind, name: p.name, info, ...size(info), manual: {}, blob, url: shows(p.type) ? await small(blob, 'image/jpeg') : null, received: p.received, cutout: null };
  }

  // 同時に count 件ずつ処理する（大きな写真を一度に全部ひらくと、メモリを使いすぎる）
  async function inTurn(items, count, work, progress) {
    const out = new Array(items.length);
    let next = 0, finished = 0;
    await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
        progress(++finished, items.length);
      }
    }));
    return out;
  }

  // PC のアプリ（Electron）では、受け取りをアプリが動かす。アドレスと番号は、アプリの受け取りの窓に出す
  if (window.doaNative?.showReceive) {
    $('#show-receive').hidden = false;
    $('#show-receive').addEventListener('click', () => window.doaNative.showReceive());
    for (const e of document.querySelectorAll('#server-help [data-in]')) e.hidden = e.dataset.in !== 'app';
  }

  // 読み込みの進み具合。開いてすぐ（まだ一覧がない）は、一覧の場所に動く印と棒を出す。2回目からは1行だけ。part：0〜1（まだ分からなければ null）
  function progress(text, part = null) {
    const first = $('#columns').hidden;
    $('#received-loading').hidden = !first;
    $('#server-state').textContent = first ? '' : text;
    $('#received-loading-text').textContent = text;
    $('#received-progress').hidden = part === null;
    if (part !== null) $('#received-progress').value = part;
  }

  async function load() {
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    cards.clear();
    bigs.clear();
    $('#received-error').hidden = true;
    $('#reload').disabled = true;
    progress('受け取った写真を確かめています…');
    await readSets();
    try {
      const { photos, folder } = await Receive.list();
      const reading = (n, all) => progress(`受け取った写真を読み込んでいます…（${n} / ${all}）`, n / all);
      const main = photos.filter((p) => p.kind !== 'cutout');
      if (main.length) reading(0, main.length);
      const list = await inTurn(main, 3, readPhoto, reading);
      for (const c of photos.filter((p) => p.kind === 'cutout')) {
        const doll = list.find((p) => p.name === c.pair);
        if (doll) { const blob = await Receive.file(c.name); doll.cutout = { name: c.name, blob, url: await small(blob, 'image/png', 240) }; }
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
    $('#received-loading').hidden = true;
    $('#reload').disabled = false;
    $('#server-help').hidden = online;
    // 消えた写真の選択は外す
    for (const k of ['background', 'doll']) if (pick[k] && !find(pick[k])) pick[k] = null;
    render();
  }

  // 取り込んだ撮影セット（ほかの画面で名前を変えたり消したりするので、この画面を開くたびに読み直す）
  const setUrls = [];
  async function readSets() {
    setUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    for (const k of [...cards.keys()]) if (k.startsWith('s:')) cards.delete(k);
    for (const k of [...bigs.keys()]) if (k.startsWith('s:')) bigs.delete(k);
    try {
      sets = (await Store.sets()).map((s) => {
        const u = s.thumb ? URL.createObjectURL(s.thumb) : null;
        if (u) setUrls.push(u);
        return { key: `s:${s.id}`, kind: 'set', name: s.name, info: s.info, width: s.width, height: s.height, manual: s.manual || {}, set: s, url: u };
      });
    } catch (e) {
      console.error(e);
      sets = [];
      showError('取り込んだ撮影セットを読み込めませんでした。');
    }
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

  // 写真のカードは一度作ったら使い回す（作り直すと画像を描き直すので、選ぶたびに遅くなる）。load で作り直す
  const cards = new Map(); // key → { li, button, extra }
  // row：Pairing.rank の結果（合う順に並べたとき）。role：row の photo から見た相手（background / doll）
  function card(p, row = null, group = 0) {
    let c = cards.get(p.key);
    if (!c) {
      const button = el('button', { type: 'button', className: 'pc-photo' }), extra = el('span', { className: 'pc-photo-extra' });
      button.append(...[
        p.url ? el('img', { src: p.url, alt: '' }) : el('span', { className: 'pc-noimg', textContent: 'HEIC は PC で表示できません' }),
        el('span', { className: 'pc-photo-text' },
          el('span', { className: 'pc-photo-name', textContent: p.kind === 'set' ? p.name : when(p.info.time) }),
          el('span', { className: 'pc-photo-facts', textContent: facts(p) }),
          p.cutout ? el('span', { className: 'pc-photo-facts', textContent: '切り抜きあり' }) : null,
          extra),
        p.cutout?.url ? el('img', { src: p.cutout.url, alt: '切り抜き', className: 'pc-cut' }) : null,
      ].filter(Boolean));
      button.addEventListener('click', () => choose(p));
      c = { li: el('li', {}, button), button, extra };
      cards.set(p.key, c);
    }
    c.button.setAttribute('aria-pressed', String(pick[p.kind === 'set' ? 'background' : p.kind] === p.key));
    c.extra.replaceChildren(...[
      group > 1 ? el('span', { className: 'pc-photo-facts', textContent: `続けて撮った ${group} 枚の1枚` }) : null,
      row ? badges(row, p.kind === 'doll' ? 'doll' : 'background') : null,
    ].filter(Boolean));
    return c.li;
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
    $('#base-choice').hidden = false;
    $('#columns').dataset.base = base;
    for (const b of document.querySelectorAll('button[data-base]')) b.setAttribute('aria-pressed', String(b.dataset.base === base));
    $('#delete-all').disabled = !online || received.length === 0 || busy;
    const basePick = base === 'doll' ? doll : bg;
    const step = (id, k) => {
      const e = $(id);
      e.textContent = k === base ? '1 基準を選ぶ' : '2 合う順の候補から選ぶ';
      e.classList.toggle('base', k === base);
      e.closest('.pc-col').classList.toggle('waiting', k !== base && !basePick);
    };
    step('#bg-step', 'background');
    step('#doll-step', 'doll');

    // 背景：基準がドール写真で、それを選んだら合う順に並べる
    const byDoll = base === 'doll' && doll;
    const rankBg = (list) => (byDoll ? Pairing.rank(doll, list, { role: 'doll' }).map((r) => card(r.photo, r)) : list.map((p) => card(p)));
    $('#bg-list').replaceChildren(...rankBg(bgs));
    $('#pc-set-list').replaceChildren(...rankBg(sets));
    $('#bg-empty').hidden = bgs.length > 0 || !online;
    $('#pc-set-empty').hidden = sets.length > 0;
    $('#bg-order').textContent = byDoll ? `選んだドール写真（${when(doll.info.time)}）に合う順` : base === 'doll' ? '左でドール写真を選ぶと、合う順に並べます' : '';

    // ドール写真：背景を選んだら合う順に、選んでいなければ続けて撮ったまとまりごとに並べる
    const groups = Pairing.groups(dolls), groupOf = new Map(groups.flatMap((g) => g.map((p) => [p.key, g.length])));
    const byBg = base === 'background' && bg;
    $('#pc-doll-list').replaceChildren(...(byBg
      ? Pairing.rank(bg, dolls, { role: 'background' }).map((r) => card(r.photo, r, groupOf.get(r.photo.key)))
      : groups.flatMap((g) => g.map((p) => card(p, null, g.length)))));
    $('#pc-doll-empty').hidden = dolls.length > 0 || !online;
    $('#doll-order').textContent = byBg ? `選んだ背景（${bg.kind === 'set' ? bg.name : when(bg.info.time)}）に合う順` : base === 'background' ? '左で背景か撮影セットを選ぶと、合う順に並べます' : dolls.length ? '撮った順（続けて撮った写真をまとめています）' : '';

    renderPanel(bg, doll);
  }

  function renderPanel(bg, doll) {
    const parts = [];
    if (done) parts.push(el('div', { className: 'pc-done', role: 'status' }, el('p', { textContent: done.text }), done.href ? el('a', { className: 'btn btn-small', href: done.href, textContent: '開く' }) : null));
    if (!bg && !doll) {
      parts.push(el('p', { className: 'hint', textContent: base === 'doll' ? 'まず左の列でドール写真を選んでください。真ん中の列に、傾きと倍率が合う順に背景が並びます。' : 'まず左の列で背景か撮影セットを選んでください。真ん中の列に、傾きと倍率が合う順にドール写真が並びます。' }));
    }
    const order = base === 'doll' ? [['ドール写真', doll, 'doll'], ['背景', bg, 'background']] : [['背景', bg, 'background'], ['ドール写真', doll, 'doll']];
    for (const [title, p, k] of order) if (p) parts.push(summary(title, p, k === base));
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
    if (bg?.kind === 'set') actions.append(el('a', { className: 'btn', href: `#set/${bg.set.id}`, textContent: '撮影セットを開く' }));
    for (const p of [bg, doll]) if (p && p.kind !== 'set') actions.append(button(`${p.kind === 'doll' ? 'ドール写真' : '背景'}を消す`, 'btn-danger', () => removeOne(p)));
    if (actions.childElementCount) parts.push(actions);
    $('#panel').replaceChildren(...parts);
  }

  // 選んだ組の大きめの画像も使い回す
  const bigs = new Map(); // key → img
  function big(p) {
    if (!p.url) return null;
    if (!bigs.has(p.key)) bigs.set(p.key, el('img', { src: p.url, alt: '' }));
    return bigs.get(p.key);
  }

  function summary(title, p, isBase) {
    return el('div', { className: 'pc-summary' },
      el('h4', {}, el('span', { className: `pc-role${isBase ? ' base' : ''}`, textContent: isBase ? '基準' : '候補' }), `${title}${p.kind === 'set' ? `（撮影セット「${p.name}」）` : ''}`),
      big(p),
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
    if (k === base && !pick[k]) pick[other(base)] = null; // 基準を外したら、候補の選択も外す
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
        take = await Imports.take(set.id, doll.blob, true);
        if (doll.cutout) {
          try { await Imports.cutout(take.id, doll.cutout.blob); } catch (e) { console.error(e); note = `切り抜きは取り込めませんでした（${e.userMessage || e.message}）。撮影セットの画面で選び直してください。`; }
        }
        await forget(doll.name); // 組の切り抜きも一緒に消える
        pick.doll = null;
        if (base === 'doll') pick.background = null; // 基準のドール写真を取り込んだので、候補の選択も外す
      }
      const text = doll ? `撮影セット「${set.name}」にドール写真を加えました。` : `撮影セット「${set.name}」を作りました。`;
      done = { text: [text, note, leftover.length ? `受け取りサーバーから消せなかった写真があります（${leftover.join('、')}）。一覧から消してください。` : ''].filter(Boolean).join(''), href: take ? `#take/${take.id}` : `#set/${set.id}` };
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
  for (const b of document.querySelectorAll('button[data-base]')) {
    b.addEventListener('click', () => {
      if (base === b.dataset.base) return;
      base = b.dataset.base;
      localStorage.setItem(BASE_KEY, base);
      pick[other(base)] = null; // 前の候補は、新しい基準の合う順で選び直す
      done = null;
      render();
    });
  }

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

  // 画面を開いたとき。初めは受け取った写真を読み、2回目からは撮影セットだけを読み直す（写真は「読み直す」で）
  let loaded = false;
  async function show() {
    if (!loaded) {
      loaded = true;
      await load();
      loadOutbox();
      return;
    }
    await readSets();
    for (const k of ['background', 'doll']) if (pick[k] && !find(pick[k])) pick[k] = null;
    render();
  }

  return { show };
})();

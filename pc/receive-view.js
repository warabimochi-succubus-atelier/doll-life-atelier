// PC のアプリの「写真を取り込む」の画面：受け取った写真と、PC のファイルから加えた写真の一覧、組み合わせの候補、撮影セットへの取り込み、撮影セットの画面でドール写真を選ぶ窓、完成画像の送り出し
const ReceiveView = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return e;
  };

  const LEVEL = { ok: 'よく合う', fix: '少しずれる', retake: '合わない', unknown: '比べられない' };
  const MATCH_TEXT = { ok: 'このままでよい', fix: '補正できる・構図によっては使える', retake: '撮り直し推奨', unknown: '比べられない' };

  // received：受け取った写真（背景とドール写真。切り抜きはドール写真の cutout に付ける）。sets・takes：撮影セットと、保存したドール写真（一覧には出さない。写真をどの撮影セットに取り込んだかを探す）
  // files：PC のファイルから加えた写真。一覧に出すだけで、写しは作らない（取り込むと撮影セットに保存する）。元のファイルは変えも消しもしない
  // 1枚の写真：{ key, kind（background / doll）, name, info, width, height, manual, blob, url, cutout（{ name, blob, url }）, set（背景を取り込んだ撮影セット。まだなら null）, inSets（ドール写真を加えた撮影セット）, received, file（PC のファイル） }
  let received = [], files = [], sets = [], takes = [], online = false, busy = false;
  let pick = { background: null, doll: null }; // 選んだ写真の key
  // 基準（doll：ドール写真から合う背景を探す / background：背景から合うドール写真を探す）。基準でないほうの一覧を合う順に並べる
  const BASE_KEY = 'doa.pc.base';
  let base = localStorage.getItem(BASE_KEY) === 'background' ? 'background' : 'doll';
  const other = (k) => (k === 'doll' ? 'background' : 'doll');
  let also = new Set(); // 一緒に取り込むドール写真の key（pick.doll のほか）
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

  // ---- PC のファイルから加える ----

  let nextFile = 1, adding = Promise.resolve();
  // 続けて加えたときは、前の読み込みが終わってから読む（同じファイルを2回加えないため）
  const addFiles = (...args) => { adding = adding.then(() => readFiles(...args)).catch((e) => console.error(e)); return adding; };
  // input：ファイルを選ぶ欄。そのボタンと、`#${id}-error` に様子を出す
  async function readFiles(kind, picked, input) {
    const list = Receive.newFiles(files, kind, picked);
    if (!list.length) return;
    const error = $(`${input}-error`), label = $(input).closest('label'), text = label.querySelector('span'), before = text.textContent;
    const failed = [];
    error.hidden = true;
    label.classList.add('busy');
    text.textContent = '読み込み中…';
    const read = await inTurn(list, 3, async (file) => {
      try {
        if (Receive.isHeic(file)) throw Photo.fail('HEIC の写真は PC で開けません。JPEG にするか、iPhone の「送る・受け取る」で送ってください（JPEG に変わって届きます）。');
        const { info, width, height, img } = await Photo.read(file);
        return { key: `f:${nextFile++}`, kind, name: file.name, info, width, height, manual: {}, blob: file, file, url: URL.createObjectURL(await Photo.thumbnail(img)), cutout: null };
      } catch (e) {
        if (!e.userMessage) console.error(e);
        failed.push(`${file.name}：${e.userMessage || '写真を読み込めませんでした。'}`);
        return null;
      }
    }, () => {});
    label.classList.remove('busy');
    text.textContent = before;
    error.textContent = failed.join('\n');
    error.hidden = !failed.length;
    files.push(...read.filter(Boolean));
    linkSets();
    if (!busy) done = null;
    render();
  }
  // 一覧から外す。PC のファイルはそのまま残る
  function dropFile(p) {
    files = files.filter((x) => x !== p);
    cards.delete(p.key);
    bigs.delete(p.key);
    if (p.url) URL.revokeObjectURL(p.url);
  }
  // エクスプローラーからのドラッグ。列の外に落としたときに、ブラウザが写真を開いてこの画面から離れないようにもする
  const dragged = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  for (const [kind, id, col] of [['background', '#bg-file', '.pc-col-bg'], ['doll', '#doll-file', '.pc-col-doll'], ['doll', '#pick-file', '#pick-dialog']]) {
    $(id).addEventListener('change', (e) => { const list = [...e.target.files]; e.target.value = ''; addFiles(kind, list, id); });
    const box = $(col);
    box.addEventListener('dragover', (e) => { if (dragged(e)) { e.preventDefault(); box.classList.add('dropping'); } });
    box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('dropping'); });
    box.addEventListener('drop', (e) => { box.classList.remove('dropping'); if (dragged(e)) { e.preventDefault(); addFiles(kind, [...e.dataTransfer.files], id); } });
  }
  addEventListener('dragover', (e) => { if (dragged(e) && !e.defaultPrevented && !e.target.closest?.('input[type=file]')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
  addEventListener('drop', (e) => { if (dragged(e) && !e.target.closest?.('input[type=file]')) e.preventDefault(); });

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
    $('#pick-state').textContent = text;
  }

  // 組の切り抜きを、ドール写真に付ける
  async function addCutout(doll, c) {
    const blob = await Receive.file(c.name);
    doll.cutout = { name: c.name, blob, url: await small(blob, 'image/png', 240) };
  }

  // 受け取った写真の一覧を変える処理（読み直す・取り込む・消す）が始まるたびに増やす。その前に読んだ一覧で、消した写真を戻さないため
  let epoch = 0, loading = false;

  async function load() {
    epoch++;
    loading = true;
    try { await loadAll(); } finally { loading = false; }
  }

  async function loadAll() {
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
        if (doll) await addCutout(doll, c);
      }
      received = list;
      online = true;
      $('#server-state').textContent = `iPhone から写真を受け取れます。届いた写真は、自動でここに並びます。置き場所：${folder}`;
    } catch (e) {
      if (!e.offline) console.error(e); // 受け取りサーバーを起動していないのは、ふつうのこと
      received = [];
      online = false;
      $('#server-state').textContent = '';
      if (!e.offline) showError(e.userMessage || '受け取った写真を読み込めませんでした。');
    }
    linkSets();
    $('#pick-state').textContent = '';
    $('#received-loading').hidden = true;
    $('#reload').disabled = false;
    $('#server-help').hidden = online;
    dropMissing();
    render();
  }

  // 自動で確かめる：iPhone から届いた写真だけを読んで加える。選んでいる写真と、もう読んだ写真はそのまま
  let checking = false;
  async function refresh() {
    if (!loaded || loading || busy || checking || document.hidden || ($('#received-title').closest('.view').hidden && !$('#pick-dialog').open)) return;
    checking = true;
    const mine = epoch, stale = () => mine !== epoch || busy;
    try {
      const { photos } = await Receive.list();
      if (stale()) return;
      if (!online) { await load(); loadOutbox(); return; } // あとから受け取りが始まった
      loadOutbox();
      const d = Receive.changes(received.map((p) => ({ name: p.name, cutout: p.cutout?.name ?? null })), photos);
      if (!d.added.length && !d.gone.length && !d.cutouts.length) return;
      const list = await inTurn(d.added, 3, readPhoto, () => {});
      const dolls = new Map([...received, ...list].map((p) => [p.name, p])), cuts = [];
      for (const c of photos.filter((p) => p.kind === 'cutout')) {
        const doll = dolls.get(c.pair);
        if (doll && doll.cutout?.name !== c.name) { const holder = {}; await addCutout(holder, c); cuts.push([doll, holder.cutout]); }
      }
      if (stale()) return;
      for (const [doll, cutout] of cuts) { doll.cutout = cutout; cards.delete(doll.key); }
      for (const name of d.gone) { cards.delete(`r:${name}`); bigs.delete(`r:${name}`); }
      received = [...received.filter((p) => !d.gone.includes(p.name)), ...list];
      linkSets();
      dropMissing();
      render();
    } catch (e) { if (!e.offline) console.error(e); } finally { checking = false; } // 途中で消えた写真などは、次に確かめるときに直る
  }

  // 消えた写真の選択は外す
  function dropMissing() {
    also = new Set([...also].filter(find));
    for (const k of ['background', 'doll']) if (pick[k] && !find(pick[k])) pick[k] = null;
    if (!pick.doll && also.size) { [pick.doll] = also; also.delete(pick.doll); }
    picked = new Set([...picked].filter(find));
    if (!find(look)) look = null;
  }

  // 撮影セット（ほかの画面で名前を変えたり消したりするので、この画面を開くたびに読み直す）
  async function readSets() {
    try {
      sets = await Store.sets();
      takes = (await Promise.all(sets.map((s) => Store.takes(s.id)))).flat().map(({ setId, source }) => ({ setId, source })); // 縮小画像などは持たない
    } catch (e) {
      console.error(e);
      sets = [];
      takes = [];
      showError('撮影セットを読み込めませんでした。');
    }
    linkSets();
  }
  // 一覧の写真に、取り込んだ撮影セットを付ける。合う度合いは、撮影セットで手で補った値も使って比べる
  function linkSets() {
    for (const p of photos()) {
      if (p.kind === 'doll') { p.inSets = Receive.setsOf(p, sets, takes); continue; }
      const set = Receive.setOf(p, sets), manual = set?.manual || {};
      if (JSON.stringify(manual) !== JSON.stringify(p.manual)) cards.delete(p.key); // 傾きなどの表示が変わる
      p.set = set;
      p.manual = manual;
    }
  }

  const addedTo = (p, set) => Boolean(set && p.inSets?.some((s) => s.id === set.id));
  // カードに出す、ドール写真を加えた撮影セット
  const inSetsLine = (p) => (p.inSets?.length ? el('span', { className: 'pc-photo-facts', textContent: `撮影セット${p.inSets.map((s) => `「${s.name}」`).join('')}に加え済み` }) : null);

  const photos = () => [...received, ...files];
  const find = (key) => photos().find((p) => p.key === key) || null;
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

  // カードの中身（縮小画像と撮影情報）。extra：並べ方で変わる所
  function photoButton(p) {
    const button = el('button', { type: 'button', className: 'pc-photo' }), extra = el('span', { className: 'pc-photo-extra' });
    button.append(...[
      p.url ? el('img', { src: p.url, alt: '' }) : el('span', { className: 'pc-noimg', textContent: 'HEIC は PC で表示できません' }),
      el('span', { className: 'pc-photo-text' },
        el('span', { className: 'pc-photo-name', textContent: when(p.info.time) }),
        p.file ? el('span', { className: 'pc-photo-facts', textContent: `PC のファイル：${p.name}` }) : null,
        el('span', { className: 'pc-photo-facts', textContent: facts(p) }),
        p.cutout ? el('span', { className: 'pc-photo-facts', textContent: '切り抜きあり' }) : null,
        extra),
      p.cutout?.url ? el('img', { src: p.cutout.url, alt: '切り抜き', className: 'pc-cut' }) : null,
    ].filter(Boolean));
    return { button, extra };
  }

  // 写真のカードは一度作ったら使い回す（作り直すと画像を描き直すので、選ぶたびに遅くなる）。load で作り直す
  const cards = new Map(); // key → { li, button, extra }
  // row：Pairing.rank の結果（合う順に並べたとき）。role：row の photo から見た相手（background / doll）
  function card(p, row = null, group = 0) {
    let c = cards.get(p.key);
    if (!c) {
      const { button, extra } = photoButton(p);
      button.addEventListener('click', () => choose(p));
      // ドール写真は、何枚か印を付けて、まとめて取り込める
      const check = p.kind === 'doll' ? el('input', { type: 'checkbox', ariaLabel: `${when(p.info.time)} のドール写真も一緒に選ぶ` }) : null;
      check?.addEventListener('change', () => toggle(p));
      // PC のファイルから加えた写真は、選ばなくてもその場で一覧から外せる
      const drop = p.file ? el('button', { type: 'button', className: 'btn btn-small pc-drop', textContent: '一覧から外す', ariaLabel: `${p.name} を一覧から外す` }) : null;
      drop?.addEventListener('click', () => removeFile(p));
      const box = drop ? el('div', { className: 'pc-photo-box' }, button, drop) : button;
      c = { li: el('li', { className: check ? 'pc-checkable' : '' }, check ? el('label', { className: 'pc-check', title: 'まとめて取り込む写真を選ぶ' }, check) : null, box), button, extra, check, drop };
      cards.set(p.key, c);
    }
    c.button.setAttribute('aria-pressed', String(pick[p.kind] === p.key));
    if (c.check) { c.check.checked = chosen(p.key); c.check.disabled = busy; }
    if (c.drop) c.drop.disabled = busy;
    c.button.classList.toggle('also', also.has(p.key));
    c.extra.replaceChildren(...[
      p.set ? el('span', { className: 'pc-photo-facts', textContent: `撮影セット「${p.set.name}」に取り込み済み` }) : null,
      inSetsLine(p),
      group > 1 ? el('span', { className: 'pc-photo-facts', textContent: `続けて撮った ${group} 枚の1枚` }) : null,
      row ? badges(row, p.kind === 'doll' ? 'doll' : 'background') : null,
    ].filter(Boolean));
    return c.li;
  }

  // 選んだドール写真（印を付けたもの）。初めの1枚（pick.doll）で、合う順と合う度合いを出す
  const chosen = (key) => pick.doll === key || also.has(key);
  const dollsPicked = () => photos().filter((p) => p.kind === 'doll' && chosen(p.key)).sort((a, b) => (b.key === pick.doll) - (a.key === pick.doll));
  function toggle(p) {
    if (pick.doll === p.key) {
      [pick.doll = null] = also;
      also.delete(pick.doll);
      if (base === 'doll' && !pick.doll) pick.background = null;
    } else if (!pick.doll) pick.doll = p.key;
    else if (!also.delete(p.key)) also.add(p.key);
    done = null;
    render();
  }

  function badges(row, kind) {
    const out = el('span', { className: 'pc-badges' }, el('span', { className: `pc-badge ${row.overall}`, textContent: LEVEL[row.overall] }));
    if (row.turned) out.append(el('span', { className: 'pc-badge retake', textContent: '持ち方が違う' }));
    if (row.early) out.append(el('span', { className: 'pc-badge fix', textContent: kind === 'doll' ? '背景より前に撮った' : 'ドールより後に撮った' }));
    if (row.missing && row.overall !== 'unknown') out.append(el('span', { className: 'pc-badge unknown', textContent: '一部比べられない' }));
    return out;
  }

  function render() {
    const bgs = photos().filter((p) => p.kind === 'background'), dolls = photos().filter((p) => p.kind === 'doll');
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
    $('#bg-empty').hidden = bgs.length > 0;
    $('#bg-order').textContent = byDoll ? `選んだドール写真（${when(doll.info.time)}）に合う順` : base === 'doll' ? '左でドール写真を選ぶと、合う順に並べます' : '';

    // ドール写真：背景を選んだら合う順に、選んでいなければ続けて撮ったまとまりごとに並べる
    const groups = Pairing.groups(dolls), groupOf = new Map(groups.flatMap((g) => g.map((p) => [p.key, g.length])));
    const byBg = base === 'background' && bg;
    $('#pc-doll-list').replaceChildren(...(byBg
      ? Pairing.rank(bg, dolls, { role: 'background' }).map((r) => card(r.photo, r, groupOf.get(r.photo.key)))
      : groups.flatMap((g) => g.map((p) => card(p, null, g.length)))));
    $('#pc-doll-empty').hidden = dolls.length > 0;
    $('#doll-order').textContent = byBg ? `選んだ背景（${when(bg.info.time)}）に合う順` : base === 'background' ? '左で背景を選ぶと、合う順に並べます' : dolls.length ? '撮った順（続けて撮った写真をまとめています）' : '';

    renderPanel(bg, doll, groups.find((g) => g.some((p) => p.key === pick.doll)) ?? []);
    renderPick();
  }

  const matchList = (c) => el('ul', { className: 'pc-match' }, ...c.items.map((x) => el('li', { className: x.level }, el('span', { className: `pc-badge ${x.level}`, textContent: MATCH_TEXT[x.level] }), ` ${x.message}`)));

  // group：選んだドール写真と続けて撮った写真
  function renderPanel(bg, doll, group) {
    // fresh：これから加える写真（この撮影セットにもうある写真は、二重に加えない）
    const parts = [], dolls = dollsPicked(), n = dolls.length, fresh = dolls.filter((p) => !addedTo(p, bg?.set)), m = fresh.length;
    if (done) parts.push(el('div', { className: 'pc-done', role: 'status' }, el('p', { textContent: done.text }), done.href ? el('a', { className: 'btn btn-small', href: done.href, textContent: done.href.startsWith('#take/') ? 'ドール写真を開く' : '撮影セットを開く' }) : null));
    if (!bg && !doll) {
      parts.push(el('p', { className: 'hint', textContent: base === 'doll' ? 'まず左の列でドール写真を選んでください。真ん中の列に、傾きと倍率が合う順に背景が並びます。' : 'まず左の列で背景を選んでください。真ん中の列に、傾きと倍率が合う順にドール写真が並びます。' }));
    }
    const order = base === 'doll' ? [['ドール写真', doll, 'doll'], ['背景', bg, 'background']] : [['背景', bg, 'background'], ['ドール写真', doll, 'doll']];
    for (const [title, p, k] of order) if (p) parts.push(summary(title, p, k === base));
    if (bg && doll) {
      const c = Pairing.compare(bg, doll);
      parts.push(matchList(c));
      if (c.turned) parts.push(el('p', { className: 'error', textContent: '持ち方（縦・横）が違います。' }));
    }
    if (n > 1) {
      const others = dolls.slice(1), off = bg ? dolls.filter((p) => Pairing.compare(bg, p).overall === 'retake').length : 0;
      parts.push(el('p', { className: 'pc-also-title', textContent: `ほかに ${others.length} 枚を選んでいます` }),
        el('div', { className: 'pc-also' }, ...others.map((p) => (p.url ? el('img', { src: p.url, alt: when(p.info.time), title: when(p.info.time) }) : el('span', { textContent: when(p.info.time) })))));
      if (off) parts.push(el('p', { className: 'hint', textContent: `この背景に合わない写真が ${off} 枚あります。加えてから、ドール写真の画面で合う度合いを確かめられます。` }));
    }
    const more = group.filter((p) => !chosen(p.key));
    if (doll && more.length) parts.push(button(`続けて撮った ${group.length} 枚をすべて選ぶ`, 'btn-small', () => { for (const p of more) also.add(p.key); done = null; render(); }));
    const actions = el('div', { className: 'pc-actions' });
    if (bg && doll && m < n) parts.push(el('p', { className: 'hint', textContent: `${n > 1 ? `選んだうちの ${n - m} 枚` : 'このドール写真'}は、この撮影セットに加え済みです。` }));
    if (bg && doll) {
      if (m) actions.append(button(`${bg.set ? `撮影セット「${bg.set.name}」に` : '背景を撮影セットにして、'}${m > 1 ? `ドール写真 ${m} 枚を加える` : 'ドール写真を加える'}`, 'btn-primary', () => importPhotos(bg, fresh)));
    } else if (bg && !bg.set) {
      actions.append(button('撮影セットとして取り込む', 'btn-primary', () => importPhotos(bg, [])));
    } else if (doll) {
      parts.push(el('p', { className: 'hint', textContent: '合わせる背景を選んでください。' }));
    }
    if (bg?.set) actions.append(el('a', { className: 'btn', href: `#set/${bg.set.id}`, textContent: '撮影セットを開く' }));
    if (bg && !bg.file) actions.append(button('背景を消す', 'btn-danger', () => removePhotos([bg])));
    const gone = dolls.filter((p) => !p.file); // 受け取った写真だけ
    if (gone.length) actions.append(button(n > 1 ? `受け取ったドール写真 ${gone.length} 枚を消す` : 'ドール写真を消す', 'btn-danger', () => removePhotos(gone)));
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
      el('h4', {}, el('span', { className: `pc-role${isBase ? ' base' : ''}`, textContent: isBase ? '基準' : '候補' }), `${title}${p.set ? `（撮影セット「${p.set.name}」）` : ''}`),
      big(p),
      el('p', { className: 'hint', textContent: `${when(p.info.time)}・${facts(p)}${p.cutout ? '・切り抜きあり' : ''}` }));
  }

  function button(text, cls, action) {
    const b = el('button', { type: 'button', className: `btn ${cls}`, textContent: text, disabled: busy });
    b.addEventListener('click', action);
    return b;
  }

  function choose(p) {
    if (busy) return;
    const k = p.kind;
    // 印の付いたドール写真を押したら、印を残して、その写真を初めの1枚にする。印のない写真を押したら、その1枚だけを選ぶ
    if (k === 'doll' && also.has(p.key)) { also.delete(p.key); also.add(pick.doll); } else if (k === 'doll') also.clear();
    pick[k] = pick[k] === p.key ? null : p.key;
    if (k === base && !pick[k]) pick[other(base)] = null; // 基準を外したら、候補の選択も外す
    done = null;
    render();
  }

  // ---- 取り込みと、消すこと ----

  // 撮影セットにドール写真を加える。別の背景にも使えるように、一覧と受け取りサーバーには残す。
  // 1枚が失敗しても次へ進む。戻り値：{ added：[{ id, cut（切り抜きも取り込めたか） }], failed：[{ doll, text }], notes（知らせる文）}
  async function addDolls(setId, dolls, progress) {
    const added = [], failed = [], notes = [];
    for (const [i, doll] of dolls.entries()) {
      progress(dolls.length > 1 ? `取り込んでいます…（${i + 1} / ${dolls.length}）` : '取り込んでいます…');
      try {
        const take = await Imports.take(setId, doll.blob, true, Receive.source(doll)); // 元の写真も保存する（アプリの中で切り抜くのに使う）
        let cut = false;
        if (doll.cutout) {
          try { await Imports.cutout(take.id, doll.cutout.blob); cut = true; } catch (e) { console.error(e); notes.push(`切り抜きは取り込めませんでした（${e.userMessage || e.message}）。ドール写真の画面で切り抜いてください。`); }
        }
        added.push({ id: take.id, cut });
        dispatchEvent(new CustomEvent('takesaved', { detail: take.id }));
      } catch (e) { console.error(e); failed.push({ doll, text: e.userMessage || '取り込めませんでした。' }); }
    }
    return { added, failed, notes: [...new Set(notes)] };
  }
  const failText = (failed, one) => (failed.length ? `${one ? '' : `${failed.length} 枚を取り込めませんでした。`}${[...new Set(failed.map((f) => f.text))].join('')}` : '');

  // 選んだ組を取り込む。写真は一覧に残し、同じ背景は次からも同じ撮影セットに加える。dolls：加えるドール写真（なければ背景だけ）。失敗した写真は選んだまま残す
  async function importPhotos(bg, dolls) {
    if (busy) return;
    busy = true;
    epoch++;
    const tell = (text) => { done = { text }; render(); };
    tell('取り込んでいます…');
    try {
      let set = bg.set;
      if (!set) {
        set = await Imports.background(bg.blob, bg.name, Receive.source(bg));
        await readSets(); // 取り込んでいる間も、選んだ組に出しておく
      }
      const { added, failed, notes } = await addDolls(set.id, dolls, tell);
      const keep = failed.map((f) => f.doll.key);
      if (added.length) {
        pick.doll = keep[0] ?? null;
        also = new Set(keep.slice(1));
        if (base === 'doll' && !pick.doll) pick.background = null; // 基準のドール写真を取り込んだので、候補の選択も外す
      }
      const one = dolls.length === 1, uncut = added.filter((t) => !t.cut).length;
      const text = !dolls.length ? `撮影セット「${set.name}」を作りました。` : added.length ? `撮影セット「${set.name}」にドール写真${one ? '' : ` ${added.length} 枚`}を加えました。` : '';
      const bad = failText(failed, one);
      const cuts = CutQueue.onOpen() && uncut > 0;
      done = { text: [text, bad, ...notes, cuts ? '開くと、機械学習での切り抜きが自動で始まります。' : ''].filter(Boolean).join(''), href: one && added.length ? `#take/${added[0].id}` : `#set/${set.id}` };
    } catch (e) {
      console.error(e);
      done = { text: e.userMessage || '取り込めませんでした。' };
    } finally {
      busy = false;
    }
    await readSets();
    render();
  }

  // ---- 撮影セットの画面で、一覧のドール写真を選んで加える窓 ----

  let target = null; // 加える撮影セット
  let picked = new Set(), look = null; // 選んだドール写真の key と、背景と比べて見せている写真の key
  const pickDolls = () => photos().filter((p) => p.kind === 'doll');

  $('#take-pick').addEventListener('click', async () => {
    const id = location.hash.split('/')[1];
    try { target = await Store.set(id); } catch (e) { console.error(e); }
    if (!target || !location.hash.endsWith(id)) return;
    picked = new Set();
    look = null;
    $('#pick-error').hidden = true;
    $('#pick-file-error').hidden = true;
    $('#pick-bg').src = $('#set-photo').src;
    $('#pick-bg-facts').textContent = `${when(target.info.time)}・${facts(target)}`;
    $('#pick-dialog').showModal();
    renderPick();
    $('#pick-list').scrollTop = 0;
    if (!loaded) { loaded = true; await load(); loadOutbox(); } else {
      await readSets(); // ほかの画面で消したドール写真は、また選べる
      renderPick();
      refresh();
    }
  });

  function togglePick(p) {
    if (busy) return;
    if (addedTo(p, target)) picked.delete(p.key); // もうある写真は、見くらべるだけ
    else if (!picked.delete(p.key)) picked.add(p.key);
    look = p.key;
    renderPick();
  }

  const pickCards = new Map(); // key → { photo, li, button, extra, check }
  function pickCard(row, group) {
    const p = row.photo;
    let c = pickCards.get(p.key);
    if (c?.photo !== p || c.cutout !== p.cutout) {
      const check = el('input', { type: 'checkbox', ariaLabel: `${when(p.info.time)} のドール写真を選ぶ` });
      c = { photo: p, cutout: p.cutout, check, ...photoButton(p) };
      c.li = el('li', { className: 'pc-checkable' }, el('label', { className: 'pc-check' }, check), c.button);
      c.button.addEventListener('click', () => togglePick(p));
      check.addEventListener('change', () => togglePick(p));
      pickCards.set(p.key, c);
    }
    c.check.checked = picked.has(p.key);
    c.check.disabled = busy || addedTo(p, target);
    c.button.setAttribute('aria-pressed', String(picked.has(p.key)));
    c.extra.replaceChildren(...[group > 1 ? el('span', { className: 'pc-photo-facts', textContent: `続けて撮った ${group} 枚の1枚` }) : null,
      addedTo(p, target) ? el('span', { className: 'pc-photo-facts', textContent: 'この撮影セットに加え済み' }) : inSetsLine(p), badges(row, 'doll')].filter(Boolean));
    return c.li;
  }

  function renderPick() {
    if (!$('#pick-dialog').open || !target) return;
    const dolls = pickDolls(), groups = Pairing.groups(dolls), groupOf = new Map(groups.flatMap((g) => g.map((p) => [p.key, g])));
    const rows = Pairing.rank(target, dolls, { role: 'background' });
    for (const k of pickCards.keys()) if (!groupOf.has(k)) pickCards.delete(k);
    // 選ぶたびに並べ直すと、一覧の位置と押した所が動くので、並びが変わったときだけ置き直す
    const items = rows.map((r) => pickCard(r, groupOf.get(r.photo.key).length)), list = $('#pick-list');
    if (items.length !== list.children.length || items.some((li, i) => li !== list.children[i])) list.replaceChildren(...items);
    $('#pick-empty').hidden = dolls.length > 0 || loading;
    const row = rows.find((r) => r.photo.key === look), parts = [];
    if (!row) parts.push(el('p', { className: 'hint', textContent: '写真を選ぶと、背景と比べた結果をここに出します。' }));
    else {
      const p = row.photo, more = groupOf.get(p.key).filter((x) => !picked.has(x.key) && !addedTo(x, target));
      parts.push(el('div', {}, el('h3', { textContent: 'ドール写真' }), p.url ? el('img', { src: p.url, alt: '' }) : null, el('p', { className: 'hint', textContent: `${when(p.info.time)}・${facts(p)}` })), matchList(row));
      if (row.turned) parts.push(el('p', { className: 'error', textContent: '持ち方（縦・横）が違います。' }));
      if (more.length && groupOf.get(p.key).length > 1) parts.push(button('続けて撮った写真をすべて選ぶ', 'btn-small', () => { for (const x of more) picked.add(x.key); renderPick(); }));
    }
    $('#pick-look').replaceChildren(...parts);
    $('#pick-ok').textContent = picked.size > 1 ? `選んだ ${picked.size} 枚を加える` : '選んだ写真を加える';
    $('#pick-ok').disabled = busy || !picked.size;
    $('#pick-cancel').disabled = busy;
  }

  $('#pick-ok').addEventListener('click', async () => {
    const dolls = pickDolls().filter((p) => picked.has(p.key)), set = target;
    if (busy || loading || !dolls.length) return;
    busy = true;
    epoch++;
    $('#pick-error').hidden = true;
    renderPick();
    let result = { added: [], failed: [], notes: ['取り込めませんでした。'] };
    try { result = await addDolls(set.id, dolls, (text) => { $('#pick-state').textContent = text; }); } catch (e) { console.error(e); } finally { busy = false; }
    picked = new Set(result.failed.map((f) => f.doll.key));
    await readSets();
    const { added, failed, notes } = result, text = [failText(failed, dolls.length === 1), ...notes].filter(Boolean).join('');
    $('#pick-state').textContent = '';
    dropMissing();
    done = null;
    render();
    // 知らせることがあれば、窓を開いたまま見せる
    if (text) {
      $('#pick-error').textContent = `${added.length ? `${added.length} 枚を加えました。` : ''}${text}`;
      $('#pick-error').hidden = false;
      return;
    }
    if (location.hash !== `#set/${set.id}`) return; // 取り込んでいる間に、別の画面に移った
    $('#pick-dialog').close();
    if (added.length === 1) location.hash = `take/${added[0].id}`;
  });
  $('#pick-cancel').addEventListener('click', () => $('#pick-dialog').close());
  $('#pick-dialog').addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
  $('#pick-dialog').addEventListener('close', () => { $('#pick-list').replaceChildren(); $('#pick-look').replaceChildren(); $('#pick-bg').removeAttribute('src'); pickCards.clear(); });

  function confirmDelete(text) {
    const d = $('#confirm');
    $('#confirm-text').textContent = text;
    d.returnValue = '';
    d.showModal();
    return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
  }

  // 一覧から外す（元のファイルは残るので、確認は出さない）。続けて外せるように、次の写真のボタンへ移る
  function removeFile(p) {
    if (busy) return;
    const drops = [...cards.get(p.key).li.parentElement.querySelectorAll('.pc-drop')], i = drops.indexOf(cards.get(p.key).drop);
    dropFile(p);
    dropMissing();
    done = null;
    render();
    (drops[i + 1] ?? drops[i - 1])?.focus({ preventScroll: true });
  }

  // 受け取った写真を消す（list は同じ種類）
  async function removePhotos(list) {
    const extra = [list.some((p) => p.cutout) ? '組の切り抜きも消します。' : '', list.some((p) => p.set || p.inSets?.length) ? '撮影セットに取り込んだものは残ります。' : ''].join('');
    if (!(await confirmDelete(`受け取った${list[0].kind === 'doll' ? 'ドール写真' : '背景'}（${list.length > 1 ? `${list.length} 枚` : when(list[0].info.time)}）を消します。${extra}元に戻せません（ゴミ箱には入りません）。iPhone の写真アプリの写真は残ります。`))) return;
    try { for (const p of list) await Receive.remove(p.name); done = null; } catch (e) { console.error(e); showError(e.userMessage || '消せませんでした。'); }
    await load();
  }

  $('#delete-all').addEventListener('click', async () => {
    if (!(await confirmDelete(`受け取った写真をすべて（${received.length} 枚と、組の切り抜き）消します。取り込んだ撮影セットは残ります。元に戻せません（ゴミ箱には入りません）。iPhone の写真アプリの写真は残ります。`))) return;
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

  let outboxShown = null, outboxAsked = 0; // 出している一覧（同じなら作り直さない）と、確かめた回数（あとから確かめたほうを出す）
  async function loadOutbox() {
    const mine = ++outboxAsked;
    let list = [];
    try { list = await Receive.outbox(); } catch (e) { if (!e.offline) console.error(e); }
    if (mine !== outboxAsked) return;
    $('#outbox-empty').hidden = list.length > 0 || !online;
    const key = JSON.stringify(list);
    if (key === outboxShown) return;
    outboxShown = key;
    $('#outbox-list').replaceChildren(...list.map((o) => {
      const del = el('button', { type: 'button', className: 'btn btn-small btn-danger', textContent: '消す' });
      del.addEventListener('click', async () => {
        try { await Receive.removeOutbox(o.name); } catch (e) { showOutboxError(e); }
        loadOutbox();
      });
      return el('li', {}, el('span', { className: 'grow', textContent: `${o.name}（${(o.bytes / 1048576).toFixed(1)} MB）` }), del);
    }));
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

  // 画面を開いたとき。初めは受け取った写真を読み、2回目からは撮影セットを読み直して、受け取った写真と送り出しの変わった所だけを足す
  let loaded = false;
  async function show() {
    CutQueue.check().then(() => { if (!$('#columns').hidden) render(); });
    if (!loaded) {
      loaded = true;
      await load();
      loadOutbox();
      return;
    }
    await readSets();
    dropMissing();
    render();
    refresh();
  }

  // 画面を開いている間は、つながっていれば数秒おきに確かめる。つながっていなければ、窓に戻ったときだけ
  const REFRESH_MS = 4000;
  setInterval(() => { if (online) refresh(); }, REFRESH_MS);
  addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);

  return { show };
})();

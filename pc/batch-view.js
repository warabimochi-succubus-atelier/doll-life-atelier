// 「まとめて書き出す」の画面：保存してある合成に印を付け、画像にして、選んだフォルダに順に保存する。計算と順の処理は js/batch.js
const BatchView = (() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };

  const SAMPLE = 360; // 一覧の見本の長辺（画素）
  // フォルダに直接書けるか：PC に入れて使うアプリでは、外側の関数（1.5.0 から）を使う。ブラウザでは Chrome・Edge だけ。書けなければ、1つの zip にまとめて保存する
  const native = window.doaNative?.folder ?? null;
  const folder = () => (window.doaNative ? Boolean(native) : typeof showDirectoryPicker === 'function');

  let items = []; // 一覧に出しているもの：[{ set, take, name, box（印の部品）, state（様子の部品） }]
  let opening = 0; // 画面を開くたびに変える番号。読み込みの途中で離れたときに、古い結果を捨てる
  let job = null; // 書き出している間だけ { stop }
  const samples = new Map(); // 見本：ドール写真の id → { key, url }。中身が変わるまで使い回す

  const chosen = () => items.filter((i) => i.box.checked);
  const error = (text) => { $('#batch-error').textContent = text; $('#batch-error').hidden = !text; };

  function fill() {
    const n = chosen().length;
    $('#batch-count').textContent = `${items.length} 件のうち ${n} 件を選んでいます。`;
    $('#batch-run').textContent = job ? 'やめる' : n ? `${n} 件を書き出す` : '書き出す';
    $('#batch-run').disabled = job ? job.stop : !n;
    for (const e of document.querySelectorAll('[data-view="batch"] :is(select, input, .batch-pick)')) e.disabled = Boolean(job);
  }

  // ---- 一覧 ----

  async function show() {
    const ticket = ++opening;
    error('');
    $('#batch-result').replaceChildren();
    $('#batch-body').hidden = $('#batch-empty').hidden = true;
    let list;
    try {
      const sets = await Store.sets();
      list = await Promise.all(sets.map(async (set) => ({ set, takes: await Store.takes(set.id) })));
    } catch (e) {
      console.error(e);
      if (ticket === opening) error('保存したデータを読み込めませんでした。ほかのタブを閉じてから、再読み込みしてください。');
      return;
    }
    if (ticket !== opening) return;
    const all = list.flatMap(({ set, takes }) => takes.map((take) => ({ set, take }))), rest = all.filter(({ take }) => !Batch.ready(take)).length;
    items = all.filter(({ take }) => Batch.ready(take)).map(({ set, take }, i) => ({ set, take, name: `${i + 1}. ${set.name}` }));
    $('#batch-list').replaceChildren(...items.map((item) => {
      item.box = el('input', { type: 'checkbox' });
      item.box.addEventListener('change', fill);
      item.sample = el('span', { className: 'batch-wait', textContent: '見本を準備しています…' }); // 見本を描いたら画像に替える
      item.state = el('span', { className: 'batch-state' });
      return el('li', {}, el('label', { className: 'batch-item' }, item.sample, el('span', { className: 'batch-name' }, item.box, el('span', { textContent: item.name })), item.state));
    }));
    $('#batch-rest').textContent = rest ? `切り抜きがまだか、合成の画面でまだ開いていないドール写真 ${rest} 枚は、出していません。` : '';
    $('#batch-where').textContent = folder() ? '「書き出す」を押すと、保存先のフォルダを選びます。' : '終わったら、1つの zip にまとめて保存します。';
    $('#batch-body').hidden = !items.length;
    $('#batch-empty').hidden = items.length > 0;
    fill();
    drawSamples(ticket);
  }

  function showSample(item, url) {
    const image = el('img', { src: url, alt: '' });
    item.sample.replaceWith(image);
    item.sample = image;
  }

  // 見本を上から順に描く。書き出しが始まったら止める（どちらもメモリを多く使うため）
  async function drawSamples(ticket) {
    for (const id of [...samples.keys()]) if (!items.some((i) => i.take.id === id)) { URL.revokeObjectURL(samples.get(id).url); samples.delete(id); }
    for (const item of items) {
      const { set, take } = item, key = `${take.updatedAt}/${set.updatedAt}`, old = samples.get(take.id);
      if (old?.key === key) { showSample(item, old.url); continue; }
      if (ticket !== opening || job) return;
      let s = null;
      try {
        s = await open(take.id);
        const b = Scene.box(s), k = SAMPLE / Math.max(b.width, b.height), c = el('canvas', { width: Math.floor(b.width * k), height: Math.floor(b.height * k) }), x = c.getContext('2d');
        x.setTransform(k, 0, 0, k, 0, 0);
        Scene.compose(x, s, s.layers, b, { k, ox: 0, oy: 0 });
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
        c.width = c.height = 0;
        if (old) URL.revokeObjectURL(old.url);
        samples.set(take.id, { key, url: URL.createObjectURL(blob) });
        showSample(item, samples.get(take.id).url);
      } catch (e) {
        console.error(e);
        item.sample.textContent = '見本を描けませんでした';
      } finally { if (s) Scene.close(s); }
      await new Promise((r) => setTimeout(r));
    }
  }

  // 保存してある値と写真から、置いた合成を作る（合成の画面で開いたときと同じ）
  async function open(id) {
    const s = await ComposeView.load(id);
    if (!s) throw new Error('missing');
    Scene.place(s);
    return s;
  }

  // ---- 書き出す ----

  // 書き込み先。save(名前, blob) で1つずつ保存し、finish() で終える。選ぶのをやめたら null
  async function destination() {
    if (!folder()) {
      const files = [];
      return {
        save: async (name, blob) => { files.push({ name, data: blob, size: blob.size, crc: Backup.crc32(new Uint8Array(await blob.arrayBuffer())) }); },
        finish: (name) => {
          if (!files.length) return;
          const url = URL.createObjectURL(new Blob(Backup.zipParts(files), { type: 'application/zip' })), a = el('a', { href: url, download: `${name}.zip` });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        },
        text: '1つの zip にまとめました。保存した場所を確かめてください。',
      };
    }
    const text = (name) => `フォルダ「${name}」に保存しました。`;
    if (native) {
      const to = await native.pick();
      return to && { save: async (name, blob) => native.save(to.id, name, new Uint8Array(await blob.arrayBuffer())), finish: () => {}, text: text(to.name) };
    }
    let dir;
    try { dir = await showDirectoryPicker({ id: 'batch', mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return null; throw e; }
    const exists = async (name) => { try { await dir.getFileHandle(name); return true; } catch (e) { if (e.name === 'NotFoundError') return false; throw e; } };
    return {
      // 書き終えて閉じるまで、元のファイルは変わらない。同じ名前のファイルがあれば、上書きしないで失敗にする
      save: async (name, blob) => {
        if (await exists(name)) throw new Error('exists');
        const file = await dir.getFileHandle(name, { create: true });
        try {
          const w = await file.createWritable();
          await w.write(blob);
          await w.close();
        } catch (e) { await dir.removeEntry(name).catch(() => {}); throw e; } // 空のファイルを残さない
      },
      finish: () => {},
      text: text(dir.name),
    };
  }

  async function start() {
    const list = chosen(), type = $('#batch-type').value, ticket = opening;
    error('');
    $('#batch-result').replaceChildren();
    let to;
    try { to = await destination(); } catch (e) { console.error(e); error('フォルダを使えませんでした。別のフォルダを選んでください。'); return; }
    if (!to || job || !list.length || ticket !== opening) return; // フォルダを選ぶのをやめたか、その間に画面を離れた
    const mine = { stop: false }, date = new Date(), bar = $('#batch-progress'), base = (i) => Batch.name(APP_INFO.filePrefix, date, i, list.length);
    job = mine;
    for (const i of items) i.state.textContent = '';
    fill();
    bar.hidden = false;
    const progress = (i) => {
      bar.value = i / list.length;
      $('#batch-status').textContent = `${list.length} 件のうち ${i + 1} 件目を書き出しています…`;
    };
    const r = await Batch.run(list, async (item, i) => {
      progress(i);
      item.state.textContent = '書き出しています…';
      let s = null, saved = false;
      try {
        s = await open(item.take.id);
        const [bg, cut] = await Promise.all([Store.photo(item.set.id), Store.photo(item.take.id)]);
        const made = await Batch.make(s, { bg, cut }, type);
        const name = `${base(i)}.${made.ext}`;
        try { await to.save(name, made.blob); } catch (e) { throw Object.assign(new Error('save', { cause: e }), { fatal: true }); }
        saved = true;
        item.state.textContent = `✓ ${name}`;
        return { name };
      } finally {
        if (s) Scene.close(s);
        if (!saved) item.state.textContent = mine.stop ? '' : '書き出せませんでした';
      }
    }, () => mine.stop);
    let packed = true;
    try { to.finish(base(0).replace(/-\d+$/, '')); } catch (e) { console.error(e); packed = false; }
    job = null;
    bar.hidden = true;
    $('#batch-status').textContent = '';
    if (r.fatal) error(`「${list[r.done.length + r.failed.length].name}」を保存できなかったため、止めました。フォルダが使えるか、空き容量が足りるかを確かめてください。`);
    if (!packed) error('zip にまとめられませんでした。件数を減らして、もう一度試してください。');
    const names = r.failed.map((f) => f.item.name);
    $('#batch-result').replaceChildren(...[
      r.stopped && 'やめました。',
      packed && r.done.length > 0 && `${r.done.length} 件を書き出しました。${to.text}`,
      names.length > 0 && `書き出せなかったもの：${names.join('、')}。合成の画面で開けるか確かめてください。`,
    ].filter(Boolean).map((textContent) => el('p', { textContent })));
    fill();
    if (!$('[data-view="batch"]').hidden) drawSamples(opening);
  }

  // 画面を離れたら、書き出しをやめる（そこまでに書き出したものは残る）
  function leave() {
    opening++;
    if (job) job.stop = true;
  }

  $('#batch-run').addEventListener('click', () => { if (job) { job.stop = true; fill(); } else start(); });
  $('#batch-all').addEventListener('click', () => { for (const i of items) i.box.checked = true; fill(); });
  $('#batch-none').addEventListener('click', () => { for (const i of items) i.box.checked = false; fill(); });
  addEventListener('beforeunload', (e) => { if (job) e.preventDefault(); }); // 書き出しの途中で閉じようとしたら、確かめる

  return { show, leave, running: () => Boolean(job) };
})();

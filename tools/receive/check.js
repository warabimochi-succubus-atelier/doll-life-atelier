// 受け取りサーバーの確認ページ（PC）。一覧を読み、撮影情報を見て、消す。見本の画像を送り出しに置く
(() => {
  const API = 'http://127.0.0.1:8771';
  const $ = (s) => document.querySelector(s);
  const KIND = { background: '背景', doll: 'ドール写真', cutout: '切り抜き' };
  const urls = [];

  const fail = (e) => { console.error(e); $('#error').textContent = `受け取りサーバーにつながりません。動いているか確かめてください（${e.message}）`; };
  async function call(path, init) {
    const res = await fetch(API + path, init);
    const body = res.headers.get('Content-Type')?.includes('json') ? await res.json() : await res.blob();
    if (!res.ok) throw new Error(body.error || res.status);
    return body;
  }

  function describe(buffer) {
    try {
      const s = Exif.shooting(Exif.parse(buffer).tags);
      if (!s.make && !s.accel && !s.dateTime) return 'なし';
      return [s.model, s.focal35 && `${s.focal35}mm`, s.accel ? '傾きあり' : '傾きなし', s.lat !== null ? '位置情報あり' : '位置情報なし', s.dateTime].filter(Boolean).join('・');
    } catch (e) { return `読めない（${e.message}）`; }
  }

  async function load() {
    $('#error').textContent = '';
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    try {
      const { photos, folder } = await call('/list');
      $('#folder').textContent = `置き場所：${folder}（${photos.length}枚）`;
      const rows = [];
      for (const p of photos) {
        const blob = await call(`/file/${encodeURIComponent(p.name)}`);
        const tr = document.createElement('tr');
        const img = document.createElement('img');
        if (p.type !== 'image/heic') { img.src = URL.createObjectURL(blob); urls.push(img.src); }
        const cells = [p.name, `${KIND[p.kind] || '不明'}${p.pair ? `（${p.pair} と組）` : ''}`, p.received || '-', `${(p.bytes / 1048576).toFixed(1)}MB`, describe(await blob.arrayBuffer())];
        for (const c of cells) tr.append(Object.assign(document.createElement('td'), { textContent: c }));
        const del = Object.assign(document.createElement('button'), { textContent: '消す' });
        del.addEventListener('click', async () => {
          if (!confirm(`${p.name} を消します。元に戻せません（ドール写真なら、組の切り抜きも消します）`)) return;
          try { await call(`/file/${encodeURIComponent(p.name)}`, { method: 'DELETE' }); load(); } catch (e) { fail(e); }
        });
        const td = document.createElement('td');
        td.append(img, document.createElement('br'), del);
        tr.append(td);
        rows.push(tr);
      }
      $('#list').replaceChildren(...rows);
    } catch (e) { fail(e); }
  }

  $('#reload').addEventListener('click', load);
  $('#all').addEventListener('click', async () => {
    if (!confirm('受け取った写真をすべて消します。元に戻せません')) return;
    try { await call('/all', { method: 'DELETE' }); load(); } catch (e) { fail(e); }
  });

  async function loadOutbox() {
    try {
      const list = await call('/outbox');
      $('#outbox').replaceChildren(...list.map((o) => {
        const li = document.createElement('li');
        li.textContent = `${o.name}（${(o.bytes / 1024).toFixed(0)}KB） `;
        const del = Object.assign(document.createElement('button'), { textContent: '消す' });
        del.addEventListener('click', async () => { await call(`/outbox/${encodeURIComponent(o.name)}`, { method: 'DELETE' }); loadOutbox(); });
        li.append(del);
        return li;
      }));
      if (!list.length) $('#outbox').textContent = '送り出しは空です';
    } catch (e) { fail(e); }
  }
  $('#outs').addEventListener('click', loadOutbox);

  // アプリの書き出しと同じく、canvas から JPEG を作る（撮影情報は入らない）
  $('#sample').addEventListener('click', async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 600, height: 800 });
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 800);
    g.addColorStop(0, '#f6c1d6'); g.addColorStop(1, '#8fb3e8');
    x.fillStyle = g; x.fillRect(0, 0, 600, 800);
    x.fillStyle = '#fff'; x.font = 'bold 48px sans-serif'; x.textAlign = 'center';
    x.fillText('見本', 300, 380); x.fillText(new Date().toLocaleTimeString('ja-JP'), 300, 450);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    try { await call('/outbox', { method: 'POST', body: blob }); loadOutbox(); } catch (e) { fail(e); }
  });
})();

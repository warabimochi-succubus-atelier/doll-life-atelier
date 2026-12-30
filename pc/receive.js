// 受け取りサーバー（tools/receive/receive.py）の、PC の中だけの口とのやり取り。画面（DOM）に依存しない。
// 口の形は tools/receive/README.md。Electron にするときも同じ口にする
const Receive = (() => {
  const BASE = 'http://127.0.0.1:8771';

  // 画面に出す文を userMessage に入れたエラー。offline：サーバーにつながらない
  const fail = (userMessage, { offline = false, cause } = {}) => Object.assign(new Error(userMessage, { cause }), { userMessage, offline });

  async function call(path, init) {
    let res;
    try { res = await fetch(BASE + path, init); } catch (e) { throw fail('写真の受け取りにつながりません。', { offline: true, cause: e }); }
    const json = res.headers.get('Content-Type')?.includes('json');
    if (!res.ok) {
      const body = json ? await res.json().catch(() => ({})) : {};
      throw fail(body.error ? `${body.error}。` : `写真の受け取りに断られました（${res.status}）。`);
    }
    return json ? res.json() : res.blob();
  }
  const at = (name) => encodeURIComponent(name);

  // 画面に出している写真 shown（[{ name }]）と、今の一覧 photos の差。
  // 種類が分からない写真（kind が null。置き場所の index.json が壊れたときなど）も、位置情報が入ったまま気づかれずに残らないように、一覧に出す。
  // ほかの種類（前の版で受け取った切り抜き）は出さない
  // 戻り値：{ added：増えた写真, gone：なくなった写真の名前 }
  const listed = (p) => p.kind === 'background' || p.kind === 'doll' || !p.kind;
  function changes(shown, photos) {
    const names = new Set(photos.map((p) => p.name)), old = new Set(shown.map((p) => p.name));
    return {
      added: photos.filter((p) => listed(p) && !old.has(p.name)),
      gone: shown.filter((p) => !names.has(p.name)).map((p) => p.name),
    };
  }

  // 保存してある縮小画像と撮影情報 saved が、受け取った写真 p のものとして使えるか。
  // version：アプリの版。版が変わったら、撮影情報の読み方や縮小画像の作り方も変わったかもしれないので、作り直す
  const usable = (saved, p, version) => Boolean(saved && saved.name === p.name && saved.bytes === p.bytes && saved.received === p.received && saved.version === version);

  // PC のファイルを一覧に加えるとき、まだ加えていないものだけを返す。have：加えてあるファイル [{ kind, file }]
  const fileKey = (kind, f) => JSON.stringify([kind, f.name, f.size, f.lastModified]);
  function newFiles(have, kind, files) {
    const keys = new Set(have.map((p) => fileKey(p.kind, p.file)));
    return files.filter((f) => { const k = fileKey(kind, f); if (keys.has(k)) return false; keys.add(k); return true; });
  }
  // 一覧の写真を見分ける文字。取り込むとき撮影セット・ドール写真の source に入れて、あとでどこに取り込んだかを探す。
  // PC のファイルは、アプリを開き直して加え直しても同じになる
  const source = (p) => (p.file ? `file:${fileKey('background', p.file)}` : `received:${p.name}`);
  const setOf = (p, sets) => sets.find((s) => s.source === source(p)) ?? null;
  // ドール写真を加えた撮影セット（いくつもの背景に使える）。takes：保存したドール写真 [{ setId, source }]
  const setsOf = (p, sets, takes) => {
    const ids = new Set(takes.filter((t) => t.source === source(p)).map((t) => t.setId));
    return sets.filter((s) => ids.has(s.id));
  };
  const isHeic = (f) => /^image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name); // Chrome・Edge では表示できない

  return {
    // 受け取った写真の一覧：{ photos: [{ name, kind, received, bytes, type }], folder }
    list: () => call('/list'),
    file: (name) => call(`/file/${at(name)}`),
    // 消す。戻り値：{ deleted: [名前] }
    remove: (name) => call(`/file/${at(name)}`, { method: 'DELETE' }),
    removeAll: () => call('/all', { method: 'DELETE' }),
    outbox: () => call('/outbox'),
    // 送り出しに置く。撮影情報の入った画像は、受け取りサーバーが断る
    send: (blob) => call('/outbox', { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }),
    removeOutbox: (name) => call(`/outbox/${at(name)}`, { method: 'DELETE' }),
    listed,
    changes,
    usable,
    newFiles,
    source,
    setOf,
    setsOf,
    isHeic,
    BASE,
  };
})();

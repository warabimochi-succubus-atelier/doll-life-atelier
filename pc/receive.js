// 受け取りサーバー（tools/receive/receive.py）の、PC の中だけの口とのやり取り。画面（DOM）に依存しない。
// 口の形は tools/receive/README.md。Electron にするときも同じ口にする
const Receive = (() => {
  const BASE = 'http://127.0.0.1:8771';

  // 画面に出す文を userMessage に入れたエラー。offline：サーバーにつながらない
  const fail = (userMessage, { offline = false, cause } = {}) => Object.assign(new Error(userMessage, { cause }), { userMessage, offline });

  async function call(path, init) {
    let res;
    try { res = await fetch(BASE + path, init); } catch (e) { throw fail('受け取りサーバーにつながりません。', { offline: true, cause: e }); }
    const json = res.headers.get('Content-Type')?.includes('json');
    if (!res.ok) {
      const body = json ? await res.json().catch(() => ({})) : {};
      throw fail(body.error ? `${body.error}。` : `受け取りサーバーが断りました（${res.status}）。`);
    }
    return json ? res.json() : res.blob();
  }
  const at = (name) => encodeURIComponent(name);

  return {
    // 受け取った写真の一覧：{ photos: [{ name, kind, pair, received, bytes, type }], folder }
    list: () => call('/list'),
    file: (name) => call(`/file/${at(name)}`),
    // 消す（ドール写真なら、組の切り抜きも消える）。戻り値：{ deleted: [名前] }
    remove: (name) => call(`/file/${at(name)}`, { method: 'DELETE' }),
    removeAll: () => call('/all', { method: 'DELETE' }),
    outbox: () => call('/outbox'),
    // 送り出しに置く。撮影情報の入った画像は、受け取りサーバーが断る
    send: (blob) => call('/outbox', { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }),
    removeOutbox: (name) => call(`/outbox/${at(name)}`, { method: 'DELETE' }),
    BASE,
  };
})();

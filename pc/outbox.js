// 完成画像の送り出しと、一覧に出す小さな写し（IndexedDB）。画面（DOM）に依存しない。
// 送り出しの画像は受け取りサーバーのフォルダにあり、PC のアプリの口（pc/receive.js）では名前と大きさしか分からない。
// 見分けられるように、置くときに小さな写しをこのアプリに残す。どこにも送信しない
//
// データベース doa.atelier.outbox
//   thumbs … { name（送り出しでの名前）, thumb（小さな写し）, at（置いた時刻） }
const Outbox = (() => {
  const KEEP = 60000; // 置いたばかりの写しは、一覧になくても消さない（置く前に確かめた一覧かもしれないため。ミリ秒）
  let opening = null;
  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('doa.atelier.outbox', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('thumbs', { keyPath: 'name' });
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; }; // ブラウザに閉じられたら、次に使うときに開き直す
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    }).catch((e) => { opening = null; throw e; });
    return opening;
  }

  async function run(mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('thumbs', mode), req = work(tx.objectStore('thumbs'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || req?.error);
    });
  }

  // 送り出しに置く。写しを残せなくても、置けていれば成功にする
  async function send(blob) {
    const { name } = await Receive.send(blob);
    try {
      const thumb = await Photo.thumbnail(await Photo.decode(blob));
      await run('readwrite', (s) => s.put({ name, thumb, at: Date.now() }));
    } catch (e) { console.error(e); }
  }

  // 一覧 names にある画像の写し（名前 → Blob）。一覧からなくなった画像（iPhone の「PC から消す」など）の写しは消す
  async function thumbs(names) {
    const all = await run('readonly', (s) => s.getAll()), have = new Set(names);
    const gone = all.filter((t) => !have.has(t.name) && Date.now() - t.at > KEEP);
    if (gone.length) await run('readwrite', (s) => { for (const t of gone) s.delete(t.name); });
    return new Map(all.filter((t) => have.has(t.name)).map((t) => [t.name, t.thumb]));
  }

  return { send, thumbs };
})();

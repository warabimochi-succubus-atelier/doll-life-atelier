// 「写真を取り込む」の一覧に、PC のファイルから加えた写真の写し（IndexedDB）。どこにも送信しない。画面（DOM）に依存しない。
// 撮影セットなどのデータベース（js/store.js の doa.atelier）とは分ける。データの控えには入れず、iPhone のアプリにも関係しないため
//
// データベース doa.atelier.inbox
//   photos … { id（自動の番号）, kind（background / doll）, file（元のファイルの { name, size, lastModified }）, blob（写真の写し）, info, width, height, thumb }
const Inbox = (() => {
  let opening = null;
  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('doa.atelier.inbox', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('photos', { keyPath: 'id', autoIncrement: true });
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

  // work(store) の戻り値（IDBRequest）の結果を、保存が終わってから返す
  async function run(mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('photos', mode), req = work(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error || req.error);
    });
  }

  return {
    list: () => run('readonly', (s) => s.getAll()),
    // 戻り値：付けた番号
    add: (photo) => run('readwrite', (s) => s.add(photo)),
    remove: (id) => run('readwrite', (s) => s.delete(id)),
    clear: () => run('readwrite', (s) => s.clear()),
  };
})();

// 「写真を取り込む」の一覧のための保存（IndexedDB）。どこにも送信しない。画面（DOM）に依存しない。
// 撮影セットなどのデータベース（js/store.js の doa.atelier）とは分ける。データの控えには入れず、iPhone のアプリにも関係しないため
//
// データベース doa.atelier.inbox：PC のファイルから加えた写真の写し
//   photos … { id（自動の番号）, kind（background / doll）, file（元のファイルの { name, size, lastModified }）, blob（写真の写し）, info, width, height, thumb }
// データベース doa.atelier.received：iPhone から受け取った写真の、縮小画像と撮影情報（位置情報も入る）。元の写真は受け取りのフォルダにあり、消えても作り直せる
//   photos … { name, bytes, received, version（作ったアプリの版）, info, thumb（表示できない写真は null） }
const Inbox = (() => {
  // 戻り値：run(mode, work)。work(store) の戻り値（IDBRequest）の結果を、保存が終わってから返す
  function database(name, options) {
    let opening = null;
    function open() {
      opening ??= new Promise((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('photos', options);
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
    return async (mode, work) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('photos', mode), req = work(tx.objectStore('photos'));
        tx.oncomplete = () => resolve(req?.result);
        tx.onabort = tx.onerror = () => reject(tx.error || req?.error);
      });
    };
  }
  const run = database('doa.atelier.inbox', { keyPath: 'id', autoIncrement: true });
  const received = database('doa.atelier.received', { keyPath: 'name' });

  return {
    list: () => run('readonly', (s) => s.getAll()),
    // 戻り値：付けた番号
    add: (photo) => run('readwrite', (s) => s.add(photo)),
    remove: (id) => run('readwrite', (s) => s.delete(id)),
    clear: () => run('readwrite', (s) => s.clear()),
    received: {
      list: () => received('readonly', (s) => s.getAll()),
      put: (photo) => received('readwrite', (s) => s.put(photo)),
      remove: (names) => received('readwrite', (s) => { for (const n of names) s.delete(n); }),
    },
  };
})();

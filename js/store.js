// 端末内の保存（IndexedDB）。どこにも送信しない
//
// データベース doa.atelier
//   dolls … ドール（keyPath: id）。{ id, name, height, fullHeight, createdAt, updatedAt }
//   sets … 撮影セット（keyPath: id）。
//     { id, name, info（Exif.shooting の戻り値）, width, height, thumb（Blob）, cameraHeight, weather, template, manual, createdAt, updatedAt }
//   photos … 撮影セットの背景写真（keyPath: id。撮影セットと同じ id）。{ id, blob }。一覧を軽くするため、セットとは分けて保存する
//
// github.io のドメインは同じアカウントのほかのアプリと共有するため、名前に doa. を付ける。
// アプリ名（仮称）を変えても、この名前は変えない（変えると、保存したデータが見えなくなる）
const Store = (() => {
  const DB_NAME = 'doa.atelier';
  const DB_VERSION = 2; // 2：sets と photos を追加
  const BLOCKED_MS = 4000;
  let opening = null;
  let onLost = null; // 別のタブで新しい版が開かれ、このタブでは保存できなくなったとき

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      let timer = null, gaveUp = false;
      req.onupgradeneeded = () => {
        const names = req.result.objectStoreNames;
        for (const name of ['dolls', 'sets', 'photos']) {
          if (!names.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        if (gaveUp) { db.close(); return; }
        // 新しい版のタブがデータベースを開けるように、明け渡す
        db.onversionchange = () => { db.close(); opening = Promise.reject(new Error('versionchange')); opening.catch(() => {}); onLost?.(); };
        db.onclose = () => { opening = null; }; // ブラウザに閉じられたら、次に使うときに開き直す
        resolve(db);
      };
      req.onerror = () => { clearTimeout(timer); reject(req.error); };
      // 別のタブが古い版のまま開いている：少し待ち、だめなら諦める
      req.onblocked = () => { timer ??= setTimeout(() => { gaveUp = true; reject(new Error('blocked')); }, BLOCKED_MS); };
    }).catch((e) => { opening = null; throw e; });
    return opening;
  }

  // 処理を行い、書き込みが終わって（complete）から、action が返した要求の結果を返す。
  // names に複数の名前を渡すと、全部成功するか、全部なかったことになる
  async function run(names, mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      const req = action(...[names].flat().map((n) => tx.objectStore(n)));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error || new Error('abort'));
    });
  }

  // crypto.randomUUID は https と localhost でしか使えない（LAN の http で動かない）ので、自分で作る
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

  // 登録した順（古いものが先）
  const dolls = async () => (await run('dolls', 'readonly', (s) => s.getAll())).sort((a, b) => a.createdAt - b.createdAt);

  // 新しく登録する（old なし）か、old を書き換える。value は Doll.check の戻り値
  async function saveDoll(value, old = null) {
    const now = Date.now();
    const doll = { ...old, ...value, id: old?.id ?? newId(), createdAt: old?.createdAt ?? now, updatedAt: now };
    await run('dolls', 'readwrite', (s) => s.put(doll));
    return doll;
  }

  const deleteDoll = (id) => run('dolls', 'readwrite', (s) => s.delete(id));

  // 新しいものが先
  const sets = async () => (await run('sets', 'readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
  const set = (id) => run('sets', 'readonly', (s) => s.get(id));
  const photo = async (id) => (await run('photos', 'readonly', (s) => s.get(id)))?.blob;

  // 新しい撮影セットを、背景写真と一緒に保存する
  async function addSet(value, blob) {
    const now = Date.now();
    const item = { ...value, id: newId(), createdAt: now, updatedAt: now };
    await run(['sets', 'photos'], 'readwrite', (s, p) => { p.put({ id: item.id, blob }); return s.put(item); });
    return item;
  }

  // 撮影セットの一部の値を書き換える。ほかのタブで消されていたら、作り直さずに失敗させる
  async function updateSet(id, changes) {
    let item = null;
    await run('sets', 'readwrite', (s) => {
      const req = s.get(id);
      req.onsuccess = () => {
        if (!req.result) { req.transaction.abort(); return; }
        item = { ...req.result, ...changes, updatedAt: Date.now() };
        s.put(item);
      };
      return req;
    });
    return item;
  }

  const deleteSet = (id) => run(['sets', 'photos'], 'readwrite', (s, p) => { p.delete(id); return s.delete(id); });

  return { dolls, saveDoll, deleteDoll, sets, set, photo, addSet, updateSet, deleteSet, set onLost(f) { onLost = f; } };
})();

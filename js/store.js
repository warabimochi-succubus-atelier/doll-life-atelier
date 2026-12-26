// 端末内の保存（IndexedDB）。どこにも送信しない
//
// データベース doa.atelier
//   dolls … ドール（keyPath: id）。{ id, name, height, fullHeight, life（最後に選んだ見立ての身長。js/life.js。なければ選んでいない）, standAs・guideWidth（撮影ガイドの初めの大きさ cm と円柱の直径 cm。iPhone で入れる。js/doll.js）, createdAt, updatedAt }
//   sets … 撮影セット（keyPath: id）。
//     { id, name, info（Exif.shooting の戻り値）, width, height, thumb（Blob）, cameraHeight, cameraChosen（高さを選んだか。前の版で作ったものにはない）, slope（地面の坂 { angle, direction }。なければ平ら）, weather, story（場面。js/story.js。前の版で作ったものにはない）, template（撮り方）, manual,
//       spot（撮影ガイドでドールを置く位置）, guideDollId（撮影ガイドの円柱に使うドール）, guideWidth・guideLife（この背景だけの、円柱の直径 cm と撮影ガイドの見立ての身長 cm。0 は実物大。なければドールの設定）, createdAt, updatedAt }
//   takes … ドール写真（keyPath: id、索引: setId）。撮影セットに属し、撮影セットを消すと一緒に消える。
//     { id, setId, info, width, height, thumb, windowLight, dollId, cutout, layout（置き方。js/compose.js）, finish（仕上げ。js/finish.js。変えるまでは null）, foreground（手前に重ねる所。js/mask.js）, window（窓の中に置くときのガラス。js/pane.js）, createdAt, updatedAt }
//     cutout は切り抜き PNG。まだなければ null、あれば { width, height, thumb, key（グリーンバックの設定）, model（機械学習のモデル id。js/cutout.js） }
//   photos … 大きい画像（keyPath: id）。{ id, blob }。一覧を軽くするため分けて保存する。
//     撮影セットと同じ id なら背景写真、ドール写真と同じ id なら切り抜き PNG
//   photos には背景の奥行きも入れる。{ id（撮影セットの id + '.depth'）, depth（js/depth.js の pack の形と backend） }
//   photos には元のドール写真も入れる。{ id（ドール写真の id + '.original'）, blob }。PC のアプリで取り込むときに保存し、アプリの中で切り抜くのに使う
//   （0.39.0 から。前の版で取り込んだドール写真にはない）
//
// github.io のドメインは同じアカウントのほかのアプリと共有するため、名前に doa. を付ける。
// アプリ名（仮称）を変えても、この名前は変えない（変えると、保存したデータが見えなくなる）
const Store = (() => {
  const DB_NAME = 'doa.atelier';
  const DB_VERSION = 4; // 2：sets と photos、3：takes、4：refs（基準にする物）を追加
  const BLOCKED_MS = 4000;
  let opening = null;
  let onLost = null; // 別のタブで新しい版が開かれ、このタブでは保存できなくなったとき

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      let timer = null, gaveUp = false;
      req.onupgradeneeded = () => {
        const names = req.result.objectStoreNames;
        for (const name of ['dolls', 'sets', 'photos', 'refs']) {
          if (!names.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
        }
        if (!names.contains('takes')) req.result.createObjectStore('takes', { keyPath: 'id' }).createIndex('setId', 'setId');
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
  async function dolls() {
    await firstDolls();
    return (await run('dolls', 'readonly', (s) => s.getAll())).sort((a, b) => a.createdAt - b.createdAt);
  }

  // この端末で初めて使うとき、ドールが1つもなければ Doll.PRESETS を登録しておく。一度だけ行い、消したものは戻さない
  const FIRST_KEY = 'doa.atelier.dollsReady';
  let first = null;
  const firstDolls = () => (first ??= addFirstDolls().catch((e) => { first = null; throw e; }));
  async function addFirstDolls() {
    try { if (localStorage.getItem(FIRST_KEY)) return; } catch { return; } // 済んだことを残せないなら、行わない（消しても戻ってしまうため）
    await run('dolls', 'readwrite', (s) => {
      const count = s.count(), now = Date.now();
      count.onsuccess = () => { if (!count.result) Doll.PRESETS.forEach((p, i) => s.put({ ...p, fullHeight: null, createdAt: now + i, updatedAt: now + i })); };
      return count;
    });
    try { localStorage.setItem(FIRST_KEY, '1'); } catch (e) { console.error(e); }
  }

  // 新しく登録する（old なし）か、old を書き換える。value は Doll.check の戻り値
  async function saveDoll(value, old = null) {
    const now = Date.now();
    const doll = { ...old, ...value, id: old?.id ?? newId(), createdAt: old?.createdAt ?? now, updatedAt: now };
    await run('dolls', 'readwrite', (s) => s.put(doll));
    return doll;
  }

  const deleteDoll = (id) => run('dolls', 'readwrite', (s) => s.delete(id));

  // ---- 基準にする物（登録した順） ----

  const refs = async () => (await run('refs', 'readonly', (s) => s.getAll())).sort((a, b) => a.createdAt - b.createdAt);
  // value は Marker.check の戻り値
  async function saveRef(value, old = null) {
    const now = Date.now();
    const item = { ...old, ...value, id: old?.id ?? newId(), createdAt: old?.createdAt ?? now, updatedAt: now };
    await run('refs', 'readwrite', (s) => s.put(item));
    return item;
  }
  const deleteRef = (id) => run('refs', 'readwrite', (s) => s.delete(id));

  // 新しいものが先
  const sets = async () => (await run('sets', 'readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
  const set = (id) => run('sets', 'readonly', (s) => s.get(id));
  const photo = async (id) => (await run('photos', 'readonly', (s) => s.get(id)))?.blob;

  // 背景の奥行き（機械学習の推定。なければ null）。背景写真は変えられないので、撮影セットごとに1つ
  const depth = async (setId) => (await run('photos', 'readonly', (s) => s.get(`${setId}.depth`)))?.depth ?? null;
  const saveDepth = (setId, value) => run('photos', 'readwrite', (p) => p.put({ id: `${setId}.depth`, depth: value }));

  // 新しい撮影セットを、背景写真と一緒に保存する
  async function addSet(value, blob) {
    const now = Date.now();
    const item = { ...value, id: newId(), createdAt: now, updatedAt: now };
    await run(['sets', 'photos'], 'readwrite', (s, p) => { p.put({ id: item.id, blob }); return s.put(item); });
    return item;
  }

  // 撮影セット・ドール写真の一部の値を書き換える。ほかのタブで消されていたら、作り直さずに失敗させる。
  // blob を渡すと、大きい画像も一緒に書き換える
  async function update(name, id, changes, blob = null) {
    let item = null;
    await run([name, 'photos'], 'readwrite', (s, p) => {
      const req = s.get(id);
      req.onsuccess = () => {
        if (!req.result) { req.transaction.abort(); return; }
        item = { ...req.result, ...changes, updatedAt: Date.now() };
        s.put(item);
        if (blob) p.put({ id, blob });
      };
      return req;
    });
    return item;
  }
  const updateSet = (id, changes) => update('sets', id, changes);

  // 撮影セットに属するドール写真も一緒に消す
  const deleteSet = (id) => run(['sets', 'takes', 'photos'], 'readwrite', (s, t, p) => {
    t.index('setId').getAllKeys(id).onsuccess = (e) => { for (const k of e.target.result) { t.delete(k); p.delete(k); p.delete(`${k}.original`); } };
    p.delete(id);
    p.delete(`${id}.depth`);
    return s.delete(id);
  });

  // ---- ドール写真 ----

  const takes = async (setId) => (await run('takes', 'readonly', (s) => s.index('setId').getAll(setId))).sort((a, b) => b.createdAt - a.createdAt);
  const take = (id) => run('takes', 'readonly', (s) => s.get(id));
  // original：元のドール写真（Blob）。渡すと一緒に保存する
  async function addTake(value, original = null) {
    const now = Date.now();
    const item = { ...value, id: newId(), createdAt: now, updatedAt: now };
    await run(['takes', 'photos'], 'readwrite', (s, p) => { if (original) p.put({ id: `${item.id}.original`, blob: original }); return s.put(item); });
    return item;
  }
  const updateTake = (id, changes, blob) => update('takes', id, changes, blob);
  const deleteTake = (id) => run(['takes', 'photos'], 'readwrite', (s, p) => { p.delete(id); p.delete(`${id}.original`); return s.delete(id); });
  // 元のドール写真（なければ null）
  const original = async (takeId) => (await run('photos', 'readonly', (s) => s.get(`${takeId}.original`)))?.blob ?? null;
  const saveOriginal = (takeId, blob) => run('photos', 'readwrite', (p) => p.put({ id: `${takeId}.original`, blob }));

  // ---- iPhone のアプリを撮影ガイドだけにしたときの片付け ----
  // ドール写真（切り抜きも）・推定した奥行き・基準にする物を消す。背景（撮影セットと背景写真）とドールは残す。
  // 戻り値：消したドール写真と基準にする物の数
  const clearEditing = () => run(['sets', 'takes', 'photos', 'refs'], 'readwrite', (s, t, p, r) => {
    const counts = { takes: 0, refs: 0 };
    t.count().onsuccess = (e) => { counts.takes = e.target.result; t.clear(); };
    r.count().onsuccess = (e) => { counts.refs = e.target.result; r.clear(); };
    // photos は背景写真（撮影セットと同じ id）だけを残す
    s.getAllKeys().onsuccess = (e) => {
      const keep = new Set(e.target.result);
      p.getAllKeys().onsuccess = (e2) => { for (const k of e2.target.result) if (!keep.has(k)) p.delete(k); };
    };
    return { get result() { return counts; } };
  });

  // ---- データの控え（PC のアプリ。js/backup.js・pc/backup-view.js） ----
  const ALL = ['dolls', 'sets', 'takes', 'refs', 'photos'];
  // すべての中身（{ dolls: [...], sets: [...], … }）。1つの読み取りでそろえる
  const dump = () => run(ALL, 'readonly', (...stores) => {
    const out = {};
    stores.forEach((st, i) => { st.getAll().onsuccess = (e) => { out[ALL[i]] = e.target.result; }; });
    return { get result() { return out; } };
  });
  // すべてを消して、data（dump と同じ形）に置き換える。全部できるか、何も変えないか
  const replaceAll = (data) => run(ALL, 'readwrite', (...stores) => {
    stores.forEach((st, i) => {
      st.clear();
      for (const item of data[ALL[i]] ?? []) st.put(item);
    });
    return { result: true };
  });

  // ---- 設定：家で取れる距離と、立って撮るときのカメラの高さ（cm。決めていなければ null。画面では身長で入れる。js/settings-view.js）。1つの数値だけなので localStorage に置く ----

  const HOME_KEY = 'doa.atelier.homeDistance', STANDING_KEY = 'doa.atelier.standingHeight';
  function number(key) {
    try { const v = Number(localStorage.getItem(key)); return v > 0 ? v : null; } catch { return null; }
  }
  function setNumber(key, v) {
    try { if (v) localStorage.setItem(key, String(v)); else localStorage.removeItem(key); } catch (e) { console.error(e); }
  }
  const homeDistance = () => number(HOME_KEY), setHomeDistance = (v) => setNumber(HOME_KEY, v);
  const standingHeight = () => number(STANDING_KEY), setStandingHeight = (v) => setNumber(STANDING_KEY, v);

  return { dolls, saveDoll, deleteDoll, refs, saveRef, deleteRef, sets, set, photo, depth, saveDepth, addSet, updateSet, deleteSet, takes, take, addTake, updateTake, deleteTake, original, saveOriginal, homeDistance, setHomeDistance, standingHeight, setStandingHeight, clearEditing, dump, replaceAll, DB_VERSION, HOME_RANGE: [30, 2000], STANDING_RANGE: [50, 250], set onLost(f) { onLost = f; } };
})();

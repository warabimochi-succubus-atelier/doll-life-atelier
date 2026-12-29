// できあがった写真（完成画像）の保存（IndexedDB）と、iPhone への送り出し。画面（DOM）に依存しない。
// 送り出し（受け取りサーバーのフォルダ）は iPhone へ渡すまでの一時の置き場所で、iPhone で「PC から消す」を押すとなくなる。
// 写真の写しをこのアプリに残し、渡した後も見られるようにする。どこにも送信しない
//
// データベース doa.atelier.outbox（版 1 は、送り出しにある間だけの小さな写し thumbs だった）
//   photos … { id, at（加えた時刻）, file（保存するときのファイル名）, thumb（一覧用の写し）,
//              image（元の画像。0.99.5 までに置いたものは null）, name（送り出しでの名前。まだ送っていなければ null）, received（iPhone で受け取った） }
const Outbox = (() => {
  const THUMB = 1000; // 一覧用の写しの長辺（画素）
  const OFFLINE = globalThis.doaNative?.showReceive ? '写真の受け取りが動いていません。「写真を取り込む」の「iPhone 用の QR コードを出す」で理由を確かめてください。' : '受け取りサーバーにつながりません。この PC で受け取りサーバーを起動してから、もう一度押してください。';

  let opening = null;
  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('doa.atelier.outbox', 2);
      req.onupgradeneeded = (e) => {
        const db = req.result, photos = db.createObjectStore('photos', { keyPath: 'id' });
        if (e.oldVersion < 1) return;
        const old = req.transaction.objectStore('thumbs').getAll(); // 前の版の写しを引き継ぐ
        old.onsuccess = () => {
          for (const { name, thumb, at } of old.result) photos.put({ id: name, at, file: name, thumb, image: null, name, received: false });
          db.deleteObjectStore('thumbs');
        };
      };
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
      const tx = db.transaction('photos', mode), req = work(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = tx.onerror = () => reject(tx.error || req?.error);
    });
  }
  const change = (id, edit) => run('readwrite', (s) => {
    const req = s.get(id);
    req.onsuccess = () => { if (req.result && edit(req.result) !== false) s.put(req.result); };
  });

  const fail = (userMessage, cause) => Object.assign(new Error(userMessage, { cause }), { userMessage });

  async function record(blob, name) {
    let thumb;
    try { thumb = await Photo.thumbnail(await Photo.decode(blob), 'image/jpeg', THUMB, 0.85); } catch (e) { throw fail('画像を開けませんでした。', e); }
    return { id: crypto.randomUUID(), at: Date.now(), file: blob.name || '', thumb, image: blob, name, received: false };
  }
  async function keep(r) {
    try { await run('readwrite', (s) => s.put(r)); } catch (e) { throw fail('このアプリに写真を残せませんでした。PC の空き容量を確かめてください。', e); }
  }

  // 書き出した画像を残し、送り出しにも置く。戻り値：{ sent：送り出しに置けたか, kept：このアプリに残せたか }。置けなければ、後から送れるように残すだけにする
  async function send(blob) {
    let name = null, kept = true;
    try { ({ name } = await Receive.send(blob)); } catch (e) { if (!e.offline) console.error(e); }
    try { await keep(await record(blob, name)); } catch (e) { console.error(e); kept = false; }
    return { sent: name !== null, kept };
  }

  // PC のファイルから加える。受け取りが動いていれば送り出しにも置き、動いていなければ、このアプリに残すだけにする
  async function add(file) {
    const r = await record(file, null);
    try { r.name = (await Receive.send(file)).name; } catch (e) { if (!e.offline) throw e; }
    await keep(r);
  }

  // もう一度（または後から）送る
  async function resend(p) {
    const { name } = await Receive.send(p.image);
    await change(p.id, (r) => { r.name = name; r.received = false; });
  }

  // 送り出しにあれば、そこからも消す
  async function remove(p) {
    if (p.name && p.state !== 'received') {
      try { await Receive.removeOutbox(p.name); } catch (e) {
        // その間に iPhone で受け取って、もうないときは、そのまま進む
        if (e.offline || (await Receive.outbox()).some((o) => o.name === p.name)) throw e;
      }
    }
    if (p.id) await run('readwrite', (s) => s.delete(p.id));
  }

  // 残した写真 records と、送り出しの一覧 files（つながらなければ null）から、画面に出す一覧を作る（新しい順）。records は files より前に読んだもの。
  // state：waiting（iPhone で受け取れる）・received（受け取った）・unsent（まだ送っていない）・unknown（つながらないので分からない）
  function merge(records, files) {
    const waiting = new Set((files ?? []).map((f) => f.name)), known = new Set(records.map((r) => r.name));
    const state = (r) => (!r.name ? 'unsent' : r.received ? 'received' : !files ? 'unknown' : waiting.has(r.name) ? 'waiting' : 'received');
    const rest = (files ?? []).filter((f) => !known.has(f.name)); // 写しのない画像（ほかのブラウザで置いたものや、0.99.3 までに置いたもの）
    return [
      ...records.map((r) => ({ ...r, state: state(r) })),
      ...rest.map((f) => ({ id: null, at: time(f.name), file: f.name, thumb: null, image: null, name: f.name, state: 'waiting' })),
    ].sort((a, b) => b.at - a.at);
  }
  // 送り出しでの名前（20261228-120001-001.jpg）に入っている、置いた時刻
  function time(name) {
    const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(name);
    return m ? new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6]).getTime() : 0;
  }

  // 戻り値：{ online, photos }
  async function list() {
    const records = await run('readonly', (s) => s.getAll());
    let files = null;
    try { files = await Receive.outbox(); } catch (e) { if (!e.offline) console.error(e); }
    const photos = merge(records, files);
    // 受け取ったことを覚えておく（次に、つながらないときも分かるように）。その間に送り直した写真は変えない
    const received = new Map(records.map((r) => [r.id, r.received]));
    for (const p of photos) if (p.state === 'received' && !received.get(p.id)) await change(p.id, (r) => { if (r.name !== p.name) return false; r.received = true; });
    return { online: files !== null, photos };
  }

  return { OFFLINE, send, add, resend, remove, merge, list };
})();

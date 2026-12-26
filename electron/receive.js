// 写真の受け取り（PC のアプリの外側の中で動かす）。tools/receive/receive.py（Python）と同じ口・同じ置き場所・同じ決まりを Node.js で書いたもの。
// 仕様書の「5. 写真の行き来」と「自分の PC への写真の送信」、口の一覧は tools/receive/README.md。Electron に依存しない（node --test で確かめる）
// - iPhone から：同じ Wi-Fi の https://<PC の IP>:8770/ で受け取りのページ（tools/receive/page.html）を開き、写真を送る。完成画像を受け取る
// - PC のアプリから：この PC の中だけの口 http://127.0.0.1:8771/ で、受け取った写真を読み・消し、完成画像を送り出しに置く
// - 起動するたびに6桁の番号を作る。iPhone からの通信は番号が合うものだけを受け付ける。10回まちがえたら止まる
// - 置き場所はユーザーのフォルダの「Doll Life Atelier」（Python 版と共通）。消すときはゴミ箱に入れない
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const dgram = require('node:dgram');

const LIMIT = 80 * 1024 * 1024; // 1枚の上限（48MP の HEIC・JPEG でも足りる大きさ）
const MAX_FAILS = 10;
const PORT = 8770;
const LOCAL_PORT = 8771;
const KINDS = ['background', 'doll', 'cutout'];
const KIND_NAMES = { background: '背景', doll: 'ドール写真', cutout: '切り抜き' };
const EXT = { JPEG: '.jpg', PNG: '.png', HEIF: '.heic' };
const TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic' };
const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);
// PC の中の口を使ってよいページの場所（公開しているアプリと、開発用のサーバー）
const ALLOWED = new Set([
  'https://warabimochi-succubus-atelier.github.io',
  'http://localhost:8766', 'http://127.0.0.1:8766',
  'https://localhost:8767', 'https://127.0.0.1:8767',
]);
const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors " + [...ALLOWED].join(' '); // 枠の中に出せるのは、撮影ガイドのアプリ（許可した場所）だけ

// ---- 画像の中身（計算だけ） ----

// 形式：'JPEG' / 'PNG' / 'HEIF'。写真でなければ null（動画の ftyp は HEIF とみなさない）
function kindOf(data) {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'JPEG';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'PNG';
  if (data.length >= 12 && data.toString('latin1', 4, 8) === 'ftyp' && HEIF_BRANDS.has(data.toString('latin1', 8, 12))) return 'HEIF';
  return null;
}

function* jpegSegments(data) {
  let i = 2;
  while (i + 4 <= data.length && data[i] === 0xff) {
    const marker = data[i + 1];
    if (marker === 0xff) { i += 1; continue; } // 詰め物
    if (marker === 0xd9 || marker === 0xda) return; // 画像の終わり・画素の始まり（撮影情報はこれより前にある）
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    const length = data.readUInt16BE(i + 2);
    yield [marker, data.subarray(i + 4, i + 2 + length)];
    i += 2 + length;
  }
}

function* pngChunks(data) {
  let i = 8;
  while (i + 8 <= data.length) {
    const length = data.readUInt32BE(i);
    const kind = data.toString('latin1', i + 4, i + 8);
    yield [kind, data.subarray(i + 8, i + 8 + length)];
    if (kind === 'IEND') return;
    i += 12 + length;
  }
}

// 撮影情報（EXIF）の区画があるか。HEIF は調べない（null）
function hasExif(data) {
  const kind = kindOf(data);
  if (kind === 'JPEG') return [...jpegSegments(data)].some(([m, body]) => m === 0xe1 && body.toString('latin1', 0, 6) === 'Exif\0\0');
  if (kind === 'PNG') return [...pngChunks(data)].some(([k]) => k === 'eXIf');
  return null;
}

// 撮影情報や XMP（位置情報を入れられる区画）があるか。送り出す完成画像には、どちらも入れない
function hasMetadata(data) {
  const kind = kindOf(data);
  if (kind === 'JPEG') return [...jpegSegments(data)].some(([m]) => m === 0xe1);
  if (kind === 'PNG') return [...pngChunks(data)].some(([k, body]) => k === 'eXIf' || (['iTXt', 'tEXt', 'zTXt'].includes(k) && body.toString('latin1', 0, 17) === 'XML:com.adobe.xmp'));
  return true; // ほかの形式は送り出さない
}

// 置き場所のファイル名として使ってよいか（区切り・.. ・隠しファイル・知らない拡張子を断る）
function safeName(name) {
  return !!name && !name.includes('/') && !name.includes('\\') && !name.startsWith('.') && path.extname(name) in TYPES;
}

// 日時の文字（Python 版の time.strftime と同じ形）
const pad = (n, w = 2) => String(n).padStart(w, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
function isoLocal(d = new Date()) {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}${pad(a % 60)}`;
}

// ---- 置き場所 ----

// 受け取った写真（received/ と、種類などを書いた index.json）と、送り出し（outbox/）。Python 版と同じ形で読み書きする
class Store {
  constructor(base) {
    this.base = base;
    this.received = path.join(base, 'received');
    this.outbox = path.join(base, 'outbox');
    this.indexPath = path.join(this.received, 'index.json');
    this.count = 0;
    fs.mkdirSync(this.received, { recursive: true });
    fs.mkdirSync(this.outbox, { recursive: true });
  }

  index() {
    try { return JSON.parse(fs.readFileSync(this.indexPath, 'utf8')); } catch { return {}; }
  }

  writeIndex(index) {
    const tmp = this.indexPath.replace(/\.json$/, '.tmp');
    fs.writeFileSync(tmp, JSON.stringify(index, null, 1), 'utf8');
    fs.renameSync(tmp, this.indexPath);
  }

  // ファイル名は端末から来た名前を使わず、こちらで付ける（受け取った日時と通し番号）
  newPath(folder, ext) {
    for (;;) {
      this.count += 1;
      const p = path.join(folder, `${stamp()}-${pad(this.count, 3)}${ext}`);
      if (!fs.existsSync(p)) return p;
    }
  }

  isFile(p) {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }

  // 受け取った写真を置く。戻り値：{ name, exif } か、断るときは { error, status }
  add(data, kind, pair = null) {
    const form = kindOf(data);
    if (!KINDS.includes(kind)) return { status: 400, error: '写真の種類（背景・ドール写真・切り抜き）が分かりません' };
    if (kind === 'cutout') {
      if (form !== 'PNG') return { status: 415, error: '切り抜きが PNG で届きませんでした。フォトライブラリの「オプション」を「現在のフォーマット」にして、もう一度送ってください' };
    } else if (form !== 'JPEG' && form !== 'HEIF') {
      return { status: 415, error: `カメラで撮った写真（JPEG・HEIC）を選んでください${form === 'PNG' ? '。切り抜きの PNG は、ドール写真と組にして送ります' : ''}` };
    }
    const index = this.index();
    if (kind === 'cutout' && (index[pair || '']?.kind !== 'doll' || !safeName(pair) || !this.isFile(path.join(this.received, pair)))) {
      return { status: 409, error: '組にするドール写真が PC にありません。ドール写真から送り直してください' };
    }
    const p = this.newPath(this.received, EXT[form]);
    fs.writeFileSync(p, data);
    index[path.basename(p)] = { kind, pair: kind === 'cutout' ? pair : null, received: isoLocal() };
    this.writeIndex(index);
    return { name: path.basename(p), exif: hasExif(data) };
  }

  list() {
    const index = this.index();
    return fs.readdirSync(this.received).filter((n) => path.extname(n) in TYPES && this.isFile(path.join(this.received, n))).sort().map((n) => {
      const meta = index[n] || {};
      return { name: n, kind: meta.kind ?? null, pair: meta.pair ?? null, received: meta.received ?? null, bytes: fs.statSync(path.join(this.received, n)).size, type: TYPES[path.extname(n)] };
    });
  }

  file(name, folder = this.received) {
    const p = path.join(folder, name);
    return safeName(name) && this.isFile(p) ? p : null;
  }

  // 受け取った写真を消す（ゴミ箱に入れない）。ドール写真を消すと、組の切り抜きも消す。戻り値：消した名前
  delete(name) {
    const index = this.index();
    if (!this.file(name)) return [];
    const names = [name, ...Object.entries(index).filter(([, m]) => m.pair === name).map(([n]) => n)];
    const gone = [];
    for (const n of names) {
      const p = path.join(this.received, n);
      if (this.isFile(p)) { fs.unlinkSync(p); gone.push(n); }
      delete index[n];
    }
    this.writeIndex(index);
    return gone;
  }

  deleteAll() {
    const gone = fs.readdirSync(this.received).filter((n) => path.extname(n) in TYPES && this.isFile(path.join(this.received, n)));
    for (const n of gone) fs.unlinkSync(path.join(this.received, n));
    this.writeIndex({});
    return gone;
  }

  putOutbox(data) {
    const form = kindOf(data);
    if (form !== 'JPEG' && form !== 'PNG') return { status: 415, error: '完成した画像は JPEG か PNG にしてください' };
    // 書き出す画像には撮影情報（特に位置情報）を入れない決まり。入っていたら置かせない
    if (hasMetadata(data)) return { status: 422, error: '撮影情報の入った画像は送り出せません' };
    const p = this.newPath(this.outbox, EXT[form]);
    fs.writeFileSync(p, data);
    return { name: path.basename(p) };
  }

  listOutbox() {
    return fs.readdirSync(this.outbox).filter((n) => path.extname(n) in TYPES && this.isFile(path.join(this.outbox, n))).sort()
      .map((n) => ({ name: n, bytes: fs.statSync(path.join(this.outbox, n)).size, type: TYPES[path.extname(n)] }));
  }

  deleteOutbox(name) {
    const p = this.file(name, this.outbox);
    if (!p) return false;
    fs.unlinkSync(p);
    return true;
  }
}

// ---- 番号 ----

class Code {
  constructor(value) {
    this.value = value || String(crypto.randomInt(1e6)).padStart(6, '0');
    this.boot = crypto.randomBytes(8).toString('hex'); // 起動ごとに変わる印。iPhone のページが、覚えた番号を使ってよいかを決める（秘密ではない）
    this.fails = 0;
  }

  // true：合う / false：違う / null：まちがいが多すぎて止めた
  check(given, log = () => {}) {
    if (this.fails >= MAX_FAILS) return null;
    const a = Buffer.from(String(given || '')), b = Buffer.from(this.value);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    this.fails += 1;
    log(`番号がちがう通信を断りました（${this.fails}回目）`);
    return false;
  }
}

// 受け取りの窓の QR コードに入れる文字。# の後ろは「番号.起動の印の初めの8文字」（撮影ガイドの js/pc-link.js と page.html が読む）。
// 番号を入れなくて済むようにする。# の後ろは通信では送られない。起動の印は、起動し直したあとに古い番号で送らないため
const qrText = (url, code) => `${url}#${code.value}.${code.boot.slice(0, 8)}`;

// ---- 通信 ----

function sendBody(req, res, status, body, ctype, extra = {}) {
  res.writeHead(status, { 'Content-Type': ctype, 'Content-Length': body.length, 'Cache-Control': 'no-store', ...extra });
  res.end(req.method === 'HEAD' ? undefined : body);
}
const sendJson = (req, res, status, obj, extra) => sendBody(req, res, status, Buffer.from(JSON.stringify(obj), 'utf8'), 'application/json; charset=utf-8', extra);

// 中身を読む。大きすぎる・空のときは断って null（断るときも先に読み切る。途中で切ると、端末には通信の失敗としか見えない）
function readBody(req, res, extra) {
  return new Promise((resolve) => {
    const length = Number(req.headers['content-length']) || 0;
    const chunks = [];
    let size = 0, over = !(length > 0 && length <= LIMIT);
    req.on('data', (c) => { size += c.length; if (size > LIMIT) over = true; else if (!over) chunks.push(c); });
    req.on('end', () => {
      if (over) { sendJson(req, res, 413, { error: '大きさが受け取れる範囲を超えています' }, { Connection: 'close', ...extra }); resolve(null); return; }
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => resolve(null));
  });
}

// 中身をためずに読み捨てる（番号がちがう通信。読み切ってから断るのは readBody と同じ理由）
function discardBody(req) {
  return new Promise((resolve) => {
    req.on('end', resolve);
    req.on('error', resolve);
    req.on('close', resolve);
    req.resume();
  });
}

const pathOf = (req) => req.url.split('?')[0];
const nameIn = (p, prefix) => { try { return decodeURIComponent(p.slice(prefix.length)); } catch { return ''; } };
const mb = (n) => (n / 1048576).toFixed(1);

// iPhone 向け（同じ Wi-Fi から。https）：受け取りのページ、送る、完成画像を受け取る
function phoneHandler(store, code, page, log) {
  const checkCode = (req, res, ok = code.check(req.headers['x-code'], log)) => {
    if (ok === null) sendJson(req, res, 403, { error: '番号のまちがいが多いため、止めました。PC のアプリを起動し直してください', stopped: true });
    else if (!ok) sendJson(req, res, 403, { error: '番号がちがいます' });
    return !!ok;
  };
  return async (req, res) => {
    const p = pathOf(req);
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (p === '/') return sendBody(req, res, 200, page, 'text/html; charset=utf-8', { 'Content-Security-Policy': PAGE_CSP, 'Referrer-Policy': 'no-referrer' });
      if (p === '/boot') return sendJson(req, res, 200, { boot: code.boot });
      if (p === '/outbox') { if (checkCode(req, res)) sendJson(req, res, 200, store.listOutbox()); return; }
      if (p.startsWith('/outbox/')) {
        if (!checkCode(req, res)) return;
        const file = store.file(nameIn(p, '/outbox/'), store.outbox);
        if (!file) return sendJson(req, res, 404, { error: 'ありません' });
        sendBody(req, res, 200, fs.readFileSync(file), TYPES[path.extname(file)]);
        log(`送り出し: ${path.basename(file)} を iPhone へ`);
        return;
      }
      return sendJson(req, res, 404, { error: 'ありません' });
    }
    if (req.method === 'POST') {
      if (p !== '/upload') { req.resume(); return sendJson(req, res, 404, { error: 'ありません' }); }
      // 番号は中身を読む前に確かめる。ちがうときは中身をためない（番号を知らない相手に、PC のメモリを使わせない）
      const ok = code.check(req.headers['x-code'], log);
      if (!ok) { await discardBody(req); checkCode(req, res, ok); return; }
      const data = await readBody(req, res);
      if (data === null) return;
      const kind = req.headers['x-kind'];
      let pair = null;
      try { pair = decodeURIComponent(req.headers['x-pair'] || '') || null; } catch { pair = null; }
      const result = store.add(data, kind, pair);
      if (result.error) { const { status, ...rest } = result; return sendJson(req, res, status, rest); }
      const exif = result.exif ? 'あり' : result.exif === false ? 'なし' : '不明（HEIC）';
      log(`受け取り: ${result.name}（${KIND_NAMES[kind]}${pair ? `。${pair} と組` : ''}、${mb(data.length)}MB、撮影情報 ${exif}）`);
      return sendJson(req, res, 200, result);
    }
    if (req.method === 'DELETE') {
      // iPhone で「保存した」を押したら、送り出しから消す
      if (!p.startsWith('/outbox/')) return sendJson(req, res, 404, { error: 'ありません' });
      if (!checkCode(req, res)) return;
      const name = nameIn(p, '/outbox/');
      if (store.deleteOutbox(name)) { log(`送り出しから消した: ${name}（iPhone で保存した）`); return sendJson(req, res, 200, { deleted: [name] }); }
      return sendJson(req, res, 404, { error: 'ありません' });
    }
    req.resume();
    sendJson(req, res, 405, { error: '使えない操作です' });
  };
}

// この PC の中だけの口（http://127.0.0.1）。PC のアプリが、受け取った写真を読み・消し、完成画像を置く
function localHandler(store, log, getPort) {
  // 許可したページの場所からだけ。アドレス欄から直接開いた GET（Origin なし）は許す。
  // ほかのサイトの <img> などの GET にも Origin が付かないので、ブラウザが付ける Sec-Fetch-Site で見分けて断る（ブラウザ以外の通信には付かない）
  // ほかの名前でこの口に届いた通信（DNS の付け替えを使ったもの）は断る
  const allowed = (req) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host !== `127.0.0.1:${getPort()}` && host !== `localhost:${getPort()}`) return false;
    const origin = req.headers.origin;
    if (origin !== undefined) return ALLOWED.has(origin);
    return (req.method === 'GET' || req.method === 'HEAD') && [undefined, 'none', 'same-origin'].includes(req.headers['sec-fetch-site']);
  };
  const cors = (req) => {
    const origin = req.headers.origin;
    if (!ALLOWED.has(origin)) return {};
    const h = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    // 公開のページから、この PC の中を読むことを許す（Chrome の Private Network Access）
    if (req.headers['access-control-request-private-network'] === 'true') h['Access-Control-Allow-Private-Network'] = 'true';
    return h;
  };
  return async (req, res) => {
    const p = pathOf(req), h = cors(req);
    const json = (status, obj) => sendJson(req, res, status, obj, h);
    if (req.method === 'OPTIONS') {
      const ok = ALLOWED.has(req.headers.origin);
      res.writeHead(ok ? 204 : 403, ok ? { ...h, 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', 'Content-Length': 0 } : { 'Content-Length': 0 });
      return res.end();
    }
    if (!allowed(req)) { req.resume(); return json(403, { error: 'このページからは使えません' }); }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (p === '/list') return json(200, { photos: store.list(), folder: store.received });
      if (p.startsWith('/file/')) {
        const file = store.file(nameIn(p, '/file/'));
        return file ? sendBody(req, res, 200, fs.readFileSync(file), TYPES[path.extname(file)], h) : json(404, { error: 'ありません' });
      }
      if (p === '/outbox') return json(200, store.listOutbox());
      return json(404, { error: 'ありません' });
    }
    if (req.method === 'DELETE') {
      if (p.startsWith('/file/')) {
        const gone = store.delete(nameIn(p, '/file/'));
        if (gone.length) log(`消した: ${gone.join(', ')}`);
        return json(gone.length ? 200 : 404, { deleted: gone });
      }
      if (p === '/all') {
        const gone = store.deleteAll();
        log(`受け取った写真をすべて消した（${gone.length}枚）`);
        return json(200, { deleted: gone });
      }
      if (p.startsWith('/outbox/')) {
        const name = nameIn(p, '/outbox/'), ok = store.deleteOutbox(name);
        return json(ok ? 200 : 404, { deleted: ok ? [name] : [] });
      }
      return json(404, { error: 'ありません' });
    }
    if (req.method === 'POST') {
      if (p !== '/outbox') { req.resume(); return json(404, { error: 'ありません' }); }
      const data = await readBody(req, res, h);
      if (data === null) return;
      const result = store.putOutbox(data);
      if (result.error) { const { status, ...rest } = result; return json(status, rest); }
      log(`送り出しに置いた: ${result.name}（${mb(data.length)}MB）`);
      return json(200, result);
    }
    req.resume();
    json(405, { error: '使えない操作です' });
  };
}

const listen = (server, port, host) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, host, () => { server.off('error', reject); resolve(server.address().port); });
});

// iPhone 向け（tls が { cert, key } なら https）と、この PC の中だけの2つのサーバーを動かす。
// 口が使われているとき（Python 版が動いているときなど）は、開いた口を閉じてから投げる（code：'EADDRINUSE'）
async function start({ store, code, page, port = PORT, localPort = LOCAL_PORT, tls = null, log = () => {} }) {
  let actualLocal = localPort;
  const local = http.createServer(localHandler(store, log, () => actualLocal));
  const phoneFn = phoneHandler(store, code, page, log);
  const phone = tls ? https.createServer({ cert: tls.cert, key: tls.key }, phoneFn) : http.createServer(phoneFn);
  for (const s of [phone, local]) { s.requestTimeout = 10 * 60 * 1000; s.headersTimeout = 60 * 1000; }
  try {
    actualLocal = await listen(local, localPort, '127.0.0.1');
    const actualPhone = await listen(phone, port, '0.0.0.0');
    return { phone, local, port: actualPhone, localPort: actualLocal, close: () => Promise.all([phone, local].map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r()); }))) };
  } catch (e) {
    for (const s of [phone, local]) if (s.listening) s.close();
    throw e;
  }
}

// ---- 証明書と IP アドレス ----

// 外へ出るときに使う自分の IP アドレス（実際には送信しない）。分からなければ null
function lanAddress() {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => { s.close(); resolve(null); });
    try {
      s.connect(9, '192.0.2.1', () => {
        let ip = null;
        try { ip = s.address().address; } catch { ip = null; }
        s.close();
        resolve(ip && ip !== '0.0.0.0' ? ip : null);
      });
    } catch { resolve(null); }
  });
}

// この PC だけで使う自己署名証明書。IP アドレスが変わったときと、期限（1年）が近いときに作り直す。
// Python 版と同じファイル（cert/cert.pem・key.pem・hosts.txt）を使うので、どちらで作った証明書もそのまま使える
async function certificate(folder, ip) {
  fs.mkdirSync(folder, { recursive: true });
  const cert = path.join(folder, 'cert.pem'), key = path.join(folder, 'key.pem'), hosts = path.join(folder, 'hosts.txt');
  const names = `DNS:localhost,IP:127.0.0.1${ip ? `,IP:${ip}` : ''}`;
  const fresh = [cert, key, hosts].every((f) => fs.existsSync(f)) && fs.readFileSync(hosts, 'utf8') === names
    && Date.now() - fs.statSync(cert).mtimeMs < 330 * 86400 * 1000;
  if (!fresh) {
    const selfsigned = require('selfsigned'); // 証明書を作るときだけ読む（テストでは使わない）
    const altNames = [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }, ...(ip ? [{ type: 7, ip }] : [])];
    const pems = await selfsigned.generate([{ name: 'commonName', value: 'doll-life-receive' }], {
      keySize: 2048,
      algorithm: 'sha256',
      notAfterDate: new Date(Date.now() + 365 * 86400 * 1000),
      extensions: [
        { name: 'basicConstraints', cA: false, critical: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames },
      ],
    });
    fs.writeFileSync(key, pems.private, { mode: 0o600 });
    fs.writeFileSync(cert, pems.cert);
    fs.writeFileSync(hosts, names);
  }
  return { cert: fs.readFileSync(cert), key: fs.readFileSync(key) };
}

// 受け取りのページ（tools/receive/page.html。zip では外側のファイルの横に置く）
function readPage(dir = __dirname) {
  for (const p of [path.join(dir, 'page.html'), path.join(dir, '..', 'tools', 'receive', 'page.html')]) {
    if (fs.existsSync(p)) return fs.readFileSync(p);
  }
  throw new Error('受け取りのページ（page.html）が見つかりません');
}

const defaultBase = () => path.join(os.homedir(), 'Doll Life Atelier');

module.exports = { PORT, LOCAL_PORT, ALLOWED, kindOf, hasExif, hasMetadata, safeName, qrText, Store, Code, start, lanAddress, certificate, readPage, defaultBase };

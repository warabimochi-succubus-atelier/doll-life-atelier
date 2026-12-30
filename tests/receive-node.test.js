// PC のアプリの外側の受け取り（electron/receive.js）。tools/receive/test_receive.py と同じことを確かめる（Python 版と同じ口・同じ決まり）。
// 一時フォルダに置き、空いているポートで2つのサーバーを動かす（iPhone 向けの口は、テストでは https にしない）。写真はここで組み立てた小さなデータ
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const Receive = require('../electron/receive');

const ORIGIN = 'https://warabimochi-succubus-atelier.github.io';
const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

function jpeg({ exif = false, app1 = null } = {}) {
  const parts = [Buffer.from([0xff, 0xd8, 0xff, 0xe0]), u16(16), Buffer.from('JFIF\0'), Buffer.alloc(9)];
  if (exif) { const p = Buffer.concat([Buffer.from('Exif\0\0II*\0'), Buffer.alloc(8)]); parts.push(Buffer.from([0xff, 0xe1]), u16(p.length + 2), p); }
  if (app1) parts.push(Buffer.from([0xff, 0xe1]), u16(app1.length + 2), app1);
  parts.push(Buffer.from([0xff, 0xda]), u16(8), Buffer.alloc(6), Buffer.from([0x12, 0x34, 0xff, 0xd9]));
  return Buffer.concat(parts);
}
function png(chunks = []) {
  const chunk = (kind, data) => Buffer.concat([u32(data.length), Buffer.from(kind, 'latin1'), data, Buffer.alloc(4)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)),
    ...chunks.map(([k, d]) => chunk(k, Buffer.from(d, 'latin1'))), chunk('IDAT', Buffer.from('x')), chunk('IEND', Buffer.alloc(0))]);
}
const heic = () => Buffer.concat([u32(24), Buffer.from('ftypheic'), Buffer.alloc(12)]);

test('画像の形式と撮影情報の見分け方（Python 版と同じ）', () => {
  assert.equal(Receive.kindOf(jpeg()), 'JPEG');
  assert.equal(Receive.kindOf(png()), 'PNG');
  assert.equal(Receive.kindOf(heic()), 'HEIF');
  assert.equal(Receive.kindOf(Buffer.concat([u32(24), Buffer.from('ftypqt  '), Buffer.alloc(12)])), null); // 動画
  assert.equal(Receive.kindOf(Buffer.from('GIF89a')), null);
  assert.equal(Receive.hasExif(jpeg({ exif: true })), true);
  assert.equal(Receive.hasExif(jpeg()), false);
  assert.equal(Receive.hasExif(png([['eXIf', 'II*\0']])), true);
  assert.equal(Receive.hasExif(png()), false);
  assert.equal(Receive.hasExif(heic()), null);
  assert.equal(Receive.hasMetadata(jpeg()), false);
  assert.equal(Receive.hasMetadata(jpeg({ exif: true })), true);
  assert.equal(Receive.hasMetadata(jpeg({ app1: Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>') })), true);
  assert.equal(Receive.hasMetadata(png([['iTXt', 'XML:com.adobe.xmp\0...']])), true);
  assert.equal(Receive.hasMetadata(png([['tEXt', 'Software\0x']])), false);
  assert.equal(Receive.hasMetadata(heic()), true);
  for (const bad of ['', '../x.jpg', 'a/b.jpg', 'a\\b.jpg', '.x.jpg', 'index.json', 'a.exe']) assert.equal(Receive.safeName(bad), false, bad);
  assert.equal(Receive.safeName('20261219-120000-001.jpg'), true);
});

test('ページの場所の許可と、受け取りのページは Python 版と同じ', () => {
  const py = fs.readFileSync(path.join(__dirname, '..', 'tools', 'receive', 'receive.py'), 'utf8');
  const allowed = py.match(/ALLOWED = \{([\s\S]*?)\}/)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual([...Receive.ALLOWED].sort(), allowed.sort());
  assert.equal(Receive.PORT, Number(py.match(/'--port', type=int, default=(\d+)/)[1]));
  assert.equal(Receive.LOCAL_PORT, Number(py.match(/'--local-port', type=int, default=(\d+)/)[1]));
  const page = Receive.readPage().toString();
  assert.ok(page.includes('写真の受け取り'));
  for (const id of ['bg', 'dolls']) assert.match(page, new RegExp(`<input id="${id}" type="file" accept="image/\\*" multiple>`)); // 背景もドール写真も、まとめて選べる
});

test('QR コードの文字：撮影ガイドのアプリと受け取りのページが、番号と起動の印を読める', () => {
  const { PcLink, QrRead } = require('./load').load(), Qr = require('../electron/qr'), code = new Receive.Code('012345');
  const text = Receive.qrText('https://192.168.0.5:8770/', code), link = PcLink.parse(QrRead.decode(Qr.encode(text)));
  assert.equal(link.url, text);
  assert.equal(link.code, `012345.${code.boot.slice(0, 8)}`);
  assert.equal(PcLink.PORT, Receive.PORT);
  assert.match(Receive.readPage().toString(), /location\.hash\.match\(\/\^#\(\\d\{6\}\)/);
});

// 2つのサーバーを動かして、口を確かめる
async function withServers(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doa-receive-'));
  const store = new Receive.Store(dir), code = new Receive.Code('123456');
  const s = await Receive.start({ store, code, page: Receive.readPage(), port: 0, localPort: 0 });
  const request = (port, method, p, body = null, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(body ? { 'Content-Length': body.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const data = Buffer.concat(chunks);
        resolve({ status: res.statusCode, body: /json/.test(res.headers['content-type'] || '') ? JSON.parse(data) : data, headers: res.headers });
      });
    });
    req.on('error', reject);
    req.end(body || undefined);
  });
  const t = {
    store, code, port: s.port, localPort: s.localPort,
    phone: (method, p, body, headers) => request(s.port, method, p, body, headers),
    upload: (data, kind, c = '123456') => request(s.port, 'POST', '/upload', data, { 'X-Code': c, 'X-Kind': kind }),
    local: (method, p, body = null, { origin = ORIGIN, headers = {} } = {}) => request(s.localPort, method, p, body, { ...(origin ? { Origin: origin } : {}), ...headers }),
  };
  try { await fn(t); } finally { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('受け取りのページと起動の印', () => withServers(async (t) => {
  const r = await t.phone('GET', '/');
  assert.equal(r.status, 200);
  assert.ok(r.body.toString().includes('写真の受け取り'));
  assert.match(r.headers['content-security-policy'], /connect-src 'self'/);
  // 枠の中に出せるのは、許可した場所（撮影ガイドのアプリ）だけ
  assert.deepEqual(r.headers['content-security-policy'].match(/frame-ancestors ([^;]*)/)[1].split(' ').sort(), [...Receive.ALLOWED].sort());
  assert.equal((await t.phone('GET', '/boot')).body.boot, t.code.boot);
}));

test('送った写真が一覧に出て、中身を読める', () => withServers(async (t) => {
  const up = await t.upload(jpeg({ exif: true }), 'background');
  assert.equal(up.status, 200);
  assert.equal(up.body.exif, true);
  const list = await t.local('GET', '/list');
  assert.equal(list.status, 200);
  const [photo] = list.body.photos;
  assert.equal(photo.kind, 'background');
  assert.match(photo.received, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d{4}$/); // Python 版と同じ形
  assert.deepEqual((await t.local('GET', `/file/${photo.name}`)).body, jpeg({ exif: true }));
}));

test('番号を10回まちがえたら止まる', () => withServers(async (t) => {
  for (let i = 0; i < 10; i++) assert.equal((await t.upload(jpeg(), 'background', null, '000000')).status, 403);
  const r = await t.upload(jpeg(), 'background'); // 正しい番号でも、止まったまま
  assert.equal(r.status, 403);
  assert.equal(r.body.stopped, true);
}));

test('番号がちがう送信は、中身をためずに断る', () => withServers(async (t) => {
  const size = 40 * 1048576, chunk = Buffer.alloc(1048576), held = () => process.memoryUsage().arrayBuffers, before = held();
  require('node:v8').setFlagsFromString('--expose-gc');
  const gc = require('node:vm').runInNewContext('gc'); // 使い終わった分を数えないように、片付けさせてから測る
  let most = 0;
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: '/upload', headers: { 'Content-Length': size, 'X-Code': '000000', 'X-Kind': 'doll' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    (async () => {
      for (let i = 0; i < 40; i++) {
        if (i === 39) { assert.equal(t.code.fails, 1); gc(); most = held() - before; } // 読み切る前に、番号を確かめ終えている
        if (!req.write(chunk)) await new Promise((r) => req.once('drain', r));
      }
      req.end();
    })().catch(reject);
  });
  assert.equal(status, 403); // 読み切ってから断る（端末に理由が届く）
  assert.ok(most < 20 * 1048576, `${most}`);
  assert.deepEqual(t.store.list(), []);
}));

test('写真の種類', () => withServers(async (t) => {
  assert.equal((await t.upload(png(), 'background')).status, 415); // 切り抜いた画像は受け付けない
  assert.equal((await t.upload(png(), 'doll')).status, 415);
  assert.equal((await t.upload(png(), 'cutout')).status, 400); // 前の版の、切り抜きを組で送る種類
  assert.equal((await t.upload(jpeg(), 'other')).status, 400);
  assert.equal((await t.upload(heic(), 'doll')).status, 200);
}));

test('消し方', () => withServers(async (t) => {
  const doll = (await t.upload(jpeg({ exif: true }), 'doll')).body;
  const bg = (await t.upload(jpeg({ exif: true }), 'background')).body;
  const del = await t.local('DELETE', `/file/${doll.name}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body.deleted, [doll.name]);
  assert.deepEqual((await t.local('GET', '/list')).body.photos.map((p) => p.name), [bg.name]);
  assert.equal((await t.local('DELETE', `/file/${doll.name}`)).status, 404);
  assert.deepEqual((await t.local('DELETE', '/all')).body.deleted, [bg.name]);
  assert.deepEqual((await t.local('GET', '/list')).body.photos, []);
  // 置き場所の index.json は Python 版と同じ形
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t.store.received, 'index.json'), 'utf8')), {});
}));

test('PC の中の口は、許したページからだけ', () => withServers(async (t) => {
  await t.upload(jpeg(), 'background');
  assert.equal((await t.local('GET', '/list', null, { origin: 'https://example.com' })).status, 403);
  assert.equal((await t.local('GET', '/list', null, { origin: null })).status, 200); // アドレス欄から直接
  assert.equal((await t.local('DELETE', '/all', null, { origin: null })).status, 403); // 消すのは許したページからだけ
  // ほかのサイトの <img> など（Origin は付かないが、ブラウザが Sec-Fetch-Site を付ける）
  for (const [site, status] of [['cross-site', 403], ['same-site', 403], ['none', 200], ['same-origin', 200]]) {
    assert.equal((await t.local('GET', '/list', null, { origin: null, headers: { 'Sec-Fetch-Site': site } })).status, status, site);
  }
  assert.equal((await t.local('GET', '/list', null, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 200); // 許したページは cross-site でも使える
  assert.equal((await t.local('GET', '/list', null, { headers: { Host: 'evil.example:8771' } })).status, 403); // DNS の付け替え
  const pre = await t.local('OPTIONS', '/all', null, { headers: { 'Access-Control-Request-Method': 'DELETE', 'Access-Control-Request-Private-Network': 'true' } });
  assert.equal(pre.status, 204);
  assert.match(pre.headers['access-control-allow-methods'], /DELETE/);
  assert.equal(pre.headers['access-control-allow-private-network'], 'true');
  assert.equal(pre.headers['access-control-allow-origin'], ORIGIN);
  assert.equal((await t.local('OPTIONS', '/all', null, { origin: 'https://example.com' })).status, 403);
}));

test('置き場所の外を指す名前は断る', () => withServers(async (t) => {
  assert.equal((await t.local('GET', '/file/..%2Findex.json')).status, 404);
  assert.equal((await t.local('GET', '/file/index.json')).status, 404);
  assert.equal((await t.local('DELETE', '/file/..%5Cx.jpg')).status, 404);
  assert.equal((await t.local('GET', '/file/%E0%A4%A')).status, 404); // 壊れた % の並び
}));

test('送り出し：撮影情報の入った画像は置けない。iPhone は番号で受け取り、「PC から消す」で消す', () => withServers(async (t) => {
  assert.equal((await t.local('POST', '/outbox', jpeg({ exif: true }))).status, 422);
  assert.equal((await t.local('POST', '/outbox', heic())).status, 415);
  assert.equal((await t.local('POST', '/outbox', jpeg(), { origin: null })).status, 403);
  const put = await t.local('POST', '/outbox', jpeg());
  assert.equal(put.status, 200);
  const name = put.body.name;
  assert.equal((await t.phone('GET', '/outbox')).status, 403);
  assert.deepEqual((await t.phone('GET', '/outbox', null, { 'X-Code': '123456' })).body.map((o) => o.name), [name]);
  assert.deepEqual((await t.phone('GET', `/outbox/${name}`, null, { 'X-Code': '123456' })).body, jpeg());
  assert.equal((await t.phone('DELETE', `/outbox/${name}`, null, { 'X-Code': '123456' })).status, 200);
  assert.deepEqual((await t.local('GET', '/outbox')).body, []);
}));

test('壊れた通信と、空・大きすぎる中身', () => withServers(async (t) => {
  // http の口へ https で来た通信（TLS の始まり）にも、落ちずに 400 を返す
  const data = await new Promise((resolve, reject) => {
    const sock = net.connect(t.localPort, '127.0.0.1', () => sock.write(Buffer.concat([Buffer.from([0x16, 0x03, 0x01, 0x00, 0xa5]), Buffer.from(' garbage HTTP/9\r\n\r\n')])));
    sock.once('data', (d) => { sock.destroy(); resolve(d); });
    sock.on('error', reject);
  });
  assert.match(data.toString('latin1', 0, 20), /^HTTP\/1\.[01] 400/);
  assert.equal((await t.phone('POST', '/upload', null, { 'X-Code': '123456', 'X-Kind': 'background' })).status, 413);
  assert.equal((await t.local('GET', '/list')).status, 200); // そのあとも動いている
}));

// fs.writeFileSync を、name に合う名前のファイルだけ、途中まで書いて失敗させる（空きが足りないとき）
async function withWriteError(name, code, fn) {
  const real = fs.writeFileSync;
  fs.writeFileSync = (p, data, ...rest) => {
    if (!name.test(path.basename(p))) return real(p, data, ...rest);
    real(p, data.slice(0, 5));
    throw Object.assign(new Error(`${code}: write`), { code });
  };
  try { await fn(); } finally { fs.writeFileSync = real; }
}
const photosIn = (dir) => fs.readdirSync(dir).filter((n) => n.endsWith('.jpg'));

test('保存できないときも答えを返し、書きかけを残さない', { timeout: 10000 }, () => withServers(async (t) => {
  for (const [name, code, status] of [[/\.jpg$/, 'ENOSPC', 507], [/^index\.tmp$/, 'ENOSPC', 507], [/\.jpg$/, 'EACCES', 500]]) {
    await withWriteError(name, code, async () => {
      const r = await t.upload(jpeg({ exif: true }), 'doll');
      assert.equal(r.status, status);
      assert.match(r.body.error, code === 'ENOSPC' ? /空き容量/ : /EACCES/);
      assert.deepEqual(photosIn(t.store.received), []);
    });
  }
  await withWriteError(/\.jpg$/, 'ENOSPC', async () => {
    const r = await t.local('POST', '/outbox', jpeg());
    assert.equal(r.status, 507);
    assert.equal(r.headers['access-control-allow-origin'], ORIGIN); // 付けないと、ページには「つながらない」としか見えない
    assert.deepEqual(photosIn(t.store.outbox), []);
  });
  assert.equal((await t.upload(jpeg(), 'doll')).status, 200); // そのあとも動いている
}));

test('index.json が壊れても、写真は種類なしで一覧に出て、消せる', () => withServers(async (t) => {
  const { name } = (await t.upload(jpeg({ exif: true }), 'doll')).body;
  fs.writeFileSync(t.store.indexPath, '{broken');
  await t.upload(jpeg(), 'background');
  assert.deepEqual((await t.local('GET', '/list')).body.photos.map((p) => p.kind), [null, 'background']);
  assert.deepEqual((await t.local('DELETE', `/file/${name}`)).body.deleted, [name]);
  assert.equal(photosIn(t.store.received).length, 1);
}));

test('口が使われているときは、開いた口を閉じて EADDRINUSE を投げる', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doa-receive-'));
  const busy = net.createServer();
  await new Promise((r) => busy.listen(0, '0.0.0.0', r));
  const opts = { store: new Receive.Store(dir), code: new Receive.Code('123456'), page: Buffer.from('x'), port: busy.address().port, localPort: 0 };
  await assert.rejects(Receive.start(opts), { code: 'EADDRINUSE' });
  busy.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

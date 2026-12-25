// PC のアプリの外側：前の名前のフォルダからデータを写す（electron/migrate.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Migrate = require('../electron/migrate');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doa-移行-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (f, text) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  const get = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  return { dir, put, get, has: (f) => fs.existsSync(path.join(dir, f)), old: Migrate.OLD_NAME, to: path.join(dir, 'New Name') };
}

test('受け取りの置き場所：前の名前から1回だけ写し、元は残す。更新日時も写す', (t) => {
  const s = setup(t);
  assert.equal(Migrate.receiveBase(s.to), false); // 前のフォルダがない
  assert.equal(s.has('New Name'), false);
  s.put(`${s.old}/received/写真.jpg`, 'a');
  const cert = s.put(`${s.old}/cert/cert.pem`, 'c'), date = new Date(2026, 0, 2);
  fs.utimesSync(cert, date, date);
  assert.equal(Migrate.receiveBase(s.to), true);
  assert.equal(s.get('New Name/received/写真.jpg'), 'a');
  assert.equal(fs.statSync(path.join(s.to, 'cert/cert.pem')).mtime.getTime(), date.getTime());
  assert.equal(s.get(`${s.old}/received/写真.jpg`), 'a');
  // 2回目は写さない（新しい方で消した写真が戻らない）
  fs.rmSync(path.join(s.to, 'received/写真.jpg'));
  assert.equal(Migrate.receiveBase(s.to), false);
  assert.equal(s.has('New Name/received/写真.jpg'), false);
});

test('アプリのデータ：フォルダが先にできていても、使う前なら写す。キャッシュは写さない', (t) => {
  const s = setup(t);
  s.put(`${s.old}/Local State`, 'state');
  s.put(`${s.old}/IndexedDB/x/1.log`, 'db');
  s.put(`${s.old}/models/m.onnx`, 'model');
  s.put(`${s.old}/Cache/big`, 'x');
  s.put('New Name/lockfile', '');
  s.put('New Name.copying/half', 'x'); // 前に途中で止まった写しかけ
  assert.equal(Migrate.userData(s.to), true);
  for (const [f, v] of [['Local State', 'state'], ['IndexedDB/x/1.log', 'db'], ['models/m.onnx', 'model'], ['lockfile', '']]) assert.equal(s.get(`New Name/${f}`), v);
  assert.equal(s.has('New Name/Cache'), false);
  assert.equal(s.has('New Name/half'), false);
  assert.equal(s.has('New Name.copying'), false);
  s.put('New Name/IndexedDB/x/1.log', 'new');
  assert.equal(Migrate.userData(s.to), false); // もう使っている
  assert.equal(s.get('New Name/IndexedDB/x/1.log'), 'new');
});

test('アプリのデータ：前のフォルダに印のファイルがまだなくても写す', (t) => {
  const s = setup(t);
  s.put(`${s.old}/IndexedDB/x/1.log`, 'db');
  assert.equal(Migrate.userData(s.to), true);
  assert.equal(s.get('New Name/IndexedDB/x/1.log'), 'db');
});

test('写せなかったら、写しかけを残さずに失敗し、次にやり直せる', (t) => {
  const s = setup(t);
  s.put(`${s.old}/Local State`, 'state');
  s.put(`${s.old}/models/m.onnx`, 'model');
  t.mock.method(fs, 'copyFileSync', () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  assert.throws(() => Migrate.userData(s.to), { code: 'EBUSY' });
  assert.equal(s.has('New Name.copying'), false);
  assert.equal(s.has('New Name/Local State'), false);
  t.mock.restoreAll();
  assert.equal(Migrate.userData(s.to), true);
  assert.equal(s.get('New Name/models/m.onnx'), 'model');
});

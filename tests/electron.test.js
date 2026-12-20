// PC のアプリの外側（electron/）の決まり：開ける場所、版、名前、ページに渡す関数
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./load');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const shell = require('../electron/shell');
const pkg = JSON.parse(read('electron/package.json'));
const { APP_INFO } = load();

test('窓の中で開けるのは、公開しているアプリの場所と、つながらないときの案内だけ', () => {
  const offline = 'file:///C:/app/resources/app.asar/offline.html';
  assert.ok(shell.allowed(shell.APP_URL));
  assert.ok(shell.allowed(`${shell.APP_URL}#take/abc`));
  assert.ok(shell.allowed(`${shell.APP_BASE}index.html`));
  assert.ok(shell.allowed(`${offline}#x`, offline));
  for (const u of [
    'https://warabimochi-succubus-atelier.github.io/other-app/pc.html', // 同じドメインのほかのアプリ
    'http://warabimochi-succubus-atelier.github.io/doll-outing-atelier/pc.html', // https でない
    'https://example.com/doll-outing-atelier/pc.html',
    'https://warabimochi-succubus-atelier.github.io.example.com/doll-outing-atelier/',
    'file:///C:/Windows/system32/',
    'javascript:alert(1)',
    'not a url',
  ]) assert.equal(shell.allowed(u, offline), false, u);
  assert.equal(shell.allowed(offline), false); // 案内のファイルは、渡したときだけ
  // 開発中の手元のページは、この PC の中の http だけ
  const dev = 'http://localhost:8766/';
  assert.ok(shell.allowed(`${dev}pc.html`, offline, dev));
  assert.equal(shell.allowed(`${dev}pc.html`, offline), false);
  assert.equal(shell.allowed('http://localhost:9999/pc.html', offline, dev), false);
  assert.equal(shell.allowed('http://192.168.0.2:8766/pc.html', offline, 'http://192.168.0.2:8766/'), false);
  assert.equal(shell.devUrl('https://localhost:8766/'), false);
});

test('版の比べ方と、つながらないことによる失敗の見分け方', () => {
  assert.ok(shell.compare('1.0.0', '1.0.1') < 0);
  assert.ok(shell.compare('1.10.0', '1.9.9') > 0);
  assert.equal(shell.compare('2.0', '2.0.0'), 0);
  for (const code of [-2, -7, -21, -105, -106, -118]) assert.ok(shell.offline(code), String(code));
  for (const code of [0, -3, -300, -501]) assert.equal(shell.offline(code), false, String(code)); // -3 は取り消し
});

test('外側の名前・版・道具の版：名前は js/app-info.js と同じ。道具は版を固定する。画面が求める版は外側の版以下', () => {
  assert.equal(pkg.productName, APP_INFO.name);
  assert.ok(!pkg.description.includes(APP_INFO.name));
  for (const [name, v] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) assert.match(v, /^\d+\.\d+\.\d+$/, name);
  const min = read('pc/app.js').match(/const SHELL_MIN = '([\d.]+)'/)[1];
  assert.ok(shell.compare(min, pkg.version) <= 0, `SHELL_MIN ${min} が外側の版 ${pkg.version} より新しい`);
  // zip に入れるのは外側のファイルだけ（node_modules やテストは入れない）
  for (const f of pkg.build.files) {
    if (typeof f === 'string' && f.startsWith('!')) continue; // 入れないもの（onnxruntime-node の Windows x64 のほかの分）
    if (typeof f === 'string') assert.ok(fs.existsSync(path.join(ROOT, 'electron', f)), f);
    else for (const name of f.filter) assert.ok(fs.existsSync(path.join(ROOT, 'electron', f.from, name)), name); // 受け取りのページ（tools/receive/page.html）
  }
  // 外側の .js と .html は、どれも zip に入れる
  const listed = pkg.build.files.filter((f) => typeof f === 'string');
  // onnxruntime-node のネイティブのファイル（.node・DLL）は asar の外に出す
  assert.deepEqual(pkg.build.asarUnpack, ['node_modules/onnxruntime-node/bin/**']);
  for (const f of fs.readdirSync(path.join(ROOT, 'electron'))) if (/\.(js|html)$/.test(f)) assert.ok(listed.includes(f), `${f} が build.files にない`);
});

test('外側の守り：nodeIntegration を使わず、決めた関数だけをページに渡す', () => {
  const main = read('electron/main.js'), preload = read('electron/preload.js');
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /setPermissionRequestHandler/);
  // ページに渡す関数の名前（増やすときは、仕様書の「ページに渡す関数」とこのテストを直す）
  const names = [...preload.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
  assert.deepEqual(names, ['version', 'openReleases', 'retry', 'showReceive', 'cutout']);
  // 切り抜きは、窓の中の公開しているアプリからだけ受け付ける
  assert.match(main, /const fromApp = \(e\) => Boolean\(win\) && e\.sender === win\.webContents && allowed\(/);
  for (const ch of ['doa:cutout-has', 'doa:cutout-download', 'doa:cutout-run', 'doa:cutout-state', 'doa:cutout-reset']) assert.match(main, new RegExp(`ipcMain\\.handle\\('${ch}', \\(e[^)]*\\) => answer\\(e,`), ch);
  // 受け取りの番号は、受け取りの窓（外側のファイル）だけが読める
  assert.match(main, /if \(!receiveWin \|\| e\.sender !== receiveWin\.webContents\) return null;/);
  assert.doesNotMatch(preload, /receive-info/);
  // 外のアドレスを書いてよいのは shell.js と、Python 版と同じ許可の一覧を持つ receive.js だけ
  for (const f of ['electron/main.js', 'electron/preload.js', 'electron/offline.html', 'electron/receive.html', 'electron/receive-preload.js', 'electron/cutout.js']) assert.doesNotMatch(read(f), /https?:\/\/[a-z]/, f);
});

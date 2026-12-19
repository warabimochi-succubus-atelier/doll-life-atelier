// アプリのファイルどうしの食い違いを見つける（名前・版・オフライン用のファイルの一覧）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./load');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { APP_INFO } = load();
const html = read('index.html'), manifest = JSON.parse(read('manifest.webmanifest'));
const assets = [...read('sw.js').match(/const ASSETS = \[([\s\S]*?)\]/)[1].matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]);

test('アプリの名前：定数を参照できないファイルも、js/app-info.js と同じにする', () => {
  assert.equal(manifest.name, APP_INFO.name);
  assert.equal(manifest.short_name, APP_INFO.shortName);
  assert.equal(html.match(/<title>(.*?)<\/title>/)[1], APP_INFO.name);
  assert.equal(html.match(/apple-mobile-web-app-title" content="(.*?)"/)[1], APP_INFO.shortName);
  // 名前を書いてよいのは、この定数とタイトルだけ
  assert.equal(html.split(APP_INFO.name).length - 1, 1);
});

test('オフライン用の一覧に、画面が使うファイルがすべてある', () => {
  const used = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]);
  for (const f of [...used, ...manifest.icons.map((i) => i.src)]) assert.ok(assets.includes(f), `${f} が sw.js の ASSETS にない`);
  for (const f of assets.filter(Boolean)) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} がない`);
  for (const f of fs.readdirSync(path.join(ROOT, 'js'))) assert.ok(assets.includes(`js/${f}`), `js/${f} が sw.js の ASSETS にない`);
});

// 例外：機械学習のファイル（js/depth-model.js）だけは、版を固定した外のアドレスから取る（CLAUDE.md・SPECIFICATION.md）
const ML_HOSTS = ['https://cdn.jsdelivr.net', 'https://huggingface.co', 'https://*.hf.co'];
test('外部のファイルを読み込まない（機械学習のファイルだけは例外）', () => {
  for (const f of ['index.html', 'css/style.css', 'sw.js', ...fs.readdirSync(path.join(ROOT, 'js')).map((x) => `js/${x}`)]) {
    if (f === 'js/depth-model.js') continue;
    let text = read(f).replaceAll('http://www.w3.org/2000/svg', '');
    if (f === 'index.html') for (const h of ML_HOSTS) text = text.replace(` ${h}`, '');
    assert.doesNotMatch(text, /https?:\/\/[a-z]/, f);
  }
  // 取るアドレスは版を固定し、ハッシュを持つ
  const model = read('js/depth-model.js'), urls = [...model.matchAll(/https:\/\/[^'`\s]+/g)].map((m) => m[0]);
  assert.ok(urls.length >= 2);
  for (const u of urls) assert.match(u, /^https:\/\/(cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\d+\.\d+\.\d+\/|huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/)/, u);
  assert.equal([...model.matchAll(/sha256: '[0-9a-f]{64}'/g)].length, 4);
});

test('Service Worker は検証用のページ（prototypes/）と PC のアプリを扱わず、アプリのページは扱う', () => {
  const vm = require('node:vm');
  const listeners = {};
  const self = { location: new URL('https://example.test/app/sw.js'), addEventListener: (type, f) => { listeners[type] = f; } };
  const ctx = vm.createContext({ self, URL, importScripts: () => vm.runInContext(read('js/version.js'), ctx) });
  vm.runInContext(read('sw.js'), ctx);
  const handled = (url, mode = 'navigate') => {
    let responded = false;
    listeners.fetch({ request: { method: 'GET', url, mode }, respondWith: (p) => { responded = true; p.catch(() => {}); } }); // 応答の中身（caches）までは確かめない
    return responded;
  };
  assert.equal(handled('https://example.test/app/prototypes/height-check/'), false);
  assert.equal(handled('https://example.test/app/prototypes/height-check/vendor/xr/xr.js', 'no-cors'), false);
  // PC のアプリ（pc.html と pc/）も扱わない（iPhone の PWA のキャッシュに入れない）
  assert.equal(handled('https://example.test/app/pc.html'), false);
  assert.equal(handled('https://example.test/app/pc.html?x=1'), false);
  assert.equal(handled('https://example.test/app/pc/app.js', 'no-cors'), false);
  assert.equal(handled('https://example.test/app/'), true);
  assert.equal(handled('https://example.test/app/js/app.js', 'no-cors'), true);
});

// PC のアプリ（pc.html）：iPhone の PWA に入れない。名前は js/app-info.js から。読み込むファイルがある
test('PC のアプリの入口は、iPhone の PWA のキャッシュに入れない', () => {
  const pc = read('pc.html');
  assert.equal(pc.match(/<title>(.*?)<\/title>/)[1], `${APP_INFO.name}（PC）`);
  assert.ok(!assets.includes('pc.html'));
  assert.ok(!assets.some((a) => a.startsWith('pc/')));
  assert.doesNotMatch(pc, /manifest|serviceWorker/);
  const used = [...pc.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((f) => !f.startsWith('index.html'));
  for (const f of used) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} がない`);
  // 外とは通信しない。受け取りサーバー（この PC の中）だけ
  for (const f of ['pc.html', ...fs.readdirSync(path.join(ROOT, 'pc')).map((x) => `pc/${x}`)]) {
    assert.doesNotMatch(read(f).replaceAll('http://127.0.0.1:8771', ''), /https?:\/\/[a-z0-9]/, f);
  }
});

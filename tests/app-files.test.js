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

test('外部のファイルを読み込まない', () => {
  for (const f of ['index.html', 'css/style.css', 'sw.js', ...fs.readdirSync(path.join(ROOT, 'js')).map((x) => `js/${x}`)]) {
    assert.doesNotMatch(read(f).replaceAll('http://www.w3.org/2000/svg', ''), /https?:\/\/[a-z]/, f);
  }
});

test('Service Worker は検証用のページ（prototypes/）を扱わず、アプリのページは扱う', () => {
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
  assert.equal(handled('https://example.test/app/'), true);
  assert.equal(handled('https://example.test/app/js/app.js', 'no-cors'), true);
});

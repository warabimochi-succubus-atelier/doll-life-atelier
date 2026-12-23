// 新しい版の確認の計算（js/update.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, plain } = require('./load');
const { Update, APP_VERSION } = load();
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('混ざったファイルを直す pc/repair.js は、ほかより先に読む', () => {
  const scripts = [...read('pc.html').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts.slice(0, 2), ['js/update.js', 'pc/repair.js']);
});

test('js/version.js から版を読む', () => {
  assert.equal(Update.version(read('js/version.js')), APP_VERSION);
  assert.equal(Update.version('<!doctype html>'), null);
});

test('版の比較は、数として比べる', () => {
  assert.equal(Update.newer('0.10.0', '0.9.9'), true);
  assert.equal(Update.newer('1.0.0', '0.99.0'), true);
  assert.equal(Update.newer('0.9.9', '0.10.0'), false);
  assert.equal(Update.newer('0.74.0', '0.74.0'), false);
});

test('PC のアプリが読むスクリプトとスタイルを、すべて挙げる', () => {
  const html = read('pc.html'), files = plain(Update.files(html));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  for (const f of [...scripts, 'css/style.css', 'pc/pc.css']) assert.ok(files.includes(f), f);
  for (const f of files) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
  assert.equal(new Set(files).size, files.length);
});

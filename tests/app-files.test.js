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

const scripts = (text) => [...text.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
test('オフライン用の一覧に、画面が使うファイルがすべてある', () => {
  const used = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((f) => f !== 'pc.html'); // PC のアプリへの案内のリンクは除く
  for (const f of [...used, ...manifest.icons.map((i) => i.src)]) assert.ok(assets.includes(f), `${f} が sw.js の ASSETS にない`);
  for (const f of assets.filter(Boolean)) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} がない`);
  // js/ のファイルは、iPhone のアプリが読むものだけを ASSETS に入れる（PC のアプリだけが使うものは入れない）
  assert.deepEqual(assets.filter((f) => f.startsWith('js/')).sort(), scripts(html).sort());
  // js/ のファイルは、どちらかの入口で使う
  const pcScripts = scripts(read('pc.html'));
  for (const f of fs.readdirSync(path.join(ROOT, 'js'))) assert.ok(scripts(html).includes(`js/${f}`) || pcScripts.includes(`js/${f}`), `js/${f} をどの入口も読まない`);
});

// 例外：機械学習のファイル（js/ml-files.js・js/depth-model.js・js/cutout.js・js/glass-model.js）だけは、版を固定した外のアドレスから取る（CLAUDE.md・SPECIFICATION.md）
// 「このアプリについて」の、GitHub のこのリポジトリへのリンクは、押したときに開くだけなので除く
const withoutLinks = (text) => text.replaceAll(/<a [^>]*href="https:\/\/github\.com\/warabimochi-succubus-atelier\/doll-life-atelier[^>]*>/g, '');
const ML_HOSTS = ['https://cdn.jsdelivr.net', 'https://huggingface.co', 'https://*.hf.co'];
const ML_FILES = ['js/ml-files.js', 'js/depth-model.js', 'js/cutout.js', 'js/glass-model.js'];
test('外部のファイルを読み込まない（機械学習のファイルだけは例外。iPhone のアプリは取らない）', () => {
  for (const f of ['index.html', 'css/style.css', 'sw.js', ...fs.readdirSync(path.join(ROOT, 'js')).map((x) => `js/${x}`)]) {
    if (ML_FILES.includes(f)) continue;
    const text = withoutLinks(read(f)).replaceAll('http://www.w3.org/2000/svg', '');
    assert.doesNotMatch(text, /https?:\/\/[a-z]/, f);
  }
  // 取るアドレスは版を固定し、ハッシュを持つ
  for (const f of ML_FILES) {
    const text = read(f), urls = [...text.matchAll(/https:\/\/[^'`\s]+/g)].map((m) => m[0]);
    assert.ok(urls.length >= 1, f);
    for (const u of urls) assert.match(u, /^https:\/\/(cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\d+\.\d+\.\d+\/|huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/)/, u);
    const hashes = [...text.matchAll(/sha256: '[0-9a-f]{64}'/g)].length;
    assert.ok(hashes >= 1 && hashes >= urls.filter((u) => !u.endsWith('/')).length, f);
  }
  // 機械学習のファイルは iPhone のアプリで読まない
  for (const f of ML_FILES) assert.ok(!scripts(html).includes(f), f);
});

test('Service Worker は検証用のページ（prototypes/）と PC のアプリを扱わず、アプリのページは扱う', () => {
  const vm = require('node:vm');
  const listeners = {};
  const self = { location: new URL('https://example.test/app/sw.js'), addEventListener: (type, f) => { listeners[type] = f; } };
  const ctx = vm.createContext({ self, URL, importScripts: () => vm.runInContext(read('js/version.js'), ctx) });
  vm.runInContext(read('sw.js'), ctx);
  const handled = (url, mode = 'navigate', cache = 'default') => {
    let responded = false;
    listeners.fetch({ request: { method: 'GET', url, mode, cache }, respondWith: (p) => { responded = true; p.catch(() => {}); } }); // 応答の中身（caches）までは確かめない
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
  // 新しい版の確認だけは、サーバーに直接聞く
  assert.equal(handled('https://example.test/app/js/version.js', 'cors'), true);
  assert.equal(handled('https://example.test/app/js/version.js', 'cors', 'no-store'), false);
  assert.equal(handled('https://example.test/app/js/app.js', 'cors', 'no-store'), true);
  // PC のアプリだけが使う js/ のファイルも、キャッシュに入れない
  assert.equal(handled('https://example.test/app/js/finish.js', 'no-cors'), false);
});

// PC のアプリ（pc.html）：iPhone の PWA に入れない。名前は js/app-info.js から。読み込むファイルがある
test('PC のアプリの入口は、iPhone の PWA のキャッシュに入れない', () => {
  const pc = read('pc.html');
  assert.equal(pc.match(/<title>(.*?)<\/title>/)[1], `${APP_INFO.name}（PC）`);
  assert.equal(pc.match(/<span data-app-name>(.*?)<\/span>/)[1], APP_INFO.name); // 起動中（プログラムを読み込む前）から出す名前
  assert.ok(!assets.includes('pc.html'));
  assert.ok(!assets.some((a) => a.startsWith('pc/')));
  assert.doesNotMatch(pc, /manifest|serviceWorker/);
  const used = [...pc.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((f) => !f.startsWith('index.html'));
  for (const f of used) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} がない`);
  // 外とは通信しない。受け取りサーバー（この PC の中）と、機械学習のファイルを取る先（CSP の中だけ）。iPhone のアプリは取らない
  const ML = ML_HOSTS;
  const csp = (text) => text.match(/Content-Security-Policy" content="([^"]*)"/)[1];
  const connect = (text) => csp(text).match(/connect-src ([^;]*)/)[1].split(' ');
  assert.deepEqual(connect(pc).filter((s) => s.startsWith('https:')), ML);
  assert.deepEqual(connect(html).filter((s) => s.startsWith('https:')), []);
  // 同梱のフォント（pc/fonts。ライセンスの文に URL がある）は除く
  for (const f of ['pc.html', ...fs.readdirSync(path.join(ROOT, 'pc')).filter((x) => /\.(js|css|html)$/.test(x)).map((x) => `pc/${x}`)]) {
    let text = withoutLinks(read(f)).replaceAll('http://127.0.0.1:8771', '');
    if (f === 'pc.html') text = text.replace(csp(text), '');
    assert.doesNotMatch(text, /https?:\/\/[a-z0-9]/, f);
  }
});

// 合成の1枚を描く部分（js/scene.js）は、画面の部品にも保存場所にも依存しない（まとめての書き出しやコマンドからも同じ描き方で使うため）
test('js/scene.js・js/batch.js・js/cut-jobs.js は、画面の部品と保存場所を使わない', () => {
  for (const f of ['js/scene.js', 'js/batch.js', 'js/cut-jobs.js']) {
    const code = read(f).split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '')).join('\n');
    assert.doesNotMatch(code, /querySelector|getElementById|\bStore\b|localStorage|\bPad\b|location\b/, f);
  }
});

// 背景（撮影セット）・ドール・設定の画面は、PC と iPhone で同じ画面のファイル（js/*-view.js）を使う。HTML は2か所にあるので、
// iPhone の部品（id）が PC にもあることを確かめる。iPhone にだけある部品（オフライン動作の行と、iPhone の案内）は除く。
// PC だけの画面（線を引く・ドール写真・合成）のファイルは pc/ にあり、iPhone のアプリは読まない
test('画面の HTML は、開いたタグと閉じたタグが対になっている', () => {
  const ALONE = new Set(['meta', 'link', 'input', 'img', 'br', 'hr', 'source', 'wbr']); // 閉じないタグ
  for (const file of ['index.html', 'pc.html']) {
    const text = read(file).replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' ')), open = [];
    for (const m of text.matchAll(/<(\/?)([a-z][a-z0-9-]*)(?:"[^"]*"|[^">])*?(\/?)>/gi)) {
      const name = m[2].toLowerCase(), line = text.slice(0, m.index).split('\n').length;
      if (ALONE.has(name) || m[3]) continue;
      if (!m[1]) open.push(name);
      else assert.equal(open.pop(), name, `${file} の ${line} 行目`);
    }
    assert.deepEqual(open, [], file);
  }
});

test('iPhone のアプリの画面は、PC のアプリにも同じ部品がある', () => {
  const pc = read('pc.html');
  const ids = (text) => [...text.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const view = (text, name) => text.match(new RegExp(`<section class="view" data-view="${name}"[\\s\\S]*?\\n    </section>`))[0];
  const dialog = (text, id) => text.match(new RegExp(`<dialog id="${id}"[\\s\\S]*?</dialog>`))[0];
  const ONLY_PHONE = ['offline-state', 'phone-cleared', 'phone-on-pc',
    'set-file', 'set-import-error', // 背景写真の読み込み（PC では「写真を取り込む」の画面で行う）
    'set-camera-hint', 'set-weather-box', 'set-weather-now', // 畳んだ欄（iPhone の背景の画面）
    'doll-height-hint', // 身長の入れ方の説明（iPhone の画面だけに書く）
    'doll-standAs', 'doll-standAs-error', 'doll-standAs-hint', 'doll-guideWidth', 'doll-guideWidth-error', 'doll-guideWidth-hint']; // 撮影ガイドの初めの値
  for (const name of ['sets', 'set', 'settings']) {
    const inPc = ids(view(pc, name));
    for (const i of ids(view(html, name)).filter((x) => !ONLY_PHONE.includes(x))) assert.ok(inPc.includes(i), `${name} の ${i} が pc.html にない`);
  }
  for (const id of ['doll-dialog', 'delete-dialog', 'set-delete-dialog']) {
    assert.deepEqual(ids(dialog(pc, id)).sort(), ids(dialog(html, id)).filter((x) => !ONLY_PHONE.includes(x)).sort(), id);
  }
  // 1つのページの中で、同じ id を2回使わない
  for (const text of [pc, html]) {
    const all = ids(text);
    assert.deepEqual(all.filter((i, n) => all.indexOf(i) !== n), []);
  }
  for (const f of ['set-view', 'doll-view', 'settings-view']) assert.ok(pc.includes(`src="js/${f}.js"`) && html.includes(`src="js/${f}.js"`), f);
  for (const f of ['line-view', 'take-view', 'compose-view']) {
    assert.ok(pc.includes(`src="pc/${f}.js"`), f);
    assert.ok(!html.includes(`${f}.js`), f);
  }
  // iPhone のアプリは、撮影ガイドの画面を持ち、PC の画面を持たない
  for (const name of ['line', 'take', 'compose']) assert.ok(!html.includes(`data-view="${name}"`), name);
  assert.ok(html.includes('data-view="guide"'));
});

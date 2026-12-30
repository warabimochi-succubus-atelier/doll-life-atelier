// 受け取った写真の一覧の差（pc/receive.js の changes）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { plain } = require('./load');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'pc/receive.js'), 'utf8'), ctx);
const Receive = vm.runInContext('Receive', ctx);
const photo = (name, kind) => ({ name, kind });
const diff = (shown, photos) => { const d = plain(Receive.changes(shown, photos)); return { added: d.added.map((p) => p.name), gone: d.gone }; };

test('同じ一覧なら、差はない', () => {
  assert.deepEqual(diff([{ name: 'a' }], [photo('a', 'doll')]), { added: [], gone: [] });
});
test('届いた写真と、なくなった写真', () => {
  assert.deepEqual(diff([{ name: 'a' }], [photo('b', 'background')]), { added: ['b'], gone: ['a'] });
});
test('種類が分からない写真も一覧に出す。前の版で受け取った切り抜きは出さない', () => {
  assert.deepEqual(diff([], [photo('a', null), photo('b', 'cutout')]), { added: ['a'], gone: [] });
});

const file = (name, more = {}) => ({ name, size: 1, lastModified: 1, type: 'image/jpeg', ...more });
test('PC のファイル：もう加えたものと、同じものの重なりは加えない。背景とドール写真は別に数える', () => {
  const add = (have, kind, files) => plain(Receive.newFiles(have, kind, files)).map((f) => f.name + f.size);
  assert.deepEqual(add([{ kind: 'doll', file: file('a') }], 'doll', [file('a'), file('b'), file('b'), file('a', { size: 2 })]), ['b1', 'a2']);
  assert.deepEqual(add([{ kind: 'doll', file: file('a') }], 'background', [file('a')]), ['a1']);
});
test('HEIC のファイルを見分ける（Windows では種類が空のことがある）', () => {
  assert.deepEqual([file('a.HEIC', { type: '' }), file('a', { type: 'image/heif' }), file('a.jpg')].map((f) => Receive.isHeic(f)), [true, true, false]);
});
test('取り込んだ背景から、撮影セットを探す。撮影セットを消すと、まだ取り込んでいない背景になる', () => {
  const a = { name: 'a.jpg' }, f = { name: 'b.jpg', file: file('b.jpg') };
  const sets = [{ id: 1 }, { id: 2, source: Receive.source(a) }, { id: 3, source: Receive.source(f) }];
  assert.equal(Receive.setOf(a, sets).id, 2);
  assert.equal(Receive.setOf({ name: 'b.jpg', file: file('b.jpg') }, sets).id, 3); // 加え直したファイル
  assert.equal(Receive.setOf({ name: 'b.jpg' }, sets), null); // 同じ名前の受け取った写真とは別
  assert.equal(Receive.setOf({ name: 'b.jpg', file: file('b.jpg', { size: 2 }) }, sets), null);
  assert.equal(Receive.setOf(a, [{ id: 1 }]), null);
});
test('ドール写真を加えた撮影セットを探す。いくつもの撮影セットに加えられる', () => {
  const a = { name: 'a.jpg' }, source = Receive.source(a), sets = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const ids = (takes) => plain(Receive.setsOf(a, sets, takes)).map((s) => s.id);
  assert.deepEqual(ids([{ setId: 1, source }, { setId: 3, source }, { setId: 3, source }, { setId: 2 }]), [1, 3]);
  assert.deepEqual(ids([{ setId: 9, source }]), []); // 消した撮影セット
});

test('保存した縮小画像は、同じ写真で、同じ版のアプリが作ったものだけを使う', () => {
  const p = { name: 'a.jpg', bytes: 10, received: '2024-06-21T15:30:00+09:00' }, saved = { ...p, version: '1' };
  assert.equal(Receive.usable(saved, p, '1'), true);
  assert.equal(Receive.usable(undefined, p, '1'), false);
  assert.equal(Receive.usable(saved, p, '2'), false);
  for (const change of [{ name: 'b.jpg' }, { bytes: 11 }, { received: null }]) assert.equal(Receive.usable(saved, { ...p, ...change }, '1'), false);
});

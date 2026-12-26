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
const photo = (name, kind, pair = null) => ({ name, kind, pair });
const diff = (shown, photos) => { const d = plain(Receive.changes(shown, photos)); return { added: d.added.map((p) => p.name), gone: d.gone, cutouts: d.cutouts.map((p) => p.name) }; };

test('同じ一覧なら、差はない', () => {
  assert.deepEqual(diff([{ name: 'a', cutout: 'c' }], [photo('a', 'doll'), photo('c', 'cutout', 'a')]), { added: [], gone: [], cutouts: [] });
});
test('届いた写真と、なくなった写真', () => {
  assert.deepEqual(diff([{ name: 'a', cutout: null }], [photo('b', 'background')]), { added: ['b'], gone: ['a'], cutouts: [] });
});
test('ドール写真のあとから届いた切り抜き', () => {
  assert.deepEqual(diff([{ name: 'a', cutout: null }], [photo('a', 'doll'), photo('c', 'cutout', 'a')]), { added: [], gone: [], cutouts: ['c'] });
});
test('種類がまだ書かれていない（受け取っている途中の）写真は待つ', () => {
  assert.deepEqual(diff([], [photo('a', null)]), { added: [], gone: [], cutouts: [] });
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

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

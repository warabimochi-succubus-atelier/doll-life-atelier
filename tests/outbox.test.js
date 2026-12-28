// できあがった写真の一覧（pc/outbox.js の merge）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { plain } = require('./load');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'pc/outbox.js'), 'utf8'), ctx);
const Outbox = vm.runInContext('Outbox', ctx);

const rec = (id, more = {}) => ({ id, at: 1, name: `${id}.jpg`, received: false, ...more });
const states = (records, files) => Object.fromEntries(plain(Outbox.merge(records, files)).map((p) => [p.id ?? p.name, p.state]));

test('送り出しにあれば受け取れる、なくなったら受け取り済み、送っていないものは別にする', () => {
  assert.deepEqual(states([rec('a'), rec('b'), rec('c', { name: null })], [{ name: 'a.jpg' }]), { a: 'waiting', b: 'received', c: 'unsent' });
});
test('つながらないとき：前に受け取ったと分かっている写真だけを受け取り済みにする', () => {
  assert.deepEqual(states([rec('a'), rec('b', { received: true }), rec('c', { name: null })], null), { a: 'unknown', b: 'received', c: 'unsent' });
});
test('写しのない画像も一覧に出し、新しい順に並べる（時刻は送り出しでの名前から）', () => {
  const name = '20261228-120005-001.jpg', at = (s) => new Date(2026, 11, 28, 12, 0, s).getTime();
  const list = plain(Outbox.merge([rec('old', { at: at(1) }), rec('new', { at: at(9) })], [{ name }]));
  assert.deepEqual(list.map((p) => p.name), ['new.jpg', name, 'old.jpg']);
  assert.equal(list[1].image, null); assert.equal(list[1].state, 'waiting'); assert.equal(list[1].at, at(5));
});

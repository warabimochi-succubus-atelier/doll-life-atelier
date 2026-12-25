// まとめて書き出すときの保存先（electron/folder.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Folder = require('../electron/folder');
const { load } = require('./load');

const bytes = (text) => new Uint8Array(Buffer.from(text));

test('選んだフォルダに新しいファイルだけを書く。上書きも、フォルダの外への書き込みもしない', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'doa-folder-')), dir = path.join(base, '書き出し');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(dir);
  let next = dir;
  const f = Folder.create({ pick: async () => next });
  await assert.rejects(f.save(1, 'a-01.jpg', bytes('x')), /folder/); // まだ選んでいない
  const to = await f.pick();
  assert.deepEqual(to, { id: 1, name: '書き出し' }); // 場所（パス）は渡さない
  await f.save(to.id, 'a-01.jpg', bytes('one'));
  assert.equal(fs.readFileSync(path.join(dir, 'a-01.jpg'), 'utf8'), 'one');
  await assert.rejects(f.save(to.id, 'a-01.jpg', bytes('two')), /exists/);
  assert.equal(fs.readFileSync(path.join(dir, 'a-01.jpg'), 'utf8'), 'one');
  for (const name of ['../b.jpg', '..\\b.jpg', 'C:\\b.jpg', 'b.exe', 'b.jpg.exe', 'b.jpg:x.jpg', '.jpg', '', null, 'a b.jpg']) await assert.rejects(f.save(to.id, name, bytes('x')), /name/, String(name));
  await assert.rejects(f.save(to.id, 'b.jpg', 'x'), /name/);
  assert.deepEqual(fs.readdirSync(base), ['書き出し']);
  assert.deepEqual(fs.readdirSync(dir), ['a-01.jpg']);
  // 選ぶのをやめたら、前のまま。選び直したら、前の番号では書けない
  next = null;
  assert.equal(await f.pick(), null);
  next = base;
  const again = await f.pick();
  await assert.rejects(f.save(to.id, 'c.jpg', bytes('x')), /folder/);
  await f.save(again.id, 'c.jpg', bytes('x'));
  // フォルダがなくなっていたら失敗する
  next = path.join(base, 'ない');
  await assert.rejects(f.save((await f.pick()).id, 'd.jpg', bytes('x')), /write ENOENT/);
});

test('まとめて書き出すファイルの名前は、外側で書ける形', () => {
  const { Batch, APP_INFO } = load();
  for (const ext of ['jpg', 'png', 'mp4']) assert.match(`${Batch.name(APP_INFO.filePrefix, new Date(), 0, 1000)}.${ext}`, Folder.NAME);
});

// データの控えの計算（js/backup.js）：zip の書き出しと読み込み、値の置き換え、目録の確かめ
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { load } = require('./load');

const { Backup } = load();
const bytesOf = (text) => new Uint8Array(Buffer.from(text));

// Blob に渡す部品を、ひと続きのバイトにする（Node の Blob を使う）
async function joined(parts) {
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
const reader = (bytes) => async (offset, length) => bytes.slice(offset, offset + length);

test('CRC-32：zip と同じ値（Node の zlib.crc32 と比べる）', () => {
  for (const text of ['', 'a', 'Doll Outing Atelier', 'ドール'.repeat(100)]) {
    const b = bytesOf(text);
    assert.equal(Backup.crc32(b), zlib.crc32(b), text);
  }
  // 続けて計算しても同じ
  const b = bytesOf('hello world');
  assert.equal(Backup.crc32(b.subarray(6), Backup.crc32(b.subarray(0, 6))), zlib.crc32(b));
});

test('値の置き換え：Blob と型付き配列は files に出し、数でない数も残す。戻すと同じになる', async () => {
  const blob = new Blob(['abc'], { type: 'image/jpeg' });
  const depth = new Uint16Array([1, 65535, 300]);
  const value = { stores: { sets: [{ id: 's1', thumb: blob, info: { focal: 26, gone: undefined, odd: NaN, far: Infinity }, list: [1, 'x', null] }], photos: [{ id: 's1.depth', depth: { width: 3, height: 1, data: depth } }] } };
  const files = [];
  const packed = Backup.pack(value, files);
  assert.equal(files.length, 2);
  assert.equal(files[0].blob, blob);
  assert.equal(files[0].type, 'image/jpeg');
  assert.equal(files[1].typed, 'Uint16Array');
  const json = JSON.parse(JSON.stringify(packed)); // 目録に入れる形
  assert.deepEqual(json.stores.sets[0].thumb, { $file: 0 });
  assert.equal('gone' in json.stores.sets[0].info, false);
  assert.deepEqual(json.stores.sets[0].info.odd, { $num: 'NaN' });
  const back = Backup.unpack(json, [blob, Backup.typedFrom('Uint16Array', files[1].bytes)]);
  assert.equal(back.stores.sets[0].thumb, blob);
  assert.ok(Number.isNaN(back.stores.sets[0].info.odd));
  assert.equal(back.stores.sets[0].info.far, Infinity);
  assert.deepEqual(Array.from(back.stores.photos[0].depth.data), [1, 65535, 300]);
  assert.deepEqual(back.stores.sets[0].list, [1, 'x', null]);
  assert.throws(() => Backup.unpack({ a: { $file: 5 } }, []), /backup-broken/);
  assert.throws(() => Backup.typedFrom('Array', new Uint8Array(2)), /backup-broken/);
  assert.throws(() => Backup.typedFrom('Uint16Array', new Uint8Array(3)), /backup-broken/);
});

test('zip：書き出したものを読み戻せる。名前・位置・大きさ・CRC が合う', async () => {
  const a = bytesOf('{"format":"x"}'), b = new Blob(['photo-bytes']), c = new Uint8Array(0);
  const bBytes = new Uint8Array(await b.arrayBuffer());
  const zip = await joined(Backup.zipParts([
    { name: Backup.MANIFEST, data: a, size: a.length, crc: Backup.crc32(a) },
    { name: 'files/0', data: b, size: b.size, crc: Backup.crc32(bBytes) },
    { name: 'files/1', data: c, size: 0, crc: 0 },
  ], new Date(2026, 11, 21, 15, 30, 10)));
  const list = await Backup.entries(zip.length, reader(zip));
  assert.deepEqual([...list.map((e) => e.name)], [Backup.MANIFEST, 'files/0', 'files/1']);
  assert.deepEqual(zip.slice(list[1].offset, list[1].offset + list[1].size), bBytes);
  assert.deepEqual(zip.slice(list[0].offset, list[0].offset + list[0].size), a);
  assert.equal(list[1].crc, zlib.crc32(bBytes));
  assert.equal(list[2].size, 0);
  // ふつうの zip の道具でも読める形か：署名と、終わりの記録の数
  assert.deepEqual(Array.from(zip.slice(0, 4)), [0x50, 0x4b, 3, 4]);
  const end = zip.length - 22;
  assert.deepEqual(Array.from(zip.slice(end, end + 4)), [0x50, 0x4b, 5, 6]);
  assert.equal(zip[end + 10], 3);
  // 英数字でない名前は使わない
  assert.throws(() => Backup.zipParts([{ name: 'ドール', data: c, size: 0, crc: 0 }]), /backup-name/);
});

test('zip を読む：控えでないファイル・圧縮した zip・壊れたファイルは断る', async () => {
  await assert.rejects(Backup.entries(10, reader(bytesOf('not a zip!'))), /backup-format/);
  // 圧縮した zip（方式 8）は読まない
  const a = bytesOf('x');
  const zip = await joined(Backup.zipParts([{ name: 'a', data: a, size: 1, crc: Backup.crc32(a) }]));
  const cd = zip.length - 22 - (46 + 1);
  const deflated = zip.slice();
  deflated[cd + 10] = 8;
  await assert.rejects(Backup.entries(deflated.length, reader(deflated)), /backup-format/);
  // 中央の記録の位置が外れている
  const broken = zip.slice();
  broken[broken.length - 22 + 16] = 0xff;
  await assert.rejects(Backup.entries(broken.length, reader(broken)), /backup-broken/);
});

test('目録：数を数え、ファイルの一覧を作る。確かめで、形・版・中身のおかしな控えを断る', () => {
  const data = { stores: { dolls: [{ id: 'd1' }], sets: [{ id: 's1' }, { id: 's2' }] }, local: { 'doa.atelier.homeDistance': '150' } };
  const files = [{ blob: {}, type: 'image/jpeg', size: 3, crc: 7 }, { bytes: new Uint8Array(4), typed: 'Uint16Array', size: 4, crc: 9 }];
  const m = JSON.parse(JSON.stringify(Backup.manifest(data, files, { app: '0.45.0', createdAt: 1, dbVersion: 4 })));
  assert.equal(m.format, Backup.FORMAT);
  assert.deepEqual(m.counts, { dolls: 1, sets: 2, takes: 0, refs: 0, photos: 0 });
  assert.deepEqual(m.files, [{ name: 'files/0', size: 3, crc: 7, type: 'image/jpeg' }, { name: 'files/1', size: 4, crc: 9, typed: 'Uint16Array' }]);
  assert.equal(Backup.check(m, 4), m);
  const bad = (change) => { const x = JSON.parse(JSON.stringify(m)); change(x); return x; };
  assert.throws(() => Backup.check({ format: 'other' }, 4), /backup-format/);
  assert.throws(() => Backup.check(bad((x) => { x.version = 2; }), 4), /backup-newer/);
  assert.throws(() => Backup.check(bad((x) => { x.dbVersion = 5; }), 4), /backup-newer/);
  assert.throws(() => Backup.check(bad((x) => { x.data.stores.other = []; }), 4), /backup-broken/);
  assert.throws(() => Backup.check(bad((x) => { x.data.stores.sets[0].id = ''; }), 4), /backup-broken/);
  assert.throws(() => Backup.check(bad((x) => { x.files[1].name = 'files/9'; }), 4), /backup-broken/);
  assert.throws(() => Backup.check(bad((x) => { x.files[0].size = -1; }), 4), /backup-broken/);
});

test('ファイルの名前と、控えに入れる設定', () => {
  assert.equal(Backup.fileName('Doll Outing Atelier', new Date(2026, 11, 21, 9, 5)), 'DollOutingAtelier-backup-20261221-0905.zip');
  assert.ok(Backup.localKey('doa.atelier.homeDistance'));
  assert.ok(Backup.localKey('doa.atelier.cutoutMode'));
  assert.equal(Backup.localKey('doa.atelier.gpuHung'), false); // この PC だけの記録
  assert.equal(Backup.localKey('doa.atelier.guideOnly'), false);
  assert.equal(Backup.localKey('other.key'), false);
});

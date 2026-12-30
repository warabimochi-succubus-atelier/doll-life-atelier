// PC のアプリの外側の切り抜き（electron/cutout.js）。onnxruntime-node と通信は差し替えて確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { load } = require('./load');
const { EventEmitter } = require('node:events');
const C = require('../electron/cutout');
const Remote = require('../electron/cutout-process');

const { Cutout } = load();
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'doa-cutout-'));
const URL0 = `https://huggingface.co/org/repo/resolve/${'a'.repeat(40)}/onnx/model.onnx`;

test('取ってよいファイル：Hugging Face の版を固定したアドレスの .onnx で、大きさと SHA-256 があるものだけ', () => {
  const ok = { url: URL0, size: 10, sha256: 'b'.repeat(64) };
  assert.ok(C.allowedFile(ok));
  for (const m of Cutout.MODELS) assert.ok(C.allowedFile(m.file), m.id); // 一覧のモデルはどれも取れる
  const bad = [
    { ...ok, url: URL0.replace('https:', 'http:') },
    { ...ok, url: URL0.replace('huggingface.co', 'example.com') },
    { ...ok, url: URL0.replace('a'.repeat(40), 'main') }, // 版を固定していない
    { ...ok, url: `${URL0}?x=1` },
    { ...ok, url: URL0.replace('model.onnx', 'model.bin') },
    { ...ok, url: URL0.replace('onnx/model', '../model') },
    { ...ok, url: URL0.replace('huggingface.co', 'huggingface.co:444') },
    { ...ok, sha256: 'B'.repeat(64) },
    { ...ok, size: 0 },
    { ...ok, size: 1.5 },
    { ...ok, size: 3 * 1024 ** 3 },
    null,
    { url: 5, size: 10, sha256: 'b'.repeat(64) },
  ];
  for (const f of bad) assert.equal(C.allowedFile(f), false, JSON.stringify(f));
});

test('動かし方の順とセッションの設定：GPU は DirectML（最適化 basic）、だめなら CPU', () => {
  // 自動：GPU のモデルで、続けて失敗していなければ DirectML から
  assert.deepEqual(C.providers('auto', true, true), ['dml', 'cpu']);
  assert.deepEqual(C.providers('auto', true, false), ['cpu']);
  assert.deepEqual(C.providers('auto', false, true), ['cpu']);
  // GPU を選んだら、CPU のモデルでも、続けて失敗した記録があっても DirectML から試す
  assert.deepEqual(C.providers('gpu', false, false), ['dml', 'cpu']);
  // CPU を選んだら、DirectML のない PC では、いつも CPU
  assert.deepEqual(C.providers('cpu', true, true), ['cpu']);
  assert.deepEqual(C.providers('gpu', true, true, false), ['cpu']);
  assert.deepEqual(C.MODES, ['auto', 'gpu', 'cpu']);
  assert.equal(C.sessionOptions('dml').graphOptimizationLevel, 'basic'); // 既定の all では BEN2 の結果が崩れる
  assert.deepEqual(C.sessionOptions('dml').executionProviders, ['dml']);
  assert.equal(C.sessionOptions('cpu').enableCpuMemArena, false); // メモリを 2GB 以下にする
  // モデルの一覧：BEN2 は GPU、BiRefNet_lite は CPU で、Electron でだけ使える
  const ben2 = Cutout.MODELS.find((m) => m.id === 'ben2'), biref = Cutout.MODELS.find((m) => m.id === 'birefnet-lite');
  assert.equal(ben2.gpu, true);
  assert.equal(biref.gpu, false);
  assert.equal(biref.runs, 'electron');
  assert.ok(Cutout.list('electron').includes(biref));
  assert.ok(!Cutout.list('browser').includes(biref));
  for (const m of Cutout.MODELS) assert.equal(typeof m.gpu, 'boolean', m.id);
});

test('16ビットの浮動小数点と出力の型：js/cutout.js と同じ計算', () => {
  const xs = new Float32Array([0, 1, -1, 0.5, 2.25, -3.75, 1024, 65504, 1e-8, 1e6]);
  assert.deepEqual(Array.from(C.toHalf(xs)), Array.from(Cutout.toHalf(xs)));
  assert.deepEqual(Array.from(C.fromHalf(C.toHalf(xs))), Array.from(Cutout.fromHalf(Cutout.toHalf(xs))));
  assert.deepEqual(Array.from(C.toFloat32({ type: 'float16', data: C.toHalf(new Float32Array([0.5, 2])) })), [0.5, 2]);
  const f = new Float32Array([1, 2]);
  assert.equal(C.toFloat32({ type: 'float32', data: f }), f);
  assert.deepEqual(Array.from(C.toFloat32({ type: 'float64', data: new Float64Array([0.25]) })), [0.25]);
});

// 決まった中身を返す通信（chunks に分けて返す）
const fakeFetch = (bytes, status = 200) => async () => ({
  ok: status === 200,
  status,
  body: (async function* () { for (let i = 0; i < bytes.length; i += 3) yield bytes.subarray(i, i + 3); })(),
});

test('ファイルを取る：大きさと SHA-256 が合えば保存し、合わなければ残さない', async () => {
  const folder = tmp(), bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
  const file = { url: URL0, size: bytes.length, sha256: sha(bytes) };
  const tool = C.create({ folder, ort: {}, fetch: fakeFetch(bytes) });
  assert.equal(tool.has(file), false);
  const seen = [];
  await tool.download(file, (done, total) => seen.push([done, total]));
  assert.ok(tool.has(file));
  assert.deepEqual(seen.at(-1), [7, 7]);
  assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(folder, `${file.sha256}.onnx`))), bytes);
  // 中身が違う・長すぎる・取れない
  const other = { ...file, sha256: 'c'.repeat(64) };
  await assert.rejects(tool.download(other), /hash/);
  assert.equal(tool.has(other), false);
  await assert.rejects(C.create({ folder, ort: {}, fetch: fakeFetch(new Uint8Array(9)) }).download({ ...file, sha256: 'd'.repeat(64) }), /size/);
  await assert.rejects(C.create({ folder, ort: {}, fetch: fakeFetch(bytes, 404) }).download({ ...file, sha256: 'e'.repeat(64) }), /fetch 404/);
  assert.deepEqual(fs.readdirSync(folder), [`${file.sha256}.onnx`]); // 途中のファイルは残さない
  // 決まったアドレスでなければ取らない
  await assert.rejects(tool.download({ ...file, url: 'https://example.com/a.onnx' }), /file/);
  fs.rmSync(folder, { recursive: true });
});

test('ファイルを取る途中で書き込みに失敗したら、終わらないままにせず失敗にする', { timeout: 10000 }, async () => {
  const { Writable } = require('node:stream');
  const real = fs.createWriteStream, folder = tmp(), bytes = new Uint8Array(3000), file = { url: URL0, size: 9000, sha256: 'a'.repeat(64) };
  const body = async function* () { for (let i = 0; i < 3; i++) { yield bytes; await new Promise((r) => setTimeout(r, 5)); } };
  // 書き込みを待っているとき（小さい highWaterMark）と、待たずに次を受け取っているときの両方
  for (const highWaterMark of [10, 1e6]) {
    fs.createWriteStream = () => new Writable({ highWaterMark, write(c, e, cb) { setTimeout(() => cb(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })), 1); } });
    try {
      const tool = C.create({ folder, ort: {}, fetch: async () => ({ ok: true, status: 200, body: body() }) });
      await assert.rejects(tool.download(file), /ENOSPC/);
      assert.equal(tool.has(file), false);
    } finally { fs.createWriteStream = real; }
  }
  // 書き込むファイルを開けないとき
  fs.mkdirSync(path.join(folder, `${file.sha256}.onnx.part`));
  fs.writeFileSync(path.join(folder, `${file.sha256}.onnx.part`, 'x'), '');
  await assert.rejects(C.create({ folder, ort: {}, fetch: async () => ({ ok: true, status: 200, body: body() }) }).download(file));
  fs.rmSync(folder, { recursive: true });
});

// onnxruntime-node の代わり。fail に入れた動かし方では推論に失敗する
function fakeOrt(fail = new Set(), dml = true) {
  const made = [];
  return {
    made,
    listSupportedBackends: () => [{ name: 'cpu' }, ...(dml ? [{ name: 'dml' }] : [])],
    Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } },
    InferenceSession: {
      create: async (file, options) => {
        const ep = options.executionProviders[0];
        made.push(ep);
        return {
          inputNames: ['in'], outputNames: ['a', 'b'], inputMetadata: [{ type: 'float32' }],
          run: async (feeds) => {
            if (fail.has(ep)) throw new Error(`887A0020 ${ep} failed`);
            const n = feeds.in.dims[2] * feeds.in.dims[3];
            return { a: { type: 'float32', data: new Float32Array(n).fill(0.25), dims: [1, 1, feeds.in.dims[2], feeds.in.dims[3]] }, b: { type: 'float32', data: new Float32Array(n).fill(9), dims: [1, 1, feeds.in.dims[2], feeds.in.dims[3]] } };
          },
          release: async () => {},
        };
      },
    },
  };
}

function setup(ort) {
  const folder = tmp(), file = { url: URL0, size: 3, sha256: 'f'.repeat(64) };
  fs.writeFileSync(path.join(folder, `${file.sha256}.onnx`), Buffer.from([1, 2, 3]));
  const tool = C.create({ folder, ort });
  const req = (extra = {}) => ({ file, data: new Float32Array(3 * 4), width: 2, height: 2, gpu: true, ...extra });
  return { folder, tool, req };
}

test('推論：GPU のモデルは DirectML で動かし、使う出力を選ぶ', async () => {
  const ort = fakeOrt(), { folder, tool, req } = setup(ort);
  const r = await tool.run(req());
  assert.equal(r.backend, 'dml');
  assert.deepEqual(r.dims, [1, 1, 2, 2]);
  assert.deepEqual(Array.from(r.data), [0.25, 0.25, 0.25, 0.25]);
  assert.equal((await tool.run(req({ last: true }))).data[0], 9);
  assert.deepEqual(ort.made, ['dml']); // 同じモデル・同じ動かし方なら、セッションを使い回す
  assert.equal((await tool.run(req({ gpu: false }))).backend, 'cpu'); // CPU のモデル
  await assert.rejects(tool.run(req({ data: new Float32Array(5) })), /input/);
  await assert.rejects(tool.run(req({ file: { url: URL0, size: 3, sha256: '0'.repeat(64) } })), /missing/);
  await tool.release();
  fs.rmSync(folder, { recursive: true });
});

test('推論：DirectML で失敗したら CPU で切り抜き直し、その起動では CPU を使う。続けて2回失敗したら次の起動からも CPU', async () => {
  const ort = fakeOrt(new Set(['dml'])), { folder, tool, req } = setup(ort);
  assert.equal((await tool.run(req())).backend, 'cpu');
  assert.equal((await tool.run(req())).backend, 'cpu');
  assert.deepEqual(ort.made, ['dml', 'cpu']); // 2回目は DirectML を試さない
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'state.json'), 'utf8')).dmlFailures, 1);
  // 次の起動：もう一度失敗すると 2 回になり、その次の起動からは初めから CPU
  const ort2 = fakeOrt(new Set(['dml'])), tool2 = C.create({ folder, ort: ort2 });
  await tool2.run(req());
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'state.json'), 'utf8')).dmlFailures, C.DML_LIMIT);
  const ort3 = fakeOrt(), tool3 = C.create({ folder, ort: ort3 });
  assert.equal((await tool3.run(req())).backend, 'cpu');
  assert.deepEqual(ort3.made, ['cpu']);
  // DirectML のない PC でも CPU
  const ort4 = fakeOrt(new Set(), false), { folder: f4, tool: tool4, req: req4 } = setup(ort4);
  assert.equal((await tool4.run(req4())).backend, 'cpu');
  // CPU でも失敗したらエラー
  const { folder: f5, tool: tool5, req: req5 } = setup(fakeOrt(new Set(['dml', 'cpu'])));
  await assert.rejects(tool5.run(req5()), /cpu failed/);
  for (const t of [tool, tool2, tool3, tool4, tool5]) await t.release();
  for (const f of [folder, f4, f5]) fs.rmSync(f, { recursive: true });
});

test('推論：DirectML で切り抜けたら失敗の回数を 0 に戻す', async () => {
  const ort = fakeOrt(), { folder, tool, req } = setup(ort);
  fs.writeFileSync(path.join(folder, 'state.json'), JSON.stringify({ dmlFailures: 1 }));
  assert.equal((await tool.run(req())).backend, 'dml');
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'state.json'), 'utf8')).dmlFailures, 0);
  await tool.release();
  fs.rmSync(folder, { recursive: true });
});

test('設定の動かし方：CPU を選べば CPU、GPU を選べば CPU のモデルも DirectML。様子を返し、失敗の記録を消せる', async () => {
  const ort = fakeOrt(), { folder, tool, req } = setup(ort);
  assert.equal((await tool.run(req({ mode: 'cpu' }))).backend, 'cpu');
  assert.equal((await tool.run(req({ gpu: false, mode: 'gpu' }))).backend, 'dml');
  assert.equal((await tool.run(req({ mode: 'nonsense' }))).backend, 'dml'); // 知らない値は自動
  assert.deepEqual(tool.state(), { dml: true, failures: 0, limit: C.DML_LIMIT, off: false, lastError: '' });
  await tool.release();
  // 失敗したら様子に出て、自動では CPU。GPU を選べば試し直す。記録を消すと自動でも DirectML に戻る
  const bad = new Set(['dml']), ort2 = fakeOrt(bad), tool2 = C.create({ folder, ort: ort2 });
  assert.equal((await tool2.run(req())).backend, 'cpu');
  const s = tool2.state();
  assert.equal(s.failures, 1);
  assert.equal(s.off, true);
  assert.equal(s.lastError, 'エラー 887A0020'); // 番号だけにする
  assert.equal(C.shortError('N:\\_work\\x.cpp(371) Exception(3) tid(2004) 887A0005 GPU'), 'エラー 887A0005');
  assert.equal(C.shortError('bad input\nmore'), 'bad input');
  bad.clear();
  assert.equal((await tool2.run(req())).backend, 'cpu');
  assert.equal((await tool2.run(req({ mode: 'gpu' }))).backend, 'dml');
  bad.add('dml');
  await tool2.run(req({ mode: 'gpu' }));
  bad.clear();
  tool2.reset();
  assert.deepEqual(tool2.state(), { dml: true, failures: 0, limit: C.DML_LIMIT, off: false, lastError: '' });
  assert.equal((await tool2.run(req())).backend, 'dml');
  assert.equal(C.create({ folder, ort: fakeOrt(new Set(), false) }).state().dml, false);
  await tool2.release();
  fs.rmSync(folder, { recursive: true });
});

// 別のプログラムの代わり。handle(頼み, 送り返す関数, 終わらせる関数) で動きを決める
function fakeFork(handle) {
  const made = [];
  return {
    made,
    fork: (off) => {
      const c = new EventEmitter();
      made.push({ off, c });
      c.killed = false;
      c.kill = () => { c.killed = true; };
      c.postMessage = (m) => setImmediate(() => handle(m, (r) => c.emit('message', { id: m.id, ...r }), (code) => c.emit('exit', code), made.length));
      return c;
    },
  };
}

test('別のプログラムでの推論：使い回して順に頼み、エラーと記録を受け取る', async () => {
  const folder = tmp(), logs = [], asked = [];
  const f = fakeFork((m, reply) => {
    asked.push(m.method);
    if (m.arg?.bad) reply({ error: 'input' });
    else { reply({ log: 'x' }); reply({ ep: 'dml' }); reply({ value: m.method === 'run' ? { backend: 'dml', n: m.arg.n } : { dml: true } }); }
  });
  const tool = Remote.create({ folder, fork: f.fork, log: (l) => logs.push(l) });
  assert.equal(f.made.length, 0); // 使うまで始めない
  assert.deepEqual((await Promise.all([tool.run({ n: 1 }), tool.run({ n: 2 })])).map((r) => r.n), [1, 2]);
  await assert.rejects(tool.run({ bad: true }), /input/);
  assert.deepEqual(await tool.state(), { dml: true });
  await tool.reset();
  assert.deepEqual(asked, ['run', 'run', 'run', 'state', 'reset']);
  assert.equal(f.made.length, 1);
  assert.ok(logs.length);
  tool.release();
  assert.equal(f.made[0].c.killed, true);
  fs.rmSync(folder, { recursive: true });
});

test('別のプログラムが異常終了したとき：DirectML の途中なら失敗と数えて CPU で切り抜き直し、待っている分は続ける', async () => {
  const folder = tmp(), modes = [];
  const f = fakeFork((m, reply, exit, nth) => {
    modes.push([m.arg.n, m.arg.mode]);
    if (nth === 1) { reply({ ep: 'dml' }); exit(-1); return; }
    reply({ ep: 'cpu' });
    reply({ value: { backend: 'cpu', n: m.arg.n } });
  });
  const tool = Remote.create({ folder, fork: f.fork });
  const r = await Promise.all([tool.run({ n: 1, mode: 'auto' }), tool.run({ n: 2, mode: 'auto' })]);
  assert.deepEqual(r, [{ backend: 'cpu', n: 1 }, { backend: 'cpu', n: 2 }]);
  assert.deepEqual(modes, [[1, 'auto'], [1, 'cpu'], [2, 'auto']]);
  assert.deepEqual(f.made.map((x) => x.off), [false, true]); // 次に始めるものには、DirectML を使わせない
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'state.json'), 'utf8')).dmlFailures, 1);
  // CPU の途中なら、その1枚だけ失敗し、次は始め直す
  const g = fakeFork((m, reply, exit, nth) => { if (nth === 1) { reply({ ep: 'cpu' }); exit(3); } else reply({ value: 'ok' }); });
  const tool2 = Remote.create({ folder, fork: g.fork });
  await assert.rejects(tool2.run({}), /exit 3/);
  assert.equal(await tool2.run({}), 'ok');
  fs.rmSync(folder, { recursive: true });
});

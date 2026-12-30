// 機械学習での切り抜きの推論（PC のアプリの外側。onnxruntime-node）。10-4。
// ページ（js/cutout-model.js）が、モデルのファイル（アドレス・大きさ・SHA-256。一覧は js/cutout.js）と、1024×1024 に縮めて正規化した画素を渡す。
// 外側は、ファイルを決まった所（Hugging Face の版を固定したアドレス）からだけ取って SHA-256 を確かめて保存し、推論して出力の数を返す。
// 写真の読み込み・縮小と、不透明さを元の大きさに広げて重ねるのは、今までどおりページが行う。
// GPU（DirectML）は、グラフの最適化を basic にして使う（既定の最適化では結果が崩れる）。失敗したら CPU で切り抜き直し、そのあとは CPU を使う。
// 動かし方は、ページの設定（モデルごと。自動・GPU・CPU）で変えられる（10-4 のあと。版 1.3.0）。
// 試作と結果は prototypes/dml-check/README.md、決まりは SPECIFICATION.md の「機械学習での切り抜き（案）」
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');

const IDLE = 10 * 60 * 1000; // 使わないまま、この時間がたったらモデルを手放す（GPU で約 5.7GB を使う）
const DML_LIMIT = 2; // DirectML が続けて失敗したら、次からは CPU を使う（回数をファイルに覚える）
const MAX_SIZE = 2 * 1024 ** 3;

// 取ってよいファイル：Hugging Face の、版（コミットの番号）を固定したアドレスの .onnx。大きさと SHA-256 があること
function allowedFile(file) {
  if (!file || typeof file.url !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256 ?? '')) return false;
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_SIZE) return false;
  try {
    const u = new URL(file.url);
    return u.protocol === 'https:' && u.hostname === 'huggingface.co' && !u.search && !u.hash && !u.username && !u.port
      && /^\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[\w./-]+\.onnx$/.test(u.pathname) && !u.pathname.includes('..');
  } catch { return false; }
}

// 16ビットの浮動小数点との行き来（js/cutout.js と同じ計算。モデルの入力・出力の型が float16 のとき）
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(a) {
  const h = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i++) {
    f32[0] = a[i];
    const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
    h[i] = e <= 0 ? sign : e >= 31 ? sign | 0x7c00 : sign | (e << 10) | (m >>> 13);
  }
  return h;
}
function fromHalf(h) {
  const a = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) {
    const v = h[i], e = (v >> 10) & 31, m = v & 1023, sign = v & 0x8000 ? -1 : 1;
    a[i] = e === 0 ? sign * m * 2 ** -24 : e === 31 ? (m ? NaN : sign * Infinity) : sign * (1 + m / 1024) * 2 ** (e - 15);
  }
  return a;
}
// 出力を Float32Array にする（ページへ渡せる型にそろえる）
function toFloat32(tensor) {
  const d = tensor.data;
  if (d instanceof Float32Array) return d;
  if (tensor.type === 'float16' && d instanceof Uint16Array) return fromHalf(d);
  return Float32Array.from(d, Number);
}

// エラーを短くする（DirectML のエラーは、ソースの場所と Windows のエラーの番号が並ぶ。番号があれば番号だけにする）
function shortError(message) {
  const m = String(message), code = m.match(/\b(8[0-9A-F]{7})\b/);
  return code ? `エラー ${code[1]}` : m.split('\n')[0].slice(0, 120);
}

// 試す動かし方の順。mode：設定（'auto'・'gpu'・'cpu'）。gpu：自動のとき GPU を使うモデルか（js/cutout.js）。
// dml：この PC で DirectML を使ってよいか（自動のとき。続けて失敗した PC では使わない）。supported：DirectML があるか。
// 「GPU」を選んだときは、続けて失敗した記録があっても試す（だめなら CPU で切り抜き直す）
function providers(mode, gpu, dml, supported = true) {
  if (mode === 'cpu' || !supported) return ['cpu'];
  if (mode === 'gpu') return ['dml', 'cpu'];
  return gpu && dml ? ['dml', 'cpu'] : ['cpu'];
}
const MODES = ['auto', 'gpu', 'cpu'];
// セッションの設定。DirectML は最適化を basic に（既定の all では BEN2 の結果が崩れた）。メモリはまとめて確保しない（CPU で 2GB 以下）
const sessionOptions = (ep) => ({
  executionProviders: [ep],
  graphOptimizationLevel: ep === 'dml' ? 'basic' : 'all',
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: 'sequential',
  logSeverityLevel: 3,
});

// folder：モデルと記録を置くフォルダ。ort：onnxruntime-node（テストでは差し替える）。off：初めから DirectML を使わない。trying(ep)：動かし方を試す前に知らせる。
// 推論（run）と state は、呼んだプログラムを止めるので、アプリでは cutout-process.js を通して別のプログラムで動かす
function create({ folder, ort = null, fetch = globalThis.fetch, log = () => {}, off = false, trying = () => {} }) {
  let runtime = ort;
  const load = () => (runtime ??= require('onnxruntime-node'));
  const statePath = path.join(folder, 'state.json');
  const fileOf = (file) => path.join(folder, `${file.sha256}.onnx`);
  let held = null; // { sha256, ep, session }
  let idle = null;
  let dmlOff = off; // この起動のあいだ DirectML を使わない（失敗したあと）
  let queue = Promise.resolve();

  function readState() {
    try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return {}; }
  }
  function writeState(s) {
    try { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(statePath, JSON.stringify(s)); } catch (e) { log(`記録を書けませんでした：${e.message}`); }
  }
  const supported = () => (load().listSupportedBackends?.() ?? []).some((b) => b.name === 'dml');
  const dmlUsable = () => !dmlOff && (readState().dmlFailures ?? 0) < DML_LIMIT;

  // 設定の画面に出す様子。dml：DirectML があるか。failures：続けて失敗した回数（limit 回で、次の起動からも自動では CPU）。
  // off：この起動のあいだ、自動では GPU を使わないか（失敗したあと）。lastError：最後のエラー（短くしたもの）
  function state() {
    const s = readState();
    return { dml: supported(), failures: s.dmlFailures ?? 0, limit: DML_LIMIT, off: dmlOff, lastError: s.lastError ? shortError(s.lastError) : '' };
  }
  // 失敗の記録を消す（ドライバーを更新したあとなどに、自動でも GPU を試し直す）
  function reset() {
    dmlOff = false;
    writeState({});
  }

  function has(file) {
    if (!allowedFile(file)) return false;
    try { return fs.statSync(fileOf(file)).size === file.size; } catch { return false; }
  }

  // ファイルを取り、大きさと SHA-256 を確かめてから保存する。onProgress(取った量, 全体)
  async function download(file, onProgress = () => {}) {
    if (!allowedFile(file)) throw new Error('file');
    if (has(file)) { onProgress(file.size, file.size); return; }
    fs.mkdirSync(folder, { recursive: true });
    const part = `${fileOf(file)}.part`;
    const r = await fetch(file.url, { redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok || !r.body) throw new Error(`fetch ${r.status}`);
    const hash = crypto.createHash('sha256'), out = fs.createWriteStream(part);
    let at = 0, shown = 0, broken = null;
    out.on('error', (e) => { broken = e; }); // 受け止めないと、空きが足りないときに、アプリの本体のエラーになる
    try {
      for await (const chunk of r.body) {
        if (broken) throw broken;
        at += chunk.length;
        if (at > file.size) throw new Error('size');
        hash.update(chunk);
        if (!out.write(chunk)) await once(out, 'drain'); // 書き込みに失敗したら投げる
        if (at - shown > 1e6 || at === file.size) { shown = at; onProgress(at, file.size); }
      }
      await new Promise((resolve, reject) => out.end((e) => (e ? reject(broken ?? e) : resolve())));
      if (at !== file.size || hash.digest('hex') !== file.sha256) throw new Error('hash');
      fs.renameSync(part, fileOf(file));
    } catch (e) {
      if (!out.closed) await new Promise((resolve) => { out.once('close', resolve); out.destroy(); }); // 閉じてから消す
      fs.rmSync(part, { force: true });
      throw e;
    }
  }

  async function release() {
    clearTimeout(idle);
    const h = held;
    held = null;
    try { await h?.session.release(); } catch { /* 止まった GPU のセッションは手放せないことがある */ }
  }

  async function session(file, ep) {
    if (held?.sha256 === file.sha256 && held.ep === ep) return held.session;
    await release();
    const s = await load().InferenceSession.create(fileOf(file), sessionOptions(ep));
    held = { sha256: file.sha256, ep, session: s };
    return s;
  }

  // DirectML で失敗した（GPU が止まった、など）。この起動では CPU に切り替え、続けて失敗したら次からも CPU にする
  function failed(message) {
    dmlOff = true;
    const n = (readState().dmlFailures ?? 0) + 1;
    writeState({ ...readState(), dmlFailures: n, lastError: shortError(message) });
    log(`GPU（DirectML）で切り抜けなかったので、CPU で切り抜き直します（${n} 回目）：${String(message).split('\n')[0].slice(0, 200)}`);
  }

  // 推論する。req：{ file, data（Float32Array。[1, 3, height, width] に並べた入力）, width, height, last（最後の出力を使う）, gpu, mode（設定。なければ自動） }
  // 戻り値：{ data（Float32Array）, dims, backend（'dml' か 'cpu'） }
  async function runOnce(req) {
    const { file, data, width, height } = req;
    if (!has(file)) throw new Error('missing');
    if (!(data instanceof Float32Array) || data.length !== 3 * width * height) throw new Error('input');
    const ort = load();
    const mode = MODES.includes(req.mode) ? req.mode : 'auto';
    for (const ep of providers(mode, Boolean(req.gpu), dmlUsable(), supported())) {
      try {
        trying(ep);
        const s = await session(file, ep), half = s.inputMetadata?.[0]?.type === 'float16';
        const input = half ? new ort.Tensor('float16', toHalf(data), [1, 3, height, width]) : new ort.Tensor('float32', data, [1, 3, height, width]);
        const result = await s.run({ [s.inputNames[0]]: input });
        const out = result[req.last ? s.outputNames[s.outputNames.length - 1] : s.outputNames[0]];
        const values = toFloat32(out), dims = Array.from(out.dims);
        if (ep === 'dml' && readState().dmlFailures) writeState({ ...readState(), dmlFailures: 0 });
        clearTimeout(idle);
        idle = setTimeout(release, IDLE);
        return { data: values, dims, backend: ep };
      } catch (e) {
        await release();
        if (ep === 'cpu') throw e;
        failed(e.message);
      }
    }
    throw new Error('cutout');
  }
  // 1つずつ順に動かす
  function run(req) {
    const p = queue.then(() => runOnce(req));
    queue = p.catch(() => {});
    return p;
  }

  return { has, download, run, release, state, reset, failed };
}

module.exports = { create, allowedFile, shortError, providers, sessionOptions, toHalf, fromHalf, toFloat32, DML_LIMIT, MODES };

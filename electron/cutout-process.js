// 切り抜きの推論を、アプリの本体とは別のプログラム（Electron の utilityProcess。cutout-worker.js）で動かす。
// onnxruntime-node は、モデルの読み込みと推論のあいだ、呼んだプログラムを止める（1枚に数秒〜数十秒）。本体で動かすと、
// そのあいだ窓を戻す・動かす・閉じることができなくなる。異常終了しても、本体（窓）は残る。
// 使い方は cutout.js の create と同じ（state と reset は約束を返す）。ファイルを確かめる・取るのは、止めないので本体で行う
const Cutout = require('./cutout');

// fork(off)：別のプログラムを始める（off：この起動のあいだ DirectML を使わない）。on('message')・on('exit')・postMessage・kill を持つものを返す
function create({ folder, fork, log = () => {}, fetch = globalThis.fetch }) {
  const local = Cutout.create({ folder, fetch, log });
  let child = null, count = 0;
  let off = false; // DirectML の途中で異常終了したので、この起動のあいだは使わない
  let queue = Promise.resolve();
  const waiting = new Map(); // 番号 → { resolve, reject, ep（試している動かし方） }

  function start() {
    const c = fork(off);
    child = c;
    c.on('message', (m) => {
      if (m.log) { log(m.log); return; }
      const w = waiting.get(m.id);
      if (!w) return;
      if (m.ep) { w.ep = m.ep; return; }
      waiting.delete(m.id);
      if (m.error === undefined) w.resolve(m.value); else w.reject(new Error(m.error));
    });
    c.on('error', (type) => log(`切り抜きのプログラムが異常終了しました：${type}`)); // このあと exit が来る
    c.on('exit', (code) => {
      if (child !== c) return;
      child = null;
      const left = [...waiting.values()];
      waiting.clear();
      for (const w of left) w.reject(Object.assign(new Error(`exit ${code}`), { crashed: true, ep: w.ep }));
    });
  }
  function ask(method, arg) {
    return new Promise((resolve, reject) => {
      if (!child) start();
      const id = ++count;
      waiting.set(id, { resolve, reject, ep: '' });
      try { child.postMessage({ id, method, arg }); } catch (e) { waiting.delete(id); reject(e); }
    });
  }

  async function runOnce(req) {
    try {
      return await ask('run', req);
    } catch (e) {
      if (!e.crashed || e.ep !== 'dml') throw e;
      // DirectML の途中で異常終了した。失敗として数え、CPU で切り抜き直す
      off = true;
      local.failed(e.message);
      return ask('run', { ...req, mode: 'cpu' });
    }
  }
  // 1つずつ順に動かす（異常終了したときに、待っているものまで失敗させない）
  function run(req) {
    const p = queue.then(() => runOnce(req));
    queue = p.catch(() => {});
    return p;
  }
  const state = () => ask('state');
  async function reset() {
    off = false;
    await ask('reset');
  }
  function release() {
    const c = child;
    child = null;
    c?.kill();
  }

  return { has: local.has, download: local.download, run, state, reset, release };
}

module.exports = { create };

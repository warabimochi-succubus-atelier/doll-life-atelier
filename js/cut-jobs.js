// まとめて切り抜く順番待ち：ドール写真の id を1つずつ順に処理する。画面の部品にも保存場所にも依存しない（画面と切り抜きは pc/cut-queue.js）。
// 1つが失敗しても次へ進む。error.fatal があれば（GPU が止まった・ファイルを取れないなど）、残りも同じく失敗するので、そこで止める
const CutJobs = (() => {
  // work(id)：1つ処理する。処理したら true、要らなかったら false を返す。changed()：様子が変わったとき
  function create(work, changed = () => {}) {
    let waiting = [], now = null, running = false, stopping = false, out = null;
    const reset = () => { out = { done: [], failed: [], skipped: 0, left: 0, fatal: null }; };
    reset();

    // running：処理している間、now：処理している id、index・count：何枚目か、left：やめて残った数
    function state() {
      const finished = out.done.length + out.failed.length + out.skipped;
      return { ...out, running, stopping, now, waiting: [...waiting], index: finished + (now === null ? 0 : 1), count: finished + (now === null ? 0 : 1) + waiting.length };
    }

    async function loop() {
      running = true;
      while (waiting.length && !stopping) {
        now = waiting.shift();
        changed();
        try {
          if (await work(now)) out.done.push(now); else out.skipped++;
        } catch (error) {
          out.failed.push({ id: now, error });
          if (error?.fatal) { out.fatal = error; break; }
        }
      }
      out.left = waiting.length;
      waiting = [];
      now = null;
      running = stopping = false;
      changed();
    }

    // 順番待ちに加える。動いていなければ、前の結果を捨てて始める。first：待っているものより先にする（もう並んでいれば前へ移す）
    function add(ids, first = false) {
      if (!running) reset();
      stopping = false;
      const news = [...new Set(ids)].filter((id) => id !== now && (first || !waiting.includes(id)));
      waiting = first ? [...news, ...waiting.filter((id) => !news.includes(id))] : [...waiting, ...news];
      if (running) changed(); else if (waiting.length) loop();
    }

    // 処理している1つが終わったら止める
    function stop() { if (running) { stopping = true; changed(); } }
    // 終わった結果を忘れる
    function clear() { if (!running) { reset(); changed(); } }
    return { add, stop, clear, state };
  }

  return { create };
})();

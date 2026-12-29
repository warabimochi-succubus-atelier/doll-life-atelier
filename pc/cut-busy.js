// 切り抜いている間、動いていることが分かるように：切り抜いている1枚と、始めてからの秒数。1秒ごとに 'cuttick' を知らせる。
// ドール写真のダイアログ（pc/take-view.js）と、まとめての切り抜き（pc/cut-queue.js）の両方で使う（切り抜きは1枚ずつなので、1つだけ覚える）
const CutBusy = (() => {
  let id = null, usualText = '', since = 0, timer = 0;

  // 1枚にかかる時間の目安
  const usual = (model) => (CutoutModel.native ? (model && CutoutModel.triesGpu(model) ? '10〜30 秒' : '15〜40 秒') : CutoutModel.usesGpu() ? '10〜30 秒' : '1〜2 分');
  const tick = () => dispatchEvent(new Event('cuttick'));

  function begin(take, model) {
    clearInterval(timer);
    id = take;
    usualText = usual(model);
    since = performance.now();
    timer = setInterval(tick, 1000);
    tick();
  }
  function end() {
    clearInterval(timer);
    id = null;
    tick();
  }
  // GPU を使えないブラウザでは、切り抜きのあいだ画面が止まり、秒数も進まないので、出さない
  const frozen = () => !CutoutModel.native && !CutoutModel.usesGpu();
  const text = () => (id === null ? '' : frozen() ? '1〜2 分かかります。終わるまで画面は止まって見えますが、切り抜きは進んでいます。' : `${Math.floor((performance.now() - since) / 1000)} 秒たちました（ふつうは ${usualText}ほど。初めては長めです）`);

  return { begin, end, text, usual, now: () => id };
})();

// 指で操作する Canvas の共通部分（合成と、線を引く画面で使う）
const Pad = (() => {
  const TAP = 8; // これより動かさなければタップとみなす（画面の px）

  // Canvas の画素にそろえた、表示の大きさ（CSS の px）。表示の大きさ × dpr が半端なとき、描く範囲がこれより小さいと、端の1列が描かれずに残る
  function size(canvas) {
    const dpr = Math.min(3, devicePixelRatio || 1);
    return { width: Math.round(canvas.clientWidth * dpr) / dpr, height: Math.round(canvas.clientHeight * dpr) / dpr };
  }

  // Canvas の大きさを、表示の大きさに合わせる。戻り値は CSS の px での大きさ
  function fit(canvas) {
    const width = canvas.clientWidth, height = canvas.clientHeight, dpr = Math.min(3, devicePixelRatio || 1);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return { width, height, dpr };
  }

  // 明るい写真でも暗い写真でも見えるように、縁を付けて線を引く
  function stroke(x, width, path, dashed = true) {
    for (const [style, w, dash] of [['rgba(0,0,0,.55)', width * 2, []], ['#fff', width, dashed ? [width * 4, width * 3] : []]]) {
      x.strokeStyle = style;
      x.lineWidth = w;
      x.setLineDash(dash);
      x.beginPath();
      path();
      x.stroke();
    }
    x.setLineDash([]);
  }

  // 指の動きを渡す：start(e) → move(e, dx, dy)（動かしたとき）→ end(e, moved, cancelled)。2本目の指は無視する。
  // ready() が false の間は何もしない。tap は、これより動かさなければ動かしたとみなさない距離（タップを使わない画面では 0 にする）
  function drag(canvas, ready, { start, move, end }, tap = TAP) {
    let from = null, moved = false;
    canvas.addEventListener('pointerdown', (e) => {
      if (!ready() || from || e.button) return;
      from = { id: e.pointerId, x: e.clientX, y: e.clientY };
      moved = false;
      canvas.setPointerCapture(e.pointerId);
      start(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!ready() || e.pointerId !== from?.id) return;
      if (!moved) {
        if (Math.hypot(e.clientX - from.x, e.clientY - from.y) <= tap) return;
        moved = true;
        // 動き始めに tap の分だけ飛ばないように、ここから数え始める
        if (tap) { from.x = e.clientX; from.y = e.clientY; }
      }
      move(e, e.clientX - from.x, e.clientY - from.y);
    });
    const finish = (e) => {
      if (e.pointerId !== from?.id) return;
      from = null;
      if (ready()) end(e, moved, e.type === 'pointercancel');
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
  }

  return { size, fit, stroke, drag };
})();

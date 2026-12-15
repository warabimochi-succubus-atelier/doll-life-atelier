// iPhone を地面まで下ろして、カメラの高さを測る画面。精度を確かめるための表示だけで、撮影セットの値は変えない。
// センサーの値は計算に使うだけで、保存も送信もしない
const LiftView = (() => {
  const $ = (s) => document.querySelector(s);
  const WAIT = 20000; // 「置いた」が押されないまま待つ時間の上限（ミリ秒）
  const TEXT = {
    idle: 'iPhone を縦に持ち、写真を撮ったときの高さに構えてから始めます。',
    hold: 'その高さのまま、止めてください…',
    go: '下ろしてください。1〜2秒でまっすぐ下ろし、下の端を地面にそっと置いて、止まってから「置いた」を押します。',
  };
  const REASONS = {
    gap: 'センサーの値が途切れました。もう一度測ってください。',
    still: '動きを読み取れませんでした。止まった状態から、はっきり下ろしてください。',
    slow: '時間がかかりすぎました。1〜2秒で下ろしてください。',
    shaky: '揺れや衝撃が大きく、正しく測れませんでした。地面にそっと置いてください。',
    up: '上に動きました。撮ったときの高さから、地面へ下ろしてください。',
    range: '距離を測れませんでした。もう一度測ってください。',
  };

  let state = 'idle', samples = [], results = [], timer = null, opening = 0;

  function show(id) {
    leave();
    $('#lift-back').href = id ? `#set/${id}` : '#sets';
    results = [];
    renderResults();
    setState('idle');
  }

  function leave() {
    opening++;
    stop();
  }

  function setState(next, text = TEXT[next]) {
    state = next;
    $('#lift-text').textContent = text;
    $('#lift-text').classList.toggle('go', next === 'go');
    $('#lift-start').hidden = next !== 'idle';
    $('#lift-done').hidden = next === 'idle';
    $('#lift-done').disabled = next !== 'go';
  }

  function stop(text) {
    removeEventListener('devicemotion', onMotion);
    clearTimeout(timer);
    samples = [];
    setState('idle', text);
  }

  const vector = (v) => (v && [v.x, v.y, v.z].every(Number.isFinite) ? [v.x, v.y, v.z] : null);
  function onMotion(e) {
    const a = vector(e.acceleration), g = vector(e.accelerationIncludingGravity);
    if (!a || !g) return;
    samples.push({ t: e.timeStamp, a, g });
    if (state !== 'hold') return;
    if (Lift.quiet(samples)) {
      setState('go');
      clearTimeout(timer);
      timer = setTimeout(() => stop('時間が経ったため、止めました。もう一度始めてください。'), WAIT);
    } else samples = samples.filter((s) => s.t > e.timeStamp - 1000); // 構えるまでの動きは捨てる
  }

  $('#lift-start').addEventListener('click', async () => {
    const ticket = opening;
    if (typeof DeviceMotionEvent === 'undefined' || !isSecureContext) { setState('idle', '動きのセンサーが使えません。iPhone で、https のアドレスから開いてください。'); return; }
    // iPhone では、ボタンを押したときにだけ許可を求められる
    if (DeviceMotionEvent.requestPermission) {
      let answer;
      try { answer = await DeviceMotionEvent.requestPermission(); } catch (e) { console.error(e); }
      if (ticket !== opening) return;
      if (answer !== 'granted') { setState('idle', '動きのセンサーが許可されていません。Safari を閉じて開き直し、もう一度始めてください。'); return; }
    }
    stop();
    setState('hold');
    addEventListener('devicemotion', onMotion);
    timer = setTimeout(() => stop(samples.length ? '揺れが止まりませんでした。ひじを体に付けるなどして、止めてください。' : 'この端末では、動きを読めません。'), 6000);
  });

  // 押したときの揺れが入らないように、指が触れた時点までの値を使う
  let touched = null;
  $('#lift-done').addEventListener('pointerdown', (e) => { touched = e.timeStamp; });
  $('#lift-done').addEventListener('click', () => {
    if (state !== 'go') return;
    const end = touched ?? Infinity, r = Lift.measure(samples.filter((s) => s.t < end));
    touched = null;
    if (r.ok) results.push(r);
    stop(r.ok ? `カメラの高さは約 ${Math.round(r.height)} cm でした。続けて測ると、ばらつきが分かります。` : REASONS[r.reason]);
    renderResults();
  });

  function renderResults() {
    const heights = results.map((r) => r.height);
    $('#lift-results').hidden = !results.length;
    $('#lift-list').replaceChildren(...results.map((r) => Object.assign(document.createElement('li'), { textContent: `${r.height.toFixed(1)} cm（下ろした距離 ${r.drop.toFixed(1)} cm、${r.time.toFixed(1)} 秒）` })));
    if (results.length) $('#lift-median').textContent = `真ん中の値 ${Lift.median(heights).toFixed(1)} cm${results.length > 1 ? `、いちばん大きい値と小さい値の差 ${(Math.max(...heights) - Math.min(...heights)).toFixed(1)} cm` : ''}`;
  }
  $('#lift-clear').addEventListener('click', () => { results = []; renderResults(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state !== 'idle') stop('ほかの画面に移ったため、止めました。もう一度始めてください。'); });

  return { show, leave };
})();

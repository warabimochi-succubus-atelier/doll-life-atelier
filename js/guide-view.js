// 撮影ガイドの画面：カメラ映像に背景写真を重ね、傾き・光の向き・焦点距離を案内する。
// 映像は構図合わせの表示だけに使い、保存も送信もしない（ドールの写真は標準カメラで撮る）
const GuideView = (() => {
  const $ = (s) => document.querySelector(s);
  const SVG = 'http://www.w3.org/2000/svg';
  const MAIN_LENS = 26; // カメラ映像の写る範囲（35mm 換算）の目安。1倍のレンズ
  const SMOOTH = 0.2; // センサーの値のならし方（新しい値を混ぜる割合）
  const METER = 15; // 傾きの表示の端にあたる差（度）

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  let target = null; // 背景の { pitch, roll }
  let current = null; // 開いている背景（保存の形は撮影セット）
  let photoUrl = null, stream = null, accel = null, frame = 0, sensorTimer = null;

  // ---- 表示 ----

  async function show(id) {
    leave();
    const ticket = opening;
    $('#guide-body').hidden = true;
    $('#guide-missing').hidden = true;
    let item, blob;
    try { [item, blob] = await Promise.all([Store.set(id), Store.photo(id)]); } catch (e) { console.error(e); }
    if (ticket !== opening) return;
    $('#guide-back').href = item ? `#set/${id}` : '#sets';
    if (!item || !blob) { $('#guide-missing').hidden = false; return; }

    const r = Shot.resolve(item);
    target = { pitch: r.pitch, roll: r.roll };
    current = item;
    photoUrl = URL.createObjectURL(blob);
    $('#guide-photo').src = photoUrl;
    const stage = $('#guide-stage');
    stage.style.setProperty('--ratio', item.width / item.height);
    $('#guide-hold').textContent = item.width > item.height ? '背景は横長です。iPhone を横に持って合わせてください。' : '';
    // 2倍などで撮った背景には、映像を拡大して合わせる（0.5倍の背景には広げられない）
    const zoom = r.focal35 ? r.focal35 / MAIN_LENS : 1;
    $('#guide-video').style.transform = `scale(${Math.max(1, zoom)})`;
    $('#guide-wide').hidden = zoom >= 0.9;
    drawHorizon(item, r);
    showSpot();

    const light = Guide.light(r, item.weather);
    $('#guide-light-text').textContent = light.text;
    $('#guide-light-figure').toggleAttribute('hidden', light.direction === null);
    if (light.direction !== null) $('#guide-sun').setAttribute('transform', `rotate(${light.direction} 100 100)`);
    $('#guide-quality').textContent = light.quality ?? (item.weather ? '' : '背景の画面で天候を選ぶと、光の硬さを提案します');
    $('#guide-tips').replaceChildren(...Guide.tips(r, item.template).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    showMeter();
    $('#guide-body').hidden = false;
    showCloth(item.thumb, ticket);
  }

  function drawHorizon(item, r) {
    const svg = $('#guide-lines');
    svg.setAttribute('viewBox', `0 0 ${item.width} ${item.height}`);
    svg.replaceChildren();
    const line = r.f && r.pitch !== null ? Camera.horizon({ width: item.width, height: item.height, f: r.f, pitch: r.pitch, roll: r.roll }) : null;
    if (!line) return;
    for (const c of ['line-edge', 'line-main']) { // 明るい写真でも暗い写真でも見えるように、縁を付けて2回描く
      const l = document.createElementNS(SVG, 'line');
      l.setAttribute('class', c);
      [['x1', line[0].x], ['y1', line[0].y], ['x2', line[1].x], ['y2', line[1].y]].forEach(([k, v]) => l.setAttribute(k, v));
      svg.append(l);
    }
  }

  // ---- ドールを置く位置と、撮る距離 ----

  const SPOT_REASONS = {
    missing: '背景の倍率か傾きが分からないため、距離を計算できません。背景の画面で補ってください。',
    horizon: '地面より上の位置です。ドールの足元を置く地面をタップしてください。',
  };

  function showSpot() {
    const el = $('#guide-spot'), svg = $('#guide-lines');
    svg.querySelector('.spot-mark')?.remove();
    const spot = current?.spot;
    if (!spot) {
      el.textContent = '背景の上で、ドールを置きたい位置をタップすると、撮る距離と高さを示します。';
      el.dataset.level = 'unknown';
      return;
    }
    const mark = document.createElementNS(SVG, 'circle');
    mark.setAttribute('class', 'spot-mark');
    [['cx', spot.x], ['cy', spot.y], ['r', Math.max(current.width, current.height) * 0.012]].forEach(([k, v]) => mark.setAttribute(k, v));
    svg.append(mark);
    const limit = Store.homeDistance(), r = Guide.spot(current, spot, limit);
    if (!r.ok) { el.textContent = SPOT_REASONS[r.reason]; el.dataset.level = 'unknown'; return; }
    el.textContent = `ドールの足元から約 ${(r.distance / 100).toFixed(1)}m 離れ、高さ約 ${Math.round(r.height)}cm で撮ります。`
      + (Shot.cameraUnset(current) ? 'カメラの高さを選んでいないため、立って撮った高さで仮に計算しています。' : '')
      + (r.far ? `家で取れる距離（${limit}cm）より遠い位置です。近くから撮ると、遠近感が合わないことがあります。次に背景を撮るときは、低い位置から、ドールを置く場所の近くで撮ると合わせやすくなります。` : '');
    el.dataset.level = r.far ? 'fix' : 'ok';
  }

  $('#guide-stage').addEventListener('click', (e) => {
    if (!current) return;
    const box = $('#guide-stage').getBoundingClientRect();
    const spot = { x: ((e.clientX - box.left) / box.width) * current.width, y: ((e.clientY - box.top) / box.height) * current.height };
    current = { ...current, spot };
    showSpot();
    Store.updateSet(current.id, { spot }).catch((err) => { console.error(err); message('ドールを置く位置を保存できませんでした。'); });
  });

  async function showCloth(thumb, ticket) {
    const url = URL.createObjectURL(thumb), img = new Image();
    try {
      img.src = url;
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 }), x = c.getContext('2d');
      x.drawImage(img, 0, 0, 32, 32);
      const cloth = Guide.cloth(x.getImageData(0, 0, 32, 32).data);
      if (ticket !== opening) return;
      $('#guide-cloth-name').textContent = cloth.label;
      $('#guide-cloth-color').style.background = cloth.color;
    } catch (e) { console.error(e); } finally { URL.revokeObjectURL(url); }
  }

  // ---- 傾き ----

  function onSensor(e) {
    if (e.beta === null || e.gamma === null) return;
    clearTimeout(sensorTimer);
    const now = Camera.accelFromSensor(e.beta, e.gamma);
    accel = accel ? accel.map((v, i) => v + (now[i] - v) * SMOOTH) : now;
    frame ||= requestAnimationFrame(() => { frame = 0; showMeter(); });
  }

  function showMeter() {
    const meter = $('#guide-meter'), dot = $('#guide-dot'), text = $('#guide-aim');
    const now = accel && Camera.tilt(accel, Camera.holding(accel));
    const a = now && target ? Guide.aim(now, target) : null;
    meter.classList.toggle('ok', Boolean(a?.ok));
    dot.toggleAttribute('hidden', !a || (a.x === null && a.y === null));
    if (!a) { text.textContent = ''; return; }
    const at = (v) => 50 + Math.max(-1, Math.min(1, (v ?? 0) / METER)) * 42;
    dot.style.left = `${at(a.x)}%`;
    dot.style.top = `${at(a.y)}%`;
    text.textContent = a.ok ? '背景と同じ傾きです' : a.texts.join('、')
      || (target.pitch === null ? '背景の上下の傾きが分かりません' : 'カメラが真下か真上に近いため、左右の傾きは比べられません');
  }

  // ---- 開始と終了 ----

  const CAMERA_ERRORS = {
    NotAllowedError: 'カメラが許可されていません。Safari のアドレスバーの左のボタン →「Webサイトの設定」で、カメラを許可してください。',
    NotFoundError: 'カメラが見つかりません。',
    NotReadableError: 'カメラを使えません。ほかのアプリがカメラを使っていたら閉じてください。',
  };

  function message(...texts) {
    const p = $('#guide-error');
    p.textContent = texts.filter(Boolean).join(' ');
    p.hidden = !p.textContent;
  }

  async function startSensor() {
    if (typeof DeviceOrientationEvent === 'undefined') return '傾きのセンサーが使えません。';
    // iPhone では、ボタンを押したときにだけ許可を求められる
    if (DeviceOrientationEvent.requestPermission) {
      let answer;
      try { answer = await DeviceOrientationEvent.requestPermission(); } catch (e) { console.error(e); }
      if (answer !== 'granted') return '傾きのセンサーが許可されていません。Safari を閉じて開き直し、もう一度始めてください。';
    }
    return null;
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) return { error: isSecureContext ? 'カメラ映像が使えません。' : 'カメラ映像と傾きのセンサーは、https で開いたときだけ使えます。' };
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } }) };
    } catch (e) {
      console.error(e);
      return { error: CAMERA_ERRORS[e.name] || 'カメラ映像を始められませんでした。' };
    }
  }

  async function start() {
    const ticket = opening, button = $('#guide-start');
    button.disabled = true;
    message();
    // センサーの許可は、ボタンを押した処理の中で先に求める（後にすると iPhone が断る）
    const sensor = startSensor();
    const [sensorError, camera] = await Promise.all([sensor, sensor.then(startCamera)]);
    button.disabled = false;
    if (ticket !== opening) { camera.stream?.getTracks().forEach((t) => t.stop()); return; }
    if (!sensorError) {
      addEventListener('deviceorientation', onSensor);
      clearTimeout(sensorTimer);
      sensorTimer = setTimeout(() => { if (!accel) $('#guide-aim').textContent = 'この端末では傾きを読めません'; }, 2000);
    }
    if (camera.stream) {
      stream = camera.stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => stop('カメラ映像が止まりました。もう一度始めてください。'));
      const video = $('#guide-video');
      video.srcObject = stream;
      video.play().catch((e) => console.error(e));
      $('#guide-stage').classList.add('live');
      $('#guide-stage').scrollIntoView({ block: 'center' });
    }
    button.hidden = Boolean(stream);
    $('#guide-stop').hidden = !stream;
    message(camera.error, sensorError);
  }

  function stop(text = '') {
    removeEventListener('deviceorientation', onSensor);
    clearTimeout(sensorTimer);
    cancelAnimationFrame(frame);
    frame = 0;
    accel = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    $('#guide-video').srcObject = null;
    $('#guide-stage').classList.remove('live');
    $('#guide-start').hidden = false;
    $('#guide-start').disabled = false;
    $('#guide-stop').hidden = true;
    message(text);
    showMeter();
  }

  function leave() {
    opening++;
    stop();
    target = null;
    current = null;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null;
    $('#guide-photo').removeAttribute('src');
  }

  $('#guide-start').addEventListener('click', start);
  $('#guide-stop').addEventListener('click', () => stop());
  // 標準カメラに切り替えたときなどは、カメラを手放す（戻ったら、もう一度始めてもらう）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && stream) stop('ほかの画面に移ったため、ガイドを止めました。');
  });
  const setOpacity = () => { $('#guide-photo').style.opacity = $('#guide-opacity').value / 100; };
  $('#guide-opacity').addEventListener('input', setOpacity);
  setOpacity();

  return { show, leave };
})();

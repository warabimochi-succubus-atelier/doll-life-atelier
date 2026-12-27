// 撮影ガイドの画面：カメラ映像に背景写真を重ね、傾き・光の向き・焦点距離を案内する。
// 重ね方（輪郭の線・半透明）は WebGL で描き、水平線とドールを置く円柱は SVG で重ねる（計算は js/overlay.js）。
// 映像は構図合わせの表示だけに使い、保存も送信もしない（ドールの写真は標準カメラで撮る）
const GuideView = (() => {
  const $ = (s) => document.querySelector(s);
  const SVG = 'http://www.w3.org/2000/svg';
  const MAIN_LENS = 26; // カメラ映像の写る範囲（35mm 換算）の目安。1倍のレンズ
  const SMOOTH = 0.2; // センサーの値のならし方（新しい値を混ぜる割合）
  const METER = 15; // 傾きの表示の端にあたる差（度）
  const BG_MAX = 2048; // 背景のテクスチャの長辺
  const TAP_MOVE = 8; // これより動いたら、タップではなくなぞったとみなす（画面の px）
  const PREFS_KEY = 'doa.atelier.guideOverlay'; // 重ね方の選び方（端末ごとに覚える）
  const INTRO = { hold: 1800, fade: 600 }; // カメラを始める前に、背景写真を見せる長さ（ミリ秒）

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  let target = null; // 背景の { pitch, roll }
  let current = null; // 開いている背景（保存の形は撮影セット）
  let view = null; // 背景の Camera の view（倍率か傾きが分からなければ null）
  let light = null; // 背景の光（Guide.light の戻り値）
  let primed = null; // 一覧などで押したときに始めた、センサーの許可 { id, sensor }
  let dolls = [];
  let photoUrl = null, stream = null, accel = null, frame = 0, sensorTimer = null;

  // 円柱・水平線・光の向きを出すか。消したままにならないように覚えず、背景を開くか地面をタップすると出す
  let marks = true;

  // ---- 重ね方の選び方 ----

  const DEFAULTS = { mode: 'edge', edge: 45, color: 'pink', opacity: 50 };
  let prefs = { ...DEFAULTS };
  try { prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch (e) { console.error(e); }
  if (!Overlay.MODES.some((m) => m.id === prefs.mode)) prefs.mode = DEFAULTS.mode;
  function savePrefs(changes) {
    prefs = { ...prefs, ...changes };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { console.error(e); }
    showPrefs();
    drawLines();
    redraw();
  }

  // ---- WebGL ----

  const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

  // vUv は左下が (0, 0)。テクスチャは上下を返して読み込むので、同じ向きで読める
  const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uVideo, uBg, uEdge;
uniform float uHasVideo, uMode, uOpacity, uEdgeTh, uIntro;
uniform vec2 uVScale;
uniform vec3 uEdgeColor;
void main() {
  vec3 b = texture2D(uBg, vUv).rgb;
  vec2 p = (vUv - 0.5) * uVScale + 0.5;
  bool inside = p.x >= 0.0 && p.x <= 1.0 && p.y >= 0.0 && p.y <= 1.0;
  vec3 v = inside ? texture2D(uVideo, p).rgb : b * 0.35; // 持ち方が背景と違うと枠が余るので、暗くした背景で埋める
  vec3 c;
  if (uHasVideo < 0.5) { c = b; } // カメラを始める前は背景だけ
  else if (uMode < 0.5) { // 輪郭の線
    float e = texture2D(uEdge, vUv).r;
    c = mix(v, uEdgeColor, smoothstep(uEdgeTh, uEdgeTh + 0.12, e));
  } else { // 半透明
    c = mix(v, b, uOpacity);
  }
  c = mix(c, b, uIntro); // 始めたばかりのときは、背景写真を見せる
  gl_FragColor = vec4(c, 1.0);
}`;

  let gl = null, uni = {}, tex = {}, glTried = false;

  // 初めて使うときに作る。使えなければ false（半透明の重ね方だけにする）
  function initGl() {
    if (glTried) return Boolean(gl);
    glTried = true;
    try {
      const g = $('#guide-canvas').getContext('webgl', { antialias: false, premultipliedAlpha: false });
      if (!g) return false;
      const shader = (type, src) => {
        const s = g.createShader(type);
        g.shaderSource(s, src);
        g.compileShader(s);
        if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s));
        return s;
      };
      const prog = g.createProgram();
      g.attachShader(prog, shader(g.VERTEX_SHADER, VERT));
      g.attachShader(prog, shader(g.FRAGMENT_SHADER, FRAG));
      g.linkProgram(prog);
      if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog));
      g.useProgram(prog);
      g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
      const loc = g.getAttribLocation(prog, 'aPos');
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
      for (const n of ['uVideo', 'uBg', 'uEdge', 'uHasVideo', 'uMode', 'uOpacity', 'uEdgeTh', 'uIntro', 'uVScale', 'uEdgeColor']) uni[n] = g.getUniformLocation(prog, n);
      ['video', 'bg', 'edge'].forEach((name, i) => {
        const t = g.createTexture();
        g.activeTexture(g.TEXTURE0 + i);
        g.bindTexture(g.TEXTURE_2D, t);
        for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
        tex[name] = { t, unit: i };
      });
      g.uniform1i(uni.uVideo, 0);
      g.uniform1i(uni.uBg, 1);
      g.uniform1i(uni.uEdge, 2);
      gl = g;
    } catch (e) { console.error(e); gl = null; }
    return Boolean(gl);
  }

  // 前に開いた背景が一瞬見えないように、黒にしておく
  function clearTextures() {
    for (const name of ['bg', 'edge']) upload(name, new ImageData(1, 1));
  }

  function upload(name, source) {
    gl.activeTexture(gl.TEXTURE0 + tex[name].unit);
    gl.bindTexture(gl.TEXTURE_2D, tex[name].t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  // 背景写真と、その輪郭をテクスチャにする
  async function loadTextures(blob, thumb, ticket) {
    // iPhone では元の写真を読むのに数秒かかるので、先に一覧用の小さい写真を出す
    if (thumb) {
      try {
        const first = await Photo.decode(thumb);
        if (ticket !== opening) return;
        upload('bg', first);
        introSeen();
        redraw();
      } catch (e) { console.error(e); }
    }
    const img = await Photo.decode(blob);
    if (ticket !== opening) return;
    const big = Photo.reduce(img, BG_MAX);
    upload('bg', big);
    introSeen();
    big.width = big.height = 0; // iPhone の Safari が Canvas のメモリを早く返すように
    const small = Photo.reduce(img, Overlay.EDGE_MAX), w = small.width, h = small.height;
    const e = Overlay.edges(small.getContext('2d').getImageData(0, 0, w, h).data, w, h), out = new ImageData(w, h);
    small.width = small.height = 0;
    for (let i = 0; i < w * h; i++) { out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = e[i]; out.data[i * 4 + 3] = 255; }
    if (ticket !== opening) return;
    upload('edge', out);
    redraw();
  }

  // 画面の大きさに合わせて Canvas の画素数を決める
  function sizeCanvas() {
    const canvas = $('#guide-canvas'), box = $('#guide-stage').getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(box.width * dpr)), h = Math.max(1, Math.round(box.height * dpr));
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  }
  new ResizeObserver(() => { if (gl && current) { sizeCanvas(); redraw(); } }).observe($('#guide-stage'));

  const videoScale = (video) => Overlay.videoScale({ width: current.width, height: current.height, focal35: Shot.resolve(current).focal35 }, video.videoWidth, video.videoHeight, MAIN_LENS);
  // WebGL が使えないときの表示：枠いっぱいに広げた映像（object-fit: cover）を、同じ大きさになるように拡大・縮小する
  $('#guide-video').addEventListener('resize', (e) => {
    const video = e.target;
    if (!current || !video.videoWidth) return;
    video.style.transform = `scale(${Math.min(1, (current.width / current.height) / (video.videoWidth / video.videoHeight)) / videoScale(video)[0]})`;
  });

  function draw(now) {
    frame = 0;
    if (!gl || !current) return;
    const video = $('#guide-video');
    const live = Boolean(stream && video.readyState >= 2);
    if (live) upload('video', video);
    const m = { edge: 0, blend: 1 }[prefs.mode];
    const opacity = prefs.opacity / 100;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.uniform1f(uni.uHasVideo, live ? 1 : 0);
    gl.uniform1f(uni.uMode, m);
    gl.uniform1f(uni.uOpacity, opacity);
    gl.uniform1f(uni.uIntro, introAmount(now));
    gl.uniform1f(uni.uEdgeTh, Overlay.edgeThreshold(prefs.edge));
    gl.uniform2fv(uni.uVScale, videoScale(video));
    gl.uniform3fv(uni.uEdgeColor, (Overlay.EDGE_COLORS.find((c) => c.id === prefs.color) ?? Overlay.EDGE_COLORS[0]).rgb);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (stream) frame = requestAnimationFrame(draw);
  }
  // ---- 初めに背景写真を見せる ----
  // 一覧から開いてすぐカメラを始めるとき、どの背景かが分かるように、背景写真を少し見せてから映像に替える
  // 時間は写真が見えてから数え、重ねる準備（loadTextures）が終わるまでは映像に替えない
  let intro = null; // { from（見せ始めた時刻）, until（見せ終わる時刻。決まるまで null）, timer }
  let seenAt = null, ready = false; // 背景写真が見えた時刻と、重ねる準備が終わったか
  const introAmount = (now) => (!intro ? 0 : intro.until === null ? 1 : Math.min(1, Math.max(0, (intro.until - now) / INTRO.fade)));
  function introSeen() { seenAt ??= performance.now(); }
  function introReady() {
    ready = true;
    introSeen();
    if (!intro || intro.until !== null) return;
    const now = performance.now();
    intro.until = Math.max(now, Math.max(intro.from, seenAt) + INTRO.hold) + INTRO.fade;
    intro.timer = setTimeout(endIntro, intro.until - now);
  }
  function startIntro() {
    endIntro();
    intro = { from: performance.now(), until: null, timer: null };
    if (ready) introReady();
    $('#guide-intro').textContent = `「${current.name}」に合わせます`;
    $('#guide-intro').hidden = false;
    $('#guide-stage').classList.add('intro');
  }
  function endIntro() {
    clearTimeout(intro?.timer);
    intro = null;
    $('#guide-intro').hidden = true;
    $('#guide-stage').classList.remove('intro');
  }

  // カメラを始める前は、値を変えたときだけ描き直す（始めた後は毎こま描く）
  const redraw = () => { if (!stream) draw(performance.now()); };

  // ---- 表示 ----

  async function show(id) {
    leave();
    const ticket = opening;
    $('#guide-body').hidden = true;
    $('#guide-missing').hidden = true;
    let item, blob;
    try { [item, blob, dolls] = await Promise.all([Store.set(id), Store.photo(id), Store.dolls()]); } catch (e) { console.error(e); }
    if (ticket !== opening) return;
    if (!item || !blob) { $('#guide-missing').hidden = false; return; }

    const r = Shot.resolve(item);
    target = { pitch: r.pitch, roll: r.roll };
    current = item;
    view = Guide.view(item);
    photoUrl = URL.createObjectURL(blob);
    $('#guide-photo').src = photoUrl;
    const stage = $('#guide-stage');
    stage.style.setProperty('--ratio', item.width / item.height);
    // 2倍などで撮った背景には、映像を拡大して合わせる（0.5倍の背景には広げられない）
    const zoom = r.focal35 ? r.focal35 / MAIN_LENS : 1;
    $('#guide-wide').hidden = zoom >= 0.9;

    const useGl = initGl();
    stage.classList.toggle('gl', useGl);
    $('#guide-canvas').hidden = !useGl;
    $('#guide-gl-note').hidden = useGl;

    light = Guide.light(r, item.weather);
    $('#guide-tag-zoom').textContent = r.focal35 ? `${Match.zoomLabel(r.focal35)}で撮る` : '';

    fillDolls();
    fillPlace();
    showPrefs();
    marks = true;
    drawLines();

    showMeter();
    $('#guide-body').hidden = false;
    if (useGl) {
      clearTextures();
      sizeCanvas();
      redraw();
    }
    seenAt = null;
    ready = false;
    (useGl ? loadTextures(blob, item.thumb, ticket) : $('#guide-photo').decode())
      .catch((e) => { console.error(e); if (useGl && ticket === opening) message('背景写真を重ねる準備ができませんでした。'); })
      .then(() => { if (ticket === opening) introReady(); });
    // 一覧などから開き、足元を決めてあれば、そのままカメラを始める
    if (primed?.id === id && item.spot) start(primed.sensor, true);
    primed = null;
  }

  // 重ね方の選び方を画面に出す。WebGL が使えないときは半透明だけ
  function showPrefs() {
    const mode = gl ? prefs.mode : 'blend';
    for (const b of $('#guide-modes').children) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
      b.hidden = !gl && b.dataset.mode !== 'blend';
    }
    for (const p of document.querySelectorAll('.guide-panel')) p.hidden = p.dataset.mode !== mode;
    $('#guide-edge').value = prefs.edge;
    $('#guide-edge-color').value = prefs.color;
    $('#guide-opacity').value = prefs.opacity;
    $('#guide-photo').style.opacity = prefs.opacity / 100; // WebGL が使えないときの表示
  }

  $('#guide-modes').append(...Overlay.MODES.map((m) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: m.label });
    b.dataset.mode = m.id;
    return b;
  }));
  for (const b of $('#guide-modes').children) b.addEventListener('click', () => savePrefs({ mode: b.dataset.mode }));
  $('#guide-edge-color').append(...Overlay.EDGE_COLORS.map((c) => Object.assign(document.createElement('option'), { value: c.id, textContent: c.label })));
  $('#guide-edge').addEventListener('input', (e) => savePrefs({ edge: +e.target.value }));
  $('#guide-edge-color').addEventListener('change', (e) => savePrefs({ color: e.target.value }));
  $('#guide-opacity').addEventListener('input', (e) => savePrefs({ opacity: +e.target.value }));
  $('#guide-show-marks').addEventListener('change', (e) => { marks = e.target.checked; drawLines(); });

  // ---- ドールを置く円柱 ----

  // 背景で選んだドール。まだなら、最後に使ったドール（端末ごとに覚える）、それもなければ初めに登録したドール
  const chosenDoll = () => dolls.find((d) => d.id === current?.guideDollId) ?? dolls.find((d) => d.id === prefs.doll) ?? dolls[0] ?? null;

  function fillDolls() {
    const select = $('#guide-doll'), doll = chosenDoll();
    select.replaceChildren(...(dolls.length ? dolls.map((d) => option(d.id, `${d.name}（${d.height}cm）`)) : [option('', '登録したドールがありません')]));
    select.disabled = !dolls.length;
    select.value = doll?.id ?? '';
  }

  const width = () => chosenDoll()?.guideWidth ?? Overlay.CYLINDER_WIDTH; // ドールの設定の直径

  // 背景ごとに覚える（背景によって置くドールが違うため）
  function saveSet(changes, what) {
    current = { ...current, ...changes };
    drawLines();
    Store.updateSet(current.id, changes).catch((err) => { console.error(err); message(`${what}を保存できませんでした。`); });
  }
  $('#guide-doll').addEventListener('change', (e) => { savePrefs({ doll: e.target.value }); saveSet({ guideDollId: e.target.value }, 'ドール'); });

  // ---- 背景を撮ったときのカメラの高さと天候。変えると、円柱・距離・影にすぐ反映する ----

  const option = (value, textContent, disabled = false) => Object.assign(document.createElement('option'), { value, textContent, disabled });
  $('#guide-weather').append(option('', '選んでください'), ...Shot.WEATHERS.map((w) => option(w, w)));

  function fillPlace() {
    const standing = Store.standingHeight(), camera = Shot.cameraValue(current, standing);
    $('#guide-camera').replaceChildren(...Shot.cameraOptions(standing).map((o) => option(o.value, o.label, o.disabled)));
    $('#guide-camera').value = camera;
    $('#guide-camera-custom').hidden = camera !== 'custom';
    $('#guide-camera-cm').value = current.cameraHeight;
    $('#guide-camera-error').hidden = true;
    $('#guide-weather').value = current.weather ?? '';
    $('#guide-place').open = Shot.cameraUnset(current) || !current.weather; // 決まっていないときだけ開いておく
    showPlace();
  }
  // 畳んだままでも、今の値が分かるようにする
  function showPlace() {
    $('#guide-place-now').textContent = `カメラの高さ ${Math.round(current.cameraHeight)}cm・天候 ${current.weather ? `${current.weather}${current.weatherAuto ? '（自動）' : ''}` : '（選んでください）'}`;
  }
  function savePlace(changes, what) {
    const next = { ...current, ...changes };
    light = Guide.light(Shot.resolve(next), next.weather);
    saveSet(changes, what);
    showPlace();
  }
  $('#guide-camera').addEventListener('change', (e) => {
    const custom = e.target.value === 'custom';
    $('#guide-camera-custom').hidden = !custom;
    $('#guide-camera-error').hidden = true;
    if (custom) { $('#guide-camera-cm').value = current.cameraHeight; $('#guide-camera-cm').focus(); } else savePlace({ cameraHeight: Number(e.target.value), cameraChosen: true }, 'カメラの高さ');
  });
  $('#guide-camera-cm').addEventListener('change', (e) => {
    if (!current) return; // 入力の途中でほかの画面へ移ったとき
    const v = Shot.parseNumber(e.target.value, Shot.CAMERA_HEIGHT_RANGE);
    $('#guide-camera-error').hidden = v !== null;
    if (v !== null) { e.target.value = v; savePlace({ cameraHeight: v, cameraChosen: true }, 'カメラの高さ'); }
  });
  $('#guide-weather').addEventListener('change', (e) => savePlace({ weather: e.target.value || null, weatherAuto: false }, '天候'));

  // ---- 背景の情報（名前と撮影情報）。カメラを止めずに見られるよう、ダイアログで出す ----

  const infoDialog = $('#info-dialog');
  $('#guide-info').addEventListener('click', () => {
    $('#info-name').value = current.name;
    $('#info-facts').replaceChildren(...SetView.factList(current));
    $('#info-missing').hidden = !Shot.resolve(current).missing.length;
    $('#info-fill').href = `#set/${current.id}`;
    infoDialog.showModal();
  });
  function saveName() {
    if (!current) return; // ほかの画面へ移ったとき
    const name = $('#info-name').value.trim().slice(0, 100);
    if (!name) $('#info-name').value = current.name;
    else if (name !== current.name) saveSet({ name }, '名前');
  }
  $('#info-name').addEventListener('change', saveName);
  infoDialog.addEventListener('close', saveName);
  $('#info-close').addEventListener('click', () => infoDialog.close());

  // ---- 水平線、ドールを置く位置と円柱、撮る距離 ----

  const SPOT_REASONS = {
    missing: '背景の倍率か傾きが分からないため、距離を計算できません。下の「背景の情報」で補ってください。',
    horizon: '地面より上の位置です。ドールの足元を置く地面をタップしてください。',
  };

  function add(tag, attrs, cls) {
    const el = document.createElementNS(SVG, tag);
    el.setAttribute('class', cls);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    $('#guide-lines').append(el);
  }
  const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  function drawLines() {
    const svg = $('#guide-lines');
    svg.replaceChildren();
    if (!current) return;
    svg.setAttribute('viewBox', `0 0 ${current.width} ${current.height}`);
    svg.style.visibility = marks ? '' : 'hidden';
    $('#guide-show-marks').checked = marks;
    const line = view ? Camera.horizon(view) : null;
    // 明るい写真でも暗い写真でも見えるように、縁を付けて2回描く
    $('#guide-tag-light').textContent = marks && light?.short ? `光：${light.short}` : '';
    $('#guide-tag-doll').textContent = marks && dolls.length > 1 ? `ドール：${chosenDoll().name}` : ''; // どのドールの円柱か
    if (line) for (const c of ['line-edge', 'line-main']) add('line', { x1: line[0].x, y1: line[0].y, x2: line[1].x, y2: line[1].y }, c);
    showSpot();
  }

  function showSpot() {
    const el = $('#guide-spot'), spot = current?.spot;
    if (!spot) {
      el.textContent = 'ドールの足元を置く地面をタップしてください。';
      el.dataset.level = 'unknown';
      return;
    }
    const doll = chosenDoll(), grow = Life.guideRatio(doll), r = Guide.spot(current, spot, grow);
    if (!r.ok) {
      el.textContent = SPOT_REASONS[r.reason];
      el.dataset.level = 'unknown';
    } else if (!doll) { // ドールの大きさに縮める前の距離を出すと、間違った案内になる
      el.textContent = '「設定」でドールを登録すると、円柱と撮る距離が出ます。';
      el.dataset.level = 'unknown';
    } else {
      const { lit, tooNear } = drawCylinder(spot);
      el.textContent = tooNear ? '近すぎて写真に収まりません。もっと奥の地面をタップしてください。' : `${lit && stream && marks ? '円柱（ドール）の黄色い側に光を当て、' : ''}足元から約 ${r.distance < 100 ? `${Math.round(r.distance)}cm` : `${(r.distance / 100).toFixed(1)}m`}、高さ約 ${Math.round(r.height)}cm から${stream ? '、ガイドに合わせて iPhone 標準のカメラで撮ります。' : '撮る位置です。決まったら「ガイドを始める」を押します。'}`
        + (r.close ? 'ピントが合わなければ、合う所まで離れます。' : '')
        + (Shot.cameraUnset(current) ? 'カメラの高さが未設定なので、仮の値です。' : '');
      el.dataset.level = tooNear ? 'fix' : 'ok';
    }
    add('circle', { cx: spot.x, cy: spot.y, r: Math.max(current.width, current.height) * 0.012 }, 'spot-mark');
  }

  // 側面を薄く塗り、上下の円の奥の半分は点線、手前は実線で描く。
  // 戻り値：{ lit（光の当たる側を塗ったか）, tooNear（近すぎて、円柱が写真に収まらないか） }
  function drawCylinder(spot) {
    const doll = chosenDoll(), grow = Life.guideRatio(doll), c = Overlay.cylinder(spot, view, current.cameraHeight, doll.height * grow, width() * grow);
    // カメラの高さや近さによっては、円柱を投影できないか、写真よりずっと大きくなる
    if (!c) return { lit: false, tooNear: true };
    const tooNear = spot.y - c.top.front[Math.floor(c.top.front.length / 2)].y > current.height;
    const lit = light?.direction !== null ? Overlay.sunlight(spot, view, current.cameraHeight, doll.height * grow, width() * grow, light.direction, light.elevation) : null;
    if (lit) drawLight(lit, c);
    else add('path', { d: `${path([...c.bottom.front, ...c.top.front.slice().reverse()])} Z` }, 'cylinder-side');
    add('path', { d: path(c.bottom.back) }, 'cylinder-back');
    for (const p of [c.top.back, c.top.front, c.bottom.front]) {
      add('path', { d: path(p) }, 'cylinder-edge');
      add('path', { d: path(p) }, 'cylinder-line');
    }
    for (const i of [0, c.bottom.front.length - 1]) {
      const a = c.bottom.front[i], b = c.top.front[i];
      add('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }, 'cylinder-edge');
      add('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }, 'cylinder-line');
    }
    return { lit: Boolean(lit), tooNear };
  }

  // 光：地面に伸びる影、円柱の明るい側と暗い側、光の来る向きの矢印。ドールの見え方と比べて、ライトを置く
  const HARD = [null, '晴れ', '夕方']; // くっきりした影の出る天候。ほかは影を出さない
  function drawLight(lit, c) {
    const hard = HARD.includes(current.weather ?? null) && lit.shadow;
    if (hard) add('path', { d: `${path(lit.shadow)} Z` }, 'light-shadow');
    lit.sides.forEach((v, i) => {
      const quad = [c.bottom.front[i], c.bottom.front[i + 1], c.top.front[i + 1], c.top.front[i]];
      add('path', { d: `${path(quad)} Z`, 'fill-opacity': (0.03 + 0.55 * Math.abs(v)).toFixed(2) }, v > 0 ? 'light-lit' : 'light-dark');
    });
    if (lit.arrow) drawArrow(lit.arrow);
  }
  function drawArrow({ from, to }) {
    const size = Math.max(current.width, current.height), dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy), head = size * 0.03;
    if (len > head * 1.5) { // 光がほぼ正面や背中から来ると、矢印はほとんど点になる
      const u = { x: dx / len, y: dy / len }, neck = { x: to.x - u.x * head, y: to.y - u.y * head };
      const tip = [to, { x: neck.x - u.y * head * 0.6, y: neck.y + u.x * head * 0.6 }, { x: neck.x + u.y * head * 0.6, y: neck.y - u.x * head * 0.6 }];
      for (const cls of ['light-edge', 'light-ray']) add('line', { x1: from.x, y1: from.y, x2: neck.x, y2: neck.y }, cls);
      add('path', { d: `${path(tip)} Z` }, 'light-head');
    }
    add('circle', { cx: from.x, cy: from.y, r: size * 0.018 }, 'light-head');
  }

  // タップで足元を置く（カメラは始めない。始める前や止めた後に、背景写真の上で置き場所を選べるように）。なぞったとき（画面を動かすとき）は置かない
  let press = null;
  const stagePoint = (e) => {
    const box = $('#guide-stage').getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };
  $('#guide-stage').addEventListener('pointerdown', (e) => {
    if (!current) return;
    if (intro) { endIntro(); return; } // 背景写真を見せている間のタップは、足元を動かさずに映像へ進む
    press = { x: e.clientX, y: e.clientY, moved: false };
  });
  $('#guide-stage').addEventListener('pointermove', (e) => {
    if (!press) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_MOVE) press.moved = true;
  });
  $('#guide-stage').addEventListener('pointerup', (e) => {
    const p = press;
    press = null;
    if (!p || p.moved || !current) return;
    const at = stagePoint(e);
    const spot = { x: at.x * current.width, y: at.y * current.height };
    const doll = chosenDoll(), changes = { spot, ...(doll ? { guideDollId: doll.id } : {}) }; // 後でほかのドールを使っても、この背景の円柱が変わらないように、ドールも残す
    current = { ...current, ...changes };
    marks = true;
    if (doll && prefs.doll !== doll.id) savePrefs({ doll: doll.id });
    drawLines();
    if (!stream && $('#guide-spot').dataset.level === 'ok') nudgeStart();
    Store.updateSet(current.id, changes).catch((err) => { console.error(err); message('ドールを置く位置を保存できませんでした。'); });
  });
  // 足元を置いたら、次に押す「ガイドを始める」を光らせて知らせる（置き直すたびに、初めから光らせる）
  function nudgeStart() {
    const button = $('#guide-start');
    button.classList.remove('nudge');
    void button.offsetWidth; // 動きを初めからやり直す
    button.classList.add('nudge');
  }
  // 一覧や背景の情報から撮影ガイドを開くとき。押した処理の中で、センサーの許可を求めておく
  addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="#guide/"]'), id = a?.hash.split('/')[1];
    if (id && (sensorAllowed || a.hasAttribute('data-starts'))) primed = { id, sensor: startSensor() };
  });
  $('#guide-stage').addEventListener('pointercancel', () => { press = null; });

  // ---- 傾き ----

  let meterFrame = 0;
  function onSensor(e) {
    if (e.beta === null || e.gamma === null) return;
    clearTimeout(sensorTimer);
    const now = Camera.accelFromSensor(e.beta, e.gamma);
    accel = accel ? accel.map((v, i) => v + (now[i] - v) * SMOOTH) : now;
    meterFrame ||= requestAnimationFrame(() => { meterFrame = 0; showMeter(); });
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

  const inApp = Boolean(navigator.standalone) || matchMedia('(display-mode: standalone)').matches; // ホーム画面のアイコンから開いているか
  const CAMERA_ERRORS = {
    NotAllowedError: Guide.denied('カメラ', inApp),
    NotFoundError: 'カメラが見つかりません。',
    NotReadableError: 'カメラを使えません。ほかのアプリがカメラを使っていたら閉じてください。',
  };

  function message(...texts) {
    const p = $('#guide-error');
    p.textContent = texts.filter(Boolean).join(' ');
    p.hidden = !p.textContent;
  }

  let sensorAllowed = false; // 許可されたか。戻ったときに自動で始め直すときは、もう聞かない（押した処理の外では聞けないため）
  async function startSensor() {
    if (sensorAllowed) return null;
    if (typeof DeviceOrientationEvent === 'undefined') return '傾きのセンサーが使えません。';
    // iPhone では、ボタンを押したときにだけ許可を求められる
    if (DeviceOrientationEvent.requestPermission) {
      let answer;
      try { answer = await DeviceOrientationEvent.requestPermission(); } catch (e) { console.error(e); }
      if (answer !== 'granted') return `傾きのセンサーが許可されていません。${inApp ? 'アプリ' : 'Safari '}を閉じて開き直し、もう一度始めてください。`;
    }
    sensorAllowed = true;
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

  // asked：先に求めておいたセンサーの許可。withIntro：初めに背景写真を見せる
  async function start(asked = null, withIntro = false) {
    const ticket = opening, button = $('#guide-start');
    resume = false;
    button.disabled = true;
    button.classList.remove('nudge');
    message();
    // センサーの許可は、ボタンを押した処理の中で先に求める（後にすると iPhone が断る）
    const sensor = asked ?? startSensor();
    const [sensorError, camera] = await Promise.all([sensor, sensor.then(startCamera)]);
    button.disabled = false;
    if (ticket !== opening || document.hidden) {
      camera.stream?.getTracks().forEach((t) => t.stop());
      if (ticket === opening) resume = true; // 準備の間に標準のカメラへ切り替えたとき
      return;
    }
    if (!sensorError) {
      addEventListener('deviceorientation', onSensor);
      clearTimeout(sensorTimer);
      sensorTimer = setTimeout(() => { if (!accel) $('#guide-aim').textContent = 'この端末では傾きを読めません'; }, 2000);
    }
    if (camera.stream) {
      stream = camera.stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => { stop('カメラ映像が止まりました。もう一度始めてください。'); resume = true; }); // 離れている間に止まったら、戻ったときに始め直す
      const video = $('#guide-video');
      video.srcObject = stream;
      video.play().catch((e) => console.error(e));
      $('#guide-stage').classList.add('live');
      if (withIntro) startIntro();
      $('#guide-stage').scrollIntoView({ block: 'center' });
      cancelAnimationFrame(frame);
      if (gl) frame = requestAnimationFrame(draw);
      keepAwake();
      drawLines(); // 案内の文を、始めた後のものにする
    }
    button.hidden = Boolean(stream);
    $('#guide-stop').hidden = !stream;
    message(camera.error, sensorError);
  }

  // ガイドの間は、画面が自動で消えないようにする（ドールの姿勢を直す間など）。ほかの画面へ移ると、端末が自動で解く
  let awake = null;
  async function keepAwake() {
    const mine = stream;
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (stream === mine) awake = lock ?? null;
      else lock?.release();
    } catch (e) { console.error(e); } // 使えない端末や、電池の残りが少ないとき
  }

  let resume = false; // 標準のカメラなどから戻ったら、ガイドを始め直すか
  function stop(text = '') {
    resume = false;
    awake?.release().catch(() => {});
    awake = null;
    endIntro();
    removeEventListener('deviceorientation', onSensor);
    clearTimeout(sensorTimer);
    cancelAnimationFrame(meterFrame);
    meterFrame = 0;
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
    redraw();
    drawLines(); // 案内の文を、始める前のものに戻す
  }

  function leave() {
    opening++;
    $('#guide-start').classList.remove('nudge');
    stop();
    target = null;
    current = null;
    view = null;
    light = null;
    press = null;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null;
    $('#guide-photo').removeAttribute('src');
    $('#guide-lines').replaceChildren();
  }

  $('#guide-start').addEventListener('click', () => start());
  $('#guide-stop').addEventListener('click', () => stop());
  // 標準カメラに切り替えたときなど。離れる間の映像は iPhone が止める。こちらからカメラを手放すと、戻って取り直すときに
  // また許可を聞かれるので、手放さずにおき、戻って映像が動けばそのまま使う。動かなければ始め直す
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (stream) resume = true; } else if (resume && current) back();
  });
  const BACK = { every: 100, wait: 2000 }; // 戻ってから、映像が動くのを待つ長さ（ミリ秒）
  let trip = 0; // 待つ間にまた離れたときに、前の待ちをやめるための番号
  async function back() {
    const mine = ++trip, ticket = opening, kept = stream, video = $('#guide-video');
    if (kept) {
      const from = video.currentTime, track = kept.getVideoTracks()[0];
      keepAwake();
      video.play().catch((e) => console.error(e));
      for (let t = 0; t < BACK.wait && stream === kept; t += BACK.every) {
        await new Promise((r) => setTimeout(r, BACK.every));
        if (mine !== trip || ticket !== opening || document.hidden) return;
        if (stream === kept && track.readyState === 'live' && !track.muted && video.currentTime > from) { resume = false; return; }
      }
      if (!resume || (stream && stream !== kept)) return; // 待つ間に「ガイドを止める」を押したか、始め直したとき
      if (stream) stop();
    }
    restart();
  }
  async function restart() {
    const ticket = opening;
    await start();
    if (stream || resume || ticket !== opening || document.hidden) return;
    // 戻った直後は、標準カメラがまだカメラを手放していないことがある。やり直すまでは、失敗の文を出さない
    message();
    await new Promise((r) => setTimeout(r, 700));
    if (!stream && ticket === opening && !document.hidden && !$('#guide-start').disabled) await start();
  }
  showPrefs();

  return { show, leave };
})();

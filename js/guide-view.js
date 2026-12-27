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
  const WIDTH_RANGE = [1, 200];

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  let target = null; // 背景の { pitch, roll }
  let current = null; // 開いている背景（保存の形は撮影セット）
  let view = null; // 背景の Camera の view（倍率か傾きが分からなければ null）
  let light = null; // 背景の光（Guide.light の戻り値）
  let primed = null; // 一覧などで押したときに始めた、センサーの許可 { id, sensor }
  let failed = false; // カメラを始められなかった（足元をタップするたびに、やり直さない）
  let dolls = [];
  let photoUrl = null, stream = null, accel = null, frame = 0, sensorTimer = null;

  // ---- 重ね方の選び方 ----

  const DEFAULTS = { mode: 'edge', edge: 45, color: 'pink', opacity: 50, horizon: true, cylinder: true, light: true };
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
uniform float uHasVideo, uMode, uOpacity, uEdgeTh;
uniform vec2 uVScale;
uniform vec3 uEdgeColor;
void main() {
  vec3 b = texture2D(uBg, vUv).rgb;
  vec3 v = texture2D(uVideo, (vUv - 0.5) * uVScale + 0.5).rgb;
  vec3 c;
  if (uHasVideo < 0.5) { c = b; } // カメラを始める前は背景だけ
  else if (uMode < 0.5) { // 輪郭の線
    float e = texture2D(uEdge, vUv).r;
    c = mix(v, uEdgeColor, smoothstep(uEdgeTh, uEdgeTh + 0.12, e));
  } else { // 半透明
    c = mix(v, b, uOpacity);
  }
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
      for (const n of ['uVideo', 'uBg', 'uEdge', 'uHasVideo', 'uMode', 'uOpacity', 'uEdgeTh', 'uVScale', 'uEdgeColor']) uni[n] = g.getUniformLocation(prog, n);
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
  async function loadTextures(blob, ticket) {
    const img = await Photo.decode(blob);
    if (ticket !== opening) return;
    const big = Photo.reduce(img, BG_MAX);
    upload('bg', big);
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
    gl.uniform1f(uni.uEdgeTh, Overlay.edgeThreshold(prefs.edge));
    gl.uniform2fv(uni.uVScale, Overlay.videoScale({ width: current.width, height: current.height, focal35: Shot.resolve(current).focal35 }, video.videoWidth, video.videoHeight, MAIN_LENS));
    gl.uniform3fv(uni.uEdgeColor, (Overlay.EDGE_COLORS.find((c) => c.id === prefs.color) ?? Overlay.EDGE_COLORS[0]).rgb);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (stream) frame = requestAnimationFrame(draw);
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
    const set = $('#guide-set');
    set.hidden = !item;
    set.href = `#set/${id}`;
    if (!item || !blob) { $('#guide-missing').hidden = false; return; }

    const r = Shot.resolve(item);
    target = { pitch: r.pitch, roll: r.roll };
    current = item;
    view = Guide.view(item);
    photoUrl = URL.createObjectURL(blob);
    $('#guide-photo').src = photoUrl;
    const stage = $('#guide-stage');
    stage.style.setProperty('--ratio', item.width / item.height);
    $('#guide-hold').textContent = item.width > item.height ? '背景は横長です。iPhone を横に持って合わせてください。' : '';
    // 2倍などで撮った背景には、映像を拡大して合わせる（0.5倍の背景には広げられない）
    const zoom = r.focal35 ? r.focal35 / MAIN_LENS : 1;
    $('#guide-video').style.transform = `scale(${Math.max(1, zoom)})`; // WebGL が使えないときの表示
    $('#guide-wide').hidden = zoom >= 0.9;

    const useGl = initGl();
    stage.classList.toggle('gl', useGl);
    $('#guide-canvas').hidden = !useGl;
    $('#guide-gl-note').hidden = useGl;

    set.textContent = `背景の設定（高さ ${Math.round(item.cameraHeight)}cm${item.weather ? `・${item.weather}` : ''}）`;
    light = Guide.light(r, item.weather);
    $('#guide-tag-zoom').textContent = r.focal35 ? `${Match.zoomLabel(r.focal35)}で撮る` : '';

    fillDolls();
    $('#guide-more').open = (item.guideLife ?? null) !== null || (item.guideWidth ?? null) !== null; // この背景だけの値があれば、気づけるように開いておく
    showPrefs();
    drawLines();

    $('#guide-light-text').textContent = light.text;
    $('#guide-quality').textContent = light.quality ?? (item.weather ? '' : '背景の設定で天候を選ぶと、光の硬さを提案します');
    $('#guide-tips').replaceChildren(...Guide.tips(r).map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    showMeter();
    $('#guide-body').hidden = false;
    if (useGl) {
      clearTextures();
      sizeCanvas();
      redraw();
      loadTextures(blob, ticket).catch((e) => { console.error(e); message('背景写真を重ねる準備ができませんでした。'); });
    }
    showCloth(item.thumb, ticket);
    // 一覧などから開き、足元を決めてあれば、そのままカメラを始める
    if (primed?.id === id && item.spot) start(primed.sensor);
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
    $('#guide-show-horizon').checked = prefs.horizon;
    $('#guide-show-cylinder').checked = prefs.cylinder;
    $('#guide-show-light').checked = prefs.light;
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
  $('#guide-show-horizon').addEventListener('change', (e) => savePrefs({ horizon: e.target.checked }));
  $('#guide-show-cylinder').addEventListener('change', (e) => savePrefs({ cylinder: e.target.checked }));
  $('#guide-show-light').addEventListener('change', (e) => savePrefs({ light: e.target.checked }));

  // ---- ドールを置く円柱 ----

  const chosenDoll = () => dolls.find((d) => d.id === current?.guideDollId) ?? (dolls.length === 1 ? dolls[0] : null);

  function fillDolls() {
    const select = $('#guide-doll'), doll = chosenDoll();
    const option = (value, label) => Object.assign(document.createElement('option'), { value, textContent: label });
    select.replaceChildren(...(dolls.length ? [option('', '選んでください'), ...dolls.map((d) => option(d.id, `${d.name}（${d.height}cm）`))] : [option('', '登録したドールがありません')]));
    select.disabled = !dolls.length;
    select.value = doll?.id ?? '';
    fillSize();
  }

  const usualWidth = () => chosenDoll()?.guideWidth ?? Overlay.CYLINDER_WIDTH; // ドールの設定の直径
  const width = () => current.guideWidth ?? usualWidth();

  // この背景だけの、何cmの人として立たせるか（js/life.js）と円柱の直径。決めていなければドールの設定を使う。合成では、PC で選び直せる
  function fillSize() {
    const doll = chosenDoll(), own = current.guideLife ?? null, usual = Life.guide({ ...current, guideLife: null }, doll);
    $('#guide-life').value = (own === 0 ? doll?.height : own) ?? ''; // 前の版の「実物大」は身長で出す
    $('#guide-life').placeholder = `空欄なら ${usual || `${doll.height}（実物大）`}`;
    $('#guide-life-error').hidden = true;
    $('#guide-width').value = current.guideWidth ?? '';
    $('#guide-width').placeholder = `空欄なら ${usualWidth()}`;
    $('#guide-width-error').hidden = true;
  }

  // 背景ごとに覚える（背景によって置くドールが違うため）
  function saveSet(changes, what) {
    current = { ...current, ...changes };
    drawLines();
    Store.updateSet(current.id, changes).catch((err) => { console.error(err); message(`${what}を保存できませんでした。`); });
  }
  $('#guide-doll').addEventListener('change', (e) => { saveSet({ guideDollId: e.target.value || null }, 'ドール'); fillSize(); });
  // 数値の欄（cm。空欄ならドールの設定に戻す）
  function sizeField(id, key, range, what) {
    $(id).addEventListener('change', (e) => {
      const text = e.target.value.trim(), v = text ? Shot.parseNumber(text, range) : null, bad = Boolean(text) && v === null;
      $(`${id}-error`).hidden = !bad;
      if (!bad) { e.target.value = v ?? ''; saveSet({ [key]: v }, what); }
    });
  }
  sizeField('#guide-life', 'guideLife', Life.RANGE, '大きさ');
  sizeField('#guide-width', 'guideWidth', WIDTH_RANGE, '円柱の直径');

  // ---- 水平線、ドールを置く位置と円柱、撮る距離 ----

  const SPOT_REASONS = {
    missing: '背景の倍率か傾きが分からないため、距離を計算できません。上の「背景の設定」で補ってください。',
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
    const line = prefs.horizon && view ? Camera.horizon(view) : null;
    // 明るい写真でも暗い写真でも見えるように、縁を付けて2回描く
    $('#guide-tag-light').textContent = prefs.light && light?.short ? `光：${light.short}` : '';
    $('#guide-light-hint').hidden = true;
    if (line) for (const c of ['line-edge', 'line-main']) add('line', { x1: line[0].x, y1: line[0].y, x2: line[1].x, y2: line[1].y }, c);
    showSpot();
  }

  function showSpot() {
    const el = $('#guide-spot'), text = $('#guide-cylinder-text');
    const spot = current?.spot;
    text.textContent = '';
    if (!spot) {
      el.textContent = stream ? 'ドールの足元を置く地面をタップしてください。撮る距離と高さを示します。' : 'ドールの足元を置く地面をタップしてください。カメラが始まり、撮る距離と高さを示します。';
      el.dataset.level = 'unknown';
      return;
    }
    const limit = Store.homeDistance(), doll = chosenDoll(), grow = Life.guideRatio(current, doll), r = Guide.spot(current, spot, limit, grow);
    if (!r.ok) {
      el.textContent = SPOT_REASONS[r.reason];
      el.dataset.level = 'unknown';
    } else {
      el.textContent = `ドールの足元から約 ${r.distance < 100 ? `${Math.round(r.distance)}cm` : `${(r.distance / 100).toFixed(1)}m`} 離れ、高さ約 ${Math.round(r.height)}cm で撮ります。`
        + (grow > 1 ? `身長 ${Life.guide(current, doll)}cm の人として立たせる大きさに合わせた、ドールとの距離です。` : '')
        + (r.close ? 'ピントが合わないほど近いときは、合う所まで離れて撮ってください（離れても、不自然にはなりにくいです）。' : '')
        + (Shot.cameraUnset(current) ? 'カメラの高さを選んでいないため、立って撮った高さで仮に計算しています。' : '')
        + (r.far ? `家で取れる距離（${limit}cm）より遠い位置です。近くから撮ると、遠近感が合わないことがあります。${grow > 1 ? '' : '次に背景を撮るときは、低い位置から、ドールを置く場所の近くで撮るか、ドールの「撮影ガイドでの大きさ」で人の身長を選ぶと合わせやすくなります。'}` : '');
      el.dataset.level = r.far ? 'fix' : 'ok';
      drawCylinder(spot, text);
    }
    add('circle', { cx: spot.x, cy: spot.y, r: Math.max(current.width, current.height) * 0.012 }, 'spot-mark');
  }

  // 側面を薄く塗り、上下の円の奥の半分は点線、手前は実線で描く
  function drawCylinder(spot, text) {
    const doll = chosenDoll();
    if (!doll) { text.textContent = dolls.length ? 'ドールを選ぶと、その身長で円柱を立てます。' : '「設定」でドールを登録すると、その身長で円柱を立てます。'; return; }
    const grow = Life.guideRatio(current, doll), c = Overlay.cylinder(spot, view, current.cameraHeight, doll.height * grow, width() * grow);
    const percent = c && Math.round(((spot.y - c.top.front[Math.floor(c.top.front.length / 2)].y) / current.height) * 100);
    // カメラの高さや近さによっては、円柱を投影できないか、写真よりずっと大きくなる
    text.textContent = !c || percent > 100 ? 'カメラに近すぎて、この大きさでは写真に収まりません。もっと奥の地面をタップするか、「この背景だけ、大きさと直径を変える」で大きさを小さくしてください。'
      : `${doll.name}（${doll.height}cm）${grow > 1 ? `を身長 ${Life.guide(current, doll)}cm の人として立たせると` : 'は'}、写真の高さの約 ${percent}% に写ります。`;
    if (!c) return;
    const lit = prefs.light && light?.direction !== null ? Overlay.sunlight(spot, view, current.cameraHeight, doll.height * grow, width() * grow, light.direction, light.elevation) : null;
    if (lit) drawLight(lit, c);
    if (!prefs.cylinder) return;
    if (!lit) add('path', { d: `${path([...c.bottom.front, ...c.top.front.slice().reverse()])} Z` }, 'cylinder-side');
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
  }

  // 光：地面に伸びる影、円柱の明るい側と暗い側、光の来る向きの矢印。ドールの見え方と比べて、ライトを置く
  const HARD = [null, '晴れ', '夕方']; // くっきりした影の出る天候。ほかは影を出さない
  function drawLight(lit, c) {
    const hard = HARD.includes(current.weather ?? null) && lit.shadow;
    if (hard) add('path', { d: `${path(lit.shadow)} Z` }, 'light-shadow');
    if (prefs.cylinder) lit.sides.forEach((v, i) => {
      const quad = [c.bottom.front[i], c.bottom.front[i + 1], c.top.front[i + 1], c.top.front[i]];
      add('path', { d: `${path(quad)} Z`, 'fill-opacity': (0.06 + 0.3 * Math.abs(v)).toFixed(2) }, v > 0 ? 'light-lit' : 'light-dark');
    });
    if (lit.arrow) drawArrow(lit.arrow);
    $('#guide-light-hint').textContent = `${prefs.cylinder ? '円柱の黄色い側がドールの明るい側、青い側が暗い側です。' : ''}${lit.arrow ? '矢印の向きに光が当たる' : '同じ側から光が当たる'}ように、ライトか窓に対してドールを置きます。${hard ? '影は、地面の黒い形の向きに伸びます。' : ''}`;
    $('#guide-light-hint').hidden = false;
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

  // タップで足元を置く。なぞったとき（画面を動かすとき）は置かない
  let press = null;
  const stagePoint = (e) => {
    const box = $('#guide-stage').getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };
  $('#guide-stage').addEventListener('pointerdown', (e) => {
    if (!current) return;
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
    current = { ...current, spot };
    drawLines();
    Store.updateSet(current.id, { spot }).catch((err) => { console.error(err); message('ドールを置く位置を保存できませんでした。'); });
    placed = true;
  });
  // 足元を置いたら、カメラも始める（iPhone は、センサーの許可を click の中でだけ求められる）
  let placed = false;
  $('#guide-stage').addEventListener('click', () => {
    if (placed && !stream && !failed && !$('#guide-start').disabled && Guide.spot(current, current.spot).ok) start();
    placed = false;
  });
  // 一覧や背景の設定から撮影ガイドを開くとき。押した処理の中で、センサーの許可を求めておく
  addEventListener('click', (e) => {
    const id = e.target.closest?.('a[href^="#guide/"]')?.hash.split('/')[1];
    if (id) primed = { id, sensor: startSensor() };
  });
  $('#guide-stage').addEventListener('pointercancel', () => { press = null; });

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

  // asked：先に求めておいたセンサーの許可
  async function start(asked = null) {
    const ticket = opening, button = $('#guide-start');
    button.disabled = true;
    message();
    // センサーの許可は、ボタンを押した処理の中で先に求める（後にすると iPhone が断る）
    const sensor = asked ?? startSensor();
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
      cancelAnimationFrame(frame);
      if (gl) frame = requestAnimationFrame(draw);
      drawLines(); // 案内の文を、始めた後のものにする
    }
    failed = !stream;
    button.hidden = Boolean(stream);
    $('#guide-stop').hidden = !stream;
    message(camera.error, sensorError);
  }

  function stop(text = '') {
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
  }

  function leave() {
    opening++;
    stop();
    target = null;
    current = null;
    view = null;
    light = null;
    failed = false;
    press = null;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null;
    $('#guide-photo').removeAttribute('src');
    $('#guide-lines').replaceChildren();
  }

  $('#guide-start').addEventListener('click', () => start());
  $('#guide-stop').addEventListener('click', () => stop());
  // 標準カメラに切り替えたときなどは、カメラを手放す（戻ったら、もう一度始めてもらう）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && stream) stop('ほかの画面に移ったため、ガイドを止めました。');
  });
  showPrefs();

  return { show, leave };
})();

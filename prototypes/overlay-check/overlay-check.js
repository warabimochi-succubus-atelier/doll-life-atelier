// 撮影ガイドの重ね合わせの試作（結果は仕様書「重ね合わせの改善」）。
// カメラ映像と背景写真を WebGL で重ねる。重ね方：その場で合成（布の色を抜く）・半透明・輪郭の線・左右に分ける・交互に切り替え。
// 映像は表示だけに使い、保存も送信もしない。
(() => {
  const $ = (s) => document.querySelector(s);
  const SVG = 'http://www.w3.org/2000/svg';
  const MAIN_LENS = 26; // 1倍のレンズ（35mm 換算）。アプリの撮影ガイドと同じ
  const BG_MAX = 2048; // 背景のテクスチャの長辺
  const EDGE_MAX = 1024; // 輪郭を求める画像の長辺
  const SAMPLE = 160; // 布の色を選ぶときに映像を縮める長辺
  const SMOOTH = 0.2; // センサーの値のならし方

  let bg = null; // { width, height, view（Camera の view。分からなければ null）, focal35, tilt }
  let stream = null, gl = null, prog = null, tex = {}, uni = {}, frame = 0;
  let key = null; // { rgb: [0〜1], ycc: [Y, Cb, Cr], spill: 0 なし / 1 緑 / 2 青 }
  let foot = null, split = 0.5, accel = null;
  let fps = { draw: 0, video: 0, since: performance.now(), shown: '' };

  // ---- 表示の補助 ----

  function message(text = '') {
    const p = $('#error');
    p.textContent = text;
    p.hidden = !text;
  }

  const mode = () => document.querySelector('input[name="mode"]:checked').value;

  function bindRange(id, fmt) {
    const input = $(`#${id}`), out = $(`#${id}-v`);
    const show = () => { out.textContent = fmt(+input.value); };
    input.addEventListener('input', show);
    show();
  }
  bindRange('key-th', (v) => v);
  bindRange('key-soft', (v) => v);
  bindRange('key-luma', (v) => v);
  bindRange('opacity', (v) => `${v}%`);
  bindRange('edge-th', (v) => v);
  bindRange('flip-ms', (v) => `${(v / 1000).toFixed(1)} 秒`);

  function showPanels() {
    const m = mode();
    document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.dataset.for !== m; });
  }
  document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener('change', showPanels));
  showPanels();

  // ---- 背景写真 ----

  $('#bg-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    message();
    let r;
    try { r = await Photo.read(file); } catch (err) { console.error(err); message(err.userMessage || '写真を読み込めませんでした。'); return; }
    const { info, width, height, img } = r;
    const tilt = Camera.tilt(info.accel, info.orientation);
    const f = info.focal35 ? Camera.focalPixels(width, height, info.focal35) : null;
    bg = { width, height, focal35: info.focal35, tilt, view: f && tilt ? { width, height, f, pitch: tilt.pitch, roll: tilt.roll, slope: null } : null };
    foot = null;
    const fmt = (v) => (v === null || v === undefined ? '不明' : `${v.toFixed(1)}°`);
    $('#bg-info').textContent = `背景：${width}×${height}・${info.focal35 ? `${(info.focal35 / MAIN_LENS).toFixed(1)}倍（${info.focal35}mm 換算）` : '倍率不明'}・上下 ${fmt(tilt?.pitch)}・左右 ${fmt(tilt?.roll)}`;
    setupStage();
    if (!initGl()) return;
    upload('bg', Photo.reduce(img, BG_MAX));
    upload('edge', edges(Photo.reduce(img, EDGE_MAX)));
    $('#start').disabled = false;
    $('#controls').hidden = false;
    drawLines();
    if (!stream) draw(performance.now()); // カメラの前でも、背景だけ見えるように
  });

  // 写真がちょうど収まる大きさにする（縦長の写真でも、画面の高さの 7 割まで）
  function setupStage() {
    const stage = $('#stage');
    stage.hidden = false;
    const ratio = bg.width / bg.height;
    const w = Math.min(document.documentElement.clientWidth - 24, innerHeight * 0.7 * ratio);
    stage.style.width = `${w}px`;
    stage.style.height = `${w / ratio}px`;
    const canvas = $('#view'), dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round((w / ratio) * dpr);
    $('#lines').setAttribute('viewBox', `0 0 ${bg.width} ${bg.height}`);
  }
  addEventListener('resize', () => { if (bg) { setupStage(); drawLines(); } });

  // 背景の輪郭（明るさの傾きの大きさ）。少しぼかしてから Sobel で求め、上位 1% で 1 になるようにそろえる
  function edges(canvas) {
    const w = canvas.width, h = canvas.height;
    const src = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) lum[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
    const blur = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += lum[yy * w + xx]; n++; }
      }
      blur[y * w + x] = s / n;
    }
    const mag = new Float32Array(w * h);
    const at = (x, y) => blur[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      mag[y * w + x] = Math.hypot(gx, gy);
    }
    const sorted = Float32Array.from(mag).sort();
    const top = sorted[Math.floor(sorted.length * 0.99)] || 1;
    const out = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const v = Math.min(255, Math.round((mag[i] / top) * 255));
      out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v;
      out.data[i * 4 + 3] = 255;
    }
    return out;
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
uniform float uHasVideo, uMode, uOpacity, uSplit, uPx;
uniform vec2 uVScale, uVTexel;
uniform vec3 uKey; // Y, Cb, Cr
uniform float uHasKey, uTh, uSoft, uLuma, uSpill, uSmooth, uMatte;
uniform float uEdgeTh;
uniform vec3 uEdgeColor;

vec3 ycc(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  return vec3(y, (c.b - y) * 0.564, (c.r - y) * 0.713);
}
float alphaAt(vec2 uv) {
  vec3 q = ycc(texture2D(uVideo, uv).rgb);
  float d = length(vec3((q.x - uKey.x) * uLuma, q.yz - uKey.yz));
  return smoothstep(uTh, uTh + uSoft, d);
}
vec3 despill(vec3 c) {
  if (uSpill > 1.5) c.b = min(c.b, max(c.r, c.g));
  else if (uSpill > 0.5) c.g = min(c.g, max(c.r, c.b));
  return c;
}
void main() {
  vec2 vuv = (vUv - 0.5) * uVScale + 0.5;
  vec3 b = texture2D(uBg, vUv).rgb;
  vec3 v = uHasVideo > 0.5 ? texture2D(uVideo, vuv).rgb : vec3(0.15);
  vec3 c;
  if (uHasVideo < 0.5) { c = b; } // カメラの前は背景だけ
  else if (uMode < 0.5) { // その場で合成
    if (uHasKey < 0.5) { c = mix(b, v, 0.5); } // 布の色を選ぶまでは半透明
    else {
      float a = alphaAt(vuv);
      if (uSmooth > 0.5) {
        vec2 t = uVTexel * 1.5;
        a = (a * 2.0 + alphaAt(vuv + vec2(t.x, 0.0)) + alphaAt(vuv - vec2(t.x, 0.0)) + alphaAt(vuv + vec2(0.0, t.y)) + alphaAt(vuv - vec2(0.0, t.y))) / 6.0;
      }
      c = uMatte > 0.5 ? vec3(a) : mix(b, despill(v), a);
    }
  } else if (uMode < 1.5) { // 半透明・交互
    c = mix(v, b, uOpacity);
  } else if (uMode < 2.5) { // 輪郭の線
    float e = texture2D(uEdge, vUv).r;
    c = mix(v, uEdgeColor, smoothstep(uEdgeTh, uEdgeTh + 0.12, e));
  } else { // 左右に分ける（左が背景）
    c = vUv.x < uSplit ? b : v;
    if (abs(vUv.x - uSplit) < uPx * 1.5) c = vec3(1.0);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

  function initGl() {
    if (gl) return true;
    gl = $('#view').getContext('webgl', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) { message('この端末では WebGL が使えません。'); return false; }
    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    ['uVideo', 'uBg', 'uEdge', 'uHasVideo', 'uMode', 'uOpacity', 'uSplit', 'uPx', 'uVScale', 'uVTexel', 'uKey', 'uHasKey', 'uTh', 'uSoft', 'uLuma', 'uSpill', 'uSmooth', 'uMatte', 'uEdgeTh', 'uEdgeColor']
      .forEach((n) => { uni[n] = gl.getUniformLocation(prog, n); });
    ['video', 'bg', 'edge'].forEach((name, i) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      tex[name] = { t, unit: i };
    });
    gl.uniform1i(uni.uVideo, 0);
    gl.uniform1i(uni.uBg, 1);
    gl.uniform1i(uni.uEdge, 2);
    return true;
  }

  function upload(name, source) {
    gl.activeTexture(gl.TEXTURE0 + tex[name].unit);
    gl.bindTexture(gl.TEXTURE_2D, tex[name].t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  // 映像を写真の枠いっぱいに広げ（はみ出す分は切る）、望遠の背景では拡大する。アプリの撮影ガイドと同じ考え方
  function videoScale() {
    const video = $('#video-el');
    const vw = video?.videoWidth, vh = video?.videoHeight;
    if (!vw || !vh || !bg) return [1, 1];
    const a = bg.width / bg.height, v = vw / vh;
    const zoom = Math.max(1, bg.focal35 ? bg.focal35 / MAIN_LENS : 1);
    return v > a ? [a / v / zoom, 1 / zoom] : [1 / zoom, v / a / zoom];
  }

  function draw(now) {
    frame = 0;
    if (!gl || !bg) return;
    const video = $('#video-el');
    const live = Boolean(stream && video && video.readyState >= 2);
    if (live) upload('video', video);
    const m = mode();
    const modeNum = { key: 0, blend: 1, flip: 1, edge: 2, split: 3 }[m];
    let opacity = +$('#opacity').value / 100;
    if (m === 'flip') opacity = Math.floor(now / +$('#flip-ms').value) % 2 ? 1 : 0;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.uniform1f(uni.uHasVideo, live ? 1 : 0);
    gl.uniform1f(uni.uMode, modeNum);
    gl.uniform1f(uni.uOpacity, opacity);
    gl.uniform1f(uni.uSplit, split);
    gl.uniform1f(uni.uPx, 1 / gl.canvas.width);
    gl.uniform2fv(uni.uVScale, videoScale());
    gl.uniform2fv(uni.uVTexel, live ? [1 / video.videoWidth, 1 / video.videoHeight] : [0, 0]);
    gl.uniform1f(uni.uHasKey, key ? 1 : 0);
    gl.uniform3fv(uni.uKey, key ? key.ycc : [0, 0, 0]);
    gl.uniform1f(uni.uTh, (+$('#key-th').value / 100) * 0.25);
    gl.uniform1f(uni.uSoft, 0.005 + (+$('#key-soft').value / 100) * 0.15);
    gl.uniform1f(uni.uLuma, (+$('#key-luma').value / 100) * 1.5);
    gl.uniform1f(uni.uSpill, key ? key.spill : 0);
    gl.uniform1f(uni.uSmooth, $('#key-smooth').checked ? 1 : 0);
    gl.uniform1f(uni.uMatte, $('#key-matte').checked ? 1 : 0);
    gl.uniform1f(uni.uEdgeTh, 0.05 + (1 - +$('#edge-th').value / 100) * 0.6);
    gl.uniform3fv(uni.uEdgeColor, $('#edge-color').value.split(',').map(Number));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    countFps(now);
    if (stream) frame = requestAnimationFrame(draw);
  }

  // 1秒ごとに、描いた回数と映像のこま数を出す
  function countFps(now) {
    fps.draw++;
    if (now - fps.since < 1000) return;
    const s = (now - fps.since) / 1000, video = $('#video-el');
    const size = video?.videoWidth ? `映像 ${video.videoWidth}×${video.videoHeight}` : '';
    const vf = 'requestVideoFrameCallback' in HTMLVideoElement.prototype ? `・映像のこま ${Math.round(fps.video / s)} fps` : '';
    $('#speed').textContent = stream ? `描画 ${Math.round(fps.draw / s)} fps${vf}・${size}・画面 ${gl.canvas.width}×${gl.canvas.height}` : '';
    fps = { draw: 0, video: 0, since: now };
  }

  // 背景だけのときは、値を変えたときに描き直す
  $('#controls').addEventListener('input', () => { if (!stream) draw(performance.now()); drawLines(); });

  // ---- 線（水平線とドールを置く枠） ----

  function drawLines() {
    const svg = $('#lines');
    svg.replaceChildren();
    if (!bg) return;
    const k = Math.max(bg.width, bg.height) / 400; // 画面で 1px ほどの太さ
    const add = (tag, attrs, cls) => {
      for (const c of cls) {
        const el = document.createElementNS(SVG, tag);
        el.setAttribute('class', c);
        Object.entries(attrs).forEach(([n, v]) => el.setAttribute(n, v));
        el.setAttribute('stroke-width', (c === 'edge' ? 3 : 1.5) * k);
        if (c === 'back') el.setAttribute('stroke-dasharray', `${5 * k} ${4 * k}`); // 写真の画素で決めるので、画面での長さに合わせる
        svg.append(el);
      }
    };
    if ($('#show-horizon').checked && bg.view) {
      const line = Camera.horizon(bg.view);
      if (line) add('line', { x1: line[0].x, y1: line[0].y, x2: line[1].x, y2: line[1].y }, ['edge', 'main']);
    }
    const text = $('#frame-text');
    if (!foot) { text.textContent = '足元はまだ置いていません。'; return; }
    if (!bg.view) { text.textContent = '背景の倍率か傾きが分からないため、枠を出せません。'; return; }
    const r = Scale.doll(foot, bg.view, { cameraHeight: cameraHeight(), dollHeight: +$('#doll-height').value || 60 });
    if (!r.ok) {
      text.textContent = { camera: 'カメラの高さが低すぎます。', horizon: '地平線より上です。地面をタップしてください。', head: '頭が写らない位置です。' }[r.reason];
      return;
    }
    text.textContent = `足元まで約 ${(r.distance / 100).toFixed(1)}m。ドールは写真の高さの ${Math.round((r.height / bg.height) * 100)}%。`;
    if (!$('#show-frame').checked) return;
    const c = cylinder(foot, bg.view, cameraHeight(), +$('#doll-height').value || 60, +$('#doll-width').value || 18);
    if (!c) return;
    const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    // 側面（輪郭の2本の線と、上下の円の手前の半分で囲む）を薄く塗り、奥の半分は点線、手前は実線で描く
    add('path', { d: `${path([...c.bottom.front, ...c.top.front.slice().reverse()])} Z` }, ['side']);
    add('path', { d: path(c.bottom.back) }, ['back']);
    add('path', { d: path(c.top.back) }, ['edge', 'frame']);
    add('path', { d: path(c.top.front) }, ['edge', 'frame']);
    add('path', { d: path(c.bottom.front) }, ['edge', 'frame']);
    for (const side of [0, c.bottom.front.length - 1]) {
      add('line', { x1: c.bottom.front[side].x, y1: c.bottom.front[side].y, x2: c.top.front[side].x, y2: c.top.front[side].y }, ['edge', 'frame']);
    }
    add('circle', { cx: foot.x, cy: foot.y, r: 4 * k }, ['foot']);
  }

  // ドールを包む円柱（直径 width、高さ height。cm）を、足元の地面に立てて写真に投影する。
  // 上下の円を、カメラから見た輪郭の2点で手前（front）と奥（back）に分ける。どちらも同じ向きに並ぶ
  function cylinder(point, view, above, height, width) {
    const g = Camera.groundPoint(point, view, above);
    if (!g) return null;
    const len = Math.hypot(g.right, g.forward) || 1;
    const toward = { right: -g.right / len, forward: -g.forward / len }; // 円柱の軸からカメラへの水平の向き
    const side = { right: toward.forward, forward: -toward.right }; // それに直角（輪郭の点の向き）
    const ring = (down, from, to) => {
      const out = [];
      for (let i = 0; i <= 24; i++) {
        const a = from + ((to - from) * i) / 24;
        const p = Camera.project({
          right: g.right + (width / 2) * (Math.cos(a) * side.right + Math.sin(a) * toward.right),
          forward: g.forward + (width / 2) * (Math.cos(a) * side.forward + Math.sin(a) * toward.forward),
          down,
        }, view);
        if (!p) return null;
        out.push(p);
      }
      return out;
    };
    // 角度 0 と π が輪郭の点。0〜π はカメラ側（手前）、π〜2π は奥。奥は向きをそろえるため π から 0 へ戻る形にする
    const make = (down) => {
      const front = ring(down, 0, Math.PI), back = ring(down, 0, -Math.PI);
      return front && back ? { front, back } : null;
    };
    const bottom = make(g.down), top = make(g.down - height);
    return bottom && top ? { bottom, top } : null;
  }

  const cameraHeight = () => {
    const preset = $('#camera-preset').value;
    return preset ? +preset : Math.max(1, +$('#camera-height').value || 145);
  };
  $('#camera-preset').addEventListener('change', () => { $('#camera-height').hidden = Boolean($('#camera-preset').value); drawLines(); });

  // ---- タップ・なぞる ----

  function stagePoint(e) {
    const box = $('#stage').getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height }; // 0〜1。上が 0
  }
  let dragging = false;
  $('#stage').addEventListener('pointerdown', (e) => {
    if (!bg) return;
    const p = stagePoint(e);
    if (mode() === 'split') { dragging = true; $('#stage').setPointerCapture(e.pointerId); split = p.x; return; }
    if ($('#tap-use').value === 'foot') { foot = { x: p.x * bg.width, y: p.y * bg.height }; drawLines(); return; }
    pickKey(p);
  });
  $('#stage').addEventListener('pointermove', (e) => { if (dragging) split = Math.min(1, Math.max(0, stagePoint(e).x)); });
  $('#stage').addEventListener('pointerup', () => { dragging = false; if (!stream) draw(performance.now()); });

  // ---- 布の色 ----

  // 映像を縮めて読む。戻り値：{ data, w, h }
  function sampleVideo() {
    const video = $('#video-el');
    if (!stream || !video?.videoWidth) return null;
    const k = SAMPLE / Math.max(video.videoWidth, video.videoHeight);
    const w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(video, 0, 0, w, h);
    return { data: x.getImageData(0, 0, w, h).data, w, h };
  }

  function setKey(rgb) {
    const [r, g, b] = rgb.map((v) => v / 255);
    const y = 0.299 * r + 0.587 * g + 0.114 * b, cb = (b - y) * 0.564, cr = (r - y) * 0.713;
    const vivid = Math.hypot(cb, cr) > 0.06;
    // 緑か青の布なら、縁に写り込んだ布の色を取り、明るさの差はあまり見ない（布のしわや影も抜く）。
    // グレーの布では色の差が小さいので、明るさの差も見る
    const spill = !vivid ? 0 : g >= b && g > r ? 1 : b > g && b > r ? 2 : 0;
    key = { rgb, ycc: [y, cb, cr], spill };
    $('#key-luma').value = vivid ? 15 : 80;
    $('#key-luma').dispatchEvent(new Event('input'));
    $('#key-chip').style.background = `rgb(${rgb.join(',')})`;
    $('#key-text').textContent = `${['グレーなど（色の弱い布）', '緑の布', '青の布'][spill]}・RGB ${rgb.join(', ')}`;
  }

  // タップした所のまわり 7×7 の平均
  function pickKey(p) {
    const s = sampleVideo();
    if (!s) { message('カメラを始めてから、布をタップしてください。'); return; }
    const [sx, sy] = videoScale();
    const u = (p.x - 0.5) * sx + 0.5, v = (p.y - 0.5) * sy + 0.5; // 映像の中の位置（上が 0）
    const cx = Math.round(u * (s.w - 1)), cy = Math.round(v * (s.h - 1));
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 3; x <= cx + 3; x++) {
      if (x < 0 || y < 0 || x >= s.w || y >= s.h) continue;
      const i = (y * s.w + x) * 4;
      sum[0] += s.data[i]; sum[1] += s.data[i + 1]; sum[2] += s.data[i + 2]; n++;
    }
    if (!n) return;
    message();
    setKey(sum.map((v) => Math.round(v / n)));
  }

  // 映像の上と左右の縁（幅の 8%）の色の中央の値
  $('#key-auto').addEventListener('click', () => {
    const s = sampleVideo();
    if (!s) { message('カメラを始めてから選んでください。'); return; }
    const band = Math.max(2, Math.round(Math.min(s.w, s.h) * 0.08));
    const ch = [[], [], []];
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      if (y >= band && x >= band && x < s.w - band) continue;
      const i = (y * s.w + x) * 4;
      ch[0].push(s.data[i]); ch[1].push(s.data[i + 1]); ch[2].push(s.data[i + 2]);
    }
    message();
    setKey(ch.map((a) => a.sort((p, q) => p - q)[a.length >> 1]));
  });

  // ---- 傾き ----

  function onSensor(e) {
    if (e.beta === null || e.gamma === null) return;
    const now = Camera.accelFromSensor(e.beta, e.gamma);
    accel = accel ? accel.map((v, i) => v + (now[i] - v) * SMOOTH) : now;
    const tilt = Camera.tilt(accel, Camera.holding(accel));
    const el = $('#aim');
    if (!bg?.tilt || !tilt) { el.textContent = ''; return; }
    const a = Guide.aim(tilt, bg.tilt);
    el.classList.toggle('ok', a.ok);
    el.textContent = a.ok ? '背景と同じ傾きです' : a.texts.join('、');
  }

  // ---- カメラ ----

  async function start() {
    message();
    $('#start').disabled = true;
    // 傾きのセンサーの許可は、ボタンを押した処理の中で先に求める（iPhone）
    let sensorOk = typeof DeviceOrientationEvent !== 'undefined';
    if (sensorOk && DeviceOrientationEvent.requestPermission) {
      try { sensorOk = (await DeviceOrientationEvent.requestPermission()) === 'granted'; } catch (e) { console.error(e); sensorOk = false; }
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      message(isSecureContext ? 'カメラ映像が使えません。' : 'カメラ映像は https で開いたときだけ使えます（tools/dev-server.py --https）。');
      $('#start').disabled = false;
      return;
    }
    const [w, h] = $('#resolution').value.split('x').map(Number);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: w }, height: { ideal: h } } });
    } catch (e) {
      console.error(e);
      message(e.name === 'NotAllowedError' ? 'カメラが許可されていません。' : 'カメラ映像を始められませんでした。');
      $('#start').disabled = false;
      return;
    }
    let video = $('#video-el');
    if (!video) {
      video = Object.assign(document.createElement('video'), { id: 'video-el', muted: true, playsInline: true });
      video.setAttribute('playsinline', '');
      video.hidden = true;
      document.body.append(video);
    }
    video.srcObject = stream;
    await video.play().catch((e) => console.error(e));
    if ('requestVideoFrameCallback' in video) {
      const tick = () => { if (!stream) return; fps.video++; video.requestVideoFrameCallback(tick); };
      video.requestVideoFrameCallback(tick);
    }
    if (sensorOk) addEventListener('deviceorientation', onSensor);
    $('#start').hidden = true;
    $('#stop').hidden = false;
    $('#resolution').disabled = true;
    fps = { draw: 0, video: 0, since: performance.now(), shown: '' };
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }

  function stop(text = '') {
    removeEventListener('deviceorientation', onSensor);
    accel = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    const video = $('#video-el');
    if (video) video.srcObject = null;
    cancelAnimationFrame(frame);
    frame = 0;
    $('#start').hidden = false;
    $('#start').disabled = !bg;
    $('#stop').hidden = true;
    $('#resolution').disabled = false;
    $('#aim').textContent = '';
    $('#speed').textContent = '';
    message(text);
    if (bg) draw(performance.now());
  }

  $('#start').addEventListener('click', start);
  $('#stop').addEventListener('click', () => stop());
  document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stop('ほかの画面に移ったため、カメラを止めました。'); });
})();

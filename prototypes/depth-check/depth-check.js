// 背景の奥行き推定の検証ページ：Depth Anything V2 Small（onnx-community/depth-anything-v2-small）を
// onnxruntime-web で動かし、iPhone の Safari での速さを測る。足元と地平線から、立っている物も示す（depth.py と同じ考え方）
(() => {
  const $ = (s) => document.querySelector(s);
  const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
  const BAND = 1.25, STAND = 1.3, FAR = 4; // depth.py と同じ
  const lines = [];
  const log = (s) => { lines.push(s); $('#log').textContent = lines.join('\n'); };

  ort.env.wasm.wasmPaths = new URL('node_modules/onnxruntime-web/dist/', location.href).href; // 相対のままでは、読み込む .mjs が見つからない
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

  let session = null, sessionKey = '';
  let photo = null, depth = null; // photo: { img, small }。depth: { data, w, h }
  let foot = null; // 0〜1

  async function getSession() {
    const backend = $('#backend').value, url = $('#model').value, key = `${backend} ${url}`;
    if (session && sessionKey === key) return session;
    if (session) { await session.release().catch(() => {}); session = null; }
    let t0 = performance.now();
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    log(`モデルを読み込んだ：${url}、${(bytes.length / 1e6).toFixed(0)} MB、${Math.round(performance.now() - t0)}ms`);
    t0 = performance.now();
    session = await ort.InferenceSession.create(bytes, { executionProviders: [backend] });
    sessionKey = key;
    log(`準備（${backend}）：${Math.round(performance.now() - t0)}ms`);
    return session;
  }

  const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  async function decode(file) {
    const url = URL.createObjectURL(file), img = new Image();
    try { img.src = url; await img.decode(); return img; } finally { URL.revokeObjectURL(url); }
  }

  async function estimate(file) {
    const img = await decode(file), W = img.naturalWidth, H = img.naturalHeight;
    log(`\n写真：${file.name}、${file.type || '種類なし'}、${W}×${H}`);
    let s;
    try { s = await getSession(); } catch (e) { log(`× 準備できなかった：${e.message}`); return; }
    const side = Number($('#side').value), scale = side / Math.min(W, H);
    const w = Math.round((W * scale) / 14) * 14, h = Math.round((H * scale) / 14) * 14;
    const t0 = performance.now(), small = canvasOf(w, h), sx = small.getContext('2d', { willReadFrequently: true });
    sx.drawImage(img, 0, 0, w, h);
    const px = sx.getImageData(0, 0, w, h).data, n = w * h, input = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (px[i * 4 + c] / 255 - MEAN[c]) / STD[c];
    const t1 = performance.now();
    const result = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) });
    const t2 = performance.now();
    const out = result[s.outputNames[0]];
    depth = { data: Float32Array.from(out.data), w: out.dims[2], h: out.dims[1] };
    photo = { img, small };
    log(`推定（${sessionKey}）：入力 ${w}×${h}、前処理 ${Math.round(t1 - t0)}ms、推論 ${Math.round(t2 - t1)}ms`);
    drawDepth();
    drawView();
  }

  function drawDepth() {
    const { data, w, h } = depth, sorted = Float32Array.from(data).sort();
    const lo = sorted[Math.floor(sorted.length * 0.01)], hi = sorted[Math.floor(sorted.length * 0.99)];
    const c = $('#depth');
    c.width = w; c.height = h;
    const x = c.getContext('2d'), im = x.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const v = Math.max(0, Math.min(255, ((data[i] - lo) / (hi - lo)) * 255));
      im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255;
    }
    x.putImageData(im, 0, 0);
  }

  // 写真に、足元と同じくらいの距離（緑）と、地面から立っている物（桃色）を重ねる
  function drawView() {
    if (!photo) return;
    const { data, w, h } = depth, horizon = Number($('#horizon').value) / 100;
    $('#horizon-text').textContent = `${Math.round(horizon * 100)}%`;
    const c = $('#view');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.drawImage(photo.small, 0, 0);
    if (foot) {
      const fx = Math.round(foot[0] * (w - 1)), fy = Math.round(foot[1] * (h - 1)), near = [];
      for (let y = Math.max(0, fy - 3); y <= Math.min(h - 1, fy + 3); y++) for (let xx = Math.max(0, fx - 3); xx <= Math.min(w - 1, fx + 3); xx++) near.push(data[y * w + xx]);
      near.sort((a, b) => a - b);
      const f = near[near.length >> 1], im = x.getImageData(0, 0, w, h);
      let same = 0, stand = 0;
      for (let y = 0; y < h; y++) {
        const ground = Math.max(0, (y / (h - 1) - horizon) / (foot[1] - horizon));
        for (let xx = 0; xx < w; xx++) {
          const i = y * w + xx, r = data[i] / f, p = i * 4;
          let color = null;
          if (r > 1 / BAND && r < BAND) { color = [60, 200, 90]; same++; }
          else if (foot[1] > horizon && r > Math.max(ground * STAND, 1 / FAR)) { color = [220, 80, 200]; stand++; }
          for (let k = 0; k < 3; k++) im.data[p + k] = color ? im.data[p + k] * 0.27 + color[k] * 0.55 : im.data[p + k] * 0.45;
        }
      }
      x.putImageData(im, 0, 0);
      x.strokeStyle = '#fff'; x.lineWidth = 2;
      x.beginPath(); x.arc(fx, fy, 6, 0, Math.PI * 2); x.stroke();
      log(`足元 (${foot[0].toFixed(2)}, ${foot[1].toFixed(2)})、地平線 ${Math.round(horizon * 100)}%：同じくらいの距離 ${Math.round((same / (w * h)) * 100)}%、立っている物 ${Math.round((stand / (w * h)) * 100)}%`);
    }
    x.strokeStyle = '#4dabf7'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(0, horizon * h); x.lineTo(w, horizon * h); x.stroke();
  }

  $('#view').addEventListener('click', (e) => {
    if (!photo) return;
    const r = e.target.getBoundingClientRect();
    foot = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    drawView();
  });
  $('#horizon').addEventListener('change', drawView);
  $('#horizon').addEventListener('input', () => { $('#horizon-text').textContent = `${$('#horizon').value}%`; });
  $('#photo').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { await estimate(f); } catch (err) { console.error(err); log(`途中で失敗：${err.message}`); }
    e.target.value = '';
  });
  if (!('gpu' in navigator)) $('#backend').value = 'wasm'; // WebGPU は iOS 26 より前の Safari にはない
  $('#horizon-text').textContent = `${$('#horizon').value}%`;
  log(`ブラウザ：${navigator.userAgent}\nWebGPU：${'gpu' in navigator ? 'あり' : 'なし'}、スレッド ${ort.env.wasm.numThreads}（crossOriginIsolated ${self.crossOriginIsolated}）、安全な接続 ${self.isSecureContext}`);
})();

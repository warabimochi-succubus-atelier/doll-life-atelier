// 機械学習での切り抜きの検証ページ：選んだモデル（BiRefNet_lite・BEN2・ormbg・MODNet）を onnxruntime-web で動かし、
// 元のドール写真からドールを切り抜く。写真アプリの切り抜きと並べて比べる。モデルごとの入力の作り方は、選択肢の data-* に書く
(() => {
  const $ = (s) => document.querySelector(s);
  const SIZE = 1024; // モデルの入力の大きさ（MODNet だけは短辺 512・32 の倍数）
  const NORMS = { imagenet: [[0.485, 0.456, 0.406], [0.229, 0.224, 0.225]], half: [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5]], ormbg: [[0.5, 0.5, 0.5], [1, 1, 1]] };
  const lines = [];
  const log = (s) => { lines.push(s); $('#log').textContent = lines.join('\n'); };

  ort.env.wasm.wasmPaths = new URL('node_modules/onnxruntime-web/dist/', location.href).href; // 相対のままでは、読み込む .mjs が見つからない
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

  let session = null, sessionKey = '', modelBytes = null, modelUrl = '';
  let ml = null, app = null; // { canvas, box }：切り抜き（元の大きさ）と、不透明な所の枠

  async function getSession(backend) {
    const url = $('#model').value;
    if (session && sessionKey === `${backend} ${url}`) return session;
    if (session) { await session.release().catch(() => {}); session = null; }
    if (modelUrl !== url) {
      const t0 = performance.now();
      modelBytes = null;
      modelBytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      modelUrl = url;
      log(`モデルを読み込んだ：${(modelBytes.length / 1e6).toFixed(0)} MB、${Math.round(performance.now() - t0)}ms`);
    }
    const t0 = performance.now();
    // 既定の割り当て（まとめて確保して使い回す）では、1024×1024 の推論の途中でメモリが足りなくなる（std::bad_alloc）
    session = await ort.InferenceSession.create(modelBytes, { executionProviders: [backend], enableCpuMemArena: false, enableMemPattern: false });
    sessionKey = `${backend} ${url}`;
    log(`準備（${backend}、${url}）：${Math.round(performance.now() - t0)}ms、入力 ${session.inputNames.join(',')}、出力 ${session.outputNames.join(',')}、入力の型 ${session.inputMetadata?.[0]?.type ?? '不明'}`);
    return session;
  }

  // 16ビットの浮動小数点（Float16Array があれば使う。なければ Uint16Array に詰める）
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  function toHalf(a) {
    if (typeof Float16Array === 'function') return Float16Array.from(a);
    const h = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) {
      f32[0] = a[i]; const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
      h[i] = e <= 0 ? sign : e >= 31 ? sign | 0x7c00 : sign | (e << 10) | (m >>> 13);
    }
    return h;
  }
  function fromHalf(h) {
    if (!(h instanceof Uint16Array)) return h; // Float16Array はそのまま数として読める
    const a = new Float32Array(h.length);
    for (let i = 0; i < h.length; i++) {
      const v = h[i], e = (v >> 10) & 31, m = v & 1023, sign = v & 0x8000 ? -1 : 1;
      a[i] = e === 0 ? sign * m * 2 ** -24 : e === 31 ? sign * Infinity : sign * (1 + m / 1024) * 2 ** (e - 15);
    }
    return a;
  }

  const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  async function decode(file) {
    const url = URL.createObjectURL(file), img = new Image();
    try { img.src = url; await img.decode(); return img; } finally { URL.revokeObjectURL(url); }
  }

  // 不透明な所（0.5 以上）の枠
  function bounds(canvas) {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let x0 = canvas.width, y0 = canvas.height, x1 = -1, y1 = -1;
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) if (data[(y * canvas.width + x) * 4 + 3] >= 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  // 半透明の画素の割合（縁のやわらかさの目安）
  function softShare(canvas) {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let soft = 0, any = 0;
    for (let i = 3; i < data.length; i += 4) { if (data[i] > 0) any++; if (data[i] > 12 && data[i] < 243) soft++; }
    return any ? soft / any : 0;
  }

  function show(target, cut) {
    const c = $(target);
    c.width = cut.canvas.width; c.height = cut.canvas.height;
    c.getContext('2d').drawImage(cut.canvas, 0, 0);
  }

  async function cutout(file) {
    const img = await decode(file), W = img.naturalWidth, H = img.naturalHeight, backend = $('#backend').value;
    log(`\n元の写真：${file.name}、${file.type || '種類なし'}、${W}×${H}`);
    let s;
    try { s = await getSession(backend); } catch (e) {
      log(`× ${backend} で準備できなかった：${e.message}`);
      if (backend === 'wasm') return;
      $('#backend').value = 'wasm';
      log('WebAssembly で試し直す');
      session = null;
      s = await getSession('wasm');
    }
    // モデルの入力の大きさに縮め（縦横比は変える。モデルの使い方の例と同じ）、平均と標準偏差でならす
    const opt = $('#model').selectedOptions[0].dataset, [MEAN, STD] = NORMS[opt.norm];
    const k = 512 / Math.min(W, H), IW = opt.size === 'short512' ? Math.max(32, Math.round((W * k) / 32) * 32) : SIZE, IH = opt.size === 'short512' ? Math.max(32, Math.round((H * k) / 32) * 32) : SIZE;
    const t0 = performance.now(), small = canvasOf(IW, IH), sx = small.getContext('2d', { willReadFrequently: true });
    sx.drawImage(img, 0, 0, IW, IH);
    const px = sx.getImageData(0, 0, IW, IH).data, input = new Float32Array(3 * IW * IH);
    for (let i = 0, n = IW * IH; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (px[i * 4 + c] / 255 - MEAN[c]) / STD[c];
    const t1 = performance.now();
    const type = s.inputMetadata?.[0]?.type ?? 'float32';
    const result = await s.run({ [s.inputNames[0]]: type === 'float16' ? new ort.Tensor('float16', toHalf(input), [1, 3, IH, IW]) : new ort.Tensor('float32', input, [1, 3, IH, IW]) });
    const t2 = performance.now();
    // BiRefNet は最後の出力（ロジット）、ほかは最初の出力（0〜1。ormbg は最小と最大で 0〜1 に直す）
    const out = result[s.outputNames[opt.out === 'sigmoid' ? s.outputNames.length - 1 : 0]], values = out.type === 'float16' ? fromHalf(out.data) : out.data;
    const OH = out.dims[out.dims.length - 2], OW = out.dims[out.dims.length - 1];
    let lo = 0, hi = 1;
    if (opt.out === 'minmax') { lo = Infinity; hi = -Infinity; for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    const alpha = (v) => (opt.out === 'sigmoid' ? 1 / (1 + Math.exp(-v)) : (v - lo) / Math.max(hi - lo, 1e-6));
    // 不透明さを、元の写真の大きさに広げる
    const mask = canvasOf(OW, OH), mx = mask.getContext('2d'), m = mx.createImageData(OW, OH);
    for (let i = 0; i < OW * OH; i++) { m.data[i * 4 + 3] = 255 * alpha(values[i]); }
    mx.putImageData(m, 0, 0);
    const canvas = canvasOf(W, H), x = canvas.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(mask, 0, 0, W, H);
    x.globalCompositeOperation = 'source-in';
    x.drawImage(img, 0, 0);
    const t3 = performance.now();
    ml = { canvas, box: bounds(canvas) };
    show('#ml', ml);
    $('#ml-text').textContent = `機械学習の切り抜き（${backend}、推論 ${Math.round(t2 - t1)}ms）`;
    log(`切り抜き（${sessionKey}）：前処理 ${Math.round(t1 - t0)}ms、推論 ${Math.round(t2 - t1)}ms、後処理 ${Math.round(t3 - t2)}ms。出力 ${out.dims.join('×')}`);
    log(`  ドールの枠 ${ml.box ? `${ml.box.width}×${ml.box.height}` : 'なし'}、半透明の画素 ${(softShare(canvas) * 100).toFixed(1)}%`);
    canvas.toBlob((b) => { const a = $('#save'); if (a.href) URL.revokeObjectURL(a.href); a.href = URL.createObjectURL(b); a.hidden = false; }, 'image/png');
  }

  async function loadApp(file) {
    const img = await decode(file), canvas = canvasOf(img.naturalWidth, img.naturalHeight);
    canvas.getContext('2d').drawImage(img, 0, 0);
    app = { canvas, box: bounds(canvas) };
    show('#appc', app);
    log(`\n写真アプリの切り抜き：${file.name}、${canvas.width}×${canvas.height}、ドールの枠 ${app.box ? `${app.box.width}×${app.box.height}` : 'なし'}、半透明の画素 ${(softShare(canvas) * 100).toFixed(1)}%`);
  }

  // タップした所を、ドールの枠に対する位置で両方の切り抜きから拡大する
  function zoom(from, e) {
    const src = from === 'ml' ? ml : app;
    if (!src?.box) return;
    const c = $(from === 'ml' ? '#ml' : '#appc'), r = c.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * c.width, py = ((e.clientY - r.top) / r.height) * c.height;
    const u = (px - src.box.x) / src.box.width, v = (py - src.box.y) / src.box.height, half = 0.12; // ドールの高さの 24% の範囲
    for (const [cut, target] of [[ml, '#ml-zoom'], [app, '#app-zoom']]) {
      const z = $(target);
      if (!cut?.box) continue;
      const size = cut.box.height * half * 2, cx = cut.box.x + u * cut.box.width, cy = cut.box.y + v * cut.box.height;
      z.width = z.height = 480;
      const x = z.getContext('2d');
      x.clearRect(0, 0, 480, 480);
      x.drawImage(cut.canvas, cx - size / 2, cy - size / 2, size, size, 0, 0, 480, 480);
    }
  }
  $('#ml').addEventListener('click', (e) => zoom('ml', e));
  $('#appc').addEventListener('click', (e) => zoom('app', e));

  $('#under').addEventListener('change', (e) => {
    for (const id of ['#ml', '#appc', '#ml-zoom', '#app-zoom']) $(id).className = e.target.value;
  });

  const bind = (id, handle) => $(id).addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { await handle(f); } catch (err) { console.error(err); log(`途中で失敗：${err.message}`); }
    e.target.value = '';
  });
  bind('#photo', cutout);
  bind('#app', loadApp);
  log(`ブラウザ：${navigator.userAgent}\nWebGPU：${'gpu' in navigator ? 'あり' : 'なし'}、スレッド ${ort.env.wasm.numThreads}（crossOriginIsolated ${self.crossOriginIsolated}）`);
})();

// 小さいモデルでの切り抜きの検証ページ：U2-NetP でドールの場所を見つけ、MODNet（または BiRefNet_lite の 512 版）で縁を取る。
// 前に iPhone で MODNet の質が落ちた原因を分けるため、計算の細かさ（16・32ビット）、GPU と CPU、写真の縮め方を変えて並べる
(() => {
  const $ = (s) => document.querySelector(s);
  const KEY = 'small-cutout-log', RUN = 'small-cutout-running';
  const LONG = 2048; // 写真はこの長辺に縮めてから扱う
  const IMAGENET = [[0.485, 0.456, 0.406], [0.229, 0.224, 0.225]], HALF = [[0.5, 0.5, 0.5], [0.5, 0.5, 0.5]];
  // 4通り。old：前の検証ページと同じ縮め方（元の写真から 512 へ、ブラウザまかせで一度に縮める）
  const WAYS = [
    { id: 'old', name: '① 前回と同じ', note: '16ビット・GPU・粗い縮め方', model: 'modnet-fp16', backend: 'webgpu', old: true },
    { id: 'gpu16', name: '② 縮め方を直す', note: '16ビット・GPU', model: 'modnet-fp16', backend: 'webgpu' },
    { id: 'gpu32', name: '③ 32ビット', note: '32ビット・GPU', model: 'modnet', backend: 'webgpu' },
    { id: 'cpu32', name: '④ CPU（基準）', note: '32ビット・CPU', model: 'modnet', backend: 'wasm' },
  ];
  const BIG = { id: 'big', name: '⑤ 512版', note: 'BiRefNet_lite・16ビット・GPU', model: 'birefnet-lite-512-fp16', backend: 'webgpu', newer: true };
  // ben2-export.py と ben2-small.py で作った 512×512 版。写真全体を渡す（U2-NetP は使わない）。
  // ?ben2=all なら ort.all で、?weights=16 なら重みが16ビットの版（196MB）で動かす。?cache= は GPU メモリの使い回し方（既定は lazyRelease。PC でいちばん少なかった）。?opt= は準備での最適化（既定は disabled。同じ理由）
  const Q = new URLSearchParams(location.search);
  const BEN2 = { id: 'ben2', name: '⑥ BEN2 512版', note: `重み${Q.get('weights') === '16' ? 16 : 4}ビット・GPU`, model: Q.get('weights') === '16' ? 'ben2-512-fp16' : 'ben2-512-int4', backend: 'webgpu', newer: Q.get('ben2') !== 'all', cache: Q.get('cache') || 'lazyRelease' };

  // ---- 記録（ページが開き直されても残す）
  let text = '';
  try { text = localStorage.getItem(KEY) || ''; } catch { /* 保存できなくても続ける */ }
  const save = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* 同じ */ } };
  const log = (s) => { text += (text ? '\n' : '') + s; $('#log').textContent = text; save(KEY, text); };
  const state = (s) => { $('#state').textContent = s; };

  const DIST = new URL('node_modules/onnxruntime-web/dist/', location.href).href;
  function setup(o) {
    o.env.logLevel = 'error';
    o.env.wasm.wasmPaths = DIST;
    o.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    return o;
  }
  const main = setup(self.ort); // アプリと同じ ort.all（JSEP）
  // 512 版は、ort.all の WebGPU では途中の計算（GatherND）が無効になり、何も取れない。別の作りの ort.webgpu で動かす
  let newer = null;
  const loadNewer = () => (newer ??= new Promise((ok, ng) => {
    const el = document.createElement('script');
    el.src = `${DIST}ort.webgpu.min.js`;
    el.onload = () => { const o = self.ort; self.ort = main; ok(setup(o)); };
    el.onerror = () => { newer = null; ng(new Error('ort.webgpu を読めない')); };
    document.head.append(el);
  }));

  // ---- 計算
  const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const pixels = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;

  // 写真の範囲を iw×ih へなめらかに縮め、平均と標準偏差でならす（Pillow の BILINEAR と同じ、縮める割合に合わせて広げた三角の重み）
  function weights(from, to) {
    const scale = from / to, support = Math.max(1, scale), list = [];
    for (let i = 0; i < to; i++) {
      const center = (i + 0.5) * scale, lo = Math.max(0, Math.floor(center - support + 0.5)), hi = Math.min(from, Math.floor(center + support + 0.5)), w = [];
      let sum = 0;
      for (let k = lo; k < hi; k++) { const v = Math.max(0, 1 - Math.abs(k + 0.5 - center) / support); w.push(v); sum += v; }
      list.push([lo, w.map((v) => v / sum)]);
    }
    return list;
  }
  function shrink(data, w, h, iw, ih) {
    const wx = weights(w, iw), wy = weights(h, ih), mid = new Float32Array(iw * h * 3), out = new Float32Array(iw * ih * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < iw; x++) {
      const [lo, ws] = wx[x]; let r = 0, g = 0, b = 0;
      for (let k = 0; k < ws.length; k++) { const p = (y * w + lo + k) * 4; r += data[p] * ws[k]; g += data[p + 1] * ws[k]; b += data[p + 2] * ws[k]; }
      const q = (y * iw + x) * 3; mid[q] = r; mid[q + 1] = g; mid[q + 2] = b;
    }
    for (let y = 0; y < ih; y++) { const [lo, ws] = wy[y]; for (let k = 0; k < ws.length; k++) for (let x = 0; x < iw * 3; x++) out[y * iw * 3 + x] += mid[(lo + k) * iw * 3 + x] * ws[k]; }
    return out;
  }
  function tensorOf(rgb, stride, iw, ih, [mean, std]) {
    const n = iw * ih, input = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (rgb[i * stride + c] / 255 - mean[c]) / std[c];
    return new main.Tensor('float32', input, [1, 3, ih, iw]);
  }

  async function run(model, backend, tensor, ort = main, cache = '') {
    const stage = (s) => save(RUN, `${model} の${s}`); // 途中でページが開き直されたとき、どこで止まったかが分かるように
    stage('読み込み');
    const url = `models/${model}.onnx`, t0 = performance.now();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} を読めない（${res.status}）`);
    let bytes = new Uint8Array(await res.arrayBuffer());
    const t1 = performance.now();
    stage('準備');
    const session = await ort.InferenceSession.create(bytes, { executionProviders: [cache ? { name: backend, storageBufferCacheMode: cache } : backend], ...(cache ? { graphOptimizationLevel: Q.get('opt') || 'disabled' } : {}), enableCpuMemArena: false, enableMemPattern: false });
    bytes = null; // 推論の間、読み込んだファイルを抱えない
    stage('計算');
    try {
      const t2 = performance.now(), feeds = { [session.inputNames[0]]: tensor };
      let result = await session.run(feeds);
      const t3 = performance.now();
      if (backend === 'webgpu' && model.startsWith('modnet')) result = await session.run(feeds); // 2回目（GPU のプログラムを作る時間を含まない）
      const t4 = performance.now(), out = result[session.outputNames[0]];
      const time = `読み込み ${Math.round(t1 - t0)}ms、準備 ${Math.round(t2 - t1)}ms、推論 ${Math.round(t3 - t2)}ms${t4 - t3 > 1 ? `（2回目 ${Math.round(t4 - t3)}ms）` : ''}`;
      return { data: Float32Array.from(out.data), w: out.dims[out.dims.length - 1], h: out.dims[out.dims.length - 2], time };
    } finally { await session.release(); }
  }

  // U2-NetP：ドールの場所（0〜1）と、それを囲む四角（写真に対する割合）
  async function find(photo) {
    const rgb = shrink(photo.data, photo.w, photo.h, 320, 320);
    const r = await run('u2netp', 'wasm', tensorOf(rgb, 3, 320, 320, IMAGENET));
    let lo = Infinity, hi = -Infinity, x0 = 320, y0 = 320, x1 = -1, y1 = -1;
    for (const v of r.data) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const on = new Uint8Array(320 * 320);
    for (let i = 0; i < on.length; i++) if ((r.data[i] - lo) / Math.max(hi - lo, 1e-6) > 0.5) { on[i] = 1; const x = i % 320, y = (i / 320) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { on, box: x1 < 0 ? null : { x0: x0 / 320, y0: y0 / 320, x1: (x1 + 1) / 320, y1: (y1 + 1) / 320 }, time: r.time };
  }

  // ドールの場所を w×h に広げ、半径 r の平均を取る。1/8 以上の所は 1、離れるほど 0
  function near(on, w, h, r) {
    const sum = new Float64Array((w + 1) * (h + 1)), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += on[Math.floor(((y + 0.5) * 320) / h) * 320 + Math.floor(((x + 0.5) * 320) / w)]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row; } }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - r), b = Math.min(w, x + r + 1), c = Math.max(0, y - r), d = Math.min(h, y + r + 1);
      out[y * w + x] = Math.min(1, ((sum[d * (w + 1) + b] - sum[c * (w + 1) + b] - sum[d * (w + 1) + a] + sum[c * (w + 1) + a]) / ((b - a) * (d - c))) * 8);
    }
    return out;
  }

  // 不透明さ（w×h）を写真の box の所へ広げて、切り抜きを作る
  function cut(photo, alpha, w, h, box = { x: 0, y: 0, w: photo.w, h: photo.h }) {
    const m = canvasOf(w, h), im = new ImageData(w, h), c = canvasOf(photo.w, photo.h), x = c.getContext('2d');
    for (let i = 0; i < w * h; i++) im.data[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, alpha[i])));
    m.getContext('2d').putImageData(im, 0, 0);
    x.imageSmoothingQuality = 'high';
    x.drawImage(m, box.x, box.y, box.w, box.h);
    x.globalCompositeOperation = 'source-in';
    x.drawImage(photo.canvas, 0, 0);
    return c;
  }

  async function way(photo, place, w) {
    if (w.id === 'ben2') {
      const r = await run(w.model, w.backend, tensorOf(shrink(photo.data, photo.w, photo.h, 512, 512), 3, 512, 512, IMAGENET), w.newer ? await loadNewer() : main, w.newer ? w.cache : '');
      const c = cut(photo, r.data, r.w, r.h);
      return { both: c, alone: c, time: r.time };
    }
    if (w.id === 'big') {
      if (!place.box) throw new Error('ドールの場所が見つからない');
      const b = place.box, m = 0.08 * Math.max((b.x1 - b.x0) * photo.w, (b.y1 - b.y0) * photo.h);
      const x = Math.round(Math.max(0, b.x0 * photo.w - m)), y = Math.round(Math.max(0, b.y0 * photo.h - m));
      const box = { x, y, w: Math.round(Math.min(photo.w, b.x1 * photo.w + m)) - x, h: Math.round(Math.min(photo.h, b.y1 * photo.h + m)) - y };
      const part = photo.canvas.getContext('2d', { willReadFrequently: true }).getImageData(box.x, box.y, box.w, box.h).data;
      const r = await run(w.model, w.backend, tensorOf(shrink(part, box.w, box.h, 512, 512), 3, 512, 512, IMAGENET), w.newer ? await loadNewer() : main);
      const c = cut(photo, r.data.map((v) => 1 / (1 + Math.exp(-v))), r.w, r.h, box);
      return { both: c, alone: c, time: r.time };
    }
    const k = 512 / Math.min(photo.w, photo.h), iw = Math.max(32, Math.round((photo.w * k) / 32) * 32), ih = Math.max(32, Math.round((photo.h * k) / 32) * 32);
    let tensor;
    if (w.old) { const c = canvasOf(iw, ih); c.getContext('2d', { willReadFrequently: true }).drawImage(photo.img, 0, 0, iw, ih); tensor = tensorOf(pixels(c), 4, iw, ih, HALF); }
    else tensor = tensorOf(shrink(photo.data, photo.w, photo.h, iw, ih), 3, iw, ih, HALF);
    const r = await run(w.model, w.backend, tensor), gate = near(place.on, r.w, r.h, Math.round(0.024 * Math.max(r.w, r.h)));
    return { raw: r.data, both: cut(photo, r.data.map((v, i) => v * gate[i]), r.w, r.h), alone: cut(photo, r.data, r.w, r.h), time: r.time };
  }

  // ---- 画面
  const cuts = {};
  let photo = null, place = null, busy = false;
  function draw() {
    const box = $('#out');
    box.textContent = '';
    if (!photo) return;
    const items = [{ name: '元の写真', note: '', c: photo.canvas }, ...[...WAYS, BIG, BEN2].filter((w) => cuts[w.id]).map((w) => ({ name: w.name, note: w.note, c: cuts[w.id][$('#alone').checked ? 'alone' : 'both'] }))];
    for (const it of items) {
      const f = document.createElement('figure'), c = canvasOf(it.c.width, it.c.height), t = document.createElement('figcaption');
      c.getContext('2d').drawImage(it.c, 0, 0);
      t.textContent = it.note ? `${it.name}（${it.note}）` : it.name;
      f.append(c, t); box.append(f);
    }
  }

  async function step(w) {
    state(`${w.name}を動かしています…`);
    save(RUN, w.name);
    await new Promise((r) => setTimeout(r, 50)); // 表示を先に出す
    try { cuts[w.id] = await way(photo, place, w); log(`${w.name}（${w.note}）：${cuts[w.id].time}`); }
    catch (e) { console.error(e); log(`${w.name}（${w.note}）：× ${e.message}`); }
    save(RUN, '');
    draw();
  }

  async function guard(job) {
    if (busy) return;
    busy = true; $('#pick').classList.add('busy'); $('#big').disabled = true; $('#ben2').disabled = true;
    try { await job(); state('終わりました。'); } catch (e) { console.error(e); log(`途中で失敗：${e.message}`); state('途中で失敗しました。'); }
    busy = false; $('#pick').classList.remove('busy'); $('#big').disabled = !place; $('#ben2').disabled = !photo;
  }

  const start = (file) => guard(async () => {
    for (const k of Object.keys(cuts)) delete cuts[k];
    place = null;
    const url = URL.createObjectURL(file), img = new Image();
    try { img.src = url; await img.decode(); } finally { URL.revokeObjectURL(url); }
    const k = Math.min(1, LONG / Math.max(img.naturalWidth, img.naturalHeight)), canvas = canvasOf(Math.round(img.naturalWidth * k), Math.round(img.naturalHeight * k)), x = canvas.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, canvas.width, canvas.height);
    photo = { img, canvas, data: pixels(canvas), w: canvas.width, h: canvas.height };
    log(`\n写真：${img.naturalWidth}×${img.naturalHeight}（${photo.w}×${photo.h} にして使う）`);
    draw();
    if ($('#only').checked) { photo.img = null; await step(BEN2); return; } // 元の大きさの写真は手放す
    state('ドールの場所を探しています…');
    save(RUN, 'U2-NetP');
    place = await find(photo);
    save(RUN, '');
    log(`U2-NetP（CPU）：${place.time}、${place.box ? `ドールの範囲 ${Object.values(place.box).map((v) => `${Math.round(v * 100)}%`).join('・')}` : 'ドールが見つからない'}`);
    for (const w of WAYS) await step(w);
    const base = cuts.cpu32?.raw;
    if (base) for (const w of WAYS.slice(0, 3)) {
      const a = cuts[w.id]?.raw;
      if (!a) continue;
      let sum = 0, flip = 0, bad = 0;
      for (let i = 0; i < a.length; i++) { if (!Number.isFinite(a[i])) { bad++; continue; } sum += Math.abs(a[i] - base[i]); if (a[i] > 0.5 !== base[i] > 0.5) flip++; }
      log(`④との違い ${w.name}：不透明さの差の平均 ${((sum / a.length) * 100).toFixed(2)}%、内と外が入れ替わった所 ${((flip / a.length) * 100).toFixed(2)}%${bad ? `、数でない所 ${bad}` : ''}`);
    }
  });

  $('#photo').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) await start(f); e.target.value = ''; });
  $('#big').addEventListener('click', () => guard(() => step(BIG)));
  $('#ben2').addEventListener('click', () => guard(() => step(BEN2)));
  $('#alone').addEventListener('change', draw);
  $('#dark').addEventListener('change', (e) => $('#out').classList.toggle('dark', e.target.checked));
  $('#copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); state('コピーしました。'); } catch { state('コピーできませんでした。下の文を長押しして選んでください。'); } });
  $('#clear').addEventListener('click', () => { if (busy) return; text = ''; save(KEY, ''); $('#log').textContent = ''; });

  $('#log').textContent = text;
  let stopped = '';
  try { stopped = localStorage.getItem(RUN) || ''; } catch { /* 同じ */ }
  if (stopped) { log(`× 前回は「${stopped}」の途中でページが開き直された（メモリ不足の可能性）`); save(RUN, ''); state(`前回は「${stopped}」の途中で止まりました。`); }
  log(`\n--- ${new Date().toLocaleString('ja-JP')}\nブラウザ：${navigator.userAgent}\nWebGPU：${'gpu' in navigator ? 'あり' : 'なし'}、CPU のスレッド ${main.env.wasm.numThreads}`);
  window.smallCutout = { start, cuts, big: () => guard(() => step(BIG)), text: () => text }; // 自動の確認用
})();

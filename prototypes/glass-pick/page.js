// 窓のガラスを選ぶ補助の試作：MobileSAM（手元のファイル）を、枠とクリックで動かす。写真はページの中だけで使う
const GlassPage = (() => {
  const $ = (s) => document.querySelector(s), LONG = 1024;
  const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
  const MODELS = '../ml-cutout/models/mobile-sam/';
  ort.env.wasm.wasmPaths = new URL('../ml-cutout/node_modules/onnxruntime-web/dist/', location.href).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

  let encoder, decoder, photo = null; // photo：{ canvas, w, h, features }
  let steps = [], done = [], mask = null, drag = null, busy = Promise.resolve();
  const say = (t) => { $('#state').textContent = t; };

  const ready = (async () => {
    const [e, d] = await Promise.all(['encoder.onnx', 'decoder.onnx'].map(async (n) => {
      const r = await fetch(MODELS + n);
      if (!r.ok) throw new Error(`${n} がありません（README.md を見てください）`);
      return new Uint8Array(await r.arrayBuffer());
    }));
    // 特徴は CPU で取る。WebGPU（Intel の内蔵 GPU）では値が狂い（最大 1.25、正しくは 0.60）、何も選ばれなかった（README.md）
    encoder = await ort.InferenceSession.create(e, { executionProviders: ['wasm'] });
    decoder = await ort.InferenceSession.create(d, { executionProviders: ['wasm'] });
    say('写真を選んでください。');
  })();
  ready.catch((e) => say(`準備できませんでした：${e.message}`));

  async function open(file) {
    await ready;
    say('写真を調べています…（6秒ほど）');
    const img = await createImageBitmap(file), k = LONG / Math.max(img.width, img.height), w = Math.round(img.width * k), h = Math.round(img.height * k);
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = canvas.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, w, h);
    const px = x.getImageData(0, 0, w, h).data, input = new Float32Array(3 * LONG * LONG);
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) for (let c = 0; c < 3; c++) input[(c * LONG + v) * LONG + u] = (px[(v * w + u) * 4 + c] - MEAN[c]) / STD[c];
    const t = performance.now();
    const out = await encoder.run({ [encoder.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, LONG, LONG]) });
    photo = { canvas, w, h, features: out[encoder.outputNames[0]] };
    steps = []; done = []; mask = null;
    Object.assign($('#view'), { width: w, height: h });
    say(`準備ができました（${Math.round(performance.now() - t)}ms）。ガラスを囲んでください。`);
    draw();
  }

  // steps：選んでいる1枚のガラスの操作 { box | in | out, mask（操作のあとの範囲） }。囲み直すと初めから
  async function choose(step) {
    if (!photo) return;
    if (step.box) { steps = []; mask = null; }
    const all = [...steps, step], ins = all.filter((s) => s.in).map((s) => s.in), outs = all.filter((s) => s.out).map((s) => s.out), box = all[0].box ?? null, { w, h } = photo;
    if (!box && !ins.length) return;
    const { points, labels } = Glass.prompt(box, ins, outs), t = performance.now(), T = (d, s) => new ort.Tensor('float32', Float32Array.from(d), s);
    const out = await decoder.run({ image_embeddings: photo.features, point_coords: T(points.flat(), [1, points.length, 2]), point_labels: T(labels, [1, labels.length]),
      mask_input: new ort.Tensor('float32', new Float32Array(256 * 256), [1, 1, 256, 256]), has_mask_input: T([0], [1]), orig_im_size: T([h, w], [2]) });
    const next = Uint8Array.from(out[decoder.outputNames[0]].data.subarray(0, w * h), (v) => (v > 0 ? 1 : 0));
    const m = Glass.clean(Glass.merge(mask, next, Boolean(step.in)), w, h, outs);
    if (!m.some(Boolean)) { mask = steps.at(-1)?.mask ?? null; say('選べませんでした。囲み直すか、ガラスの中をクリックしてください。'); draw(); return; }
    steps = [...all.slice(0, -1), { ...step, mask: m }];
    mask = m;
    say(`選びました（${Math.round(performance.now() - t)}ms）。足りない所はクリック、はみ出した所は右クリック。`);
    draw();
  }
  const act = (f) => { busy = busy.then(f).catch((e) => { console.error(e); say(`失敗しました：${e.message}`); }); return busy; };

  function draw() {
    if (!photo) return;
    const x = $('#view').getContext('2d'), { w, h } = photo;
    x.drawImage(photo.canvas, 0, 0);
    if ($('#show').checked) {
      const d = x.getImageData(0, 0, w, h), paint = (m, c) => { for (let i = 0; i < m.length; i++) if (m[i]) for (let k = 0; k < 3; k++) d.data[i * 4 + k] = d.data[i * 4 + k] * 0.5 + c[k] * 0.5; };
      for (const m of done) paint(m, [40, 120, 255]);
      if (mask) paint(mask, [255, 40, 160]);
      x.putImageData(d, 0, 0);
      x.lineWidth = 3;
      for (const s of steps) {
        if (s.box) { x.strokeStyle = '#fff'; x.strokeRect(s.box[0], s.box[1], s.box[2] - s.box[0], s.box[3] - s.box[1]); continue; }
        x.beginPath(); x.arc(...(s.in ?? s.out), 7, 0, 7); x.fillStyle = s.in ? '#1fae5a' : '#e23b3b'; x.fill(); x.strokeStyle = '#fff'; x.stroke();
      }
    }
    if (drag?.to) { x.strokeStyle = '#ffd400'; x.lineWidth = 3; x.strokeRect(...drag.from, drag.to[0] - drag.from[0], drag.to[1] - drag.from[1]); }
    $('#undo').disabled = !steps.length && !done.length;
    $('#next').disabled = !mask;
    $('#clear').disabled = !steps.length && !done.length;
  }

  const view = $('#view');
  const at = (e) => { const r = view.getBoundingClientRect(), c = (v, m) => Math.min(m - 1, Math.max(0, v)); return [c(((e.clientX - r.left) / r.width) * photo.w, photo.w), c(((e.clientY - r.top) / r.height) * photo.h, photo.h)]; };
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  view.addEventListener('pointerdown', (e) => {
    if (!photo) return;
    if (e.button === 2) { const p = at(e); act(() => choose({ out: p })); return; }
    if (e.button) return;
    drag = { from: at(e), to: null };
    try { view.setPointerCapture(e.pointerId); } catch { /* 合成した操作では取れない */ }
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = at(e);
    if (drag.to || Math.hypot(p[0] - drag.from[0], p[1] - drag.from[1]) > 12) { drag.to = p; draw(); }
  });
  view.addEventListener('pointerup', () => {
    if (!drag) return;
    const { from: a, to: b } = drag;
    drag = null;
    const step = b ? { box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] } : { in: a };
    act(() => choose(step));
  });
  view.addEventListener('pointercancel', () => { drag = null; draw(); });
  $('#file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) act(() => open(f)); });
  $('#show').addEventListener('change', draw);
  $('#undo').addEventListener('click', () => act(() => { if (steps.length) steps.pop(); else done.pop(); mask = steps.at(-1)?.mask ?? null; say('1つ戻しました。'); draw(); }));
  $('#next').addEventListener('click', () => act(() => { if (!mask) return; done.push(mask); steps = []; mask = null; say('決めました。次のガラスを囲んでください。'); draw(); }));
  $('#clear').addEventListener('click', () => act(() => { steps = []; done = []; mask = null; say('ガラスを囲んでください。'); draw(); }));

  return { ready, current: () => ({ mask, done, steps, photo }), idle: () => busy };
})();

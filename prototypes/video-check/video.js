// 短い動画の試作：止まっている層は本体の js/layers.js で1回だけ描き、雨・雪だけをコマごとに描く
const Video = (() => {
  const LONG = 1600, FPS = 30, SECONDS = 6, BITRATE = 12e6;
  const FINE = 1.5; // カメラが動くとき、止まっている層を余分に細かく描く倍率。ないと、流すときに細部がコマごとにぼけたり戻ったりする
  const LAYER = 4096; // 止まっている層の長辺の上限（寄る倍率に足りる細かさまでは、これを超えてもよい）
  const FACE = 0.2; // 寄る所：ドールの頭の上から足元までの、上から2割（顔と胸の間）
  const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
  // 縦横とも 16 の倍数にする。1080×1440 では、ハードウェアで作った動画をハードウェアで再生すると、右端の1列が緑になった
  const block = (v) => Math.max(16, Math.round(v / 16) * 16);

  // 写真2枚と設定から、本体の合成と同じ形の値を作る
  async function load(bgFile, cutFile, takeFile, { x, y, tall, cm, weather, camera, edge = 2048 }) {
    const b = await Photo.read(bgFile), c = await Photo.read(cutFile), t = takeFile ? await Photo.read(takeFile) : c;
    const set = { id: 'video', info: b.info, width: b.width, height: b.height, cameraHeight: camera, cameraChosen: true, weather, template: null, manual: {} };
    const small = Photo.reduce(c.img, 1024), { data } = small.getContext('2d').getImageData(0, 0, small.width, small.height), m = Compose.findMarks(data, small.width, small.height), k = c.width / small.width;
    const at = (p) => ({ x: p.x * k, y: p.y * k }), box = { left: m.box.left * k, right: m.box.right * k, top: m.box.top * k, bottom: m.box.bottom * k };
    const layout = { ...Compose.initial(set), foot: { x: x * set.width, y: y * set.height }, heightMode: 'custom', customHeight: cm, base: tall * set.height, auto: tall === 0, marks: { top: at(m.top), foot: at(m.foot) } };
    const take = { id: 'video-check', info: t.info, width: t.width, height: t.height, cutout: { width: c.width, height: c.height } };
    const placed = Compose.place({ set, take, doll: null, layout, box });
    return { set, take, layout, placed, box, bg: Photo.reduce(b.img, edge), cut: Photo.reduce(c.img, edge), foreground: null, depthMap: null };
  }

  // 背景の画素 → 動画の画素の倍率。縦横比を変えず、丸めた分だけ端が切れる
  const fit = (size, set) => Math.max(size.width / set.width, size.height / set.height);

  // 止まっている層。back：背景・影・かすみ、front：ドールと前景（透明な地に描く）、still：本体が描く静止画（見比べる用）
  // 降るものがないときは、全部を back に描く。ただし apart なら、かすみのない弱い雨を降らせたことにして2枚に分ける（粒は描かない）
  function layers(s, fall, size, apart, detail = 1280) {
    const none = Fall.pick(fall).fall === 'none', finish = { ...Finish.initial(s.set, null, false), ...fall }, W = size.width, H = size.height;
    const make = () => Layers.create({ bg: s.bg, bgSize: s.set, cut: s.cut, cutSize: s.take.cutout, box: s.box, cutScale: Math.min(1, detail / Math.max(s.take.cutout.width, s.take.cutout.height)), shadowEdge: 1280 });
    const start = () => { const c = canvas(W, H), x = c.getContext('2d'); x.scale(fit(size, s.set), fit(size, s.set)); return [c, x]; };
    const [still, sx] = start(), a = make();
    a.paint(sx, { ...s, finish });
    a.dispose();
    if (none && !apart) return { still, back: still, front: null, splash: null };
    // 本体の描き方を変えずに2枚に分ける：遠い粒を並べる時（かすみを描いた後、ドールを描く前）に、そこまでの絵を写し取って消す
    const back = canvas(W, H), [front, fx] = start(), b = make(), name = fall.fall === 'snow' ? 'flakes' : 'streaks', keep = { [name]: Fall[name], splashes: Fall.splashes, haze: Fall.haze };
    let split = null;
    if (none) { Object.assign(finish, { fall: 'rain', rain: 1 }); Fall.haze = () => [[0, 0], [1, 0]]; }
    Fall[name] = (layer) => {
      if (layer === 'far') {
        back.getContext('2d').drawImage(front, 0, 0);
        fx.save(); fx.setTransform(1, 0, 0, 1, 0, 0); fx.clearRect(0, 0, W, H); fx.restore();
      }
      return [];
    };
    Fall.splashes = (...args) => { split = args; return []; };
    try { b.paint(fx, { ...s, finish }); } finally { Object.assign(Fall, keep); b.dispose(); }
    return { still, back, front, splash: none ? null : split };
  }

  function drawRain(x, list, soft) {
    x.lineCap = 'round';
    for (const s of list) {
      const g = x.createLinearGradient(s.x, s.y, s.x + s.dx, s.y + s.dy);
      g.addColorStop(0, 'rgba(232,238,244,0)'); g.addColorStop(0.6, 'rgba(232,238,244,1)'); g.addColorStop(1, 'rgba(245,248,252,.7)');
      x.strokeStyle = g;
      for (const [w, a] of soft ? [[2, 0.22], [1.4, 0.3], [0.8, 0.45]] : [[1, 1]]) {
        x.globalAlpha = s.a * a; x.lineWidth = s.w * w;
        x.beginPath(); x.moveTo(s.x, s.y); x.lineTo(s.x + s.dx, s.y + s.dy); x.stroke();
      }
    }
    x.globalAlpha = 1;
  }
  const dots = {};
  function dot(layer) {
    return (dots[layer] ??= (() => {
      const { soft } = Fall.FLAKES[layer], c = canvas(64, 64), d = c.getContext('2d'), g = d.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(252,253,255,1)'); g.addColorStop(1 - soft * 0.75, 'rgba(252,253,255,.92)'); g.addColorStop(1 - soft * 0.3, 'rgba(250,252,255,.4)'); g.addColorStop(1, 'rgba(250,252,255,0)');
      d.fillStyle = g; d.fillRect(0, 0, 64, 64);
      return c;
    })());
  }
  function drawSnow(x, list, layer) {
    const d = dot(layer), m = x.getTransform();
    for (const f of list) {
      if (f.a <= 0) continue;
      const c = Math.cos(f.angle), s = Math.sin(f.angle), k = m.a;
      x.setTransform(k * c, -k * s, k * s, k * c, f.x * k + m.e, f.y * k + m.f);
      x.globalAlpha = f.a;
      x.drawImage(d, -f.r, -f.r * f.long, f.r * 2, f.r * 2 * f.long);
    }
    x.setTransform(m); x.globalAlpha = 1;
  }
  // しぶき：輪は広がりながら消え、粒は跳ねて落ちる
  function drawSplashes(x, list) {
    for (const s of list) {
      const a = s.a * (1 - s.p * s.p), hop = 4 * s.p * (1 - s.p), k = 0.5 + s.p;
      x.strokeStyle = `rgba(240,244,248,${a * 0.35})`; x.lineWidth = s.s * 0.12;
      x.beginPath(); x.ellipse(s.x, s.y, s.s * 1.3 * k, s.s * 0.35 * k, 0, 0, Math.PI * 2); x.stroke();
      x.fillStyle = `rgba(245,248,252,${a})`;
      for (const d of s.drops) { x.beginPath(); x.arc(s.x + (d.x - s.x) * k, s.y - (s.y - d.y) * 1.3 * hop, d.r, 0, Math.PI * 2); x.fill(); }
    }
  }

  // コマを描く関数を作る。draw(x, t)
  function scene(s, fall, { rate = 1, seconds = SECONDS, camera = {}, fine = FINE, depth = null, sway = 0, way = 'swing', part = 0, flat = false } = {}) {
    // depth：背景の奥行き（js/depth.js の pack の形）、sway：奥行きで左右に揺らす量（いちばん遠い所のずれ。動画の幅に対する割合）、way：揺れ方（Parallax.WAYS）、
    // part：ドールの頭の上から写す割合（0 なら写真の全体）、flat：奥行きを使わず、背景を丸ごとずらす（足元を写さないとき用）
    const k = LONG / Math.max(s.set.width, s.set.height), size = { width: block(s.set.width * k), height: block(s.set.height * k) };
    // 寄っても粗くならないように、止まっている層は、いちばん寄ったときの大きさで描いておく
    const zoom = camera.kind && camera.kind !== 'none' ? Math.max(1, camera.zoom) : 1, deep = !flat && depth && sway > 0, slide = flat && sway > 0;
    const f = fit(size, s.set), { top, foot } = s.layout.marks, [ma, mb, mc, md, me, mf] = s.placed.matrix;
    const on = (p) => ({ x: (ma * p.x + mc * p.y + me) * f, y: (mb * p.x + md * p.y + mf) * f }); // 切り抜きの画素 → 動画の画素
    const base = CameraMove.frame({ size, top: on(top), foot: on(foot), part }), put = (p) => ({ x: p.x * base.z + base.x, y: p.y * base.z + base.y });
    const focus = put(on({ x: top.x + (foot.x - top.x) * FACE, y: top.y + (foot.y - top.y) * FACE })), move1 = CameraMove.create({ ...camera, seconds, size, focus });
    // 揺らす分の背景が、写す範囲の外に残っていなければ、少し寄せて端の外が写らないようにする
    const spare = Math.min(-base.x, base.x + size.width * (base.z - 1)), wide = (deep || slide) && spare < size.width * sway ? Parallax.margin(sway) : 1;
    const view = (t) => { const c = move1(t), z = c.z * wide, x = c.x + c.z * (size.width / 2) * (1 - wide), y = c.y + c.z * focus.y * (1 - wide); return { z: z * base.z, x: x + z * base.x, y: y + z * base.y }; };
    const near = zoom * wide * base.z, extra = near > 1 ? Math.min(near * fine, Math.max(near, LAYER / Math.max(size.width, size.height))) : 1, big = { width: Math.round(size.width * extra), height: Math.round(size.height * extra) };
    const l = layers(s, fall, big, deep || slide, part ? 2560 : 1280), v = Fall.pick(fall), seed = Look.seed(s.take.id) + v.fallSeed * 1013, bg = { width: s.set.width, height: s.set.height }, snow = v.fall === 'snow', none = v.fall === 'none';
    const move = Object.fromEntries((none ? [] : ['far', 'mid', 'near']).map((n) => [n, Motion[snow ? 'snow' : 'rain'](n, bg, v, seed, seconds, rate)]));
    const footValue = deep ? Depth.footValue(depth, s.layout.foot, s.set) : null;
    if (deep && footValue === null) throw new Error('足元の奥行きが分からない');
    const warp = deep && Parallax.create({ photo: l.back, relief: Parallax.relief(depth, footValue), size, area: { width: s.set.width * f, height: s.set.height * f } });
    const splash = l.splash && Motion.splashes(...l.splash, seconds);
    const fallLayer = (x, n, t) => (snow ? drawSnow(x, move[n](t), n) : drawRain(x, move[n](t), Fall.LAYERS[n].soft));
    function draw(x, t) {
      const c = view(t), whole = () => x.setTransform(c.z, 0, 0, c.z, c.x, c.y), photo = () => x.setTransform(c.z * f, 0, 0, c.z * f, c.x, c.y);
      x.imageSmoothingQuality = 'high';
      const shift = deep || slide ? size.width * sway * Parallax.phase(way, t / seconds) : 0; // 画面の画素
      if (warp) { x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(warp.draw(shift / base.z, c), 0, 0); } else { x.setTransform(c.z, 0, 0, c.z, c.x - shift, c.y); x.drawImage(l.back, 0, 0, size.width, size.height); }
      if (none) { if (l.front) { whole(); x.drawImage(l.front, 0, 0, size.width, size.height); } } else {
        photo(); fallLayer(x, 'far', t);
        if (splash) drawSplashes(x, splash(t));
        whole(); x.drawImage(l.front, 0, 0, size.width, size.height);
        photo(); fallLayer(x, 'mid', t); fallLayer(x, 'near', t);
      }
      x.setTransform(1, 0, 0, 1, 0, 0);
    }
    return { ...size, seconds, still: l.still, back: l.back, front: l.front, view, focus, foot: on(foot), draw, dispose: () => warp && warp.dispose() };
  }

  // MP4 にする。戻り値：{ blob, ms, frames }
  async function encode(sc, progress = () => {}) {
    const c = canvas(sc.width, sc.height), x = c.getContext('2d', { alpha: false }), n = Math.round(sc.seconds * FPS), samples = [], t0 = performance.now();
    let config = null, failed = null, last = -1;
    const e = new VideoEncoder({
      output: (chunk, meta) => {
        if (chunk.timestamp <= last) failed ??= new Error('コマの順番が入れ替わっている'); // B フレームには対応していない
        last = chunk.timestamp;
        const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
        samples.push({ data, key: chunk.type === 'key' });
        if (meta?.decoderConfig?.description) config = meta.decoderConfig;
      },
      error: (err) => { failed ??= err; },
    });
    e.configure({ codec: 'avc1.640028', width: sc.width, height: sc.height, framerate: FPS, bitrate: BITRATE, avc: { format: 'avc' } });
    for (let i = 0; i < n && !failed; i++) {
      sc.draw(x, i / FPS);
      const f = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      e.encode(f, { keyFrame: i % FPS === 0 });
      f.close();
      while (e.encodeQueueSize > 4 && !failed) await new Promise((r) => setTimeout(r, 1));
      if (i % 10 === 0) { progress(i / n); await new Promise((r) => setTimeout(r)); }
    }
    if (!failed) await e.flush();
    if (e.state !== 'closed') e.close();
    if (failed) throw failed;
    const d = config.description, avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
    const blob = new Blob([Mp4.mux({ samples, avcC, width: sc.width, height: sc.height, fps: FPS, color: config.colorSpace })], { type: 'video/mp4' });
    return { blob, ms: Math.round(performance.now() - t0), frames: samples.length };
  }

  return { load, scene, encode, FPS };
})();

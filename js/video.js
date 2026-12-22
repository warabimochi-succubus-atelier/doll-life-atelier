// 合成から短い動画（MP4）を作る：止まっている層（背景・ドール・前景）は1回だけ描き、コマごとには、その置き場所と雨・雪だけを変える。
// 画面の部品にも保存場所にも依存しない（Canvas と WebCodecs は使う）。動画には音も撮影情報（日時・位置情報）も入れない。
//   const v = await Video.open(s, { bg, cut, kind, amount, turn, seconds }); const { blob } = await Video.encode(v); v.dispose();
const Video = (() => {
  const FPS = 30, BITRATE = 12e6, CODEC = 'avc1.640028'; // H.264 High、レベル 4.0
  const LONG = 1600, AREA = 1600 * 1200; // 動画の長辺と広さの上限（画素）。レベル 4.0 で扱える広さに収める
  const ENLARGE = 2; // 小さく切り取ったときに、背景の写真を引き伸ばす倍率の上限
  const FINE = 1.5; // 動かすとき、止まっている層を余分に細かく描く倍率。ないと、流すときに細部がコマごとにぼけたり戻ったりする
  const LAYER = 4096; // 止まっている層の長辺の上限
  const FACE = 0.2; // 寄る所：ドールの頭の上から足元までの、上から2割（顔と胸の間）
  const SECONDS = [4, 6, 8, 10];

  // 動き。slide：背景だけを丸ごとずらす（足元が写っているときは、足が地面を滑って見えるので使わない）。ほかは、絵全体の写す範囲を動かす
  const KINDS = {
    slideRight: { label: '背景をずらす（左から右へ）', slide: 'right' }, slideLeft: { label: '背景をずらす（右から左へ）', slide: 'left' },
    in: { label: 'ゆっくり寄る' }, out: { label: 'ゆっくり引く' }, right: { label: '右へ流す' }, left: { label: '左へ流す' },
    up: { label: '下から上へ流す' }, down: { label: '上から下へ流す' }, none: { label: '動かさない（雨・雪だけ）' },
  };
  // 動きの大きさ。slide：背景のずれ（真ん中から片側へ。動画の幅に対する割合）、zoom：いちばん寄ったときの倍率
  const AMOUNTS = { small: { label: '小さめ', slide: 0.02, zoom: 1.1 }, normal: { label: 'ふつう', slide: 0.04, zoom: 1.2 }, large: { label: '大きめ', slide: 0.06, zoom: 1.35 } };

  const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.round(width), height: Math.round(height) });

  // 動画の大きさ。crop：書き出す範囲（背景の画素）。縦横とも 16 の倍数にする（そうしないと、右端に緑の線が出ることがある）。
  // 戻り値：{ width, height, f（背景の画素 → 動画の画素の倍率）, x, y（ずらす量） }。縦横比の端数の分だけ、範囲の端が切れる
  function sizeOf(crop) {
    const k = Math.min(ENLARGE, LONG / Math.max(crop.width, crop.height), Math.sqrt(AREA / (crop.width * crop.height)));
    const block = (v) => Math.max(16, Math.floor((v * k) / 16 + 0.01) * 16), width = block(crop.width), height = block(crop.height);
    const f = Math.max(width / crop.width, height / crop.height);
    return { width, height, f, x: (width - crop.width * f) / 2, y: (height - crop.height * f) / 2 };
  }

  // 足元が書き出す範囲に写っているか
  function feetSeen({ set, layout }) {
    const c = Crop.fit(layout.crop, set), { x, y } = layout.foot;
    return layout.part !== 'up' && x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height;
  }

  // 背景だけを shift（範囲の幅に対する割合）ずつ左右にずらしても写真の端の外が写らないように、背景を広げる倍率（範囲の真ん中を中心に）
  function widen(crop, set, shift) {
    const need = crop.width * (0.5 + shift), middle = crop.x + crop.width / 2;
    return Math.max(1, need / middle, need / (set.width - middle));
  }

  // この動きで作れるか。作れなければその理由
  function blocked(s, kind) {
    if (KINDS[kind].slide && feetSeen(s)) return 'feet';
    return kind === 'none' && !Fall.active(s.finish) ? 'still' : null;
  }

  // まだ動画に入れられない仕上げの名前
  function missing({ layout, finish, fronts }) {
    const deco = Deco.of(layout);
    return [[Glass.active(finish), '窓ガラス'], [Look.active(finish), '風合い'], [deco.frame !== 'none' || deco.items?.length, '飾り（枠・スタンプ・文字）'], [fronts?.length, '手前のぼけ']].filter(([on]) => on).map(([, name]) => name);
  }

  // ---- 雨・雪を描く ----

  // 1本ずつ濃淡の線を引くと遅いので、描いておいた1本の筋を、長さと向きを変えて貼る。まわりに透明な余白を付けて、縁をなめらかにする
  function streakImage(soft) {
    const passes = soft ? [[2, 0.22], [1.4, 0.3], [0.8, 0.45]] : [[1, 1]], c = canvas(soft ? 16 : 4, 64), d = c.getContext('2d'), g = d.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(232,238,244,0)'); g.addColorStop(0.6, 'rgba(232,238,244,1)'); g.addColorStop(1, 'rgba(245,248,252,.7)');
    d.fillStyle = g;
    const unit = soft ? 6 : 2; // 太さ 1 に当たる画素
    for (const [w, a] of passes) { d.globalAlpha = a; d.fillRect((c.width - w * unit) / 2, 0, w * unit, 64); }
    return { image: c, wide: c.width / unit };
  }
  function drawRain(x, list, { image, wide }) {
    const m = x.getTransform();
    for (const s of list) {
      const long = Math.hypot(s.dx, s.dy), c = s.dy / long, n = -s.dx / long, k = m.a, w = s.w * wide;
      x.setTransform(k * c, k * n, -k * n, k * c, s.x * k + m.e, s.y * k + m.f);
      x.globalAlpha = s.a;
      x.drawImage(image, -w / 2, 0, w, long);
    }
    x.setTransform(m); x.globalAlpha = 1;
  }
  function flakeImage(soft) {
    const c = canvas(64, 64), d = c.getContext('2d'), g = d.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(252,253,255,1)'); g.addColorStop(1 - soft * 0.75, 'rgba(252,253,255,.92)'); g.addColorStop(1 - soft * 0.3, 'rgba(250,252,255,.4)'); g.addColorStop(1, 'rgba(250,252,255,0)');
    d.fillStyle = g; d.fillRect(0, 0, 64, 64);
    return c;
  }
  function drawSnow(x, list, image) {
    const m = x.getTransform(), k = m.a;
    for (const f of list) {
      if (f.a <= 0) continue;
      const c = Math.cos(f.angle), s = Math.sin(f.angle);
      x.setTransform(k * c, -k * s, k * s, k * c, f.x * k + m.e, f.y * k + m.f);
      x.globalAlpha = f.a;
      x.drawImage(image, -f.r, -f.r * f.long, f.r * 2, f.r * 2 * f.long);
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

  // ---- 場面を作る ----

  // s：合成の状態（js/scene.js の open の戻り値に place したもの）。bg・cut：背景と切り抜きの元の写真（Blob）。
  // kind：動き、amount：動きの大きさ、turn：行って戻るか（くり返しがつながる）、seconds：長さ。
  // 戻り値：{ width, height, seconds, draw(x, t), dispose }
  async function open(s, { bg: bgBlob, cut: cutBlob, kind = 'slideRight', amount = 'normal', turn = false, seconds = 6 }) {
    if (blocked(s, kind)) throw new Error(blocked(s, kind));
    // 作っている間に画面の値が変わっても混ざらないように、写しを使う。まだ入れられない仕上げは外す
    const { set } = s, layout = structuredClone(s.layout), finish = { ...s.finish, ...Glass.NONE, ...Look.NONE }, still = { ...s, layout, finish, fronts: [], quick: false };
    const { slide } = KINDS[kind], { slide: shift, zoom } = AMOUNTS[amount], [ma, mb, mc, md, me, mf] = s.placed.matrix;
    const [bg, cut] = [await Photo.decode(bgBlob), await Photo.decode(cutBlob)];
    const crop = Crop.fit(layout.crop, set), size = sizeOf(crop), { f } = size, to = { x: size.x - crop.x * f, y: size.y - crop.y * f }; // 背景の画素 p は、動画の p * f + to に写る
    const near = slide || kind === 'none' ? 1 : zoom, fine = Math.min(kind === 'none' ? 1 : near * FINE, LAYER / Math.max(size.width, size.height));
    const wide = slide ? widen(crop, set, shift) : 1, spare = slide ? Math.ceil(size.width * shift) + 2 : 0; // spare：ずらす分、背景の左右に余分に描く（動画の画素）

    // 止まっている層。side：左右の余分、grow：広げる倍率
    const layers = Layers.create({ bg, bgSize: set, cut, cutSize: s.take.cutout, box: s.fullBox, cutScale: Math.min(1, Math.hypot(ma, mb) * f * fine), shadowEdge: Scene.SHADOW_EXPORT }), made = [];
    let fall = null;
    const layer = (part, side = 0, grow = 1) => {
      const c = canvas((size.width + side * 2) * fine, size.height * fine), x = c.getContext('2d', { alpha: part !== 'back' });
      if (!x) throw new Error('context');
      made.push(c);
      const cx = size.width / 2, cy = size.height / 2;
      x.setTransform(fine * grow * f, 0, 0, fine * grow * f, fine * (side + cx + (to.x - cx) * grow), fine * (cy + (to.y - cy) * grow));
      fall = layers.paint(x, still, part) ?? fall;
      return c;
    };
    const free = () => { layers.dispose(); for (const c of made) c.width = c.height = 0; };
    try {
      const back = layer('back', spare, wide), doll = layer('doll'), fore = s.foreground ? layer('fore', spare, wide) : null;
      layers.dispose();
      const { top, foot } = layout.marks, face = { x: top.x + (foot.x - top.x) * FACE, y: top.y + (foot.y - top.y) * FACE };
      const focus = { x: (ma * face.x + mc * face.y + me) * f + to.x, y: (mb * face.x + md * face.y + mf) * f + to.y };
      const view = CameraMove.create({ kind: slide ? 'none' : kind, zoom, turn, seconds, size, focus });
      const snow = fall?.v.fall === 'snow', names = fall ? ['far', 'mid', 'near'] : [], area = { width: set.width, height: set.height };
      const move = Object.fromEntries(names.map((n) => [n, Motion[snow ? 'snow' : 'rain'](n, area, fall.v, fall.seed, seconds)]));
      const image = Object.fromEntries(names.map((n) => [n, snow ? flakeImage(Fall.FLAKES[n].soft) : streakImage(Fall.LAYERS[n].soft)]));
      const splash = fall?.splash ? Motion.splashes(area, layout.foot, s.placed.height, fall.v, fall.seed, seconds) : null;
      function draw(x, t) {
        const c = view(t), off = slide ? size.width * shift * CameraMove.sway(turn ? 'swing' : slide, t / seconds) : 0;
        const whole = (dx = 0) => x.setTransform(c.z, 0, 0, c.z, c.x + dx * c.z, c.y), photo = () => x.setTransform(c.z * f, 0, 0, c.z * f, c.x + c.z * to.x, c.y + c.z * to.y);
        const grains = (n) => { photo(); (snow ? drawSnow : drawRain)(x, move[n](t), image[n]); };
        x.imageSmoothingQuality = 'high';
        whole(-off); x.drawImage(back, -spare, 0, size.width + spare * 2, size.height);
        if (fall) grains('far');
        if (splash) { photo(); drawSplashes(x, splash(t)); }
        whole(); x.drawImage(doll, 0, 0, size.width, size.height);
        if (fore) { whole(-off); x.drawImage(fore, -spare, 0, size.width + spare * 2, size.height); }
        if (fall) { grains('mid'); grains('near'); }
        x.setTransform(1, 0, 0, 1, 0, 0);
      }
      return { width: size.width, height: size.height, seconds, draw, dispose: free };
    } catch (e) { free(); throw e; }
  }

  // ---- MP4 にする ----

  // この端末で動画を作れるか
  async function supported(size = { width: 1200, height: 1600 }) {
    if (typeof VideoEncoder === 'undefined') return false;
    try { return (await VideoEncoder.isConfigSupported(config(size))).supported; } catch { return false; }
  }
  const config = ({ width, height }) => ({ codec: CODEC, width, height, framerate: FPS, bitrate: BITRATE, avc: { format: 'avc' } });

  // progress(0〜1) が false を返したらやめて null を返す。戻り値：{ blob, frames }
  async function encode(v, progress = () => {}) {
    const c = canvas(v.width, v.height), x = c.getContext('2d', { alpha: false }), n = Math.round(v.seconds * FPS), samples = [];
    let made = null, failed = null, last = -1, stopped = false;
    const e = new VideoEncoder({
      output: (chunk, meta) => {
        if (chunk.timestamp <= last) failed ??= new Error('コマの順番が入れ替わっている'); // 順番を入れ替える形には対応していない
        last = chunk.timestamp;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({ data, key: chunk.type === 'key' });
        if (meta?.decoderConfig?.description) made = meta.decoderConfig;
      },
      error: (err) => { failed ??= err; },
    });
    try {
      e.configure(config(v));
      for (let i = 0; i < n && !failed; i++) {
        v.draw(x, i / FPS);
        const frame = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
        e.encode(frame, { keyFrame: i % FPS === 0 });
        frame.close();
        while (e.encodeQueueSize > 4 && !failed) await new Promise((r) => setTimeout(r, 1));
        if (i % 6 === 0) {
          if (progress(i / n) === false) { stopped = true; break; }
          await new Promise((r) => setTimeout(r)); // 画面に進み具合を出す
        }
      }
      if (stopped) return null;
      if (!failed) await e.flush();
      if (failed) throw failed;
      if (!made || samples.length !== n) throw new Error('動画のデータが足りない');
    } finally {
      if (e.state !== 'closed') e.close();
      c.width = c.height = 0;
    }
    const d = made.description, avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
    return { blob: new Blob([Mp4.mux({ samples, avcC, width: v.width, height: v.height, fps: FPS, color: made.colorSpace })], { type: 'video/mp4' }), frames: n };
  }

  return { FPS, SECONDS, KINDS, AMOUNTS, sizeOf, feetSeen, widen, blocked, missing, supported, open, encode };
})();

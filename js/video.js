// 合成から短い動画（MP4）を作る：止まっている層（背景・ドール・前景・手前のぼけ・飾り）は1回だけ描き、コマごとには、その置き場所と雨・雪だけを変える。
// 画面の部品にも保存場所にも依存しない（Canvas と WebCodecs は使う）。動画には音も撮影情報（日時・位置情報）も入れない。
//   const v = await Video.open(s, { bg, cut, kind, amount, turn, seconds }); const { blob } = await Video.encode(v); v.dispose();
const Video = (() => {
  const FPS = 30, BITRATE = 12e6, CODEC = 'avc1.640028'; // H.264 High、レベル 4.0
  const LONG = 1600, AREA = 1600 * 1200; // 動画の長辺と広さの上限（画素）。レベル 4.0 で扱える広さに収める
  const ENLARGE = 2; // 小さく切り取ったときに、背景の写真を引き伸ばす倍率の上限
  const FINE = 1.5; // 動かすとき、止まっている層を余分に細かく描く倍率。ないと、流すときに細部がコマごとにぼけたり戻ったりする
  const LAYER = 4096; // 止まっている層の長辺の上限
  const GRAIN = 15; // 風合いの粒を変える回数（1秒あたり）。止めたままだと、画面に汚れが付いたように見える
  const FACE = 0.2; // 寄る所：ドールの頭の上から足元までの、上から2割（顔と胸の間）
  const SECONDS = [4, 6, 8, 10];

  // 動き。slide：背景だけを丸ごとずらす（足元が写っているときは、足が地面を滑って見えるので使わない）。
  // deep：背景を奥行きに応じてずらし、足元と同じ距離は止める（js/parallax.js。奥行きの推定が要る）。ほかは、絵全体の写す範囲を動かす
  const KINDS = {
    deepRight: { label: '奥行きのある動き（左から右へ）', deep: 'right' }, deepLeft: { label: '奥行きのある動き（右から左へ）', deep: 'left' },
    slideRight: { label: '背景をずらす（左から右へ）', slide: 'right' }, slideLeft: { label: '背景をずらす（右から左へ）', slide: 'left' },
    in: { label: 'ゆっくり寄る' }, out: { label: 'ゆっくり引く' }, right: { label: '右へ流す' }, left: { label: '左へ流す' },
    up: { label: '下から上へ流す' }, down: { label: '上から下へ流す' }, none: { label: '動かさない（雨・雪だけ）' },
  };
  // 動きの大きさ。slide：背景のずれ（真ん中から片側へ。動画の幅に対する割合）、deep：奥行きのある動きでの、いちばん遠い所のずれ（同じ割合）、zoom：いちばん寄ったときの倍率
  const AMOUNTS = { small: { label: '小さめ', slide: 0.02, deep: 0.015, zoom: 1.1 }, normal: { label: 'ふつう', slide: 0.04, deep: 0.03, zoom: 1.2 }, large: { label: '大きめ', slide: 0.06, deep: 0.05, zoom: 1.35 } };

  const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.round(width), height: Math.round(height) });

  // 動画の大きさ。crop：書き出す範囲（背景の画素）。縦横とも 16 の倍数にする（そうしないと、右端に緑の線が出ることがある）。
  // 戻り値：{ width, height, f（背景の画素 → 動画の画素の倍率）, x, y（ずらす量） }。縦横比の端数の分だけ、範囲の端が切れる
  function sizeOf(crop) {
    const k = Math.min(ENLARGE, LONG / Math.max(crop.width, crop.height), Math.sqrt(AREA / (crop.width * crop.height)));
    const block = (v) => Math.max(16, Math.floor((v * k) / 16 + 0.01) * 16), width = block(crop.width), height = block(crop.height);
    const f = Math.max(width / crop.width, height / crop.height);
    return { width, height, f, x: (width - crop.width * f) / 2, y: (height - crop.height * f) / 2 };
  }

  // 動画の中の、写真と飾りの置き方。戻り値：{ width, height, photo（写真の位置。動画の画素）, size（写真の中の倍率とずらす量。sizeOf と同じ形）,
  // box（書き出す画像での大きさ。js/deco.js の box）, k, ox, oy（書き出す画像の画素 p は、動画の p * k + (ox, oy) に写る） }。
  // 紙を足す枠では、紙ごと 16 の倍数の大きさに収める（枠が切れないように。端数の分は紙が広くなる）
  function frameOf({ set, layout }) {
    const deco = Deco.of(layout), crop = Crop.fit(layout.crop, set), box = Deco.box(Compose.outputSize(crop), deco, Compose.MAX_EDGE), u = box.photo.width / crop.width; // u：背景の画素 → 書き出す画像の画素
    if (!Deco.hasMargin(deco)) {
      const size = sizeOf(crop);
      return { width: size.width, height: size.height, photo: { x: 0, y: 0, width: size.width, height: size.height }, size, box, k: size.f / u, ox: size.x, oy: size.y };
    }
    const { width, height } = sizeOf({ width: box.width / u, height: box.height / u }), k = Math.min(width / box.width, height / box.height);
    const ox = (width - box.width * k) / 2, oy = (height - box.height * k) / 2, p = box.photo;
    const photo = { x: Math.round(p.x * k + ox), y: Math.round(p.y * k + oy), width: Math.round(p.width * k), height: Math.round(p.height * k) };
    const f = Math.max(photo.width / crop.width, photo.height / crop.height);
    return { width, height, photo, size: { width: photo.width, height: photo.height, f, x: (photo.width - crop.width * f) / 2, y: (photo.height - crop.height * f) / 2 }, box, k, ox, oy };
  }

  // 手前のぼけを、遠くの景色と逆へずらす量（片側。動画の画素）。b：前景の置き場所（Front.box を動画の画素にしたもの）、width：写真の幅、shift：景色のずれ。
  // 写真の端の外にはみ出している前景は、画像の切れ目が写真の中に入らない所までにする
  function nearShift(b, width, shift) {
    const half = (Math.abs(Math.cos(b.angle)) * b.width + Math.abs(Math.sin(b.angle)) * b.height) / 2, left = b.cx - half, right = b.cx + half;
    return Math.min(shift, left < 0 ? -left : Infinity, right > width ? right - width : Infinity);
  }

  // 足元が書き出す範囲に写っているか。ドールが窓の内側なら、地面に立っていないので、写っていないのと同じに扱う
  function feetSeen({ set, layout, finish }) {
    if (finish.glass === 'in') return false;
    const c = Crop.fit(layout.crop, set), { x, y } = layout.foot;
    return layout.part !== 'up' && x >= c.x && x <= c.x + c.width && y >= c.y && y <= c.y + c.height;
  }

  // 背景だけを shift（範囲の幅に対する割合）ずつ左右にずらしても写真の端の外が写らないように、背景を広げる倍率（範囲の真ん中を中心に）
  function widen(crop, set, shift) {
    const need = crop.width * (0.5 + shift), middle = crop.x + crop.width / 2;
    return Math.max(1, need / middle, need / (set.width - middle));
  }

  // この動きで作れるか。作れなければその理由。depth は、背景の奥行きを推定すれば作れる
  function blocked(s, kind) {
    if (KINDS[kind].deep) {
      if (!Depth.ready(s.set, s.layout.part)) return 'ground'; // 足元が地面にない構図では、止める距離が決まらない
      return !s.depthMap ? 'depth' : Depth.footValue(s.depthMap, s.layout.foot, s.set) === null ? 'ground' : null;
    }
    if (KINDS[kind].slide && feetSeen(s)) return 'feet';
    return kind === 'none' && !Fall.active(s.finish) ? 'still' : null;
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
    // 作っている間に画面の値が変わっても混ざらないように、写しを使う
    const { set } = s, layout = structuredClone(s.layout), finish = { ...s.finish }, still = { ...s, layout, finish, fronts: [], quick: false }, fronts = (s.fronts ?? []).map((v) => ({ ...v }));
    const { slide, deep } = KINDS[kind], { zoom } = AMOUNTS[amount], shift = slide || deep ? AMOUNTS[amount][slide ? 'slide' : 'deep'] : 0, [ma, mb, mc, md, me, mf] = s.placed.matrix;
    const [bg, cut] = [await Photo.decode(bgBlob), await Photo.decode(cutBlob)];
    const crop = Crop.fit(layout.crop, set), frame = frameOf({ set, layout }), { size, photo: spot } = frame, deco = Deco.of(layout), { f } = size, to = { x: size.x - crop.x * f, y: size.y - crop.y * f }; // 背景の画素 p は、動画の p * f + to に写る
    // wide：ずらしても写真の端の外が写らないように広げる倍率。slide では背景だけ、deep では（足が地面からずれないように）全体を広げる
    const wide = shift ? widen(crop, set, shift) : 1, spare = shift ? Math.ceil(size.width * shift) + 2 : 0; // spare：ずらす分、背景の左右に余分に描く（動画の画素）
    const near = deep ? wide : slide || kind === 'none' ? 1 : zoom, fine = Math.min(kind === 'none' ? 1 : near * FINE, LAYER / Math.max(size.width, size.height));

    // 止まっている層。side：左右の余分、grow：広げる倍率
    const layers = Layers.create({ bg, bgSize: set, cut, cutSize: s.take.cutout, box: s.fullBox, cutScale: Math.min(1, Math.hypot(ma, mb) * f * fine), shadowEdge: Scene.SHADOW_EXPORT }), made = [];
    const pane = Glass.active(finish) ? Glass.pick(finish) : null, inside = pane?.glass === 'in', id = Look.seed(s.take.id);
    let fall = null, warp = null, window_ = null, film = null;
    const layer = (part, side = 0, grow = 1, state = still) => {
      const c = canvas((size.width + side * 2) * fine, size.height * fine), x = c.getContext('2d', { alpha: part !== 'back' });
      if (!x) throw new Error('context');
      made.push(c);
      const cx = size.width / 2, cy = size.height / 2;
      x.setTransform(fine * grow * f, 0, 0, fine * grow * f, fine * (side + cx + (to.x - cx) * grow), fine * (cy + (to.y - cy) * grow));
      fall = layers.paint(x, state, part) ?? fall;
      return c;
    };
    const free = () => { layers.dispose(); warp?.dispose(); window_?.dispose(); film?.dispose(); for (const c of made) c.width = c.height = 0; };
    try {
      const back = layer(inside ? 'outside' : 'back', spare, slide ? wide : 1), doll = layer('doll'), fore = s.foreground && !inside ? layer('fore', spare, slide ? wide : 1) : null;
      // 手前のぼけ。景色をずらす動きでは、カメラに近い物なので、1つずつ、景色と逆へずらす
      const nears = (shift ? fronts.map((v) => [v]) : fronts.length ? [fronts] : []).map((list) => {
        const b = Front.box(list[0], list[0], set);
        return { image: layer('near', spare, 1, { ...still, fronts: list }), by: shift ? nearShift({ cx: b.cx * f + to.x, width: b.width * f, height: b.height * f, angle: b.angle }, size.width, size.width * shift) / (size.width * shift) : 0 };
      });
      // 窓ガラス：景色（ドールも窓の外なら、ドールも）を描いた canvas を、GPU でガラス越しにする
      const outdoors = pane && canvas(size.width, size.height);
      if (pane) {
        made.push(outdoors);
        window_ = VideoFx.glass({ width: size.width, height: size.height, bg: set, v: pane, seed: id + pane.glassSeed * 1013, air: layers.air(), zoom: f });
      }
      if (Look.active(finish)) {
        const p = frame.box.photo, k = frame.k, whole = Deco.hasMargin(deco) ? { x: 0, y: 0, width: frame.box.width, height: frame.box.height } : p; // 紙を足す枠では、紙にもかける
        film = VideoFx.look({
          width: frame.width, height: frame.height, v: Look.pick(finish), scale: 1 / k, x: p.x * k + frame.ox, y: p.y * k + frame.oy, long: Math.max(p.width, p.height),
          frame: { x: whole.x * k + frame.ox, y: whole.y * k + frame.oy, width: whole.width * k, height: whole.height * k },
        });
      }
      layers.dispose();
      // 飾り：枠の紙と、スタンプ・文字。動画の中では動かない
      const paint = async (on, draw) => {
        if (!on) return null;
        const c = canvas(frame.width, frame.height);
        made.push(c);
        await draw(c.getContext('2d'));
        return c;
      };
      const paper = await paint(Deco.hasMargin(deco), (x) => { x.scale(frame.width / frame.box.width, frame.height / frame.box.height); Deco.paper(x, frame.box, deco); });
      const items = await paint(deco.items?.length, async (x) => {
        await Promise.all(Object.values(Deco.FONTS).map((v) => document.fonts.load(`${v.weight} 32px ${v.family}`))).catch(() => {});
        x.setTransform(frame.k, 0, 0, frame.k, frame.ox, frame.oy);
        Deco.items(x, frame.box, deco);
      });
      const inner = paper && canvas(size.width, size.height); // 枠の中の写真。描いてから紙の上に置く
      if (inner) made.push(inner);
      const { top, foot } = layout.marks, face = { x: top.x + (foot.x - top.x) * FACE, y: top.y + (foot.y - top.y) * FACE };
      const focus = { x: (ma * face.x + mc * face.y + me) * f + to.x, y: (mb * face.x + md * face.y + mf) * f + to.y };
      const hold = { z: wide, x: (size.width / 2) * (1 - wide), y: Math.min(size.height, Math.max(0, focus.y)) * (1 - wide) };
      const view = deep ? () => hold : CameraMove.create({ kind: slide ? 'none' : kind, zoom, turn, seconds, size, focus });
      if (deep) {
        const relief = Parallax.relief(s.depthMap, Depth.footValue(s.depthMap, layout.foot, set));
        warp = Parallax.create({ layers: fore ? [back, fore] : [back], relief, size, spare, origin: to, area: { width: set.width * f, height: set.height * f } });
      }
      const snow = fall?.v.fall === 'snow', names = fall ? ['far', 'mid', 'near'] : [], area = { width: set.width, height: set.height };
      const move = Object.fromEntries(names.map((n) => [n, Motion[snow ? 'snow' : 'rain'](n, area, fall.v, fall.seed, seconds)]));
      const image = Object.fromEntries(names.map((n) => [n, snow ? flakeImage(Fall.FLAKES[n].soft) : streakImage(Fall.LAYERS[n].soft)]));
      const splash = fall?.splash ? Motion.splashes(area, layout.foot, s.placed.height, fall.v, fall.seed, seconds) : null;
      function scene(screen, t) {
        const x = pane ? outdoors.getContext('2d', { alpha: false }) : screen;
        const c = view(t), off = shift ? size.width * shift * CameraMove.sway(turn ? 'swing' : slide || deep, t / seconds) : 0;
        const whole = (dx = 0, y = x) => y.setTransform(c.z, 0, 0, c.z, c.x + dx * c.z, c.y), photo = () => x.setTransform(c.z * f, 0, 0, c.z * f, c.x + c.z * to.x, c.y + c.z * to.y);
        const grains = (n) => { photo(); (snow ? drawSnow : drawRain)(x, move[n](t), image[n]); };
        x.imageSmoothingQuality = 'high';
        // 背景と前景。奥行きのある動きでは、同じずらし方をする（前景は背景の写真の一部なので、離れて見えないように）
        const scenery = (image, i) => {
          if (warp) { x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(warp.draw(i, off, c), 0, 0); } else { whole(-off); x.drawImage(image, -spare, 0, size.width + spare * 2, size.height); }
        };
        scenery(back, 0);
        if (fall) grains('far');
        if (splash) { photo(); drawSplashes(x, splash(t)); }
        if (!inside) { whole(); x.drawImage(doll, 0, 0, size.width, size.height); }
        if (fore) scenery(fore, 1);
        if (fall) { grains('mid'); grains('near'); }
        x.setTransform(1, 0, 0, 1, 0, 0);
        if (pane) {
          // 窓の内側にいるドールとは、ガラスも一緒に動く。ドールも窓の外なら、ガラスは画面に止まっていて、その向こうが動く
          const g = inside ? { z: c.z * f, x: c.x + c.z * to.x, y: c.y + c.z * to.y } : { z: f, x: to.x, y: to.y };
          screen.imageSmoothingQuality = 'high';
          screen.drawImage(window_.draw(outdoors, g), 0, 0);
          if (inside) { whole(0, screen); screen.drawImage(doll, 0, 0, size.width, size.height); }
        }
        for (const { image: near, by } of nears) { whole(off * by, screen); screen.drawImage(near, -spare, 0, size.width + spare * 2, size.height); }
        screen.setTransform(1, 0, 0, 1, 0, 0);
      }
      function draw(x, t) {
        scene(inner ? inner.getContext('2d') : x, t);
        if (inner) { x.drawImage(paper, 0, 0); x.drawImage(inner, spot.x, spot.y); }
        if (film) x.drawImage(film.draw(x.canvas, id + Math.floor(t * GRAIN + 1e-6) * 7919), 0, 0); // 最初のコマの粒は静止画と同じ
        if (items) x.drawImage(items, 0, 0);
      }
      return { width: frame.width, height: frame.height, seconds, draw, dispose: free };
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

  return { FPS, SECONDS, KINDS, AMOUNTS, sizeOf, frameOf, nearShift, feetSeen, widen, blocked, supported, open, encode };
})();

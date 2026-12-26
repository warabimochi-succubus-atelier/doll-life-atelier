// 合成の1枚：撮影セット・ドール写真・写真のデータから、描くのに使う値（状態）を作り、置いて、描く。
// 画面の部品（id のある要素）にも保存場所（Store）にも依存しない。合成の画面（pc/compose-view.js）はこれを使う。Canvas は使うので、ブラウザ（Electron）で動かす
//   const s = await Scene.open({ set, take, doll, bg, cut, depth }); Scene.place(s); const { blob } = await Scene.render(s, { bg, cut });
const Scene = (() => {
  const PREVIEW = 2048; // 画面に描くための画像の長辺（画素）。書き出しには元の画像を使う
  const CUT = 1280; // 見本でドールの仕上げを処理するときの、切り抜きの長辺の上限（画素）
  const SHADOW = 384, SHADOW_EXPORT = 1280; // 影を計算する大きさ（見本と書き出し）
  const SCAN = 1024; // 切り抜きの印を決めるときに調べる画像の長辺（画素）

  // マスクと奥行きに付ける番号。中身が変わるたびに新しくし、描き直すかを決める（消して作り直しても重ならない）
  let version = 0;
  const stamp = (m) => Object.assign(m, { version: ++version });
  const withVersion = (m) => (m ? stamp({ ...m }) : null);
  // 描くのに使う、1枚だけのマスクの写し（塗った所がなければ null）。なぞる間は写さず、指を離したときに描き直す（毎回描き直すと重いため）
  const snapshot = (m) => (Mask.painted(m) ? stamp({ width: m.width, height: m.height, data: m.data.slice() }) : null);

  // ---- 状態を作る ----

  // set・take・doll：保存してある形（js/store.js）。bg・cut：背景と切り抜きの写真（Blob）。depth：背景の奥行き（なければ null）。
  // 切り抜きにドールが写っていなければ null
  async function open({ set, take, doll = null, bg: bgBlob, cut: cutBlob, depth = null }) {
    const bg = Photo.reduce(await Photo.decode(bgBlob), PREVIEW);
    const img = await Photo.decode(cutBlob), pixels = scanPixels(img), full = scan(pixels, take.cutout);
    if (!full) return null;
    const eraseMask = Mask.restoreSingle(take.erase, take.cutout), erase = snapshot(eraseMask);
    const sharpMask = Mask.restoreSingle(take.sharp, set);
    const marks = (erase && scan(pixels, take.cutout, erase)) || full;
    const layout = { ...Compose.initial(set), ...(take.layout ? {} : Life.start(doll, set)), ...take.layout }, colors = await loadColors(set, take), depthMap = withVersion(depth);
    layout.marks ??= { top: marks.top, foot: marks.foot };
    const { box: cutBox, sides } = marks;
    // まだ決めていなければ（前の版で保存した置き方も）、切り抜きの下端が切れているかどうかで決める
    if (!take.layout?.part && sides.bottom) startPart({ set, take, doll, layout, box: cutBox, sides }, 'up');
    const cut = Photo.reduce(img, PREVIEW);
    const layers = Layers.create({ bg, bgSize: set, cut, cutSize: take.cutout, box: full.box, cutScale: Math.min(1, CUT / Math.max(take.cutout.width, take.cutout.height)), shadowEdge: SHADOW });
    const pane = withVersion(Pane.restore(take.window, set));
    return {
      set, take, doll, layout, depthMap, auto: marks, box: cutBox, sides, fullBox: full.box, pixels, eraseMask, erase, sharpMask, sharp: snapshot(sharpMask), bg, cut, layers, foreground: withVersion(Mask.restore(take.foreground, set)), window: pane,
      fronts: await loadFronts(take),
      // 前の版で保存した仕上げは見た目を変えない：blurDepth がなければ背景を一様にぼかし、shadowSource がなければ太陽の向きから作る影（初めの値から引き継がない）
      colors, finish: { ...initialFinish({ set, take, colors, depthMap, window: pane }, layout), ...take.finish, ...(take.finish ? { blurDepth: Boolean(take.finish.blurDepth), shadowSource: take.finish.shadowSource ?? 'pseudo', ...Fall.pick(take.finish) } : {}) }, plate: await loadPlate(take),
    };
  }

  // 使い終わった状態の、画像のメモリを返す
  function close(s) {
    s.layers.dispose();
    for (const c of [s.bg, s.cut]) c.width = c.height = 0;
  }

  // 写っている範囲を決める。全身とアップでは置く場所が違うので、位置・大きさ・向きを初めに戻す
  function startPart(s, part) {
    Object.assign(s.layout, { part, factor: 1, rotation: 0, auto: true, flip: false });
    s.layout.foot = part === 'up' ? Compose.upFoot({ ...s, cut: s.sides }) : Compose.initial(s.set).foot;
  }

  // 切り抜きの印を調べるための、縮小した切り抜きの画素
  function scanPixels(img) {
    const c = Photo.reduce(img, SCAN), { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height), r = { data, width: c.width, height: c.height };
    c.width = c.height = 0;
    return r;
  }

  // 切り抜きの印・枠と、切れている辺を、切り抜きの画素で返す。erase（消しマスク）があれば、消したあとの切り抜きで決める
  function scan(px, { width, height }, erase = null) {
    let { data } = px;
    if (erase) { data = data.slice(); Mask.applyErase(data, px.width, px.height, erase); }
    const m = Compose.findMarks(data, px.width, px.height), sides = m && Compose.findCut(data, px.width, px.height, m.box);
    const kx = width / px.width, ky = height / px.height;
    if (!m) return null;
    const point = (p) => ({ x: p.x * kx, y: p.y * ky });
    return { sides, top: point(m.top), foot: point(m.foot), box: { left: m.box.left * kx, right: m.box.right * kx, top: m.box.top * ky, bottom: m.box.bottom * ky } };
  }

  // 保存してある前景の画像を読む。読めない画像は飛ばす
  async function loadFronts(take) {
    const list = await Promise.all((take.fronts ?? []).map(async (f) => {
      try { return { ...f, img: await Photo.decode(f.image) }; } catch (e) { console.error(e); return null; }
    }));
    return list.filter(Boolean);
  }

  async function loadPlate(take) {
    if (!take.plate) return null;
    try { return { ...take.plate, img: await Photo.decode(take.plate.image) }; } catch (e) { console.error(e); return null; }
  }

  // 仕上げの初めの値。実写の影があれば、それを撮ったときの濃さで使う。距離に応じてぼかせるなら、背景のぼかしを 50 から始める
  // s は { set, take, colors, depthMap, window }。窓の中に置くときは、部屋の中の影から始める（Pane.finish）。奥行きの推定があれば、背景の倍率や傾きが分からなくても距離に応じてぼかせる
  const initialFinish = (s, layout) => ({ ...Finish.initial(s.set, tintOf(s, layout), Finish.depthReady(s.set, layout.part) || Boolean(s.depthMap && Depth.ready(s.set, layout.part))), ...(inWindow(s) ? Pane.finish(s.window) : {}), ...(s.take.plate ? { shadowSource: 'real', shadow: 100 } : {}) });

  // 窓の中に置くか（選んだ所があるか）
  const inWindow = (s) => Mask.painted(s.window);

  // 明るさと色温度の初めの値。背景とドール写真の両方で測った色の基準があればそれから、なければ明るさは天候メモの値にし、
  // 色温度を背景の光とドール写真の布の色から推し量る。
  // どちらもできなければ null（天候メモの値を使う）。夜の背景は人工の光で、室内の背景は壁や床の色が光の色より強く出て、推し量れないので、推し量らない。
  // ドール写真で白い服を測ってあれば、色温度はそれで決める（両方の色の基準があるときは、そちらを優先する）。明るさはそのまま
  function tintOf({ set, take, colors }, layout) {
    const base = Tint.suggest(set.tint?.color, take.tint?.color) ?? (['夜', '室内'].includes(set.weather) ? null : guessOf(set, colors, layout));
    if (!take.white || set.weather === '夜' || (base && !base.guessed)) return base;
    const light = set.tint?.color ?? sceneOf(colors, layout);
    const brightness = base ? base.brightness : Finish.initial(set).brightness;
    const warmth = Tint.white(take.white.color, light, brightness, Boolean(set.tint));
    return warmth === null ? base : { brightness, warmth, limited: false, guessed: Boolean(base), white: true };
  }
  const COLOR_SIZE = 128; // 推し量るのに使う縮小画像の大きさ（縦横。平均を取るだけなので小さくてよい）

  // 背景の画素と、ドール写真の布の色（グリーンバックの布や、色の強い布なら null）。縮小画像から測る
  async function loadColors(set, take) {
    try {
      const [bg, doll] = await Promise.all([Photo.decode(set.thumb), Photo.decode(take.thumb)]);
      const home = take.cutout?.key ? null : Tint.cloth(await Photo.pixels(doll, COLOR_SIZE), COLOR_SIZE, COLOR_SIZE);
      return { bg: await Photo.pixels(bg, COLOR_SIZE), home, sx: COLOR_SIZE / set.width, sy: COLOR_SIZE / set.height };
    } catch (e) { console.error(e); return null; }
  }

  // 全身では足元の辺りの光を使う。アップでは背景全体
  function sceneOf(colors, layout) {
    if (!colors) return null;
    const foot = layout.part === 'up' ? null : { x: layout.foot.x * colors.sx, y: layout.foot.y * colors.sy };
    return Tint.scene(colors.bg, COLOR_SIZE, COLOR_SIZE, foot);
  }
  const guessOf = (set, colors, layout) => (colors?.home ? Tint.guess(sceneOf(colors, layout), colors.home, Finish.initial(set).brightness) : null);

  // ---- 置く・描く ----

  // 置き方（s.layout）から、置いた大きさと変換を決めて s.placed に入れる
  function place(s) {
    const p = Compose.place(s);
    s.placed = p;
    if (s.layout.auto && p.computed) s.layout.base = p.computed; // 連動を外したときや計算できない位置に動かしたときに、大きさが急に変わらないように
    if (s.window) {
      s.light = Pane.face(p.matrix, s.layout.marks);
      s.reflect = s.window.reflect ?? (s.colors ? Pane.reflection({ data: s.colors.bg, width: COLOR_SIZE, height: COLOR_SIZE }, s.window, s.set, s.light) : 50);
    }
    return p;
  }

  // Canvas に風合いをかける。photo は写真の位置（Canvas の画素。粒の位置の基準）、scale は Canvas の1画素に当たる書き出す画像の画素、
  // long は書き出す写真の長辺。周辺の暗さは写真の中心と隅で決める
  function lookOn(x, { finish, take }, photo, scale, long) {
    const c = x.canvas;
    if (!Look.active(finish)) return;
    const left = Math.max(0, Math.floor(photo.x)), top = Math.max(0, Math.floor(photo.y)), w = Math.min(c.width, Math.ceil(photo.x + photo.width)) - left, h = Math.min(c.height, Math.ceil(photo.y + photo.height)) - top;
    if (w <= 0 || h <= 0) return;
    const image = x.getImageData(left, top, w, h);
    Look.apply(image.data, w, h, finish, {
      seed: Look.seed(take.id), scale, x: photo.x - left, y: photo.y - top, long,
      frame: { x: photo.x - left, y: photo.y - top, width: photo.width, height: photo.height },
    });
    x.putImageData(image, left, top);
  }

  // 書き出す画像の大きさ
  const box = (s) => Compose.outputSize(Crop.fit(s.layout.crop, s.set));

  // 書き出す画像のうち、スタンプと文字の下（写真・風合い）を描く。このあと Deco.items を重ねる（風合いをかけず、くっきり残す）。x は、書き出す画像の画素で描けるように変換したコンテキスト。
  // device：Canvas の1画素に当たる書き出す画像の画素と、その変換（風合いを Canvas の画素でかけるため）
  function compose(x, s, layers, b, device) {
    const crop = Crop.fit(s.layout.crop, s.set);
    x.save();
    x.beginPath();
    x.rect(0, 0, b.width, b.height);
    x.clip();
    // 切り取る範囲だけを描く（計算は切り取る前の写真の画素のまま）
    x.scale(b.width / crop.width, b.height / crop.height);
    x.translate(-crop.x, -crop.y);
    layers.paint(x, s);
    x.restore();
    const { k, ox, oy } = device;
    lookOn(x, s, { x: ox, y: oy, width: b.width * k, height: b.height * k }, 1 / k, Math.max(b.width, b.height));
  }

  // 見本：背景の area（背景の画素）の範囲を、canvas いっぱいに描く。s は状態の写し（置き方を変えたもの）でよい。風合いとスタンプ・文字は付けない
  function sample(s, canvas, area) {
    place(s);
    const x = canvas.getContext('2d');
    x.setTransform(canvas.width / area.width, 0, 0, canvas.height / area.height, (-area.x * canvas.width) / area.width, (-area.y * canvas.height) / area.height);
    s.layers.paint(x, s);
  }

  // 1枚の画像にする。bg・cut：背景と切り抜きの元の写真（Blob。見本用に縮めたものは使わない）。
  // long：画像の長辺（画素）。書き出す大きさより小さくしたいときだけ指定する。戻り値：{ blob, width, height }
  async function render(s, { bg: bgBlob, cut: cutBlob, type = 'image/jpeg', quality = 0.92, long = Infinity }) {
    const crop = Crop.fit(s.layout.crop, s.set), b = box(s), k = Math.min(1, long / Math.max(b.width, b.height));
    const size = { width: Math.round(b.width * k), height: Math.round(b.height * k) }, c = Object.assign(document.createElement('canvas'), size);
    let layers = null;
    try {
      const x = c.getContext('2d');
      if (!x) throw new Error('context');
      const [bg, cut] = [await Photo.decode(bgBlob), await Photo.decode(cutBlob)];
      await Promise.all(Object.values(Deco.FONTS).map((f) => document.fonts.load(`${f.weight} 32px ${f.family}`))).catch(() => {});
      // 切り抜きは、書き出す画像の中での大きさまで縮めてから処理する
      const [ma, mb] = s.placed.matrix, cutScale = Math.min(1, Math.hypot(ma, mb) * (b.width / crop.width) * k);
      layers = Layers.create({ bg, bgSize: s.set, cut, cutSize: s.take.cutout, box: s.fullBox, cutScale, shadowEdge: SHADOW_EXPORT });
      if (k < 1) x.setTransform(k, 0, 0, k, 0, 0);
      compose(x, s, layers, b, { k, ox: 0, oy: 0 });
      Deco.items(x, b, Deco.of(s.layout));
      // Canvas から作る画像には、元の写真の撮影情報（位置情報など）は入らない
      const blob = await new Promise((resolve) => c.toBlob(resolve, type, quality));
      if (!blob || blob.type !== type) throw new Error('toBlob');
      return { blob, ...size };
    } finally {
      layers?.dispose();
      c.width = c.height = 0;
    }
  }

  return { SHADOW_EXPORT, stamp, withVersion, snapshot, open, close, startPart, scan, initialFinish, tintOf, place, box, lookOn, compose, sample, render };
})();

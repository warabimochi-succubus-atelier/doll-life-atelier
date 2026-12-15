// 写真に線を引いて、足りない値（カメラの傾き・太陽の向き）とカメラの高さを求める画面
const LineView = (() => {
  const $ = (s) => document.querySelector(s);
  const PREVIEW = 2048; // 画面に描く画像の長辺（画素）
  const LOUPE = 120, LOUPE_ZOOM = 3; // 拡大表示の大きさ（画面の px）と倍率

  // 線の種類。start は初めの位置（写真の幅・高さに対する割合）、labels は点の名前
  const KINDS = {
    horizon: { start: [[0.1, 0.45], [0.9, 0.45]], labels: [], text: '海や湖の水平線、または遠くまで平らな地面の果てに、線を重ねてください。山の稜線は水平線ではないので使えません。' },
    vertical: { start: [[0.2, 0.2], [0.2, 0.7], [0.8, 0.2], [0.8, 0.7]], labels: [], text: '電柱や建物の角など、実際にまっすぐ立っている物に、2本の線を1本ずつ重ねてください。左右に離れ、線が長いほど正確です。水平線が見える写真では、水平線のほうが正確に求められます。' },
    shadow: { start: [[0.4, 0.65], [0.6, 0.75]], labels: ['根元', '先'], text: '平らな地面に伸びる影に沿って、「根元」を物が地面に接している所、「先」を影の先のほうに合わせてください。' },
    road: { start: [[0.15, 0.9], [0.4, 0.55], [0.85, 0.9], [0.6, 0.55]], labels: [], text: 'まっすぐな道の両端や側溝など、実際には平行で、奥へ伸びる地面の線に、2本の線を1本ずつ重ねてください。ドールを置きたい場所の近くの線ほど、その場所の坂に合います。' },
    ground: { start: [[0.4, 0.75], [0.6, 0.75]], labels: ['端', '端'], text: '地面の上にある物の、両端に点を合わせてください。ドールを置きたい場所の近くにある物ほど、大きさが正確になります。' },
    upright: { start: [[0.5, 0.8], [0.5, 0.65]], labels: ['地面', '上'], text: '「地面」を物が地面に接している所、「上」をその真上の、高さの分かる所に合わせてください。' },
    // 基準にする物の置き方（js/marker.js の POSES と同じ順）。edges は角を結ぶ線
    box: { start: [[0.42, 0.7], [0.58, 0.7], [0.6, 0.76], [0.4, 0.76], [0.4, 0.8], [0.6, 0.8]], labels: ['奥左', '奥右', '手前右', '手前左', '左下', '右下'], edges: Marker.POSES.box.edges, text: '箱の上の面の4つの角（奥左・奥右・手前右・手前左）と、手前の面の下の2つの角（左下・右下）に、点を合わせてください。点を押さえると、その点の名前と拡大が出ます。' },
    lying: { start: [[0.42, 0.72], [0.58, 0.72], [0.6, 0.78], [0.4, 0.78]], labels: ['奥左', '奥右', '手前右', '手前左'], edges: Marker.POSES.lying.edges, text: '地面に寝かせた物の4つの角に、点を合わせてください。点を押さえると、その点の名前と拡大が出ます。' },
    standing: { start: [[0.42, 0.8], [0.58, 0.8], [0.58, 0.7], [0.42, 0.7]], labels: ['左下', '右下', '右上', '左上'], edges: Marker.POSES.standing.edges, text: 'カメラに向けて立てた物の4つの角（下の2つは地面に接している所）に、点を合わせてください。点を押さえると、その点の名前と拡大が出ます。' },
    // 色だけの基準：測る面の4つの角
    patch: { start: [[0.44, 0.7], [0.56, 0.7], [0.56, 0.78], [0.44, 0.78]], labels: ['左上', '右上', '右下', '左下'], edges: [[0, 1], [1, 2], [2, 3], [3, 0]], text: '色の基準の面の4つの角に、点を合わせてください。点を押さえると、その点の名前と拡大が出ます。' },
  };
  // 色を測る面（点の番号）。箱は手前の面（カメラに向いた面）
  const FACES = { box: [3, 2, 5, 4], lying: [0, 1, 2, 3], standing: [0, 1, 2, 3], patch: [0, 1, 2, 3] };
  const COLOR_REASONS = {
    small: '面が小さく写っているため、色を測れません。物の近くで撮ってください。',
    blown: '色の基準が白く飛んでいるため、色は測れません。',
    dark: '色の基準が暗すぎるため、色は測れません。',
    uneven: '色の基準の面に、日なたと日陰（または光のむら）がまたがっているため、色は測れません。',
  };
  const MODES = {
    tilt: { title: 'カメラの傾きを線で求める', needs: ['f'] },
    sun: { title: '太陽の向きを影で求める', needs: ['f', 'pitch'] },
    slope: { title: '地面の坂を道の線で求める', needs: ['f', 'pitch'] },
    height: { title: 'カメラの高さを求める', needs: ['f', 'pitch'] },
    marker: { title: '登録した物の角からカメラの高さを求める', needs: ['f', 'pitch'] },
    home: { title: '家のドール写真で物の角を合わせる', needs: ['f', 'pitch'] }, // id はドール写真
  };
  const marking = (mode) => mode === 'marker' || mode === 'home'; // 基準にする物の角を合わせる画面
  const REASONS = {
    short: '線が短すぎます。2つの点をもっと離してください。',
    near: '2本の線が近すぎます。左右にもっと離れた物を選んでください。',
    odd: '傾きが大きすぎます。線の合わせ方を確かめてください。',
    horizon: '点が地平線より上にあります。地面の上に合わせてください。',
    order: '「上」の点を、「地面」の点より上に置いてください。',
    aside: '線が横に伸びすぎています。奥へ伸びる道の線を選んでください。',
    steep: '坂が急すぎます。2本とも、地面の上の平行な線に合っているかを確かめてください。',
    range: 'カメラの高さが 1〜500cm に収まりません。点の位置と大きさを確かめてください。',
    fit: '角の位置と、登録した物の大きさが合いません。点がそれぞれの角に合っているか、置き方と登録した大きさを確かめてください。',
    noref: '基準にする物を登録してください。',
  };

  let opening = 0; // 読み込みの途中で別の画面に移ったときに、古い結果を捨てるための番号
  let now = null; // { set, mode, bg（画面用の Canvas）, kind, points（種類ごとの点）, result }
  let held = null, last = null; // 動かしている点の番号と、前回の指の動き
  let frame = 0;

  // from：合成の画面から開いたときの、ドール写真の id。終わったらそこへ戻る
  async function show(id, mode, from) {
    leave();
    const ticket = opening;
    for (const e of ['#line-body', '#line-missing', '#line-needs']) $(e).hidden = true;
    const home = mode === 'home';
    $('#line-back').href = from ? `#compose/${from}` : home ? `#take/${id}` : `#set/${id}`;
    $('#line-back').textContent = from ? '‹ 合成' : home ? '‹ ドール写真' : '‹ 撮影セット';
    // 家の画面では、写真はドール写真（元の写真の縮小版）。現地の撮影セットは、前に使った物を選ぶためにだけ読む
    let set, bg, refs = [], field = null;
    try {
      const [s, list] = await Promise.all([home ? Store.take(id) : Store.set(id), Store.refs().catch(() => [])]);
      field = home && s ? await Store.set(s.setId) : null;
      const blob = !s ? null : home ? s.preview : await Store.photo(id);
      if (s && blob && MODES[mode]) { set = s; bg = Photo.reduce(await Photo.decode(blob), PREVIEW); refs = list; }
    } catch (e) { console.error(e); }
    if (ticket !== opening) { if (bg) bg.width = bg.height = 0; return; }
    if (!set || !bg) { $('#line-missing').hidden = false; return; }
    const r = Shot.resolve(set), { title, needs } = MODES[mode];
    $('#line-title').textContent = title;
    const lacking = needs.filter((k) => r[k] === null);
    if (lacking.length) {
      $('#line-needs').textContent = home ? 'このドール写真には撮影情報（倍率・傾き）が残っていないため、測れません。標準カメラで撮った元の写真を使ってください。' : `先に、撮影セットで${lacking.map((k) => ({ f: 'カメラの倍率', pitch: 'カメラの上下の傾き' })[k]).join('と')}を補ってください。`;
      $('#line-needs').hidden = false;
      return;
    }
    // 大きさの基準にする物：箱と長方形は角から、細長い物は「大きさの分かる物」の一覧から使う。色の基準にする物も、角を合わせる画面に並べる
    const usable = refs.filter((x) => x.roles?.size), markers = refs.filter((x) => (x.roles?.size || x.roles?.color) && x.shape !== 'stick');
    const objects = [...usable.filter((x) => x.shape === 'stick').map((x) => ({ id: `ref:${x.id}`, label: `${x.name}（${x.dims[0]}cm）`, kind: 'ground', size: x.dims[0] })), ...Lines.OBJECTS];
    const known = (m) => (m && markers.find((x) => x.id === m.refId) ? m : null);
    const marked = marking(mode) ? known(set.marker) ?? known(set.tint) : null; // 前に合わせた角
    const first = home ? known(field?.marker) ?? known(field?.tint) : null;
    const used = marked ?? (first ? { refId: first.refId, pose: first.pose } : null); // 家では、現地で使った物から始める
    const saved = mode === 'tilt' ? set.manual.tiltLine : mode === 'sun' && set.manual.shadowLine ? { kind: 'shadow', points: set.manual.shadowLine }
      : marked ? { kind: marked.pose, points: marked.points } : null;
    now = { set, mode, bg, markers, objects, back: from ? `compose/${from}` : home ? `take/${id}` : `set/${id}`, view: { width: set.width, height: set.height, ...r }, points: {}, kind: saved?.kind ?? { tilt: 'horizon', sun: 'shadow', slope: 'road', height: 'ground', marker: 'box' }[mode] };
    if (saved) now.points[saved.kind] = saved.points;
    now.zoom = null;
    if (home) now.view.slope = null; // 家の床や机は平らとみなす
    $('#line-zoom').hidden = !marking(mode);
    $('#line-zoom').textContent = '物の周りを拡大する';
    $('#line-kind-field').hidden = mode !== 'tilt';
    $('#line-kind').value = mode === 'tilt' ? now.kind : 'horizon';
    $('#line-object-field').hidden = mode !== 'height';
    $('#line-object').replaceChildren(...objects.map((o) => Object.assign(document.createElement('option'), { value: o.id, textContent: o.label })));
    $('#line-object').value = objects[0].id;
    $('#line-ref-field').hidden = !marking(mode);
    $('#line-ref').replaceChildren(...markers.map((x) => Object.assign(document.createElement('option'), { value: x.id, textContent: `${x.name}（${Marker.sizeText(x)}）` })));
    $('#line-ref').hidden = !markers.length;
    $('#line-no-ref').hidden = !marking(mode) || markers.length > 0;
    if (markers.length) $('#line-ref').value = used?.refId ?? markers[0].id;
    chooseRef(marked?.pose ?? used?.pose);
    $('#line-size').value = '';
    $('#line-clear').hidden = mode === 'slope' ? !r.slope : marking(mode) || !saved;
    $('#line-clear').textContent = mode === 'slope' ? '平らに戻す' : '引いた線を消す';
    $('#line-error').hidden = true;
    $('#line-stage').style.setProperty('--ratio', set.width / set.height);
    chooseObject();
    $('#line-body').hidden = false;
    update();
  }

  function leave() {
    opening++;
    if (now) now.bg.width = now.bg.height = 0; // iPhone の Safari が Canvas のメモリを早く返すように
    now = held = null;
    cancelAnimationFrame(frame);
    frame = 0;
  }

  const object = () => now.objects.find((o) => o.id === $('#line-object').value);
  const ref = () => now.markers.find((x) => x.id === $('#line-ref').value) ?? null;

  // 基準にする物を選んだとき：形に合う置き方を並べる（箱は1つだけなので出さない）
  function chooseRef(pose) {
    const item = ref(), poses = !item ? [] : item.roles?.size ? Marker.posesOf(item.shape) : ['patch']; // 色だけの物は、面の4つの角だけを合わせる
    $('#line-pose').replaceChildren(...poses.map((p) => Object.assign(document.createElement('option'), { value: p, textContent: Marker.POSES[p]?.label ?? '面の4つの角' })));
    $('#line-pose-field').hidden = !marking(now.mode) || poses.length < 2;
    if (!poses.length) return;
    $('#line-pose').value = poses.includes(pose) ? pose : poses[0];
    if (marking(now.mode)) now.kind = $('#line-pose').value;
    // 色だけの物では、カメラの高さは求めない
    if (now.mode === 'marker') $('#line-title').textContent = item.roles?.size ? MODES.marker.title : '登録した物の角から色の基準を測る';
  }
  function chooseObject() {
    if (now.mode === 'height') now.kind = object().kind;
    $('#line-size-field').hidden = now.mode !== 'height' || object().size !== null;
    $('#line-size-error').hidden = true;
  }

  const points = () => (now.points[now.kind] ??= KINDS[now.kind].start.map(([x, y]) => ({ x: x * now.set.width, y: y * now.set.height })));

  function compute() {
    const { mode, kind, view } = now;
    if (mode === 'tilt') return Lines.tilt({ kind, points: points() }, view);
    if (mode === 'sun') return Lines.sun(points(), view);
    if (mode === 'slope') return Lines.slope(points(), view);
    if (marking(mode)) {
      const item = ref();
      if (!item) return { ok: false, reason: 'noref' };
      const color = item.roles?.color ? measureColor() : null;
      if (!item.roles?.size) return color.ok ? { ok: true, color } : { ok: false, reason: 'color', color };
      return { ...Marker.measure({ pose: kind, size: item.dims, points: points() }, view, Shot.CAMERA_HEIGHT_RANGE), color };
    }
    const size = object().size ?? Shot.parseNumber($('#line-size').value, Lines.SIZE_RANGE);
    return size === null ? { ok: false, reason: 'size' } : Lines.cameraHeight({ kind, points: points(), size }, view, Shot.CAMERA_HEIGHT_RANGE);
  }

  // 色の基準の面の色を、画面用の写真（縮小したもの）から測る
  const face = () => FACES[now.kind].map((i) => points()[i]);
  function measureColor() {
    const { bg, set } = now, k = bg.width / set.width, ps = face().map((p) => ({ x: p.x * k, y: p.y * k }));
    const x0 = Math.max(0, Math.floor(Math.min(...ps.map((p) => p.x)))), y0 = Math.max(0, Math.floor(Math.min(...ps.map((p) => p.y))));
    const x1 = Math.min(bg.width, Math.ceil(Math.max(...ps.map((p) => p.x)))), y1 = Math.min(bg.height, Math.ceil(Math.max(...ps.map((p) => p.y))));
    if (x1 - x0 < 2 || y1 - y0 < 2) return { ok: false, reason: 'small' };
    const key = ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    if (now.colorCache?.key !== key) {
      const data = bg.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, x1 - x0, y1 - y0).data;
      now.colorCache = { key, value: Tint.sample(data, x1 - x0, y1 - y0, ps.map((p) => ({ x: p.x - x0, y: p.y - y0 }))) };
    }
    return now.colorCache.value;
  }

  function update() {
    const r = now.result = compute();
    $('#line-text').textContent = KINDS[now.kind].text;
    $('#line-result').textContent = !r.ok ? (r.reason === 'size' ? '大きさを入力してください。' : r.reason === 'color' ? COLOR_REASONS[r.color.reason] : REASONS[r.reason])
      : r.color && !r.reason && !r.height ? '色の基準の色を測りました。点の内側の点線で囲んだ所を測っています。'
      : now.mode === 'tilt' ? `上下：${Shot.pitchText(r.pitch)}、左右：${Shot.rollText(r.roll)}`
        : now.mode === 'slope' ? `地面は${Shot.slopeText(r.angle)}${Math.abs(r.angle) < 1.5 ? '（ほぼ平ら。誤差の範囲です）' : ''}`
        : now.mode === 'sun' ? `太陽の光は${Shot.sunText(r.direction)}`
        : marking(now.mode) ? markerText(r) : `カメラの高さは約 ${r.height} cm`;
    $('#line-result').classList.toggle('warn', !r.ok);
    $('#line-use').disabled = !r.ok;
    frame ||= requestAnimationFrame(() => { frame = 0; if (now) draw(); });
  }

  // 角から求めた結果の文。坂を決められないときは、今の坂のまま求めている
  function markerText(r) {
    const color = !r.color ? '' : r.color.ok ? '色の基準の色も測りました（点線で囲んだ所）。' : COLOR_REASONS[r.color.reason];
    return sizeText(r) + color;
  }
  function sizeText(r) {
    const spread = r.spread ? `（±${Math.max(0.1, Math.round(r.spread * 10) / 10)}cm くらい）` : '';
    const check = '細い線は、求めた値で描き直した物の形です。点の位置と重なっているかを確かめてください。';
    if (now.mode === 'home') return `家のカメラの高さは約 ${r.height} cm${spread}、物までは約 ${(r.distance / 100).toFixed(1)}m です。${check}`;
    const now0 = Shot.resolve(now.set).slope;
    const slope = r.slope ? `地面は${Shot.slopeText(r.slope.angle)}${Math.abs(r.slope.angle) < 1.5 ? '（ほぼ平ら）' : ''}。`
      : now.kind === 'standing' ? `立てた物からは坂を求められないため、今の坂（${now0 ? Shot.slopeText(now0.angle) : '平ら'}）のまま求めました。`
        : `この写真からは坂をはっきり決められないため、今の坂（${now0 ? Shot.slopeText(now0.angle) : '平ら'}）のまま求めました。`;
    return `カメラの高さは約 ${r.height} cm${spread}。${slope}${check}`;
  }

  // ---- 描画 ----

  // 写真と線を描く。x の単位は画面の px、k は写真の1画素の大きさ、o は画面の左上に来る写真の位置（拡大したとき）
  function scene(x, k, o = { x: 0, y: 0 }) {
    const { set, bg, result, mode, view } = now, at = (p) => ({ x: (p.x - o.x) * k, y: (p.y - o.y) * k }), ps = points().map(at);
    x.drawImage(bg, -o.x * k, -o.y * k, set.width * k, set.height * k);
    // 道の線を奥へ伸ばして、交わる所まで見せる
    if (mode === 'slope' && result.ok) {
      const a = result.direction * Math.PI / 180, far = Camera.project({ right: Math.sin(a), forward: Math.cos(a), down: -Math.tan(result.angle * Math.PI / 180) }, view);
      if (far) for (const i of [0, 2]) Pad.stroke(x, 1, () => { x.moveTo(ps[i].x, ps[i].y); x.lineTo(at(far).x, at(far).y); });
    }
    // 縦の線から求めた水平線。写真と見比べられるように出す
    if (mode === 'tilt' && now.kind === 'vertical' && result.ok) {
      const line = Camera.horizon({ ...view, pitch: result.pitch, roll: result.roll });
      if (line) Pad.stroke(x, 1, () => { x.moveTo(at(line[0]).x, at(line[0]).y); x.lineTo(at(line[1]).x, at(line[1]).y); });
    }
    const edges = KINDS[now.kind].edges;
    // 角から求めた値で、物の形を描き直す（合っていれば点の位置に重なる）
    if (marking(mode) && result.ok && result.corners) {
      const cs = result.corners.map((c) => c && at(c));
      x.strokeStyle = '#3ad1ff';
      x.lineWidth = 1.5;
      x.beginPath();
      for (const [i, j] of result.edges) if (cs[i] && cs[j]) { x.moveTo(cs[i].x, cs[i].y); x.lineTo(cs[j].x, cs[j].y); }
      x.stroke();
    }
    // 色を測る所（面の内側）を点線で示す
    if (marking(mode) && ref()?.roles?.color) {
      const f = face(), c = { x: f.reduce((s, p) => s + p.x, 0) / 4, y: f.reduce((s, p) => s + p.y, 0) / 4 };
      const inset = f.map((p) => at({ x: c.x + (p.x - c.x) * 0.75, y: c.y + (p.y - c.y) * 0.75 }));
      x.save();
      x.setLineDash([4, 3]);
      x.strokeStyle = '#fff';
      x.lineWidth = 1.5;
      x.beginPath();
      inset.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
      x.closePath();
      x.stroke();
      x.restore();
    }
    if (edges) for (const [i, j] of edges) Pad.stroke(x, 2, () => { x.moveTo(ps[i].x, ps[i].y); x.lineTo(ps[j].x, ps[j].y); });
    else for (let i = 0; i < ps.length; i += 2) {
      const [a, b] = [ps[i], ps[i + 1]];
      Pad.stroke(x, 2, () => { x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); }, false);
    }
    // 点は、合わせる位置が見えるように輪で描く
    for (const p of ps) {
      for (const [style, w] of [['#fff', 5], ['#d00e57', 3]]) {
        x.strokeStyle = style;
        x.lineWidth = w;
        x.beginPath();
        x.arc(p.x, p.y, 11, 0, 7);
        x.stroke();
      }
    }
    return ps;
  }

  function draw() {
    const canvas = $('#line-canvas'), { width, height, dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), { k, o } = scale(width);
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.imageSmoothingQuality = 'high';
    const ps = scene(x, k, o);
    x.font = '700 13px sans-serif';
    x.textAlign = 'center';
    // 点どうしが近いと名前が重なって読めないので、動かしている点の名前だけを出す
    const crowded = ps.some((p, i) => ps.some((q, j) => j > i && Math.hypot(p.x - q.x, p.y - q.y) < 56));
    KINDS[now.kind].labels.forEach((label, i) => {
      if (crowded && i !== held) return;
      const p = ps[i], w = x.measureText(label).width + 12, cx = Math.min(width - w / 2, Math.max(w / 2, p.x)), y = p.y > 44 ? p.y - 38 : p.y + 18;
      x.fillStyle = '#d00e57';
      x.fillRect(cx - w / 2, y, w, 20);
      x.fillStyle = '#fff';
      x.fillText(label, cx, y + 15);
    });
    if (held === null) return;
    // 拡大表示：動かしている点の周りを、点と反対側の上の隅に出す
    const p = ps[held], size = Math.min(LOUPE, width * 0.4), left = p.x > width / 2 ? 8 : width - size - 8, r = size / 2;
    const top = p.y < size + 40 && Math.abs(p.x - left - r) < size ? height - size - 8 : 8;
    x.save();
    x.beginPath();
    x.arc(left + r, top + r, r, 0, 7);
    x.clip();
    x.fillStyle = '#000';
    x.fillRect(left, top, size, size);
    x.translate(left + r - p.x * LOUPE_ZOOM, top + r - p.y * LOUPE_ZOOM);
    scene(x, k * LOUPE_ZOOM, o);
    x.restore();
    x.strokeStyle = '#fff';
    x.lineWidth = 3;
    x.beginPath();
    x.arc(left + r, top + r, r, 0, 7);
    x.stroke();
  }

  // 画面の幅 width のときの、写真の1画素の大きさ k と、画面の左上に来る写真の位置 o
  function scale(width) {
    const z = now.zoom;
    return { k: (width / now.set.width) * (z?.z ?? 1), o: z ? { x: z.x, y: z.y } : { x: 0, y: 0 } };
  }

  // 物の周りを拡大する：点の範囲が画面の6割ほどになるように（4倍まで）。もう一度押すと全体に戻す
  $('#line-zoom').addEventListener('click', () => {
    if (!now) return;
    if (now.zoom) now.zoom = null;
    else {
      const ps = points(), { width, height } = now.set, xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      const z = Math.max(1, Math.min(4, (width * 0.6) / Math.max(w, 1), (height * 0.6) / Math.max(h, 1)));
      const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, clamp = (v, max) => Math.min(max, Math.max(0, v));
      now.zoom = { z, x: clamp(cx - width / z / 2, width - width / z), y: clamp(cy - height / z / 2, height - height / z) };
    }
    $('#line-zoom').textContent = now.zoom ? '写真の全体を見る' : '物の周りを拡大する';
    update();
  });

  // ---- 操作 ----

  // いちばん近い点を、指の動きに合わせて動かす（指の下に隠れないように、点を指の真下には持ってこない）。
  // ゆっくり動かしたときは、指より細かく動かす（縦の線では、画面の 1px のずれで傾きが1° 近く変わるため）
  Pad.drag($('#line-canvas'), () => Boolean(now), {
    start: (e) => {
      const r = $('#line-canvas').getBoundingClientRect(), { k, o } = scale(r.width), x = (e.clientX - r.left) / k + o.x, y = (e.clientY - r.top) / k + o.y;
      const gaps = points().map((p) => Math.hypot(p.x - x, p.y - y));
      held = gaps.indexOf(Math.min(...gaps));
      last = { dx: 0, dy: 0 };
      update();
    },
    move: (e, dx, dy) => {
      const { set, kind } = now, { k } = scale($('#line-canvas').clientWidth), clamp = (v, max) => Math.min(max, Math.max(0, v));
      const sx = dx - last.dx, sy = dy - last.dy, speed = Math.min(1, Math.max(0.35, Math.hypot(sx, sy) / 4)), p = points()[held];
      const moved = { x: clamp(p.x + (sx * speed) / k, set.width), y: clamp(p.y + (sy * speed) / k, set.height) };
      last = { dx, dy };
      now.points[kind] = points().map((q, i) => (i === held ? moved : q));
      update();
    },
    end: () => { held = null; update(); },
  }, 0);

  $('#line-kind').addEventListener('change', (e) => { now.kind = e.target.value; update(); });
  $('#line-object').addEventListener('change', () => { chooseObject(); update(); });
  $('#line-ref').addEventListener('change', () => { chooseRef($('#line-pose').value); update(); });
  $('#line-pose').addEventListener('change', (e) => { now.kind = e.target.value; update(); });
  $('#line-size').addEventListener('input', () => {
    const text = $('#line-size').value.trim();
    $('#line-size-error').hidden = !text || Shot.parseNumber(text, Lines.SIZE_RANGE) !== null;
    update();
  });
  addEventListener('resize', () => { if (now) update(); });

  async function save(changes) {
    const { id } = now.set;
    $('#line-error').hidden = true;
    try {
      await (now.mode === 'home' ? Store.updateTake(id, changes) : Store.updateSet(id, changes));
      if (now?.set.id === id) location.hash = now.back;
    } catch (e) {
      console.error(e);
      $('#line-error').hidden = false;
    }
  }
  $('#line-use').addEventListener('click', () => {
    const { mode, kind, result, set } = now;
    if (!result.ok) return;
    if (mode === 'height') save({ cameraHeight: result.height, cameraChosen: true });
    else if (marking(mode)) {
      // 大きさの基準なら高さ（と坂・距離）を、色の基準で色を測れたら色を残す
      const item = ref(), base = { refId: item.id, pose: kind, points: points() };
      const tint = result.color?.ok ? { tint: { ...base, color: result.color.color } } : {};
      const size = !item.roles?.size ? {} : mode === 'home' ? { marker: { ...base, height: result.height, distance: result.distance } }
        : { cameraHeight: result.height, cameraChosen: true, ...(result.slope ? { slope: result.slope } : {}), marker: base };
      save({ ...size, ...tint });
    }
    else if (mode === 'slope') save({ slope: { angle: result.angle, direction: result.direction } });
    else save({ manual: { ...set.manual, ...(mode === 'tilt' ? { tiltLine: { kind, points: points() } } : { shadowLine: points() }) } });
  });
  $('#line-clear').addEventListener('click', () => save(now.mode === 'slope' ? { slope: null } : { manual: { ...now.set.manual, [now.mode === 'tilt' ? 'tiltLine' : 'shadowLine']: null } }));

  return { show, leave };
})();

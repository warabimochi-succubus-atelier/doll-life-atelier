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
  };
  const MODES = {
    tilt: { title: 'カメラの傾きを線で求める', needs: ['f'] },
    sun: { title: '太陽の向きを影で求める', needs: ['f', 'pitch'] },
    slope: { title: '地面の坂を道の線で求める', needs: ['f', 'pitch'] },
    height: { title: 'カメラの高さを求める', needs: ['f', 'pitch'] },
  };
  const REASONS = {
    short: '線が短すぎます。2つの点をもっと離してください。',
    near: '2本の線が近すぎます。左右にもっと離れた物を選んでください。',
    odd: '傾きが大きすぎます。線の合わせ方を確かめてください。',
    horizon: '点が地平線より上にあります。地面の上に合わせてください。',
    order: '「上」の点を、「地面」の点より上に置いてください。',
    aside: '線が横に伸びすぎています。奥へ伸びる道の線を選んでください。',
    steep: '坂が急すぎます。2本とも、地面の上の平行な線に合っているかを確かめてください。',
    range: 'カメラの高さが 1〜500cm に収まりません。点の位置と大きさを確かめてください。',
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
    $('#topbar-back').href = from ? `#compose/${from}` : `#set/${id}`;
    $('#topbar-back span').textContent = from ? '合成' : 'うちの子撮影セット';
    let set, bg;
    try {
      const [s, blob] = await Promise.all([Store.set(id), Store.photo(id)]);
      if (s && blob && MODES[mode]) { set = s; bg = Photo.reduce(await Photo.decode(blob), PREVIEW); }
    } catch (e) { console.error(e); }
    if (ticket !== opening) { if (bg) bg.width = bg.height = 0; return; }
    if (!set || !bg) { $('#line-missing').hidden = false; return; }
    const r = Shot.resolve(set), { title, needs } = MODES[mode];
    $('#line-title').textContent = title;
    const lacking = needs.filter((k) => r[k] === null);
    if (lacking.length) {
      $('#line-needs').textContent = `先に、うちの子撮影セットで${lacking.map((k) => ({ f: 'カメラの倍率', pitch: 'カメラの上下の傾き' })[k]).join('と')}を補ってください。`;
      $('#line-needs').hidden = false;
      return;
    }
    const saved = mode === 'tilt' ? set.manual.tiltLine : mode === 'sun' && set.manual.shadowLine ? { kind: 'shadow', points: set.manual.shadowLine }
      : null;
    now = { set, mode, bg, back: from ? `compose/${from}` : `set/${id}`, view: { width: set.width, height: set.height, ...r }, points: {}, kind: saved?.kind ?? { tilt: 'horizon', sun: 'shadow', slope: 'road', height: 'ground' }[mode] };
    if (saved) now.points[saved.kind] = saved.points;
    $('#line-kind-field').hidden = mode !== 'tilt';
    $('#line-kind').value = mode === 'tilt' ? now.kind : 'horizon';
    $('#line-object-field').hidden = mode !== 'height';
    $('#line-object').replaceChildren(...Lines.OBJECTS.map((o) => Object.assign(document.createElement('option'), { value: o.id, textContent: o.label })));
    $('#line-object').value = Lines.OBJECTS[0].id;
    $('#line-size').value = '';
    $('#line-clear').hidden = mode === 'slope' ? !r.slope : !saved;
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

  const object = () => Lines.OBJECTS.find((o) => o.id === $('#line-object').value);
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
    const size = object().size ?? Shot.parseNumber($('#line-size').value, Lines.SIZE_RANGE);
    return size === null ? { ok: false, reason: 'size' } : Lines.cameraHeight({ kind, points: points(), size }, view, Shot.CAMERA_HEIGHT_RANGE);
  }

  function update() {
    const r = now.result = compute();
    $('#line-text').textContent = KINDS[now.kind].text;
    $('#line-result').textContent = !r.ok ? (r.reason === 'size' ? '大きさを入力してください。' : REASONS[r.reason])
      : now.mode === 'tilt' ? `上下：${Shot.pitchText(r.pitch)}、左右：${Shot.rollText(r.roll)}`
        : now.mode === 'slope' ? `地面は${Shot.slopeText(r.angle)}${Math.abs(r.angle) < 1.5 ? '（ほぼ平ら。誤差の範囲です）' : ''}`
        : now.mode === 'sun' ? `太陽の光は${Shot.sunText(r.direction)}`
        : `カメラの高さは約 ${r.height} cm`;
    $('#line-result').classList.toggle('warn', !r.ok);
    $('#line-use').disabled = !r.ok;
    frame ||= requestAnimationFrame(() => { frame = 0; if (now) draw(); });
  }

  // ---- 描画 ----

  // 写真と線を描く。x の単位は画面の px、k は写真の1画素の大きさ
  function scene(x, k) {
    const { set, bg, result, mode, view } = now, at = (p) => ({ x: p.x * k, y: p.y * k }), ps = points().map(at);
    x.drawImage(bg, 0, 0, set.width * k, set.height * k);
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
    for (let i = 0; i < ps.length; i += 2) {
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
    const canvas = $('#line-canvas'), { width, height, dpr } = Pad.fit(canvas), x = canvas.getContext('2d'), k = width / now.set.width;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.imageSmoothingQuality = 'high';
    const ps = scene(x, k);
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
    scene(x, k * LOUPE_ZOOM);
    x.restore();
    x.strokeStyle = '#fff';
    x.lineWidth = 3;
    x.beginPath();
    x.arc(left + r, top + r, r, 0, 7);
    x.stroke();
  }

  // ---- 操作 ----

  // いちばん近い点を、指の動きに合わせて動かす（指の下に隠れないように、点を指の真下には持ってこない）。
  // ゆっくり動かしたときは、指より細かく動かす（縦の線では、画面の 1px のずれで傾きが1° 近く変わるため）
  Pad.drag($('#line-canvas'), () => Boolean(now), {
    start: (e) => {
      const r = $('#line-canvas').getBoundingClientRect(), k = r.width / now.set.width, x = (e.clientX - r.left) / k, y = (e.clientY - r.top) / k;
      const gaps = points().map((p) => Math.hypot(p.x - x, p.y - y));
      held = gaps.indexOf(Math.min(...gaps));
      last = { dx: 0, dy: 0 };
      update();
    },
    move: (e, dx, dy) => {
      const { set, kind } = now, k = $('#line-canvas').clientWidth / set.width, clamp = (v, max) => Math.min(max, Math.max(0, v));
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
      await Store.updateSet(id, changes);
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
    else if (mode === 'slope') save({ slope: { angle: result.angle, direction: result.direction } });
    else save({ manual: { ...set.manual, ...(mode === 'tilt' ? { tiltLine: { kind, points: points() } } : { shadowLine: points() }) } });
  });
  $('#line-clear').addEventListener('click', () => save(now.mode === 'slope' ? { slope: null } : { manual: { ...now.set.manual, [now.mode === 'tilt' ? 'tiltLine' : 'shadowLine']: null } }));

  return { show, leave };
})();

// 窓の中に置く試作の画面。写真はこのページの中だけで使い、どこへも送らない
(() => {
  const $ = (id) => document.getElementById(id);
  const EDGE = 1600; // ガラスを選ぶ・画面に出すときの長辺
  const FINISH = ['reflect', 'room', 'warmth', 'bright', 'blur', 'shadow', 'floor'];
  const view = $('view'), paint = view.getContext('2d', { willReadFrequently: true });
  let photo = null, small = null, mask = null, doll = null, place = null, placed = false, tuned = false, first = null;
  let past = [], corners = [], drag = null, queued = false, before = false, lining = false, feet = [];

  const tool = () => document.querySelector('input[name=tool]:checked').value;
  const setTool = (v) => { document.querySelector(`input[name=tool][value=${v}]`).checked = true; };
  const say = (text) => { $('note').textContent = text; };
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const draw = (source, w, h) => { const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(source, 0, 0, w, h); return x; };

  // ---- 読み込み ----
  async function open(input, use) {
    const file = input.files[0];
    if (!file) return;
    try { await use(await createImageBitmap(file, { imageOrientation: 'from-image' }), file); }
    catch (e) { console.error(e); say(`「${file.name}」を読み込めませんでした。JPEG か PNG を選んでください。`); }
    redraw();
  }
  $('photo').onchange = (e) => open(e.target, (image) => {
    photo?.close(); photo = image;
    const k = Math.min(1, EDGE / Math.max(image.width, image.height)), w = Math.round(image.width * k), h = Math.round(image.height * k);
    small = draw(image, w, h).getImageData(0, 0, w, h);
    mask = new Uint8Array(w * h); tuned = false; past = []; corners = []; place = first = null, placed = false;
    view.width = w; view.height = h;
    setTool('pick');
    say('ガラスをクリックしてください。桟で分かれているときは、1枚ずつクリックします。');
  });
  $('cut').onchange = (e) => open(e.target, (image) => {
    // 余白を除き、大きすぎる切り抜きは縮めて持つ
    const k = Math.min(1, 4096 / Math.max(image.width, image.height)), w = Math.round(image.width * k), h = Math.round(image.height * k);
    const x = draw(image, w, h), a = x.getImageData(0, 0, w, h).data, alpha = new Uint8Array(w * h);
    let clear = false;
    for (let i = 0; i < alpha.length; i++) { alpha[i] = a[i * 4 + 3]; if (alpha[i] < 128) clear = true; }
    image.close();
    const box = WindowGlass.bounds(alpha, w, h);
    if (!box || !clear) { say('透明な所のない画像です。切り抜いたドールの PNG を選んでください。'); return; }
    doll = [canvas(box.width, box.height)]; // [0] が元の大きさ。縮めたものを、使うときに後ろへ足す
    const cut = doll[0].getContext('2d', { willReadFrequently: true });
    cut.drawImage(x.canvas, -box.x, -box.y);
    const rgba = cut.getImageData(0, 0, box.width, box.height).data;
    feet = WindowGlass.contacts(Uint8Array.from({ length: box.width * box.height }, (_, i) => rgba[i * 4 + 3]), box.width, box.height);
    say(glass() ? '「ドールを動かす」を選ぶと、ドラッグで動かせます。' : 'ガラスを選ぶと、ドールが窓の奥に入ります。');
    if (glass()) setTool('move');
  });

  // ---- 重ねる ----
  // マスクを変えたら touch() を呼ぶ（新しい配列にして、使い回している計算を捨てる）
  const touch = () => { mask = mask.slice(); };
  let found = { mask: null, box: null };
  const glass = () => { if (mask && found.mask !== mask) found = { mask, box: WindowGlass.bounds(mask, small.width, small.height) }; return mask && found.box; };
  const values = () => Object.fromEntries(FINISH.map((id) => [id, Number($(id).value)]));

  // ガラスの範囲と、描く大きさに広げたマスク。同じマスクと大きさの間は使い回す
  let cover = null;
  function coverFor(w, h) {
    if (cover?.mask === mask && cover.w === w) return cover;
    const g = glass();
    if (!g) return null;
    const k = w / small.width, x0 = Math.max(0, Math.floor(g.x * k) - 4), y0 = Math.max(0, Math.floor(g.y * k) - 4);
    const box = { x: x0, y: y0, width: Math.min(w, Math.ceil((g.x + g.width) * k) + 4) - x0, height: Math.min(h, Math.ceil((g.y + g.height) * k) + 4) - y0 };
    const x = canvas(box.width, box.height).getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.filter = `blur(${0.7 * k}px)`; // 縁のギザギザをならす
    x.drawImage(maskCanvas([255, 255, 255], 1), -x0, -y0, w, h);
    const d = x.getImageData(0, 0, box.width, box.height).data, data = new Uint8Array(box.width * box.height);
    for (let i = 0; i < data.length; i++) data[i] = d[i * 4 + 3];
    cover = { mask, w, box, data };
    return cover;
  }
  // 一度に小さくするとざらつくので、半分ずつ縮めた切り抜きから、近い大きさを使う
  function dollFor(tall) {
    let n = 0;
    while (doll[n].height > tall * 2) {
      doll[n + 1] ??= draw(doll[n], Math.max(1, doll[n].width >> 1), Math.max(1, doll[n].height >> 1)).canvas;
      n++;
    }
    return doll[n];
  }

  // ---- 床に立たせる ----
  const door = () => $('door').checked;
  // 床と奥の壁の境目（small の画素）。ガラスの下の端に平行に引く
  let sloped = { mask: null, slope: 0 };
  function floorLine(g) {
    if (sloped.mask !== mask) sloped = { mask, slope: WindowGlass.bottomSlope(mask, small.width, small.height, g) };
    const middle = g.x + g.width / 2, bottom = g.y + g.height - (Math.abs(sloped.slope) * g.width) / 2;
    return { slope: sloped.slope, at: (x) => bottom - (g.height * Number($('line').value)) / 100 + sloped.slope * (x - middle) };
  }
  const startPlace = (g) => (door() ? WindowGlass.placeOnFloor(g, first, floorLine(g).at(first ?? g.x + g.width / 2)) : WindowGlass.place(g, first));
  // 足元の影：足の触れている所の濃い影と、そのまわりの広い影（部屋の明かりは上にあるので、ほぼ真下に落ちる）
  function shade(width, height, left, top, wide, tall) {
    const out = new Uint8Array(width * height);
    if (!feet.length) return out;
    // 足元のまわりだけを計算する
    const mx = left + (feet.reduce((s, p) => s + p.x, 0) / feet.length) * wide, my = top + (feet.reduce((s, p) => s + p.y, 0) / feet.length) * tall;
    const x0 = Math.max(0, Math.floor(mx - tall * 0.25)), y0 = Math.max(0, Math.floor(my - tall * 0.12));
    const w = Math.min(width, Math.ceil(mx + tall * 0.25)) - x0, h = Math.min(height, Math.ceil(my + tall * 0.12)) - y0;
    if (w < 1 || h < 1) return out;
    const x = canvas(w, h).getContext('2d', { willReadFrequently: true }), touch = canvas(w, h), t = touch.getContext('2d'), step = wide / 200;
    for (const p of feet) t.fillRect(left + p.x * wide - step - x0, top + p.y * tall - tall * 0.012 - y0, step * 2, tall * 0.018);
    x.filter = `blur(${tall * 0.014}px)`; x.fillStyle = 'rgba(0,0,0,0.6)';
    x.beginPath(); x.ellipse(mx - x0, my - y0, tall * 0.13, tall * 0.032, 0, 0, 7); x.fill();
    x.filter = `blur(${tall * 0.004}px)`; x.globalAlpha = 0.9;
    x.drawImage(touch, 0, 0);
    const d = x.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y++) for (let u = 0; u < w; u++) out[(y + y0) * width + u + x0] = d[(y * w + u) * 4 + 3];
    return out;
  }

  // 縮めた大きさ（small）で決めた置き方を、w×h の大きさの画像 x に描く。計算するのはガラスの範囲だけ
  function render(w, h, x) {
    x.drawImage(photo, 0, 0, w, h);
    const m = doll && coverFor(w, h);
    if (!m) return x;
    const k = w / small.width, g = glass(), { box } = m, v = values();
    if (!place || !placed) place = startPlace(g); // 自分で動かすまでは、ガラスを足すたびに置き直す
    const layer = canvas(box.width, box.height).getContext('2d', { willReadFrequently: true });
    const tall = place.height * k, from = dollFor(tall), wide = (tall * from.width) / from.height;
    layer.imageSmoothingQuality = 'high';
    if (v.blur) layer.filter = `blur(${(tall * v.blur) / 100 * 0.004}px)`;
    layer.drawImage(from, place.x * k - wide / 2 - box.x, place.y * k - box.y, wide, tall);
    const base = x.getImageData(box.x, box.y, box.width, box.height), line = door() && floorLine(g);
    const stand = line && {
      line: line.at(box.x / k) * k - box.y, slope: line.slope,
      shade: shade(box.width, box.height, place.x * k - wide / 2 - box.x, place.y * k - box.y, wide, tall),
    };
    WindowGlass.compose(base.data, layer.getImageData(0, 0, box.width, box.height).data, m.data, box.width, box.height, {
      values: v, stand,
      glass: { x: g.x * k - box.x, y: g.y * k - box.y, width: g.width * k, height: g.height * k },
      light: { x: place.x * k - box.x, y: (Math.max(g.y, place.y) + g.height * 0.2) * k - box.y },
    });
    x.putImageData(base, box.x, box.y);
    return x;
  }
  function maskCanvas([r, g, b], alpha) {
    const c = canvas(small.width, small.height), x = c.getContext('2d'), d = x.createImageData(c.width, c.height);
    for (let i = 0, o = 0; i < mask.length; i++, o += 4) { d.data[o] = r; d.data[o + 1] = g; d.data[o + 2] = b; d.data[o + 3] = mask[i] * alpha; }
    x.putImageData(d, 0, 0);
    return c;
  }

  // 映り込みは、自分で動かすまでは、ガラスの明るさから決める
  let suggested = null;
  function suggest() {
    if (suggested === mask) return;
    suggested = mask;
    $('reflect').value = WindowGlass.reflection(small.data, mask);
    $('reflect').parentElement.querySelector('output').textContent = $('reflect').value;
  }

  function redraw() { if (!queued) { queued = true; requestAnimationFrame(show); } }
  function show() {
    queued = false;
    for (const input of document.querySelectorAll('input[type=range]')) input.parentElement.querySelector('output').textContent = input.value;
    const g = glass(), moving = tool() === 'move';
    if (g && !tuned) suggest();
    $('save').disabled = !(g && doll);
    $('undo').disabled = !past.length; $('close').disabled = corners.length < 3;
    if (!photo) return;
    if (before) { paint.drawImage(photo, 0, 0, view.width, view.height); return; }
    render(view.width, view.height, paint);
    if (place && g) { $('size').value = Math.round((place.height / g.height) * 100); $('size').parentElement.querySelector('output').textContent = $('size').value; }
    // 選んでいる間は、ガラスの範囲を色で示す。ドールを置いたあとは薄くする
    if (!moving) paint.drawImage(maskCanvas([255, 50, 160], doll ? 0.25 : 0.5), 0, 0);
    if (corners.length) {
      paint.strokeStyle = paint.fillStyle = '#00c8ff'; paint.lineWidth = view.width / 500;
      paint.beginPath(); corners.forEach((p) => paint.lineTo(p.x, p.y)); paint.stroke();
      for (const p of corners) { paint.beginPath(); paint.arc(p.x, p.y, view.width / 200, 0, 7); paint.fill(); }
    }
    $('stand').hidden = !door();
    if (door() && lining && g) {
      const line = floorLine(g);
      paint.strokeStyle = '#00c8ff'; paint.lineWidth = view.width / 600;
      paint.beginPath(); paint.moveTo(g.x, line.at(g.x)); paint.lineTo(g.x + g.width, line.at(g.x + g.width)); paint.stroke();
    }
    if (!moving) return;
    const foot = place && place.y + place.height, bottom = g && g.y + g.height;
    if (door() && g && doll && place) {
      const line = floorLine(g).at(place.x);
      say(foot > bottom ? '足元がガラスの下に隠れています。少し上げてください。'
        : foot < line ? '足が床の奥の線より上にあり、浮いて見えます。下げるか、「床の奥の線」を上げてください。'
          : 'ドラッグで動かします。上へ動かすほど部屋の奥に立つので、大きさも少し小さくします。');
    } else if (g && place && doll && foot < bottom) say('ドールの下の端が、ガラスの中に見えています。大きくするか、下げてください。');
    else say('ドラッグでドールを動かします。ホイールで大きさを変えられます。');
  }

  // ---- 操作 ----
  const at = (e) => { const r = view.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * view.width, y: ((e.clientY - r.top) / r.height) * view.height }; };
  const keep = () => { past.push(mask.slice()); if (past.length > 20) past.shift(); };
  function closeCorners() {
    if (corners.length < 3) return;
    keep(); WindowGlass.add(mask, WindowGlass.polygon(view.width, view.height, corners)); touch();
    first ??= corners.reduce((s, p) => s + p.x, 0) / corners.length;
    corners = [];
    say('囲んだ所をガラスにしました。ほかのガラスも、続けて囲めます。');
    redraw();
  }
  view.onpointerdown = (e) => {
    if (!photo || e.button) return;
    const p = at(e), t = tool();
    if (t === 'pick') {
      keep(); first ??= p.x;
      const area = WindowGlass.pick(small.data, small.width, small.height, p.x, p.y, Number($('tolerance').value));
      WindowGlass.add(mask, area); touch();
      const share = area.reduce((s, v) => s + v, 0) / area.length;
      say(share > 0.4 ? '広がりすぎたようです。「1つ戻す」を押し、「クリックで広がる範囲」を小さくしてください。'
        : 'はみ出したら「1つ戻す」、足りなければ「クリックで広がる範囲」を大きくするか、「角をつないで囲む」を使ってください。');
    } else if (t === 'corner') {
      if (corners.length > 2 && Math.hypot(p.x - corners[0].x, p.y - corners[0].y) < view.width / 80) { closeCorners(); return; }
      corners.push(p); say('ガラスの角を順にクリックし、初めの角をもう一度クリックして閉じます。');
    } else if (t === 'move') {
      if (!place) return;
      drag = { p, x: place.x, y: place.y }; view.setPointerCapture(e.pointerId);
    } else {
      keep(); drag = { p }; view.setPointerCapture(e.pointerId); stroke(p, p);
      if (t === 'brush') first ??= p.x;
    }
    redraw();
  };
  const stroke = (a, b) => { touch(); Mask.strokeSingle({ width: small.width, height: small.height, data: mask }, a, b, Number($('radius').value), tool() === 'erase'); };
  view.onpointermove = (e) => {
    if (!drag) return;
    const p = at(e);
    if (tool() === 'move') { placed = true; place.x = drag.x + p.x - drag.p.x; place.y = drag.y + p.y - drag.p.y; }
    else { stroke(drag.p, p); drag.p = p; }
    redraw();
  };
  view.onpointerup = view.onpointercancel = () => { drag = null; };
  // 顔の位置（上から1割ほど）を動かさずに、大きさを変える。床に立たせるときは、足元を動かさない
  function resize(height) { placed = true; place.y += (place.height - height) * (door() ? 1 : 0.1); place.height = height; redraw(); }
  view.addEventListener('wheel', (e) => {
    if (tool() !== 'move' || !place) return;
    e.preventDefault();
    const g = glass(); if (g) resize(Math.min(g.height * 5, Math.max(g.height * 0.3, place.height * Math.exp(-e.deltaY / 1500))));
  }, { passive: false });
  $('size').oninput = () => { const g = glass(); if (place && g) resize((g.height * Number($('size').value)) / 100); };
  for (const id of FINISH) $(id).oninput = () => { if (id === 'reflect') tuned = true; redraw(); };
  $('door').onchange = () => { placed = false; if (glass() && doll) setTool('move'); redraw(); };
  // 床の線は、動かしている間だけ見せる
  $('line').oninput = () => { lining = true; redraw(); };
  $('line').onchange = () => { lining = false; redraw(); };
  for (const id of ['tolerance', 'radius']) $(id).oninput = redraw;
  for (const r of document.querySelectorAll('input[name=tool]')) r.onchange = () => { corners = []; redraw(); };
  $('close').onclick = closeCorners;
  $('undo').onclick = () => { mask = past.pop(); if (!glass()) { place = first = null; placed = false; } redraw(); };
  $('clear').onclick = () => { if (!mask) return; keep(); mask = new Uint8Array(mask.length); corners = []; place = first = null, placed = false; setTool('pick'); redraw(); };
  $('reset').onclick = () => { for (const id of FINISH) $(id).value = WindowGlass.NONE[id]; tuned = false; suggested = null; redraw(); };
  $('before').onpointerdown = () => { before = true; redraw(); };
  $('before').onpointerup = $('before').onpointerleave = () => { if (before) { before = false; redraw(); } };
  // 画素から作り直すので、保存する画像に撮影情報（位置情報など）は入らない
  $('save').onclick = () => {
    const c = render(photo.width, photo.height, canvas(photo.width, photo.height).getContext('2d')).canvas;
    c.toBlob((blob) => {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `window-${Date.now()}.jpg` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      say(`保存しました（${c.width}×${c.height}）。`);
    }, 'image/jpeg', 0.93);
  };
  $('reset').onclick();
})();

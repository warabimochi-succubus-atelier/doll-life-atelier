// 並べた見本を window.out（名前 → Canvas）に作る
window.out = {};
const P = '/test-photos/', ML = `${P}ml-cutout/1219/out/20261219-`;
// direction：太陽の向き（0 が正面＝逆光、+90 が右、180 が後ろ＝順光）。写真を見て手で決めた値。zoom：拡大する所（ドールの高さに対する、上端からの真ん中の位置と幅）
const CASES = [
  { name: '1-逆光-金髪', bg: 'goal-check/pond-real.jpg', cut: `${ML}210501-003-ben2-fp16.png`, foot: [0.7, 0.9], height: 0.6, sun: [-35, 35] },
  { name: '2-逆光-黒髪', bg: 'goal-check/pond-real.jpg', cut: `${ML}210756-012-ben2-fp16.png`, foot: [0.62, 1.02], height: 0.72, sun: [-35, 35] },
  { name: '3-横からの日差し-白い服', bg: 'goal-check/temple-real.jpg', cut: `${ML}210622-008-ben2-fp16.png`, foot: [0.26, 0.93], height: 0.5, sun: [80, 40] },
  { name: '4-逆光-茶色の髪', bg: 'goal-check/pond-real.jpg', cut: `${ML}210656-010-ben2-fp16.png`, foot: [0.55, 1.05], height: 0.8, sun: [-35, 35] },
];
// 最後の列は、今ある「明るさ」のスライダーを下げた分（逆光では、カメラの側は陰になるため）
const NORMAL = [['今の仕上げ', 0, 0], ['光の縁 50', 0.5, 0], ['光の縁 100', 1, 0], ['光の縁 100 ＋ 明るさを 35 下げる', 1, -35]];
// 極端な逆光（strong.html）。写真がないので、背景（曇りの草地）を暗くし、低い太陽の光を足して作る。
// dark：カメラの側が陰になる分、ドールに掛ける色（今の「明るさ」は白をほとんど暗くできないので、別に掛ける）。glow：背後の光が輪郭の外からかぶるにじみ
const LOW_SUN = { bg: 'blend/bg_kusa.jpg', sun: [-15, 19], at: [0.3, 0.2] };
const HARD = [
  { ...LOW_SUN, name: '5-極端な逆光-金髪', cut: `${ML}210501-003-ben2-fp16.png`, foot: [0.52, 0.93], height: 0.72 },
  { ...LOW_SUN, name: '6-極端な逆光-白い髪と服', cut: `${ML}210622-008-ben2-fp16.png`, foot: [0.52, 0.93], height: 0.72 },
  { ...LOW_SUN, name: '7-極端な逆光-黒髪', cut: `${ML}210756-012-ben2-fp16.png`, foot: [0.55, 1.02], height: 0.78 },
];
const HARD_COLS = [['今の仕上げ', 0, 0], ['ドールを陰にするだけ', 0, 0, 1], ['陰 ＋ 光の縁 100', 1, 0, 1], ['陰 ＋ 光の縁 100 ＋ にじみ', 1, 0, 1, 1]];
// 本物の逆光の写真（sample.html）。人物の写っていない側だけを crop（割合）で切り出して使う。dir：太陽の向きと高さ（画面の中の太陽の位置から決めた）
const SAMPLE = [
  { name: '8-夕空-金髪', bg: 'rim-check/sample/5.webp', crop: [0, 0, 0.6, 1], dir: [25, 5], sky: true, cut: `${ML}210501-003-ben2-fp16.png`, foot: [0.42, 1.45], height: 1.15 },
  { name: '9-花畑-白い髪と服', bg: 'rim-check/sample/6.webp', crop: [0, 0, 0.51, 1], dir: [-45, 25], sky: true, cut: `${ML}210622-008-ben2-fp16.png`, foot: [0.68, 1.2], height: 1.05 },
  { name: '10-草原-金髪', bg: 'rim-check/sample/7.webp', crop: [0, 0, 0.51, 1], dir: [25, 5], cut: `${ML}210501-003-ben2-fp16.png`, foot: [0.56, 0.93], height: 0.56 },
  { name: '11-草原-黒髪', bg: 'rim-check/sample/7.webp', crop: [0, 0, 0.51, 1], dir: [25, 5], cut: `${ML}210756-012-ben2-fp16.png`, foot: [0.52, 1.03], height: 0.62 },
];
const SAMPLE_COLS = [['今の仕上げ', 0, 0], ['陰 30 ＋ 光の縁', 1, 0, 0.3], ['陰 60 ＋ 光の縁', 1, 0, 0.6], ['陰 60 ＋ 光の縁 ＋ 太陽の近くだけにじみ', 1, 0, 0.6, 2]];
// 本体に入れた「逆光の陰」と「光の縁」（app.html）：[見出し, 陰, 縁]
const APP_COLS = [['どちらも 0', 0, 0], ['陰 30・縁 50', 30, 50], ['陰 30・縁 100', 30, 100], ['陰 60・縁 100', 60, 100]];
const COLS = window.APP ? APP_COLS : window.SAMPLES ? SAMPLE_COLS : window.STRONG ? HARD_COLS : NORMAL, SHADE = 'rgb(112, 98, 104)';

// 背景を、低い太陽の逆光に作り変える
async function backlit(blob, [u, v]) {
  const i = await createImageBitmap(blob), c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }), x = c.getContext('2d'), w = c.width, h = c.height;
  x.drawImage(i, 0, 0);
  const layer = (mode, style) => { x.globalCompositeOperation = mode; x.fillStyle = style; x.fillRect(0, 0, w, h); };
  const down = x.createLinearGradient(0, 0, 0, h);
  for (const [t, col] of [[0, 'rgb(255,214,160)'], [0.35, 'rgb(200,150,105)'], [0.6, 'rgb(120,88,68)'], [1, 'rgb(78,58,52)']]) down.addColorStop(t, col);
  layer('multiply', down);
  for (const [r, col] of [[0.95, 'rgba(255,140,50,.6)'], [0.5, 'rgba(255,190,100,.8)'], [0.17, 'rgba(255,248,225,1)']]) {
    const g = x.createRadialGradient(u * w, v * h, 0, u * w, v * h, r * w);
    g.addColorStop(0, col); g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    layer('screen', g);
  }
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
}
const blobOf = async (u) => (await fetch(u)).blob();

async function cropped(blob, [x, y, w, h]) {
  const i = await createImageBitmap(blob), c = Object.assign(document.createElement('canvas'), { width: Math.round(i.width * w), height: Math.round(i.height * h) });
  c.getContext('2d').drawImage(i, -i.width * x, -i.height * y);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
}

async function build(c) {
  const photo = await blobOf(P + c.bg), bg = c.at ? await backlit(photo, c.at) : c.crop ? await cropped(photo, c.crop) : photo, cut = await blobOf(c.cut), sizeOf = async (b) => { const i = await createImageBitmap(b); return { width: i.width, height: i.height }; };
  const bs = await sizeOf(bg), cs = await sizeOf(cut), info = { focal35: null, lat: null, lon: null, time: null, heading: null, accel: null };
  const set = { id: 's', ...bs, info, thumb: bg, weather: c.at || c.dir ? '夕方' : '晴れ', manual: { focal35: 26, pitch: -8 }, cameraHeight: 140 };
  const take = { id: 't', ...cs, info, thumb: cut, cutout: cs, manual: { focal35: 26, pitch: -8 } };
  const s = await Scene.open({ set, take, bg, cut });
  Object.assign(s.layout, { part: 'full', auto: false, base: c.height * bs.height, factor: 1, foot: { x: c.foot[0] * bs.width, y: c.foot[1] * bs.height } });
  const [direction, elevation] = c.dir ?? c.sun;
  s.finish = { ...s.finish, shadowSource: 'manual', shadowTo: ((direction + 360) % 360) - 180, shadowLong: Math.round(100 / Math.tan((elevation * Math.PI) / 180)) };
  if (c.dir) Object.assign(s.finish, { blur: 0 }, c.sky ? { shadow: 0, contact: 0 } : {});
  s.direct = c.dir ? Finish.lightVector({ direction, elevation }, false) : null; // 影の長さの上限（高さ 18° まで）より低い太陽
  Scene.place(s);
  return s;
}

function rimOf(s, strength) {
  const q = Math.min(1, 1200 / Math.max(s.cut.width, s.cut.height)), w = Math.round(s.cut.width * q), h = Math.round(s.cut.height * q), x = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(s.cut, 0, 0, w, h);
  const image = x.getImageData(0, 0, w, h), k = w / s.take.cutout.width;
  const small = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }), sx = small.getContext('2d');
  sx.drawImage(s.bg, 0, 0, 128, 128);
  const light = s.direct ?? Finish.lightVector(Finish.lightOf(s.finish, Finish.sun(Shot.resolve(s.set), s.set.weather)), s.layout.flip);
  const data = RimLight.make(image.data, w, h, (s.layout.marks.foot.y - s.layout.marks.top.y) * k, light, RimLight.lightColor(sx.getImageData(0, 0, 128, 128).data), strength, s.direct ? 0.6 : 0);
  if (!data) return null;
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  return c;
}

// 切り抜きの形を color で塗った画像
function shapeOf(s, color) {
  const c = Object.assign(document.createElement('canvas'), { width: s.cut.width, height: s.cut.height }), x = c.getContext('2d');
  x.drawImage(s.cut, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

// ぼかした背景の明るさを、ドールの形の中だけに薄くかぶせる（にじみ）
function glowOf(s) {
  const c = Object.assign(document.createElement('canvas'), { width: s.set.width, height: s.set.height }), x = c.getContext('2d');
  x.filter = `blur(${Math.round(s.set.width * 0.045)}px) contrast(1.5)`;
  x.drawImage(s.bg, 0, 0, c.width, c.height);
  x.filter = 'none';
  x.globalCompositeOperation = 'destination-in';
  x.transform(...s.placed.matrix);
  x.drawImage(s.cut, 0, 0, s.take.cutout.width, s.take.cutout.height);
  return c;
}

function paint(s0, strength, dim, dark = 0, glow = 0) {
  const s = { ...s0, finish: { ...s0.finish, brightness: s0.finish.brightness + dim } };
  const c = Object.assign(document.createElement('canvas'), { width: s.set.width, height: s.set.height }), x = c.getContext('2d');
  s.layers.paint(x, s);
  if (dark) {
    x.save();
    x.transform(...s.placed.matrix);
    x.globalCompositeOperation = 'multiply';
    x.drawImage(shapeOf(s, s.direct ? `rgb(${[215, 222, 215].map((v) => 255 - v * dark).join()})` : SHADE), 0, 0, s.take.cutout.width, s.take.cutout.height);
    x.restore();
  }
  if (glow === 2) {
    // 太陽の近くだけ：背景の、白く飛びそうに明るい所だけを残して広くぼかし、ドールの上にもかぶせる
    const n = Object.assign(document.createElement('canvas'), { width: 200, height: Math.round((200 * c.height) / c.width) }), nx = n.getContext('2d', { willReadFrequently: true });
    nx.drawImage(s.bg, 0, 0, n.width, n.height);
    const d = nx.getImageData(0, 0, n.width, n.height);
    for (let i = 0; i < d.data.length; i += 4) { const l = (0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2]) / 255, t = Math.min(1, Math.max(0, (l - 0.88) / 0.1)); for (let k = 0; k < 3; k++) d.data[i + k] *= t; }
    nx.putImageData(d, 0, 0);
    const wide = Object.assign(document.createElement('canvas'), { width: c.width, height: c.height }), wx = wide.getContext('2d');
    wx.filter = `blur(${Math.round(c.width * 0.07)}px)`;
    wx.drawImage(n, 0, 0, c.width, c.height);
    wx.filter = 'none';
    wx.globalCompositeOperation = 'destination-in';
    wx.transform(...s.placed.matrix);
    wx.drawImage(s.cut, 0, 0, s.take.cutout.width, s.take.cutout.height);
    x.save(); x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.85; x.drawImage(wide, 0, 0); x.restore();
  } else if (glow) { x.save(); x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.4; x.drawImage(glowOf(s), 0, 0); x.restore(); }
  const rim = strength ? rimOf(s, strength) : null;
  if (rim) {
    x.save();
    x.transform(...s.placed.matrix);
    x.globalCompositeOperation = 'screen';
    x.imageSmoothingQuality = 'high';
    x.drawImage(rim, 0, 0, s.take.cutout.width, s.take.cutout.height);
    x.restore();
  }
  return c;
}

window.done = (async () => {
  const W = 500, GAP = 10, HEAD = 34;
  for (const c of window.APP ? SAMPLE : window.SAMPLES ? SAMPLE : window.STRONG ? HARD : CASES) {
    const s = await build(c), H = s.placed.height, top = s.layout.foot.y - H, full = (W * s.set.height) / s.set.width;
    const [mx, my] = [s.layout.marks.top, s.layout.marks.foot].map((p) => s.placed.matrix[0] * p.x + s.placed.matrix[2] * p.y + s.placed.matrix[4]);
    const side = H * 0.42, area = { x: mx - side / 2, y: Math.max(0, top - side * 0.04) };
    const sheet = Object.assign(document.createElement('canvas'), { width: (W + GAP) * COLS.length - GAP, height: HEAD + full + GAP + W }), x = sheet.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, sheet.width, sheet.height);
    x.imageSmoothingQuality = 'high';
    COLS.forEach(([label, strength, dim, dark, glow], i) => {
      const p = window.APP ? paint({ ...s, finish: { ...s.finish, shade: strength, edgeLight: dim } }, 0, 0) : paint(s, strength, dim, dark, glow), X = i * (W + GAP);
      x.fillStyle = '#222'; x.font = '700 20px sans-serif'; x.fillText(label, X + 6, 24);
      x.drawImage(p, X, HEAD, W, full);
      x.drawImage(p, area.x, area.y, side, side, X, HEAD + full + GAP, W, W);
    });
    out[(window.APP ? '本体-' : '') + c.name] = sheet;
    Scene.close(s);
  }
})();

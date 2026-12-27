// 撮影ガイドの重ね合わせの計算（js/overlay.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Camera, Overlay, Guide } = load();

test('輪郭：明るさの変わり目が強く、平らな所は 0。上位 1% で 255 にそろえる', () => {
  const w = 40, h = 30, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = x < 20 ? 30 : 220, i = (y * w + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  const e = Overlay.edges(data, w, h);
  assert.equal(e.length, w * h);
  assert.equal(e[15 * w + 5], 0); // 平らな所
  assert.equal(e[15 * w + 35], 0);
  assert.equal(Math.max(...e), 255);
  assert.ok(e[15 * w + 19] > 200 && e[15 * w + 20] > 200); // 境目
  // 全体が同じ明るさでも、割り算で壊れない
  assert.ok(Overlay.edges(new Uint8ClampedArray(16 * 4).fill(128), 4, 4).every((v) => v === 0));
});

test('線の量：多いほど、弱い輪郭も線にする', () => {
  assert.ok(Overlay.edgeThreshold(100) < Overlay.edgeThreshold(45));
  assert.ok(Overlay.edgeThreshold(45) < Overlay.edgeThreshold(0));
  near(Overlay.edgeThreshold(100), 0.05, 1e-9);
});

test('映像の重ね方：背景と同じ大きさで写る。持ち方が違えば枠が余り、望遠の背景では拡大する', () => {
  const bg = { width: 3024, height: 4032, focal35: 26 };
  assert.deepEqual(plain(Overlay.videoScale(bg, 0, 0, 26)), [1, 1]); // 映像がまだない
  // 縦長の映像（3:4）と縦長の背景（3:4）：そのまま
  plain(Overlay.videoScale(bg, 1440, 1920, 26)).forEach((v) => near(v, 1, 1e-9));
  // 横長の映像（16:9）に横長の背景（4:3）：横を切る
  const wide = { ...bg, width: 4032, height: 3024 }, cut = Overlay.videoScale(wide, 1920, 1080, 26);
  near(cut[0], (4 / 3) / (16 / 9), 1e-9); near(cut[1], 1, 1e-9);
  // 持ち方が違う：画角の広い辺どうしが同じ大きさになる。背景の長い辺には映像が足りず（1 を超える）、短い辺は切れる
  const held = Overlay.videoScale(wide, 1440, 1920, 26), other = Overlay.videoScale(bg, 1920, 1440, 26);
  near(held[0], 4 / 3, 1e-9); near(held[1], 3 / 4, 1e-9); near(other[0], 3 / 4, 1e-9); near(other[1], 4 / 3, 1e-9);
  // 2倍の背景：半分の範囲を読む。0.5倍の背景は広げられない
  plain(Overlay.videoScale({ ...bg, focal35: 52 }, 1440, 1920, 26)).forEach((v) => near(v, 0.5, 1e-9));
  plain(Overlay.videoScale({ ...bg, focal35: 13 }, 1440, 1920, 26)).forEach((v) => near(v, 1, 1e-9));
});

test('ドールを置く円柱：足元の地面に立ち、上の円はドールの高さ。手前と奥に分ける', () => {
  const view = { width: 3024, height: 4032, f: 3000, pitch: -15, roll: 0 };
  const above = 70, height = 60, width = 18;
  const foot = Camera.project({ right: 0, forward: 150, down: above }, view);
  const c = Overlay.cylinder(foot, view, above, height, width);
  assert.ok(c);
  for (const ring of [c.bottom, c.top]) {
    assert.equal(ring.front.length, 25); assert.equal(ring.back.length, 25);
    // 手前と奥は、輪郭の同じ2点で始まり、同じ2点で終わる
    near(ring.front[0].x, ring.back[0].x, 1e-6); near(ring.front[24].y, ring.back[24].y, 1e-6);
  }
  // 足元の円の真ん中は、足元の点（手前の半分の真ん中は、足元より下＝カメラ側）
  const mid = (r) => ({ x: (r.front[0].x + r.front[24].x) / 2, y: (r.front[0].y + r.front[24].y) / 2 });
  near(mid(c.bottom).x, foot.x, 1); near(mid(c.bottom).y, foot.y, 2);
  assert.ok(c.bottom.front[12].y > c.bottom.back[12].y);
  // 上の円は、ドールの高さの所に投影される
  const head = Camera.project({ right: 0, forward: 150, down: above - height }, view);
  near(mid(c.top).y, head.y, 2);
  // 幅は直径に比例する（距離 150cm で 18cm → 写真の上でおよそ f × 18 / 距離）
  const span = Math.hypot(c.bottom.front[0].x - c.bottom.front[24].x, c.bottom.front[0].y - c.bottom.front[24].y);
  near(span, (3000 * width) / Math.hypot(150 * Math.cos(15 * Math.PI / 180) + above * Math.sin(15 * Math.PI / 180), 0), 40);
  // 見下ろして撮った背景では、下の円のほうが上の円より広い（手前と奥の開きが大きい）
  const open = (r) => r.front[12].y - r.back[12].y;
  assert.ok(open(c.bottom) > open(c.top));
  // 地平線より上の点には立てられない
  assert.equal(Overlay.cylinder({ x: 1512, y: 0 }, view, above, height, width), null);
});

test('円柱への光：光の来る側が明るく、影は反対へ伸び、矢印は光の来る方から差す', () => {
  const view = { width: 3024, height: 4032, f: 3000, pitch: -15, roll: 0 };
  const above = 70, height = 45, width = 18;
  const foot = Camera.project({ right: 0, forward: 150, down: above }, view);
  const c = Overlay.cylinder(foot, view, above, height, width);
  const at = (d, e = 40) => Overlay.sunlight(foot, view, above, height, width, d, e);
  const mean = (pts) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
  const rightEnd = (sides) => (c.bottom.front[0].x > c.bottom.front[24].x ? sides[0] : sides[23]);
  // 右から：右の面が明るく、左の面が陰。影は左へ、矢印は右から左下へ
  const right = at(90);
  assert.equal(right.sides.length, 24);
  assert.ok(rightEnd(right.sides) > 0.9);
  assert.ok(Math.min(...right.sides) < -0.9);
  assert.ok(mean(right.shadow).x < foot.x);
  assert.ok(right.arrow.from.x > right.arrow.to.x && right.arrow.from.y < right.arrow.to.y);
  // 奥から（逆光）：手前の面はどれも陰。影は手前（写真の下）へ伸びる
  const back = at(0);
  assert.ok(back.sides.every((v) => v < 0));
  assert.ok(mean(back.shadow).y > foot.y);
  // カメラの側から（順光）：手前の面はどれも明るい。影は奥へ伸びる
  const front = at(180);
  assert.ok(front.sides.every((v) => v > 0));
  assert.ok(mean(front.shadow).y < foot.y);
  // 太陽が低いほど影は長い。高さが分からなくても描ける
  const span = (l) => Math.max(...l.shadow.map((p) => p.x)) - Math.min(...l.shadow.map((p) => p.x));
  assert.ok(span(at(90, 35)) > span(at(90, 65)));
  assert.ok(at(90, null).shadow && at(90, null).arrow);
  assert.equal(Overlay.sunlight({ x: 1512, y: 0 }, view, above, height, width, 90, 40), null);
});

test('背景から view を作る。倍率か上下の傾きが分からなければ null', () => {
  const { Shot, Exif } = load();
  const { jpeg, photo } = require('./fixtures');
  const RAD = Math.PI / 180, pitch = -10;
  const info = Exif.shooting(Exif.parse(jpeg(photo({ accel: [0, -Math.cos(pitch * RAD), Math.sin(pitch * RAD)] })).buffer).tags);
  const set = { info, width: 3024, height: 4032, manual: {}, cameraHeight: 40 };
  const v = Guide.view(set), r = Shot.resolve(set);
  assert.equal(v.f, r.f); near(v.pitch, pitch, 0.5); assert.equal(v.width, 3024);
  assert.equal(Guide.view({ ...set, info: {} }), null);
});

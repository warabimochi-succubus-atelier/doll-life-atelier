// 短い動画：大きさ・背景をずらせるか・動き・雨と雪のくり返し・MP4 の形
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Video, VideoFx, Parallax, CameraMove, Motion, Mp4, Fall, Finish, Glass } = load();
const set = { width: 3000, height: 4000 };
const state = (layout = {}, finish = {}) => ({ set, layout: { part: 'full', foot: { x: 1500, y: 3400 }, ...layout }, finish: { ...Finish.initial({ weather: '曇り' }), ...finish }, fronts: [] });

test('動画の大きさ：縦横とも 16 の倍数で、H.264 のレベル 4.0 に収まり、範囲の外を写さない', () => {
  for (const [width, height] of [[3000, 4000], [4000, 3000], [3000, 3000], [3000, 5333], [4032, 1000], [400, 533], [777, 1311]]) {
    const v = Video.sizeOf({ width, height }), blocks = (v.width / 16) * (v.height / 16);
    assert.equal(v.width % 16, 0); assert.equal(v.height % 16, 0);
    assert.ok(blocks <= 8192 && blocks * Video.FPS <= 245760, `${v.width}×${v.height}`);
    assert.ok(v.x <= 1e-6 && v.y <= 1e-6 && v.x + width * v.f >= v.width - 1e-6 && v.y + height * v.f >= v.height - 1e-6);
    assert.ok(v.f <= 2.05);
  }
  assert.deepEqual(plain(Video.sizeOf(set)), { width: 1200, height: 1600, f: 0.4, x: 0, y: 0 });
});

test('背景をずらせるのは、足元が書き出す範囲に写っていないときだけ', () => {
  assert.equal(Video.blocked(state(), 'slideRight'), 'feet');
  assert.equal(Video.blocked(state(), 'in'), null);
  assert.equal(Video.blocked(state({ part: 'up' }), 'slideRight'), null);
  assert.equal(Video.blocked(state({ crop: { x: 900, y: 1500, width: 1200, height: 1600 } }), 'slideLeft'), null);
  assert.equal(Video.blocked(state({ crop: { x: 900, y: 2000, width: 1200, height: 1600 } }), 'slideLeft'), 'feet');
});

test('奥行きのある動きは、足元が地面にある構図で、奥行きを推定してあるときだけ', () => {
  const depthMap = { width: 30, height: 40, data: new Uint16Array(1200).fill(30000) };
  assert.equal(Video.blocked(state(), 'deepRight'), 'depth');
  assert.equal(Video.blocked({ ...state(), depthMap }, 'deepRight'), null);
  assert.equal(Video.blocked({ ...state({ part: 'up' }), depthMap }, 'deepLeft'), 'ground');
  assert.equal(Video.blocked({ ...state(), set: { ...set, template: 'hand' }, depthMap }, 'deepLeft'), 'ground');
  assert.equal(Video.blocked({ ...state(), depthMap: { ...depthMap, data: new Uint16Array(1200) } }, 'deepRight'), 'ground');
});

test('奥行きのずれの割合：足元と同じ距離は 0、無限遠は -1、近い所は +1 で止め、近い物の範囲を少し広げる', () => {
  const width = 21, height = 5, data = new Uint16Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = i % width === 10 ? 60000 : 0;
  const flat = Parallax.relief({ width, height, data: new Uint16Array(width * height).fill(20000) }, 20000);
  assert.ok(flat.data.every((v) => Math.abs(v) < 1e-6));
  const r = Parallax.relief({ width, height, data }, 20000).data;
  near(r[10], 1, 1e-6); near(r[9], 1, 1e-6); near(r[11], 1, 1e-6); near(r[0], -1, 1e-6); near(r[20], -1, 1e-6);
});

test('「動かさない」は、雨か雪があるときだけ', () => {
  assert.equal(Video.blocked(state(), 'none'), 'still');
  assert.equal(Video.blocked(state({}, { fall: 'snow', rain: 50 }), 'none'), null);
});

test('ドールが窓の内側なら、足元が写っていても背景をずらせる', () => {
  assert.equal(Video.blocked(state({}, { glass: 'in' }), 'slideRight'), null);
  assert.equal(Video.blocked(state({}, { glass: 'out' }), 'slideRight'), 'feet');
});

test('窓ガラスの水滴：静止画と同じ順（跡 → 付いた水滴 → 流れた水滴）で、数も同じ', () => {
  const v = { ...Glass.NONE, glass: 'in' }, list = VideoFx.water(set, v, 5), { runs, drops } = Glass.drops(set, v, 5);
  assert.equal(list.length / 6, runs.length * 8 + drops.length);
  assert.ok(list.every(Number.isFinite));
  const kind = (i) => list[i * 6 + 5];
  assert.ok(runs.every((_, i) => kind(i) === 1) && kind(runs.length) === 0);
  near(list[runs.length * 6], drops[0].x, 0.01);
  near(list[(runs.length + drops.length + 6) * 6 + 1], runs[0].y, 0.01);
});

test('飾りの枠：紙ごと 16 の倍数に収まり、写真の縦横比と余白の割合が静止画と同じ', () => {
  for (const crop of [null, { x: 0, y: 0, width: 3000, height: 2000 }, { x: 500, y: 500, width: 700, height: 700 }]) {
    for (const frame of ['none', 'border', 'instant']) {
      const v = Video.frameOf(state({ crop, deco: { frame } })), { box: b, photo: p, size } = v, c = crop ?? set;
      assert.equal(v.width % 16, 0); assert.equal(v.height % 16, 0);
      assert.ok((v.width / 16) * (v.height / 16) <= 8192);
      near(p.width / p.height, c.width / c.height, frame === 'none' ? 0.02 : 0.003);
      assert.ok(size.x <= 1e-6 && size.y <= 1e-6 && size.x + c.width * size.f >= p.width - 1e-6 && size.y + c.height * size.f >= p.height - 1e-6);
      if (frame === 'none') assert.deepEqual([p.x, p.y, p.width, p.height], [0, 0, v.width, v.height]);
      else for (const [got, want] of [[p.x, b.photo.x], [p.y, b.photo.y], [v.width - p.x - p.width, b.width - b.photo.x - b.photo.width], [v.height - p.y - p.height, b.height - b.photo.y - b.photo.height]]) assert.ok(got >= want * v.k - 1 && got <= want * v.k + 9, `${frame} ${got} ${want * v.k}`);
      near(b.photo.x * v.k + v.ox, p.x + (frame === 'none' ? size.x : 0), 1); // スタンプの置き場所の基準が、写真と合う
    }
  }
});

test('手前のぼけのずれ：はみ出した前景の切れ目は、写真の中に入らない', () => {
  assert.equal(Video.nearShift({ cx: 600, width: 200, height: 300, angle: 0 }, 1200, 40), 40);
  assert.equal(Video.nearShift({ cx: 90, width: 200, height: 300, angle: 0 }, 1200, 40), 10);
  assert.equal(Video.nearShift({ cx: 1115, width: 200, height: 300, angle: 0 }, 1200, 40), 15);
  near(Video.nearShift({ cx: 130, width: 200, height: 300, angle: Math.PI / 2 }, 1200, 40), 20, 1e-6);
});

test('背景を広げる倍率：いちばんずらしても、写真の端の外が写らない', () => {
  assert.equal(Video.widen({ x: 900, y: 0, width: 1200, height: 1600 }, set, 0.04), 1); // 左右に余りがあれば広げない
  for (const crop of [{ x: 0, width: 3000 }, { x: 0, width: 1000 }, { x: 1900, width: 1100 }]) {
    const k = Video.widen(crop, set, 0.06), c = crop.x + crop.width / 2, reach = crop.width * 0.56;
    assert.ok(c - c * k <= c - reach + 1e-6 && c + (set.width - c) * k >= c + reach - 1e-6);
    assert.ok(k > 1 && k <= 1.12 + 1e-6);
  }
});

test('カメラの動き：範囲はいつも絵の中に収まり、行って戻ると最初に戻る', () => {
  const size = { width: 1200, height: 1600 }, focus = { x: 700, y: 900 };
  for (const kind of ['in', 'out', 'right', 'left', 'up', 'down']) {
    for (const turn of [false, true]) {
      const view = CameraMove.create({ kind, zoom: 1.2, turn, seconds: 6, size, focus });
      for (let t = 0; t <= 6; t += 0.25) {
        const v = view(t);
        assert.ok(v.x <= 1e-6 && v.y <= 1e-6 && v.x + size.width * v.z >= size.width - 1e-6 && v.y + size.height * v.z >= size.height - 1e-6, `${kind} ${t}`);
      }
      const a = view(0), b = view(6);
      if (turn) for (const k of ['z', 'x', 'y']) near(b[k], a[k], 1e-6);
      else assert.ok(Math.abs(a.z - b.z) + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 0.1);
    }
  }
});

test('背景のずれ：片道は端から端へ、往復は最初に戻る', () => {
  near(CameraMove.sway('right', 0), 1, 1e-9); near(CameraMove.sway('right', 1), -1, 1e-9);
  near(CameraMove.sway('left', 0), -1, 1e-9); near(CameraMove.sway('left', 1), 1, 1e-9);
  near(CameraMove.sway('swing', 0), CameraMove.sway('swing', 1), 1e-9);
});

test('雨と雪：最初のコマは静止画と同じ位置で、終わりで元に戻る', () => {
  const v = { ...Fall.NONE, rain: 30 };
  for (const name of ['far', 'mid', 'near']) {
    const still = { rain: Fall.streaks(name, set, { ...v, fall: 'rain' }, 7), snow: Fall.flakes(name, set, { ...v, fall: 'snow' }, 7) };
    for (const fall of ['rain', 'snow']) {
      const move = Motion[fall](name, set, { ...v, fall }, 7, 6), a = move(0), b = move(6), c = move(3);
      assert.equal(a.length, still[fall].length);
      a.forEach((p, i) => { near(p.x, still[fall][i].x, 1e-3); near(p.y, still[fall][i].y, 1e-3); near(b[i].x, p.x, 1e-3); near(b[i].y, p.y, 1e-3); near(b[i].a, p.a, 1e-6); });
      assert.ok(a.some((p, i) => Math.abs(p.y - c[i].y) > 1));
    }
  }
});

test('MP4：箱の大きさが合い、コマの位置を正しく指し、日時も位置情報も入れない', () => {
  const samples = [{ data: Uint8Array.of(1, 2, 3), key: true }, { data: Uint8Array.of(4, 5), key: false }];
  const file = Buffer.from(Mp4.mux({ samples, avcC: Uint8Array.of(1, 100, 0, 40), width: 1200, height: 1600, fps: 30 }));
  const boxes = (from, to) => { const out = []; for (let at = from; at < to;) { const size = file.readUInt32BE(at); assert.ok(size >= 8 && at + size <= to); out.push({ type: file.toString('latin1', at + 4, at + 8), at, size }); at += size; } return out; };
  const top = boxes(0, file.length);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  assert.deepEqual([...file.subarray(top[2].at + 8)], [1, 2, 3, 4, 5]);
  assert.equal(file.readUInt32BE(file.indexOf('stco') + 12), top[2].at + 8);
  assert.deepEqual(boxes(top[1].at + 8, top[1].at + top[1].size).map((b) => b.type), ['mvhd', 'trak']); // udta（位置情報など）がない
  assert.equal(file.readUInt32BE(file.indexOf('mvhd') + 8), 0); // 作った日時
});

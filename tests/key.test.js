// アプリ内での切り抜き（js/key.js）。作った画像で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain, near } = require('./load');

const { Key } = load();

function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

const GREEN = [40, 180, 60], BLUE = [30, 70, 200];

// 布の前のドール（だ円）。paint(x, y) が色を返せば、その色で塗る
function photo(w, h, cloth, paint = () => null, seed = 1) {
  const rnd = random(seed), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, shade = 0.8 + 0.2 * (x / w); // 布のしわ・明るさのむら
      const c = paint(x, y) ?? cloth.map((v) => v * shade + (rnd() - 0.5) * 8);
      data.set([...c, 255], i);
    }
  }
  return data;
}
const at = (data, w, x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
const inEllipse = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;

test('布の色：縁の帯から緑か青を決める。緑か青でなければ見つからない', () => {
  const W = 200, H = 150;
  const g = Key.screen(photo(W, H, GREEN), W, H);
  assert.equal(g.blue, false);
  near(g.color[1], 162, 12, 'G');
  near(g.s0, Key.ratio(...GREEN, false), 0.05, 's0');
  const b = Key.screen(photo(W, H, BLUE), W, H);
  assert.equal(b.blue, true);
  assert.equal(Key.screen(photo(W, H, [128, 128, 128]), W, H), null);
  // 縁の半分が布の外（グレーの壁）：6 割に届かない
  const half = photo(W, H, GREEN, (x) => (x < W / 2 ? [120, 120, 120] : null));
  assert.equal(Key.screen(half, W, H), null);
});

test('スライダーの初めの値は、低 0.25・高 0.75', () => {
  const r = Key.range(Key.DEFAULTS);
  near(r.low, 0.25, 1e-9); near(r.high, 0.75, 1e-9);
  assert.ok(Key.range({ strength: 100, softness: 50 }).high < r.high); // 強いほど、布に遠い色まで透明にする
  assert.ok(Key.range({ strength: 50, softness: 0 }).high - Key.range({ strength: 50, softness: 0 }).low < 0.05);
});

test('切り抜く：布は透明、ドールは不透明。暗い髪も不透明、縁は半透明で布の色を取り除く', () => {
  const W = 240, H = 320, skin = [230, 200, 180], hair = [8, 8, 8], tip = [200, 150, 80];
  const mix = tip.map((v, j) => Math.round(v * 0.5 + GREEN[j] * 0.5));
  const data = photo(W, H, GREEN, (x, y) => {
    if (inEllipse(x, y, 120, 90, 40, 40)) return hair; // 黒髪（暗すぎて比が使えない）
    if (inEllipse(x, y, 120, 200, 50, 90)) return skin;
    if (y === 200 && x >= 170 && x < 176) return mix; // 毛先：布と半々に混ざった色
    if (x >= 20 && x < 50 && y >= 250 && y < 280) return [6, 15, 8]; // 布の暗いしわ（ドールに接しない）
    return null;
  });
  const cloth = Key.screen(data, W, H), r = Key.cut(data, W, H, cloth, Key.DEFAULTS);
  assert.equal(r.found, true);
  assert.equal(r.warnHoles, false);
  assert.equal(at(data, W, 5, 5)[3], 0); // 布
  assert.equal(at(data, W, 220, 300)[3], 0);
  assert.deepEqual(at(data, W, 120, 200), [...skin, 255]); // 肌（緑を含まないので色は変わらない）
  assert.equal(at(data, W, 120, 90)[3], 255); // 黒髪はドールに接するので不透明
  assert.equal(at(data, W, 35, 265)[3], 0); // 布だけに囲まれた暗い所は透明
  const [R, G, B, A] = at(data, W, 172, 200);
  assert.ok(A > 60 && A < 230, `毛先の不透明さ ${A}`);
  assert.ok(G <= Math.max(R, B), '緑が残らない');
  assert.ok(R > mix[0], '布の色を引くと、元の毛先の色に近づく');
});

test('緑が写り込んだ不透明な所は、緑を下げる', () => {
  const W = 120, H = 160, tinted = [180, 200, 170]; // 白い服に布の緑が写り込んだ
  const data = photo(W, H, GREEN, (x, y) => (inEllipse(x, y, 60, 90, 30, 50) ? tinted : null));
  Key.cut(data, W, H, Key.screen(data, W, H), Key.DEFAULTS);
  assert.deepEqual(at(data, W, 60, 90), [180, 180, 170, 255]);
});

test('掃除：ドールと、離れた大きい塊だけを残す。画面の端の物と小さいごみは消す', () => {
  const W = 300, H = 300;
  const data = photo(W, H, GREEN, (x, y) => {
    if (inEllipse(x, y, 120, 160, 40, 100)) return [200, 160, 150]; // ドール
    if (inEllipse(x, y, 230, 230, 20, 20)) return [90, 90, 200]; // 手に持った小物（離れているが大きい）
    if (x < 3 && y > 100 && y < 200) return [150, 150, 150]; // 布の外が写った所（端に接する）
    if (inEllipse(x, y, 240, 60, 3, 3)) return [120, 100, 90]; // ごみ
    return null;
  });
  const cloth = Key.screen(data, W, H), r = Key.cut(data, W, H, cloth, Key.DEFAULTS);
  assert.equal(r.found, true);
  assert.equal(at(data, W, 120, 160)[3], 255);
  assert.equal(at(data, W, 230, 230)[3], 255);
  assert.equal(at(data, W, 1, 150)[3], 0);
  assert.equal(at(data, W, 240, 60)[3], 0);
});

test('ドールの中に抜けた所が多いと知らせる。何もなければ見つからない', () => {
  const W = 200, H = 260;
  const data = photo(W, H, GREEN, (x, y) => {
    if (inEllipse(x, y, 100, 130, 25, 25)) return null; // 緑のリボン（抜ける）
    if (inEllipse(x, y, 100, 130, 60, 110)) return [220, 190, 170];
    return null;
  });
  const r = Key.cut(data, W, H, Key.screen(data, W, H), Key.DEFAULTS);
  assert.equal(r.warnHoles, true);
  near(r.holes, (25 * 25) / (60 * 110 - 25 * 25), 0.03, '穴の割合');
  const empty = photo(W, H, GREEN);
  assert.equal(plain(Key.cut(empty, W, H, Key.screen(empty, W, H), Key.DEFAULTS)).found, false);
});

test('48MP の写真は受け付けない。24MP までは受け付ける', () => {
  assert.equal(Key.tooLarge(8064, 6048), true);
  assert.equal(Key.tooLarge(5712, 4284), false);
  assert.equal(Key.tooLarge(4032, 3024), false);
});

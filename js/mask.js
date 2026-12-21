// 前景マスク（草の中・枝葉の中にドールを置く）の計算。画面（DOM）に依存しない。
// マスクは背景写真に重なる小さい画像（長辺 EDGE 画素）で、3つの塗り方を別々に持つ。
//   color：塗った範囲のうち、緑の画素（草や葉）だけを手前にする
//   dry：塗った範囲のうち、枯れ草の色（黄色や茶色）の画素だけを手前にする
//   whole：塗った範囲をそのまま手前にする（枝など、色で選べない物）
// 手前にする強さは、描くときに背景の画素ごとに max(color × 緑らしさ, dry × 枯れ草らしさ, whole) で決める。
// 1枚だけのマスク（{ width, height, data }。0〜255）もここで扱う。切り抜きの消しブラシ（erase。切り抜きに重なる）と、
// 背景をくっきり残す所（sharp。背景に重なる）、濡らす所（wet。背景に重なる。js/wet.js）、雪を積もらせる所（snow・dust。背景に重なる。js/snow.js）に使う
const Mask = (() => {
  const EDGE = 1024;
  const SOFT = 0.35; // ブラシの縁をぼかす幅（半径に対する割合）

  function size({ width, height }) {
    const k = EDGE / Math.max(width, height);
    return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
  }
  function create(bgSize) {
    const { width, height } = size(bgSize);
    return { width, height, color: new Uint8Array(width * height), dry: new Uint8Array(width * height), whole: new Uint8Array(width * height) };
  }

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // 緑らしさ（0〜1）。緑が赤と青のどちらよりも、どれだけ強いか。暗すぎる所は選ばない
  const key = (r, g, b) => smooth(4, 22, g - Math.max(r, b)) * smooth(10, 28, g);
  // 枯れ草らしさ（0〜1）。赤が青よりどれだけ強いか。砂利・アスファルト・壁は赤と青がほぼ同じなので選ばない。緑が赤より強い所（緑の草）と、暗すぎる所も選ばない
  const dryKey = (r, g, b) => smooth(14, 34, r - b) * smooth(-10, 0, r - g) * smooth(10, 28, g);
  // 背景の画素の色と、3つの塗り方の強さ（0〜255）から、手前にする強さ（0〜1）を決める
  const strength = (r, g, b, color, dry, whole) => Math.max(color ? (color / 255) * key(r, g, b) : 0, dry ? (dry / 255) * dryKey(r, g, b) : 0, whole / 255);

  // 線分 a→b（マスクの画素）に沿って、半径 radius（マスクの画素）のブラシが触れる画素ごとに paint(i, 強さ 0〜1) を呼ぶ。縁はぼかす
  function brush(width, height, a, b, radius, paint) {
    const r = Math.max(0.5, radius), soft = Math.max(0.5, r * SOFT);
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - r)), x1 = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x) + r));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - r)), y1 = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y) + r));
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5, t = len2 ? clamp(((px - a.x) * dx + (py - a.y) * dy) / len2, 0, 1) : 0;
        const d = Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy)), v = clamp((r - d) / soft, 0, 1);
        if (v) paint(y * width + x, v);
      }
    }
  }

  // 前景マスクを塗る。mode：'color' | 'dry' | 'whole' | 'erase'（戻す）
  function stroke(m, a, b, radius, mode) {
    brush(m.width, m.height, a, b, radius, (i, v) => {
      if (mode === 'erase') { for (const arr of [m.color, m.dry, m.whole]) arr[i] = Math.round(arr[i] * (1 - v)); }
      else { const arr = m[mode]; arr[i] = Math.max(arr[i], Math.round(v * 255)); }
    });
  }

  // 塗ってある範囲（マスクの画素）。なければ null。前景マスクにも1枚だけのマスクにも使える
  function bounds(m) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < m.height; y++) {
      for (let x = 0; x < m.width; x++, i++) {
        if (m.data ? !m.data[i] : !m.color[i] && !m.dry[i] && !m.whole[i]) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  // 背景の画素（RGBA）と、同じ大きさに広げたマスク（RGBA。R に color、G に whole、B に dry）から、手前に描く画像を作る。
  // bg の不透明さを書き換える（手前にしない所は透明）
  function apply(bg, cover) {
    for (let i = 0; i < bg.length; i += 4) {
      bg[i + 3] = Math.round(255 * strength(bg[i], bg[i + 1], bg[i + 2], cover[i], cover[i + 2], cover[i + 1]));
    }
  }

  // 保存してあったマスクを、今の背景の大きさに合うか確かめて返す（合わなければ null）。前の版で保存したマスクには dry がないので、塗っていないものとする
  function restore(saved, bgSize) {
    const s = size(bgSize);
    if (!saved || saved.width !== s.width || saved.height !== s.height || saved.color?.length !== s.width * s.height || saved.whole?.length !== s.width * s.height) return null;
    return { width: s.width, height: s.height, color: new Uint8Array(saved.color), dry: saved.dry?.length === s.width * s.height ? new Uint8Array(saved.dry) : new Uint8Array(s.width * s.height), whole: new Uint8Array(saved.whole) };
  }

  // ---- 1枚だけのマスク（切り抜きの消しブラシ・くっきり残す所・濡らす所） ----

  // 画像の大きさ（切り抜きか背景）に重なる、空のマスク
  function createSingle(imageSize) {
    const { width, height } = size(imageSize);
    return { width, height, data: new Uint8Array(width * height) };
  }
  // 塗る（remove が false）か、塗った所を戻す（true）。level は塗る強さ（0〜1）
  function strokeSingle(m, a, b, radius, remove, level = 1) {
    brush(m.width, m.height, a, b, radius, (i, v) => { m.data[i] = remove ? Math.round(m.data[i] * (1 - v)) : Math.max(m.data[i], Math.round(v * level * 255)); });
  }
  // 塗った所があるか
  const painted = (m) => Boolean(m?.data.some((v) => v));
  // 切り抜き全体に重なる画素（RGBA。width×height）の不透明さに、（1 − 消した強さ）を掛ける。消しマスクの最も近い画素を使う
  function applyErase(rgba, width, height, m) {
    for (let y = 0; y < height; y++) {
      const row = Math.min(m.height - 1, Math.floor(((y + 0.5) * m.height) / height)) * m.width;
      for (let x = 0; x < width; x++) {
        const e = m.data[row + Math.min(m.width - 1, Math.floor(((x + 0.5) * m.width) / width))];
        if (e) { const o = (y * width + x) * 4 + 3; rgba[o] = Math.round(rgba[o] * (1 - e / 255)); }
      }
    }
  }
  // 保存してあったマスクを、今の画像の大きさに合うか確かめて返す（合わなければ null）
  function restoreSingle(saved, imageSize) {
    const s = size(imageSize);
    if (!saved || saved.width !== s.width || saved.height !== s.height || saved.data?.length !== s.width * s.height) return null;
    return { width: s.width, height: s.height, data: new Uint8Array(saved.data) };
  }

  return { EDGE, size, create, key, dryKey, strength, stroke, bounds, apply, restore, createSingle, strokeSingle, painted, applyErase, restoreSingle };
})();

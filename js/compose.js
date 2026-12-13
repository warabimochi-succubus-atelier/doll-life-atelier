// 合成の計算：切り抜きの印、ドールの大きさと置き方。画面（DOM）に依存しない
//
// layout（ドール写真ごとに保存する、置き方の設定）
//   foot … 背景写真の中の足元 { x, y }（画素）
//   auto … 大きさを、足元の位置から計算した大きさに連動させるか
//   base … 連動させないとき（計算できないときも）の、もとになる大きさ（背景の画素）
//   factor … 計算した大きさ（または base）に掛ける倍率
//   rotation … 自動の傾き補正に加える回転（度。プラスが時計回り）
//   flip … 左右反転
//   heightMode … 切り抜きの上端から足元までの高さを何とみなすか。height 身長 / full 帽子込み / custom 数値
//   customHeight … custom のときの高さ（cm）
//   surfaceHeight … ドールを置く面の、地面からの高さ（cm）
//   marks … 切り抜きの印 { top, foot }（切り抜きの画素）。まだ決めていなければ null
const Compose = (() => {
  const RAD = Math.PI / 180;
  const MAX_EDGE = 4032; // 書き出す画像の長辺の上限（画素）。これより大きい Canvas は iPhone の Safari で扱えないことがある
  const FACTOR = [0.25, 4]; // 大きさの微調整の範囲
  const ROTATION = 45; // 回転の微調整の範囲（±度）
  const HEIGHT_RANGE = [1, 300], SURFACE_RANGE = [0, 300]; // cm

  // 切り抜きの不透明な部分から、囲む枠 box と印を決める。
  // data：縦横 width × height に縮めた画像の RGBA。戻り値は縮めた画像の画素。不透明な部分がなければ null
  function findMarks(data, width, height) {
    const rows = [];
    let left = width, right = -1;
    for (let y = 0; y < height; y++) {
      let a = -1, b = -1, n = 0;
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] < 128) continue;
        if (a < 0) a = x;
        b = x;
        n++;
      }
      if (n < 2) continue; // 1画素だけの行は、切り抜きのごみとみなす
      rows.push({ y, a, b });
      left = Math.min(left, a);
      right = Math.max(right, b);
    }
    if (!rows.length) return null;
    const top = rows[0].y, bottom = rows.at(-1).y + 1;
    // 印の左右の位置は、上端・下端に近い行の真ん中（足元は、両足の間）
    const middle = (part) => (Math.min(...part.map((r) => r.a)) + Math.max(...part.map((r) => r.b)) + 1) / 2;
    const band = Math.max(1, (bottom - top) * 0.03);
    return {
      box: { left, top, right: right + 1, bottom },
      top: { x: middle(rows.filter((r) => r.y < top + band)), y: top },
      foot: { x: middle(rows.filter((r) => r.y >= bottom - band)), y: bottom },
    };
  }

  // 置き方の初めの設定。足元は、写真の下寄りの中央
  const initial = (set) => ({
    foot: { x: set.width / 2, y: set.height * 0.85 }, auto: true, base: set.height * 0.3, factor: 1, rotation: 0, flip: false,
    heightMode: 'height', customHeight: null, surfaceHeight: 0, marks: null,
  });

  // 切り抜きの上端から足元までの、実際の高さ（cm）。決まらないときは null
  function realHeight(layout, doll) {
    if (layout.heightMode === 'custom') return layout.customHeight;
    if (!doll) return null;
    return layout.heightMode === 'full' ? doll.fullHeight : doll.height;
  }

  const viewOf = (photo, r) => (r.f && r.pitch !== null ? { width: photo.width, height: photo.height, f: r.f, pitch: r.pitch, roll: r.roll } : null);

  // 点 p に行列 m（Canvas の setTransform と同じ並び）を掛ける
  const apply = ([a, b, c, d, e, f], p) => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });

  // 置き方を計算する。doll は登録したドール（選んでいなければ null）
  // 戻り値：
  //   computed … 計算した大きさ（背景の画素）。求められないときは null で、reason に理由
  //     （missing 背景の倍率か傾きが不明 / doll 高さが決まっていない / camera・horizon・head は js/scale.js）
  //   height … 実際に使う大きさ（背景の画素）、distance … カメラからの距離（cm）
  //   matrix … 切り抜きの画素 → 背景の画素の変換、frame … 計算した大きさの枠の4つの角（背景の画素）
  function place({ set, take, doll, layout, box }) {
    const bg = Shot.resolve(set), view = viewOf(set, bg);
    const real = realHeight(layout, doll);
    const r = !view ? { ok: false, reason: 'missing' } : !real ? { ok: false, reason: 'doll' }
      : Scale.doll(layout.foot, view, { cameraHeight: set.cameraHeight, dollHeight: real, surfaceHeight: layout.surfaceHeight });
    const computed = r.ok ? r.height : null;
    const height = (layout.auto && computed ? computed : layout.base) * layout.factor;

    // ドール写真の左右の傾きを戻して立たせ、背景の左右の傾きに合わせて傾ける
    const dollRoll = Shot.resolve(take).roll ?? 0, bgRoll = bg.roll ?? 0;
    const { top, foot } = layout.marks;
    const c0 = Math.cos(-dollRoll * RAD), s0 = Math.sin(-dollRoll * RAD);
    const upright = Math.max(1, (foot.x - top.x) * s0 + (foot.y - top.y) * c0); // 立たせたときの、印の上下の間隔
    const k = height / upright, flip = layout.flip ? -1 : 1;
    const turn = (bgRoll + layout.rotation) * RAD, c1 = Math.cos(turn), s1 = Math.sin(turn);
    // 行列 = 背景の傾き × 反転 × ドール写真の傾きを戻す × 拡大
    const a = k * (c1 * flip * c0 - s1 * s0), b = k * (s1 * flip * c0 + c1 * s0);
    const c = k * (-c1 * flip * s0 - s1 * c0), d = k * (-s1 * flip * s0 + c1 * c0);
    const matrix = [a, b, c, d, layout.foot.x - a * foot.x - c * foot.y, layout.foot.y - b * foot.x - d * foot.y];

    let frame = null;
    if (computed && box) {
      const w = ((box.right - box.left) * computed) / upright, cb = Math.cos(bgRoll * RAD), sb = Math.sin(bgRoll * RAD);
      const corner = (x, y) => ({ x: layout.foot.x + x * cb - y * sb, y: layout.foot.y + x * sb + y * cb });
      frame = [corner(-w / 2, 0), corner(-w / 2, -computed), corner(w / 2, -computed), corner(w / 2, 0)];
    }
    return { computed, reason: r.ok ? null : r.reason, height, distance: r.ok ? r.distance : null, matrix, frame };
  }

  // 足元を見下ろす角度（照合用）。背景とドール写真のどちらも分かるときだけ返す
  function lookDown({ set, take }) {
    const layout = take.layout, cut = take.cutout;
    if (!layout?.marks || !cut) return null;
    // 切り抜きの中の位置が元の写真の位置と同じなのは、画素数が同じときだけ
    if (cut.width !== take.width || cut.height !== take.height) return null;
    const bg = viewOf(set, Shot.resolve(set)), doll = viewOf(take, Shot.resolve(take));
    return bg && doll ? { bg: Camera.lookDown(layout.foot, bg), doll: Camera.lookDown(layout.marks.foot, doll) } : null;
  }

  // 書き出す大きさ
  function outputSize({ width, height }) {
    const k = Math.min(1, MAX_EDGE / Math.max(width, height));
    return { width: Math.round(width * k), height: Math.round(height * k) };
  }

  return { findMarks, initial, place, lookDown, outputSize, apply, FACTOR, ROTATION, HEIGHT_RANGE, SURFACE_RANGE };
})();

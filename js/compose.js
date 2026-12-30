// 合成の計算：切り抜きの印、ドールの大きさと置き方。画面（DOM）に依存しない
//
// layout（ドール写真ごとに保存する、置き方の設定）
//   part … 写っている範囲。full 全身（足元まで） / up アップ（足元が写っていない）
//   foot … 背景写真の中の足元 { x, y }（画素）。アップでは、切り抜きの下端の印を置く位置。全身でも、手前に寄せると写真の下の外に出る
//   upper … 足元が写真の下の外に出ているときの、写っている部分の真ん中 { x, y（背景の画素）, at（足元から上端までの割合） }。置くたびに計算する
//   auto … 大きさを、足元の位置から計算した大きさに連動させるか
//   base … 連動させないとき（計算できないときも）の、もとになる大きさ（背景の画素）
//   factor … 計算した大きさ（または base）に掛ける倍率
//   rotation … 自動の傾き補正に加える回転（度。プラスが時計回り）
//   flip … 左右反転
//   heightMode … 切り抜きの上端から足元までの高さを何とみなすか。height 身長 / custom 数値
//   customHeight … custom のときの高さ（cm）
//   surfaceHeight … ドールを置く面の、地面からの高さ（cm）
//   life・lifeAuto … 見立ての身長（js/life.js）
//   marks … 切り抜きの印 { top, foot }（切り抜きの画素）。まだ決めていなければ null
const Compose = (() => {
  const RAD = Math.PI / 180;
  const MAX_EDGE = 4032; // 書き出す画像の長辺の上限（画素）。これより大きい Canvas は iPhone の Safari で扱えないことがある
  const FACTOR = [0.25, 4]; // 大きさの微調整の範囲
  const MIN_LOOK_DOWN = 1; // 地面とみなす、地面を見る角度の下限（度）。地平線のすぐ下では、わずかな動きで大きさが大きく変わるため
  const ROTATION = 45; // 回転の微調整の範囲（±度）
  const HEIGHT_RANGE = [1, 300], SURFACE_RANGE = [0, 300]; // cm
  const NEAR = 0.5; // 家で撮った距離が、背景のドールまでの距離のこの割合より近ければ、遠近感が合わないことを知らせる（仮の目安）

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

  // 切り抜きが、元の写真の端で切れている辺 { bottom, left, right }。box は findMarks の戻り値。
  // 写真の端で切れた輪郭はまっすぐなので、端のすぐ内側の列に不透明な画素が多く並ぶ（足先や髪の輪郭では少ない）
  function findCut(data, width, height, box) {
    const w = box.right - box.left, h = box.bottom - box.top, inset = (size) => Math.max(1, Math.round(size * 0.004));
    const solid = (x, y) => data[(y * width + x) * 4 + 3] >= 128;
    const share = (n, at) => { let k = 0; for (let i = 0; i < n; i++) if (at(i)) k++; return k / n; };
    const row = Math.max(box.top, box.bottom - 1 - inset(h)), l = Math.min(box.right - 1, box.left + inset(w)), r = Math.max(box.left, box.right - 1 - inset(w));
    return {
      bottom: box.bottom >= height * 0.99 && share(w, (i) => solid(box.left + i, row)) >= 0.5,
      left: box.left <= width * 0.01 && share(h, (i) => solid(l, box.top + i)) >= 0.3,
      right: box.right >= width * 0.99 && share(h, (i) => solid(r, box.top + i)) >= 0.3,
    };
  }

  // 置き方の初めの設定。足元は、撮影ガイドでドールを置く位置を決めていればそこ、なければ写真の下寄りの中央（高さは背景の種類による。js/life.js）
  const initial = (set) => ({
    part: 'full', foot: set.spot ? { ...set.spot } : { x: set.width / 2, y: set.height * Life.first(set).y }, auto: true, base: set.height * Life.first(set).tall, factor: 1, rotation: 0, flip: false,
    heightMode: 'height', customHeight: null, surfaceHeight: 0, marks: null,
    life: 0, lifeAuto: false,
  });

  // 切り抜きの上端から足元までの、実際の高さ（cm）。決まらないときは null
  function realHeight(layout, doll) {
    if (layout.heightMode === 'custom') return layout.customHeight;
    return doll?.height ?? null;
  }

  // 0.94.0 までの「帽子込み」（full）で保存した置き方を、同じ高さの数値にして、大きさを変えない
  const withoutHat = (layout, doll) => (layout.heightMode !== 'full' ? layout : doll?.fullHeight ? { ...layout, heightMode: 'custom', customHeight: doll.fullHeight } : { ...layout, heightMode: 'height' });

  const viewOf = (photo, r) => (r.f && r.pitch !== null ? { width: photo.width, height: photo.height, f: r.f, pitch: r.pitch, roll: r.roll, slope: r.slope } : null);

  // 点 p に行列 m（Canvas の setTransform と同じ並び）を掛ける
  const apply = ([a, b, c, d, e, f], p) => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });

  // 置き方を計算する。doll は登録したドール（選んでいなければ null）
  // 戻り値：
  //   computed … 計算した大きさ（背景の画素）。求められないときは null で、reason に理由
  //     （missing 背景の倍率か傾きが不明 / focal アップで、背景かドール写真の倍率が不明 / doll 高さが決まっていない / camera・horizon・head は js/scale.js）
  //   height … 実際に使う大きさ（背景の画素）、distance … カメラからの距離（cm。アップでは null）
  //   grow … 実物の何倍の大きさか、life … 何cmの人の大きさに当たるか（どちらも、全身で大きさを計算できるときだけ。ほかは null）
  //   matrix … 切り抜きの画素 → 背景の画素の変換、frame … 計算した大きさの枠の4つの角（背景の画素）
  function place({ set, take, doll, layout, box }) {
    const bg = Shot.resolve(set), view = viewOf(set, bg);
    const real = realHeight(layout, doll), shot = Shot.resolve(take), person = Life.ratio({ set, layout, doll });

    // ドール写真の左右の傾きを戻して立たせ、背景の左右の傾きに合わせて傾ける
    const dollRoll = shot.roll ?? 0, bgRoll = bg.roll ?? 0;
    const { top, foot } = layout.marks;
    const c0 = Math.cos(-dollRoll * RAD), s0 = Math.sin(-dollRoll * RAD);
    const upright = Math.max(1, (foot.x - top.x) * s0 + (foot.y - top.y) * c0); // 立たせたときの、印の上下の間隔

    // アップは足元の位置も写っている高さも分からないので、ドール写真を撮ったときの距離のまま背景の前に置いた大きさにする。
    // 同じ距離の物の写る大きさは f に比例する。写真アプリの切り抜きは余白を取るだけで縮めないので、1画素の大きさは元の写真と同じ
    const r = layout.part === 'up' ? (bg.f && shot.f ? { ok: true, height: (upright * bg.f) / shot.f, distance: null } : { ok: false, reason: 'focal' })
      : !view ? { ok: false, reason: 'missing' } : !real ? { ok: false, reason: 'doll' }
      : Scale.doll(layout.foot, view, { cameraHeight: set.cameraHeight, dollHeight: real * person, surfaceHeight: layout.surfaceHeight });
    const computed = r.ok ? r.height : null;
    const height = (layout.auto && computed ? computed : layout.base) * layout.factor;
    const k = height / upright, flip = layout.flip ? -1 : 1;
    const turn = (bgRoll + layout.rotation) * RAD, c1 = Math.cos(turn), s1 = Math.sin(turn);
    // 行列 = 背景の傾き × 反転 × ドール写真の傾きを戻す × 拡大
    const a = k * (c1 * flip * c0 - s1 * s0), b = k * (s1 * flip * c0 + c1 * s0);
    const c = k * (-c1 * flip * s0 - s1 * c0), d = k * (-s1 * flip * s0 + c1 * c0);
    const matrix = [a, b, c, d, layout.foot.x - a * foot.x - c * foot.y, layout.foot.y - b * foot.x - d * foot.y];

    let frame = null;
    if (computed && box && layout.part === 'up') {
      // 切り抜きの左右の真ん中に足元がないので、切り抜きの枠をそのまま使う
      const q = computed / height, at = (x, y) => { const p = apply(matrix, { x, y }); return { x: layout.foot.x + (p.x - layout.foot.x) * q, y: layout.foot.y + (p.y - layout.foot.y) * q }; };
      frame = [at(box.left, box.bottom), at(box.left, box.top), at(box.right, box.top), at(box.right, box.bottom)];
    } else if (computed && box) {
      // 足元の印が切り抜きの左右の真ん中にないとき（片足が手前にあるなど）も、枠が切り抜きに重なるようにする
      const q = computed / upright, sides = [(box.left - foot.x) * q * flip, (box.right - foot.x) * q * flip], start = Math.min(...sides), end = Math.max(...sides), cb = Math.cos(bgRoll * RAD), sb = Math.sin(bgRoll * RAD);
      const corner = (x, y) => ({ x: layout.foot.x + x * cb - y * sb, y: layout.foot.y + x * sb + y * cb });
      frame = [corner(start, 0), corner(start, -computed), corner(end, -computed), corner(end, 0)];
    }
    const grow = computed && layout.part !== 'up' ? (person * height) / computed : null, body = Life.body(layout, doll);
    return { computed, reason: r.ok ? null : r.reason, height, distance: r.ok ? r.distance : null, grow, life: grow && body ? body * grow : null, matrix, frame };
  }

  // 足元を地面の上に収める。地平線（の少し下）より上なら、真下の地面まで下げる。
  // 背景の倍率や傾きが分からないときと、真下にも地面がないときは、そのまま返す
  function onGround(foot, set) {
    const view = viewOf(set, Shot.resolve(set));
    if (!view) return foot;
    const ok = (y) => Camera.groundAngle({ x: foot.x, y }, view) >= MIN_LOOK_DOWN;
    if (ok(foot.y) || !ok(set.height)) return foot;
    let above = foot.y, below = set.height;
    while (below - above > 0.5) { const y = (above + below) / 2; if (ok(y)) below = y; else above = y; }
    return { x: foot.x, y: below };
  }

  // 手前に寄せられる、足元の高さ（背景の画素）の下限。写真の下の端より外まで出せるが、ドールが大きくなりすぎる所と、見えなくなる所では止める
  const LOWEST = { tall: 3.5, top: 0.85 }; // ドールの大きさの上限と、上端の位置の下限（写真の高さに対する割合）
  function lowest(state) {
    const { set, layout } = state, H = set.height;
    if (layout.part === 'up') return Infinity;
    const ok = (y) => {
      const r = place({ ...state, layout: { ...layout, foot: { x: layout.foot.x, y } } });
      if (layout.auto && (r.reason === 'head' || r.reason === 'horizon')) return false;
      return r.height <= H * LOWEST.tall && apply(r.matrix, layout.marks.top).y <= H * LOWEST.top;
    };
    if (!ok(H)) return H;
    let above = H, below = H * (1 + LOWEST.tall);
    while (below - above > 0.5) { const y = (above + below) / 2; if (ok(y)) above = y; else below = y; }
    return above;
  }
  // 大きさやカメラの高さを変えて、寄せられる所より手前になった足元を戻す
  function keepNear(state) {
    const { set, layout } = state, { foot } = layout;
    return layout.part === 'up' || foot.y <= set.height ? foot : { x: foot.x, y: Math.min(foot.y, lowest(state)) };
  }

  // 足元を、カメラから見た向きのまま、距離 distance（cm）の所へ動かした位置。計算できないときは今の足元
  function atDistance(state, distance) {
    const { set, layout } = state, view = viewOf(set, Shot.resolve(set)), above = set.cameraHeight - layout.surfaceHeight;
    const g = view && above > 0 ? Camera.groundPoint(layout.foot, view, above) : null;
    if (!g) return layout.foot;
    const k = distance / Math.hypot(g.right, g.forward), p = { right: g.right * k, forward: g.forward * k };
    const q = Camera.project({ ...p, down: above - Camera.riseAt(p, view) }, view) ?? { x: layout.foot.x, y: Infinity };
    const foot = onGround({ x: Math.min(set.width, Math.max(0, q.x)), y: Math.min(q.y, set.height * (1 + LOWEST.tall)) }, set);
    return keepNear({ ...state, layout: { ...layout, foot } });
  }
  // 距離を選べる範囲 [近い, 遠い]（cm）。計算できないときは null
  const FAR = 3000;
  function distances(state) {
    const { set, layout } = state, view = viewOf(set, Shot.resolve(set)), above = set.cameraHeight - layout.surfaceHeight;
    const g = view && above > 0 && layout.part !== 'up' ? Camera.groundPoint({ x: layout.foot.x, y: lowest(state) }, view, above) : null;
    if (!g) return null;
    const near = Math.hypot(g.right, g.forward);
    return [near, Math.max(near * 1.01, Math.min(FAR, above / Math.tan(MIN_LOOK_DOWN * RAD)))];
  }

  // 足元が写真の下の外に出ているときの、写っている部分の真ん中（layout.upper の形）と、写っている割合 share。出ていなければ null
  function upperOf({ set, layout }, { matrix }) {
    const { foot } = layout, H = set.height;
    if (layout.part === 'up' || foot.y <= H) return null;
    const top = apply(matrix, layout.marks.top), long = foot.y - top.y;
    if (!(long > 0)) return null;
    const y0 = Math.max(0, top.y), y = (y0 + H) / 2, at = (foot.y - y) / long;
    return { x: foot.x + (top.x - foot.x) * at, y, at, share: Math.max(0, (H - y0) / long) };
  }

  // 足元の周りの地面（置く面）に引く、ます目の線。カメラの高さや坂が合っているかを、写真の道や物と見比べるため。
  // 戻り値：{ size（1ますの大きさ cm）, lines（背景の画素での線の両端） }。計算できないときは null
  const GRID = [5, 10, 20, 50, 100, 200, 500];
  function grid({ set, layout }) {
    const view = viewOf(set, Shot.resolve(set)), above = set.cameraHeight - layout.surfaceHeight;
    const g = view && layout.part !== 'up' && above > 0 ? Camera.groundPoint(layout.foot, view, above) : null;
    if (!g) return null;
    const c = Math.cos(view.pitch * RAD), s = -Math.sin(view.pitch * RAD), depth = (p) => p.forward * c + p.down * s;
    const size = GRID.find((v) => (v * view.f) / depth(g) >= set.width * 0.09) ?? GRID.at(-1), min = depth(g) * 0.05;
    const turn = (view.slope?.along ?? view.slope?.direction ?? 0) * RAD; // 道の線から坂を求めたときは、道に沿わせる
    const at = (x, y) => {
      const p = { right: g.right + size * (x * Math.cos(turn) + y * Math.sin(turn)), forward: g.forward + size * (y * Math.cos(turn) - x * Math.sin(turn)) };
      return { ...p, down: above - Camera.riseAt(p, view) };
    };
    const lines = [];
    const add = (a, b) => {
      const da = depth(a), db = depth(b);
      if (da < min && db < min) return;
      const t = (min - da) / (db - da), cut = { right: a.right + (b.right - a.right) * t, forward: a.forward + (b.forward - a.forward) * t, down: a.down + (b.down - a.down) * t }; // カメラの手前で切る
      lines.push([da < min ? cut : a, db < min ? cut : b].map((p) => Camera.project(p, view)));
    };
    for (let i = -8; i <= 8; i++) add(at(i, -10), at(i, 16));
    for (let i = -10; i <= 16; i++) add(at(-8, i), at(8, i));
    return { size, lines };
  }

  // 切り抜きの辺の両端を、背景の画素で返す
  const edge = (matrix, box, side) => (side === 'bottom' ? [[box.left, box.bottom], [box.right, box.bottom]] : [[box[side], box.top], [box[side], box.bottom]])
    .map(([x, y]) => apply(matrix, { x, y }));

  // アップの初めの位置。切り抜きが元の写真のままの大きさなら、ドール写真と同じ構図に置く。
  // 余白を取ってあれば元の位置が分からないので、切れている辺を背景の端に合わせる。どちらも、下の切れ目は背景の外に出す。
  // 引数は place と同じものに、cut（findCut の戻り値）を加える
  function upFoot({ cut, ...state }) {
    const { set, take, box, layout } = state, same = take.cutout?.width === take.width && take.cutout?.height === take.height;
    const { matrix } = place({ ...state, layout: { ...layout, part: 'up', foot: { x: 0, y: 0 } } }); // 足元を原点に置いたとき
    const foot = { x: set.width / 2, y: 0 };
    if (same) {
      const c = apply(matrix, { x: take.width / 2, y: take.height / 2 });
      foot.x = set.width / 2 - c.x;
      foot.y = set.height / 2 - c.y;
    }
    const xs = (side) => edge(matrix, box, side).map((p) => p.x);
    if (cut.left && !cut.right) { const x = -Math.max(...xs('left')); foot.x = same ? Math.min(foot.x, x) : x; }
    if (cut.right && !cut.left) { const x = set.width - Math.min(...xs('right')); foot.x = same ? Math.max(foot.x, x) : x; }
    if (cut.bottom || !same) foot.y = Math.max(foot.y, set.height - Math.min(...edge(matrix, box, 'bottom').map((p) => p.y)));
    return foot;
  }

  // 切り抜きの切れている辺が、背景の中に見えているか。辺の両端が背景の同じ側の外にあれば、見えていない。
  // shown(点)：その点にドールを描くか（窓の中に置くときは、ガラスの中だけ）
  function cutVisible({ set, box, cut }, matrix, shown = null) {
    const t = Math.max(set.width, set.height) * 0.003;
    return ['bottom', 'left', 'right'].some((side) => {
      if (!cut[side]) return false;
      const ps = edge(matrix, box, side), all = (f) => ps.every(f);
      return !(all((p) => p.x <= t) || all((p) => p.x >= set.width - t) || all((p) => p.y <= t) || all((p) => p.y >= set.height - t))
        && (!shown || Array.from({ length: 41 }, (_, i) => i / 40).some((k) => shown({ x: ps[0].x + (ps[1].x - ps[0].x) * k, y: ps[0].y + (ps[1].y - ps[0].y) * k })));
    });
  }

  // 足元を見下ろす角度（照合用）。手前に寄せて足元が写真の外に出ているときは、写っている部分の真ん中どうしで比べる。足元の写っていないアップでは使えない。背景とドール写真のどちらも分かるときだけ返す
  function lookDown({ set, take }) {
    const layout = take.layout, cut = take.cutout;
    if (!layout?.marks || !cut || layout.part === 'up') return null;
    // 切り抜きの中の位置が元の写真の位置と同じなのは、画素数が同じときだけ
    if (cut.width !== take.width || cut.height !== take.height) return null;
    const bg = viewOf(set, Shot.resolve(set)), doll = viewOf(take, Shot.resolve(take));
    if (!bg || !doll) return null;
    const { upper, marks: { top, foot } } = layout, t = upper?.at ?? 0;
    return { bg: Camera.lookDown(upper ?? layout.foot, bg), doll: Camera.lookDown({ x: foot.x + (top.x - foot.x) * t, y: foot.y + (top.y - foot.y) * t }, doll) };
  }

  // 家でドールを撮った距離（cm。カメラからドールまでの水平の距離）。全身で、ドールの高さと写真の倍率が分かるときだけ求める。
  // 切り抜きが元の写真と同じ画素数なら、印の位置への視線から求める（足元と頭のてっぺんを結ぶ線が、まっすぐ立っているとみなす）。
  // 余白を取ってあれば写真の中の位置が分からないので、f × 高さ ÷ 写っている高さ（画素）でおおよそ求める
  function homeDistance({ take, doll, layout }) {
    const real = realHeight(layout, doll), cut = take.cutout, shot = Shot.resolve(take);
    if (layout.part === 'up' || !layout.marks || !real || !shot.f) return null;
    const { top, foot } = layout.marks, view = viewOf(take, shot);
    if (view && cut?.width === take.width && cut?.height === take.height) {
      const a = Camera.ray(foot, view), b = Camera.ray(top, view);
      const k = a.down / Math.hypot(a.right, a.forward) - b.down / Math.hypot(b.right, b.forward);
      return k > 0 ? real / k : null;
    }
    const roll = (shot.roll ?? 0) * RAD, upright = (foot.x - top.x) * Math.sin(-roll) + (foot.y - top.y) * Math.cos(-roll);
    return upright > 0 ? (shot.f * real) / upright : null;
  }

  // 背景のドールまでの距離 far と、家で撮った距離 home（どちらも cm）を比べる。near：家のほうがかなり近い。
  // grow：実物の何倍に置くか。大きく置くほど、家では近くから撮ったものが同じ見え方になる（want：家で撮るとよい距離）
  const distanceGap = (far, home, grow = 1) => (far > 0 && home > 0 ? { far, home, want: far / grow, near: home < (far / grow) * NEAR } : null);

  // 書き出す大きさ
  function outputSize({ width, height }) {
    const k = Math.min(1, MAX_EDGE / Math.max(width, height));
    return { width: Math.round(width * k), height: Math.round(height * k) };
  }

  return { withoutHat, findMarks, findCut, initial, place, onGround, lowest, keepNear, atDistance, distances, upperOf, grid, upFoot, cutVisible, lookDown, homeDistance, distanceGap, outputSize, apply, MAX_EDGE, FACTOR, ROTATION, HEIGHT_RANGE, SURFACE_RANGE };
})();

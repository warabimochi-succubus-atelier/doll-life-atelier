// 合成の仕上げの計算：影・接地影、色合わせ、縁の色かぶり除去、ぼかし。画面（DOM）に依存しない。
// iPhone の Safari では Canvas の filter が使えないことがあるので、画素の並びを自分で計算する
const Finish = (() => {
  const RAD = Math.PI / 180;

  // 調整の項目。値は 0〜100（signed は −100〜100、min と max があればその間）
  const GROUPS = [
    { id: 'color', title: '色合わせ', items: [
      { key: 'brightness', label: '明るさ', signed: true }, { key: 'contrast', label: 'コントラスト', signed: true },
      { key: 'warmth', label: '色温度（右が暖色）', signed: true }, { key: 'saturation', label: '彩度', signed: true },
    ] },
    { id: 'shadow', title: '影', items: [{ key: 'shadowTo', label: '影の伸びる向き', min: -180, max: 180, step: 5 }, { key: 'shadowLong', label: '影の長さ（ドールの高さに対する割合）', min: 10, max: 300, step: 5 }, { key: 'shadow', label: '影の濃さ' }, { key: 'softness', label: '影のぼかし' }, { key: 'contact', label: '接地影（足元の濃い影）' }] },
    { id: 'light', title: '光の当たり方', items: [
      { key: 'sunSide', label: '光の当たる側を明るく（立体的に）' }, { key: 'skyShade', label: '影の側に空の色を乗せる' },
      { key: 'shade', label: '逆光の陰（ドール全体を暗くする）' }, { key: 'edgeLight', label: '光の縁（太陽の側の輪郭を光らせる）' },
    ] },
    { id: 'edge', title: '輪郭のなじませ', items: [{ key: 'defringe', label: '縁の色かぶりを取る' }, { key: 'wrap', label: '縁に背景の光を回り込ませる' }, { key: 'soften', label: 'くっきり具合を背景に合わせる' }] },
    { id: 'blur', title: '背景のぼかし', items: [{ key: 'blur', label: 'ぼかしの強さ' }] },
  ];

  // 天候メモごとの初めの値（仮の値。実写で調整する）。夜はまだ決めていないので、色は変えない
  const NEUTRAL = { brightness: 0, contrast: 0, warmth: 0, saturation: 0, sunSide: 0, skyShade: 0, wrap: 0, shade: 0, edgeLight: 0 };
  // 曇り・雨・日陰は、向きのない影（shadowSource: 'soft'）。影の濃さで広い影、接地影で足の輪郭に沿う影を決める。
  // 影の初めの値 30 は、試作の期待画像の明るさ（背景に対する比）に合わせた。明るさ・コントラスト・色温度・彩度も、
  // 試作（白い服を基準に合わせた色）に、ドールの所の色の分かれ方が一番近くなる値（prototypes/harmonize-check/cloudy.py）
  const CLOUDY = { shadowSource: 'soft', shadow: 30, contact: 30, softness: 70, brightness: 14, contrast: -19, warmth: -25, saturation: 0, sunSide: 0 };
  // 室内：窓や照明の光は広がっているので、向きのない影にする。部屋は屋外より暗く、床の色も濃いので、ドールは少し暗く、影は濃くする。
  // 部屋の写真で、手で合わせた値から決めた（仮の値）
  const INDOOR = { ...NEUTRAL, shadowSource: 'soft', shadow: 60, contact: 85, softness: 70, brightness: -12 };
  const WEATHER = {
    晴れ: { shadow: 55, softness: 15, brightness: 10, contrast: 10, warmth: 10, saturation: 5, sunSide: 30, skyShade: 30 },
    夕方: { shadow: 50, softness: 25, brightness: 0, contrast: 5, warmth: 25, saturation: 5, sunSide: 30, skyShade: 20 },
    曇り: CLOUDY, 雨: CLOUDY, 日陰: CLOUDY,
    夜: { ...NEUTRAL, shadow: 0, softness: 50 },
    室内: INDOOR,
  };

  // 仕上げの初めの値。
  // tint（Scene.tintOf の戻り値）があれば、明るさと色温度は天候メモの代わりにそれを使う。
  // depth が true（距離に応じてぼかせる）なら、遠くのぼかしを 50 から始める。新しく作る仕上げは blurDepth を持つ（前の版の仕上げは一様にぼかす）。
  // くっきり具合（soften）は 0 から始め、利用者が決める（前の版の仕上げに soften がなくても 0＝見た目を変えない）
  function initial({ weather }, tint = null, depth = false) {
    return { ...NEUTRAL, shadowSource: 'pseudo', shadow: 40, softness: 30, contact: 60, defringe: 50, blur: depth ? DEPTH_INITIAL : 0, blurDepth: true, wrap: 25, soften: 0, ...WEATHER[weather], ...(tint ? { brightness: tint.brightness, warmth: tint.warmth } : {}) };
  }

  // 保存した仕上げ saved（なければ null）を、初めの値 first に重ねる。
  // 前の版で保存した仕上げは見た目を変えない：blurDepth がなければ背景を一様にぼかし、shadowSource がなければ太陽の向きから作る影（初めの値から引き継がない）。
  // 0.99.19 までの「実写の影」（shadowSource: 'real'）だけは、影の作り方と濃さを、天候に合わせた初めの値に替える（濃さ 100 のままでは濃すぎるため）
  function restore(first, saved) {
    if (!saved) return { ...first };
    const { shadowSource, shadow, contact, softness } = saved.shadowSource === 'real' ? first : { ...first, ...saved, shadowSource: saved.shadowSource ?? 'pseudo' };
    return { ...first, ...saved, blurDepth: Boolean(saved.blurDepth), shadowSource, shadow, contact, softness };
  }

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const RELIEF = 0.04; // ふくらみを作るぼかしの幅（切り抜きの長辺に対する割合）
  const RIM = 0.008; // 背景の光を回り込ませる幅（同じ）

  // ---- ぼかし ----

  // 値の並び（1画素に channels 個）をぼかす。同じ幅の平均を3回重ねて、ガウスぼかしに近づける（標準偏差は約 radius + 0.5）。
  // 端の外側は、端の値が続いているとみなす（edge が false なら 0）
  function blur(data, width, height, channels, radius, edge = true) {
    let from = Float32Array.from(data), to = new Float32Array(data.length);
    const r = Math.round(radius);
    if (r < 1) return from;
    const n = 2 * r + 1;
    const pass = (count, step, lines, lineStep) => {
      for (let l = 0; l < lines; l++) {
        for (let c = 0; c < channels; c++) {
          const base = l * lineStep + c, end = base + (count - 1) * step;
          const at = (i) => (i < 0 ? (edge ? from[base] : 0) : i >= count ? (edge ? from[end] : 0) : from[base + i * step]);
          let sum = 0;
          for (let i = -r; i <= r; i++) sum += at(i);
          for (let i = 0; i < count; i++) {
            to[base + i * step] = sum / n;
            sum += at(i + r + 1) - at(i - r);
          }
        }
      }
      [from, to] = [to, from];
    };
    for (let k = 0; k < 3; k++) {
      pass(width, channels, height, width * channels);
      pass(height, width * channels, width, channels);
    }
    return from;
  }

  // 背景のぼかしの強さ（標準偏差）を、写真の長辺に対する割合で返す
  const blurSigma = (strength) => (strength / 100) * 0.0125;

  // ---- 距離に応じた背景ぼかし ----
  // 地面の点までの奥行きは Camera.toward に反比例する。toward は写真の中で直線的に変わるので、足元で 1、地平線で 0 になる s も直線的に変わる。
  // ぼかしの割合は min(1, |1 − s|)（s < 0、つまり地平線より上は 1）。足元と同じ距離で 0、無限遠で 1
  const DEPTH_INITIAL = 50;
  const DEPTH_SIGMA = 0.0023; // 値 50 での無限遠のぼかしの標準偏差（背景に置いたドールの高さに対する割合）
  const DEPTH_LEVELS = [0, 0.25, 0.5, 0.75, 1]; // ぼかした背景を作る段（無限遠に対する割合）

  // 距離に応じてぼかせるか：アップでなく、背景の倍率と上下の傾きが分かるとき（仮の値では奥行きを決めない）
  function depthReady(set, part) {
    if (part === 'up') return false;
    const r = Shot.resolve(set);
    return r.f !== null && r.pitch !== null;
  }

  // 無限遠のぼかしの標準偏差（背景の画素）。背景に置いたドールの高さ height に比例させる（置く距離を変えても合う）
  const depthSigma = (height, strength) => height * DEPTH_SIGMA * (strength / DEPTH_INITIAL);

  // 距離に応じたぼかしの決め方。height は背景に置いたドールの高さ（背景の画素）、strength はスライダーの値。
  // 戻り値：{ sigma（無限遠のぼかしの標準偏差。背景の画素）, from（s = 0 の点）, to（s = 2 の点） }。使えないときは null
  function depth({ set, layout, height }, strength) {
    if (!depthReady(set, layout.part)) return null;
    const r = Shot.resolve(set), view = { width: set.width, height: set.height, f: r.f, pitch: r.pitch, roll: r.roll, slope: r.slope };
    const t = (x, y) => Camera.toward(Camera.ray({ x, y }, view), view);
    const c = t(0, 0), a = (t(set.width, 0) - c) / set.width, b = (t(0, set.height) - c) / set.height, t0 = t(layout.foot.x, layout.foot.y), n = a * a + b * b;
    if (!(t0 > 0) || !(n > 0)) return null;
    const at = (s) => ({ x: layout.foot.x + ((s - 1) * t0 * a) / n, y: layout.foot.y + ((s - 1) * t0 * b) / n });
    return { sigma: depthSigma(height, strength), from: at(0), to: at(2) };
  }

  // 段 k（1〜）のぼかした背景を、1つ前の段の上にどれだけ重ねるか。from（0）から to（1）までのグラデーションの [位置, 重ねる割合]。
  // 割合が段 k−1 と k の間なら、その間で直線的に変わる
  function depthStops(k) {
    const lo = DEPTH_LEVELS[k - 1], hi = DEPTH_LEVELS[k];
    return [[0, 1], [(1 - hi) / 2, 1], [(1 - lo) / 2, 0], [(1 + lo) / 2, 0], [(1 + hi) / 2, 1], [1, 1]];
  }

  // ---- 影 ----

  const ASSUMED = { focal35: 26, lookDown: 20, elevation: 45, horizon: 0.45 }; // 撮影情報が足りないときに仮に置く値
  const MIN_WIDTH = 0.7; // 真横からの光での、影の幅の下限（正面からの光のときに対する割合）
  const MIN_ELEVATION = 8; // 太陽がこれより低いときは、影が伸びすぎないようにこの高さとみなす（度）

  // 背景のカメラ（足りない撮影情報は仮の値）。上下の傾きが分からなければ、足元を見下ろす角度が仮の値になる傾きとみなす
  function viewOf({ set, layout }) {
    const view = cameraOf(set);
    if (view.pitch === null) {
      view.pitch = 0;
      view.pitch = Camera.lookDown(layout.foot, view) - ASSUMED.lookDown;
    }
    return view;
  }
  function cameraOf(set) {
    const bg = Shot.resolve(set);
    return { width: set.width, height: set.height, f: bg.f ?? Camera.focalPixels(set.width, set.height, ASSUMED.focal35), pitch: bg.pitch, roll: bg.roll, slope: bg.slope };
  }

  // ドールの立っている地面と、カメラの関係。height は画面上のドールの大きさ（背景の画素）。
  // 戻り値：{ view, above（置く面からのカメラの高さ）, right, forward（足元の位置）, tall（ドールの高さ） }（cm）。
  // 足元が地面の上にないときと、足元の写っていないアップでは null
  function ground({ set, layout, height }) {
    if (layout.part === 'up') return null;
    const view = viewOf({ set, layout });
    // 仮の高さ 60cm での大きさと比べて、画面上の大きさを cm に直す
    const r = Scale.doll(layout.foot, view, { cameraHeight: set.cameraHeight, dollHeight: 60, surfaceHeight: layout.surfaceHeight });
    if (!r.ok) return null;
    const above = set.cameraHeight - layout.surfaceHeight, { right, forward } = Camera.groundPoint(layout.foot, view, above);
    return { view, above, right, forward, tall: (60 * height) / r.height };
  }

  // 影の付け方。resolved は Shot.resolve の戻り値。direction が null なら太陽の影は付けない
  function sun(resolved, weather) {
    const { direction } = Guide.light(resolved, weather);
    const e = resolved.sunElevation;
    return { direction, elevation: e === null ? ASSUMED.elevation : Math.max(MIN_ELEVATION, e), assumed: e === null };
  }

  // ---- 手で決める影（shadowSource: 'manual'。照明・窓の光など、太陽でない光の影） ----
  // shadowTo：影の伸びる向き（カメラから見て 0 が奥、90 が右、±180 が手前、−90 が左。度）、shadowLong：平らな地面での影の長さ（ドールの高さに対する %）

  const LONG = { min: 10, max: 300 };
  const turn = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;
  // 選んだときの初めの値：太陽の向きが分かればその影と同じに、分からなければ右手前へ短めに伸ばす
  function manualFrom({ direction, elevation }) {
    if (direction === null) return { shadowTo: 135, shadowLong: 60 };
    const round = (v) => Math.round(v / 5) * 5;
    return { shadowTo: round(turn(direction + 180)), shadowLong: clamp(round(100 / Math.tan(elevation * RAD)), LONG.min, LONG.max) };
  }
  // 仕上げに使う光。手で決めた影なら、その影になる光（sun と同じ形）、ほかは太陽（sunLight）
  function lightOf(finish, sunLight) {
    if (finish.shadowSource !== 'manual') return sunLight;
    const { shadowTo, shadowLong } = { ...manualFrom(sunLight), ...finish };
    return { direction: turn(shadowTo + 180), elevation: Math.atan(100 / clamp(shadowLong, LONG.min, LONG.max)) / RAD, assumed: false };
  }
  // 向きの言い方（8方向）
  const towardText = (deg) => ['奥', '右奥', '右', '右手前', '手前', '左手前', '左', '左奥'][((Math.round(deg / 45) % 8) + 8) % 8];

  // 立っているドールの板（足元が原点。u：右、z：上。cm）→ 切り抜きの画素。matrix は Compose.place の戻り値
  function board({ g, height, matrix: [a, b, c, d], marks }) {
    const t = (g.view.roll || 0) * RAD, s = height / g.tall, det = a * d - b * c;
    const inverse = (x, y) => [(d * x - c * y) / det, (a * y - b * x) / det];
    const [ux, uy] = inverse(Math.cos(t) * s, Math.sin(t) * s), [zx, zy] = inverse(Math.sin(t) * s, -Math.cos(t) * s);
    const n = ux * zy - uy * zx;
    return {
      at: (u, z) => ({ x: marks.foot.x + u * ux + z * zx, y: marks.foot.y + u * uy + z * zy }),
      from: (p) => { const x = p.x - marks.foot.x, y = p.y - marks.foot.y; return { u: (x * zy - y * zx) / n, z: (y * ux - x * uy) / n }; },
    };
  }

  // 切り抜きの不透明さ（0〜1）を読む関数を作る。mask：{ data（不透明さだけの並び 0〜255）, width, height, scale（切り抜きの画素 → mask の画素） }
  const sampler = ({ data, width, height, scale }) => (p) => {
    const x = Math.floor(p.x * scale), y = Math.floor(p.y * scale);
    return x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x] / 255;
  };

  // 地面の点（足元からの位置。cm）の値 value(right, forward) を、写真に写る形で描く。
  // points は描く範囲を決める地面の点、sigma はぼかし（背景の画素）、edge は描く画像の長辺の上限。
  // 戻り値：{ data（濃さ 0〜255）, width, height, x, y, scale（1画素が背景の何画素か） }。写真の外なら null
  function cast(g, points, value, sigma, edge) {
    const { view, above } = g, margin = sigma * 3 + 2;
    let box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [right, forward] of points) {
      const at = { right: g.right + right, forward: g.forward + forward };
      const p = Camera.project({ ...at, down: above - Camera.riseAt(at, view) }, view);
      // カメラの後ろまで伸びているときは、写真全体を調べる
      box = p ? [Math.min(box[0], p.x), Math.min(box[1], p.y), Math.max(box[2], p.x), Math.max(box[3], p.y)] : [0, 0, view.width, view.height];
      if (!p) break;
    }
    const x0 = clamp(box[0] - margin, 0, view.width), y0 = clamp(box[1] - margin, 0, view.height);
    const w = clamp(box[2] + margin, 0, view.width) - x0, h = clamp(box[3] + margin, 0, view.height) - y0;
    if (!(w >= 1 && h >= 1)) return null;
    const scale = Math.max(1, Math.max(w, h) / edge), width = Math.ceil(w / scale), height = Math.ceil(h / scale);
    // 視線は写真の中の位置に対して直線的に変わるので、3点から求めて足していく
    const o = Camera.ray({ x: x0 + scale / 2, y: y0 + scale / 2 }, view);
    const px = Camera.ray({ x: x0 + scale * 1.5, y: y0 + scale / 2 }, view), py = Camera.ray({ x: x0 + scale / 2, y: y0 + scale * 1.5 }, view);
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const part = (k) => o[k] + (px[k] - o[k]) * x + (py[k] - o[k]) * y;
        const r = { right: part('right'), forward: part('forward'), down: part('down') }, t = Camera.toward(r, view);
        if (t <= 0) continue; // 地平線より上
        const k = above / t;
        data[y * width + x] = 255 * value(r.right * k - g.right, r.forward * k - g.forward);
      }
    }
    return { data: blur(data, width, height, 1, sigma / scale, false), width, height, x: x0, y: y0, scale };
  }

  // 太陽の影：ドールのシルエットを、太陽と反対の向きの地面に倒す。
  // args：{ g（ground の戻り値）, layout, height, matrix, box, mask, sun, softness, edge }
  function shadow({ g, layout, height, matrix, box, mask, sun: { direction, elevation }, softness, edge }) {
    const b = board({ g, height, matrix, marks: layout.marks }), alpha = sampler(mask);
    const soft = softness / 100, rise = (right, forward) => Camera.riseAt({ right, forward }, g.view); // 足元から見た、坂の高さ
    // 影の伸びる向き（右, 前）と、それに垂直な向き
    const dx = -Math.sin(direction * RAD), dy = -Math.cos(direction * RAD);
    // 下り坂に伸びる影は長くなる。太陽が低いときと同じく、伸びすぎないようにする
    const tan = Math.max(Math.tan(elevation * RAD), Math.tan(MIN_ELEVATION * RAD) - rise(dx, dy)), fall = tan + rise(dx, dy);
    const side = Math.abs(direction) <= 90 ? 1 : -1, nx = -dy * side, ny = dx * side;
    // 影の幅の向き w = across × n + along × d。影の付け根が足元に合うように、ドールの左右と同じ向きにする。
    // 真横に近い光では影が線につぶれるので、影の伸びる向きとの間を 45° 以上あける
    const across = Math.max(MIN_WIDTH, Math.abs(Math.cos(direction * RAD))), along = Math.sign(dx) * Math.sqrt(1 - across * across);
    const wx = across * nx + along * dx, wy = across * ny + along * dy;
    const corners = [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]].map(([x, y]) => b.from({ x, y }));
    const points = corners.flatMap(({ u, z }) => [z, 0].map((v) => { const l = Math.max(0, v - rise(u * wx, u * wy)) / fall; return [u * wx + l * dx, u * wy + l * dy]; }));
    return cast(g, points, (right, forward) => {
      const u = (right * nx + forward * ny) / across, far = right * dx + forward * dy - u * along, z = far * tan + rise(right, forward);
      if (far < 0 || z < 0) return 0;
      const a = alpha(b.at(u, z));
      return a && a * (1 - soft * 0.6 * Math.min(1, z / g.tall)); // やわらかい影ほど、足元から離れると薄くなる
    }, height * (0.002 + soft * 0.05), edge);
  }

  // 接地影：足元に接している部分のすぐ下の、濃い影
  // ---- 向きのない影（曇り・雨・日陰・室内） ----
  // 画面上で描く（地面に投影しない）。大きさは背景に置いたドールの高さ H に対する割合（試作の値）
  const SOFT = {
    band: 0.03, // 足の輪郭に沿う影に使う、列ごとのいちばん下の不透明な画素から上の幅
    reach: 0.08, // いちばん下の不透明な画素が足元の印からこれより上の列（手やすそ）は使わない
    // ただし、far より下で、足元の印から左右 side までにあり、その少し上（up）での横のつながりが wide 以下なら、奥の足とみなして使う（すそは横に広い）
    back: { far: 0.16, side: 0.25, up: 0.015, wide: 0.2 },
    layers: [{ offset: 0.0027, sigma: 0.0027, density: 0.9 }, { offset: 0.0053, sigma: 0.0074, density: 0.75 }, { offset: 0.0085, sigma: 0.018, density: 0.6 }],
    gain: 1.35, // 足の輪郭に沿う影は、ぼかしたあとの値をこの倍にして 1 で止める（細い足でも薄くなりすぎないように）
    // 服の下の広い影（楕円のぼかし。中心は足元より up 上）。試作の exp(−(x/a)²) の a は 横 22.9%・縦 7.2% なので、標準偏差はその 1/√2
    wide: { up: 0.029, sx: 0.229 / Math.SQRT2, sy: 0.072 / Math.SQRT2, density: 0.55 },
  };

  // 向きのない影。shadow（広い影）と contact（足の輪郭に沿う影）はスライダーの値（0〜100）。height は H、matrix は Compose.place の戻り値。
  // 戻り値は cast と同じ形 { data, width, height, x, y, scale }。描けないときは null
  function soft({ layout, height: H, matrix, mask, shadow, contact, edge }) {
    const [a, b, c, d, e, f] = matrix, det = a * d - b * c;
    if (!det || !(H > 0) || (!shadow && !contact)) return null;
    const foot = { x: a * layout.marks.foot.x + c * layout.marks.foot.y + e, y: b * layout.marks.foot.x + d * layout.marks.foot.y + f };
    const toCut = (X, Y) => { const x = X - e, y = Y - f; return { x: (d * x - c * y) / det, y: (a * y - b * x) / det }; };
    const { band, reach, back, layers, gain, wide } = SOFT, last = layers.at(-1), alpha = sampler(mask);
    // 描く範囲：広い影の 3σ と、足の輪郭を調べる高さ
    const half = (3 * wide.sx + 0.5) * H, left = foot.x - half, top = foot.y - Math.max(back.far + band, wide.up + 3 * wide.sy) * H;
    const bottom = foot.y + Math.max(3 * wide.sy - wide.up, last.offset + 3 * last.sigma) * H;
    const scale = Math.max((2 * half) / Math.max(edge, 768), H * 0.001), W = Math.ceil((2 * half) / scale), R = Math.ceil((bottom - top) / scale);
    const at = (i, j) => alpha(toCut(left + (i + 0.5) * scale, top + (j + 0.5) * scale));
    // 列ごとに、いちばん下の不透明な画素から上へ band H までの不透明さ
    const feet = new Float32Array(W * R), rows = Math.max(1, Math.round((band * H) / scale));
    let x0 = Infinity, x1 = -Infinity;
    const isBack = (i, low) => {
      if (Math.abs(left + (i + 0.5) * scale - foot.x) > back.side * H) return false;
      const j = Math.max(0, low - Math.round((back.up * H) / scale)), most = (back.wide * H) / scale;
      let a = i, b = i;
      while (b - a <= most && a > 0 && at(a - 1, j) > 0.5) a--;
      while (b - a <= most && b < W - 1 && at(b + 1, j) > 0.5) b++;
      return b - a <= most;
    };
    for (let i = 0; i < W; i++) {
      let low = -1;
      for (let j = R - 1; j >= 0 && low < 0; j--) if (at(i, j) > 0.5) low = j;
      const above = low < 0 ? Infinity : foot.y - (top + (low + 0.5) * scale);
      if (above > back.far * H || (above > reach * H && !isBack(i, low))) continue;
      x0 = Math.min(x0, i); x1 = Math.max(x1, i);
      for (let j = Math.max(0, low - rows + 1); j <= low; j++) feet[j * W + i] = at(i, j);
    }
    if (x1 < 0) return null;
    // 画面の下へずらしてぼかした3枚と、広い影を重ねる：1 −（1 − a）（1 − b）…
    const keep = new Float32Array(W * R).fill(1);
    if (contact) {
      for (const { offset, sigma, density } of layers) {
        const dy = Math.round((offset * H) / scale), moved = new Float32Array(W * R);
        for (let j = 0; j + dy < R; j++) moved.set(feet.subarray(j * W, (j + 1) * W), (j + dy) * W);
        const blurred = blur(moved, W, R, 1, (sigma * H) / scale - 0.5, false), k = density * (contact / 100);
        for (let i = 0; i < keep.length; i++) keep[i] *= 1 - Math.min(1, blurred[i] * gain) * k;
      }
    }
    if (shadow) {
      const cx = left + ((x0 + x1 + 1) / 2) * scale, cy = foot.y - wide.up * H, sx = wide.sx * H, sy = wide.sy * H, k = wide.density * (shadow / 100);
      for (let j = 0; j < R; j++) {
        const v = (top + (j + 0.5) * scale - cy) / sy;
        for (let i = 0; i < W; i++) { const u = (left + (i + 0.5) * scale - cx) / sx; keep[j * W + i] *= 1 - k * Math.exp(-(u * u + v * v) / 2); }
      }
    }
    const data = new Uint8ClampedArray(W * R);
    for (let i = 0; i < data.length; i++) data[i] = Math.round((1 - keep[i]) * 255);
    return { data, width: W, height: R, x: left, y: top, scale };
  }

  function contact({ g, layout, height, matrix, box, mask, edge }) {
    const b = board({ g, height, matrix, marks: layout.marks }), alpha = sampler(mask);
    const us = [[box.left, box.bottom], [box.right, box.bottom], [box.left, box.top], [box.right, box.top]].map(([x, y]) => b.from({ x, y }).u);
    const min = Math.min(...us), max = Math.max(...us), N = 128, depth = g.tall * 0.035;
    // 足元から高さ 4% までのどこかに、切り抜きがある幅
    const near = Array.from({ length: N }, (_, i) => {
      let v = 0;
      for (let k = 0; k <= 4; k++) v = Math.max(v, alpha(b.at(min + ((max - min) * (i + 0.5)) / N, g.tall * (0.002 + k * 0.0095))));
      return v;
    });
    return cast(g, [[min, -depth * 2], [max, -depth * 2], [min, depth * 2], [max, depth * 2]],
      (right, forward) => (near[Math.floor(((right - min) / (max - min)) * N)] ?? 0) * Math.exp(-((forward / depth) ** 2)), height * 0.01, edge);
  }

  // ---- 色合わせ ----

  // 切り抜きの形から、ふくらみの向き（法線）を推し量る。不透明さをぼかすと、縁から内側へなめらかに上がる「ふくらみ」になる。
  // その傾きを法線にする。縁は横を向き、内側はカメラを向く。alpha：不透明さ（0〜255）の並び。
  // 戻り値：{ nx, ny, nz }（x は右、y は下、z はカメラの向きが正）
  function relief(alpha, width, height) {
    const r = Math.max(2, Math.round(Math.max(width, height) * RELIEF));
    const h = blur(Float32Array.from(alpha, (a) => a / 255), width, height, 1, r);
    const n = width * height, nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n), s = r * 2.5;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        const gx = (h[i + (x < width - 1 ? 1 : 0)] - h[i - (x > 0 ? 1 : 0)]) / 2, gy = (h[i + (y < height - 1 ? width : 0)] - h[i - (y > 0 ? width : 0)]) / 2;
        const a = -gx * s, b = -gy * s, len = Math.hypot(a, b, 1);
        nx[i] = a / len; ny[i] = b / len; nz[i] = 1 / len;
      }
    }
    return { nx, ny, nz };
  }

  // data（RGBA の並び）を書き換える。
  // light：光の来る向き { x, y, z }（切り抜きの中の向き。z はカメラの側が正）か null。
  // shape：relief の戻り値。あれば、光の当たる側をふくらみの向きで明るくする（縁が光の側を向く所ほど明るく、逆光では縁が光る）。
  // なければ、切り抜き全体に一方向の明るさの差を付ける
  // v.shade（逆光の陰）：全体に同じ割合で掛けて暗くする。明るさ（ガンマ）では暗くならない白い髪や服にも効く
  // sky（skyColor の戻り値）：影の側（光の当たる側を明るくする式で暗くなる所）に乗せる空の色。v.skyShade の強さで
  function adjust(data, width, height, v, light, shape = null, sky = null) {
    const gamma = 2 ** (-v.brightness / 100), slope = 1 + (v.contrast / 100) * 0.8, warm = (v.warmth / 100) * 0.15, sat = 1 + v.saturation / 100;
    const table = [1 + warm, 1, 1 - warm].map((gain) => Float32Array.from({ length: 256 }, (_, i) => clamp((((i / 255) ** gamma - 0.5) * slope + 0.5) * gain, 0, 1) * 255));
    const side = light ? (v.sunSide / 100) * 0.5 : 0, ambient = side && sky ? (v.skyShade ?? 0) / 100 : 0;
    const [dr, dg, db] = SHADE.map((c) => 1 - (1 - c) * ((v.shade ?? 0) / 100));
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        if (!data[i + 3]) continue;
        const r = table[0][data[i]], g = table[1][data[i + 1]], b = table[2][data[i + 2]];
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        // 光の当たる側は明るく、反対側は同じだけ暗く。カメラを向いた所（真ん中）の明るさは変えない
        const j = i / 4;
        const k = !side ? 1 : shape ? Math.max(0.3, 1 + side * 1.2 * (shape.nx[j] * light.x + shape.ny[j] * light.y + (shape.nz[j] - 1) * light.z))
          : 1 + side * (light.x * (x / width - 0.5) + light.y * (y / height - 0.5));
        // 暗くなる所ほど、空の色を強く乗せる（k が下限の 0.3 で、ちょうど値の分）
        const w = ambient && k < 1 ? (ambient * (1 - k)) / 0.7 : 0;
        data[i] = (l + (r - l) * sat) * k * dr * (w ? 1 + w * (sky.r - 1) : 1); // Uint8ClampedArray なので 0〜255 に収まる
        data[i + 1] = (l + (g - l) * sat) * k * dg * (w ? 1 + w * (sky.g - 1) : 1);
        data[i + 2] = (l + (b - l) * sat) * k * db * (w ? 1 + w * (sky.b - 1) : 1);
      }
    }
  }

  const SHADE = [0.157, 0.129, 0.157]; // 逆光の陰が 100 のときに残る明るさ（赤・緑・青）

  // 空の色（環境光の色）を背景から測る。data は背景を縮めた画像（RGBA。128×128 ほど）。
  // 上 1/3 の平均（空）と全体の平均を半分ずつ混ぜ、明るさで割った色の比 { r, g, b } にする（白っぽければ 1 に近い）。
  // 白く飛んだ所（どれかが 250 以上）と黒くつぶれた所（明るさ 10 未満）は除く。比の鮮やかさ（1 からの差のいちばん大きいもの）は 0.25 で止める
  const SKY_LIMIT = 0.25;
  function skyColor(data, width, height) {
    const mean = (rows) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4, R = data[i], G = data[i + 1], B = data[i + 2];
          if (Math.max(R, G, B) >= 250 || 0.2126 * R + 0.7152 * G + 0.0722 * B < 10) continue;
          r += R; g += G; b += B; n++;
        }
      }
      return n ? [r / n, g / n, b / n] : null;
    };
    const top = mean(Math.max(1, Math.round(height / 3))), all = mean(height);
    if (!top || !all) return null;
    const c = top.map((v, i) => (v + all[i]) / 2), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const ratio = c.map((v) => v / l), over = Math.max(...ratio.map((v) => Math.abs(v - 1)));
    const k = over > SKY_LIMIT ? SKY_LIMIT / over : 1;
    const [r, g, b] = ratio.map((v) => 1 + (v - 1) * k);
    return { r, g, b };
  }

  // 光の来る向きを、切り抜きの中の向きにする（x は右、y は下、z はカメラの側が正）。
  // direction はカメラから見た太陽の向き（0 はカメラの正面＝ドールの後ろから当たる逆光、180 はカメラの後ろから当たる順光）
  function lightVector({ direction, elevation }, flip) {
    if (direction === null) return null;
    const c = Math.cos(elevation * RAD);
    return { x: Math.sin(direction * RAD) * c * (flip ? -1 : 1), y: -Math.sin(elevation * RAD), z: -Math.cos(direction * RAD) * c };
  }

  // 縁に背景の光を回り込ませる所（ライトラップ）：縁のすぐ内側ほど強い（0〜255）。alpha：不透明さ（0〜255）の並び。
  // 並びの端の外は、端の値が続いているとみなす（写真の端で切れた所は、輪郭ではないので縁にしない）
  function rim(alpha, width, height) {
    const r = Math.max(1, Math.round(Math.max(width, height) * RIM));
    const h = blur(Float32Array.from(alpha, (a) => a / 255), width, height, 1, r), out = new Uint8ClampedArray(alpha.length);
    for (let i = 0; i < out.length; i++) out[i] = alpha[i] * clamp((1 - h[i]) * 2, 0, 1);
    return out;
  }

  // ---- 光の縁（逆光や横からの光で、太陽の側の輪郭が光る） ----

  // 太さ（ドールの高さに対する割合）：core は芯の細い光、soft はまわりの弱い光、turn は輪郭の向きを測る幅（髪の細かい凹凸に引きずられないように広め）、grain は髪や布の筋を見る幅。
  // most：100 のときの強さ（試作の 50。それより強いと、白い線を引いたように見える）。own：光に、髪や布の色を混ぜる割合（逆光の髪は、光が透けて自分の色で光る）
  const EDGE = { core: 0.0028, soft: 0.011, turn: 0.009, grain: 0.006, most: 0.5, own: 0.6 };

  // 光の向き light（lightVector の戻り値）での強さ：逆光で 1、真横で 0.65、カメラの後ろ寄りからの光（順光）で 0
  const facing = (light) => (light ? clamp(0.65 - light.z * (light.z > 0 ? 1.3 : 0.6), 0, 1) : 0);

  // 光の色 [r, g, b]：背景の明るい所（明るい方から 3〜15%）の平均を、いちばん強い成分が 255 になるように伸ばし、白と半分ずつ混ぜる。data は背景を縮めた画像（RGBA）
  function brightColor(data) {
    const px = [];
    for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2]]);
    px.sort((a, b) => b[0] + b[1] + b[2] - a[0] - a[1] - a[2]);
    const part = px.slice(Math.floor(px.length * 0.03), Math.ceil(px.length * 0.15)), sum = [0, 1, 2].map((k) => part.reduce((s, p) => s + p[k], 0)), max = Math.max(1, ...sum);
    return sum.map((v) => 255 * (0.5 + (v / max) * 0.5));
  }

  // 光の縁：切り抜きの上に「スクリーン」で重ねる画像（RGBA の並び）。強さは 100 のとき。光の向きがないときと順光では null。
  // 切り抜きの形だけで決めるので、顔の中には光を乗せない。写真の端で切れた所は、輪郭ではないので光らせない
  function edgeLight(rgba, width, height, light, color) {
    const power = facing(light) * EDGE.most, n = width * height;
    if (!power) return null;
    const alpha = new Float32Array(n), lum = new Float32Array(n), flat = new Float32Array(n);
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      alpha[i] = rgba[o + 3] / 255;
      lum[i] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
      flat[i] = lum[i] * alpha[i];
    }
    const wide = (data, k) => blur(data, width, height, 1, Math.max(1, height * k));
    const core = wide(alpha, EDGE.core), soft = wide(alpha, EDGE.soft), turn = wide(alpha, EDGE.turn), mean = wide(flat, EDGE.grain), cover = wide(alpha, EDGE.grain);
    const side = Math.hypot(light.x, light.y) || 1, lx = light.x / side, ly = light.y / side, around = 0.35 * Math.max(0, -light.z);
    const out = new Uint8ClampedArray(n * 4);
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (!alpha[i] || soft[i] > 0.995) continue;
        const gx = turn[x ? i - 1 : i] - turn[x < width - 1 ? i + 1 : i], gy = turn[y ? i - width : i] - turn[y < height - 1 ? i + width : i], long = Math.hypot(gx, gy);
        if (long < 1e-5) continue;
        // 輪郭の外向きと光の向きが合う所ほど強く。逆光では、光と直角の向きの輪郭（頭の上など）にも少し回る
        const on = clamp(((gx * lx + gy * ly) / long) * (1 - around) + around, 0, 1);
        const band = clamp((1 - core[i]) * 2, 0, 1) * 0.9 + clamp((1 - soft[i]) * 2, 0, 1) ** 2 * 0.5;
        // まわりの平均より明るい筋を強く光らせて、髪の流れに沿わせる
        const grain = clamp((lum[i] + 0.03) / (mean[i] / Math.max(0.05, cover[i]) + 0.03), 0.45, 1.6), o = i * 4, max = Math.max(rgba[o], rgba[o + 1], rgba[o + 2], 1);
        for (let k = 0; k < 3; k++) out[o + k] = color[k] * (1 - EDGE.own + (EDGE.own * rgba[o + k]) / max);
        out[o + 3] = Math.min(1, on * band * power * grain * (0.7 + 0.3 * lum[i])) * alpha[i] * 255;
      }
    }
    return out;
  }

  // ---- 縁の色かぶり除去 ----

  // 輪郭の近くの色を、すぐ内側の色に寄せる。不透明さは変えない。data（RGBA の並び）を書き換える。size は縁とみなす幅（画素）
  function defringe(data, width, height, strength, size) {
    if (!strength) return;
    const r = Math.max(1, Math.round(size)), INSIDE = 0.98;
    const alpha = new Float32Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] / 255;
    const near = blur(alpha, width, height, 1, r); // 縁で約 0.5、内側に入ると 1（写真の端で切れた所は縁とみなさない）
    // 内側の色を粗いマスに集めてぼかし、縁まで広げる
    const gw = Math.ceil(width / r), gh = Math.ceil(height / r), cells = new Float32Array(gw * gh * 4);
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (near[i] < INSIDE) continue;
        const c = (Math.floor(y / r) * gw + Math.floor(x / r)) * 4;
        for (let k = 0; k < 3; k++) cells[c + k] += data[i * 4 + k];
        cells[c + 3]++;
      }
    }
    const inner = blur(cells, gw, gh, 4, 3, false);
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (!alpha[i] || near[i] >= INSIDE) continue;
        const c = (Math.floor(y / r) * gw + Math.floor(x / r)) * 4, n = inner[c + 3];
        if (n < 1e-3) continue; // 近くに内側がない（離れた細い毛先など）
        const w = (strength / 100) * Math.min(1, (INSIDE - near[i]) / 0.4);
        for (let k = 0; k < 3; k++) data[i * 4 + k] += (inner[c + k] / n - data[i * 4 + k]) * w;
      }
    }
  }

  return { GROUPS, NEUTRAL, DEPTH_LEVELS, initial, restore, blur, blurSigma, depthReady, depthSigma, depth, depthStops, ground, sun, manualFrom, lightOf, towardText, shadow, contact, soft, adjust, skyColor, relief, rim, facing, brightColor, edgeLight, lightVector, defringe };
})();

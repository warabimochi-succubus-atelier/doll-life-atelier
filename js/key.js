// アプリ内での切り抜き（グリーンバック）。緑か青の布の前で撮った写真から、色の計算だけでドールを切り抜く。画面（DOM）に依存しない。
// 画素は RGBA の並び（getImageData の data）。値はどれも仮で、実写で調整する
const Key = (() => {
  const BAND = 0.03; // 布の色を探す、写真の縁の帯の幅（短辺に対する割合）
  const SHARE = 0.6; // 縁の帯のうち、緑か青の画素がこの割合以上なければ、布の色が見つからないとする
  const TINT = 0.1; // 緑（青）とみなす比 s の下限
  const DARK = 20; // 布の色の値（G か B）がこれ未満の画素は、比が不安定なので、まわりで決める（matte）
  const WORK = 1024; // 掃除をする縮小版の長辺
  const KEEP = 0.05; // いちばん大きい塊のこの割合以上で、画面の端に接しない塊は残す
  const GROW = 0.015; // 残した塊を広げる幅（長辺に対する割合）
  const HOLE = 0.01; // ドールの中の透明な所が、ドールの面積のこの割合を超えたら知らせる
  const MAX_PIXELS = 25e6; // これより画素の多い写真（48MP で撮ったもの）は受け付けない。24MP（5712×4284）は受け付ける
  const DEFAULTS = { strength: 50, softness: 50 }; // スライダーの初めの値（低 0.25・高 0.75 になる）

  // 緑（青）の強さを表す、明るさに左右されない比
  const ratio = (r, g, b, blue) => {
    const c = blue ? b : g, other = Math.max(r, blue ? g : b);
    return c > 0 ? (c - other) / c : 0;
  };

  const median = (values) => {
    const v = Float64Array.from(values).sort();
    return v.length ? v[v.length >> 1] : 0;
  };

  // 布の色。写真の縁の帯の画素から、緑か青のどちらが強いかを決め、その色の中央の値を布の色にする。見つからなければ null。
  // 戻り値：{ blue（青の布か）, color: [R, G, B], s0（布の色の比） }
  function screen(data, width, height) {
    const band = Math.max(1, Math.round(Math.min(width, height) * BAND)), step = Math.max(1, Math.round(Math.sqrt(width * height) / 400));
    const green = [[], [], []], blue = [[], [], []];
    let total = 0;
    for (let y = 0; y < height; y += step) {
      const edgeRow = y < band || y >= height - band;
      for (let x = 0; x < width; x += step) {
        if (!edgeRow && x >= band && x < width - band) { x = Math.max(x, width - band - step); continue; } // 帯の外は飛ばす
        const i = (y * width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
        total++;
        const to = g > b ? (g >= DARK && ratio(r, g, b, false) > TINT ? green : null) : (b >= DARK && ratio(r, g, b, true) > TINT ? blue : null);
        if (to) { to[0].push(r); to[1].push(g); to[2].push(b); }
      }
    }
    const isBlue = blue[0].length > green[0].length, use = isBlue ? blue : green;
    if (!total || use[0].length < total * SHARE) return null;
    const color = use.map(median);
    return { blue: isBlue, color, s0: ratio(...color, isBlue) };
  }

  // スライダーの値（0〜100）から、透明さを決める低・高。強さを上げると、布に遠い色まで透明にする。やわらかさは低と高の幅
  function range({ strength = DEFAULTS.strength, softness = DEFAULTS.softness } = {}) {
    const center = 0.9 - 0.008 * strength, half = (0.02 + 0.0096 * softness) / 2;
    return { low: Math.max(0, center - half), high: center + half };
  }

  // 縮小版（長辺 WORK）の大きさと、元の画素から縮小版の画素への倍率
  function work(width, height) {
    const k = Math.min(1, WORK / Math.max(width, height));
    return { k, w: Math.max(1, Math.ceil(width * k)), h: Math.max(1, Math.ceil(height * k)) };
  }

  // 不透明さ（0〜255）。暗すぎる所は比が使えないので、つながった暗い所ごとに、ドールの不透明な所に接していれば不透明、
  // 布だけに囲まれていれば透明にする（黒髪や黒い服は残り、布の暗いしわは消える）。
  // 戻り値：{ alpha（元の画素数）, small（縮小版の不透明さ 0〜1）, w, h（縮小版の大きさ）, k }
  function matte(data, width, height, cloth, { low, high }) {
    const n = width * height, alpha = new Uint8ClampedArray(n), dark = new Uint8Array(n), span = Math.max(1e-6, high - low);
    const { k, w, h } = work(width, height), sum = new Float32Array(w * h), count = new Float32Array(w * h), darkCount = new Float32Array(w * h);
    const blue = cloth.blue, c = blue ? 2 : 1, block = (x, y) => Math.min(h - 1, Math.floor(y * k)) * w + Math.min(w - 1, Math.floor(x * k));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x, i = p * 4, s = block(x, y);
        if (data[i + c] < DARK) { dark[p] = 1; darkCount[s]++; continue; }
        const a = Math.min(1, Math.max(0, 1 - (ratio(data[i], data[i + 1], data[i + 2], blue) / cloth.s0 - low) / span));
        alpha[p] = Math.round(a * 255);
        sum[s] += a; count[s]++;
      }
    }
    // 縮小版：暗い画素が半分以上の区画は「暗い区画」。つながった暗い区画ごとに、まわりの区画の不透明さで決める
    const small = new Float32Array(w * h), darkBlock = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) { darkBlock[i] = darkCount[i] && darkCount[i] >= count[i] ? 1 : 0; small[i] = count[i] ? sum[i] / count[i] : 0; }
    const r = regions(darkBlock, w, h), solid = new Uint8Array(r.areas.length);
    for (let i = 0; i < w * h; i++) {
      if (!darkBlock[i]) continue;
      const x = i % w, near = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const q of near) if (q >= 0 && q < w * h && !darkBlock[q] && small[q] >= 0.5) solid[r.label[i]] = 1;
    }
    for (let i = 0; i < w * h; i++) if (darkBlock[i]) small[i] = solid[r.label[i]];
    // 暗い画素：暗い区画なら区画の決め方、そうでなければ区画の残りの画素の不透明さが半分以上か
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (!dark[p]) continue;
        const s = block(x, y);
        alpha[p] = (darkBlock[s] ? small[s] : small[s] >= 0.5) ? 255 : 0;
      }
    }
    return { alpha, small, w, h, k };
  }

  // つながった塊（4近傍）に番号を付ける。戻り値：{ label（0 は塊の外）, areas, edge（画面の端に接するか） }
  function regions(inside, w, h) {
    const label = new Int32Array(w * h), areas = [0], edge = [false], stack = new Int32Array(w * h);
    for (let s = 0; s < w * h; s++) {
      if (!inside[s] || label[s]) continue;
      const id = areas.length;
      let top = 0, area = 0, touch = false;
      stack[top++] = s; label[s] = id;
      while (top) {
        const p = stack[--top], x = p % w, y = (p - x) / w;
        area++;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touch = true;
        const near = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
        for (const q of near) if (q >= 0 && inside[q] && !label[q]) { label[q] = id; stack[top++] = q; }
      }
      areas.push(area); edge.push(touch);
    }
    return { label, areas, edge };
  }

  // 縦横 r 画素だけ広げる（正方形の範囲の最大）
  function grow(mask, w, h, r) {
    const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      let last = -Infinity;
      for (let x = 0; x < w; x++) { if (mask[y * w + x]) last = x; if (x - last <= r) a[y * w + x] = 1; }
      last = Infinity;
      for (let x = w - 1; x >= 0; x--) { if (mask[y * w + x]) last = x; if (last - x <= r) a[y * w + x] = 1; }
    }
    for (let x = 0; x < w; x++) {
      let last = -Infinity;
      for (let y = 0; y < h; y++) { if (a[y * w + x]) last = y; if (y - last <= r) b[y * w + x] = 1; }
      last = Infinity;
      for (let y = h - 1; y >= 0; y--) { if (a[y * w + x]) last = y; if (last - y <= r) b[y * w + x] = 1; }
    }
    return b;
  }

  // 掃除：いちばん大きい塊（ドール）と、その面積の KEEP 以上で端に接しない塊だけを残し、広げた外は透明にする。
  // 戻り値：{ found（ドールの塊があるか）, holes（ドールの中の透明な所の、ドールの面積に対する割合） }
  function clean(m, width, height) {
    const { alpha, small, w, h, k } = m, opaque = small.map((v) => (v >= 0.5 ? 1 : 0)), r = regions(opaque, w, h);
    let big = 0;
    for (let i = 1; i < r.areas.length; i++) if (r.areas[i] > r.areas[big]) big = i;
    if (!big) { alpha.fill(0); return { found: false, holes: 0 }; }
    const keep = r.areas.map((a, i) => i === big || (i > 0 && !r.edge[i] && a >= r.areas[big] * KEEP));
    const kept = new Uint8Array(w * h);
    let area = 0;
    for (let i = 0; i < w * h; i++) if (keep[r.label[i]]) { kept[i] = 1; area++; }
    // ドールの中の透明な所：透明な所の塊のうち、画面の端に接しないもの
    const t = regions(kept.map((v) => 1 - v), w, h);
    let holes = 0;
    for (let i = 1; i < t.areas.length; i++) if (!t.edge[i]) holes += t.areas[i];
    const near = grow(kept, w, h, Math.max(1, Math.round(GROW * Math.max(w, h))));
    for (let y = 0; y < height; y++) {
      const sy = Math.min(h - 1, Math.floor(y * k)) * w;
      for (let x = 0; x < width; x++) if (!near[sy + Math.min(w - 1, Math.floor(x * k))]) alpha[y * width + x] = 0;
    }
    return { found: true, holes: holes / area };
  }

  // 色かぶり除去：半透明の所は布の色を引いて不透明さで割り戻し、緑（青）を他の2色の大きいほうまで下げる。不透明さを data に書く
  function despill(data, alpha, cloth) {
    const c = cloth.blue ? 2 : 1, o = cloth.blue ? 1 : 2, bg = cloth.color;
    for (let p = 0, i = 0; p < alpha.length; p++, i += 4) {
      const a = alpha[p] / 255;
      data[i + 3] = alpha[p];
      if (!a) continue;
      if (a < 1) for (let j = 0; j < 3; j++) data[i + j] = (data[i + j] - (1 - a) * bg[j]) / a;
      data[i + c] = Math.min(data[i + c], Math.max(data[i], data[i + o]));
    }
  }

  // 切り抜く。data（RGBA。書き換える）が切り抜いた画像になる。cloth は screen の戻り値、settings はスライダーの値。
  // 戻り値：{ found, holes, warnHoles（青の布で撮り直すよう知らせるか） }
  function cut(data, width, height, cloth, settings) {
    const m = matte(data, width, height, cloth, range(settings)), r = clean(m, width, height);
    despill(data, m.alpha, cloth);
    return { ...r, warnHoles: r.found && r.holes > HOLE };
  }

  const tooLarge = (width, height) => width * height > MAX_PIXELS;

  return { screen, range, cut, tooLarge, ratio, DEFAULTS };
})();

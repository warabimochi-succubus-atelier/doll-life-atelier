// 閉まった窓の奥にドールを置く計算（試作）。画面（DOM）に依存しない。
// マスクは写真に重なる 0〜255 の1枚（ガラス＝255）
const WindowGlass = (() => {
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const mix = (a, b, t) => a + (b - a) * t;

  // ---- ガラスを選ぶ ----

  // 一辺 2r+1 の四角で広げる（grow が true）か、縮める。写真の端は、縮めるときの外側とみなさない
  function morph(src, w, h, r, grow) {
    if (r < 1) return src.slice();
    const pass = (from, count, length, step, stride) => {
      const to = new Uint8Array(from.length);
      for (let n = 0; n < count; n++) {
        const o = n * stride;
        let sum = 0;
        for (let i = 0; i < Math.min(r, length); i++) sum += from[o + i * step];
        for (let i = 0; i < length; i++) {
          if (i + r < length) sum += from[o + (i + r) * step];
          if (i - r - 1 >= 0) sum -= from[o + (i - r - 1) * step];
          const size = Math.min(length - 1, i + r) - Math.max(0, i - r) + 1;
          to[o + i * step] = (grow ? sum > 0 : sum === size) ? 1 : 0;
        }
      }
      return to;
    };
    return pass(pass(src, h, w, 1, w), w, h, w, 1);
  }

  // seeds からつながる、ok が 1 の範囲（上下左右）
  function connected(ok, w, h, seeds) {
    const out = new Uint8Array(ok.length), stack = [];
    const push = (i) => { if (ok[i] && !out[i]) { out[i] = 1; stack.push(i); } };
    seeds.forEach(push);
    while (stack.length) {
      const i = stack.pop(), x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < w * (h - 1)) push(i + w);
    }
    return out;
  }

  // 囲まれた穴（反射の光・水滴など）を埋める
  function fillHoles(m, w, h) {
    const empty = m.map((v) => 1 - v), edge = [];
    for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) edge.push(y * w, y * w + w - 1);
    return connected(empty, w, h, edge).map((v) => 1 - v);
  }

  // クリックした所（x, y）から、近い色でつながるガラスを選ぶ。
  // tolerance：色の違いをどこまで許すか（0〜255）。cut：これより細いつながり（取っ手の影など）は切る（画素）
  function pick(rgba, w, h, x, y, tolerance, cut = Math.round(Math.max(w, h) / 130)) {
    x = clamp(Math.round(x), 0, w - 1); y = clamp(Math.round(y), 0, h - 1);
    const ref = [0, 0, 0]; let n = 0;
    for (let v = Math.max(0, y - 3); v <= Math.min(h - 1, y + 3); v++) {
      for (let u = Math.max(0, x - 3); u <= Math.min(w - 1, x + 3); u++, n++) for (let c = 0; c < 3; c++) ref[c] += rgba[(v * w + u) * 4 + c];
    }
    for (let c = 0; c < 3; c++) ref[c] /= n;
    let ok = new Uint8Array(w * h);
    for (let i = 0, o = 0; i < ok.length; i++, o += 4) {
      ok[i] = Math.max(Math.abs(rgba[o] - ref[0]), Math.abs(rgba[o + 1] - ref[1]), Math.abs(rgba[o + 2] - ref[2])) <= tolerance ? 1 : 0;
    }
    ok = morph(morph(ok, w, h, 1, true), w, h, 1, false); // 細かいざらつきを埋める
    const start = y * w + x;
    ok[start] = 1;
    const open = morph(morph(ok, w, h, cut, false), w, h, cut, true);
    if (!open[start]) return fillHoles(connected(ok, w, h, [start]), w, h); // 選ぶ所が細いときは、切らない
    const body = connected(open, w, h, [start]);
    // 開いて丸まった角と縁を、元の範囲の中で戻す
    const grown = morph(body, w, h, Math.max(1, Math.round(cut / 3)), true);
    for (let i = 0; i < grown.length; i++) grown[i] &= ok[i];
    return fillHoles(grown, w, h);
  }

  // 囲んだ形（points は画素の座標）の中
  function polygon(w, h, points) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const xs = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        if ((a.y <= y + 0.5) !== (b.y <= y + 0.5)) xs.push(a.x + ((y + 0.5 - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x <= Math.min(w - 1, Math.ceil(xs[i + 1] - 0.5) - 1); x++) out[y * w + x] = 1;
      }
    }
    return out;
  }

  // 選んだ範囲（0・1）を、マスク（0〜255）に足す
  function add(mask, area) { for (let i = 0; i < mask.length; i++) if (area[i]) mask[i] = 255; }

  // ガラスのある範囲（画素）。なければ null
  function bounds(mask, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      if (mask[i] < 128) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }

  // ---- 重ねる ----

  const NONE = { reflect: 100, room: 60, warmth: 70, bright: 60, blur: 20, shadow: 60, floor: 30 };
  const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const ENCODE = Uint8ClampedArray.from({ length: 4097 }, (_, v) => { const c = v / 4096; return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); });
  const encode = (v) => ENCODE[Math.round(clamp(v, 0, 1) * 4096)];

  // 映り込みを残す強さの初めの値。ガラスの平均の明るさ（リニア）が BRIGHT を超える分だけ弱める。
  // 暗いガラスは 100（写真のまま）、空や庭が明るく映ったガラスでは、ドールの顔が見えるまで下げる
  const BRIGHT = 0.1;
  function reflection(rgba, mask) {
    let sum = 0, n = 0;
    for (let i = 0, o = 0; i < mask.length; i++, o += 4) {
      if (mask[i] < 128) continue;
      sum += 0.2126 * LINEAR[rgba[o]] + 0.7152 * LINEAR[rgba[o + 1]] + 0.0722 * LINEAR[rgba[o + 2]]; n++;
    }
    return n && sum ? Math.round(clamp((100 * BRIGHT * n) / sum, 10, 100)) : 100;
  }

  // base（写真の RGBA）を書き換える。doll は base と同じ大きさの RGBA（透明な所はドールなし）、
  // mask も同じ大きさ（1画素に1つ）。
  // glass はガラスの範囲、light は部屋の明かりの中心（どちらも画素）
  // stand は、足元まで見える窓で床に立たせるときだけ渡す：{ line, slope, shade }
  //   床と奥の壁の境目は y = line + slope × x。そこからガラスの下の端までが床。shade は足元の影（0〜255。1画素に1つ）
  //   床には、部屋の明かりに床の色を足し、影のぶん暗くする。元の写真に写った床も、影で少し暗くする
  //   ガラスの所 ＝ 元の写真（映り込み）×（ドールに重なる所だけ、残す強さ）＋ 部屋の明かり ×（1−ドール）＋ ドール × 部屋の明るさ
  // 光の量（リニア）で足すので、暗いガラスほどドールがはっきり見え、明るい映り込みの所ではドールが薄く見える
  function compose(base, doll, mask, w, h, { glass, light, values = {}, stand = null }) {
    const v = { ...NONE, ...values }, t = v.warmth / 100, keep = v.reflect / 100;
    const lamp = [mix(0.2, 0.3, t), mix(0.2, 0.155, t), mix(0.21, 0.055, t)].map((c) => c * (v.room / 60));
    const gain = [mix(0.93, 1.12, t), mix(1, 0.98, t), mix(1.06, 0.8, t)].map((c) => c * 0.62 * (v.bright / 60));
    const wood = [mix(0.17, 0.2, t), mix(0.15, 0.115, t), mix(0.13, 0.055, t)].map((c) => c * (v.floor / 40));
    const dark = v.shadow / 100, soft = Math.max(1, glass.height * 0.006);
    const sx = glass.width * 0.33, sy = glass.height * 0.35;
    const across = Float32Array.from({ length: w }, (_, x) => Math.exp(-(((x - light.x) / sx) ** 2)));
    for (let y = 0; y < h; y++) {
      const down = Math.exp(-(((y - light.y) / sy) ** 2));
      const fall = clamp(1.15 - 0.55 * ((y - glass.y) / glass.height), 0.5, 1.1); // 明かりは上にあるので、下ほど暗い
      for (let x = 0; x < w; x++) {
        const i = y * w + x, m = mask[i] / 255;
        if (!m) continue;
        const o = i * 4, a = doll[o + 3] / 255, room = 0.06 + 0.94 * down * across[x];
        let on = 0, lit = 1, near = 0;
        if (stand) {
          const from = stand.line + stand.slope * x;
          on = clamp((y - from) / soft + 0.5, 0, 1); // 床の割合。境目は少しぼかす
          near = (0.35 + 0.65 * across[x]) * (0.75 + 0.25 * clamp((y - from) / Math.max(1, glass.y + glass.height - from), 0, 1));
          lit = 1 - on * dark * (stand.shade[i] / 255);
        }
        for (let c = 0; c < 3; c++) {
          const b = LINEAR[base[o + c]];
          const behind = (lamp[c] * room + wood[c] * near * on) * lit;
          base[o + c] = encode(mix(b, b * mix(1, keep, a) * (0.5 + 0.5 * lit) + behind * (1 - a) + LINEAR[doll[o + c]] * gain[c] * fall * a, m));
        }
      }
    }
  }

  // 初めの置き方。頭の先をガラスの上から 14％、背の高さをガラスの高さの 1.15 倍にする（足元は窓の下に隠れる）。
  // 横は、ガラスを初めに選んだ所（at）に合わせる（真ん中は桟に隠れやすい）
  // 足元まで見える窓では、頭まで入る大きさ（ガラスの高さの 0.78 倍。2m の窓に 156cm）で、床の手前寄りに立たせる
  const DOOR = 0.78;
  function placeOnFloor(glass, at, line) {
    const bottom = glass.y + glass.height, height = glass.height * DOOR, x = at ?? glass.x + glass.width / 2;
    return { x, y: line + (bottom - line) * 0.6 - height, height };
  }

  // ガラスの下の端の傾き（x が 1 進むと y がいくつ下がるか）。斜めから撮った窓で、床の線を下の端に平行にする
  function bottomSlope(mask, w, h, glass) {
    const xs = [], ys = [];
    for (let x = glass.x; x < glass.x + glass.width; x++) {
      let y = glass.y + glass.height - 1;
      const limit = y - glass.height * 0.08; // 桟で上に切れた列や、丸い角は使わない
      while (y > limit && mask[y * w + x] < 128) y--;
      if (y > limit) { xs.push(x); ys.push(y); }
    }
    if (xs.length < 8) return 0;
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
    let a = 0, b = 0;
    for (let i = 0; i < xs.length; i++) { a += (xs[i] - mx) * (ys[i] - my); b += (xs[i] - mx) ** 2; }
    return clamp(a / b, -0.4, 0.4);
  }

  // 床に触れている所。切り抜き（不透明さ alpha、幅 w・高さ h）の列ごとに、いちばん下の画素が
  // 下の端から 10% 以内にある列を [{ x, y }]（切り抜きの大きさに対する 0〜1）で返す。すそや手は、それより上にあるので入らない
  function contacts(alpha, w, h, step = Math.max(1, Math.round(w / 200))) {
    const out = [], top = Math.floor(h * 0.9);
    for (let x = 0; x < w; x += step) {
      for (let y = h - 1; y >= top; y--) if (alpha[y * w + x] >= 128) { out.push({ x: (x + 0.5) / w, y: (y + 1) / h }); break; }
    }
    return out;
  }

  const place = (glass, at) => ({ x: at ?? glass.x + glass.width / 2, y: glass.y + glass.height * 0.14, height: glass.height * 1.15 });

  return { NONE, pick, polygon, add, bounds, reflection, compose, place, placeOnFloor, bottomSlope, contacts, morph };
})();

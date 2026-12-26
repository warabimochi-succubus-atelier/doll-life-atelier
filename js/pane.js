// 窓の中に置く：ガラスの範囲だけにドールを描き、映り込みと部屋の明かりを足す計算（SPECIFICATION.md「窓の中に置く」）。画面（DOM）に依存しない。
// ドール写真の window に保存する：{ width, height, data（背景に重なる1枚のマスク。0〜255）, glass（閉まった窓の奥か。false は開いた窓や戸と、out）, out（部屋の中から外を見る窓か。ドールは外にいる。glass は false にする）,
//   reflect（映り込みを残す強さ 0〜100。null なら、ドールの顔の辺りの明るさから決める）, room（部屋の明かり 0〜100）, warmth（明かりの色 0〜100） }
const Pane = (() => {
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const mix = (a, b, t) => a + (b - a) * t;

  const INITIAL = { glass: true, out: false, reflect: null, room: 60, warmth: 70 };
  // スライダーで変える値
  const SLIDERS = [
    { key: 'reflect', label: '映り込みの強さ' },
    { key: 'room', label: '部屋の明かり' },
    { key: 'warmth', label: '明かりの色（白い ← → 暖かい）' },
  ];

  const create = (bgSize) => ({ ...Mask.createSingle(bgSize), ...INITIAL });
  const valuesOf = (p) => ({ glass: p.glass !== false, out: Boolean(p.out), reflect: p.reflect ?? null, room: p.room ?? INITIAL.room, warmth: p.warmth ?? INITIAL.warmth });
  // 保存する形（選んだ所がなければ null）
  const pack = (p) => (Mask.painted(p) ? { width: p.width, height: p.height, data: p.data.slice(), ...valuesOf(p) } : null);
  // 保存してあったものを、今の背景の大きさに合うか確かめて返す（合わなければ null）
  function restore(saved, bgSize) {
    const m = Mask.restoreSingle(saved, bgSize);
    return m && { ...m, ...valuesOf(saved) };
  }
  // 選んだ所（Area の戻り値）を足す
  function add(p, area) { for (let i = 0; i < area.length; i++) if (area[i] > p.data[i]) p.data[i] = area[i]; }

  // 窓の様子（画面で選ぶ値）：closed（外から見る、閉まった窓の奥）・open（開いた窓や戸）・out（部屋の中から外を見る）
  const stateOf = (p) => (p.glass ? 'closed' : p.out ? 'out' : 'open');
  const fromState = (state) => ({ glass: state === 'closed', out: state === 'out' });

  // 仕上げの初めの値のうち、窓の中では変えるもの。背景のぼかしは使わない（窓枠までぼけるため）。影は、部屋の中や軒下に合う、向きのない影にする。
  // ドールが外にいて（out）日が差していれば、天候の値のまま、太陽の向きから作る影を使う。
  // ガラスがあれば、色は部屋の明かりで合わせるので、色合わせは 0 から始める
  function finish(p, weather = null) {
    if (p.out && ['晴れ', '夕方'].includes(weather)) return { blur: 0 };
    const inside = { blur: 0, shadowSource: 'soft', shadow: 60, contact: 85, softness: 70 };
    return p.glass ? { ...inside, ...Finish.NEUTRAL } : inside;
  }

  // ---- 光の量（リニア） ----

  const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const ENCODE = Uint8ClampedArray.from({ length: 4097 }, (_, v) => { const c = v / 4096; return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); });
  const encode = (v) => ENCODE[Math.round(clamp(v, 0, 1) * 4096)];

  // ---- 映り込みの初めの値 ----

  // ドールの顔の辺り（背景の画素）。matrix は切り抜きから背景への変換、marks は切り抜きの頭の先と足元
  function face(matrix, { top, foot }) {
    const [a, b, c, d, e, f] = matrix, at = (p) => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });
    const t = at(top), g = at(foot), long = Math.hypot(g.x - t.x, g.y - t.y);
    return { x: mix(t.x, g.x, 0.1), y: mix(t.y, g.y, 0.1), r: long * 0.09 };
  }

  // 顔の辺りのガラスが明るいほど、映り込みを弱める。明るさは、リニアの値の2乗平均の平方根（顔にかかる小さな明るい点も効くように）。
  // 式と上限は、実際の引き戸3枚（明るさ 0.010・0.037・0.207）で、手で合わせた強さ（60・25・12）に近くなるように決めた。
  // photo：背景を縮めた画素 { data（RGBA）, width, height }。顔の辺りにガラスがなければ、ガラス全体で決める
  const POWER = 5.4, LEAST = 5, MOST = 60;
  function reflection(photo, p, bgSize, at) {
    const { data, width: w, height: h } = photo, sx = bgSize.width / w, sy = bgSize.height / h, r = Math.max(at.r, sx * 1.5, sy * 1.5);
    const all = [0, 0], near = [0, 0];
    for (let y = 0; y < h; y++) {
      const row = Math.min(p.height - 1, Math.floor(((y + 0.5) * p.height) / h)) * p.width;
      for (let x = 0; x < w; x++) {
        if (p.data[row + Math.min(p.width - 1, Math.floor(((x + 0.5) * p.width) / w))] < 128) continue;
        const o = (y * w + x) * 4, v = 0.2126 * LINEAR[data[o]] + 0.7152 * LINEAR[data[o + 1]] + 0.0722 * LINEAR[data[o + 2]];
        all[0] += v * v; all[1]++;
        if (Math.hypot((x + 0.5) * sx - at.x, (y + 0.5) * sy - at.y) <= r) { near[0] += v * v; near[1]++; }
      }
    }
    const [sum, n] = near[1] ? near : all;
    return n && sum ? Math.round(clamp(POWER / Math.sqrt(Math.sqrt(sum / n)), LEAST, MOST)) : MOST;
  }

  // ---- 重ねる ----

  // base（写真の RGBA。w×h）を書き換える。doll（ドール）・shade（影。不透明さが濃さ）・mask（ガラス。不透明さが 255 の所）も、同じ大きさの RGBA。
  // view：{ x, y, k }。base の画素 (0, 0) の背景での位置と、base の1画素に当たる背景の画素。
  // glass：ガラスのある範囲、light：部屋の明かりの中心（どちらも背景の画素）、values：{ reflect, room, warmth }
  //   ガラスの所 ＝ 元の写真（映り込み）×（ドールに重なる所だけ、残す強さ）＋ 部屋の明かり ×（1−ドール）＋ ドール × 部屋の明るさ
  // 光の量で足すので、暗いガラスほどドールがはっきり見える。映り込みを弱めるのをドールに重なる所だけにするのは、
  // ガラス全体を弱めると、選んでいないカーテンなどとの境に段差が出るため
  function compose(base, doll, shade, mask, w, h, { view, glass, light, values }) {
    const t = values.warmth / 100, keep = values.reflect / 100, power = values.room / 60;
    const lamp = [mix(0.2, 0.3, t), mix(0.2, 0.155, t), mix(0.21, 0.055, t)].map((c) => c * power);
    // 部屋の明かりを弱めたら、ドールも暗くする。0 でも、外の光でうっすら見える
    const gain = [mix(0.93, 1.12, t), mix(1, 0.98, t), mix(1.06, 0.8, t)].map((c) => c * 0.62 * (0.4 + 0.6 * power));
    const sx = glass.width * 0.33, sy = glass.height * 0.35;
    const across = Float32Array.from({ length: w }, (_, x) => Math.exp(-(((view.x + (x + 0.5) * view.k - light.x) / sx) ** 2)));
    for (let y = 0; y < h; y++) {
      const at = view.y + (y + 0.5) * view.k, down = Math.exp(-(((at - light.y) / sy) ** 2));
      const fall = clamp(1.15 - 0.55 * ((at - glass.y) / glass.height), 0.5, 1.1); // 明かりは上にあるので、下ほど暗い
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4, m = mask[o + 3] / 255;
        if (!m) continue;
        const a = doll[o + 3] / 255, lit = 1 - shade[o + 3] / 255, room = (0.06 + 0.94 * down * across[x]) * lit * (1 - a), through = mix(1, keep, a) * (0.5 + 0.5 * lit);
        for (let c = 0; c < 3; c++) {
          const b = LINEAR[base[o + c]];
          base[o + c] = encode(mix(b, b * through + lamp[c] * room + LINEAR[doll[o + c]] * gain[c] * fall * a, m));
        }
      }
    }
  }

  return { INITIAL, SLIDERS, create, pack, restore, add, stateOf, fromState, finish, face, reflection, compose };
})();

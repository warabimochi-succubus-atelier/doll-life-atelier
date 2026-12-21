// カメラの動きの試作：絵全体を、ゆっくり寄せる・流す。3D ではなく、描く範囲を動かすだけ。画面（DOM）に依存しない。
// 範囲はいつも絵の中に収まる（端の外は写らない）
const CameraMove = (() => {
  const KINDS = { none: 'なし', in: '寄る', out: '引く', right: '右へ流す', left: '左へ流す', up: '足元から上へ', down: '上から足元へ' };
  const EASE = 0.2; // 片道で、動き出しと止まりぎわに使う時間（全体に対する割合）
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // 片道の進み（0〜1）。なめらかに動き出し、間は同じ速さで進み、なめらかに止まる
  function once(u) {
    const e = EASE, v = 1 / (1 - e), ramp = (t) => v * (t / 2 - (e / (2 * Math.PI)) * Math.sin((Math.PI * t) / e));
    return u < e ? ramp(u) : u > 1 - e ? 1 - ramp(1 - u) : v * (u - e / 2);
  }
  // 行って戻る進み。最後が最初につながるので、くり返しても継ぎ目がない
  const back = (u) => (1 - Math.cos(2 * Math.PI * u)) / 2;

  // size：動画の大きさ、focus：寄る所（動画の画素）、zoom：いちばん寄ったときの倍率。
  // 戻り値：(t) => { z, x, y }。絵の点 p は、動画の (p.x * z + x, p.y * z + y) に写る
  function create({ kind = 'none', zoom = 1.2, turn = true, seconds, size, focus }) {
    if (kind === 'none' || zoom <= 1) return () => ({ z: 1, x: 0, y: 0 });
    const f = { x: clamp(focus.x, 0, size.width), y: clamp(focus.y, 0, size.height) };
    const reverse = kind === 'out' || kind === 'left' || kind === 'up';
    return (t) => {
      const u = clamp(t / seconds, 0, 1), q = turn ? back(u) : once(u), p = reverse ? 1 - q : q;
      if (kind === 'in' || kind === 'out') {
        const z = zoom ** p; // 倍率は掛け算で変える（同じ速さで寄って見える）
        return { z, x: f.x * (1 - z), y: f.y * (1 - z) }; // 寄る所は、画面の同じ位置に留まる
      }
      const side = kind === 'right' || kind === 'left';
      return { z: zoom, x: side ? size.width * (1 - zoom) * p : f.x * (1 - zoom), y: side ? f.y * (1 - zoom) : size.height * (1 - zoom) * p };
    };
  }

  // 写す範囲：ドールの頭の上から part（0〜1。1 で足元）までを、上に少し余白を取って、縦いっぱいに写す。絵の外へは出さない。
  // top・foot：頭の上と足元（動画の画素）。戻り値：{ z, x, y }（create と同じ形）
  function frame({ size, top, foot, part }) {
    if (!part) return { z: 1, x: 0, y: 0 };
    const seen = (foot.y - top.y) * part, tall = Math.min(size.height, seen * 1.18), z = size.height / tall, wide = size.width / z;
    const cx = top.x + (foot.x - top.x) * part * 0.5, left = clamp(cx - wide / 2, 0, size.width - wide), up = clamp(top.y + seen - tall, 0, size.height - tall);
    return { z, x: -left * z, y: -up * z };
  }

  return { KINDS, once, create, frame };
})();

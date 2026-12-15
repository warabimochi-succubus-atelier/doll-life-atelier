// 書き出す範囲の切り取り（背景の端に置いた基準の物などを消す）の計算。画面（DOM）に依存しない。
// 範囲は背景写真の画素で { x, y, width, height }。計算（大きさ・撮影情報）は切り取る前の写真のまま行い、書き出すときにだけ使う
const Crop = (() => {
  const MIN = 0.2; // 範囲の短い辺の下限（写真の短い辺に対する割合）
  // 縦横比（幅 ÷ 高さ）。photo は元の写真と同じ比。縦長と横長は、元の写真の向きに合わせない固定の値
  const RATIOS = [
    { id: 'free', label: '自由' },
    { id: 'photo', label: '元の写真と同じ' },
    { id: '1:1', label: '1:1（正方形）', value: 1 },
    { id: '4:5', label: '4:5（縦長）', value: 4 / 5 },
    { id: '9:16', label: '9:16（縦長）', value: 9 / 16 },
    { id: '3:2', label: '3:2（横長）', value: 3 / 2 },
    { id: '16:9', label: '16:9（横長）', value: 16 / 9 },
  ];
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const ratioOf = (id, size) => (id === 'photo' ? size.width / size.height : RATIOS.find((r) => r.id === id)?.value ?? null);
  const full = (size) => ({ x: 0, y: 0, width: size.width, height: size.height });
  const minSize = (size) => Math.min(size.width, size.height) * MIN;

  // 縦横比を変えたとき：真ん中を保ち、写真に収まるいちばん大きい範囲（今の範囲の面積を超えない）にする
  function withRatio(rect, id, size) {
    const r = ratioOf(id, size);
    if (!r) return rect;
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2, area = rect.width * rect.height;
    let w = Math.min(Math.sqrt(area * r), size.width, size.height * r);
    let h = w / r;
    const m = minSize(size);
    if (Math.min(w, h) < m) { w = Math.max(w, m, m * r); h = w / r; }
    w = Math.min(w, size.width, size.height * r); h = w / r;
    return { x: clamp(cx - w / 2, 0, size.width - w), y: clamp(cy - h / 2, 0, size.height - h), width: w, height: h };
  }

  // 角（corner：0 左上、1 右上、2 右下、3 左下）を point へ動かす。反対の角は動かさない
  function drag(rect, corner, point, id, size) {
    const r = ratioOf(id, size), m = minSize(size);
    const fx = corner === 1 || corner === 2 ? rect.x : rect.x + rect.width; // 動かさない角
    const fy = corner === 2 || corner === 3 ? rect.y : rect.y + rect.height;
    const sx = corner === 1 || corner === 2 ? 1 : -1, sy = corner === 2 || corner === 3 ? 1 : -1;
    const roomX = sx > 0 ? size.width - fx : fx, roomY = sy > 0 ? size.height - fy : fy; // 写真の端までの余裕
    let w = clamp((point.x - fx) * sx, m, roomX), h = clamp((point.y - fy) * sy, m, roomY);
    if (r) {
      // 指の位置に近いほうの辺に合わせ、もう一方を比から決める。はみ出すときは縮める
      if (w / h > r) w = h * r; else h = w / r;
      if (w > roomX) { w = roomX; h = w / r; }
      if (h > roomY) { h = roomY; w = h * r; }
    }
    return { x: sx > 0 ? fx : fx - w, y: sy > 0 ? fy : fy - h, width: w, height: h };
  }

  // 範囲を動かす（大きさは変えない）
  const move = (rect, dx, dy, size) => ({ ...rect, x: clamp(rect.x + dx, 0, size.width - rect.width), y: clamp(rect.y + dy, 0, size.height - rect.height) });

  // 保存してあった範囲を、写真に収まる形にする。なければ写真全体
  function fit(rect, size) {
    if (!rect) return full(size);
    const width = clamp(rect.width, 1, size.width), height = clamp(rect.height, 1, size.height);
    return { x: clamp(rect.x, 0, size.width - width), y: clamp(rect.y, 0, size.height - height), width, height };
  }

  const isFull = (rect, size) => !rect || (rect.x <= 0.5 && rect.y <= 0.5 && rect.width >= size.width - 1 && rect.height >= size.height - 1);
  const inside = (rect, p) => p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
  // 点のうち、範囲に入っているものの数（基準の物の角が残っていないかを確かめる）
  const countInside = (rect, points) => points.filter((p) => inside(rect, p)).length;
  // 点が1つでも範囲の外にあるか（ドールの枠が切れていないかを確かめる）
  const cutsOff = (rect, points) => points.some((p) => !inside(rect, p));

  return { RATIOS, ratioOf, withRatio, drag, move, fit, full, isFull, countInside, cutsOff, MIN };
})();

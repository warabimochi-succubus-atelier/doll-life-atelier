// 足元が元の写真の下の端で切れていないかを、切り抜きの画像を読んで調べる。ドール写真のダイアログ（pc/take-view.js）と合成の画面（pc/compose-source.js）で使う。
// 判定の計算は js/take.js の bottomCut、知らせの文は cutNote
const FootCut = (() => {
  const SCAN = 800; // 調べるときの、元の写真の長辺（画素）
  const ERROR = 15; // 切り抜きを元の写真の中に見つけられたとみなす、明るさの差の上限（合っていれば 3 ほど、大きさが違うと 20 を超える）
  let last = { key: '', found: null }; // 最後に調べた結果。切り抜きか消した所が変わったときだけ、調べ直す

  // 画像を w × h の Canvas に描いて、画素を読む
  function pixelsOf(img, w, h) {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, h);
    const data = x.getImageData(0, 0, w, h).data;
    c.width = c.height = 0;
    return data;
  }

  async function scan(t) {
    const k = Math.min(1, SCAN / Math.max(t.width, t.height)), size = (v) => Math.max(1, Math.round(v * k));
    const same = t.cutout.width === t.width && t.cutout.height === t.height, photo = { width: size(t.width), height: size(t.height) };
    if (!same && !t.preview) return null; // 前の版で読み込んだドール写真には、位置を比べる縮小版がない
    const img = await Photo.decode(await Store.photo(t.id));
    const read = (scale) => { const width = size(t.cutout.width / scale), height = size(t.cutout.height / scale); return { width, height, data: pixelsOf(img, width, height) }; };
    let cut = null, y = 0;
    if (same) cut = read(1);
    else {
      const original = { values: Align.gray(pixelsOf(await Photo.decode(t.preview), photo.width, photo.height)), ...photo };
      let error = ERROR;
      for (const scale of Take.cutoutScales(t)) {
        const c = read(scale), alpha = Uint8ClampedArray.from({ length: c.width * c.height }, (_, n) => c.data[n * 4 + 3]);
        const at = Align.find(original, { values: Align.gray(c.data), alpha, width: c.width, height: c.height });
        if (at && at.error < error) { error = at.error; cut = c; y = at.y; }
      }
      if (!cut) return null;
    }
    const erase = Scene.snapshot(Mask.restoreSingle(t.erase, t.cutout));
    if (erase) Mask.applyErase(cut.data, cut.width, cut.height, erase);
    return Take.bottomCut(cut, photo, y);
  }

  const keyOf = (t) => [t.id, t.cutout.width, t.cutout.height, t.cutout.thumb.size, t.erase ? t.erase.data.reduce((a, v) => a + v, 0) : 0].join();

  // ドール写真 t の切れ方（null・'foot'・'wide'）。調べられなければ null
  async function find(t) {
    if (!t.cutout || !Take.fits(t, t.cutout)) return null;
    const key = keyOf(t);
    if (last.key === key) return last.found;
    try {
      const found = await scan(t);
      last = { key, found };
      return found;
    } catch (e) { console.error(e); return null; }
  }

  return { find, pixelsOf };
})();

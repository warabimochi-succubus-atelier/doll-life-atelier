// ドール写真（撮影情報のある元の写真と、切り抜き PNG のペア）の確認と、背景との照合。画面（DOM）に依存しない
const Take = (() => {
  // 切り抜きと元の写真の大きさが同じか（取り違えの確認）。
  // cutout：{ width, height, info（Exif.shooting の戻り値） }。切り抜き PNG の撮影情報には、画像サイズだけが残っていることがある
  function sameSize(original, cutout) {
    const same = (w, h) => w === original.width && h === original.height;
    return same(cutout.width, cutout.height) || same(cutout.info.pixelWidth, cutout.info.pixelHeight);
  }

  // 透明な部分があるか。data は RGBA の並び（getImageData の data）
  function hasTransparency(data) {
    for (let i = 3; i < data.length; i += 4) if (data[i] < 128) return true;
    return false;
  }

  // 背景（撮影セット）とドール写真を比べる。足元の位置を決めた後は、足元を見下ろす角度も使う。戻り値は Match.compare と同じ
  function match(set, take) {
    const bg = Shot.resolve(set), doll = Shot.resolve(take);
    // 太陽が出ていない時刻や夜の背景では、光の向きは比べられない
    const sun = (r, weather) => Guide.light(r, weather).direction;
    const look = Compose.lookDown({ set, take });
    return Match.compare(
      { ...bg, light: sun(bg, set.weather), lookDown: look?.bg }, { ...doll, light: sun(doll, null), lookDown: look?.doll },
      { template: set.template, windowLight: Boolean(take.windowLight) },
    );
  }

  return { sameSize, hasTransparency, match };
})();

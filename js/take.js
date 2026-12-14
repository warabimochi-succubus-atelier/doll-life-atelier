// ドール写真（撮影情報のある元の写真と、切り抜き PNG のペア）の確認と、背景との照合。画面（DOM）に依存しない
const Take = (() => {
  // 切り抜きが元の写真に収まる大きさか（取り違えの確認）。
  // 写真アプリの切り抜きは、ドールの周りの余白を取って保存されるので、ふつう元の写真より小さい。大きければ、別の写真の切り抜き
  const fits = (original, cutout) => cutout.width <= original.width && cutout.height <= original.height;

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

  return { fits, hasTransparency, match };
})();

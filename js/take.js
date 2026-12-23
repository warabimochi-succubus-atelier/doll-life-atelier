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

  // 切り抜きが、元の写真の何倍の大きさで保存されているか、の候補。
  // 写真アプリは、2400万画素の写真（長辺 5712）を長辺 4032 に縮めてから切り抜く（iPhone 16 Plus の写真で確かめた）
  const APP_EDGE = 4032;
  const cutoutScales = ({ width, height }) => { const long = Math.max(width, height); return long > APP_EDGE ? [1, APP_EDGE / long] : [1]; };

  // 切り抜きを付け替えるときに、一緒に変える値。印と写っている範囲は、新しい切り抜きから決め直す。置いた位置などは残す
  // （アップの位置は切り抜きの形で決まるので残さない）。消しブラシで消した所と白い服の基準は、前の切り抜きに付けたものなので捨てる
  function recut(old) {
    const { part, foot, ...rest } = old ?? {};
    return { layout: old ? { ...rest, ...(part === 'up' ? {} : { foot }), marks: null } : null, erase: null, white: null };
  }

  const EDGE = 0.004; // 元の写真の下の端までの残りが、写真の高さのこの割合以下なら、端に届いているとみなす

  // ドールが、元の写真の下の端で切れているか。cut：切り抜き { data（RGBA）, width, height }、photo：元の写真 { height }、y：切り抜きの上端の、元の写真での位置（どれも同じ縮尺）。
  // 写真アプリの切り抜きは余白を取ってあり、いつも画像の下の端に届くので、元の写真の中の位置で確かめる。
  // 戻り値：null（切れていない）/ 'foot'（切れ目が細い。足元）/ 'wide'（切れ目が広い。合成ではアップとして始まる）
  function bottomCut(cut, photo, y) {
    const m = Compose.findMarks(cut.data, cut.width, cut.height);
    if (!m || photo.height - (y + m.box.bottom) > Math.max(1, photo.height * EDGE)) return null;
    return Compose.findCut(cut.data, cut.width, cut.height, m.box).bottom ? 'wide' : 'foot';
  }

  const RETAKE = '全身で使うなら、足の下に余白を空けて撮り直すと、靴の底まで入ります。切れているのがスタンドの丸い台だけなら、撮り直さずに、合成の「丸い台を消す」で消せます。';
  // 切れているときに出す文。part：合成で決めた範囲（full・up。まだなら null）。アップと決めてあれば、切れていてよいので出さない
  function cutNote(cut, part = null) {
    if (!cut || part === 'up') return '';
    return `${cut === 'wide' && !part ? 'ドールが写真の下の端で切れています。合成では「アップ」として始まります。' : '足元が、写真の下の端で切れています。'}${RETAKE}`;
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

  const HEIGHT_GAP = 0.15; // 家と現地のカメラの高さの差が、この割合を超えたら知らせる（仮の目安）

  // 基準にする物で測った、家と現地の比較。家で測っていなければ null。
  // home：家のカメラの高さと、物までの距離（ドールの横に置くので、ドールまでの距離とみなす）。
  // field：現地のカメラの高さ（撮影セット）と、ドールを置く位置までの距離（合成の足元か、撮影ガイドで決めた位置。なければ null）
  // grow … 実物の何倍に置くか（見立ての身長。js/life.js）。field は、その分だけ小さくした、家で合わせるとよい値
  function homeCompare(set, take, doll = null) {
    const m = take.marker;
    if (!m?.height) return null;
    const foot = take.layout?.foot && take.layout.part !== 'up' ? take.layout.foot : set.spot; // 前の版の置き方には part がない（全身）
    const spot = foot ? Guide.spot(set, foot) : null;
    const grow = Life.forTake(set, take, doll);
    const field = { height: set.cameraHeight / grow, distance: spot?.ok ? spot.distance / grow : null };
    const heightGap = m.height / field.height - 1;
    const gap = field.distance ? Compose.distanceGap(field.distance, m.distance) : null;
    return { grow, home: { height: m.height, distance: m.distance }, field, heightGap, heightOff: Math.abs(heightGap) > HEIGHT_GAP, near: Boolean(gap?.near) };
  }

  return { fits, hasTransparency, recut, cutoutScales, bottomCut, cutNote, match, homeCompare };
})();

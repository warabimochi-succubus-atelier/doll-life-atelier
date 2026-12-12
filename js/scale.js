// 大きさガイド：足元の位置から、そこに立たせたドールの写真の中での大きさを求める（仕様書「大きさガイド」）
// 足元と頭のてっぺんを、それぞれ写真の上に投影する
const Scale = (() => {
  // foot：写真の中の足元 { x, y }
  // view：{ width, height, f, pitch, roll }（js/camera.js）
  // size：{ cameraHeight, dollHeight, surfaceHeight }（cm。surfaceHeight はドールを置く面の、地面からの高さ）
  // 戻り値：{ ok: true, height（画素）, head { x, y }, distance（足元までの水平距離 cm）, lookDown（足元を見下ろす角度） }
  //   求められないときは { ok: false, reason }
  //     camera … カメラの高さが、置く面と同じか低い
  //     horizon … 足元が地平線かそれより上にある
  //     head … 頭がカメラの真上・後ろに来て写らない
  function doll(foot, view, { cameraHeight, dollHeight, surfaceHeight = 0 }) {
    const above = cameraHeight - surfaceHeight;
    if (!(above > 0)) return { ok: false, reason: 'camera' };
    const r = Camera.ray(foot, view);
    if (!(r.down > view.f * 1e-6)) return { ok: false, reason: 'horizon' };
    const k = above / r.down;
    const right = r.right * k, forward = r.forward * k;
    const head = Camera.project({ right, forward, down: above - dollHeight }, view);
    if (!head) return { ok: false, reason: 'head' };
    return {
      ok: true, head,
      height: Math.hypot(head.x - foot.x, head.y - foot.y),
      distance: Math.hypot(right, forward),
      lookDown: Camera.lookDown(foot, view),
    };
  }

  return { doll };
})();

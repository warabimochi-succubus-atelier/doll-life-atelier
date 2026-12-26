// 写真の取り込み：背景写真から撮影セットを作る、撮影セットにドール写真と切り抜きを加える。
// iPhone のアプリ（ファイルを選ぶ）と PC のアプリ（受け取りサーバーから読む）で共通。失敗は Photo.fail の形で投げる
const Imports = (() => {
  // 背景写真から撮影セットを作って保存する。file：File か Blob。name：名前が撮影情報から決まらないときに使う。
  // source：PC の「写真を取り込む」の一覧のどの写真か（pc/receive.js の source。取り込んだ背景に、撮影セットを結びつける）
  async function background(file, name = '', source = null) {
    const { info, width, height, blob, img } = await Photo.read(file);
    const value = {
      name: Shot.defaultName(info) || name.replace(/\.[^.]*$/, '') || '背景写真',
      info, width, height, thumb: await Photo.thumbnail(img),
      ...Shot.firstCamera(Store.standingHeight()), weather: null, story: null, template: null, manual: {},
      ...(source ? { source } : {}),
    };
    // 天候は、写真から推し量った値を入れておく（weatherAuto：推し量った値のまま。選び直すと false）
    const guess = Weather.estimate(info, Shot.resolve(value).sunElevation, Weather.stats(await Photo.pixels(img, 64), 64, 64));
    Object.assign(value, { weather: guess.weather, weatherAuto: true, weatherGuess: guess });
    try { return await Store.addSet(value, blob); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
  }

  // 撮影セットに、元のドール写真を加える。keep：元の写真も保存する（PC のアプリ。アプリの中で切り抜くのに使う）。source：背景と同じ
  async function take(setId, file, keep = false, source = null) {
    const { info, width, height, blob, img } = await Photo.read(file);
    const [thumb, preview] = await Promise.all([Photo.thumbnail(img), Photo.preview(img)]); // preview は、基準にする物の角を合わせるため
    try {
      const dolls = await Store.dolls();
      return await Store.addTake({ setId, info, width, height, thumb, preview, windowLight: false, dollId: dolls.length === 1 ? dolls[0].id : null, cutout: null, ...(source ? { source } : {}) }, keep ? blob : null);
    } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
  }

  // 切り抜き PNG を読んで確かめる。戻り値：{ cutout（保存する値 { width, height, thumb }）, blob }
  async function readCutout(file) {
    const { width, height, blob, img } = await Photo.read(file);
    if (!Take.hasTransparency(await Photo.pixels(img, 64))) throw Photo.fail('透明な部分がありません。写真アプリでドールを切り抜いて保存した画像を選んでください。');
    return { cutout: { width, height, thumb: await Photo.thumbnail(img, 'image/png') }, blob };
  }

  // 加えたばかりのドール写真（まだ置いていない）に、切り抜きを付ける
  async function cutout(takeId, file) {
    const r = await readCutout(file);
    try { return await Store.updateTake(takeId, { cutout: r.cutout }, r.blob); } catch (e) { throw Photo.fail(Photo.SAVE_FAILED, e); }
  }

  return { background, take, readCutout, cutout };
})();

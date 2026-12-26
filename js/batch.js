// まとめて書き出す：保存してある合成を、1つずつ順に、画像か動画にする。画面の部品にも保存場所にも依存しない（画面は pc/batch-view.js）。
// 1つが失敗しても次へ進み、何が失敗したかを返す。書き込み先が使えなくなったときだけ、そこで止める
const Batch = (() => {
  // 合成として書き出せるドール写真か：切り抜きがあり、合成の画面で一度は置いてある（置き方は、動かしたときに保存される）
  const ready = (take) => Boolean(take.cutout && take.layout);

  // その合成で使える動き。選んだ動きを使えないとき（足元が写っている、奥行きを推定していないなど）は「ゆっくり寄る」にする
  const kindFor = (s, kind) => (Video.blocked(s, kind) ? 'in' : kind);

  // ファイルの名前（拡張子の前まで）。1回の書き出しで同じ日時を使い、順番の番号を付ける。背景の名前は入れない（ファイル名に使えない字があるため）
  function name(prefix, date, index, count) {
    const pad = (n, d = 2) => String(n).padStart(d, '0');
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `${prefix.toLowerCase()}-${stamp}-${pad(index + 1, Math.max(2, String(count).length))}`;
  }

  // 1つを画像か動画にする。s：置いた合成（Scene.open・Scene.place の後）、photos：{ bg, cut }（元の写真の Blob）。
  // options：{ type: 'image/jpeg'・'image/png'・'video/mp4', kind, amount, turn, seconds }。progress(0〜1) が false を返したらやめて null を返す。
  // 戻り値：{ blob, ext, changed（選んだ動きを使えず「ゆっくり寄る」にしたか） }
  async function make(s, photos, options, progress = () => {}) {
    if (options.type !== 'video/mp4') {
      const { blob } = await Scene.render(s, { ...photos, type: options.type });
      return { blob, ext: options.type === 'image/png' ? 'png' : 'jpg', changed: false };
    }
    if (Video.blocked(s, 'in') === 'window') throw Object.assign(new Error('window'), { reason: 'window' });
    const kind = kindFor(s, options.kind), v = await Video.open(s, { ...photos, ...options, kind });
    try {
      const r = await Video.encode(v, progress);
      return r && { blob: r.blob, ext: 'mp4', changed: kind !== options.kind };
    } finally { v.dispose(); }
  }

  // items を順に処理する。one(item, i) は、できたものを返す（やめたときは null）。戻り値：{ done: [{ item, result }], failed: [{ item, error }], stopped, fatal }
  // stopped()：やめるか。error.fatal があれば（書き込み先が使えないなど）、残りも同じく失敗するので、そこで止める
  async function run(items, one, stopped = () => false) {
    const out = { done: [], failed: [], stopped: false, fatal: null };
    for (const [i, item] of items.entries()) {
      if (stopped()) { out.stopped = true; break; }
      try {
        const result = await one(item, i);
        if (!result) { out.stopped = true; break; }
        out.done.push({ item, result });
      } catch (error) {
        console.error(error);
        if (error?.fatal) { out.fatal = error; break; }
        out.failed.push({ item, error });
      }
    }
    return out;
  }

  return { ready, kindFor, name, make, run };
})();

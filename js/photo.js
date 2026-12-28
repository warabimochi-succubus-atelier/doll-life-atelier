// 選んだ写真のファイルを読む（撮影情報・中身・縮小画像）。撮影セットとドール写真の読み込みで使う
const Photo = (() => {
  const THUMB = 480; // 縮小画像の長辺（画素）

  // 画面に出す文を userMessage に入れたエラー
  const fail = (userMessage, cause) => Object.assign(new Error(userMessage, { cause }), { userMessage });

  // 描く前に画像をほどいておく（画面が引っかからないように）。画面が隠れている間は img.decode() が終わらないので、待たない（描くときにほどかれる）
  async function decoded(img) {
    let hide;
    const hidden = new Promise((resolve) => {
      hide = () => { if (document.hidden) resolve(); };
      document.addEventListener('visibilitychange', hide);
      hide();
    });
    try { await Promise.race([hidden, img.decode()]); } finally { document.removeEventListener('visibilitychange', hide); }
  }

  async function decode(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      const loaded = new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('image')); });
      img.src = url;
      await loaded;
      await decoded(img);
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // 大きさ width × height に縮めて描き、use(canvas, context) の結果を返す
  async function shrink(img, width, height, use) {
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
    const x = c.getContext('2d', { willReadFrequently: true });
    try {
      x.drawImage(img, 0, 0, c.width, c.height);
      return await use(c, x);
    } finally {
      c.width = c.height = 0; // iPhone の Safari が Canvas のメモリを早く返すように
    }
  }

  // 長辺を max 以下に縮めた Canvas（画面に繰り返し描くためのもの）
  function reduce(img, max) {
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  // 縮小画像。透明な部分を残すときは type を image/png にする。img は画像か Canvas
  function thumbnail(img, type = 'image/jpeg', max = THUMB, quality = 0.8) {
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, k = Math.min(1, max / Math.max(w, h));
    return shrink(img, w * k, h * k, async (c) => {
      const blob = await new Promise((resolve) => c.toBlob(resolve, type, quality));
      if (!blob) throw new Error('toBlob');
      return blob;
    });
  }

  // 画面で角を合わせるための縮小版（ドール写真の元の写真。長辺 2048px の JPEG）
  const preview = (img) => thumbnail(img, 'image/jpeg', 2048, 0.85);

  // size × size に縮めた画像の画素（RGBA の並び）
  const pixels = (img, size) => shrink(img, size, size, (c, x) => x.getImageData(0, 0, c.width, c.height).data);

  // ファイルを読む。戻り値：{ info, width, height（正しい向きでの画素数）, blob, img }
  async function read(file) {
    let buffer, img;
    try { buffer = await file.arrayBuffer(); } catch (e) { throw fail('写真を読み込めませんでした。もう一度選んでください。', e); }
    const info = Exif.shooting(Exif.parse(buffer).tags);
    // 選んだファイルへの参照ではなく、中身を保存できる形にする
    const blob = new Blob([buffer], { type: file.type });
    try { img = await decode(blob); } catch (e) { throw fail('この写真は、このブラウザでは表示できません。PC では JPEG の写真を使ってください。', e); }
    return { info, width: img.naturalWidth, height: img.naturalHeight, blob, img };
  }

  const SAVE_FAILED = '保存できませんでした。端末の空き容量を確かめて、もう一度試してください。';

  // 写真を選ぶボタン（label の中の input と span）の動き。
  // handle(file) の間は押せないようにし、失敗は error の要素に出す
  function bindPicker(input, error, handle) {
    const label = input.closest('label'), text = label.querySelector('span');
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const before = text.textContent, busy = '読み込み中…';
      error.hidden = true;
      label.classList.add('busy');
      text.textContent = busy;
      input.disabled = true;
      try {
        await handle(file);
      } catch (e) {
        console.error(e);
        error.textContent = e.userMessage || '写真を読み込めませんでした。';
        error.hidden = false;
      } finally {
        input.disabled = false;
        input.value = ''; // 同じ写真をもう一度選べるように
        label.classList.remove('busy');
        if (text.textContent === busy) text.textContent = before; // handle が文を変えていたら、そのまま
      }
    });
  }

  return { read, decode, reduce, thumbnail, preview, pixels, fail, bindPicker, SAVE_FAILED };
})();

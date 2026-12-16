// HEIC の奥行きの検証ページ：選んだ写真の補助画像（奥行き・空のマスク）を、2つの読み方で画像にする。
// 1. WebCodecs：補助画像の HEVC のデータを、そのまま VideoDecoder で読む
// 2. 作り直した HEIC：補助画像だけを本体にした小さな HEIC を作り、ブラウザの画像の表示（<img>）で読む
(() => {
  const $ = (s) => document.querySelector(s);
  const lines = [];
  const log = (s) => { lines.push(s); $('#log').textContent = lines.join('\n'); };
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };

  // 画素の値（赤）の最小・最大と、白黒か（赤緑青がほぼ同じか）
  function stats(canvas) {
    const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
    let min = 255, max = 0, gray = true;
    for (let i = 0; i < data.length; i += 4) {
      const v = data[i];
      if (v < min) min = v;
      if (v > max) max = v;
      if (Math.abs(data[i + 1] - v) > 3 || Math.abs(data[i + 2] - v) > 3) gray = false;
    }
    return { min, max, gray };
  }

  // 回転（irot：反時計回りに 90° × n）を付けて描く
  function draw(source, width, height, irot = 0) {
    const turn = irot % 2 === 1, c = el('canvas', { width: turn ? height : width, height: turn ? width : height }), x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2);
    x.rotate((-irot * Math.PI) / 2);
    x.drawImage(source, -width / 2, -height / 2, width, height);
    return c;
  }

  // 値が見やすいように引き伸ばした写し
  function stretch(canvas) {
    const c = el('canvas', { width: canvas.width, height: canvas.height }), x = c.getContext('2d');
    const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), { min, max } = stats(canvas), k = 255 / Math.max(1, max - min);
    for (let i = 0; i < img.data.length; i += 4) for (let j = 0; j < 3; j++) img.data[i + j] = (img.data[i + j] - min) * k;
    x.putImageData(img, 0, 0);
    return c;
  }

  async function viaWebCodecs(file, item) {
    if (!('VideoDecoder' in window)) return { error: 'VideoDecoder がない' };
    const codec = Heic.codecString(item.props.hvcC), config = { codec, description: item.props.hvcC.subarray(8), optimizeForLatency: true };
    let support;
    try { support = await VideoDecoder.isConfigSupported(config); } catch (e) { return { error: `isConfigSupported で失敗：${e.message}`, codec }; }
    if (!support.supported) return { error: '対応していない（isConfigSupported）', codec };
    const frames = [];
    let failure = null;
    const decoder = new VideoDecoder({ output: (f) => frames.push(f), error: (e) => { failure = e; } });
    const t0 = performance.now();
    try {
      decoder.configure(config);
      decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data: Heic.data(file, item) }));
      await decoder.flush();
    } catch (e) { failure ??= e; }
    const ms = Math.round(performance.now() - t0);
    try { decoder.close(); } catch {}
    if (!frames.length) return { error: `読めなかった：${failure?.message ?? 'フレームが出ない'}`, codec, ms };
    const f = frames[0], { width, height } = item.props.ispe;
    const canvas = draw(f, width, height, item.props.irot);
    const info = `${f.format ?? '形式不明'} ${f.codedWidth}×${f.codedHeight}`;
    frames.forEach((x) => x.close());
    return { canvas, codec, ms, info };
  }

  async function viaImage(file, item) {
    const blob = new Blob([Heic.rebuild(file, item)], { type: 'image/heic' }), url = URL.createObjectURL(blob), img = new Image();
    const t0 = performance.now();
    try {
      img.src = url;
      await img.decode();
      const ms = Math.round(performance.now() - t0);
      return { canvas: draw(img, img.naturalWidth, img.naturalHeight, item.props.irot), ms, info: `${img.naturalWidth}×${img.naturalHeight}` };
    } catch (e) {
      return { error: `読めなかった：${e.message || e}` };
    } finally { URL.revokeObjectURL(url); }
  }

  // 奥行きの画像をタップすると、その所の値と距離を出す
  function probe(canvas, depth, label) {
    canvas.addEventListener('click', (e) => {
      const r = canvas.getBoundingClientRect(), x = Math.floor(((e.clientX - r.left) / r.width) * canvas.width), y = Math.floor(((e.clientY - r.top) / r.height) * canvas.height);
      const v = canvas.getContext('2d').getImageData(x, y, 1, 1).data[0];
      let text = `値 ${v}`;
      if (depth?.kind === 'disparity' && depth.min !== null) { const d = depth.min + ((depth.max - depth.min) * v) / 255; text += `（約 ${(1 / d).toFixed(2)} m）`; }
      label.textContent = text;
    });
  }

  async function show(item, file, depth) {
    const title = item.props.auxC, card = el('div', { className: 'card' }, el('b', { textContent: title }));
    $('#out').append(card);
    log(`\n■ ${title}（項目 ${item.id}）${item.props.ispe.width}×${item.props.ispe.height} ビット ${item.props.pixi?.join('/') ?? '?'} 回転 ${item.props.irot ?? 0}`);
    if (depth) log(`  奥行きの説明：${depth.kind} 範囲 ${depth.min}〜${depth.max}（約 ${depth.max ? (1 / depth.max).toFixed(2) : '?'}〜${depth.min ? (1 / depth.min).toFixed(2) : '?'} m）`);
    const row = el('div', { className: 'row' });
    card.append(row);
    for (const [name, run] of [['WebCodecs', viaWebCodecs], ['作り直した HEIC', viaImage]]) {
      const r = await run(file, item), status = el('div');
      if (r.error) {
        status.append(el('span', { className: 'ng', textContent: `${name}：× ` }), r.error);
        log(`  ${name}：× ${r.error}${r.codec ? `（${r.codec}）` : ''}`);
        row.append(el('figure', {}, status));
        continue;
      }
      const s = stats(r.canvas), shown = stretch(r.canvas), value = el('span', { className: 'hint', textContent: 'タップで値' });
      status.append(el('span', { className: 'ok', textContent: `${name}：○ ` }), `${r.info}、${r.ms}ms、値 ${s.min}〜${s.max}${s.gray ? '' : '（色つき）'}`);
      log(`  ${name}：○ ${r.info}、${r.ms}ms、値 ${s.min}〜${s.max}${s.gray ? '、白黒' : '、色つき'}${r.codec ? `（${r.codec}）` : ''}`);
      probe(shown, depth, value);
      row.append(el('figure', {}, shown, el('figcaption', {}, status, el('br'), value)));
    }
  }

  // JPEG に変換されて渡されたとき：本体の後ろにくっついた画像（MPF。Apple は奥行きをここに入れることがある）を探して見せる
  async function showJpeg(buffer) {
    const u8 = new Uint8Array(buffer), text = new TextDecoder('latin1').decode(u8);
    log(`JPEG：MPF ${text.includes('MPF\0') ? 'あり' : 'なし'}、奥行きの説明（XMP の apdi）${text.includes('apdi:') ? 'あり' : 'なし'}`);
    // MPF の目録：入っている画像の数と大きさ（探し方の取りこぼしがないか確かめる）
    const mpf = text.indexOf('MPF\0');
    if (mpf > 0) {
      const t = mpf + 4, le = text.slice(t, t + 2) === 'II', v16 = (p) => (le ? u8[p] | (u8[p + 1] << 8) : (u8[p] << 8) | u8[p + 1]);
      const v32 = (p) => (le ? (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) + u8[p + 3] * 2 ** 24 : u8[p] * 2 ** 24 + ((u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]));
      const ifd = t + v32(t + 4), n = v16(ifd);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (v16(e) !== 0xb002) continue; // MPEntry
        const count = v32(e + 4) / 16, at = t + v32(e + 8), list = [];
        for (let k = 0; k < count; k++) list.push(`${(v32(at + k * 16 + 4) / 1e3).toFixed(0)} KB`);
        log(`MPF の目録：${count} 枚（${list.join('、')}）`);
      }
    }
    const names = [...new Set(text.match(/AuxiliaryImageType[>="]+[^<"]*/g) ?? [])];
    if (names.length) log(`ファイルの中の補助画像の説明：${names.join('、')}`);
    const starts = [];
    for (let i = 2; i < u8.length - 3; i++) if (u8[i] === 0xff && u8[i + 1] === 0xd8 && u8[i + 2] === 0xff && u8[i - 1] === 0xd9 && u8[i - 2] === 0xff) starts.push(i);
    log(`後ろにくっついた画像：${starts.length} 枚`);
    for (let k = 0; k < starts.length; k++) {
      const part = u8.subarray(starts[k], starts[k + 1] ?? u8.length), head = new TextDecoder('latin1').decode(part.subarray(0, 4096));
      const kind = head.match(/apdi:AuxiliaryImageType>([^<]*)</)?.[1] ?? head.match(/AuxiliaryImageType="([^"]*)"/)?.[1] ?? '';
      const xmp = head.includes('apdi:') ? head : '', depth = kind ? Heic.depthInfo(xmp) : null;
      const img = new Image(), url = URL.createObjectURL(new Blob([part], { type: 'image/jpeg' }));
      try {
        img.src = url;
        await img.decode();
        const c = draw(img, img.naturalWidth, img.naturalHeight), s = stats(c), shown = stretch(c), value = el('span', { className: 'hint', textContent: 'タップで値' });
        log(`  ${k + 1}枚目：${img.naturalWidth}×${img.naturalHeight}、${(part.length / 1e3).toFixed(0)} KB、${kind || '種類の説明なし'}、値 ${s.min}〜${s.max}${s.gray ? '、白黒' : '、色つき'}${depth?.min ? `、範囲 ${depth.min}〜${depth.max}` : ''}`);
        probe(shown, depth, value);
        $('#out').append(el('div', { className: 'card' }, el('b', { textContent: `くっついた画像 ${k + 1}：${kind || '種類不明'}` }), el('figure', {}, shown, el('figcaption', {}, value))));
      } catch (e) {
        log(`  ${k + 1}枚目：読めない（${(part.length / 1e3).toFixed(0)} KB）`);
      } finally { URL.revokeObjectURL(url); }
    }
    log('\n終わり');
  }

  async function run(f) {
    $('#out').replaceChildren();
    lines.length = 0;
    log(`ファイル：${f.name}、${f.type || '種類なし'}、${(f.size / 1e6).toFixed(2)} MB`);
    log(`ブラウザ：${navigator.userAgent}`);
    const buffer = await f.arrayBuffer();
    let file;
    try { file = Heic.parse(buffer); } catch (e) {
      log(`HEIC として読めない：${e.message}`);
      if (new Uint8Array(buffer, 0, 2).join() === '255,216') await showJpeg(buffer);
      return;
    }
    const primary = file.items.get(file.primary);
    log(`HEIC：${file.brand}、本体 ${primary?.type} ${primary?.props.ispe ? `${primary.props.ispe.width}×${primary.props.ispe.height}` : ''}、項目 ${file.items.size}`);
    // 本体（ぼけのない画像か）を見る
    const photo = el('img', { alt: '' });
    photo.src = URL.createObjectURL(new Blob([buffer], { type: f.type || 'image/heic' }));
    photo.decode().then(() => log(`本体の画像：○ ${photo.naturalWidth}×${photo.naturalHeight}`), () => log('本体の画像：× このブラウザでは表示できない'));
    $('#out').append(el('div', { className: 'card' }, el('b', { textContent: '本体の画像' }), el('figure', {}, photo)));

    const aux = Heic.auxImages(file).filter((a) => a.type === 'hvc1' && a.props.hvcC && a.props.ispe);
    log(`補助画像：${Heic.auxImages(file).map((a) => `${a.props.auxC}（${a.type}）`).join('、') || 'なし'}`);
    if (!aux.length) { log('奥行きなどの補助画像がない'); return; }
    // 奥行きを先に。10 ビットのものは後
    aux.sort((a, b) => Number(!/auxid:2|depth/.test(a.props.auxC)) - Number(!/auxid:2|depth/.test(b.props.auxC)));
    for (const item of aux) {
      const d = Heic.depthInfo(item.xmp);
      await show(item, file, d.kind ? d : null);
    }
    log('\n終わり');
  }

  $('#file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { await run(f); } catch (err) { console.error(err); log(`途中で失敗：${err.message}`); }
    e.target.value = '';
  });
})();

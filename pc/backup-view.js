// 設定の画面の「データの控え」：保存したデータを1つの zip に書き出し、zip から戻す（PC のアプリ）。
// 形の計算は js/backup.js、読み書きは js/store.js（dump・replaceAll）。決まりは SPECIFICATION.md の「データの控え」
const BackupView = (() => {
  const $ = (s) => document.querySelector(s);
  const MB = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
  let busy = false;

  const status = (text) => { $('#backup-status').textContent = text; };
  function fail(text) {
    $('#backup-error').textContent = text;
    $('#backup-error').hidden = false;
  }
  function setBusy(on) {
    busy = on;
    $('#backup-export').disabled = on;
    $('#backup-file').disabled = on;
  }
  const wait = () => new Promise((resolve) => setTimeout(resolve, 0)); // 様子を描く

  // ---- 書き出す ----
  async function exportAll() {
    if (busy) return;
    setBusy(true);
    $('#backup-error').hidden = true;
    try {
      status('データを集めています…');
      await wait();
      const local = {};
      try {
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (Backup.localKey(k)) local[k] = localStorage.getItem(k); }
      } catch (e) { console.error(e); }
      const data = { stores: await Store.dump(), local }, files = [];
      const packed = { stores: Backup.pack(data.stores, files), local };
      // 中身ごとに大きさと CRC を求める（写真は読んで確かめるだけで、zip にはそのまま並べる）
      let done = 0;
      const total = files.reduce((a, f) => a + (f.blob ? f.blob.size : f.bytes.byteLength), 0);
      for (const [i, f] of files.entries()) {
        const bytes = f.bytes ?? new Uint8Array(await f.blob.arrayBuffer());
        f.size = bytes.byteLength;
        f.crc = Backup.crc32(bytes);
        done += f.size;
        if (i % 5 === 0) status(`写真をまとめています… ${MB(done)} / ${MB(total)} MB`);
      }
      const createdAt = Date.now();
      const m = Backup.manifest(packed, files, { app: APP_VERSION, createdAt, dbVersion: Store.DB_VERSION });
      const json = new TextEncoder().encode(JSON.stringify(m));
      const parts = Backup.zipParts([
        { name: Backup.MANIFEST, data: json, size: json.byteLength, crc: Backup.crc32(json) },
        ...files.map((f, i) => ({ name: `files/${i}`, data: f.blob ?? f.bytes, size: f.size, crc: f.crc })),
      ], new Date(createdAt));
      const blob = new Blob(parts, { type: 'application/zip' }), url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: Backup.fileName(APP_INFO.name, new Date(createdAt)) });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      const c = m.counts;
      status(`控えを書き出しました（撮影セット ${c.sets}・ドール写真 ${c.takes}・ドール ${c.dolls}・基準にする物 ${c.refs}、${MB(blob.size)} MB）。保存した場所を確かめてください。`);
    } catch (e) {
      console.error(e);
      status('');
      fail(e.message === 'backup-too-large' ? 'データが大きすぎて（4GB を超える）、1つの控えにまとめられません。'
        : `控えを書き出せませんでした。ほかのアプリやタブを閉じて、もう一度試してください。（${String(e.message).slice(0, 120)}）`);
    } finally {
      setBusy(false);
    }
  }

  // ---- 戻す ----
  const readAt = (file) => async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());

  // 確かめのダイアログ。置き換えるなら true
  function ask(text) {
    const d = $('#restore-dialog');
    $('#restore-text').textContent = text;
    return new Promise((resolve) => {
      const done = (v) => { d.close(); $('#restore-ok').onclick = $('#restore-cancel').onclick = d.oncancel = null; resolve(v); };
      $('#restore-ok').onclick = () => done(true);
      $('#restore-cancel').onclick = () => done(false);
      d.oncancel = () => done(false);
      d.showModal();
    });
  }

  async function importFile(file) {
    if (busy || !file) return;
    setBusy(true);
    $('#backup-error').hidden = true;
    try {
      status('控えを読んでいます…');
      const read = readAt(file), list = await Backup.entries(file.size, read);
      const head = list.find((e) => e.name === Backup.MANIFEST);
      if (!head) throw new Error('backup-format');
      const json = await read(head.offset, head.size);
      if (Backup.crc32(json) !== head.crc) throw new Error('backup-broken');
      let m;
      try { m = JSON.parse(new TextDecoder().decode(json)); } catch { throw new Error('backup-format'); }
      Backup.check(m, Store.DB_VERSION);
      const c = m.counts ?? {}, when = new Date(m.createdAt).toLocaleString('ja-JP');
      status('');
      const ok = await ask(`${when} に書き出した控え（撮影セット ${c.sets ?? 0}・ドール写真 ${c.takes ?? 0}・ドール ${c.dolls ?? 0}・基準にする物 ${c.refs ?? 0}）で、今のデータをすべて置き換えます。今のデータは消え、元に戻せません。今のデータを残したいときは、先に「控えを書き出す」で書き出してください。`);
      if (!ok) return;
      // 中身を確かめて（CRC）から、Blob か型付き配列にする（控えのファイルが途中で動かされても困らないよう、読んだ中身を使う）
      const byName = new Map(list.map((e) => [e.name, e]));
      const files = [];
      let done = 0;
      const total = m.files.reduce((a, f) => a + f.size, 0);
      for (const [i, f] of m.files.entries()) {
        const e = byName.get(f.name);
        if (!e || e.size !== f.size) throw new Error('backup-broken');
        const bytes = await read(e.offset, e.size);
        if (Backup.crc32(bytes) !== f.crc || e.crc !== f.crc) throw new Error('backup-broken');
        files.push(f.typed ? Backup.typedFrom(f.typed, bytes) : new Blob([bytes], { type: f.type ?? '' }));
        done += f.size;
        if (i % 5 === 0) status(`控えを確かめています… ${MB(done)} / ${MB(total)} MB`);
      }
      status('データを置き換えています…');
      await Store.replaceAll(Backup.unpack(m.data.stores, files));
      try {
        for (const k of Object.keys(localStorage)) if (Backup.localKey(k)) localStorage.removeItem(k);
        for (const [k, v] of Object.entries(m.data.local ?? {})) if (Backup.localKey(k) && typeof v === 'string') localStorage.setItem(k, v);
      } catch (e) { console.error(e); }
      status('控えから戻しました。画面を読み込み直します…');
      setTimeout(() => location.reload(), 800);
    } catch (e) {
      console.error(e);
      status('');
      fail(e.message === 'backup-format' ? 'このファイルは、このアプリの控えではありません。「控えを書き出す」で作った zip を選んでください。'
        : e.message === 'backup-newer' ? 'このアプリより新しい版で書き出した控えです。アプリを新しくしてから戻してください。'
          : e.message === 'backup-broken' ? '控えのファイルが壊れているため、戻せませんでした。今のデータは変えていません。'
            : `控えから戻せませんでした。今のデータは変えていません。（${String(e.message).slice(0, 120)}）`);
    } finally {
      setBusy(false);
      $('#backup-file').value = '';
    }
  }

  $('#backup-export').addEventListener('click', exportAll);
  $('#backup-file').addEventListener('change', (e) => importFile(e.target.files[0]));

  return {};
})();

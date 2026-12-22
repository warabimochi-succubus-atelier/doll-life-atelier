// ページに渡す関数（PC のアプリの外側）。決めたものだけを window.doaNative に置く。nodeIntegration は使わない。
// ページは、doaNative があるかどうかで Electron の中かを知る（SPECIFICATION.md の「PC のアプリ（編集・仕上げ）」）
const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((a) => a.startsWith('--doa-shell-version='));
// 外側の答え（{ value } か { error }）を、値かエラーにする
async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r?.error) throw new Error(r.error);
  return r?.value;
}
let downloads = 0;

contextBridge.exposeInMainWorld('doaNative', {
  version: arg ? arg.split('=')[1] : '0.0.0', // 外側の版（electron/package.json の version）
  openReleases: () => ipcRenderer.invoke('doa:open-releases'), // 外側の新しい版を置く所を、いつものブラウザで開く
  retry: () => ipcRenderer.invoke('doa:retry'), // つながらないときの案内から、アプリを開き直す
  showReceive: () => ipcRenderer.invoke('doa:show-receive'), // 受け取りの窓（iPhone で開くアドレス・番号・QR コード）を出す
  // まとめて書き出すときの保存先（electron/folder.js）。フォルダの場所はページに渡さない
  folder: {
    pick: () => call('doa:folder-pick'), // フォルダを選ぶ画面を出す。{ id, name（フォルダの名前） }。やめたら null
    save: (id, name, data) => call('doa:folder-save', id, name, data), // 新しいファイルを書く（data は Uint8Array。同じ名前があれば失敗する）
  },
  // 機械学習での切り抜き（10-4。electron/cutout.js）。file はモデルのファイル（js/cutout.js の file）
  cutout: {
    has: (file) => call('doa:cutout-has', file), // 外側にファイルがあるか
    download: async (file, onProgress) => { // ファイルを取る。onProgress(取った量, 全体)
      const id = ++downloads;
      const listener = (e, at, done, total) => { if (at === id && typeof onProgress === 'function') onProgress(done, total); };
      ipcRenderer.on('doa:cutout-progress', listener);
      try { await call('doa:cutout-download', file, id); } finally { ipcRenderer.removeListener('doa:cutout-progress', listener); }
    },
    // 推論する。{ file, data（Float32Array）, width, height, last, gpu, mode（'auto'・'gpu'・'cpu'） } → { data（Float32Array）, dims, backend }
    run: (req) => call('doa:cutout-run', req),
    state: () => call('doa:cutout-state'), // GPU（DirectML）の様子 { dml, failures, limit, off, lastError }
    reset: () => call('doa:cutout-reset'), // GPU で続けて失敗した記録を消す
  },
});

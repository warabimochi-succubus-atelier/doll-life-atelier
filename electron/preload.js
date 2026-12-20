// ページに渡す関数（PC のアプリの外側）。決めたものだけを window.doaNative に置く。nodeIntegration は使わない。
// ページは、doaNative があるかどうかで Electron の中かを知る（SPECIFICATION.md の「PC のアプリ（編集・仕上げ）」）
const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((a) => a.startsWith('--doa-shell-version='));

contextBridge.exposeInMainWorld('doaNative', {
  version: arg ? arg.split('=')[1] : '0.0.0', // 外側の版（electron/package.json の version）
  openReleases: () => ipcRenderer.invoke('doa:open-releases'), // 外側の新しい版を置く所を、いつものブラウザで開く
  retry: () => ipcRenderer.invoke('doa:retry'), // つながらないときの案内から、アプリを開き直す
  showReceive: () => ipcRenderer.invoke('doa:show-receive'), // 受け取りの窓（iPhone で開くアドレス・番号・QR コード）を出す
});

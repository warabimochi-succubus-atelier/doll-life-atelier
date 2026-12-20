// 受け取りの窓（receive.html。外側のファイル）に渡す関数。公開しているページ（preload.js）には渡さない
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('doaReceive', {
  info: () => ipcRenderer.invoke('doa:receive-info'), // アドレス・番号・QR コード・置き場所・記録
});

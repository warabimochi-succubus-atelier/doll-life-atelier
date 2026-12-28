// PC のアプリの外側（Electron）。画面と計算は GitHub Pages の pc.html を読み、外側には PC でしかできない部分だけを入れる。
// 10-1：公開しているページを開くだけ。守り（開ける場所・許可・新しい窓）、保存の画面、つながらないときの案内、外側の版をページに渡す。
// 10-2：写真の受け取り（receive.js。tools/receive/receive.py と同じ口）を起動中ずっと動かし、受け取りの窓にアドレス・番号・QR コードを出す。
// 10-4：機械学習での切り抜きの推論（cutout.js。onnxruntime-node の DirectML か CPU）。窓を止めないよう、別のプログラムで動かす（cutout-process.js）。
// まとめて書き出すときの、フォルダへの保存（folder.js）。
// 10-5：データを消えにくくする許可（persistent-storage）と、窓の位置と大きさを覚える。
// 決めた形は SPECIFICATION.md の「PC のアプリ（編集・仕上げ）」、比べた案は docs/electron-plan.md
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell, utilityProcess } = require('electron');
const { APP_URL: PUBLISHED, RELEASES_URL, allowed: allowedUrl, devUrl, offline, fitBounds } = require('./shell');
const Receive = require('./receive');
const Qr = require('./qr');
const Cutout = require('./cutout-process');
const Folder = require('./folder');
const Migrate = require('./migrate');

const OFFLINE = pathToFileURL(path.join(__dirname, 'offline.html')).href;
// 開発中（zip にしていないとき）だけ、環境変数 DOA_DEV_URL で手元のページ（この PC の localhost の pc.html など）を開ける
const DEV = !app.isPackaged && devUrl(process.env.DOA_DEV_URL || '') ? process.env.DOA_DEV_URL : '';
const APP_URL = DEV || PUBLISHED;
const allowed = (url, offlineUrl = '') => allowedUrl(url, offlineUrl, DEV && new URL('./', DEV).href);
// ページから使える許可。同じ PC の受け取りサーバー（127.0.0.1）を読むのに要る（ブラウザでは「このデバイス上の他のアプリとサービスにアクセスする」）。
// persistent-storage：データ（IndexedDB）を、ディスクの空きが少ないときなどにも Chromium が消さないようにする（設定の「データの保護」）
const PERMISSIONS = new Set(['local-network-access', 'loopback-network', 'persistent-storage']);

let win = null;
let receiveWin = null;
let cutout = null; // 切り抜きの推論（初めて使うときに作る）
// 受け取りの様子（受け取りの窓に出す）
const receiving = { running: false, url: '', code: '', folder: '', qr: '', error: '', log: [], server: null };

function log(line) {
  const d = new Date(), t = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  receiving.log.push(`${t} ${line}`);
  if (receiving.log.length > 200) receiving.log.shift();
  if (!app.isPackaged) console.log(line);
}

// 受け取りを始める。口が使われているとき（Python 版の受け取りサーバーが動いているときなど）は、理由を出して始めない
async function startReceive() {
  try {
    const store = new Receive.Store(Receive.defaultBase());
    const code = new Receive.Code();
    const ip = await Receive.lanAddress();
    const tls = await Receive.certificate(path.join(store.base, 'cert'), ip);
    receiving.server = await Receive.start({ store, code, page: Receive.readPage(), tls, log });
    receiving.running = true;
    receiving.code = code.value;
    receiving.folder = `${store.base}（受け取った写真 received\\、送り出し outbox\\）`;
    if (ip) {
      receiving.url = `https://${ip}:${receiving.server.port}/`;
      receiving.qr = `data:image/svg+xml;base64,${Buffer.from(Qr.toSvg(Qr.encode(Receive.qrText(receiving.url, code)))).toString('base64')}`;
    }
    log(`受け取りを始めました（番号 ${code.value}）`);
  } catch (e) {
    receiving.error = e.code === 'EADDRINUSE'
      ? `ポート ${Receive.PORT} か ${Receive.LOCAL_PORT} が使われているため、受け取りを始められませんでした。別の受け取りサーバー（python tools/receive/receive.py）が動いているときは、そちらの画面のアドレスと番号を使えます。止めてから、このアプリを起動し直すと、ここで受け取れます。`
      : `受け取りを始められませんでした：${e.message}`;
    log(receiving.error);
  }
}

// 受け取りの窓（アドレス・番号・QR コード・記録）。外側のファイルだけを開き、どこへも移らない
function showReceive() {
  if (receiveWin && !receiveWin.isDestroyed()) { receiveWin.show(); receiveWin.focus(); return; }
  receiveWin = new BrowserWindow({
    width: 720,
    height: 560,
    title: '写真の受け取り',
    parent: win || undefined,
    backgroundColor: '#eef5fc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'receive-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  receiveWin.setMenu(null);
  receiveWin.webContents.on('will-navigate', (e) => e.preventDefault());
  receiveWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  receiveWin.loadFile(path.join(__dirname, 'receive.html'));
}

// 窓の位置と大きさを覚えるファイル（%APPDATA% のアプリのフォルダ）
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
function savedBounds() {
  try { return fitBounds(JSON.parse(fs.readFileSync(boundsFile(), 'utf8')), screen.getAllDisplays().map((d) => d.workArea)); } catch { return null; }
}
function saveBounds() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  try { fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch (e) { log(`窓の大きさを覚えられませんでした：${e.message}`); }
}

function createWindow() {
  const bounds = savedBounds();
  win = new BrowserWindow({
    width: bounds?.width ?? 1400,
    height: bounds?.height ?? 900,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    backgroundColor: '#eef5fc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      additionalArguments: [`--doa-shell-version=${app.getVersion()}`],
    },
  });
  const contents = win.webContents;

  // 公開しているアプリの場所と、つながらないときの案内のほかへは移らない。新しい窓は開かない
  contents.on('will-navigate', (e, url) => { if (!allowed(url, OFFLINE)) e.preventDefault(); });
  contents.on('will-redirect', (e, url) => { if (!allowed(url, OFFLINE)) e.preventDefault(); });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // 公開しているアプリに届かないときは、案内を出す（「もう一度」で開き直す）
  contents.on('did-fail-load', (e, code, description, url, isMainFrame) => {
    if (isMainFrame && url !== OFFLINE && offline(code)) win.loadURL(OFFLINE);
  });

  if (bounds?.maximized) win.maximize();
  // 動かしたり大きさを変えたりしたら覚える（ページから窓を閉じたときは close が来ないことがあるため、閉じるときだけに頼らない）
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(saveBounds, 500); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, later);
  win.on('close', () => { clearTimeout(timer); saveBounds(); });
  win.on('closed', () => { if (receiveWin && !receiveWin.isDestroyed()) receiveWin.close(); win = null; });
  win.loadURL(APP_URL);
}

// 窓の中のページの許可：受け取りサーバーを読む許可だけを、公開しているアプリに与える。カメラ・位置情報・通知などは断る
function guardSession() {
  const s = session.defaultSession;
  s.setPermissionRequestHandler((contents, permission, callback, details) => {
    const granted = PERMISSIONS.has(permission) && allowed(details.requestingUrl || contents.getURL());
    if (!app.isPackaged) console.log(`permission ${permission}: ${granted ? 'granted' : 'denied'}`); // 開発中だけ、求められた許可を書き出す
    callback(granted);
  });
  s.setPermissionCheckHandler((contents, permission, origin, details) => PERMISSIONS.has(permission) && allowed(details?.requestingUrl || contents?.getURL() || ''));
  // 書き出し（ファイルに保存）は、保存の画面を出してから保存する
  s.on('will-download', (e, item) => { item.setSaveDialogOptions({ title: /-backup-[\d-]+\.zip$/i.test(item.getFilename()) ? 'データの控えを保存' : /\.zip$/i.test(item.getFilename()) ? '書き出したものを保存' : '画像を保存' }); });
}

// メニュー：読み込み直す・拡大・開発者ツール（困ったときに、エラーの中身を見るため）
function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: '受け取り',
      submenu: [{ label: 'iPhone 用の QR コードを出す', accelerator: 'F2', click: showReceive }],
    },
    {
      label: '表示',
      submenu: [
        { label: '読み込み直す', accelerator: 'F5', click: () => win?.loadURL(APP_URL) },
        { type: 'separator' },
        { label: '拡大', role: 'zoomIn' },
        { label: '縮小', role: 'zoomOut' },
        { label: '元の大きさ', role: 'resetZoom' },
        { type: 'separator' },
        { label: '開発者ツール', accelerator: 'F12', role: 'toggleDevTools' },
      ],
    },
  ]));
}

// 切り抜きの推論。モデルは %APPDATA% のアプリのフォルダ（models）に置く
function cutoutTool() {
  const models = path.join(app.getPath('userData'), 'models');
  cutout ??= Cutout.create({
    folder: models,
    log,
    fork: (off) => utilityProcess.fork(path.join(__dirname, 'cutout-worker.js'), [models, off ? 'off' : ''], { serviceName: 'cutout' }),
  });
  return cutout;
}
// 切り抜きは、窓の中の公開しているアプリからだけ受け付ける
const fromApp = (e) => Boolean(win) && e.sender === win.webContents && allowed(e.senderFrame?.url || '');
// エラーは { error } で返す（invoke のエラーには、余計な前置きが付くため）
async function answer(e, fn) {
  if (!fromApp(e)) return { error: 'denied' };
  try { return { value: await fn() }; } catch (err) { return { error: String(err.message) }; }
}

// ページから呼ばれる関数（preload.js で決めたものだけ）
ipcMain.handle('doa:open-releases', () => shell.openExternal(RELEASES_URL));
ipcMain.handle('doa:retry', () => win?.loadURL(APP_URL));
ipcMain.handle('doa:show-receive', () => showReceive());
ipcMain.handle('doa:cutout-has', (e, file) => answer(e, () => cutoutTool().has(file)));
ipcMain.handle('doa:cutout-download', (e, file, id) => answer(e, () => cutoutTool().download(file, (done, total) => {
  if (!e.sender.isDestroyed()) e.sender.send('doa:cutout-progress', id, done, total);
})));
ipcMain.handle('doa:cutout-run', (e, req) => answer(e, () => cutoutTool().run(req)));
ipcMain.handle('doa:cutout-state', (e) => answer(e, () => cutoutTool().state()));
ipcMain.handle('doa:cutout-reset', (e) => answer(e, () => cutoutTool().reset()));
// まとめて書き出すときの保存先（folder.js）。フォルダを選ぶ画面は外側が出す
const folder = Folder.create({
  pick: async (last) => {
    const r = await dialog.showOpenDialog(win, { title: '書き出したものを保存するフォルダ', buttonLabel: 'ここに保存', properties: ['openDirectory', 'createDirectory'], ...(last ? { defaultPath: last } : {}) });
    return r.canceled ? null : r.filePaths[0];
  },
});
ipcMain.handle('doa:folder-pick', (e) => answer(e, () => folder.pick()));
ipcMain.handle('doa:folder-save', (e, id, name, data) => answer(e, () => folder.save(id, name, data)));
// 受け取りの窓だけが読める（番号を、公開しているページには渡さない）
ipcMain.handle('doa:receive-info', (e) => {
  if (!receiveWin || e.sender !== receiveWin.webContents) return null;
  const { server, ...info } = receiving;
  return info;
});

// 前の名前（1.5.2 まで）のフォルダのデータを、初めて開いたときに写す。app の準備の前（Chromium がデータを開く前）に行う。
// 写せないときは開かない（空のデータで始まり、消えたように見えるのを防ぐ）
function migrate() {
  try {
    if (Migrate.userData(app.getPath('userData'))) log('前の名前のアプリのデータを写しました');
    if (Migrate.receiveBase(Receive.defaultBase())) log('前の名前のフォルダから、受け取った写真を写しました');
    return true;
  } catch (e) {
    dialog.showErrorBox('前のデータを写せませんでした', `前の名前のアプリ（${Migrate.OLD_NAME}）が開いていたら、閉じてから、もう一度開いてください。閉じてもだめなときは、ディスクの空きを確かめてください。前のデータはそのまま残っています。\n\n${e.message}`);
    return false;
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else if (!migrate()) {
  app.exit(1);
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    guardSession();
    setMenu();
    await startReceive();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { receiving.server?.close(); cutout?.release(); });
  // 窓のほかに、新しく何かを作らせない（webview など）
  app.on('web-contents-created', (e, contents) => {
    contents.on('will-attach-webview', (ev) => ev.preventDefault());
  });
}

// PC のアプリの外側（Electron）の決まり：開ける場所、外で開くアドレス、版の比べ方。Electron に依存しない（node --test で確かめる）。
// 決めた形は SPECIFICATION.md の「PC のアプリ（編集・仕上げ）」、比べた案は docs/electron-plan.md
const APP_BASE = 'https://warabimochi-succubus-atelier.github.io/doll-outing-atelier/';
const APP_URL = `${APP_BASE}pc.html`;
// 外側の新しい版を置く所。「新しい版があります」から、いつものブラウザで開く
const RELEASES_URL = 'https://github.com/warabimochi-succubus-atelier/doll-outing-atelier/releases';

// 窓の中で開いてよいか：公開しているアプリの場所（https のみ）と、つながらないときの案内（外側のファイル）だけ。
// devBase：開発中（zip にしていないとき）だけ、手元のページ（http://localhost:8766/ など）も開ける
function allowed(url, offlineUrl = '', devBase = '') {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (offlineUrl && u.href.split('#')[0] === offlineUrl) return true;
  const inside = (base) => u.origin === new URL(base).origin && u.pathname.startsWith(new URL(base).pathname);
  if (devBase && devUrl(devBase) && inside(devBase)) return true;
  return u.protocol === 'https:' && inside(APP_BASE);
}

// 開発中に開く手元のページとして使えるか（この PC の中の http だけ）
function devUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  } catch { return false; }
}

// 版（1.2.3）を比べる。a が b より古ければ負
function compare(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// ページの読み込みの失敗が、つながらないこと（ネットワークの失敗）によるものか。Chromium のエラー番号（net_error_list）
// -2 失敗、-7 時間切れ、-21 ネットワークが変わった、-100〜-199 接続（-105 名前が引けない、-106 インターネットにつながらない を含む）
function offline(errorCode) {
  return [-2, -7, -21].includes(errorCode) || (errorCode <= -100 && errorCode > -200);
}

module.exports = { APP_BASE, APP_URL, RELEASES_URL, allowed, devUrl, compare, offline };

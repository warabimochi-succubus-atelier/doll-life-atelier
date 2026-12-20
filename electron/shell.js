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

// 覚えておいた窓の位置と大きさ（{ x, y, width, height, maximized }）を、今の画面に合わせて使えるか確かめる。
// areas：画面ごとの作業領域（{ x, y, width, height }）。どの画面にも 100px 以上重ならなければ（画面を外したときなど）使わない
const MIN_SIZE = { width: 800, height: 600 };
function fitBounds(saved, areas) {
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return null;
  const width = Math.max(MIN_SIZE.width, Math.round(saved.width)), height = Math.max(MIN_SIZE.height, Math.round(saved.height));
  const b = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
  const seen = areas.some((a) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= 100 && Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y) >= 100);
  return seen ? { ...b, maximized: Boolean(saved.maximized) } : null;
}

module.exports = { APP_BASE, APP_URL, RELEASES_URL, allowed, devUrl, compare, offline, fitBounds, MIN_SIZE };

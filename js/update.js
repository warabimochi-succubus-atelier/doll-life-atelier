// 新しい版の確認の計算（PC のアプリ）：版の読み取りと比較、ページが読むファイルの一覧。画面は pc/update-view.js
const Update = (() => {
  // js/version.js の中身から版を読む（読めなければ null）
  const version = (text) => text.match(/APP_VERSION = '(\d+\.\d+\.\d+)'/)?.[1] ?? null;

  // a が b より新しいか（例：0.10.0 は 0.9.0 より新しい）
  function newer(a, b) {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  }

  // ページ（HTML）が読む、このサイトのスクリプト・スタイル・画像。HTML に書いた順で、重なりは除く
  const files = (html) => [...new Set([...html.matchAll(/<(?:script|link|img)\b[^>]*?\s(?:src|href)="([^"#:?]+\.(?:js|css|png))"/g)].map((m) => m[1]))];

  return { version, newer, files };
})();

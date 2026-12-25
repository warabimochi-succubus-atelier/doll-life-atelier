// アプリの名前を変える前（外側の 1.5.2 まで。Doll Outing Atelier）のフォルダから、データを1回だけ写す。Electron に依存しない（node --test で確かめる）。
// 元のフォルダは消さない。途中で失敗したら、写しかけを消して例外を投げる（次に開いたときにやり直せる）
const fs = require('node:fs');
const path = require('node:path');

const OLD_NAME = 'Doll Outing Atelier';
// アプリのデータ（%APPDATA%）のうち、写さないもの。Chromium が作り直すキャッシュと、動いているあいだだけの印
const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'DevToolsActivePort', 'lockfile']);
// アプリのデータがあるかの印。Chromium が初めての起動で作るファイル
const MARKER = 'Local State';

function copy(from, to) {
  if (fs.statSync(from).isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copy(path.join(from, name), path.join(to, name));
    return;
  }
  fs.copyFileSync(from, to);
  const s = fs.statSync(from);
  fs.utimesSync(to, s.atime, s.mtime); // 証明書の期限を更新日時で見るので、日時も写す
}

// from から to へ写す。写したら true、写すものがないか、to をもう使っていれば false。
// marker：to のフォルダが先に作られているとき（アプリのデータ）に、使ったことがあるかを見るファイル。最後に置く
function folder(from, to, { marker = '', skip = new Set() } = {}) {
  if (!fs.existsSync(from) || fs.existsSync(path.join(to, marker))) return false;
  const temp = `${to}.copying`;
  fs.rmSync(temp, { recursive: true, force: true }); // 前に途中で止まった写しかけ
  try {
    fs.mkdirSync(temp, { recursive: true });
    for (const name of fs.readdirSync(from)) if (!skip.has(name)) copy(path.join(from, name), path.join(temp, name));
    if (!marker) {
      fs.renameSync(temp, to);
      return true;
    }
    fs.mkdirSync(to, { recursive: true });
    const names = fs.readdirSync(temp);
    for (const name of [...names.filter((n) => n !== marker), ...names.filter((n) => n === marker)]) {
      fs.rmSync(path.join(to, name), { recursive: true, force: true });
      fs.renameSync(path.join(temp, name), path.join(to, name));
    }
    fs.rmSync(temp, { recursive: true, force: true });
    return true;
  } catch (e) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw e;
  }
}

// アプリのデータ（to = %APPDATA%\<アプリ名>）
const userData = (to) => folder(path.join(path.dirname(to), OLD_NAME), to, { marker: MARKER, skip: SKIP });
// 受け取りの置き場所（to = ユーザーのフォルダ\<アプリ名>）
const receiveBase = (to) => folder(path.join(path.dirname(to), OLD_NAME), to);

module.exports = { OLD_NAME, MARKER, SKIP, folder, userData, receiveBase };

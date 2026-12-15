// node_modules の 8th Wall Engine（dist 一式）を vendor/xr/ にコピーする。
// 中身は変えずにそのまま置く（ライセンスで、配布元の形のまま使うことになっている）。CDN は使わない。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.0.0'; // package.json と同じ値。上げるときは両方を変え、実機で確かめ直す
const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '..', 'node_modules', '@8thwall', 'engine-binary');
const dest = path.resolve(here, '..', 'vendor', 'xr');

if (!fs.existsSync(pkg)) {
  console.error('@8thwall/engine-binary がありません。prototypes/height-check で npm ci を実行してください');
  process.exit(1);
}
const installed = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
if (installed !== VERSION) {
  console.error(`入っている版は ${installed} です。${VERSION} に固定しています（npm ci で入れ直してください）`);
  process.exit(1);
}
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(path.join(pkg, 'dist'), dest, { recursive: true });
console.log(`8th Wall Engine ${VERSION} を ${path.relative(process.cwd(), dest) || dest} にコピーしました`);

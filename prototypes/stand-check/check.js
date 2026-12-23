// 試作の確認：node check.js <切り抜き PNG・polys.json（手で拾った輪郭）・input.json（クリックとなぞり）のあるフォルダ> [減らす操作]
const fs = require('fs'), path = require('path'), Png = require('./png.js');
// 計算は本体の js/stand.js（ブラウザ用のスクリプト）を使う
const Stand = require('vm').runInThisContext(`${fs.readFileSync(path.join(__dirname, '../../js/stand.js'), 'utf8')};Stand`);
const dir = process.argv[2], mode = process.argv[3] ?? 'all', STEP = 4;
// jitterN：どの点も最大 ±24 画素（画面では約4画素）ずらす。dot：足のなぞりを、真ん中の点だけにする。rim5：縁の点を5つにする
let seedNo = Number(mode.match(/^jitter(\d+)/)?.[1] ?? 0) * 7919 + 1;
const rnd = () => { seedNo = (seedNo * 48271) % 2147483647; return seedNo / 2147483647 - 0.5; };
const move = (l) => (mode.startsWith('jitter') ? l.map(([x, y]) => [x + rnd() * 48, y + rnd() * 48]) : l);
const truth = JSON.parse(fs.readFileSync(path.join(dir, 'polys.json'))), input = JSON.parse(fs.readFileSync(path.join(dir, 'input.json')));
const inside = (x, y, P) => { let r = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [a, b] = P[i], [c, d] = P[j]; if ((b > y) !== (d > y) && x < ((c - a) * (y - b)) / (d - b) + a) r = !r; } return r; };
for (const k of Object.keys(input)) {
  const im = Png.read(path.join(dir, `${k}.png`), STEP), v = input[k], s = (l) => move(l).map(([x, y]) => [x / STEP, y / STEP]);
  const arg = { rim: s(mode === 'rim5' ? v.rim.slice(0, 5) : v.rim), feet: v.feet.map((f) => (mode === 'dot' ? s([f[0].map((a, i) => (a + f[1][i]) / 2)]) : s(f))), pole: v.pole && mode !== 'nopole' ? s(v.pole) : [] };
  const t = Date.now(), r = Stand.remove(im, arg), ms = Date.now() - t;
  if (!r) { console.log(k, '合わない'); continue; }
  let foot = 0, lost = 0, stand = 0, left = 0; const o = { width: 560, height: 420, data: new Uint8ClampedArray(560 * 420 * 4) }, ox = Math.round(r.disc.x - 280), oy = Math.min(im.height - 420, Math.round(r.disc.y - 250));
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
    const i = y * im.width + x, a = im.data[i * 4 + 3] >= 128, keep = inside((x + 0.5) * STEP, (y + 0.5) * STEP, truth[k]);
    const low = y * STEP > v.top;
    if (a && !keep) { stand++; if (r.data[i] < 0.5) left++; } else if (a && low) { foot++; }
    if (a && keep && r.data[i] >= 0.5) lost++;
    if (x < ox || x >= ox + 560 || y < oy || y >= oy + 420) continue;
    const q = ((y - oy) * 560 + x - ox) * 4, c = r.data[i] >= 0.5 ? 0 : im.data[i * 4 + 3] / 255;
    const bad = a && (keep ? r.data[i] >= 0.5 : r.data[i] < 0.5);
    for (let j = 0; j < 3; j++) o.data[q + j] = bad ? (keep ? [230, 0, 60] : [255, 220, 0])[j] : im.data[i * 4 + j] * c + [90, 40, 30][j] * (1 - c);
    o.data[q + 3] = 255;
  }
  Png.write(path.join(dir, 'out', `stand_${mode}_${k}.png`), o);
  console.log(mode, k, `足が消えた ${(lost / foot * 100).toFixed(1)}%`, `台が残った ${(left / stand * 100).toFixed(1)}%`, `${ms}ms`);
}

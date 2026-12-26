// クリックでガラスを選ぶ方法を、手で囲んだ正解と比べる：node compare.js 写真と cases.json のフォルダ
const fs = require('fs'), path = require('path'), vm = require('vm');
const load = (f, name) => vm.runInThisContext(`${fs.readFileSync(path.join(__dirname, f), 'utf8')}\n${name}`);
const Area = load('../../js/area.js', 'Area'), Glass = load('glass.js', 'Glass');
const dir = process.argv[2], read = (f) => fs.readFileSync(path.join(dir, f));
const cases = JSON.parse(read('cases.json')), sizes = JSON.parse(read('sizes.json'));
const iou = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { i += a[k] && b[k] ? 1 : 0; u += a[k] || b[k] ? 1 : 0; } return u ? i / u : 0; };
const rows = {};
for (const [key, c] of Object.entries(cases)) {
  const [w, h] = sizes[c.photo], rgba = read(`${c.photo}.rgba`);
  const poly = c.poly.map(([x, y]) => (c.crop ? { x: (150 + x / 1.2) * (w / 1200), y: (80 + y / 1.2) * (h / 798) } : { x: (x / 660) * w, y: (y / 880) * h }));
  const truth = Area.polygon(w, h, poly).map((v) => (v > 127 ? 1 : 0));
  const pts = c.clicks.map(([u, v]) => [u * w, v * h]);
  const row = rows[key] = {};
  const score = (name, m) => { row[name] = iou(m, truth).toFixed(2); fs.writeFileSync(path.join(dir, `${key}.${name}.mask`), Buffer.from(m)); };
  const four = (f) => { const s = read(f); return [0, 1, 2, 3].map((k) => s.subarray(k * w * h, (k + 1) * w * h)); };
  score('色60', Area.pick(rgba, w, h, ...pts[0], 60).map((v) => (v > 127 ? 1 : 0)));
  const f = fs.readdirSync(dir).find((n) => n.startsWith(`${c.photo}.364.`)), [dw, dh] = f.split('.')[2].split('x').map(Number);
  const b = read(f), depth = { width: dw, height: dh, data: new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) };
  score('奥行4', Glass.byDepth(depth, w, h, pts.slice(0, 1), 0.04));
  for (const n of [1, 2, 3]) if (n <= pts.length) { const all = four(`${key}.sam${n}`); score(`点${n}`, all[0]); if (n > 1) score(`点${n}広`, all[3]); }
  for (const t of ['ぴったり', '外2', '内2', 'ずれ3']) score(`枠${t}`, four(`${key}.box${t}`)[0]);
  for (const a of ['自動2', '自動3']) for (const t of ['ぴったり', '外2', '内2', 'ずれ3']) score(`${a}${t}`, four(`${key}.${a}${t}`)[0]);
  if (pts.length > 1) for (const t of ['ぴったり', '外2', '内2', 'ずれ3']) score(`枠点${t}`, four(`${key}.both${t}`)[0]);
}
console.table(rows);
const mean = {};
for (const r of Object.values(rows)) for (const [k, v] of Object.entries(r)) (mean[k] ??= []).push(Number(v));
console.table(Object.fromEntries(Object.entries(mean).map(([k, v]) => [k, { 平均: (v.reduce((a, b) => a + b) / v.length).toFixed(2), '0.9以上': `${v.filter((x) => x >= 0.9).length}/${v.length}` }])));

// 試作（prototypes/window-check/window.js）の計算。位置情報のない、図形で作った窓で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = 'prototypes/window-check/window.js';
const W = vm.runInThisContext(`${fs.readFileSync(path.join(__dirname, '..', file), 'utf8')}\nWindowGlass`, { filename: file });

// 260×200 の茶色い枠に、暗いガラスを2枚。間は 20 画素の桟で、幅 2 画素の暗いすき間でつながっている。左のガラスには光の点がある
const w = 260, h = 200;
function scene() {
  const d = new Uint8ClampedArray(w * h * 4);
  const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set([...c, 255], (y * w + x) * 4); };
  rect(0, 0, w, h, [150, 100, 60]);
  rect(20, 20, 120, 180, [20, 24, 30]); rect(140, 20, 240, 180, [20, 24, 30]);
  rect(120, 100, 140, 102, [20, 24, 30]);
  rect(60, 50, 66, 56, [240, 240, 240]);
  return d;
}
const count = (m) => m.reduce((s, v) => s + (v ? 1 : 0), 0);

test('クリックしたガラスだけを選び、細いすき間からとなりへ広がらず、光の点は埋める', () => {
  const m = W.pick(scene(), w, h, 40, 150, 40, 3);
  assert.ok(Math.abs(count(m) - 100 * 160) <= 10, `${count(m)}`);
  assert.equal(m[52 * w + 62], 1);
  assert.equal(m[150 * w + 200], 0);
});

test('囲んだ形の中だけを選ぶ', () => {
  const m = W.polygon(w, h, [{ x: 20, y: 20 }, { x: 120, y: 20 }, { x: 120, y: 180 }, { x: 20, y: 180 }]);
  assert.equal(count(m), 100 * 160);
  assert.deepEqual(W.bounds(m.map((v) => v * 255), w, h), { x: 20, y: 20, width: 100, height: 160 });
});

function run(values, alpha) {
  const base = scene(), before = scene(), mask = new Uint8Array(w * h), doll = new Uint8ClampedArray(w * h * 4);
  W.add(mask, W.pick(base, w, h, 40, 150, 40, 3));
  for (let i = 0; i < w * h; i++) doll.set([200, 200, 200, alpha], i * 4);
  W.compose(base, doll, mask, w, h, { glass: W.bounds(mask, w, h), light: { x: 70, y: 60 }, values });
  return { base, before, mask, at: (x, y) => base[(y * w + x) * 4], old: (x, y) => before[(y * w + x) * 4] };
}

test('ガラスの外（枠・桟・となりのガラス）は1画素も変えない', () => {
  const r = run({}, 255);
  for (let i = 0; i < w * h; i++) if (!r.mask[i]) for (let c = 0; c < 4; c++) assert.equal(r.base[i * 4 + c], r.before[i * 4 + c]);
});

test('映り込みは、光の量としてドールに重なる。弱めると暗くなる', () => {
  const full = run({ reflect: 100 }, 255), half = run({ reflect: 50 }, 255), none = run({ reflect: 0 }, 255);
  assert.ok(full.at(62, 52) > full.at(75, 52), '光の点は、ドールの手前に見える');
  assert.ok(full.at(62, 52) > half.at(62, 52) && half.at(62, 52) > none.at(62, 52));
  assert.ok(Math.abs(none.at(62, 52) - none.at(75, 52)) <= 1, '残さなければ、光の点は消える');
});

test('ドールも明かりもなく、映り込みを残せば、元の写真のまま', () => {
  const r = run({ reflect: 100, room: 0 }, 0);
  for (let i = 0; i < r.base.length; i++) assert.ok(Math.abs(r.base[i] - r.before[i]) <= 1);
});

test('映り込みを弱めても、ドールのない所は変えない。0 なら、開いた窓のようにドールだけが見える', () => {
  const r = run({ reflect: 0, room: 0 }, 0);
  for (let i = 0; i < r.base.length; i++) assert.ok(Math.abs(r.base[i] - r.before[i]) <= 1);
  const open = run({ reflect: 0, room: 0 }, 255), dark = run({ reflect: 0, room: 100 }, 255);
  assert.equal(open.at(62, 52), open.at(75, 52), '奥の物は透けない');
  assert.equal(open.at(62, 52), dark.at(62, 52));
});

test('映り込みの初めの値は、暗いガラスでは写真のまま、明るいガラスでは弱める', () => {
  const flat = (v) => W.reflection(new Uint8ClampedArray(16).fill(v), new Uint8Array(4).fill(255));
  assert.equal(flat(40), 100);
  assert.ok(flat(180) < 30 && flat(180) >= 10);
  assert.ok(flat(120) > flat(180));
  assert.equal(W.reflection(new Uint8ClampedArray(16), new Uint8Array(4)), 100);
});

test('床に触れている列だけを拾い、すそは入れない', () => {
  const cw = 100, ch = 200, a = new Uint8Array(cw * ch);
  const rect = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) a.fill(255, y * cw + x0, y * cw + x1); };
  rect(10, 0, 90, 150); rect(30, 150, 40, 200); rect(60, 150, 70, 190);
  const xs = W.contacts(a, cw, ch, 1);
  assert.equal(xs.length, 20);
  assert.deepEqual([...new Set(xs.map((p) => p.y))], [1, 0.95]);
});

test('斜めの窓では、床の線をガラスの下の端に平行にする', () => {
  const m = W.polygon(w, h, [{ x: 20, y: 20 }, { x: 220, y: 20 }, { x: 220, y: 160 }, { x: 20, y: 180 }]).map((v) => v * 255);
  assert.ok(Math.abs(W.bottomSlope(m, w, h, W.bounds(m, w, h)) + 0.1) < 0.02);
});

test('足元の影は床だけに落ち、ドールと壁とガラスの外は変えない', () => {
  const draw = (shadow) => {
    const base = scene(), mask = new Uint8Array(w * h), doll = new Uint8ClampedArray(w * h * 4);
    W.add(mask, W.pick(base, w, h, 40, 150, 40, 3));
    for (let y = 40; y < 170; y++) for (let x = 60; x < 80; x++) doll.set([200, 200, 200, 255], (y * w + x) * 4);
    W.compose(base, doll, mask, w, h, { glass: W.bounds(mask, w, h), light: { x: 70, y: 60 }, values: { shadow }, stand: { line: 150, slope: 0, shade: new Uint8Array(w * h).fill(255) } });
    return (x, y) => base[(y * w + x) * 4];
  };
  const off = draw(0), on = draw(100);
  assert.ok(on(50, 170) < off(50, 170));
  assert.equal(on(50, 120), off(50, 120));
  assert.equal(on(10, 170), off(10, 170));
  assert.ok(off(70, 160) - on(70, 160) <= 6, 'ドール自身は、手前の映り込みの分しか変わらない');
});

// 丸い台を消す（js/stand.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, near } = require('./load');

const { Stand, Mask } = load();

// 合成の切り抜き：肌に近い色の丸い台の上に、2本の足（上から伸びる脚とつま先）と、暗い支柱
const W = 400, H = 400, DISC = { x: 200, y: 300, a: 140, b: 60 };
const inDisc = (x, y, k = 1) => ((x - DISC.x) / DISC.a) ** 2 + ((y - DISC.y) / DISC.b) ** 2 <= k * k;
const inFoot = (x, y) => [140, 230].some((l) => (x >= l && x < l + 34 && y < 300) || ((x - l - 22) / 30) ** 2 + ((y - 302) / 20) ** 2 <= 1);
const inPole = (x, y) => Math.abs(x - 200) <= 6 && y >= 60 && y < 280;
function picture() {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const n = ((x * 7 + y * 13) % 9) - 4, i = (y * W + x) * 4; // 細かいむら
    const c = y < 60 && x > 100 && x < 300 ? [235, 235, 240] : inFoot(x, y) ? [215, 175, 155] : inPole(x, y) ? [90, 65, 55] : inDisc(x, y) ? [165, 138, 120] : null;
    if (c) { for (let j = 0; j < 3; j++) data[i + j] = c[j] + n; data[i + 3] = 255; }
  }
  return { width: W, height: H, data };
}
const rim = [200, 250, 300, 20, 60, 90, 130, 160].map((d) => { const t = (d * Math.PI) / 180; return [DISC.x + DISC.a * Math.cos(t), DISC.y + DISC.b * Math.sin(t)]; });
const feet = [[[155, 240], [162, 308]], [[245, 240], [252, 308]]];

test('縁の点から楕円を合わせる：中心・横幅・内と外', () => {
  const { disc } = Stand.fit(rim.slice(2, 8));
  near(disc.x, DISC.x, 0.5); near(disc.y, DISC.y, 0.5); near(disc.half, DISC.a, 0.5);
  near(disc.level(DISC.x, DISC.y), 0, 0.01); near(disc.level(DISC.x + DISC.a, DISC.y), 1, 0.01); near(disc.level(DISC.x, DISC.y + 2 * DISC.b), 2, 0.02);
});

test('縁の点が足りない・楕円にならないときは、理由を返す', () => {
  assert.equal(Stand.fit(rim.slice(0, 4)).reason, 'few');
  assert.equal(Stand.fit([[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]]).reason, 'shape'); // 一直線
  assert.equal(Stand.fit([...rim, [200, 300]]).reason, 'shape'); // 1つだけ、台の真ん中を押した
  assert.equal(Stand.remove(picture(), { rim: rim.slice(0, 4), feet }), null);
  assert.equal(Stand.remove(picture(), { rim, feet: [] }), null);
});

test('台と支柱を消し、足と服は残す', () => {
  const image = picture(), out = Stand.remove(image, { rim, feet, pole: [[200, 70], [200, 275]] });
  let foot = 0, lost = 0, stand = 0, left = 0, cloth = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!image.data[i * 4 + 3]) continue;
    if (y < 56) { if (out.data[i] > 0.5) cloth++; } else if (y < 62) continue; else if (inFoot(x, y)) { foot++; if (out.data[i] > 0.5) lost++; } else { stand++; if (out.data[i] < 0.5) left++; }
  }
  assert.equal(cloth, 0);
  assert.ok(lost / foot < 0.03, `消えた足 ${lost / foot}`);
  assert.ok(left / stand < 0.03, `残った台 ${left / stand}`);
});

test('消す強さを消しマスクに足す：前に消した所は消したまま', () => {
  const mask = Mask.createSingle({ width: 4000, height: 4000 });
  mask.data[0] = 200;
  const data = new Float32Array(100 * 100); for (let y = 50; y < 100; y++) data.fill(1, y * 100, y * 100 + 100);
  Stand.addTo(mask, { width: 100, height: 100, data });
  assert.equal(mask.data[0], 200);
  assert.equal(mask.data[mask.width * 100 + 5], 0);
  assert.equal(mask.data[mask.width * (mask.height - 1) + 5], 255);
});

test('計算に使う画像の倍率：台の横幅をそろえ、用意できる画像より大きくしない', () => {
  near(Stand.scaleFor({ half: 560 }), 0.25, 1e-9);
  assert.equal(Stand.scaleFor({ half: 50 }, 0.5), 0.5);
});

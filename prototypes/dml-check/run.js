// onnxruntime-node の DirectML（Windows の GPU）で、切り抜きのモデルが動くかを確かめる試作（「PC への移行」の 10-3）。
// Electron の外側（メインのプロセス）で動かす形と同じにするため、Electron で動かす（窓は開かない）。
//
// 使い方（このフォルダで）:
//   ..\..\electron\node_modules\.bin\electron run.js --photos 写真のフォルダ --out 出力フォルダ [--models 模型のフォルダ] [--ref 比べる切り抜きのフォルダ] [--repeat 10]
//
// - 写真は JPEG（Electron の nativeImage で読む）。縮めるのも nativeImage
// - モデルへの入力と出力の扱いは js/cutout.js（Web のアプリと同じ計算）を使う
// - 動かし方ごと（dml・cpu）に、準備の時間・1枚ごとの推論の時間・後処理の時間・メモリを測る
// - dml と cpu の不透明さ（1024×1024）の差を比べる。--ref があれば、前に作った切り抜き（<写真の名前>-<モデル>.png）とも比べる
// - 切り抜き（元の大きさの PNG）を出力フォルダに置く。写真も出力も、リポジトリに入れない
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { app, nativeImage } = require('electron');
const ort = require('onnxruntime-node');

const Cutout = vm.runInThisContext(`${fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'cutout.js'), 'utf8')}\nCutout;`);
const Exif = vm.runInThisContext(`${fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'exif.js'), 'utf8')}\nExif;`);

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const PHOTOS = path.resolve(args.photos || 'photos');
const OUT = path.resolve(args.out || 'out');
const MODELS_DIR = path.resolve(args.models || path.join(__dirname, '..', 'ml-cutout', 'models'));
const REF = args.ref ? path.resolve(args.ref) : null;
const REPEAT = Number(args.repeat || 10);
const OPT = args.opt || 'all'; // グラフの最適化：disabled・basic・extended・all
const LIMIT = Number(args.limit || 0); // 写真の枚数を減らす（0 はすべて）
const ONLY = args.only ? args.only.split(',') : null; // 例：--only ben2.dml（「:」は Electron が URL とみなして起動しないので使わない）

// 試すモデル（js/cutout.js の BEN2 と、Electron で足す予定の BiRefNet_lite）
const MODELS = [
  { id: 'ben2', file: 'ben2-fp16.onnx', ref: 'ben2-fp16', norm: 'imagenet', output: 'prob', pick: 'first' },
  { id: 'birefnet-lite', file: 'birefnet-lite-fp16.onnx', ref: 'birefnet-lite-fp16', norm: 'imagenet', output: 'sigmoid', pick: 'last' },
  { id: 'birefnet-lite32', file: 'birefnet-lite.onnx', ref: 'birefnet-lite-fp16', norm: 'imagenet', output: 'sigmoid', pick: 'last', extra: true }, // 32ビット版（--only で選んだときだけ）
];
const SIZE = 1024;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'progress.txt'), '');
const lines = [];
// 落ちても途中まで残るように、1行ずつファイルに書く
const log = (s) => { lines.push(s); console.log(s); fs.appendFileSync(path.join(OUT, 'progress.txt'), `${s}\n`); };
const ms = (t) => `${Math.round(t)}ms`;
const mem = () => {
  const total = app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024; // MB
  return `${Math.round(total)}MB`;
};

// nativeImage の画素（Windows では BGRA）を RGBA にする
function rgba(img) {
  const b = img.toBitmap(), out = new Uint8ClampedArray(b.length);
  for (let i = 0; i < b.length; i += 4) { out[i] = b[i + 2]; out[i + 1] = b[i + 1]; out[i + 2] = b[i]; out[i + 3] = 255; }
  return out;
}

async function session(model, ep) {
  const t0 = performance.now();
  const s = await ort.InferenceSession.create(path.join(MODELS_DIR, model.file), {
    executionProviders: [ep],
    enableCpuMemArena: ep === 'cpu' && args.arena !== 'off', // --arena off：まとめて確保しない（メモリを抑える）
    enableMemPattern: false, // DirectML では使えない
    executionMode: 'sequential',
    graphOptimizationLevel: OPT,
    logSeverityLevel: 3,
  });
  return { s, time: performance.now() - t0 };
}

// 写真の向き（撮影情報の Orientation）。nativeImage は向きを反映しないので、自分で回す
function orientationOf(file) {
  const b = fs.readFileSync(file);
  return Exif.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).tags.Orientation || 1;
}
// 正方形（SIZE×SIZE）の画素を回す。縦横比を変えて正方形に縮めたあとで回しても、回してから縮めても同じ。
// 6：右に 90°、8：左に 90°、3：180°（表示する向きにする）。back は逆に回す（表示する向きから、保存されている向きへ）
function rotate(px, ch, orientation, back = false) {
  const o = back ? { 6: 8, 8: 6 }[orientation] ?? orientation : orientation;
  if (![3, 6, 8].includes(o)) return px;
  const N = SIZE, out = new px.constructor(px.length);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const [sx, sy] = o === 6 ? [y, N - 1 - x] : o === 8 ? [N - 1 - y, x] : [N - 1 - x, N - 1 - y];
      for (let c = 0; c < ch; c++) out[(y * N + x) * ch + c] = px[(sy * N + sx) * ch + c];
    }
  }
  return out;
}

// 1枚を切り抜く。戻り値：表示する向きの不透明さ（1024×1024）と時間
async function infer(s, model, photo, orientation = 1) {
  const t0 = performance.now();
  const small = photo.resize({ width: SIZE, height: SIZE, quality: 'best' });
  const input = Cutout.tensor(rotate(rgba(small), 4, orientation), SIZE, SIZE, model.norm);
  const meta = s.inputMetadata?.[0];
  const half = meta?.type === 'float16';
  const feeds = { [s.inputNames[0]]: half ? new ort.Tensor('float16', Cutout.toHalf(input), [1, 3, SIZE, SIZE]) : new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) };
  const t1 = performance.now();
  const result = await s.run(feeds);
  const t2 = performance.now();
  const out = result[model.pick === 'last' ? s.outputNames[s.outputNames.length - 1] : s.outputNames[0]];
  const alpha = Cutout.alpha(Cutout.fromHalf(out.data), model.output);
  return { alpha, dims: out.dims, pre: t1 - t0, run: t2 - t1 };
}

// 不透明さ（SIZE×SIZE）を、別の大きさに広げる。戻り値は BGRA（どの色にも不透明さ）
function scaleMask(alpha, width, height) {
  const m = Buffer.alloc(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) { m[i * 4] = m[i * 4 + 1] = m[i * 4 + 2] = alpha[i]; m[i * 4 + 3] = 255; }
  return nativeImage.createFromBitmap(m, { width: SIZE, height: SIZE }).resize({ width, height, quality: 'best' }).toBitmap();
}

// 不透明さ（保存されている向き）を元の大きさに広げ、写真に重ねた PNG を作る（PNG は保存されている向きのまま）
function cutoutPng(photo, alpha) {
  const t0 = performance.now();
  const { width: W, height: H } = photo.getSize();
  const big = scaleMask(alpha, W, H);
  const px = Buffer.from(photo.toBitmap());
  for (let i = 0; i < W * H; i++) px[i * 4 + 3] = big[i * 4]; // BGRA のまま、不透明さだけ入れる
  const png = nativeImage.createFromBitmap(px, { width: W, height: H }).toPNG();
  return { png, time: performance.now() - t0, alpha: big, W, H };
}

// 2つの不透明さの差：平均の差（0〜255）と、16 より違う画素の割合
function diff(a, b, stepA = 1, stepB = 1) {
  const n = Math.min(a.length / stepA, b.length / stepB);
  let sum = 0, big = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i * stepA] - b[i * stepB]);
    sum += d;
    if (d > 16) big++;
  }
  return `平均 ${(sum / n).toFixed(2)}、16 より違う画素 ${((big / n) * 100).toFixed(2)}%`;
}

async function main() {
  const files = fs.readdirSync(PHOTOS).filter((f) => /\.jpe?g$/i.test(f)).sort().slice(0, LIMIT || undefined);
  log(`onnxruntime-node ${require('onnxruntime-node/package.json').version}、Electron ${process.versions.electron}、写真 ${files.length} 枚、最適化 ${OPT}、使える動かし方 ${ort.listSupportedBackends?.().map((b) => b.name).join(',') ?? '不明'}`);
  log(`はじめのメモリ ${mem()}`);
  const masks = {}; // `${model}:${ep}:${file}` → 不透明さ
  for (const model of MODELS) {
    for (const ep of ['dml', 'cpu']) {
      if (ONLY ? !ONLY.includes(`${model.id}.${ep}`) : model.extra) continue;
      log(`\n## ${model.id}（${ep}）`);
      let s;
      try {
        const r = await session(model, ep);
        s = r.s;
        log(`準備 ${ms(r.time)}、入力 ${s.inputNames.join(',')}（${s.inputMetadata?.[0]?.type ?? '?'}）、出力 ${s.outputNames.join(',')}、メモリ ${mem()}`);
      } catch (e) {
        log(`準備できない：${e.message}`);
        continue;
      }
      const runs = [];
      for (const f of ep === 'cpu' ? files.slice(0, 3) : files) { // CPU は遅いので 3 枚だけ
        const photo = nativeImage.createFromPath(path.join(PHOTOS, f));
        const { width: W, height: H } = photo.getSize();
        const orientation = orientationOf(path.join(PHOTOS, f));
        try {
          const r = await infer(s, model, photo, orientation);
          masks[`${model.id}:${ep}:${f}`] = r.alpha;
          runs.push(r.run);
          let post = '';
          {
            const c = cutoutPng(photo, rotate(r.alpha, 1, orientation, true));
            fs.writeFileSync(path.join(OUT, `${path.parse(f).name}-${model.id}-${ep}.png`), c.png);
            post = `、後処理（元の大きさの PNG）${ms(c.time)}`;
            if (REF) {
              const refFile = path.join(REF, `${path.parse(f).name}-${model.ref}.png`);
              if (fs.existsSync(refFile)) {
                const ref = nativeImage.createFromPath(refFile);
                const rs = ref.getSize();
                // 前の切り抜き（Python の onnxruntime。表示する向きで、縮めてある）の大きさに広げて比べる。前の切り抜きは 4 番目が不透明さ
                post += `、前の切り抜き（${rs.width}×${rs.height}）との差 ${diff(scaleMask(r.alpha, rs.width, rs.height), ref.toBitmap().subarray(3), 4, 4)}`;
              }
            }
          }
          const opaque = r.alpha.reduce((n, v) => n + (v > 127 ? 1 : 0), 0) / r.alpha.length;
          log(`${f}（${W}×${H}、向き ${orientation}）：前処理 ${ms(r.pre)}、推論 ${ms(r.run)}、不透明な所 ${(opaque * 100).toFixed(1)}%${post}、メモリ ${mem()}`);
        } catch (e) {
          log(`${f}：失敗 ${e.message}`);
        }
      }
      if (runs.length) log(`推論：1枚目 ${ms(runs[0])}、2枚目から平均 ${ms(runs.slice(1).reduce((a, b) => a + b, 0) / Math.max(runs.length - 1, 1))}`);
      // 続けて動かして、止まらないか（ブラウザの WebGPU では、GPU が止まることがあった）
      if (ep === 'dml' && files.length) {
        const photo = nativeImage.createFromPath(path.join(PHOTOS, files[0]));
        const t0 = performance.now();
        let ok = 0;
        for (let i = 0; i < REPEAT; i++) {
          try { await infer(s, model, photo); ok++; } catch (e) { log(`続けて ${i + 1} 回目：失敗 ${e.message}`); break; }
        }
        log(`続けて ${REPEAT} 回：${ok} 回できた、平均 ${ms((performance.now() - t0) / Math.max(ok, 1))}（前処理を含む）、メモリ ${mem()}`);
      }
      await s.release();
    }
    // dml と cpu の差（同じ前処理なので、動かし方の違いだけ）
    for (const f of files.slice(0, 3)) {
      const a = masks[`${model.id}:dml:${f}`], b = masks[`${model.id}:cpu:${f}`];
      if (a && b) log(`dml と cpu の差（${f}、1024×1024）：${diff(a, b)}`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'log.txt'), `${lines.join('\n')}\n`);
}

app.whenReady().then(main).catch((e) => { console.error(e); }).finally(() => app.quit());

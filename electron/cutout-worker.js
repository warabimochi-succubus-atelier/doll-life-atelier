// 切り抜きの推論をする、別のプログラム（cutout-process.js が始める）。頼まれたことを1つずつ cutout.js で行い、結果を返す
const Cutout = require('./cutout');

const [folder, off] = process.argv.slice(2);
const port = process.parentPort;
let id = 0; // 行っている頼みの番号（推論は1つずつ頼まれる）
const tool = Cutout.create({
  folder,
  off: off === 'off',
  log: (line) => port.postMessage({ log: line }),
  trying: (ep) => port.postMessage({ id, ep }), // DirectML の途中で異常終了したかを、本体が知るため
});
const methods = { run: tool.run, state: tool.state, reset: tool.reset };

port.on('message', async ({ data: m }) => {
  if (m.method === 'run') id = m.id;
  try {
    port.postMessage({ id: m.id, value: await methods[m.method](m.arg) });
  } catch (e) {
    port.postMessage({ id: m.id, error: String(e.message) });
  }
});

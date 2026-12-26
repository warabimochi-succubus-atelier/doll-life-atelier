// 窓のガラスを選ぶモデルを、画面と別のスレッドで動かす（js/glass-model.js の open が使う）。1つのスレッドで1枚の写真を扱う
importScripts('../js/ml-files.js', '../js/glass-model.js');

const cpu = { executionProviders: ['wasm'] };
let photo = null; // { ort, decoder, features, width, height }

async function look({ rgba, width, height }) {
  const ort = await MlFiles.load(), { EDGE } = GlassModel;
  const encoder = await ort.InferenceSession.create(await MlFiles.bytes(GlassModel.ENCODER), cpu);
  const out = await encoder.run({ [encoder.inputNames[0]]: new ort.Tensor('float32', GlassModel.tensor(rgba, width, height), [1, 3, EDGE, EDGE]) });
  const features = out[encoder.outputNames[0]];
  await encoder.release();
  photo = { ort, decoder: await ort.InferenceSession.create(await MlFiles.bytes(GlassModel.DECODER), cpu), features, width, height };
}

async function ask({ points, labels }) {
  const { ort, decoder, features, width, height } = photo, n = points.length, T = (values, dims) => new ort.Tensor('float32', Float32Array.from(values), dims);
  const out = await decoder.run({
    image_embeddings: features,
    point_coords: T(points.flatMap((p) => [p.x, p.y]), [1, n, 2]),
    point_labels: T(labels, [1, n]),
    mask_input: new ort.Tensor('float32', new Float32Array(256 * 256), [1, 1, 256, 256]),
    has_mask_input: T([0], [1]),
    orig_im_size: T([height, width], [2]),
  });
  return Uint8Array.from(out[decoder.outputNames[0]].data.subarray(0, width * height), (v) => (v > 0 ? 1 : 0));
}

// 届いた順に1つずつ動かす
let busy = Promise.resolve();
onmessage = ({ data: { id, look: a, ask: b } }) => {
  busy = busy.then(() => (a ? look(a) : ask(b))).then((value) => postMessage({ id, value }), (e) => { console.error(e); postMessage({ id, error: e.message || 'error' }); });
};

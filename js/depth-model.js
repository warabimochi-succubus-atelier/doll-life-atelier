// 背景の奥行きの推定：モデルのファイルと推論。計算は js/depth.js、ファイルの取り込みと推論の道具は js/ml-files.js
//
// モデル：Hugging Face の onnx-community/depth-anything-v2-small（Apache-2.0）の 16ビット版（版を固定したアドレス。CLAUDE.md の方針の例外）
const DepthModel = (() => {
  const MODEL = { url: 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx', size: 49642442, sha256: '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04' };
  MlFiles.register(MODEL);
  const TOTAL = Object.values(MlFiles.RUNTIME).reduce((a, f) => a + f.size, MODEL.size);

  const ready = () => MlFiles.ready([MODEL]);
  const download = (onProgress) => MlFiles.download([MODEL], onProgress);

  // 背景の画像 img（幅・高さ size）の奥行きを推定する。戻り値は Depth.pack の形と、使った動かし方 backend。
  // WebGPU があれば使い、なければ（または失敗したら）WebAssembly で動かす。終わったらモデルを手放す（メモリのため）
  async function estimate(img, size) {
    const ort = await MlFiles.load(), { width, height } = Depth.inputSize(size.width, size.height);
    const c = Object.assign(document.createElement('canvas'), { width, height }), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, width, height);
    const input = new ort.Tensor('float32', Depth.tensor(x.getImageData(0, 0, width, height).data, width, height), [1, 3, height, width]);
    c.width = c.height = 0;
    const model = await MlFiles.bytes(MODEL);
    for (const backend of MlFiles.backends()) {
      let session = null;
      try {
        session = await ort.InferenceSession.create(model, { executionProviders: [backend] });
        const out = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]];
        const [h, w] = out.dims.slice(-2);
        return { ...Depth.pack(out.data, w, h), backend };
      } catch (e) {
        if (backend === 'wasm') throw e;
        console.error(e);
      } finally {
        await session?.release().catch(() => {});
      }
    }
    throw new Error('estimate');
  }

  return { TOTAL, ready, download, estimate };
})();

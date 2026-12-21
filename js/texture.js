// 質感のなじませの計算：ドールのくっきり具合を背景に合わせる（ドールを輪郭ごと少しぼかす）。画面（DOM）に依存しない。
// 背景と比べて自動で測ることは試したが、写っている物とカメラの中のシャープ処理に左右されて当てにならなかったので、値は利用者が決める
// （SPECIFICATION.md「質感のなじませ」の 1）
const Texture = (() => {
  const MAX_SIGMA = 2; // ドールをぼかす上限（背景の画素）

  // 値の並び（1画素に channels 個）をガウスぼかしにかけた新しい並びを返す。端の外側は、端の値が続いているとみなす
  function gauss(data, width, height, channels, sigma) {
    if (!(sigma > 0.05)) return Float32Array.from(data);
    const r = Math.ceil(sigma * 3), kernel = new Float32Array(r * 2 + 1);
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += kernel[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
    for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
    // 横にぼかし、縦横を入れ替えて、もう一度横にぼかしてから戻す（どちらも続いた並びを読むので速い）
    const once = transpose(rows(data, width, height, channels, kernel, r), width, height, channels);
    return transpose(rows(once, height, width, channels, kernel, r), height, width, channels);
  }

  // 1行ずつ横にぼかす。行の両端の外は、端の値を r 画素ぶん足してから計算する
  function rows(data, width, height, channels, kernel, r) {
    const out = new Float32Array(data.length), line = new Float32Array((width + r * 2) * channels), taps = kernel.length;
    for (let y = 0; y < height; y++) {
      const row = y * width * channels;
      line.set(data.subarray(row, row + width * channels), r * channels);
      for (let k = 0; k < r; k++) {
        for (let c = 0; c < channels; c++) {
          line[k * channels + c] = data[row + c];
          line[(width + r + k) * channels + c] = data[row + (width - 1) * channels + c];
        }
      }
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < channels; c++) {
          let v = 0;
          for (let k = 0, j = x * channels + c; k < taps; k++, j += channels) v += kernel[k] * line[j];
          out[row + x * channels + c] = v;
        }
      }
    }
    return out;
  }

  // 縦横を入れ替える（width × height → height × width）
  function transpose(data, width, height, channels) {
    const out = new Float32Array(data.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < channels; c++) out[(x * height + y) * channels + c] = data[(y * width + x) * channels + c];
      }
    }
    return out;
  }

  // スライダーの値（0〜100）から、ぼかし（背景の画素）
  const sigmaOf = (value) => (MAX_SIGMA * value) / 100;

  // RGBA の並びを sigma 画素ぼかす（書き換える）。不透明さを掛けた色と不透明さを一緒にぼかすので、輪郭も同じだけ柔らかくなり、縁が黒ずまない
  function soften(data, width, height, sigma) {
    if (!(sigma > 0.05)) return;
    const n = width * height, pre = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i += 4) {
      const a = data[i + 3] / 255;
      pre[i] = data[i] * a; pre[i + 1] = data[i + 1] * a; pre[i + 2] = data[i + 2] * a; pre[i + 3] = data[i + 3];
    }
    const out = gauss(pre, width, height, 4, sigma);
    for (let i = 0; i < n * 4; i += 4) {
      const a = out[i + 3], k = a > 0.5 ? 255 / a : 0;
      data[i] = out[i] * k; data[i + 1] = out[i + 1] * k; data[i + 2] = out[i + 2] * k; data[i + 3] = a; // Uint8ClampedArray なので丸めて 0〜255 に収まる
    }
  }

  return { MAX_SIGMA, gauss, sigmaOf, soften };
})();

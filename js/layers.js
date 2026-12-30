// 合成の描画：背景（ぼかし）→ 影（実写の影・向きのない影・太陽の向きから作る影）→ 接地影 → 仕上げをしたドール（窓の中に置くときは、影とドールをガラスの範囲だけに描く） → 前景（前景マスクで選んだ背景の画素）の順に重ねる。画面の見本と書き出しで同じものを使う
const Layers = (() => {
  const SHADOW_COLOR = [12, 14, 28]; // 真っ黒より少し青い、屋外の影の色
  const ROOM_SHADOW = [18, 13, 10]; // 室内の影の色。青空の光が入らないので、青くしない
  const PAD = 4; // 切り抜きの不透明な部分の外側に残す余白（画素）

  const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
  const context = (c) => {
    const x = c.getContext('2d', { willReadFrequently: true });
    if (!x) throw new Error('context');
    return x;
  };

  // bg / cut：背景と切り抜きの画像か Canvas。bgSize / cutSize：それぞれの元の画素数。box：切り抜きの不透明な部分（元の画素。消しブラシで消す前）。
  // cutScale：切り抜きを何倍に縮めて処理するか、shadowEdge：影を計算する大きさ
  function create({ bg, bgSize, cut, cutSize, box, cutScale, shadowEdge }) {
    // 処理は重いので、関係する値が変わったときだけやり直す
    const cache = {};
    function cached(name, key, make) {
      const k = JSON.stringify(key);
      if (cache[name]?.key !== k) {
        release(cache[name]?.value);
        delete cache[name];
        cache[name] = { key: k, value: make() };
      }
      return cache[name].value;
    }
    // iPhone の Safari が Canvas のメモリを早く返すように
    function release(v) { if (v?.canvas) v.canvas.width = v.canvas.height = 0; }

    // 切り抜きの、処理する範囲（元の画素）
    const rect = {
      x: Math.max(0, box.left - PAD), y: Math.max(0, box.top - PAD),
      right: Math.min(cutSize.width, box.right + PAD), bottom: Math.min(cutSize.height, box.bottom + PAD),
    };
    rect.width = rect.right - rect.x;
    rect.height = rect.bottom - rect.y;

    // 消しブラシのマスク（{ width, height, data, version }。消した所がなければ null）。paint のたびに決める
    let erase = null;
    const ev = () => erase?.version ?? 0;
    // 消しマスクを、不透明さに消した強さを持つ画像にする
    const eraser = () => cached('erase', ev(), () => {
      const c = canvas(erase.width, erase.height), x = context(c), image = x.createImageData(c.width, c.height);
      for (let i = 0; i < erase.data.length; i++) image.data[i * 4 + 3] = erase.data[i];
      x.putImageData(image, 0, 0);
      return { canvas: c };
    }).canvas;
    // 切り抜き全体を (dx, dy, dw, dh) に描き、消した所を抜く。描いたあとの不透明さは 元 ×（1 − 消した強さ）
    function drawCut(x, dx, dy, dw, dh) {
      x.drawImage(cut, dx, dy, dw, dh);
      if (!erase) return;
      x.globalCompositeOperation = 'destination-out';
      x.drawImage(eraser(), dx, dy, dw, dh);
      x.globalCompositeOperation = 'source-over';
    }

    function cropped(scale) {
      const c = canvas(rect.width * scale, rect.height * scale), x = context(c);
      x.imageSmoothingQuality = 'high';
      drawCut(x, -rect.x * (c.width / rect.width), -rect.y * (c.height / rect.height), cutSize.width * (c.width / rect.width), cutSize.height * (c.height / rect.height));
      return { canvas: c, x };
    }

    // 影に使うシルエット（切り抜き全体の座標で読めるようにする）
    const mask = () => cached('mask', ev(), () => {
      const scale = Math.min(1, 512 / Math.max(cutSize.width, cutSize.height)), c = canvas(cutSize.width * scale, cutSize.height * scale), x = context(c);
      drawCut(x, 0, 0, c.width, c.height);
      const rgba = x.getImageData(0, 0, c.width, c.height).data, data = new Uint8Array(rgba.length / 4);
      for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4 + 3];
      const m = { data, width: c.width, height: c.height, scale: c.width / cutSize.width };
      release({ canvas: c });
      return m;
    });

    // 縁の色かぶりを取り、色を合わせ、くっきり具合を背景に合わせたドール。
    // scale：背景の1画素に当たる、切り抜きの画素の数の逆数（置き方の倍率。背景の画素 ÷ 切り抜きの画素）。ぼかしは背景の画素で決めるので、ここで処理する画素に直す
    function doll(finish, light, scale) {
      const base = cached('base', [finish.defringe, ev()], () => {
        const { canvas: c, x } = cropped(cutScale), image = x.getImageData(0, 0, c.width, c.height);
        Finish.defringe(image.data, c.width, c.height, finish.defringe, Math.max(1, c.height * (0.0015 + finish.defringe * 0.00005)));
        release({ canvas: c });
        return image;
      });
      const { brightness, contrast, warmth, saturation, sunSide, shade = 0 } = finish, skyShade = finish.skyShade ?? 0;
      // 影の側に乗せる空の色（背景を 128×128 に縮めて測る。背景は変わらないので一度だけ）
      const sky = skyShade && sunSide && light ? skyOf() : null;
      // 処理する画素でのぼかし。置き方を動かすたびに作り直さないよう、0.1 画素に丸める
      const soften = Math.round(Texture.sigmaOf(finish.soften ?? 0) * (cutScale / scale) * 10) / 10;
      return cached('doll', [finish.defringe, ev(), brightness, contrast, warmth, saturation, sunSide, sunSide && light, soften, sky && skyShade, shade], () => {
        const image = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
        // 光の当たる側は、切り抜きの形から推し量ったふくらみの向きで明るくする
        const shape = sunSide && light ? cached('relief', ev(), () => Finish.relief(alphaOf(base), base.width, base.height)) : null;
        Finish.adjust(image.data, image.width, image.height, finish, light, shape, sky);
        // ぼかすと輪郭が外へ広がるので、その分（3σ）の余白を足してからぼかす。pad は余白の幅（処理する画素）
        const pad = soften ? Math.ceil(soften * 3) : 0, out = pad ? new ImageData(image.width + pad * 2, image.height + pad * 2) : image;
        if (pad) {
          // 余白には端の画素を続けておき、ぼかした後、写真の端で切れている側の余白を消す（切れた所が透けて、背景が帯に見えないように。ほかの側の端は透明）
          const from = new Uint32Array(image.data.buffer), to = new Uint32Array(out.data.buffer), near = (v, n) => Math.min(n - 1, Math.max(0, v - pad));
          for (let y = 0, i = 0; y < out.height; y++) for (let x = 0; x < out.width; x++, i++) to[i] = from[near(y, image.height) * image.width + near(x, image.width)];
          Texture.soften(out.data, out.width, out.height, soften);
          const ends = { left: rect.x <= 0, top: rect.y <= 0, right: rect.right >= cutSize.width, bottom: rect.bottom >= cutSize.height };
          for (let y = 0, i = 0; y < out.height; y++) {
            const gone = (ends.top && y < pad) || (ends.bottom && y >= pad + image.height);
            for (let x = 0; x < out.width; x++, i++) if (gone || (ends.left && x < pad) || (ends.right && x >= pad + image.width)) to[i] = 0;
          }
        }
        const c = canvas(out.width, out.height);
        context(c).putImageData(out, 0, 0);
        return { canvas: c, pad: pad / cutScale }; // 余白は切り抜きの画素で返す
      });
    }

    // ドールの縁取り（js/deco.js）。ドールの下に描く。切り抜きの形（消した所を含む）から作る
    function outlineOf(layout) {
      const deco = Deco.of(layout), base = cache.base?.value;
      if (!Deco.hasOutline(deco) || !base) return null;
      return cached('outline', [cache.base.key, deco.outline, deco.outlineColor, deco.outlineWidth], () => {
        const o = Deco.outline(alphaOf(base), base.width, base.height, deco, base.height), image = new ImageData(o.width, o.height), d = image.data;
        // 下の層から順に重ねる
        for (const { alpha, color } of o.layers) {
          const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
          for (let i = 0; i < alpha.length; i++) {
            const a = alpha[i] / 255;
            if (!a) continue;
            const j = i * 4, under = d[j + 3] / 255, out = a + under * (1 - a);
            d[j] = (r * a + d[j] * under * (1 - a)) / out;
            d[j + 1] = (g * a + d[j + 1] * under * (1 - a)) / out;
            d[j + 2] = (b * a + d[j + 2] * under * (1 - a)) / out;
            d[j + 3] = out * 255;
          }
        }
        const c = canvas(o.width, o.height);
        context(c).putImageData(image, 0, 0);
        return { canvas: c, pad: o.pad / cutScale }; // 余白は切り抜きの画素で返す
      });
    }

    // 背景を 128×128 に縮めて測る色（背景は変わらないので一度だけ）：空の色と、光の縁の色
    const measured = {};
    function measure(name, of) {
      if (!(name in measured)) {
        const c = canvas(128, 128), x = context(c);
        x.drawImage(bg, 0, 0, 128, 128);
        measured[name] = of(x.getImageData(0, 0, 128, 128).data);
        release({ canvas: c });
      }
      return measured[name];
    }
    const skyOf = () => measure('sky', (data) => Finish.skyColor(data, 128, 128));

    const alphaOf = (image) => { const a = new Uint8ClampedArray(image.width * image.height); for (let i = 0; i < a.length; i++) a[i] = image.data[i * 4 + 3]; return a; };

    // 縁に背景の光を回り込ませる（ライトラップ）。ぼかした背景を、ドールの縁のすぐ内側にだけ重ねる。
    // 背景をドールの切り抜きの向きに描き戻してから、縁の形で切り取り、ドールと同じ置き方で描く
    function drawWrap(x, finish, matrix) {
      const base = cache.base?.value;
      if (!base) return;
      const edge = cached('rim', [finish.defringe, ev()], () => {
        const a = Finish.rim(alphaOf(base), base.width, base.height), image = new ImageData(base.width, base.height);
        for (let i = 0; i < a.length; i++) { image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = 255; image.data[i * 4 + 3] = a[i]; }
        const c = canvas(base.width, base.height);
        context(c).putImageData(image, 0, 0);
        return { canvas: c };
      }).canvas;
      const t = cached('wrap', [base.width, base.height], () => ({ canvas: canvas(base.width, base.height) })).canvas, tx = context(t);
      const [a, b, c, d, e, f] = matrix, det = a * d - b * c, k = base.width / rect.width;
      tx.setTransform(1, 0, 0, 1, 0, 0);
      tx.globalCompositeOperation = 'copy';
      tx.setTransform(k, 0, 0, k, -rect.x * k, -rect.y * k);
      tx.transform(d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det);
      tx.drawImage(blurred(40, 'wrapBg'), 0, 0, bgSize.width, bgSize.height); // 背景のぼかしとは別に持つ（交互に作り直さないように）
      tx.setTransform(1, 0, 0, 1, 0, 0);
      tx.globalCompositeOperation = 'destination-in';
      tx.drawImage(edge, 0, 0);
      tx.globalCompositeOperation = 'source-over';
      x.save();
      x.transform(...matrix);
      x.globalAlpha *= (finish.wrap / 100) * 0.5;
      x.drawImage(t, rect.x, rect.y, rect.width, rect.height);
      x.restore();
    }

    // 光の縁：太陽の側の輪郭のすぐ内側に光を足す。光の向きのない影（曇り・室内など）では付けない。
    // 見本と書き出しで太さが変わらないように、見本と同じくらいの大きさに縮めて計算し、切り抜きの形で切り取る
    const EDGE_SIZE = 1280;
    function drawEdge(x, finish, matrix, light) {
      const base = cache.base?.value;
      if (!base || finish.shadowSource === 'soft' || !Finish.facing(light)) return;
      const lit = cached('edge', [finish.defringe, ev(), light], () => {
        const full = canvas(base.width, base.height);
        context(full).putImageData(base, 0, 0);
        const k = Math.min(1, EDGE_SIZE / Math.max(base.width, base.height)), small = canvas(base.width * k, base.height * k), sx = context(small);
        sx.imageSmoothingQuality = 'high';
        sx.drawImage(full, 0, 0, small.width, small.height);
        const data = Finish.edgeLight(sx.getImageData(0, 0, small.width, small.height).data, small.width, small.height, light, measure('light', Finish.brightColor));
        sx.putImageData(new ImageData(data, small.width, small.height), 0, 0);
        if (k < 1) {
          const c = canvas(base.width, base.height), cx = context(c);
          cx.imageSmoothingQuality = 'high';
          cx.drawImage(small, 0, 0, c.width, c.height);
          cx.globalCompositeOperation = 'destination-in';
          cx.drawImage(full, 0, 0);
          release({ canvas: full });
          release({ canvas: small });
          return { canvas: c };
        }
        release({ canvas: full });
        return { canvas: small };
      }).canvas;
      x.save();
      x.transform(...matrix);
      x.globalCompositeOperation = 'screen';
      x.globalAlpha *= finish.edgeLight / 100;
      x.drawImage(lit, rect.x, rect.y, rect.width, rect.height);
      x.restore();
    }

    // ぼかした背景。小さくした画像をぼかして拡大する
    const blurred = (strength, name = 'bg') => cached(name, strength, () => {
      const sigma = Finish.blurSigma(strength), long = Math.max(bgSize.width, bgSize.height);
      const edge = Math.min(1600, long, 3 / sigma), c = canvas((bgSize.width * edge) / long, (bgSize.height * edge) / long), x = context(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(bg, 0, 0, c.width, c.height);
      const image = x.getImageData(0, 0, c.width, c.height);
      image.data.set(Finish.blur(image.data, c.width, c.height, 4, Math.max(1, sigma * edge - 0.5)));
      x.putImageData(image, 0, 0);
      return { canvas: c };
    }).canvas;

    // 距離に応じたぼかしの1段：無限遠に対する割合 level の強さでぼかした背景。標準偏差は背景の画素。
    // 小さくした画像をぼかして拡大する（ぼかしの幅が 3 画素ほどになる大きさまで縮める。iPhone での速さのため、長辺は 1024 まで。
    // 足りない細かさは拡大のぼけで補う。強さが同じ段は 1 つの画像を使う）
    const SIGMA_STEP = 8; // ドールを動かすたびに作り直さないように、標準偏差を 2 の 1/8 乗きざみにそろえる
    // 戻り値：{ name（cache の名前）, canvas }
    const level = (sigma) => {
      const q = 2 ** (Math.round(Math.log2(sigma) * SIGMA_STEP) / SIGMA_STEP), name = `depth:${q}`;
      return { name, canvas: cached(name, q, () => {
        const long = Math.max(bgSize.width, bgSize.height), edge = Math.min(1024, long, (long * 3.5) / q), c = canvas((bgSize.width * edge) / long, (bgSize.height * edge) / long), x = context(c);
        x.imageSmoothingQuality = 'high';
        x.drawImage(bg, 0, 0, c.width, c.height);
        // 3回重ねた平均の幅 r の標準偏差は √(r(r+1))。縮めた分のぼけがあるので、足りない分だけぼかす
        const s = (q * c.width) / bgSize.width, r = Math.floor(Math.sqrt(s * s + 0.25) - 0.5);
        if (r >= 1) {
          const image = x.getImageData(0, 0, c.width, c.height);
          image.data.set(Finish.blur(image.data, c.width, c.height, 4, r));
          x.putImageData(image, 0, 0);
        }
        return { canvas: c };
      }).canvas };
    };
    // 作った段のうち、今使っていないものを捨てる（iPhone のメモリのため）
    function keepLevels(used) {
      for (const k of Object.keys(cache)) if (k.startsWith('depth:') && !used.includes(k)) { release(cache[k].value); delete cache[k]; }
    }

    // 距離に応じたぼかし：くっきりした背景の上に、段ごとにぼかした背景を、地平線に垂直なグラデーションで重ねる（Finish.depth の戻り値 d）
    function drawDepth(x, d) {
      x.drawImage(bg, 0, 0, bgSize.width, bgSize.height);
      const used = [];
      for (let k = 1; k < Finish.DEPTH_LEVELS.length; k++) {
        const sigma = d.sigma * Finish.DEPTH_LEVELS[k];
        if (sigma < 0.3) continue; // ぼかしても見分けられない
        const { name, canvas: src } = level(sigma);
        used.push(name);
        const t = cached(`depthMix:${k}`, [src.width, src.height], () => ({ canvas: canvas(src.width, src.height) })).canvas, tx = context(t), sx = t.width / bgSize.width, sy = t.height / bgSize.height;
        tx.globalCompositeOperation = 'copy';
        tx.drawImage(src, 0, 0);
        tx.globalCompositeOperation = 'destination-in';
        const g = tx.createLinearGradient(d.from.x * sx, d.from.y * sy, d.to.x * sx, d.to.y * sy);
        for (const [at, a] of Finish.depthStops(k)) g.addColorStop(at, `rgba(0,0,0,${a})`);
        tx.fillStyle = g;
        tx.fillRect(0, 0, t.width, t.height);
        tx.globalCompositeOperation = 'source-over';
        x.drawImage(t, 0, 0, bgSize.width, bgSize.height);
      }
      keepLevels(used);
    }

    // 奥行きでのぼかし：くっきりした背景の上に、段ごとにぼかした背景を、画素ごとのぼかしの割合（Depth.ratio）で重ねる。
    // p は Depth.plan の戻り値、map は背景の奥行き（version で作り直しを決める）。重ねる割合は奥行きの大きさで作り、拡大してなめらかにする
    function drawDepthMap(x, p, map) {
      x.drawImage(bg, 0, 0, bgSize.width, bgSize.height);
      const used = [], key = [map.version, p.foot], ratio = cached('depthRatio', key, () => ({ ratio: Depth.ratio(map, p.foot) })).ratio;
      for (let k = 1; k < Finish.DEPTH_LEVELS.length; k++) {
        const sigma = p.sigma * Finish.DEPTH_LEVELS[k];
        if (sigma < 0.3) continue; // ぼかしても見分けられない
        const { name, canvas: src } = level(sigma);
        used.push(name);
        const a = cached(`depthAlpha:${k}`, key, () => {
          const c = canvas(map.width, map.height), cx = context(c), image = cx.createImageData(c.width, c.height), alpha = Depth.stage(ratio, k);
          for (let i = 0; i < alpha.length; i++) image.data[i * 4 + 3] = alpha[i];
          cx.putImageData(image, 0, 0);
          return { canvas: c };
        }).canvas;
        const t = cached(`depthMix:${k}`, [src.width, src.height], () => ({ canvas: canvas(src.width, src.height) })).canvas, tx = context(t);
        tx.globalCompositeOperation = 'copy';
        tx.drawImage(src, 0, 0);
        tx.globalCompositeOperation = 'destination-in';
        tx.imageSmoothingQuality = 'high';
        tx.drawImage(a, 0, 0, t.width, t.height);
        tx.globalCompositeOperation = 'source-over';
        x.drawImage(t, 0, 0, bgSize.width, bgSize.height);
      }
      keepLevels(used);
    }

    // くっきり残す所：塗った所だけを残した、ぼかさない背景。塗ってある範囲だけを、背景の画像の画素のまま作る
    function sharpLayer(m) {
      const b = Mask.bounds(m);
      if (!b) return null;
      const s = bgSize.width / m.width, bw = bg.naturalWidth || bg.width, k = bw / bgSize.width;
      const mx = Math.max(0, b.x - 1), my = Math.max(0, b.y - 1), mw = Math.min(m.width, b.x + b.width + 1) - mx, mh = Math.min(m.height, b.y + b.height + 1) - my;
      const area = { x: mx * s, y: my * s, width: mw * s, height: mh * s };
      const c = canvas(area.width * k, area.height * k), x = context(c), small = canvas(mw, mh), sx = context(small), image = sx.createImageData(mw, mh);
      for (let y = 0; y < mh; y++) for (let xx = 0; xx < mw; xx++) image.data[(y * mw + xx) * 4 + 3] = m.data[(my + y) * m.width + mx + xx];
      sx.putImageData(image, 0, 0);
      x.drawImage(bg, area.x * k, area.y * k, area.width * k, area.height * k, 0, 0, c.width, c.height);
      x.globalCompositeOperation = 'destination-in';
      x.imageSmoothingQuality = 'high';
      x.drawImage(small, 0, 0, c.width, c.height);
      release({ canvas: small });
      return { canvas: c, ...area };
    }

    // 影の濃さの並びを、影の色の画像にする
    function tinted(r, [red, green, blue] = SHADOW_COLOR) {
      if (!r) return null;
      const image = new ImageData(r.width, r.height), d = image.data;
      for (let i = 0, k = 0; i < r.data.length; i++) { d[k++] = red; d[k++] = green; d[k++] = blue; d[k++] = r.data[i]; }
      const c = canvas(r.width, r.height);
      context(c).putImageData(image, 0, 0);
      return { ...r, data: null, canvas: c };
    }

    function drawShadow(x, r, strength) {
      if (!r) return;
      x.save();
      x.globalAlpha *= strength / 100;
      x.drawImage(r.canvas, r.x, r.y, r.width * r.scale, r.height * r.scale);
      x.restore();
    }

    // 前景：前景マスクで選んだ所だけを残した背景（ぼかさない）。塗ってある範囲だけを、背景の画像の画素のまま作る
    function front(m) {
      const b = Mask.bounds(m);
      if (!b) return null;
      const s = bgSize.width / m.width, bw = bg.naturalWidth || bg.width, k = bw / bgSize.width;
      const mx = Math.max(0, b.x - 1), my = Math.max(0, b.y - 1), mw = Math.min(m.width, b.x + b.width + 1) - mx, mh = Math.min(m.height, b.y + b.height + 1) - my;
      const area = { x: mx * s, y: my * s, width: mw * s, height: mh * s };
      const c = canvas(area.width * k, area.height * k), x = context(c);
      x.drawImage(bg, area.x * k, area.y * k, area.width * k, area.height * k, 0, 0, c.width, c.height);
      // マスクを、背景の画像の画素まで広げる（R に color、G に whole、B に dry）
      const small = canvas(mw, mh), sx = context(small), cover = sx.createImageData(mw, mh);
      for (let y = 0; y < mh; y++) {
        for (let xx = 0; xx < mw; xx++) {
          const i = (my + y) * m.width + mx + xx, o = (y * mw + xx) * 4;
          cover.data[o] = m.color[i]; cover.data[o + 1] = m.whole[i]; cover.data[o + 2] = m.dry[i]; cover.data[o + 3] = 255;
        }
      }
      sx.putImageData(cover, 0, 0);
      const big = canvas(c.width, c.height), bx = context(big);
      bx.imageSmoothingQuality = 'high';
      bx.drawImage(small, 0, 0, big.width, big.height);
      const image = x.getImageData(0, 0, c.width, c.height);
      Mask.apply(image.data, bx.getImageData(0, 0, big.width, big.height).data);
      x.putImageData(image, 0, 0);
      release({ canvas: small });
      release({ canvas: big });
      return { canvas: c, ...area };
    }

    // 背景の画素を単位にした x に、全部を重ねて描く。
    // state：{ set, layout, placed, finish, foreground（前景マスク。version で描き直しを決める） }
    // erase：切り抜きの消しブラシのマスク（{ width, height, data, version }。消した所がなければ null）。消した所は、ドールにも影にも縁の光にも使わない。
    // sharp：背景をくっきり残す所（{ width, height, data, version }。なければ null）。背景をぼかすときだけ使う。
    // depthMap：背景の奥行き（js/depth.js の pack の形と version。なければ null）。あれば、距離に応じたぼかしに使う
    // window：窓の中に置くときのガラス（js/pane.js の形と version。なければ null）。reflect：映り込みを残す強さ、light：部屋の明かりの中心（Scene.place が決める）
    function paint(x, s) {
      erase = s.erase ?? null;
      x.imageSmoothingQuality = 'high';
      drawScene(x, s, { sun: Finish.lightOf(s.finish, Finish.sun(Shot.resolve(s.set), s.set.weather)) }); // 影を手で決めたときは、その光
    }

    // 仕上げをしたドールと、縁に回り込む背景の光、光の縁
    function drawDoll(x, { layout, placed: { matrix }, finish }, { sun }) {
      x.save();
      x.transform(...matrix);
      const light = Finish.lightVector(sun, layout.flip), d = doll(finish, light, Math.hypot(matrix[0], matrix[1]));
      const o = outlineOf(layout);
      if (o) x.drawImage(o.canvas, rect.x - o.pad, rect.y - o.pad, rect.width + o.pad * 2, rect.height + o.pad * 2);
      x.drawImage(d.canvas, rect.x - d.pad, rect.y - d.pad, rect.width + d.pad * 2, rect.height + d.pad * 2);
      x.restore();
      if (finish.wrap) drawWrap(x, finish, matrix);
      if (finish.edgeLight) drawEdge(x, finish, matrix, light);
    }

    // 背景・影・ドール・手前に重ねる所
    function drawScene(x, s, w) {
      const { foreground } = s;
      const pane = s.window ? cached('pane', s.window.version ?? 0, () => paneOf(s.window)) : null; // 選んだ所がなければ null
      x.imageSmoothingQuality = 'high';
      drawBack(x, s, w, Boolean(pane));
      if (pane) drawInside(x, s, w, pane);
      else drawDoll(x, s, w);
      if (foreground) {
        const f = cached('front', foreground.version ?? 0, () => front(foreground));
        if (f) x.drawImage(f.canvas, f.x, f.y, f.width, f.height);
      }
    }

    // 窓のガラスの形（不透明さ）と、その範囲（背景の画素）
    function paneOf(m) {
      const b = Mask.bounds(m);
      if (!b) return null;
      const c = canvas(m.width, m.height), x = context(c), image = x.createImageData(m.width, m.height), k = bgSize.width / m.width;
      for (let i = 0; i < m.data.length; i++) image.data[i * 4 + 3] = m.data[i];
      x.putImageData(image, 0, 0);
      return { canvas: c, x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k };
    }

    // 窓の中：影とドールを、ガラスの範囲だけに描く。x は、拡大縮小とずらしだけの変換であること
    function drawInside(x, s, w, pane) {
      const { a: k, e, f } = x.getTransform(), c = x.canvas;
      const left = Math.max(0, Math.floor(pane.x * k + e) - 1), top = Math.max(0, Math.floor(pane.y * k + f) - 1);
      const width = Math.min(c.width, Math.ceil((pane.x + pane.width) * k + e) + 1) - left, height = Math.min(c.height, Math.ceil((pane.y + pane.height) * k + f) + 1) - top;
      if (width <= 0 || height <= 0) return;
      // ガラスの範囲と同じ大きさの Canvas に、背景の画素を単位にして描く
      const layer = (draw) => {
        const t = canvas(width, height), tx = context(t);
        tx.setTransform(k, 0, 0, k, e - left, f - top);
        tx.imageSmoothingQuality = 'high';
        draw(tx);
        tx.setTransform(1, 0, 0, 1, 0, 0);
        return { canvas: t, x: tx };
      };
      const cover = (tx) => tx.drawImage(pane.canvas, 0, 0, bgSize.width, bgSize.height);
      const made = [];
      const put = (t) => { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(t.canvas, left, top); x.restore(); };
      if (!s.window.glass) {
        // 開いた窓や戸：ふつうに重ねて、選んだ所の形に切り取る
        made.push(layer((tx) => { drawShades(tx, s, w); drawDoll(tx, s, w); tx.globalCompositeOperation = 'destination-in'; cover(tx); }));
        put(made[0]);
      } else {
        const pixels = (t) => { made.push(t); return t.x.getImageData(0, 0, width, height); };
        const shade = pixels(layer((tx) => drawShades(tx, s, w))).data, doll = pixels(layer((tx) => drawDoll(tx, s, w))).data, mask = pixels(layer(cover)).data;
        const base = x.getImageData(left, top, width, height);
        Pane.compose(base.data, doll, shade, mask, width, height, {
          view: { x: (left - e) / k, y: (top - f) / k, k: 1 / k }, glass: pane, light: s.light, values: { ...s.window, reflect: s.reflect },
        });
        made[0].x.putImageData(base, 0, 0);
        put(made[0]);
      }
      made.forEach(release);
    }

    // ドールの後ろ：背景と影。inside（窓の中に置く）なら、影はここでは描かない（drawInside）
    function drawBack(x, s, w, inside) {
      const { set, layout, placed: { height }, finish, sharp, depthMap = null } = s;
      // 背景：奥行きの推定があればそれで、なければ地面の式でぼかす。
      // 前の版で保存した仕上げ（blurDepth がない）と、どちらも決められないときは、全体を同じ強さでぼかす
      const byDepth = finish.blur && finish.blurDepth;
      const map = byDepth ? Depth.plan({ set, layout, height, map: depthMap }, finish.blur) : null;
      const depth = byDepth && !map ? Finish.depth({ set, layout, height }, finish.blur) : null;
      if (map) drawDepthMap(x, map, depthMap);
      else if (depth) drawDepth(x, depth);
      else { keepLevels([]); x.drawImage(finish.blur ? blurred(finish.blur) : bg, 0, 0, bgSize.width, bgSize.height); }
      if (finish.blur && sharp) {
        const k = cached('sharp', sharp.version, () => sharpLayer(sharp));
        if (k) x.drawImage(k.canvas, k.x, k.y, k.width, k.height);
      }
      if (!inside) drawShades(x, s, w);
    }

    // ドールの影：向きのない影・太陽の向き（か、手で決めた向き）から作る影と接地影のどれか
    function drawShades(x, { set, layout, placed: { height, matrix }, finish }, { sun }) {
      const shade = set.weather === '室内' ? ROOM_SHADOW : SHADOW_COLOR;
      // 向きのない影（曇り・室内など）：画面上で足元に付ける。アップでは付けない。太陽の向きから作る影と接地影は付けない
      const soft = finish.shadowSource === 'soft', { contact } = finish;
      if (soft && layout.part !== 'up' && (finish.shadow || contact)) {
        drawShadow(x, cached('soft', [layout.marks, height, matrix, ev(), finish.shadow, contact, shade], () => tinted(Finish.soft({ layout, height, matrix, mask: mask(), shadow: finish.shadow, contact, edge: shadowEdge }), shade)), 100);
      }
      const g = !soft && (finish.shadow || contact) ? Finish.ground({ set, layout, height }) : null;
      if (g) {
        const where = [layout, height, matrix, ev()], args = { g, layout, height, matrix, box, mask: mask(), edge: shadowEdge };
        if (finish.shadow && sun.direction !== null) {
          drawShadow(x, cached('shadow', [where, sun, finish.softness, shade], () => tinted(Finish.shadow({ ...args, sun, softness: finish.softness }), shade)), finish.shadow);
        }
        // 手で決めた影の接地影は、足の輪郭に沿う影（向きのない影と同じもの）にする
        if (contact && finish.shadowSource === 'manual') {
          drawShadow(x, cached('soft', [layout.marks, height, matrix, ev(), 0, contact, shade], () => tinted(Finish.soft({ layout, height, matrix, mask: mask(), shadow: 0, contact, edge: shadowEdge }), shade)), 100);
        } else if (contact) drawShadow(x, cached('contact', [where, shade], () => tinted(Finish.contact(args), shade)), finish.contact);
      }
    }

    function dispose() { for (const k of Object.keys(cache)) { release(cache[k].value); delete cache[k]; } }

    return { paint, dispose, sky: () => skyOf() };
  }

  return { create };
})();

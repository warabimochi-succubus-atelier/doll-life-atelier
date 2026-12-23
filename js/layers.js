// 合成の描画：背景（積もる雪・ぼかし）→ 影（実写の影・向きのない影・太陽の向きから作る影）→ 接地影 → ドールの後ろの雨・雪 → 仕上げをしたドール → 前景（前景マスクで選んだ背景の画素）→ ドールの前の雨・雪 → 窓ガラス → 手前のぼけ（前景レイヤー）の順に重ねる（ドールが窓の内側なら、背景 → 雨・雪 → 窓ガラス → ドール → 手前のぼけ）。画面の見本と書き出しで同じものを使う
const Layers = (() => {
  const SHADOW_COLOR = [12, 14, 28]; // 真っ黒より少し青い、屋外の影の色
  const ROOM_SHADOW = [18, 13, 10]; // 室内の影の色。青空の光が入らないので、青くしない
  const GLASS_EDGE = 1200, GLASS_QUICK = 900; // ガラスの曇りをぼかすときの画像の長辺の上限と、ドラッグの間に描くガラスの長辺（画素）
  const WET_EDGE = 1400, WET_QUICK = 700; // 濡れた地面を作る画像の長辺と、ドラッグの間の長辺（画素）
  const SNOW_EDGE = 1600, SNOW_QUICK = 700, BLUR_QUICK = 512; // 積もった雪を作る画像の長辺と、「積もる量」を動かす間の長辺・そのときの背景のぼかしの長辺（画素）
  const FALL_EDGE = 4032; // 雨と雪を描く画像の長辺の上限（画素。書き出す画像の長辺と同じ）
  const PAD = 4; // 切り抜きの不透明な部分の外側に残す余白（画素）

  const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
  const context = (c) => {
    const x = c.getContext('2d', { willReadFrequently: true });
    if (!x) throw new Error('context');
    return x;
  };

  // bg / cut：背景と切り抜きの画像か Canvas。bgSize / cutSize：それぞれの元の画素数。box：切り抜きの不透明な部分（元の画素。消しブラシで消す前）。
  // cutScale：切り抜きを何倍に縮めて処理するか、shadowEdge：影を計算する大きさ
  function create({ bg: photo, bgSize, cut, cutSize, box, cutScale, shadowEdge }) {
    let bg = photo; // 描くのに使う背景。雪を積もらせるときは、雪を重ねた背景（paint のたびに snowed で決める）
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

    // ---- 天気の演出（雨・雪。js/fall.js） ----

    // 遠くのかすみの色。背景の上のほう（空）の平均を、灰色に寄せた色（夜の背景では暗いまま）
    const airColor = () => cached('air', 0, () => {
      const c = canvas(32, 32), a = context(c);
      a.drawImage(photo, 0, 0, 32, 32);
      const { data } = a.getImageData(0, 0, 32, 12), sum = [0, 0, 0];
      release({ canvas: c });
      for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += data[i + k];
      const rgb = sum.map((v) => v / (data.length / 4)), l = (rgb[0] + rgb[1] + rgb[2]) / 3;
      return rgb.map((v) => Math.round((v + l) / 2));
    });

    // 雨の筋か雪の粒の層をまとめて描いた画像。数千を毎回描くと重いので、値が変わったときだけ描き直す
    function fallSheet(name, layers, v, seed) {
      return cached(name, [v, seed], () => {
        const k = Math.min(1, FALL_EDGE / Math.max(bgSize.width, bgSize.height), (bg.naturalWidth || bg.width) / bgSize.width), c = canvas(bgSize.width * k, bgSize.height * k), r = c.getContext('2d');
        r.scale(c.width / bgSize.width, c.height / bgSize.height);
        r.lineCap = 'round';
        for (const layer of layers) {
          if (v.fall === 'snow') { drawFlakes(r, layer, v, seed); continue; }
          // 近い筋はピントが外れているので、太さの違う線を重ねて縁をぼかす（Canvas の filter は使えないことがある）
          const passes = Fall.LAYERS[layer].soft ? [[2, 0.22], [1.4, 0.3], [0.8, 0.45]] : [[1, 1]];
          for (const s of Fall.streaks(layer, bgSize, v, seed)) {
            const g = r.createLinearGradient(s.x, s.y, s.x + s.dx, s.y + s.dy);
            g.addColorStop(0, 'rgba(232,238,244,0)');
            g.addColorStop(0.6, 'rgba(232,238,244,1)');
            g.addColorStop(1, 'rgba(245,248,252,.7)');
            r.strokeStyle = g;
            for (const [w, a] of passes) {
              r.globalAlpha = s.a * a;
              r.lineWidth = s.w * w;
              r.beginPath();
              r.moveTo(s.x, s.y);
              r.lineTo(s.x + s.dx, s.y + s.dy);
              r.stroke();
            }
          }
        }
        return { canvas: c };
      }).canvas;
    }

    // 雪の粒：ぼかした丸を1つ描いておき、粒ごとに大きさと向きを変えて重ねる。遠い粒は縁が残り、近い粒は大きくぼける
    function drawFlakes(r, layer, v, seed) {
      const { soft } = Fall.FLAKES[layer], dot = canvas(64, 64), d = dot.getContext('2d'), g = d.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(252,253,255,1)');
      g.addColorStop(1 - soft * 0.75, 'rgba(252,253,255,.92)');
      g.addColorStop(1 - soft * 0.3, 'rgba(250,252,255,.4)');
      g.addColorStop(1, 'rgba(250,252,255,0)');
      d.fillStyle = g;
      d.fillRect(0, 0, 64, 64);
      for (const f of Fall.flakes(layer, bgSize, v, seed)) {
        r.save();
        r.translate(f.x, f.y);
        r.rotate(-f.angle);
        r.globalAlpha = f.a;
        r.drawImage(dot, -f.r, -f.r * f.long, f.r * 2, f.r * 2 * f.long);
        r.restore();
      }
      release({ canvas: dot });
    }

    // ---- 積もる雪（js/snow.js） ----

    // 雪を背景に重ねた画像を bg にする（背景のぼかし・前景・縁に回り込む光・映り込みにも、雪が入るように）。塗った所がないか、積もる量が 0 なら元の写真。
    // 戻り値：雪の積もり方 { deep, area, width, height, view, pile }（地面に積もっていなければ deep は 0）。雪がなければ null
    let snowKey = '', rough = false; // rough：「積もる量」を動かしている間か（背景のぼかしも粗く作る）
    const OF_BG = /^(bg|bgRough|wrapBg|sharp|front|wet.*|glass|depth:.*)$/; // 背景の画像から作るもの（cache の名前）
    function snowed({ set, finish, snow, dust, snowQuick }) {
      const { pile } = Snow.pick(finish), on = pile > 0 && (snow || dust), key = on ? JSON.stringify([snow?.version, dust?.version, pile, Finish.backdrop(set), Boolean(snowQuick)]) : '';
      if (key === snowKey) return on ? cache.snow.value : null;
      snowKey = '';
      for (const n of [...Object.keys(cache).filter((c) => OF_BG.test(c)), 'snow']) { release(cache[n]?.value); delete cache[n]; }
      bg = photo;
      rough = false;
      const made = on ? cached('snow', key, () => snowLayer({ snow, dust, pile, view: Finish.backdrop(set), edge: snowQuick ? SNOW_QUICK : SNOW_EDGE })) : null;
      snowKey = key;
      rough = Boolean(made && snowQuick);
      if (made) bg = made.canvas;
      return made;
    }
    function snowLayer({ snow, dust, pile, view, edge }) {
      const k = Math.min(1, edge / Math.max(bgSize.width, bgSize.height)), width = Math.round(bgSize.width * k), height = Math.round(bgSize.height * k);
      const small = canvas(width, height), y = context(small), area = Snow.area([snow, dust], width, height);
      y.imageSmoothingQuality = 'high';
      y.drawImage(photo, 0, 0, width, height);
      const r = Snow.layer({ bg: y.getImageData(0, 0, width, height).data, snow, dust, view, width, height, area }, { pile });
      release({ canvas: small });
      const sheet = canvas(area.width, area.height), full = canvas(photo.naturalWidth || photo.width, photo.naturalHeight || photo.height), x = full.getContext('2d');
      context(sheet).putImageData(new ImageData(r.data, area.width, area.height), 0, 0);
      x.drawImage(photo, 0, 0, full.width, full.height);
      const kx = full.width / width, ky = full.height / height;
      x.imageSmoothingQuality = 'high';
      x.drawImage(sheet, area.x * kx, area.y * ky, area.width * kx, area.height * ky);
      release({ canvas: sheet });
      return { canvas: full, deep: r.deep, area, width, height, view, pile };
    }

    // 積もった雪に隠れている割合（0〜255）を、写真を width × height に縮めた画像の範囲 a で返す（濡れた地面は、雪の下では見えない）。雪がなければ null
    function snowOver(a, width, height) {
      const s = snowKey && cache.snow.value;
      if (!s) return null;
      const out = new Uint8Array(a.width * a.height), kx = s.width / width, ky = s.height / height;
      for (let y = 0; y < a.height; y++) {
        const sy = Math.floor((y + a.y + 0.5) * ky) - s.area.y;
        if (sy < 0 || sy >= s.area.height) continue;
        for (let x = 0; x < a.width; x++) {
          const sx = Math.floor((x + a.x + 0.5) * kx) - s.area.x;
          if (sx >= 0 && sx < s.area.width) out[y * a.width + x] = s.deep[sy * s.area.width + sx];
        }
      }
      return out;
    }

    // 雪に沈む足：{ path（ドールを描く範囲。背景の画素）, lift（影を持ち上げる画素数）, feet（足ごとの、雪に触れる所。背景の画素） }。足元が雪の上になければ null
    function sunk(cover, { set, layout, placed: { height, matrix } }) {
      if (!cover || layout.part === 'up' || set.template === 'hand') return null;
      return cached('sunk', [snowKey, matrix, height, ev()], () => {
        const [a, b, c, d, e, f] = matrix, at = (x, y) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
        const corners = [at(box.left, box.top), at(box.right, box.top), at(box.left, box.bottom), at(box.right, box.bottom)];
        const left = Math.min(...corners.map((p) => p.x)), right = Math.max(...corners.map((p) => p.x)), bottom = Math.max(...corners.map((p) => p.y)) + 2, top = bottom - height * 0.35;
        const q = Math.min(1, 700 / (right - left)), t = canvas((right - left) * q, (bottom - top) * q), x = context(t);
        x.setTransform(q, 0, 0, q, -left * q, -top * q);
        x.transform(...matrix);
        x.imageSmoothingQuality = 'high';
        drawCut(x, 0, 0, cutSize.width, cutSize.height);
        const alpha = alphaOf(x.getImageData(0, 0, t.width, t.height)), { area, deep, width, view, pile } = cover, k = bgSize.width / width, locate = Snow.ground(view, k), g = {};
        const depth = (px, py) => {
          const sx = Math.round((left + px / q) / k), sy = Math.round((top + py / q) / k), cx = sx - area.x, cy = sy - area.y;
          if (cx < 0 || cy < 0 || cx >= area.width || cy >= area.height || locate(sx, sy, g).near <= 1) return 0;
          return Snow.raised(g, pile) * (deep[cy * area.width + cx] / 255) * k * q;
        };
        const r = Snow.sink(alpha, t.width, t.height, height * q, depth), far = 1e6;
        release({ canvas: t });
        if (!r) return null;
        const path = new Path2D();
        path.moveTo(-far, -far);
        path.lineTo(far, -far);
        path.lineTo(far, far);
        const n = r.line.length, y = (i) => (r.line[i] === Infinity ? far : top + r.line[i] / q);
        path.lineTo(left + n / q, far);
        for (let i = n - 1; i >= 0; i--) { path.lineTo(left + (i + 1) / q, y(i)); path.lineTo(left + i / q, y(i)); }
        path.lineTo(left, far);
        path.lineTo(-far, far);
        path.closePath();
        return { path, lift: r.lift / q, feet: r.feet.map((o) => ({ x: left + o.x / q, y: top + o.y / q, width: o.width / q })), tall: height };
      });
    }
    // 雪に沈んだ足の接地影：足の輪郭に沿う影は雪の面と合わないので、足ごとに、雪に触れる所の周りをぼんやり陰らせる
    function drawFeet(x, { feet, tall }, strength) {
      for (const f of feet) {
        const rx = f.width * 0.85, ry = Math.min(rx * 0.3, tall * 0.02), g = x.createRadialGradient(0, 0, 0, 0, 0, rx);
        for (let t = 0; t <= 8; t++) g.addColorStop(t / 8, `rgba(${Snow.SHADE},${0.6 * strength * (1 - (t / 8) ** 2) ** 2})`);
        x.save();
        x.translate(f.x, f.y);
        x.scale(1, ry / rx);
        x.fillStyle = g;
        x.fillRect(-rx, -rx, rx * 2, rx * 2);
        x.restore();
      }
    }

    // ---- 濡れた地面（js/wet.js） ----

    // 塗った所の濡れ方と、ドールの入った映り込み。塗った所がないか、濡れ具合が 0 なら null。mirrored：ドールを映すか
    function wetLayer(s, sun, mirrored) {
      const { set, layout, finish, wet: m, placed: { matrix } } = s, v = Wet.pick(finish), quick = Boolean(s.quick), tag = quick ? ':quick' : '';
      if (!m || !v.wet) return null;
      const long = Math.max(bgSize.width, bgSize.height), k = Math.min(1, (quick ? WET_QUICK : WET_EDGE) / long), width = Math.round(bgSize.width * k), height = Math.round(bgSize.height * k);
      const area = Wet.area(m, width, height), view = Finish.backdrop(set);
      if (!area) return null;
      const key = [m.version, v, view, finish.blur];
      const base = cached(`wetBase${tag}`, key, () => {
        const read = (img) => { const c = canvas(width, height), y = context(c); y.imageSmoothingQuality = 'high'; y.drawImage(img, 0, 0, width, height); const d = y.getImageData(0, 0, width, height).data; release({ canvas: c }); return d; };
        const own = read(bg), r = Wet.surface({ bg: own, src: finish.blur ? read(blurred(finish.blur)) : own, mask: m, dry: snowOver(area, width, height), view, width, height, area }, v);
        const c = canvas(area.width, area.height), seen = canvas(area.width, area.height);
        context(c).putImageData(new ImageData(r.tone, area.width, area.height), 0, 0);
        context(seen).putImageData(new ImageData(r.mirror, area.width, area.height), 0, 0);
        return { canvas: c, seen, ...r };
      });
      const looks = [...Object.keys(Look.NONE), ...Object.keys(Fall.NONE), ...Object.keys(Glass.NONE)], rest = Object.fromEntries(Object.entries(finish).filter(([n]) => !looks.includes(n)));
      const image = cached(`wet${mirrored ? '' : 'Plain'}${tag}`, [key, mirrored && [matrix, rest, layout.foot, sun, ev()]], () => {
        const c = canvas(area.width, area.height), y = context(c);
        y.drawImage(base.seen, 0, 0);
        if (mirrored) {
          y.save();
          y.imageSmoothingQuality = 'high';
          y.setTransform(width / bgSize.width, 0, 0, height / bgSize.height, -area.x, -area.y);
          y.transform(...Wet.flip(layout.foot, view.roll));
          y.transform(...matrix);
          const d = doll(finish, Finish.lightVector(sun, layout.flip), Math.hypot(matrix[0], matrix[1]));
          y.drawImage(d.canvas, rect.x - d.pad, rect.y - d.pad, rect.width + d.pad * 2, rect.height + d.pad * 2);
          y.restore();
        }
        // 濡れただけの所：縦に流れてぼけた映り込み。小さくした画像をぼかして拡大する
        const unit = width / 1000, small = canvas(area.width / (6 * unit), area.height / (18 * unit)), z = context(small), wide = canvas(area.width, area.height), w = context(wide);
        z.imageSmoothingQuality = w.imageSmoothingQuality = 'high';
        z.drawImage(c, 0, 0, small.width, small.height);
        const soft = z.getImageData(0, 0, small.width, small.height);
        soft.data.set(Finish.blur(soft.data, small.width, small.height, 4, 2));
        z.putImageData(soft, 0, 0);
        w.drawImage(small, 0, 0, wide.width, wide.height);
        const out = y.createImageData(area.width, area.height);
        Wet.reflect(out.data, y.getImageData(0, 0, area.width, area.height).data, w.getImageData(0, 0, area.width, area.height).data, base, area.width, area.height);
        y.putImageData(out, 0, 0);
        release({ canvas: small });
        release({ canvas: wide });
        return { canvas: c };
      });
      const kx = bgSize.width / width, ky = bgSize.height / height;
      return { tone: base.canvas, image: image.canvas, x: area.x * kx, y: area.y * ky, width: area.width * kx, height: area.height * ky };
    }
    // 地面を暗く、色を濃くしてから、映り込みを重ねる。影は先に描いてあるので、水面では映り込みに隠れて薄くなる
    function drawWet(x, r) {
      if (!r) return;
      x.save();
      x.imageSmoothingQuality = 'high';
      x.globalCompositeOperation = 'multiply';
      x.drawImage(r.tone, r.x, r.y, r.width, r.height);
      x.globalCompositeOperation = 'source-over';
      x.drawImage(r.image, r.x, r.y, r.width, r.height);
      x.restore();
    }

    // ---- 窓ガラス（js/glass.js） ----

    // draw(x) で描いた景色（座標は背景の画素）を、ガラス越しにした画像
    function glassSheet(draw, v, seed, quick) {
      const long = Math.max(bgSize.width, bgSize.height), k = Math.min(1, (quick ? GLASS_QUICK : FALL_EDGE) / long, (bg.naturalWidth || bg.width) / bgSize.width);
      const c = canvas(bgSize.width * k, bgSize.height * k), y = context(c);
      y.setTransform(c.width / bgSize.width, 0, 0, c.height / bgSize.height, 0, 0);
      draw(y);
      y.setTransform(1, 0, 0, 1, 0, 0);
      const sharp = y.getImageData(0, 0, c.width, c.height);
      // 曇り：小さくした画像をぼかして拡大し（ぼかしの幅が 3 画素ほどになる大きさまで縮める）、空の色に近い白を重ねる
      if (v.fog > 0) {
        const sigma = Glass.blurOf(bgSize, v), edge = Math.min(GLASS_EDGE, Math.max(c.width, c.height), (long * 3.5) / sigma), small = canvas((bgSize.width * edge) / long, (bgSize.height * edge) / long), z = context(small);
        z.imageSmoothingQuality = 'high';
        z.drawImage(c, 0, 0, small.width, small.height);
        const image = z.getImageData(0, 0, small.width, small.height), q = (sigma * edge) / long, r = Math.floor(Math.sqrt(q * q + 0.25) - 0.5);
        if (r >= 1) { image.data.set(Finish.blur(image.data, small.width, small.height, 4, r)); z.putImageData(image, 0, 0); }
        y.imageSmoothingQuality = 'high';
        y.drawImage(small, 0, 0, c.width, c.height);
        y.fillStyle = `rgba(${airColor()},${Glass.veilOf(v)})`;
        y.fillRect(0, 0, c.width, c.height);
        release({ canvas: small });
      }
      const out = y.getImageData(0, 0, c.width, c.height);
      Glass.apply(out.data, sharp.data, c.width, c.height, bgSize, v, seed);
      y.putImageData(out, 0, 0);
      return { canvas: c };
    }

    // ドールの後ろの雨・雪：遠くのかすみ・遠い筋か粒・雨の足元のしぶき（アップと手で持つ構図では、足元が地面の上にないので描かない）
    // horizon は地平線の高さ（0〜1）、splash：しぶきを描くか、grains：筋・粒・しぶきを描くか（描かなければ、かすみだけ）
    function drawFallBack(x, { layout, height }, v, seed, horizon, splash, grains = true) {
      const air = airColor().map((c) => (v.fall === 'snow' ? Math.round(c * 0.92) : c)), fill = x.createLinearGradient(0, 0, 0, bgSize.height);
      for (const [at, a] of Fall.haze(v, horizon)) fill.addColorStop(at, `rgba(${air},${a})`);
      x.save();
      x.fillStyle = fill;
      x.fillRect(0, 0, bgSize.width, bgSize.height);
      if (grains) x.drawImage(fallSheet('fallBack', ['far'], v, seed), 0, 0, bgSize.width, bgSize.height);
      if (grains && v.fall === 'rain' && splash) {
        for (const s of Fall.splashes(bgSize, layout.foot, height, v, seed)) {
          x.strokeStyle = `rgba(240,244,248,${s.a * 0.35})`;
          x.lineWidth = s.s * 0.12;
          x.beginPath();
          x.ellipse(s.x, s.y, s.s * 1.3, s.s * 0.35, 0, 0, Math.PI * 2);
          x.stroke();
          x.fillStyle = `rgba(245,248,252,${s.a})`;
          for (const d of s.drops) { x.beginPath(); x.arc(d.x, d.y, d.r, 0, Math.PI * 2); x.fill(); }
        }
      }
      x.restore();
    }

    // 縁の色かぶりを取り、色を合わせ、くっきり具合を背景に合わせたドール。
    // scale：背景の1画素に当たる、切り抜きの画素の数の逆数（置き方の倍率。背景の画素 ÷ 切り抜きの画素）。ぼかしは背景の画素で決めるので、ここで処理する画素に直す
    function doll(finish, light, scale) {
      const base = cached('base', [finish.defringe, ev()], () => {
        const { canvas: c, x } = cropped(cutScale), image = x.getImageData(0, 0, c.width, c.height);
        Finish.defringe(image.data, c.width, c.height, finish.defringe, Math.max(1, c.height * (0.0015 + finish.defringe * 0.00005)));
        release({ canvas: c });
        return image;
      });
      const { brightness, contrast, warmth, saturation, sunSide } = finish, skyShade = finish.skyShade ?? 0;
      // 影の側に乗せる空の色（背景を 128×128 に縮めて測る。背景は変わらないので一度だけ）
      const sky = skyShade && sunSide && light ? skyOf() : null;
      // 処理する画素でのぼかし。置き方を動かすたびに作り直さないよう、0.1 画素に丸める
      const soften = Math.round(Texture.sigmaOf(finish.soften ?? 0) * (cutScale / scale) * 10) / 10;
      return cached('doll', [finish.defringe, ev(), brightness, contrast, warmth, saturation, sunSide, sunSide && light, soften, sky && skyShade], () => {
        const image = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
        // 光の当たる側は、切り抜きの形から推し量ったふくらみの向きで明るくする
        const shape = sunSide && light ? cached('relief', ev(), () => Finish.relief(alphaOf(base), base.width, base.height)) : null;
        Finish.adjust(image.data, image.width, image.height, finish, light, shape, sky);
        // ぼかすと輪郭が外へ広がるので、その分（3σ）の余白を足してからぼかす。pad は余白の幅（処理する画素）
        const pad = soften ? Math.ceil(soften * 3) : 0, out = pad ? new ImageData(image.width + pad * 2, image.height + pad * 2) : image;
        if (pad) {
          for (let y = 0; y < image.height; y++) out.data.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), ((y + pad) * out.width + pad) * 4);
          Texture.soften(out.data, out.width, out.height, soften);
        }
        const c = canvas(out.width, out.height);
        context(c).putImageData(out, 0, 0);
        return { canvas: c, pad: pad / cutScale }; // 余白は切り抜きの画素で返す
      });
    }

    // ドールの縁取り（飾り。js/deco.js）。ドールの下に描く。切り抜きの形（消した所を含む）から作る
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

    let sky;
    function skyOf() {
      if (sky === undefined) {
        const c = canvas(128, 128), x = context(c);
        x.drawImage(photo, 0, 0, 128, 128);
        sky = Finish.skyColor(x.getImageData(0, 0, 128, 128).data, 128, 128);
        release({ canvas: c });
      }
      return sky;
    }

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

    // ぼかしのもとにする背景。「積もる量」を動かす間は、縮めたものを1つ作って使い回す（元の大きさから段ごとに縮めると重い）
    const blurSource = () => (!rough ? bg : cached('bgRough', 0, () => {
      const k = Math.min(1, BLUR_QUICK / Math.max(bgSize.width, bgSize.height)), c = canvas(bgSize.width * k, bgSize.height * k), x = context(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(bg, 0, 0, c.width, c.height);
      return { canvas: c };
    }).canvas);

    // ぼかした背景。小さくした画像をぼかして拡大する
    const blurred = (strength, name = 'bg') => cached(name, strength, () => {
      const sigma = Finish.blurSigma(strength), long = Math.max(bgSize.width, bgSize.height);
      const edge = Math.min(rough ? BLUR_QUICK : 1600, long, 3 / sigma), c = canvas((bgSize.width * edge) / long, (bgSize.height * edge) / long), x = context(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(blurSource(), 0, 0, c.width, c.height);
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
        const long = Math.max(bgSize.width, bgSize.height), edge = Math.min(rough ? BLUR_QUICK : 1024, long, (long * 3.5) / q), c = canvas((bgSize.width * edge) / long, (bgSize.height * edge) / long), x = context(c);
        x.imageSmoothingQuality = 'high';
        x.drawImage(blurSource(), 0, 0, c.width, c.height);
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

    // 実写の影：元の写真の画素の影を、切り抜きの画素に直してから、ドールと同じ置き方で描く。100 で撮ったときの濃さ
    function drawPlate(x, p, matrix, strength, color) {
      const c = cached('plate', [p.img, color], () => {
        const t = canvas(p.img.naturalWidth || p.img.width, p.img.naturalHeight || p.img.height), tx = context(t);
        tx.drawImage(p.img, 0, 0);
        tx.globalCompositeOperation = 'source-in';
        tx.fillStyle = `rgb(${color.join(',')})`;
        tx.fillRect(0, 0, t.width, t.height);
        return { canvas: t };
      }).canvas;
      x.save();
      x.transform(...matrix);
      x.translate(-p.offset.x, -p.offset.y);
      x.scale(p.scale, p.scale);
      x.globalAlpha *= strength / 100;
      x.drawImage(c, p.x, p.y, p.width, p.height);
      x.restore();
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

    // 手前のぼけ：前景の画像を、ぼかしに合う大きさまで縮めてからぼかし、明るさを変える。ぼけが外へ広がる分の余白を付ける
    function blurredFront(f) {
      const w = Front.work(f, f, bgSize), c = canvas(w.width + w.pad * 2, w.height + w.pad * 2), x = context(c);
      x.imageSmoothingQuality = 'high';
      x.drawImage(f.img, w.pad, w.pad, w.width, w.height);
      const image = x.getImageData(0, 0, c.width, c.height);
      if (w.radius >= 1) {
        const d = Float32Array.from(image.data);
        Front.premultiply(d);
        const b = Finish.blur(d, c.width, c.height, 4, w.radius - 0.5, false);
        Front.unpremultiply(b);
        image.data.set(b);
      }
      if (f.brightness) Finish.adjust(image.data, c.width, c.height, { ...Finish.NEUTRAL, brightness: f.brightness }, null);
      x.putImageData(image, 0, 0);
      return { canvas: c, width: w.width, pad: w.pad };
    }
    function drawFront(x, f) {
      const r = cached(`front:${f.id}`, [f.blur, f.size, f.brightness], () => blurredFront(f)), b = Front.box(f, f, bgSize), k = b.width / r.width;
      x.save();
      x.globalAlpha *= f.opacity / 100;
      x.translate(b.cx, b.cy);
      x.rotate(b.angle);
      if (f.flip) x.scale(-1, 1);
      x.drawImage(r.canvas, -b.width / 2 - r.pad * k, -b.height / 2 - r.pad * k, r.canvas.width * k, r.canvas.height * k);
      x.restore();
    }

    // 背景の画素を単位にした x に、全部を重ねて描く。
    // state：{ set, layout, placed, finish, foreground（前景マスク。version で描き直しを決める）, fronts（手前のぼけ。置き方と img・width・height） }
    // plate：実写の影（{ img, x, y, width, height, scale, offset }。take.plate に画像を足したもの）。
    // erase：切り抜きの消しブラシのマスク（{ width, height, data, version }。消した所がなければ null）。消した所は、ドールにも影にも縁の光にも使わない。
    // sharp：背景をくっきり残す所（{ width, height, data, version }。なければ null）。背景をぼかすときだけ使う。
    // wet：濡らす所（同じ形。js/wet.js）。snow・dust：雪を積もらせる地面と、雪を乗せる物（同じ形。js/snow.js）。
    // depthMap：背景の奥行き（js/depth.js の pack の形と version。なければ null）。あれば、距離に応じたぼかしに使う
    // snowQuick：「積もる量」のスライダーを動かしている間か（雪を粗く作って速くする）
    // quick：ドラッグの間か（ドールも窓の外のとき、ガラスを粗く描いて速くする）
    // take：雨・雪・水滴の種に使う（同じドール写真なら、いつも同じに降る）
    // part：動画のために層を分けて描くとき、'back'（背景・影・かすみ）・'doll'（ドール）・'fore'（前景）・'near'（手前のぼけ）・'outside'（窓の外の景色）のどれか。雨・雪と窓ガラスは描かない。
    // その戻り値は、降るものの値 { v, seed, splash（しぶきを描くか） }（なければ null）
    function paint(x, s, part = null) {
      erase = s.erase ?? null;
      x.imageSmoothingQuality = 'high';
      if (part === 'near') { for (const f of s.fronts) drawFront(x, f); return null; }
      const { set, take, layout, placed: { height, matrix }, finish } = s, resolved = Shot.resolve(set), id = Look.seed(take?.id ?? '');
      const fall = Fall.active(finish) ? Fall.pick(finish) : null, pane = Glass.active(finish) ? Glass.pick(finish) : null;
      const line = fall && horizonLine(set, layout, height), cover = snowed(s);
      const w = { sun: Finish.sun(resolved, set.weather), fall, seed: fall ? id + fall.fallSeed * 1013 : 0, horizon: line ? Math.round(line.at * 1000) / 1000 : 0.4, ground: Boolean(line), sunk: pane?.glass === 'in' ? null : sunk(cover, s) };
      if (part === 'outside') return drawOutside(x, s, w, false);
      if (part) return drawScene(x, s, w, part);
      if (!pane) drawScene(x, s, w);
      else {
        const seed = id + pane.glassSeed * 1013;
        x.save();
        if (pane.glass === 'in') {
          // ドールは窓の内側：外の景色と雨・雪だけをガラス越しにする。背景のぼかしはガラスの曇りに任せ、外の地面に付く影・しぶきと、前景（外の草や枝）は描かない
          const sheet = cached('glass', [pane, seed, fall, w.seed, w.horizon, snowKey, s.wet?.version, Wet.pick(finish)], () => glassSheet((y) => {
            drawOutside(y, s, w);
            if (fall) drawFallFront(y, fall, w.seed);
          }, pane, seed));
          x.drawImage(sheet.canvas, 0, 0, bgSize.width, bgSize.height);
          drawDoll(x, s, w);
        } else {
          const look = Object.keys(Look.NONE), rest = Object.fromEntries(Object.entries(finish).filter(([k]) => !look.includes(k))); // 風合いはガラスの後に掛けるので、変えても描き直さない
          const key = [pane, seed, rest, layout, height, matrix, resolved, set.weather, set.template, set.cameraHeight, w.seed, ev(), s.foreground?.version, s.sharp?.version, s.wet?.version, snowKey, s.depthMap?.version, Boolean(s.plate), Boolean(s.quick)];
          x.drawImage(cached('glass', key, () => glassSheet((y) => drawScene(y, s, w), pane, seed, s.quick)).canvas, 0, 0, bgSize.width, bgSize.height);
        }
        x.restore();
      }
      for (const f of s.fronts ?? []) drawFront(x, f);
    }

    // 窓の外の景色（ドールが窓の内側のとき）。grains：遠い筋・粒も描くか
    function drawOutside(x, s, { sun, fall, seed, horizon }, grains = true) {
      const { layout, placed: { height }, finish } = s;
      x.imageSmoothingQuality = 'high';
      x.drawImage(bg, 0, 0, bgSize.width, bgSize.height);
      drawWet(x, wetLayer({ ...s, quick: false, finish: { ...finish, blur: 0 } }, sun, false));
      if (fall) drawFallBack(x, { layout, height }, fall, seed, horizon, false, grains);
      return fall && { v: fall, seed, splash: false };
    }

    // 地平線の高さ（背景の高さに対する割合）{ at }。足元が地面の上にない構図（アップなど）では null
    function horizonLine(set, layout, height) {
      const g = Finish.ground({ set, layout, height }), l = g && Camera.horizon(Finish.backdrop(set));
      return l && { at: (l[0].y + l[1].y) / 2 / bgSize.height };
    }
    function drawFallFront(x, fall, seed) { x.drawImage(fallSheet('fallFront', ['mid', 'near'], fall, seed), 0, 0, bgSize.width, bgSize.height); }

    // 仕上げをしたドールと、縁に回り込む背景の光
    function drawDoll(x, { layout, placed: { matrix }, finish }, { sun, sunk: feet }) {
      x.save();
      if (feet) x.clip(feet.path); // 雪に沈んだ足を隠す
      x.save();
      x.transform(...matrix);
      const d = doll(finish, Finish.lightVector(sun, layout.flip), Math.hypot(matrix[0], matrix[1]));
      const o = outlineOf(layout);
      if (o) x.drawImage(o.canvas, rect.x - o.pad, rect.y - o.pad, rect.width + o.pad * 2, rect.height + o.pad * 2);
      x.drawImage(d.canvas, rect.x - d.pad, rect.y - d.pad, rect.width + d.pad * 2, rect.height + d.pad * 2);
      x.restore();
      if (finish.wrap) drawWrap(x, finish, matrix);
      x.restore();
    }

    // 背景から、ドールの前の雨・雪まで（窓ガラスと手前のぼけより下）
    function drawScene(x, s, w, part = null) {
      const { fall, seed, ground, sunk: feet } = w, { set, foreground } = s;
      const splash = ground && set.template !== 'hand' && !feet; // 雪の上では、しぶきは上がらない
      x.imageSmoothingQuality = 'high';
      if (!part || part === 'back') drawBack(x, s, w, splash, !part);
      if (!part || part === 'doll') drawDoll(x, s, w);
      if (foreground && (!part || part === 'fore')) {
        const f = cached('front', foreground.version ?? 0, () => front(foreground));
        if (f) x.drawImage(f.canvas, f.x, f.y, f.width, f.height);
      }
      if (fall && !part) drawFallFront(x, fall, seed);
      return fall && { v: fall, seed, splash: fall.fall === 'rain' && splash };
    }

    // ドールの後ろ：背景・影・濡れた地面・後ろの雨や雪
    function drawBack(x, s, { sun, fall, seed, horizon, sunk: feet }, splash, grains) {
      const { set, layout, placed: { height, matrix }, finish, plate, sharp, depthMap = null } = s;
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

      // 雪に沈んだ分だけ、影も雪の面まで持ち上げる
      x.save();
      if (feet) x.translate(0, -feet.lift);
      // 実写の影を使うときは、太陽の向きから作る影と接地影は付けない（二重になるため）
      const real = plate && finish.shadowSource === 'real' && layout.part !== 'up';
      const shade = set.weather === '室内' ? ROOM_SHADOW : SHADOW_COLOR;
      if (real && finish.shadow) drawPlate(x, plate, matrix, finish.shadow, shade);
      // 向きのない影（曇り・室内など）：画面上で足元に付ける。アップと手で持つ構図では付けない。太陽の向きから作る影と接地影は付けない
      const soft = !real && finish.shadowSource === 'soft', contact = feet ? 0 : finish.contact; // 雪に沈んだ足の接地影は drawFeet で描く
      if (soft && layout.part !== 'up' && set.template !== 'hand' && (finish.shadow || contact)) {
        drawShadow(x, cached('soft', [layout.marks, height, matrix, ev(), finish.shadow, contact, shade], () => tinted(Finish.soft({ layout, height, matrix, mask: mask(), shadow: finish.shadow, contact, edge: shadowEdge }), shade)), 100);
      }
      const g = !real && !soft && (finish.shadow || contact) ? Finish.ground({ set, layout, height }) : null;
      if (g) {
        const where = [layout, height, matrix, ev()], args = { g, layout, height, matrix, box, mask: mask(), edge: shadowEdge };
        if (finish.shadow && sun.direction !== null) {
          drawShadow(x, cached('shadow', [where, sun, finish.softness, shade], () => tinted(Finish.shadow({ ...args, sun, softness: finish.softness }), shade)), finish.shadow);
        }
        if (contact) drawShadow(x, cached('contact', [where, shade], () => tinted(Finish.contact(args), shade)), finish.contact);
      }
      x.restore();
      if (feet && !real && finish.contact) drawFeet(x, feet, Math.min(1, finish.contact / (soft ? 40 : 70)));

      drawWet(x, wetLayer(s, sun, layout.part !== 'up' && set.template !== 'hand'));
      if (fall) drawFallBack(x, { layout, height }, fall, seed, horizon, splash, grains);
    }

    function dispose() { for (const k of Object.keys(cache)) { release(cache[k].value); delete cache[k]; } }

    return { paint, dispose, sky: () => skyOf(), air: () => airColor() };
  }

  return { create };
})();

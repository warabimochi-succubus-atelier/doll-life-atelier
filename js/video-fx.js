// 動画の風合いと窓ガラス：静止画と同じ式（js/look.js・js/glass.js）を、コマごとに GPU（WebGL2）で描く。
// 画素ごとの計算をコマの数だけくり返すと、6 秒の動画で 30 秒ほど延びるため。式や値を変えるときは、両方を直す
const VideoFx = (() => {
  const FULL = `#version 300 es
    void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
  const HEAD = `#version 300 es
    precision highp float; precision highp int; precision highp sampler2D;
    out vec4 color;
    `;

  function open(width, height) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height }), gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 が使えない');
    // 戻り値：u(名前, 値…) で値を渡して使う
    function program(vertex, fragment) {
      const p = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const at = {}, find = (n) => (at[n] ??= gl.getUniformLocation(p, n));
      return { use: () => gl.useProgram(p), num: (n, ...v) => gl[`uniform${v.length}f`](find(n), ...v), int: (n, v) => gl.uniform1i(find(n), v), uint: (n, v) => gl.uniform1ui(find(n), v) };
    }
    function texture(unit, filter) {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    }
    const load = (unit, image) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image); };
    const check = () => { if (gl.isContextLost()) throw new Error('WebGL が途中で使えなくなった'); return canvas; };
    return { canvas, gl, program, texture, load, check, dispose: () => { gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.width = canvas.height = 0; } };
  }
  // 作っている途中で失敗しても、GPU のメモリを返す
  function make(width, height, build) {
    const g = open(width, height);
    try { return { draw: build(g), dispose: g.dispose }; } catch (e) { g.dispose(); throw e; }
  }

  // ---- 風合い（js/look.js の apply） ----

  const LOOK = `${HEAD}
    uniform sampler2D photo; uniform vec4 frame; uniform vec2 size, origin; uniform vec3 shadow, light; uniform float tone, sat, lo, hi, vig, cell, amp, scale; uniform uint seed; uniform int coarse;
    const vec3 L = vec3(.2126, .7152, .0722);
    float rand(ivec2 p, uint k) {
      uint h = (uint(p.x) * 0x27d4eb2du) ^ (uint(p.y) * 0x165667b1u) ^ ((seed + k) * 0x9e3779b1u);
      h = (h ^ (h >> 15)) * 0x85ebca6bu;
      h = (h ^ (h >> 13)) * 0xc2b2ae35u;
      return float(h ^ (h >> 16)) / 4294967296.;
    }
    float normal(ivec2 p) { return (rand(p, 0u) + rand(p, 1u) + rand(p, 2u) + rand(p, 3u) - 2.) * sqrt(3.); }
    float grain(vec2 at) {
      vec2 u = at / cell, f = floor(u), t = u - f;
      ivec2 i = ivec2(f);
      if (coarse == 1) return normal(i);
      t = t * t * (3. - 2. * t);
      vec4 w = vec4((1. - t.x) * (1. - t.y), t.x * (1. - t.y), (1. - t.x) * t.y, t.x * t.y);
      return dot(w, vec4(normal(i), normal(i + ivec2(1, 0)), normal(i + ivec2(0, 1)), normal(i + ivec2(1, 1)))) / length(w);
    }
    void main() {
      vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
      vec3 c = texelFetch(photo, ivec2(p), 0).rgb;
      if (tone > 0.) {
        float l = dot(c, L);
        c *= 1. + tone * ((1. - l) * (1. - l) * (shadow - 1.) + l * l * (light - 1.));
        float m = dot(c, L);
        c = m + (c - m) * sat;
      }
      c = lo + (hi - lo) * c;
      vec2 half_ = frame.zw / 2.;
      c *= 1. - vig * smoothstep(.4, 1., length((p - frame.xy - half_) / half_) / sqrt(2.));
      if (amp > 0.) c += amp * (1. - .7 * clamp(dot(c, L), 0., 1.)) * grain((p - origin) * scale);
      color = vec4(c, 1.);
    }`;

  // width・height：動画の大きさ。ほかは js/look.js の apply と同じ意味。戻り値の draw(image, seed) は、風合いをかけた canvas を返す
  function look({ width, height, v, scale, x, y, long, frame }) {
    return make(width, height, (g) => {
      const { gl } = g, p = g.program(FULL, LOOK), k = Look.constants(v, long, scale);
      g.texture(0, gl.NEAREST);
      p.use();
      p.int('photo', 0);
      p.num('size', width, height);
      p.num('frame', frame.x, frame.y, frame.width, frame.height);
      p.num('origin', x, y);
      p.num('scale', scale);
      p.num('shadow', ...k.shadow);
      p.num('light', ...k.light);
      for (const n of ['tone', 'sat', 'lo', 'hi', 'vig', 'cell', 'amp']) p.num(n, k[n]);
      p.int('coarse', scale >= k.cell || k.cell <= 1.05 ? 1 : 0);
      gl.viewport(0, 0, width, height);
      return (image, seed) => {
        g.load(0, image);
        p.uint('seed', seed >>> 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return g.check();
      };
    });
  }

  // ---- 窓ガラス（js/glass.js の apply と、js/layers.js の glassSheet） ----

  const BLUR = `${HEAD}
    uniform sampler2D photo; uniform vec2 size, way; uniform float sigma;
    void main() {
      vec4 sum = vec4(0.); float all = 0.; int n = min(24, int(ceil(sigma * 3.)));
      for (int i = -n; i <= n; i++) { float w = exp(-float(i * i) / (2. * sigma * sigma)); sum += w * texture(photo, (gl_FragCoord.xy + way * float(i)) / size); all += w; }
      color = sum / all;
    }`;
  const FOG = `${HEAD}
    uniform sampler2D sharp, mist; uniform vec2 size; uniform vec3 air; uniform float veil; uniform int fog;
    void main() {
      vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
      vec3 c = fog == 1 ? texture(mist, p / size).rgb : texelFetch(sharp, ivec2(p), 0).rgb;
      color = vec4(mix(c, air, veil), 1.);
    }`;
  // 水滴と跡を1つずつ、四角の中に描く。place は (x, y, r, 縦の伸びか跡の長さ)、kind は (形のゆがみ, 0：水滴・1：跡)。単位は背景の画素
  const DROP = `#version 300 es
    layout(location = 0) in vec4 place; layout(location = 1) in vec2 kind;
    uniform vec2 size; uniform vec3 view; uniform float unit;
    flat out vec4 drop; flat out vec2 type;
    void main() {
      vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1), a, b;
      float r = place.z;
      if (kind.y > .5) { a = vec2(place.x - r - 8. * unit, place.y - place.w); b = vec2(place.x + r + 8. * unit, place.y); }
      else { a = place.xy - vec2(r, r * place.w); b = place.xy + vec2(r, r * place.w); }
      vec2 p = (mix(a, b, c) * view.x + view.yz) / size;
      gl_Position = vec4(p.x * 2. - 1., 1. - p.y * 2., 0., 1.);
      drop = place; type = kind;
    }`;
  const WATER = `${HEAD}
    flat in vec4 drop; flat in vec2 type;
    uniform sampler2D sharp; uniform vec2 size; uniform vec3 view; uniform float unit, reach, clear;
    vec3 scene(vec2 q) { return texelFetch(sharp, ivec2(clamp(q * view.x + view.yz, vec2(0.), size - 1.)), 0).rgb; }
    void main() {
      vec2 p = (vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) - view.yz) / view.x;
      if (type.y > .5) {
        float t = drop.y - p.y, u = t / drop.w, x = drop.x + (sin(t / (37. * unit) + type.x) - sin(type.x)) * 4. * unit;
        float a = clear * .75 * (1. - u * .7) * (1. - smoothstep(.55, 1., abs(p.x - x) / (drop.z * (.75 - .35 * u))));
        color = vec4(scene(p), a);
        return;
      }
      vec2 o = (p - drop.xy) / vec2(drop.z, drop.z * drop.w);
      float far = length(o), d = far * (1. + .07 * sin(3. * (far > 0. ? atan(o.y, o.x) : 0.) + type.x));
      // 縮んだ景色は、縮み方に合わせて縮めた画像から取る（1点だけを取ると、動いたときに水滴の中がちらつく）。静止画の細かさに近づけるため、1段だけ細かい画像を使う
      vec3 inside = texture(sharp, clamp((drop.xy - o * (d * d * .6 + .4) * (reach + drop.z * 7.)) * view.x + view.yz, vec2(.5), size - .5) / size, -1.).rgb;
      if (d >= 1.) discard;
      float edge = 1. - .45 * smoothstep(.72, 1., d) * (o.y < .2 ? 1. : .35), light = 70. / 255. * (1. - smoothstep(0., .32, length(o + vec2(.35, .4))));
      color = vec4(min(vec3(1.), inside * edge + light), 1. - smoothstep(.85, 1., d));
    }`;

  // 描く順（下から上）に並べた水滴と跡。GPU に渡す形（1つにつき6つの数）
  function water(bg, v, seed) {
    const s = Math.max(bg.width, bg.height) / Glass.REF, { runs, drops } = Glass.drops(bg, v, seed);
    return Float32Array.from([
      ...runs.map((r) => [r.x, r.y, r.r, r.length, r.phase, 1]),
      ...drops.map((d) => [d.x, d.y, d.r, d.tall, d.phase, 0]),
      ...runs.flatMap((r) => [...r.beads.map((b) => [Glass.wander(r, b.t * r.length, s) + b.dx, r.y - b.t * r.length, b.r, 1.1, r.phase, 0]), [r.x, r.y, r.r, 1.2, r.phase, 0]]),
    ].flat());
  }

  // width・height：動画の写真の大きさ、bg：背景の大きさ（背景の画素）、v：窓ガラスの値、seed：水滴の種、air：曇りの色（0〜255）、zoom：背景の画素 → 動画の画素の倍率（いちばん小さいとき）。
  // 戻り値の draw(image（ガラスのない景色）, view（{ z, x, y }。背景の画素 p は p * z + (x, y) に写る）) は、ガラス越しの canvas を返す
  function glass({ width, height, bg, v, seed, air, zoom }) {
    return make(width, height, (g) => {
      const { gl } = g, unit = Math.max(bg.width, bg.height) / Glass.REF, sigma = Glass.blurOf(bg, v), fog = v.fog > 0, list = water(bg, v, seed);
      // 曇り：ぼかしの幅が 3 画素ほどになるまで縮めてからぼかす
      const k = fog ? Math.min(1, 3.5 / (sigma * zoom)) : 1, small = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }), z = small.getContext('2d', { alpha: false });
      z.imageSmoothingQuality = 'high';
      const blur = g.program(FULL, BLUR), mist = g.program(FULL, FOG), drop = g.program(DROP, WATER);
      g.texture(0, gl.LINEAR); // ガラスのない景色
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      g.texture(1, gl.LINEAR); // 縮めた景色
      const steps = [2, 3].map((unitNo) => {
        const t = g.texture(unitNo, gl.LINEAR), f = gl.createFramebuffer();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, small.width, small.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        return f;
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, list, gl.STATIC_DRAW);
      for (const [at, n, from] of [[0, 4, 0], [1, 2, 16]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, 24, from); gl.vertexAttribDivisor(at, 1); }
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      return (image, view) => {
        g.load(0, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.disable(gl.BLEND);
        if (fog) {
          z.drawImage(image, 0, 0, small.width, small.height);
          g.load(1, small);
          blur.use();
          blur.num('size', small.width, small.height);
          blur.num('sigma', Math.max(0.01, sigma * view.z * k));
          gl.viewport(0, 0, small.width, small.height);
          steps.forEach((f, i) => { gl.bindFramebuffer(gl.FRAMEBUFFER, f); blur.int('photo', i + 1); blur.num('way', i ? 0 : 1, i); gl.drawArrays(gl.TRIANGLES, 0, 3); });
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        mist.use();
        mist.int('sharp', 0); mist.int('mist', 3); mist.int('fog', fog ? 1 : 0);
        mist.num('size', width, height); mist.num('air', ...air.map((c) => c / 255)); mist.num('veil', Glass.veilOf(v));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.BLEND);
        drop.use();
        drop.int('sharp', 0);
        drop.num('size', width, height); drop.num('view', view.z, view.x, view.y); drop.num('unit', unit); drop.num('reach', Glass.REACH * unit); drop.num('clear', v.fog / 100);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length / 6);
        return g.check();
      };
    });
  }

  return { look, glass, water };
})();

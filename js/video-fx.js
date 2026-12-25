// 動画の風合い：静止画と同じ式（js/look.js）を、コマごとに GPU（WebGL2）で描く。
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

  return { look };
})();

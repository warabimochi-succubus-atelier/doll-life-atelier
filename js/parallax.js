// 動画の「奥行きのある動き」：背景の1点ごとに、奥行きに応じて横へずらす。3D モデルは作らず、写真の画素を引く位置だけを変える（WebGL2）。
// 足元と同じ距離は動かず、遠くと手前は逆の向きへずれるので、ドール（平らな1枚の絵のまま）と影は地面に付いたままになる
const Parallax = (() => {
  const GROW = 2, SOFT = 1; // 近い物の範囲を広げる・ならす量（奥行きの画素）

  // 奥行き（js/depth.js の pack の形）→ ずれの割合。0：足元と同じ距離、-1：無限遠、+1：足元の半分の距離（それより近い所は +1 で止める）。
  // 近い物の範囲を少し広げる：境目で引き伸ばすのを、物の縁ではなく、その外側の背景の画素にするため
  function relief(map, foot) {
    const { width: w, height: h } = map, at = (v, n) => Math.min(n - 1, Math.max(0, v));
    let a = Float32Array.from(map.data, (v) => Math.min(1, Math.max(-1, v / foot - 1)));
    const pass = (src, r, dx, dy, first, add, end) => {
      const out = new Float32Array(src.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let v = first;
        for (let i = -r; i <= r; i++) v = add(v, src[at(y + i * dy, h) * w + at(x + i * dx, w)]);
        out[y * w + x] = end(v);
      }
      return out;
    };
    for (const [dx, dy] of [[1, 0], [0, 1]]) a = pass(a, GROW, dx, dy, -1, Math.max, (v) => v);
    for (const [dx, dy] of [[1, 0], [0, 1]]) a = pass(a, SOFT, dx, dy, 0, (p, v) => p + v, (v) => v / (SOFT * 2 + 1));
    return { width: w, height: h, data: a };
  }

  const VERTEX = `#version 300 es
    void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
  // 画面の点 p に写る元の点 s を探す：s ＝ p − ずれ(s)。近い側から順に調べ、最初に当たった所（いちばん手前の物）を使う
  const FRAGMENT = `#version 300 es
    precision highp float; precision highp sampler2D;
    uniform sampler2D photo, relief; uniform vec2 size, area, origin; uniform vec3 view; uniform float shift, spare;
    out vec4 color;
    const int STEPS = 48;
    float height(vec2 s) { return texture(relief, (s - origin) / area).r; }
    vec4 pick(vec2 s) { return texture(photo, vec2(s.x + spare, s.y) / vec2(size.x + spare * 2., size.y)); }
    void main() {
      vec2 g = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y), p = (g - view.yz) / view.x;
      float hi = 1., lo = 1.;
      if (abs(shift) > 1e-4) {
        for (int i = 1; i <= STEPS; i++) {
          lo = 1. - 2. * float(i) / float(STEPS);
          if (height(p - vec2(shift * lo, 0.)) >= lo) break;
          hi = lo;
        }
        for (int i = 0; i < 8; i++) {
          float m = (hi + lo) / 2.;
          if (height(p - vec2(shift * m, 0.)) >= m) lo = m; else hi = m;
        }
      } else lo = 0.;
      vec2 s = p - vec2(shift * lo, 0.), q = vec2(.25 / view.x, 0.);
      color = (pick(s + q.xy + q.yx) + pick(s + q.xy - q.yx) + pick(s - q.xy + q.yx) + pick(s - q.xy - q.yx)) / 4.;
    }`;

  // layers：ずらす層（canvas の並び。左右に spare ずつ余分に描いてある）、size：動画の大きさ、
  // origin・area：背景写真の全体の左上と大きさ（動画の画素）。
  // 戻り値：{ draw(i, shift, view), dispose }。draw は層 i を描いた canvas を返す（次に draw を呼ぶまで使える）。
  // shift：いちばん遠い所のずれ（動画の画素。＋ で左へ動く）、view：{ z, x, y }（js/camera-move.js と同じ）
  function create({ layers, relief: r, size, spare, origin, area }) {
    const canvas = Object.assign(document.createElement('canvas'), { width: size.width, height: size.height });
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 が使えない');
    const dispose = () => { gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.width = canvas.height = 0; };
    try {
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(program, s);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const texture = (unit, fill) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        fill();
      };
      const u = (n) => gl.getUniformLocation(program, n), uPhoto = u('photo'), uView = u('view'), uShift = u('shift');
      texture(0, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, r.width, r.height, 0, gl.RED, gl.FLOAT, r.data));
      gl.uniform1i(u('relief'), 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); // 前景の層の、透明な縁が黒ずまないように
      layers.forEach((c, i) => texture(i + 1, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c)));
      gl.uniform2f(u('size'), size.width, size.height);
      gl.uniform2f(u('area'), area.width, area.height);
      gl.uniform2f(u('origin'), origin.x, origin.y);
      gl.uniform1f(u('spare'), spare);
      gl.viewport(0, 0, size.width, size.height);
      if (gl.getError()) throw new Error('WebGL の準備に失敗した');
      function draw(i, shift, view) {
        gl.uniform1i(uPhoto, i + 1);
        gl.uniform3f(uView, view.z, view.x, view.y);
        gl.uniform1f(uShift, shift / view.z);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (gl.isContextLost()) throw new Error('WebGL が途中で使えなくなった');
        return canvas;
      }
      return { draw, dispose };
    } catch (e) { dispose(); throw e; }
  }

  return { relief, create };
})();

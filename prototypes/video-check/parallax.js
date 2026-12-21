// 奥行きのある動きの試作：背景の1点ごとに、奥行きに応じて横へずらす。3D モデルは作らず、写真の画素を引く位置だけを変える（WebGL2）。
// 足元と同じ距離は動かず、遠くと手前は逆の向きへずれるので、ドール（平らな1枚の絵のまま）と影は地面に付いたままになる
const Parallax = (() => {
  const GROW = 2, SOFT = 1; // 近い物の範囲を広げる・ならす量（奥行きの画素）

  // 奥行き（js/depth.js の pack の形）→ ずれの割合。0：足元と同じ距離、-1：無限遠、+1：足元の半分の距離（それより近い所は +1 で止める）。
  // 近い物の範囲を少し広げる：境目で引き伸ばすのを、物の縁ではなく、その外側の背景の画素にするため
  function relief(map, foot, grow = GROW) {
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
    for (const [dx, dy] of [[1, 0], [0, 1]]) a = pass(a, grow, dx, dy, -1, Math.max, (v) => v);
    for (const [dx, dy] of [[1, 0], [0, 1]]) a = pass(a, SOFT, dx, dy, 0, (p, v) => p + v, (v) => v / (SOFT * 2 + 1));
    return { width: w, height: h, data: a };
  }

  // 揺れ方。向きは見ている人（カメラ）の動きで、遠くの景色も同じ向きへ動いて見える
  const WAYS = { swing: '左右に往復（くり返しがつながる）', right: '左から右へ（片道）', left: '右から左へ（片道）' };
  // 進み u（0〜1）でのずれ（-1〜1。＋ で遠くが左へ動く）。片道は、なめらかに動き出して止まる
  const phase = (way, u) => (way === 'swing' ? Math.sin(2 * Math.PI * u) : (1 - 2 * CameraMove.once(Math.min(1, Math.max(0, u)))) * (way === 'right' ? 1 : -1));

  // 端の外が写らないようにする倍率。shift：いちばん大きいずれ（動画の幅に対する割合）
  const margin = (shift) => 1 / (1 - 2 * shift);

  const VERTEX = `#version 300 es
    void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
  // 画面の点 p に写る元の点 s を探す：s ＝ p − ずれ(s)。近い側から順に調べ、最初に当たった所（いちばん手前の物）を使う
  const FRAGMENT = `#version 300 es
    precision highp float; precision highp sampler2D;
    uniform sampler2D photo, relief; uniform vec2 size, area; uniform vec3 view; uniform float shift;
    out vec4 color;
    const int STEPS = 48;
    float height(vec2 s) { return texture(relief, s / area).r; }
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
      color = (texture(photo, (s + q.xy + q.yx) / size) + texture(photo, (s + q.xy - q.yx) / size)
             + texture(photo, (s - q.xy + q.yx) / size) + texture(photo, (s - q.xy - q.yx) / size)) / 4.;
    }`;

  // photo：背景の層（canvas）、size：動画の大きさ、area：背景写真の全体が動画の画素で占める大きさ。
  // 戻り値：{ canvas, draw(shift（足元より遠い所が動く向きと量。動画の画素）, view（{ z, x, y }）) }
  function create({ photo, relief: r, size, area }) {
    const canvas = Object.assign(document.createElement('canvas'), size), gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 が使えません');
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(program, s);
    }
    gl.linkProgram(program); gl.useProgram(program);
    const texture = (unit, name, fill) => {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      fill();
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
    };
    texture(0, 'photo', () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, photo));
    texture(1, 'relief', () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, r.width, r.height, 0, gl.RED, gl.FLOAT, r.data));
    const u = (n) => gl.getUniformLocation(program, n), uView = u('view'), uShift = u('shift');
    gl.uniform2f(u('size'), size.width, size.height); gl.uniform2f(u('area'), area.width, area.height);
    gl.viewport(0, 0, size.width, size.height);
    function draw(shift, view) {
      gl.uniform3f(uView, view.z, view.x, view.y); gl.uniform1f(uShift, shift);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas;
    }
    return { canvas, draw, dispose: () => gl.getExtension('WEBGL_lose_context')?.loseContext() };
  }

  return { WAYS, phase, relief, margin, create };
})();

// 레이어를 격자로 그리는 WebGL 렌더러. 라이브러리 없이 쓴다.
// 레이어마다 텍스처 한 장과 격자 하나를 두고, 프레임마다 격자의 점 자리만 새로 올린다.
import { STATIC } from './rig.js';

const VERT = `
attribute vec2 aPos;
attribute vec2 aUV;
uniform vec4 uView; // 화면에 놓는 배율(x, y)과 자리(x, y)
varying vec2 vUV;
void main() {
  vUV = aUV;
  gl_Position = vec4(aPos * uView.xy + uView.zw, 0.0, 1.0);
}`;

// 그림을 크게 키워 그릴 때는 선이 흐려진다. 둘레 네 곳의 색과 견주어 차이를 조금 키워서 선을 또렷하게 한다(uSharp.z 가 세기).
const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex;
uniform float uAlpha;
uniform vec3 uSharp; // 텍스처 화소 하나의 크기(x, y)와 또렷하게 하는 세기
varying vec2 vUV;
void main() {
  vec4 c = texture2D(uTex, vUV);
  if (uSharp.z > 0.0) {
    vec2 d = uSharp.xy * 0.8;
    vec4 a = texture2D(uTex, vUV + vec2(d.x, 0.0));
    vec4 b = texture2D(uTex, vUV - vec2(d.x, 0.0));
    vec4 e = texture2D(uTex, vUV + vec2(0.0, d.y));
    vec4 f = texture2D(uTex, vUV - vec2(0.0, d.y));
    // 레이어의 가장자리(반투명한 곳)에서는 하지 않는다. 거기서 하면 밑의 레이어와의 경계에 밝은 줄이 생긴다.
    float solid = step(0.995, min(c.a, min(min(a.a, b.a), min(e.a, f.a))));
    c.rgb = clamp(c.rgb + (c.rgb - (a.rgb + b.rgb + e.rgb + f.rgb) * 0.25) * uSharp.z * solid, 0.0, 1.0);
    c.rgb = min(c.rgb, vec3(c.a));
  }
  gl_FragColor = c * uAlpha;
}`;

// 레이어 그림이 여러 장이라 연결이 한 번 끊기면 화면이 통째로 비게 된다. 실패하면 조금 쉬었다가 두 번까지 다시 받는다.
function loadImage(url, left = 2) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      if (left <= 0) return reject(new Error(`그림을 불러오지 못했습니다: ${url}`));
      setTimeout(() => loadImage(`${url}${url.includes('?') ? '&' : '?'}retry=${3 - left}`, left - 1).then(resolve, reject), 250);
    };
    img.src = url;
  });
}

// 그림이 있는 칸만 골라 격자를 만든다. 레이어 그림은 전신 크기지만 대부분 비어 있으므로,
// 그림이 있는 자리(box)만 잘라 텍스처로 올린다.
function buildGrid(image, step, ART) {
  const c = document.createElement('canvas');
  c.width = ART.w;
  c.height = ART.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const alpha = g.getImageData(0, 0, ART.w, ART.h).data;
  const nx = Math.ceil(ART.w / step);
  const ny = Math.ceil(ART.h / step);
  const used = new Uint8Array(nx * ny);
  const box = { x0: ART.w, y0: ART.h, x1: 0, y1: 0 };
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const x0 = Math.max(0, i * step - 1);
      const x1 = Math.min(ART.w, (i + 1) * step + 1);
      const y0 = Math.max(0, j * step - 1);
      const y1 = Math.min(ART.h, (j + 1) * step + 1);
      let hit = false;
      for (let y = y0; y < y1 && !hit; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          if (alpha[(y * ART.w + x) * 4 + 3] > 0) {
            hit = true;
            break;
          }
        }
      }
      used[j * nx + i] = hit ? 1 : 0;
      if (hit) {
        box.x0 = Math.min(box.x0, i * step);
        box.y0 = Math.min(box.y0, j * step);
        box.x1 = Math.max(box.x1, Math.min(ART.w, (i + 1) * step));
        box.y1 = Math.max(box.y1, Math.min(ART.h, (j + 1) * step));
      }
    }
  }
  const index = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
  const rest = [];
  const tris = [];
  const vert = (i, j) => {
    const k = j * (nx + 1) + i;
    if (index[k] < 0) {
      index[k] = rest.length / 2;
      rest.push(Math.min(ART.w, i * step), Math.min(ART.h, j * step));
    }
    return index[k];
  };
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (!used[j * nx + i]) continue;
      const a = vert(i, j);
      const b = vert(i + 1, j);
      const d = vert(i, j + 1);
      const e = vert(i + 1, j + 1);
      tris.push(a, b, d, b, e, d);
    }
  }
  if (box.x1 <= box.x0) Object.assign(box, { x0: 0, y0: 0, x1: 1, y1: 1 });
  const part = document.createElement('canvas');
  part.width = box.x1 - box.x0;
  part.height = box.y1 - box.y0;
  part.getContext('2d').drawImage(image, -box.x0, -box.y0);
  return { rest: new Float32Array(rest), tris: new Uint16Array(tris), box, part };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.layers = [];
    this.ready = false;
    this.onrestore = null;
    const opts = { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'low-power' };
    this.gl = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts);
    this.ok = Boolean(this.gl);
    if (!this.ok) return;
    this.mip = typeof WebGL2RenderingContext !== 'undefined' && this.gl instanceof WebGL2RenderingContext;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ready = false;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.setup();
      if (this.onrestore) this.onrestore();
    });
  }

  // 레이어 그림을 불러온다. base 는 그림이 있는 폴더.
  // rig 는 그 캐릭터의 변형 규칙(makeRig 의 결과)이다. 다른 캐릭터로 바꿀 때도 이 함수를 다시 부른다.
  async load(base, rig) {
    const { ART, LAYERS, prepare } = rig;
    const images = await Promise.all(LAYERS.map((l) => loadImage(`${base}${l.name}.png`)));
    this.dispose();
    this.rig = rig;
    this.images = images;
    this.grids = LAYERS.map((l, i) => {
      const grid = buildGrid(this.images[i], l.step, ART);
      const count = grid.rest.length / 2;
      const stat = new Float32Array(count * STATIC);
      for (let k = 0; k < count; k += 1) prepare(l.name, grid.rest[k * 2], grid.rest[k * 2 + 1], stat, k * STATIC);
      return { ...grid, stat, pos: new Float32Array(grid.rest), name: l.name };
    });
    if (this.ok) this.setup();
  }

  // 앞서 올린 텍스처와 버퍼를 지운다(캐릭터를 바꿀 때).
  dispose() {
    const gl = this.gl;
    this.ready = false;
    if (gl) {
      for (const l of this.layers) {
        gl.deleteTexture(l.tex);
        gl.deleteBuffer(l.posBuf);
        gl.deleteBuffer(l.uvBuf);
        gl.deleteBuffer(l.idxBuf);
      }
      if (this.prog) gl.deleteProgram(this.prog);
      this.prog = null;
    }
    this.layers = [];
  }

  setup() {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.bindAttribLocation(prog, 1, 'aUV');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    this.prog = prog;
    this.uView = gl.getUniformLocation(prog, 'uView');
    this.uAlpha = gl.getUniformLocation(prog, 'uAlpha');
    this.uSharp = gl.getUniformLocation(prog, 'uSharp');
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.layers = this.grids.map((grid, i) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, grid.part);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (this.mip) {
        // 작은 틀에서 줄여 그릴 때 자글거리지 않게 한다.
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      const uv = new Float32Array(grid.rest.length);
      for (let k = 0; k < uv.length; k += 2) {
        uv[k] = (grid.rest[k] - grid.box.x0) / grid.part.width;
        uv[k + 1] = (grid.rest[k + 1] - grid.box.y0) / grid.part.height;
      }
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, grid.pos, gl.DYNAMIC_DRAW);
      const uvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, grid.tris, gl.STATIC_DRAW);
      return { tex, posBuf, uvBuf, idxBuf, count: grid.tris.length, texel: [1 / grid.part.width, 1 / grid.part.height] };
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    this.ready = true;
  }

  resize(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  // 점과 삼각형의 수(확인용)
  get stats() {
    let verts = 0;
    let tris = 0;
    for (const g of this.grids ?? []) {
      verts += g.rest.length / 2;
      tris += g.tris.length / 3;
    }
    return { verts, tris };
  }

  /**
   * params: 움직임 매개변수.
   * view: { scale, x, y, width, height } 그림의 화소 하나가 화면에서 차지하는 크기, 그림 왼쪽 위의 자리, 화면 크기(CSS 화소)
   */
  draw(params, view) {
    if (!this.ready) return;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.prog);
    const sx = (2 * view.scale) / view.width;
    const sy = (-2 * view.scale) / view.height;
    gl.uniform4f(this.uView, sx, sy, (2 * view.x) / view.width - 1, 1 - (2 * view.y) / view.height);
    // 그림의 화소 하나가 화면의 화소 몇 개로 그려지는가. 1.3배를 넘어 키울 때부터 또렷하게 하고 0.6 에서 멈춘다.
    const zoom = (view.scale * this.canvas.width) / view.width;
    const sharp = this.sharp === false ? 0 : Math.min(0.6, Math.max(0, (zoom - 1.3) * 0.4));
    gl.activeTexture(gl.TEXTURE0);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    for (let i = 0; i < this.layers.length; i += 1) {
      const grid = this.grids[i];
      const layer = this.layers[i];
      const alpha = this.rig.opacity(grid.name, params);
      if (alpha < 0.004 || this.hidden?.has(grid.name)) continue;
      gl.uniform1f(this.uAlpha, alpha);
      gl.uniform3f(this.uSharp, layer.texel[0], layer.texel[1], sharp);
      this.rig.deform(grid.name, grid.rest, grid.stat, grid.pos, params);
      gl.bindTexture(gl.TEXTURE_2D, layer.tex);
      gl.bindBuffer(gl.ARRAY_BUFFER, layer.posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, grid.pos);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, layer.uvBuf);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, layer.idxBuf);
      gl.drawElements(gl.TRIANGLES, layer.count, gl.UNSIGNED_SHORT, 0);
    }
  }
}

// WebGL 을 쓸 수 없을 때: 움직이지 않는 원화를 2D 캔버스에 그린다.
export async function drawStill(canvas, base, view, ratio, rig) {
  const { ART, LAYERS, opacity } = rig;
  const g = canvas.getContext('2d');
  if (!g) return false;
  // 감은 눈 그림은 빼고 그린다.
  const shown = LAYERS.filter((l) => opacity(l.name, { eyeL: 1, eyeR: 1 }) > 0);
  const images = await Promise.all(shown.map((l) => loadImage(`${base}${l.name}.png`)));
  canvas.width = Math.round(view.width * ratio);
  canvas.height = Math.round(view.height * ratio);
  for (const img of images) g.drawImage(img, view.x * ratio, view.y * ratio, ART.w * view.scale * ratio, ART.h * view.scale * ratio);
  return true;
}

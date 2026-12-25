// 레이어를 격자로 그리는 WebGL 렌더러. 라이브러리 없이 쓴다.
// 레이어마다 텍스처 한 장과 격자 하나를 두고, 프레임마다 격자의 점 자리만 새로 올린다.
import { ART, LAYERS, STATIC, deform, opacity, prepare } from './rig.js';

const VERT = `
attribute vec2 aPos;
attribute vec2 aUV;
uniform vec4 uView; // 화면에 놓는 배율(x, y)과 자리(x, y)
varying vec2 vUV;
void main() {
  vUV = aUV;
  gl_Position = vec4(aPos * uView.xy + uView.zw, 0.0, 1.0);
}`;

const FRAG = `
precision mediump float;
uniform sampler2D uTex;
uniform float uAlpha;
varying vec2 vUV;
void main() {
  gl_FragColor = texture2D(uTex, vUV) * uAlpha;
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

// 그림이 있는 칸만 골라 격자를 만든다.
function buildGrid(image, step) {
  const c = document.createElement('canvas');
  c.width = ART.w;
  c.height = ART.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const alpha = g.getImageData(0, 0, ART.w, ART.h).data;
  const nx = Math.ceil(ART.w / step);
  const ny = Math.ceil(ART.h / step);
  const used = new Uint8Array(nx * ny);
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
  return { rest: new Float32Array(rest), tris: new Uint16Array(tris) };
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
  async load(base) {
    this.images = await Promise.all(LAYERS.map((l) => loadImage(`${base}${l.name}.png`)));
    this.grids = LAYERS.map((l, i) => {
      const grid = buildGrid(this.images[i], l.step);
      const count = grid.rest.length / 2;
      const stat = new Float32Array(count * STATIC);
      for (let k = 0; k < count; k += 1) prepare(l.name, grid.rest[k * 2], grid.rest[k * 2 + 1], stat, k * STATIC);
      return { ...grid, stat, pos: new Float32Array(grid.rest), name: l.name };
    });
    if (this.ok) this.setup();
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
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.layers = this.grids.map((grid, i) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.images[i]);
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
        uv[k] = grid.rest[k] / ART.w;
        uv[k + 1] = grid.rest[k + 1] / ART.h;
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
      return { tex, posBuf, uvBuf, idxBuf, count: grid.tris.length };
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
    gl.activeTexture(gl.TEXTURE0);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    for (let i = 0; i < this.layers.length; i += 1) {
      const grid = this.grids[i];
      const layer = this.layers[i];
      const alpha = opacity(grid.name, params);
      if (alpha < 0.004 || this.hidden?.has(grid.name)) continue;
      gl.uniform1f(this.uAlpha, alpha);
      deform(grid.name, grid.rest, grid.stat, grid.pos, params);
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
export async function drawStill(canvas, base, view, ratio) {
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

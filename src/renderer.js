// WebGL2 렌더러. 그림자 깊이 → 배경과 바닥 → 캐릭터 → 외곽선 → 머리카락 위로 비치는 눈썹 순으로 그린다.
import { mLookAt, mMul, mOrtho, normalize } from './math.js';
import { BG_FS, BG_VS, FLOOR_FS, FLOOR_VS, MAIN_FS, MAIN_VS, OUTLINE_FS, OUTLINE_VS, SHADOW_FS, SHADOW_VS } from './shaders.js';

const STRIDE = 23; // 위치 3, 법선 3, uv 2, 결 3, 속성 4, 뼈 무게 4, 뼈 번호 4

function compile(gl, type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`셰이더를 만들지 못했습니다: ${log}`);
  }
  return s;
}

function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`셰이더를 잇지 못했습니다: ${gl.getProgramInfoLog(p)}`);
  const uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i += 1) {
    const info = gl.getActiveUniform(p, i);
    const name = info.name.replace(/\[0\]$/, '');
    uniforms[name] = gl.getUniformLocation(p, info.name);
  }
  return { p, u: uniforms };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ok = false;
    this.parts = [];
    this.shadowSize = 2048;
    this.shadowOn = true;
    this.lightDir = normalize([-0.34, 0.62, 0.7]);
    this.rimDir = normalize([0.55, 0.3, -0.75]);
    this.lightVP = new Float32Array(16);
    this.onrestore = null;
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'default' });
    } catch {
      gl = null;
    }
    if (!gl) return;
    this.gl = gl;
    try {
      this.init();
      this.ok = true;
    } catch (err) {
      console.error(err);
      this.ok = false;
      return;
    }
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ok = false;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      try {
        this.init();
        if (this.source) this.setModel(this.source.parts, this.source.boneCount);
        this.ok = true;
        if (this.onrestore) this.onrestore();
      } catch (err) {
        console.error(err);
      }
    });
  }

  init() {
    const gl = this.gl;
    this.main = program(gl, MAIN_VS, MAIN_FS);
    this.outline = program(gl, OUTLINE_VS, OUTLINE_FS);
    this.shadow = program(gl, SHADOW_VS, SHADOW_FS);
    this.floor = program(gl, FLOOR_VS, FLOOR_FS);
    this.bg = program(gl, BG_VS, BG_FS);

    // 화면을 덮는 삼각형과 바닥 사각형
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.ground = gl.createVertexArray();
    gl.bindVertexArray(this.ground);
    const gb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gb);
    const S = 4;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-S, -S, S, -S, -S, S, S, -S, S, S, -S, S]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.boneTex = gl.createTexture();
    this.boneRows = 0;
    this.faceTex = null;
    this.hairTex = null;
    this.makeShadow(this.shadowSize);
  }

  makeShadow(size) {
    const gl = this.gl;
    if (this.shadowTex) gl.deleteTexture(this.shadowTex);
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    this.shadowSize = size;
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.shadowFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // 품질: shadow 는 그림자 텍스처의 한 변(0 이면 그림자를 끈다)
  setQuality(q) {
    if (!this.gl) return;
    this.shadowOn = q.shadow > 0;
    if (this.shadowOn && q.shadow !== this.shadowSize && this.ok) this.makeShadow(q.shadow);
  }

  // parts: [{ mesh, material }]
  setModel(parts, boneCount) {
    const gl = this.gl;
    this.source = { parts, boneCount };
    this.parts = parts.map(({ mesh, material }) => {
      const n = mesh.count;
      const data = new Float32Array(n * STRIDE);
      const fields = [[mesh.pos, 3], [mesh.nrm, 3], [mesh.uv, 2], [mesh.tan, 3], [mesh.prm, 4], [mesh.bw, 4], [mesh.bi, 4]];
      let at = 0;
      for (const [src, size] of fields) {
        for (let i = 0; i < n; i += 1) {
          for (let k = 0; k < size; k += 1) data[i * STRIDE + at + k] = src[i * size + k];
        }
        at += size;
      }
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const sizes = [3, 3, 2, 3, 4, 4, 4];
      let off = 0;
      sizes.forEach((size, loc) => {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off * 4);
        off += size;
      });
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      const index = n > 65535 ? new Uint32Array(mesh.idx) : new Uint16Array(mesh.idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, count: mesh.idx.length, type: n > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, material };
    });
    gl.bindTexture(gl.TEXTURE_2D, this.boneTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, boneCount, 0, gl.RGBA, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.boneRows = boneCount;
  }

  resize(w, h) {
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  // 방금 보낸 그리기 명령을 그래픽 장치가 끝낼 때까지 걸린 시간을 잰다. 재지 못하면 done 을 부르지 않는다.
  measure(t0, done) {
    const gl = this.gl;
    if (!this.ok || this.probing) return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    this.probing = true;
    const poll = () => {
      if (!this.ok) {
        this.probing = false;
        return;
      }
      const ms = performance.now() - t0;
      const ready = gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED;
      if (ready || ms > 300) {
        gl.deleteSync(sync);
        this.probing = false;
        // 타이머가 늦게 돈 경우는 버린다.
        if (ready && ms <= 300) done(ms);
      } else {
        setTimeout(poll, 4);
      }
    };
    setTimeout(poll, 4);
  }

  // 머리카락 그림(한 번 그려 두고 계속 쓴다)
  setHairArt(canvas) {
    this.hairCanvas = canvas;
    this.hairTex = null;
  }

  bindHair() {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE4);
    if (!this.hairTex && this.hairCanvas) {
      this.hairTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.hairTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.hairCanvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    if (this.hairTex) gl.bindTexture(gl.TEXTURE_2D, this.hairTex);
    gl.activeTexture(gl.TEXTURE0);
  }

  // 얼굴 그림이 바뀌었으면 텍스처로 올린다.
  uploadFace(face) {
    const gl = this.gl;
    if (!this.faceTex) {
      this.faceTex = [gl.createTexture(), gl.createTexture()];
      this.faceVersion = -1;
      const ext = gl.getExtension('EXT_texture_filter_anisotropic');
      // 0번 자리에는 뼈 행렬이 묶여 있으므로 얼굴 그림은 늘 2번과 3번 자리에서만 다룬다.
      this.faceTex.forEach((tex, i) => {
        gl.activeTexture(gl.TEXTURE2 + i);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      });
    }
    if (face.canvas && face.version !== this.faceVersion) {
      this.faceVersion = face.version;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      [face.canvas, face.lines].forEach((canvas, i) => {
        gl.activeTexture(gl.TEXTURE2 + i);
        gl.bindTexture(gl.TEXTURE_2D, this.faceTex[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
      });
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.faceTex[0]);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.faceTex[1]);
    gl.activeTexture(gl.TEXTURE0);
  }

  drawParts(prog, each) {
    const gl = this.gl;
    for (const part of this.parts) {
      if (each && each(part, prog) === false) continue;
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.count, part.type, 0);
    }
  }

  // s: { bones, vp, cam, projScale, lineScale, face, morph, feet, stage, center }
  render(s) {
    if (!this.ok) return;
    const gl = this.gl;
    const W = this.canvas.width;
    const H = this.canvas.height;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.boneTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, this.boneRows, gl.RGBA, gl.FLOAT, s.bones);

    // 빛에서 본 깊이
    const c = s.center;
    const L = this.lightDir;
    const eye = [c[0] + L[0] * 3, c[1] + L[1] * 3, c[2] + L[2] * 3];
    const lv = mLookAt(new Float32Array(16), eye, c, [0, 1, 0]);
    const lp = mOrtho(new Float32Array(16), -1.12, 1.12, -1.12, 1.12, 0.5, 6);
    mMul(this.lightVP, lp, lv);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    if (this.shadowOn) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.shadow.p);
      gl.uniform1i(this.shadow.u.uBones, 0);
      gl.uniformMatrix4fv(this.shadow.u.uVP, false, this.lightVP);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 2);
      this.drawParts(this.shadow, (part) => {
        if (part.material.cast === false) return false;
        gl.uniform4f(this.shadow.u.uMorph, part.material.type === 1 ? s.morph : 0, 0, 0, 0);
        return true;
      });
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clearColor(s.stage.mid[0], s.stage.mid[1], s.stage.mid[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 배경
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.bg.p);
    gl.uniform3fv(this.bg.u.uTop, s.stage.top);
    gl.uniform3fv(this.bg.u.uMid, s.stage.mid);
    gl.uniform3fv(this.bg.u.uBottom, s.stage.bottom);
    gl.uniform4f(this.bg.u.uGlow, s.glow[0], s.glow[1], s.glow[2], s.glow[3]);
    gl.uniform1f(this.bg.u.uAspect, W / H);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    const shadowP = [1 / this.shadowSize, s.shadowBlur ?? 1.7, this.shadowOn ? 1 : 0, 0.0011];
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.activeTexture(gl.TEXTURE0);

    // 바닥
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.floor.p);
    gl.uniformMatrix4fv(this.floor.u.uVP, false, s.vp);
    gl.uniformMatrix4fv(this.floor.u.uLightVP, false, this.lightVP);
    gl.uniform1i(this.floor.u.uShadow, 1);
    gl.uniform4fv(this.floor.u.uShadowP, shadowP);
    gl.uniform3fv(this.floor.u.uNear, s.stage.near);
    gl.uniform3fv(this.floor.u.uFar, s.stage.far);
    gl.uniform3fv(this.floor.u.uShadowCol, s.stage.shadow);
    gl.uniform4fv(this.floor.u.uFeet, s.feet);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.ground);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    // 캐릭터
    const m = this.main;
    gl.useProgram(m.p);
    gl.uniform1i(m.u.uBones, 0);
    gl.uniform1i(m.u.uShadow, 1);
    gl.uniformMatrix4fv(m.u.uVP, false, s.vp);
    gl.uniformMatrix4fv(m.u.uLightVP, false, this.lightVP);
    gl.uniform4fv(m.u.uShadowP, shadowP);
    gl.uniform3fv(m.u.uCam, s.cam);
    gl.uniform3fv(m.u.uLight, this.lightDir);
    gl.uniform3fv(m.u.uRimDir, this.rimDir);
    gl.uniform1i(m.u.uMode, 0);
    gl.uniform1f(m.u.uDepthPull, 0);
    this.uploadFace(s.face);
    this.bindHair();
    gl.uniform1i(m.u.uHairTex, 4);
    gl.uniform1i(m.u.uFaceTex, 2);
    gl.uniform1i(m.u.uLineTex, 3);
    gl.uniform4f(m.u.uFaceRect, s.faceRect[0], s.faceRect[1], s.faceRect[2], 0);
    gl.uniform4f(m.u.uHairC, s.head[0], s.head[1], s.head[2], s.hairRing ?? 0.5);
    const setMaterial = (mat) => {
      gl.uniform1i(m.u.uMat, mat.type);
      gl.uniform3fv(m.u.uBase, mat.base);
      gl.uniform3fv(m.u.uShade, mat.shade);
      gl.uniform3fv(m.u.uSpecCol, mat.spec);
      gl.uniform3fv(m.u.uRimCol, mat.rim);
      gl.uniform3fv(m.u.uAlt, mat.alt);
      gl.uniform3fv(m.u.uAlt2, mat.alt2);
      gl.uniform4fv(m.u.uRamp, mat.ramp);
      gl.uniform4fv(m.u.uLook, mat.look);
      gl.uniform4f(m.u.uMorph, mat.type === 1 ? s.morph : 0, 0, 0, 0);
    };
    this.drawParts(m, (part) => {
      setMaterial(part.material);
      // 그림의 가장자리는 화소를 부분만 덮게 해서 매끈하게 잘라낸다.
      if (part.material.type === 9) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      else gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      return true;
    });
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

    // 외곽선: 뒷면을 법선 방향으로 밀어 그린다.
    const o = this.outline;
    gl.useProgram(o.p);
    gl.uniform1i(o.u.uBones, 0);
    gl.uniformMatrix4fv(o.u.uVP, false, s.vp);
    gl.uniform2f(o.u.uRes, W, H);
    gl.cullFace(gl.FRONT);
    this.drawParts(o, (part) => {
      const mat = part.material;
      if (mat.line === 0) return false;
      gl.uniform3fv(o.u.uColor, mat.outline);
      gl.uniform4f(o.u.uLine, 0.0017 * mat.line, s.projScale, 0.55 * s.lineScale, 1.85 * s.lineScale);
      gl.uniform4f(o.u.uMorph, mat.type === 1 ? s.morph : 0, 0, 0, 0);
      return true;
    });
    gl.cullFace(gl.BACK);

    // 머리카락에 가린 눈썹과 속눈썹을 옅게 한 번 더 그린다.
    gl.useProgram(m.p);
    gl.uniform1i(m.u.uMode, 1);
    gl.uniform1f(m.u.uDepthPull, 0.062);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    this.drawParts(m, (part) => {
      if (part.material.type !== 1) return false;
      setMaterial(part.material);
      return true;
    });
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}

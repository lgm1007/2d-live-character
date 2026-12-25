// 셰이더. 뼈 행렬은 텍스처에서 읽고, 얼굴의 눈과 입은 머리 면 위에 식으로 그린다.

const ATTRIBS = `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUV;
layout(location = 3) in vec3 aTan;
layout(location = 4) in vec4 aPrm;
layout(location = 5) in vec4 aBW;
layout(location = 6) in vec4 aBI;
uniform highp sampler2D uBones;
uniform vec4 uMorph; // x: 볼 부풀림

mat4 boneAt(float i) {
  int r = int(i + 0.5);
  return mat4(texelFetch(uBones, ivec2(0, r), 0), texelFetch(uBones, ivec2(1, r), 0), texelFetch(uBones, ivec2(2, r), 0), texelFetch(uBones, ivec2(3, r), 0));
}

mat4 skinMatrix() {
  return boneAt(aBI.x) * aBW.x + boneAt(aBI.y) * aBW.y + boneAt(aBI.z) * aBW.z + boneAt(aBI.w) * aBW.w;
}

// 볼을 부풀린 자리
vec3 restPos() {
  vec3 p = aPos;
  if (uMorph.x > 0.001) {
    vec2 d = vec2(abs(p.x) - 0.0446, p.y - 1.3058);
    float w = exp(-dot(d, d) / 0.00031) * smoothstep(0.016, 0.041, p.z);
    p += aNrm * w * uMorph.x * 0.0073;
  }
  return p;
}
`;

export const MAIN_VS = `#version 300 es
precision highp float;
${ATTRIBS}
uniform mat4 uVP;
uniform vec3 uCam;
uniform float uDepthPull; // 카메라 쪽으로 당겨 그리는 거리(머리카락 위로 비치는 눈썹에 쓴다)
out vec3 vW;
out vec3 vN;
out vec2 vUV;
out vec3 vT;
out vec4 vPrm;
out vec3 vRest;

void main() {
  mat4 m = skinMatrix();
  vec3 rp = restPos();
  vec4 w = m * vec4(rp, 1.0);
  vW = w.xyz;
  vN = mat3(m) * aNrm;
  vT = mat3(m) * aTan;
  vUV = aUV;
  vPrm = aPrm;
  vRest = rp;
  vec4 clip = uVP * w;
  if (uDepthPull > 0.0) {
    vec4 near = uVP * vec4(w.xyz + normalize(uCam - w.xyz) * uDepthPull, 1.0);
    clip.z = near.z / near.w * clip.w;
  }
  gl_Position = clip;
}
`;

export const OUTLINE_VS = `#version 300 es
precision highp float;
${ATTRIBS}
uniform mat4 uVP;
uniform vec4 uLine; // 굵기(미터), 화면 높이(픽셀), 가장 가는 굵기(픽셀), 가장 굵은 굵기(픽셀)
uniform vec2 uRes;

void main() {
  mat4 m = skinMatrix();
  vec3 rp = restPos();
  vec4 w = m * vec4(rp, 1.0);
  vec3 n = normalize(mat3(m) * aNrm);
  vec4 clip = uVP * w;
  vec4 tip = uVP * vec4(w.xyz + n, 1.0);
  // 법선을 화면에 비친 방향
  vec2 dir = (tip.xy / tip.w - clip.xy / clip.w) * uRes;
  float len = length(dir);
  dir = len > 1e-5 ? dir / len : vec2(0.0);
  // 굵기를 픽셀로 바꾸고 너무 가늘거나 굵어지지 않게 한다.
  float px = clamp(uLine.x * uLine.y / max(clip.w, 0.01), uLine.z, uLine.w) * aPrm.x;
  clip.xy += dir * px * 2.0 / uRes * clip.w;
  clip.z += 0.0006 * clip.w;
  gl_Position = clip;
}
`;

export const OUTLINE_FS = `#version 300 es
precision mediump float;
uniform vec3 uColor;
out vec4 oCol;
void main() {
  oCol = vec4(uColor, 1.0);
}
`;

export const SHADOW_VS = `#version 300 es
precision highp float;
${ATTRIBS}
uniform mat4 uVP;
void main() {
  gl_Position = uVP * (skinMatrix() * vec4(restPos(), 1.0));
}
`;

export const SHADOW_FS = `#version 300 es
precision mediump float;
void main() {}
`;

const SHADOW_FN = `
uniform highp sampler2DShadow uShadow;
uniform mat4 uLightVP;
uniform vec4 uShadowP; // 텍셀 크기, 번짐 반지름(텍셀), 세기, 깊이 여유

const vec2 TAPS[12] = vec2[12](
  vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893),
  vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));

float shadowAt(vec3 wp, vec3 n, float radius) {
  vec4 lp = uLightVP * vec4(wp + n * 0.0035, 1.0);
  vec3 c = lp.xyz / lp.w * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  c.z -= uShadowP.w;
  float s = 0.0;
  for (int i = 0; i < 12; i += 1) {
    s += texture(uShadow, vec3(c.xy + TAPS[i] * uShadowP.x * radius, c.z));
  }
  return s / 12.0;
}
`;

const FACE_FN = `
uniform sampler2D uFaceTex; // 눈, 눈썹, 입, 홍조를 그린 그림
uniform sampler2D uLineTex; // 머리카락 위로 비치는 눈썹과 속눈썹
uniform vec4 uFaceRect; // 그림이 덮는 범위의 왼쪽 아래 자리와 크기의 역수
`;

export const MAIN_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vW;
in vec3 vN;
in vec2 vUV;
in vec3 vT;
in vec4 vPrm;
in vec3 vRest;
uniform vec3 uCam;
uniform vec3 uLight;
uniform vec3 uRimDir;
uniform int uMat;
uniform int uMode; // 0 보통, 1 머리카락 위로 비치는 눈썹과 속눈썹
uniform vec3 uBase;
uniform vec3 uShade;
uniform vec3 uSpecCol;
uniform vec3 uRimCol;
uniform vec3 uAlt;
uniform vec3 uAlt2;
uniform vec4 uRamp; // 밝고 어두움이 갈리는 자리, 경계의 폭, 광택의 날카로움, 광택의 세기
uniform vec4 uLook; // 경계의 붉은 기, 테두리 빛의 세기, 테두리 빛의 폭, 쓰지 않음
uniform vec4 uHairC; // 머리 가운데의 자리, 윤기 띠의 높이
uniform sampler2D uHairTex; // 펜선과 채색으로 그린 머리카락
out vec4 oCol;
${SHADOW_FN}
${FACE_FN}

float hash(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

float band(float v, float c, float w, float aa) {
  return 1.0 - smoothstep(w - aa, w + aa, abs(v - c));
}

void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  vec3 L = uLight;
  vec3 Ns = N;
  vec3 hairD = vW - uHairC.xyz;
  float onHead = smoothstep(-0.112, -0.026, hairD.y);
  vec3 hairN = normalize(mix(vec3(hairD.x, 0.0, hairD.z + 0.03), hairD, onHead));
  if (uMat == 2) {
    // 물결마다 명암이 얼룩지지 않게 머리 덩어리의 둥근 면 쪽으로 법선을 눕힌다.
    Ns = normalize(mix(N, hairN, 0.82));
  }
  float ndl = dot(Ns, L);
  float ndv = max(dot(N, V), 0.0);
  float ao = vPrm.y;
  vec3 base = uBase;
  vec3 shade = uShade;
  float gloss = uRamp.w;
  float inner = vPrm.z;

  if (uMat == 3) {
    // 치마: 밑단의 금색 선, 연보라 단, 작은 꽃과 반짝이 무늬
    float v = vUV.y;
    float aa = fwidth(v);
    if (inner < 0.5) {
      // 주름의 골을 따라 가는 선을 긋는다(도형의 주름과 같은 식).
      float th = vUV.x * 6.2832;
      float ff = 0.6 * sin(th * 8.0 + 0.4) + 0.4 * sin(th * 13.0 + 1.7);
      float df = 4.8 * cos(th * 8.0 + 0.4) + 5.2 * cos(th * 13.0 + 1.7);
      float dpx = abs(df) / max(fwidth(df), 1e-4);
      float foldLine = (1.0 - smoothstep(0.4, 1.3, dpx)) * step(ff, -0.15) * smoothstep(0.1, 0.4, v) * 0.85;
      base = mix(base, shade * 0.7, foldLine);
      shade = mix(shade, shade * 0.7, foldLine);
      // 주름의 등은 조금 밝다.
      float ridge = smoothstep(0.35, 0.95, ff) * smoothstep(0.2, 0.6, v) * 0.1;
      base += ridge * vec3(0.5, 0.48, 0.62);
      float hem = smoothstep(0.93 - aa, 0.93 + aa, v);
      base = mix(base, uAlt2, hem);
      shade = mix(shade, uAlt2 * vec3(0.74, 0.72, 0.84), hem);
      float cells = 11.0;
      float cu = vUV.x * cells;
      float id = floor(cu);
      float rnd = hash(id + 3.0);
      vec2 mp = vec2((fract(cu) - 0.5) * 0.115, (v - (0.70 + rnd * 0.1)) * 0.28);
      float ma = fwidth(mp.y) * 1.2;
      float r = length(mp);
      float ang = atan(mp.y, mp.x) + rnd * 6.0;
      if (rnd > 0.42) {
        float petal = 0.0115 * (0.6 + 0.4 * abs(cos(ang * 2.5)));
        float fl = 1.0 - smoothstep(petal - ma, petal + ma, r);
        base = mix(base, vec3(1.0, 0.975, 0.985), fl);
        shade = mix(shade, vec3(0.860, 0.800, 0.890), fl);
        float ce = 1.0 - smoothstep(0.003 - ma, 0.003 + ma, r);
        base = mix(base, uAlt, ce);
        shade = mix(shade, uAlt * 0.82, ce);
      } else {
        float star = pow(abs(mp.x), 0.6) + pow(abs(mp.y), 0.6);
        float st = 1.0 - smoothstep(0.052 - ma * 3.0, 0.052 + ma * 3.0, star);
        base = mix(base, uAlt, st);
        shade = mix(shade, uAlt * 0.82, st);
      }
      float g = max(band(v, 0.868, 0.007, aa), band(v, 0.9, 0.0026, aa));
      base = mix(base, uAlt, g);
      shade = mix(shade, uAlt * 0.8, g);
      gloss = mix(gloss, 0.5, g);
    }
  } else if (uMat == 4) {
    // 줄무늬 리본
    // 원화의 리본: 양쪽 가장자리 안쪽에 가는 밝은 줄이 한 줄씩 있다.
    float st = min(abs(vUV.x - 0.17), abs(vUV.x - 0.83));
    float aa = fwidth(vUV.x);
    float m = 1.0 - smoothstep(0.022 - aa, 0.022 + aa, st);
    base = mix(base, uAlt, m);
    shade = mix(shade, uAlt2, m);
  } else if (uMat == 6) {
    // 리본 끝의 금색 선
    float aa = fwidth(vUV.y);
    float g = band(vUV.y, 0.86, 0.012, aa) * step(inner, 0.5);
    base = mix(base, uAlt, g);
    shade = mix(shade, uAlt * 0.8, g);
  } else if (uMat == 0 && vPrm.w > 0.5) {
    // 소매: 조인 양 끝에서 가운데로 뻗는 주름선과 그 옆의 옅은 그늘
    float fx = vUV.x * 9.0;
    float h = hash(floor(fx) + 4.0);
    float d = abs(fract(fx) - (0.3 + 0.4 * h));
    float ends = max(1.0 - smoothstep(0.03, 0.3 + 0.2 * h, vUV.y), smoothstep(0.7 - 0.2 * h, 0.97, vUV.y));
    float fa = fwidth(fx);
    float ln = (1.0 - smoothstep(0.03, 0.03 + fa, d)) * ends;
    float soft = (1.0 - smoothstep(0.0, 0.32, d)) * ends * 0.55;
    base = mix(base, shade, soft);
    base = mix(base, shade * vec3(0.8, 0.74, 0.82), ln * 0.75);
    shade = mix(shade, shade * vec3(0.8, 0.74, 0.82), ln * 0.75);
  } else if (uMat == 10) {
    // 꽃잎: 원화처럼 꽃 가운데 쪽이 분홍빛이다.
    float k = smoothstep(0.72, 0.28, vUV.y) * 0.55;
    base = mix(base, vec3(0.985, 0.80, 0.845), k);
    shade = mix(shade, vec3(0.93, 0.72, 0.79), k);
  } else if (uMat == 7) {
    // 허리띠: 위아래 가장자리의 박음선과 가운데 띠
    float aa = fwidth(vUV.y);
    float g = max(band(vUV.y, 0.14, 0.012, aa), band(vUV.y, 0.86, 0.012, aa));
    base = mix(base, uAlt, g * 0.55);
    shade = mix(shade, uAlt * 0.7, g * 0.55);
    float mid = band(vUV.y, 0.5, 0.2, aa);
    base = mix(base, base * 0.86, mid);
  }

  float sh = uShadowP.z > 0.0 ? mix(1.0, shadowAt(vW, N, uShadowP.y), uShadowP.z) : 1.0;
  float lit = smoothstep(uRamp.x - uRamp.y, uRamp.x + uRamp.y, ndl) * sh;
  lit *= smoothstep(0.1, 0.85, ao);
  vec3 col = mix(shade, base, lit);
  // 면의 굴곡이 드러나도록 넓은 명암을 살짝 얹는다.
  float wrap = ndl * 0.5 + 0.5;
  // 얼굴은 원화처럼 맑게 두려고 이 명암을 옅게만 얹는다.
  float depth = uMat == 1 ? 0.3 : 0.5;
  col *= mix(1.0, mix(0.925, 1.02, smoothstep(0.15, 1.0, wrap)), depth);
  col *= mix(vec3(1.0), mix(vec3(0.955, 0.94, 0.99), vec3(1.0), N.y * 0.5 + 0.5), depth);
  col *= mix(0.84, 1.0, smoothstep(0.0, 0.9, ao));
  // 밝고 어두움이 갈리는 자리의 붉은 기
  col += vec3(0.11, 0.015, 0.03) * uLook.x * lit * (1.0 - lit) * 4.0;

  vec3 H = normalize(L + V);
  float line = 0.0;
  vec3 lineCol = vec3(0.0);

  if (uMat == 1) {
    // 얼굴: 머리 면 위에 그림을 입힌다. 그늘진 곳에서는 그림도 함께 어두워진다.
    vec3 tint = mix(shade / max(base, vec3(0.01)), vec3(1.0), lit);
    tint = mix(vec3(1.0), tint, 0.75);
    vec2 fuv = (vUV - uFaceRect.xy) * uFaceRect.z;
    float front = smoothstep(0.0, 0.02, vRest.z);
    vec4 t = texture(uFaceTex, fuv) * front;
    col = col * (1.0 - t.a) + t.rgb * tint;
    vec4 l = texture(uLineTex, fuv) * front;
    line = l.a;
    lineCol = l.rgb / max(l.a, 0.001);
  } else if (uMat == 2) {
    // 머리카락: 원화처럼 고른 바탕색에 띠 모양의 윤기와 드문드문한 가는 선만 얹는다.
    float lockId = floor(vUV.x / 0.137);
    float across = fract(vUV.x / 0.137) / 0.62; // 묶음의 둘레를 0~1 로
    float rnd = hash(lockId + 0.5);
    float el = hairD.y / max(length(hairD), 1e-4);
    float facing = smoothstep(0.05, 0.5, dot(hairN, V)) * smoothstep(-0.3, 0.3, dot(hairN, L));
    // 묶음마다 밝기를 조금씩 달리해 가닥이 겹친 느낌을 낸다.
    col *= 0.9 + 0.18 * hash(lockId + 1.7);
    // 원화의 그늘 면: 묶음의 가장자리와 아래로 말려 들어간 쪽, 목 뒤로 넘어간 머리는 짙다.
    float edgeShade = 1.0 - smoothstep(0.55, 0.92, ao);
    float under = (1.0 - onHead) * smoothstep(0.03, -0.05, hairD.z);
    col = mix(col, uShade * 0.9, max(edgeShade * 0.7, under * 0.75));
    // 윤기 띠: 묶음마다 높이와 길이가 달라 띠가 끊겨 보인다.
    float c = uHairC.w + (rnd - 0.5) * 0.09;
    float wide = 0.05 + 0.03 * hash(lockId + 7.3);
    float d = (el - c) / wide;
    float ring = exp(-d * d) * onHead * facing * smoothstep(0.1, 0.7, lit) * smoothstep(0.3, 0.8, ao);
    float gap = smoothstep(0.02, 0.1, abs(fract(across * 2.0 + rnd) - 0.5));
    col = mix(col, uSpecCol, ring * gloss * (0.55 + 0.45 * gap));
    // 늘어진 머리의 은은한 윤기
    vec3 T = normalize(vT);
    float th = dot(normalize(T + N * 0.1), H);
    float soft = pow(sqrt(max(0.0, 1.0 - th * th)), 10.0) * lit * (1.0 - onHead);
    col = mix(col, uSpecCol, soft * 0.22);
    // 묶음 안의 가는 선: 묶음마다 한두 줄, 길이를 따라 나타났다 사라진다.
    float aa = fwidth(across) * 1.1;
    float along = smoothstep(0.04, 0.2, vUV.y) * (1.0 - smoothstep(0.78, 0.97, vUV.y));
    // 묶음 안의 가는 가닥 선: 원화의 펜선처럼 가늘고, 길이를 따라 나타났다 사라진다. 겉면(둘레의 0 과 1 근처)에만 둔다.
    float strandLine = 0.0;
    float lightLine = 0.0;
    for (int i = 0; i < 6; i += 1) {
      float fi = float(i);
      float h1 = hash(lockId * 3.7 + fi * 11.3);
      float h2 = hash(lockId * 5.1 + fi * 7.9 + 2.0);
      float pos = (i < 3 ? 0.015 : 0.765) + 0.22 * h1;
      // 선이 살짝 굽이치게 한다.
      pos += 0.012 * sin(vUV.y * (5.0 + 4.0 * h2) + h1 * 20.0);
      float wdt = 0.0035 + 0.004 * h2;
      float ln = 1.0 - smoothstep(wdt, wdt + aa, abs(across - pos));
      float fade = smoothstep(-0.1, 0.5, sin(vUV.y * (4.0 + 5.0 * h1) + h2 * 30.0));
      if (i == 2 || i == 5) lightLine = max(lightLine, ln * fade);
      else strandLine = max(strandLine, ln * fade * (0.55 + 0.45 * h2));
    }
    col = mix(col, uShade * 0.66, strandLine * along * vPrm.x * 0.7);
    col = mix(col, uSpecCol, lightLine * along * lit * 0.3);
    // 얼굴 가까이 내려온 앞머리 끝에는 살빛이 옅게 비친다.
    col = mix(col, vec3(0.80, 0.62, 0.66), vPrm.w * 0.3);
  } else if (uMat == 9) {
    // 그림을 입힌 머리카락: 색과 선은 그림 그대로 쓰고, 머리 덩어리의 둥근 명암만 옅게 얹는다.
    vec4 t = texture(uHairTex, vUV);
    float a = clamp((t.a - 0.5) / max(fwidth(t.a), 1e-4) + 0.5, 0.0, 1.0);
    if (a < 0.25) discard;
    vec3 c = t.rgb / max(t.a, 0.001);
    float soft9 = smoothstep(-0.5, 0.6, dot(hairN, L));
    float under = (1.0 - onHead) * smoothstep(0.03, -0.06, hairD.z);
    c *= mix(0.9, 1.0, soft9);
    c = mix(c, c * vec3(0.78, 0.74, 0.8), under * 0.4);
    oCol = vec4(c, a);
    return;
  } else if (uMat == 5 || uMat == 8) {
    float sp = pow(max(dot(N, H), 0.0), uRamp.z);
    float spec = smoothstep(0.35, 0.6, sp) * smoothstep(0.0, 0.4, lit + 0.2);
    col = mix(col, uSpecCol, spec * gloss);
    col += uSpecCol * smoothstep(0.2, 1.0, N.y) * 0.06 * gloss;
    if (uMat == 8) {
      float fr = pow(1.0 - ndv, 2.0);
      col = mix(col, uAlt, fr * 0.7);
      col += vec3(0.25, 0.2, 0.3) * pow(max(dot(N, normalize(V + vec3(0.3, 0.5, 0.0))), 0.0), 6.0) * 0.5;
    }
  } else if (gloss > 0.001) {
    float sp = pow(max(dot(N, H), 0.0), uRamp.z);
    col = mix(col, uSpecCol, smoothstep(0.4, 0.7, sp) * gloss * lit);
  }

  // 테두리 빛
  float fres = pow(1.0 - ndv, uLook.z);
  float rimSide = smoothstep(-0.1, 0.7, dot(N, uRimDir));
  float rim = smoothstep(0.35, 0.75, fres) * (0.3 + 0.7 * rimSide) * mix(0.55, 1.0, lit);
  col = mix(col, col + uRimCol, rim * uLook.y * 0.45 * (1.0 - line));

  if (uMode == 1) {
    if (line < 0.02) discard;
    oCol = vec4(lineCol * 0.8, line * 0.5);
    return;
  }
  oCol = vec4(col, 1.0);
}
`;

export const FLOOR_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aXZ;
uniform mat4 uVP;
out vec3 vW;
void main() {
  vW = vec3(aXZ.x, 0.0, aXZ.y);
  gl_Position = uVP * vec4(vW, 1.0);
}
`;

export const FLOOR_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vW;
uniform vec3 uNear;
uniform vec3 uFar;
uniform vec3 uShadowCol;
uniform vec4 uFeet[2]; // x, z, 바닥에서 뜬 높이, 쓰지 않음
out vec4 oCol;
${SHADOW_FN}
void main() {
  float rd = length(vW.xz);
  vec3 col = mix(uNear, uFar, smoothstep(0.1, 1.9, rd));
  // 무대 가장자리의 옅은 고리
  float ring = 1.0 - smoothstep(0.0, 0.012, abs(rd - 0.86));
  col = mix(col, uNear * 1.02 + 0.01, ring * 0.5);
  col = mix(col, uFar, smoothstep(0.86, 0.875, rd) * 0.35);
  float sh = uShadowP.z > 0.0 ? shadowAt(vW, vec3(0.0, 1.0, 0.0), uShadowP.y * 2.6) : 1.0;
  float dark = (1.0 - sh) * 0.5 * uShadowP.z;
  for (int i = 0; i < 2; i += 1) {
    vec2 d = (vW.xz - uFeet[i].xy) / vec2(0.062, 0.1);
    dark = max(dark, exp(-dot(d, d) * 1.6) * 0.58 * (1.0 - smoothstep(0.0, 0.16, uFeet[i].z)));
  }
  col = mix(col, uShadowCol, dark);
  float alpha = 1.0 - smoothstep(1.5, 3.4, rd);
  oCol = vec4(col, alpha);
}
`;

export const BG_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aXZ;
out vec2 vP;
void main() {
  vP = aXZ;
  gl_Position = vec4(aXZ, 0.999, 1.0);
}
`;

export const BG_FS = `#version 300 es
precision highp float;
in vec2 vP;
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uBottom;
uniform vec4 uGlow; // 빛무리의 가운데 x, y, 반지름, 세기
uniform float uAspect;
out vec4 oCol;
void main() {
  float y = vP.y * 0.5 + 0.5;
  vec3 col = mix(uBottom, uMid, smoothstep(0.0, 0.45, y));
  col = mix(col, uTop, smoothstep(0.4, 1.0, y));
  vec2 d = (vP - uGlow.xy) * vec2(uAspect, 1.0) / uGlow.z;
  col += vec3(1.0, 0.97, 0.98) * exp(-dot(d, d)) * uGlow.w;
  // 띠가 지지 않게 아주 옅은 잡음을 섞는다.
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 255.0;
  oCol = vec4(col, 1.0);
}
`;

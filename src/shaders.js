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
    vec2 d = vec2(abs(p.x) - 0.05, p.y - 1.302);
    float w = exp(-dot(d, d) / 0.00042) * smoothstep(0.02, 0.05, p.z);
    p += aNrm * w * uMorph.x * 0.0085;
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
uniform vec4 uFaceA; // 얼굴 둘레의 중심 z, 반지름, 눈의 가로 자리, 눈의 높이
uniform vec4 uFaceB; // 눈의 크기, 눈썹까지의 높이, 입의 높이, 코의 높이
uniform vec4 uEyeP[2]; // 뜬 정도, 웃는 눈, 시선 가로, 시선 세로
uniform vec4 uEyeQ[2]; // 눈꺼풀이 덮는 높이, 눈꺼풀의 기울기, 홍채 크기, 눈 크기
uniform vec4 uBrow[2]; // 높이, 기울기, 휨, 비치는 정도
uniform vec4 uMouth; // 너비, 벌린 정도, 입꼬리, 둥글기
uniform vec4 uFaceFx; // 홍조, 볼 부풀림, 눈 반짝임, 쓰지 않음

const vec3 LASH = vec3(0.250, 0.160, 0.200);
const vec3 BROW = vec3(0.420, 0.290, 0.320);

float seg(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}

// 눈꺼풀의 위아래 선
vec2 lids(float x, vec4 P, vec4 Q) {
  float span = clamp(1.0 - x * x, 0.0, 1.0);
  float base = mix(-0.22, 0.05, x * 0.5 + 0.5);
  float up = base + 1.04 * Q.w * pow(span, 0.5);
  float lo = base - 0.68 * Q.w * pow(span, 0.78);
  float cl = base + mix(-0.4 * pow(span, 0.8), 0.4 * pow(span, 0.7) - 0.2, P.y);
  float yU = mix(cl, up, P.x);
  float yL = mix(cl, lo, P.x);
  yU = min(yU, max(Q.x + Q.y * x, yL));
  return vec2(yU, yL);
}

// 눈 하나. e 는 눈 가운데가 원점이고 바깥쪽이 +x 인 좌표다. 속눈썹이 덮는 정도를 돌려준다.
float paintEye(vec2 e, float side, vec4 P, vec4 Q, float aa, vec3 tint, inout vec3 col) {
  vec2 ld = lids(e.x, P, Q);
  float yU = ld.x;
  float yL = ld.y;
  float inX = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, abs(e.x));
  float inside = smoothstep(yL - aa, yL + aa, e.y) * (1.0 - smoothstep(yU - aa, yU + aa, e.y)) * inX;

  float lidSh = smoothstep(0.0, 0.5, yU - e.y);
  vec3 eye = mix(vec3(0.800, 0.705, 0.800), vec3(1.0, 0.985, 0.990), lidSh);

  // 홍채: 위가 어둡고 아래가 밝다.
  vec2 c = vec2(0.02, -0.02) + P.zw;
  vec2 r = vec2(0.72, 0.9) * Q.z;
  vec2 q = (e - c) / r;
  float d = length(q);
  float t = q.y * 0.5 + 0.5;
  vec3 iris = mix(vec3(0.975, 0.700, 0.840), vec3(0.660, 0.325, 0.580), smoothstep(0.08, 0.56, t));
  iris = mix(iris, vec3(0.315, 0.170, 0.350), smoothstep(0.46, 0.98, t));
  iris = mix(iris, vec3(1.0, 0.870, 0.935), (1.0 - smoothstep(0.02, 0.36, t)) * (1.0 - smoothstep(0.4, 0.95, d)) * 0.8);
  float dp = length((q - vec2(0.0, 0.05)) / vec2(0.4, 0.5));
  iris = mix(iris, iris * 1.2 + 0.05, (1.0 - smoothstep(0.0, 0.16, abs(dp - 1.5))) * 0.45);
  iris = mix(iris, vec3(0.195, 0.090, 0.215), 1.0 - smoothstep(0.84, 1.04, dp));
  iris = mix(iris, vec3(0.255, 0.130, 0.290), smoothstep(0.78, 1.0, d) * 0.9);
  iris *= mix(0.64, 1.0, lidSh);
  float aaI = aa / r.x;
  eye = mix(eye, iris, 1.0 - smoothstep(1.0 - aaI, 1.0 + aaI, d));

  // 하이라이트는 두 눈 모두 화면의 같은 쪽에 찍는다.
  vec2 h1 = c + vec2(-0.26 * side, 0.36) * r;
  float m1 = 1.0 - smoothstep(0.165 - aa, 0.165 + aa, length((e - h1) * vec2(1.0, 0.82)));
  vec2 h2 = c + vec2(0.3 * side, -0.36) * r;
  float m2 = 1.0 - smoothstep(0.085 - aa, 0.085 + aa, length(e - h2));
  vec2 h3 = c + vec2(-0.46 * side, 0.0) * r;
  float m3 = 1.0 - smoothstep(0.05 - aa, 0.05 + aa, length(e - h3));
  float spark = max(m1, max(m2 * 0.92, m3 * 0.85)) * mix(0.9, 1.0, uFaceFx.z);
  eye = mix(eye, vec3(1.0), spark);
  col = mix(col, eye * tint, inside);

  // 쌍꺼풀 선
  float tU = mix(0.11, 0.22, smoothstep(-1.0, 0.9, e.x)) * mix(0.42, 1.0, smoothstep(-1.08, -0.45, e.x)) * (1.0 - smoothstep(0.9, 1.1, e.x));
  float yc = yU + tU + 0.15;
  float crease = (1.0 - smoothstep(0.024 - aa * 0.6, 0.024 + aa * 0.6, abs(e.y - yc))) * smoothstep(-0.85, -0.3, e.x) * (1.0 - smoothstep(0.5, 0.95, e.x));
  col = mix(col, vec3(0.760, 0.500, 0.520) * tint, crease * 0.6);

  // 위 속눈썹
  float lashX = smoothstep(-1.02, -0.72, e.x) * (1.0 - smoothstep(1.0, 1.08, e.x));
  float lash = smoothstep(yU - 0.035 - aa, yU - 0.035 + aa, e.y) * (1.0 - smoothstep(yU + tU - aa, yU + tU + aa, e.y)) * lashX;
  float y9 = lids(0.9, P, Q).x;
  float y6 = lids(0.6, P, Q).x;
  float wing = seg(e, vec2(0.7, y9 + 0.12), vec2(1.3, y9 + 0.03 + 0.07 * P.x), 0.11, 0.008);
  wing = min(wing, seg(e, vec2(0.46, y6 + 0.16), vec2(0.8, y6 + 0.36), 0.05, 0.0));
  lash = max(lash, 1.0 - smoothstep(-aa, aa, wing));

  // 아래 속눈썹
  float low = (1.0 - smoothstep(0.03 - aa * 0.6, 0.03 + aa * 0.6, abs(e.y - yL + 0.03))) * smoothstep(-0.25, 0.4, e.x) * (1.0 - smoothstep(0.96, 1.04, e.x));
  low *= smoothstep(0.1, 0.6, P.x) * 0.8;
  col = mix(col, mix(LASH, vec3(0.5, 0.3, 0.33), 0.25) * tint, low);

  vec3 lashCol = mix(LASH, vec3(0.43, 0.25, 0.29), smoothstep(0.6, 1.4, e.x) * 0.5);
  col = mix(col, lashCol * tint, lash);
  return lash;
}

float paintBrow(vec2 b, vec4 Bp, float aa) {
  b.y -= Bp.x;
  float yb = Bp.y * b.x + Bp.z * (1.0 - b.x * b.x) * 0.35;
  float th = mix(0.092, 0.036, smoothstep(-0.7, 1.0, b.x));
  return (1.0 - smoothstep(th - aa, th + aa, abs(b.y - yb))) * (1.0 - smoothstep(0.9, 1.02, abs(b.x)));
}

void paintMouth(vec2 m, vec4 M, float aa, vec3 tint, inout vec3 col) {
  float xr = m.x / M.x;
  float span = clamp(1.0 - xr * xr, 0.0, 1.0);
  float open = M.y;
  float yT = M.z * 0.3 * (xr * xr - 0.55) + M.w * open * 0.34 * sqrt(span);
  float yB = yT - open * (1.5 + 0.3 * M.w) * pow(span, mix(0.62, 0.5, M.w));
  float inX = 1.0 - smoothstep(0.94, 1.0, abs(xr));
  float inside = smoothstep(yB - aa, yB + aa, m.y) * (1.0 - smoothstep(yT - aa, yT + aa, m.y)) * inX * smoothstep(0.02, 0.12, open);
  float depth = (m.y - yB) / max(yT - yB, 0.001);
  vec3 inner = mix(vec3(0.985, 0.640, 0.680), vec3(0.800, 0.380, 0.455), smoothstep(-0.07, 0.07, depth - 0.4 - 0.16 * span));
  inner = mix(inner, vec3(0.690, 0.300, 0.390), smoothstep(0.6, 1.0, depth) * 0.6);
  float teeth = smoothstep(0.86, 0.9, depth) * smoothstep(0.55, 0.85, open) * smoothstep(0.8, 1.0, M.x);
  inner = mix(inner, vec3(1.0, 0.985, 0.980), teeth);
  col = mix(col, inner * tint, inside);
  float thT = 0.05 * (0.45 + 0.55 * span);
  float lineT = (1.0 - smoothstep(thT - aa, thT + aa, abs(m.y - yT))) * inX;
  float lineB = (1.0 - smoothstep(0.03 - aa, 0.03 + aa, abs(m.y - yB))) * inX * smoothstep(0.05, 0.3, open) * 0.75;
  col = mix(col, vec3(0.640, 0.300, 0.370) * tint, max(lineT, lineB));
}

// 얼굴의 눈, 눈썹, 입, 코, 홍조를 그린다. xyz 는 색, w 는 머리카락 위로 비칠 선(눈썹과 속눈썹)의 양.
vec4 paintFace(vec3 hp, vec3 col, vec3 tint, out vec3 lineCol) {
  lineCol = LASH;
  float front = smoothstep(0.0, 0.03, hp.z);
  float s = uFaceA.y * atan(hp.x, hp.z - uFaceA.x);
  float y = hp.y;
  float aa = max(fwidth(s), fwidth(y)) / uFaceB.x * 0.9;
  float line = 0.0;

  // 홍조
  float side = s < 0.0 ? -1.0 : 1.0;
  vec2 bl = vec2(abs(s) - 0.05, y - (uFaceA.w - 0.031)) / vec2(0.024, 0.0125);
  float blush = exp(-dot(bl, bl) * 1.2) * uFaceFx.x;
  col = mix(col, vec3(0.975, 0.640, 0.700), blush * 0.55 * front);
  float hatch = abs(fract((abs(s) * 0.55 - y) / 0.0058) - 0.5);
  float hm = (1.0 - smoothstep(0.1, 0.1 + aa * 3.0, hatch)) * exp(-dot(bl, bl) * 3.0) * smoothstep(0.3, 1.0, uFaceFx.x);
  col = mix(col, vec3(0.930, 0.520, 0.590), hm * 0.24 * front);

  // 코
  vec2 nz = vec2(s - 0.0015, y - (uFaceB.w - 0.006)) / vec2(0.0042, 0.0024);
  col = mix(col, vec3(0.900, 0.640, 0.640), (1.0 - smoothstep(0.5, 1.1, length(nz))) * 0.7 * front);

  // 입
  vec2 m = vec2(s, y - uFaceB.z) / 0.0155;
  paintMouth(m, uMouth, aa * uFaceB.x / 0.0155, tint, col);

  // 눈과 눈썹
  int k = side > 0.0 ? 1 : 0;
  vec2 e = vec2((abs(s) - uFaceA.z), y - uFaceA.w) / uFaceB.x;
  vec3 eyeCol = col;
  float lash = paintEye(e, side, uEyeP[k], uEyeQ[k], aa, tint, eyeCol);
  col = mix(col, eyeCol, front);
  line = lash * front;

  vec2 b = vec2(abs(s) - uFaceA.z - 0.001, y - uFaceA.w - uFaceB.y) / 0.0215;
  float brow = paintBrow(b, uBrow[k], aa) * front;
  col = mix(col, BROW * tint, brow * 0.92);
  if (brow > line) lineCol = BROW;
  line = max(line, brow);
  return vec4(col, line);
}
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
  float onHead = smoothstep(-0.13, -0.03, hairD.y);
  vec3 hairN = normalize(mix(vec3(hairD.x, 0.0, hairD.z + 0.03), hairD, onHead));
  if (uMat == 2) {
    // 물결마다 명암이 얼룩지지 않게 머리 덩어리의 둥근 면 쪽으로 법선을 눕힌다.
    Ns = normalize(mix(N, hairN, 0.58));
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
    float st = abs(fract(vUV.x * 3.5 + 0.25) - 0.5);
    float aa = fwidth(vUV.x * 3.5);
    float m = 1.0 - smoothstep(0.16 - aa, 0.16 + aa, st);
    base = mix(base, uAlt, m);
    shade = mix(shade, uAlt2, m);
  } else if (uMat == 6) {
    // 리본 끝의 금색 선
    float aa = fwidth(vUV.y);
    float g = band(vUV.y, 0.86, 0.012, aa) * step(inner, 0.5);
    base = mix(base, uAlt, g);
    shade = mix(shade, uAlt * 0.8, g);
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
  col *= mix(0.925, 1.02, smoothstep(0.15, 1.0, wrap));
  col *= mix(vec3(0.955, 0.94, 0.99), vec3(1.0), N.y * 0.5 + 0.5);
  col *= mix(0.84, 1.0, smoothstep(0.0, 0.9, ao));
  // 밝고 어두움이 갈리는 자리의 붉은 기
  col += vec3(0.11, 0.015, 0.03) * uLook.x * lit * (1.0 - lit) * 4.0;

  vec3 H = normalize(L + V);
  float line = 0.0;
  vec3 lineCol = vec3(0.0);

  if (uMat == 1) {
    vec3 tint = mix(shade / max(base, vec3(0.01)), vec3(1.0), lit);
    tint = mix(vec3(1.0), tint, 0.8);
    vec4 f = paintFace(vRest, col, tint, lineCol);
    col = f.rgb;
    line = f.a;
  } else if (uMat == 2) {
    // 머리카락: 머리 위쪽을 두르는 윤기 띠. 가닥마다 높이가 조금씩 어긋난다.
    float strand = sin(vUV.x * 150.0) * 0.5 + sin(vUV.x * 67.0 + 1.3) * 0.5;
    float el = hairD.y / max(length(hairD), 1e-4);
    float facing = smoothstep(0.1, 0.55, dot(hairN, V)) * smoothstep(-0.25, 0.3, dot(hairN, L));
    float c = uHairC.w + strand * 0.05;
    float ring = (1.0 - smoothstep(0.03, 0.07, abs(el - c))) * onHead * facing * smoothstep(0.2, 0.7, lit) * smoothstep(0.3, 0.8, ao);
    col = mix(col, uSpecCol, ring * gloss);
    float under = (1.0 - smoothstep(0.0, 0.2, abs(el - c + 0.16))) * onHead * facing * lit;
    col = mix(col, uSpecCol, under * 0.14);
    // 늘어진 머리의 은은한 결
    vec3 T = normalize(vT);
    float th = dot(normalize(T + N * 0.1), H);
    float soft = pow(sqrt(max(0.0, 1.0 - th * th)), 12.0) * lit * (1.0 - onHead);
    col = mix(col, uSpecCol, soft * 0.16);
    float fine = sin(vUV.x * 520.0 + sin(vUV.y * 9.0) * 1.5);
    col = mix(col, col * 0.9, smoothstep(0.55, 1.0, fine) * 0.45);
    col = mix(col, col * 0.93, smoothstep(0.7, 1.0, abs(strand)) * 0.5);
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
  col = mix(col, col + uRimCol, rim * uLook.y * (1.0 - line));

  if (uMode == 1) {
    if (line < 0.02) discard;
    oCol = vec4(lineCol * 0.62, line * uBrow[0].w);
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

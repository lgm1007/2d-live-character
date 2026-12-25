// 머리와 목, 귀. 머리는 높이마다 단면을 정해 쌓은 곡면이고 눈과 입은 셰이더가 이 면 위에 그린다.
import { TAU, clamp, cross, normalize, smoothstep, sub, table } from '../math.js';
import { ball, grid, sweep } from '../geom.js';
import { B, HEAD_FIT, headFit } from './rig.js';

// 얼굴 그림의 자리. 셰이더와 함께 쓴다.
export const FACE = {
  eyeX: 0.0516, // 눈 가운데의 가로 자리
  eyeY: 1.362,
  eyeR: 0.03, // 눈 너비의 절반(안쪽 끝에서 눈꼬리까지)
  eyeTall: 0.95, // 눈의 세로 배율(새 시트의 정면 눈은 둥글고 크다)
  mouthY: 1.304,
  mouthR: 0.0128, // 입 그림의 단위 길이
  noseY: 1.3326,
};

export const CHIN_Y = 1.2685;
export const CROWN_Y = 1.495;
const HEIGHT = CROWN_Y - CHIN_Y;

// [높이(0 턱 끝 ~ 1 정수리), 옆 너비의 절반, 앞면의 z, 뒷면의 z, 단면의 모난 정도]
// 앞면의 z 는 옆에서 본 얼굴의 윤곽이다. 새 레퍼런스 시트의 옆모습에서 윤곽선을 픽셀로 재어 넣었다:
// 코끝에서 인중까지 11mm, 입까지 19mm, 턱 끝까지 38mm 물러나고, 코끝에서 귀까지는 122mm 다(머리 크기를 줄이기 전 치수).
const SLICES = [
  [0.0, 0.004, 0.064, 0.052, 2.0],
  [0.02, 0.012, 0.0685, 0.044, 2.0],
  [0.053, 0.027, 0.073, 0.031, 2.0],
  [0.089, 0.0425, 0.0785, 0.016, 2.02],
  [0.13, 0.0555, 0.086, -0.002, 2.05],
  [0.171, 0.0645, 0.0935, -0.018, 2.1],
  [0.212, 0.0695, 0.0965, -0.034, 2.14],
  [0.253, 0.073, 0.0955, -0.05, 2.18],
  [0.294, 0.0765, 0.0945, -0.068, 2.2],
  [0.36, 0.085, 0.094, -0.09, 2.24],
  [0.42, 0.091, 0.0945, -0.102, 2.28],
  [0.55, 0.092, 0.098, -0.113, 2.28],
  [0.68, 0.089, 0.1, -0.115, 2.2],
  [0.8, 0.08, 0.091, -0.107, 2.1],
  [0.9, 0.0592, 0.069, -0.087, 2.0],
  [0.96, 0.0393, 0.044, -0.061, 2.0],
  [0.99, 0.0199, 0.02, -0.035, 2.0],
  [1.0, 0.0035, 0.0, -0.012, 2.0],
];

// a: 정면 0 에서 캐릭터의 왼쪽(+X)으로 도는 각, h: 높이 0~1
export function headPoint(a, h) {
  const [w, zf, zb, n] = table(SLICES, h);
  const zc = (zf + zb) / 2;
  const d = (zf - zb) / 2;
  const s = Math.sin(a);
  const c = Math.cos(a);
  // 눈이 놓이는 높이에서는 앞면을 평평하게 해서 정면에서 본 그림이 옆으로 갈수록 찌그러지지 않게 한다.
  // 눈이 놓인 띠는 앞면을 넓고 평평하게 둔다. 둥글게 꺾이는 자리에 눈꼬리가 걸치면 옆에서 눈이 크게 보인다.
  const flat = c > 0 ? 1.0 * smoothstep(0.12, 0.3, h) * (1 - smoothstep(0.52, 0.76, h)) : 0;
  const e = 2 / (n + flat);
  const x = w * Math.sign(s) * Math.abs(s) ** e;
  let z = zc + d * Math.sign(c) * Math.abs(c) ** e;
  const y = CHIN_Y + HEIGHT * h;
  if (c > 0) {
    // 코: 옆에서 보면 작게 솟고 아래쪽이 더 가파르다.
    const dy = y - FACE.noseY;
    // 콧등은 눈높이에서 코끝까지 길게 비스듬히 내려오고, 코끝 아래는 가파르게 꺾인다.
    const fall = dy > 0 ? 0.016 : 0.0042;
    z += 0.012 * Math.exp(-((x / 0.0075) ** 2) - (dy / fall) ** 2) * Math.min(1, c * 3);
  }
  return [x, y, z];
}

export function headNormal(a, h) {
  const e = 0.004;
  const h0 = Math.max(0.002, h - e);
  const h1 = Math.min(0.998, h + e);
  const du = sub(headPoint(a + e, h), headPoint(a - e, h));
  const dv = sub(headPoint(a, h1), headPoint(a, h0));
  return normalize(cross(du, dv));
}

// 머리 겉에서 off 만큼 떨어진 점
export function headSurface(a, h, off) {
  const p = headPoint(a, h);
  const n = headNormal(a, h);
  return [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off];
}

// 얼굴 그림의 가로 좌표. 얼굴 면을 따라 잰 거리와 정면에서 본 가로 자리를 반씩 섞는다.
function faceU(a, h, p) {
  const b = a > Math.PI ? a - TAU : a;
  const steps = 20;
  let arc = 0;
  let prev = headPoint(0, h);
  for (let i = 1; i <= steps; i += 1) {
    const q = headPoint((b * i) / steps, h);
    arc += Math.hypot(q[0] - prev[0], q[2] - prev[2]);
    prev = q;
  }
  return lerpU(Math.sign(b) * arc, p[0]);
}

const lerpU = (arc, x) => arc * 0.5 + x * 0.5;

export function buildHead(parts) {
  const skin = [B.head, 1];
  const face = parts.face;
  // 그림의 좌표(uv)는 처음 크기로 굽고, 자리만 원화의 비율로 옮긴다.
  face.warp = headFit;
  const g = grid(face, 72, 52, (u, v) => {
    const a = u * TAU;
    const h = 0.5 - 0.5 * Math.cos(Math.PI * v);
    const p = headPoint(a, h);
    return { p, skin, prm: [0.8, 1, 0, 0], uv: [faceU(a, h, p), p[1]] };
  }, { closeU: true, capV0: true, capV1: true });
  // 얼굴의 명암이 지저분해지지 않게 법선을 둥근 쪽으로 눕힌다. 턱 아래는 그대로 둔다.
  face.warp = null;
  const end = face.count;
  const mid = headFit([0, 1.378, -0.012]);
  for (let i = g.v0; i < end; i += 1) {
    const p = face.point(i);
    const n = face.normal(i);
    const round = normalize([p[0], (p[1] - mid[1]) * 0.8, p[2] - mid[2]]);
    const k = 0.62 * Math.min(1, Math.max(0, (n[1] + 0.75) / 0.5));
    const m = normalize([n[0] + (round[0] - n[0]) * k, n[1] + (round[1] - n[1]) * k, n[2] + (round[2] - n[2]) * k]);
    face.nrm[i * 3] = m[0];
    face.nrm[i * 3 + 1] = m[1];
    face.nrm[i * 3 + 2] = m[2];
  }

  // 목
  sweep(parts.skin, {
    nu: 18,
    nv: 9,
    path: (t) => [0, 1.2 + t * 0.108, -0.0145 + t * 0.011],
    hint: [0, 0, 1],
    section: (t, a) => {
      const r = 0.0188 + 0.0035 * (1 - t) ** 3 + 0.0015 * t * t;
      return [Math.cos(a) * r * 0.96, Math.sin(a) * r];
    },
    skin: (t, p) => {
      const y = p[1];
      if (y < 1.228) {
        const k = clamp((y - 1.2) / 0.028, 0, 1);
        return [B.chest, 1 - k, B.neck, k];
      }
      const k = clamp((y - 1.245) / 0.045, 0, 1);
      return [B.neck, 1 - k, B.head, k];
    },
    prm: () => [0.8, 1, 0, 0],
  });

  // 귀
  for (const s of [1, -1]) {
    const yaw = 0.42 * s;
    const basis = [
      [Math.cos(yaw), 0, -Math.sin(yaw)],
      [0, 1, 0],
      [Math.sin(yaw), 0, Math.cos(yaw)],
    ];
    const k = HEAD_FIT.scale;
    ball(parts.skin, headFit([0.0885 * s, 1.352, -0.016]), [0.0068 * k, 0.0195 * k, 0.013 * k], { nu: 14, nv: 10, skin, basis, prm: [0.7, 0.92, 0, 0] });
  }
}

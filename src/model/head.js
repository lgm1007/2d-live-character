// 머리와 목, 귀. 머리는 높이마다 단면을 정해 쌓은 곡면이고 눈과 입은 셰이더가 이 면 위에 그린다.
import { DEG, TAU, clamp, cross, normalize, smoothstep, sub, table } from '../math.js';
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

// [높이(0 턱 끝 ~ 1 정수리), 옆 너비의 절반, (쓰지 않음: 앞면의 z 는 아래 FRONT 표에 있다), 뒷면의 z, 단면의 모난 정도]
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

// 얼굴 앞면의 가운데 선(코를 뺀 면)의 z. 새 레퍼런스 시트의 옆모습에서 윤곽선을 줄마다 읽어 넣었다.
// 코끝을 0 으로 두면 인중 10mm, 입 18mm, 아랫입술 밑 27mm, 턱 끝 41mm 물러난다(머리 크기를 줄이기 전 치수).
const FRONT = [
  [0.0, 0.064],
  [0.0366, 0.0686],
  [0.0728, 0.0722],
  [0.1095, 0.0779],
  [0.1276, 0.0826],
  [0.146, 0.0863],
  [0.164, 0.0898],
  [0.183, 0.0929],
  [0.201, 0.0945],
  [0.219, 0.0945],
  [0.239, 0.0935],
  [0.283, 0.0918],
  [0.33, 0.0912],
  [0.413, 0.0913],
  [0.55, 0.097],
  [0.68, 0.1],
  [0.8, 0.091],
  [0.9, 0.069],
  [0.96, 0.044],
  [0.99, 0.02],
  [1.0, 0.0],
];

// 눈이 놓인 띠에서는 앞면의 모서리를 모나게 해서 눈꼬리가 옆면으로 넘어가지 않게 한다.
const eyeBand = (h) => smoothstep(0.12, 0.3, h) * (1 - smoothstep(0.52, 0.76, h));
const CORNER = 2.6;
// 얼굴은 가운데 선에서 양옆으로 비스듬히 물러난다(위에서 보면 뾰족한 꼴). 눈썹 위로는 둥글다.
const taper = (h) => 0.25 * (1 - smoothstep(0.5, 0.66, h));
// 눈은 콧등보다 한 단 들어간 자리에 놓인다. 시트의 옆모습에서 눈은 코끝보다 48mm 뒤에 있다.
const socket = (h) => 0.25 * smoothstep(0.24, 0.33, h) * (1 - smoothstep(0.52, 0.62, h));

// 코. 옆에서 보면 끝이 뾰족한 세모꼴이다(시트에서 잰 높이: 끝 13mm, 위로 14mm, 아래로 15mm 지점에서 0).
const NOSE = { high: 0.013, up: 0.0135, down: 0.0145, wide: 0.0062 };
function nose(x, y) {
  const dy = y - FACE.noseY;
  const u = dy >= 0 ? dy / NOSE.up : -dy / NOSE.down;
  if (u > 1.3) return 0;
  // 끝은 둥글게 깎고 양쪽은 거의 곧게 내려와 얼굴 면에 부드럽게 붙는다.
  const tri = Math.max(0, 1.1 - Math.sqrt(u * u + 0.01));
  const rise = ((tri * tri) / (tri + 0.1)) * 1.1;
  // 콧등은 좁고 코 밑은 넓다.
  const wide = NOSE.wide * (dy >= 0 ? 1 - 0.3 * Math.min(1, u) : 1 + 0.5 * Math.min(1, u));
  return NOSE.high * rise * Math.exp(-((x / wide) ** 2));
}

// 앞면에서 가로 자리의 비율 t(0 가운데 ~ 1 옆)를 각으로 바꾼다.
export function frontAngle(t, h) {
  const n = table(SLICES, h)[3];
  const e = 2 / (n + eyeBand(h));
  return Math.asin(Math.min(1, t ** (1 / e)));
}

// a: 정면 0 에서 캐릭터의 왼쪽(+X)으로 도는 각, h: 높이 0~1
export function headPoint(a, h) {
  const [w, , zb, n] = table(SLICES, h);
  const zf = table(FRONT, h)[0];
  const zc = (zf + zb) / 2;
  const d = (zf - zb) / 2;
  const s = Math.sin(a);
  const c = Math.cos(a);
  const y = CHIN_Y + HEIGHT * h;
  if (c <= 0) {
    const e = 2 / n;
    return [w * Math.sign(s) * Math.abs(s) ** e, y, zc - d * Math.abs(c) ** e];
  }
  // 앞면: 가로 자리는 예전과 같게 두고(정면에서 본 모습이 그대로다) 깊이만 따로 정한다.
  const m = n + eyeBand(h);
  const t = Math.abs(s) ** (2 / m);
  const x = w * Math.sign(s) * t;
  const mc = n + CORNER * eyeBand(h);
  const round = (1 - Math.min(1, t ** mc)) ** (1 / mc);
  const ramp = Math.sqrt(t * t + 0.01) - 0.1;
  const step = smoothstep(0.03, 0.24, t);
  const z = zc + d * round * (1 - taper(h) * ramp - socket(h) * step) + nose(x, y);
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

// 얼굴 그림의 가로 좌표. 눈이 놓이는 앞면에서는 정면에서 본 가로 자리를 그대로 쓰고(깊이를 바꿔도 정면 모습이 같다),
// 옆으로 넘어가는 곳부터는 면을 따라 잰 거리를 반 섞는다.
const U_FLAT = 0.92;
function faceU(a, h, p) {
  const b = a > Math.PI ? a - TAU : a;
  const w = table(SLICES, h)[0];
  const x0 = w * U_FLAT;
  if (Math.abs(p[0]) <= x0 && Math.cos(b) > 0) return p[0];
  const a0 = frontAngle(U_FLAT, h);
  const steps = 16;
  let arc = 0;
  let prev = headPoint(a0, h);
  for (let i = 1; i <= steps; i += 1) {
    const q = headPoint(a0 + ((Math.abs(b) - a0) * i) / steps, h);
    arc += Math.hypot(q[0] - prev[0], q[2] - prev[2]);
    prev = q;
  }
  return Math.sign(b) * (0.5 * Math.abs(p[0]) + 0.5 * (x0 + arc));
}

export function buildHead(parts) {
  const skin = [B.head, 1];
  const face = parts.face;
  // 그림의 좌표(uv)는 처음 크기로 굽고, 자리만 원화의 비율로 옮긴다.
  face.warp = headFit;
  // 면의 짜임: 코와 입이 놓이는 가운데는 세로줄을 2mm 안팎으로 촘촘히 두고, 옆과 뒤는 각으로 고르게 나눈다.
  // 가로줄은 턱에서 눈썹까지 2.5mm, 그 위는 머리카락에 덮이므로 성기게 둔다.
  const COLS = [];
  const INNER = [0.07, 0.14, 0.22, 0.31, 0.41, 0.52, 0.64, 0.77, 0.89];
  const FIRST = 7.5 * DEG;
  COLS.push({ a: 0 });
  for (const f of INNER) COLS.push({ f, side: 1 });
  for (let a = 7.5; a <= 90.01; a += 3.75) COLS.push({ a: a * DEG });
  for (let a = 95; a <= 265.01; a += 5) COLS.push({ a: a * DEG });
  for (let a = 270; a <= 352.51; a += 3.75) COLS.push({ a: a * DEG });
  for (const f of [...INNER].reverse()) COLS.push({ f, side: -1 });
  const ROWS = [0, 0.004, 0.012, 0.022];
  for (let h = 0.033; h < 0.34; h += 0.011) ROWS.push(h);
  for (let h = 0.34; h < 0.5; h += 0.016) ROWS.push(h);
  for (let h = 0.5; h < 0.9; h += 0.0333) ROWS.push(h);
  ROWS.push(0.9, 0.93, 0.96, 0.98, 0.993, 1);
  const colAngle = (i, h) => {
    const col = COLS[i % COLS.length];
    if (col.a !== undefined) return i === COLS.length ? TAU : col.a;
    // 가운데 줄들은 첫 각도 줄까지의 가로 거리를 비율로 나눈다.
    const n = table(SLICES, h)[3];
    const first = Math.sin(FIRST) ** (2 / (n + eyeBand(h)));
    const a = frontAngle(first * col.f, h);
    return col.side > 0 ? a : TAU - a;
  };
  const g = grid(face, COLS.length, ROWS.length - 1, (u, v, i, j) => {
    const h = ROWS[j];
    const a = colAngle(i, h);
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

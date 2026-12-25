// 몸통(블라우스), 허리띠, 소매, 손, 다리, 양말, 구두. 좌우가 같은 것은 왼쪽만 만들어 뒤집어 붙인다.
import { TAU, add, clamp, cross, lerp, normalize, scale, smoothstep, spline, sub, table } from '../math.js';
import { Mesh, ball, frill, grid, merge, mirrorInto, sweep } from '../geom.js';
import { ARM_DIR, B, FOREARM, MIRROR, PALM_N, SHOULDER, UPPER_ARM, WRIST, chainByName, stance } from './rig.js';

const sgnPow = (v, e) => Math.sign(v) * Math.abs(v) ** e;

// 왼쪽을 만드는 함수 build(tmp) 의 결과를 좌우 모두에 넣는다.
export function bothSides(parts, build) {
  const tmp = {};
  for (const k of Object.keys(parts)) tmp[k] = new Mesh();
  build(tmp);
  for (const k of Object.keys(tmp)) {
    if (!tmp[k].count) continue;
    merge(parts[k], tmp[k]);
    mirrorInto(parts[k], tmp[k], MIRROR);
  }
}

/* ---------- 몸통 ---------- */

// [높이, 옆 너비의 절반, 앞면의 z, 뒷면의 z, 단면의 모난 정도]
const TORSO = [
  [0.975, 0.0665, 0.052, -0.046, 2.3],
  [1.03, 0.0685, 0.054, -0.047, 2.3],
  [1.065, 0.0725, 0.0605, -0.0485, 2.3],
  [1.105, 0.08, 0.0705, -0.05, 2.3],
  [1.146, 0.0852, 0.0742, -0.0512, 2.35],
  [1.175, 0.0888, 0.0675, -0.052, 2.4],
  [1.2, 0.09, 0.0555, -0.0505, 2.4],
  [1.218, 0.082, 0.044, -0.0455, 2.3],
  [1.232, 0.058, 0.0345, -0.0385, 2.2],
  [1.243, 0.037, 0.0275, -0.0345, 2.1],
  [1.254, 0.0255, 0.0225, -0.0315, 2.0],
];

// a: 정면 0 에서 캐릭터의 왼쪽으로 도는 각
export function torsoPoint(a, y, grow = 0) {
  const [w, zf, zb, n] = table(TORSO, y);
  const zc = (zf + zb) / 2;
  const d = (zf - zb) / 2 + grow;
  const e = 2 / n;
  return [(w + grow) * sgnPow(Math.sin(a), e), y, zc + d * sgnPow(Math.cos(a), e)];
}

// 몸통 앞면에서 가로 자리 x 인 점. lift 만큼 앞으로 띄운다.
export function torsoFront(x, y, lift = 0) {
  const [w, zf, zb, n] = table(TORSO, y);
  const zc = (zf + zb) / 2;
  const d = (zf - zb) / 2;
  const e = 2 / n;
  const s = clamp(Math.abs(x) / w, 0, 0.995) ** (1 / e);
  return [x, y, zc + d * Math.sqrt(1 - s * s) ** e + lift];
}

export function torsoFrontNormal(x, y) {
  const e = 0.004;
  const du = sub(torsoFront(x + e, y), torsoFront(x - e, y));
  const dv = sub(torsoFront(x, y + e), torsoFront(x, y - e));
  return normalize(cross(du, dv));
}

const torsoSkin = (p) => {
  const k = smoothstep(1.04, 1.12, p[1]);
  const sh = smoothstep(0.05, 0.09, Math.abs(p[0])) * smoothstep(1.165, 1.205, p[1]) * 0.55;
  const side = p[0] > 0 ? B.shoulderL : B.shoulderR;
  const hip = 1 - smoothstep(0.945, 1.0, p[1]);
  return [B.hips, hip * 0.6, B.spine, (1 - k) * (1 - hip * 0.6), B.chest, k * (1 - sh), side, k * sh];
};

function buildTorso(parts) {
  // 블라우스
  grid(parts.white, 56, 30, (u, v) => {
    const y = lerp(1.02, 1.254, v);
    const p = torsoPoint(u * TAU, y);
    return { p, skin: torsoSkin(p) };
  }, { closeU: true, capV1: true });

  // 허리띠
  grid(parts.belt, 56, 6, (u, v) => {
    const y = lerp(0.98, 1.044, v);
    const bulge = 0.0045 + 0.0012 * Math.sin(v * Math.PI);
    const p = torsoPoint(u * TAU, y, bulge);
    return { p, skin: torsoSkin(p), uv: [u, v] };
  }, { closeU: true, capV0: true, capV1: true });

  // 치마 속의 속바지
  const PELVIS = [
    [0.79, 0.05, 0.034, -0.04, 2.2],
    [0.815, 0.082, 0.056, -0.062, 2.3],
    [0.86, 0.09, 0.064, -0.068, 2.3],
    [0.92, 0.084, 0.063, -0.06, 2.3],
    [0.99, 0.067, 0.053, -0.046, 2.3],
  ];
  grid(parts.white, 40, 12, (u, v) => {
    const y = lerp(0.79, 0.99, v);
    const [w, zf, zb, n] = table(PELVIS, y);
    const e = 2 / n;
    const a = u * TAU;
    const p = [w * sgnPow(Math.sin(a), e), y, (zf + zb) / 2 + ((zf - zb) / 2) * sgnPow(Math.cos(a), e)];
    return { p, skin: [B.hips, 1], prm: [0.8, 0.5, 0, 0] };
  }, { closeU: true, capV0: true });
}

/* ---------- 팔 ---------- */

const armAt = (d) => add(SHOULDER, scale(ARM_DIR, d));
const HAND_Z = [0, 0, 1];
// 손의 자리: d 손끝 쪽, w 엄지 쪽(앞), n 손바닥 쪽
const handAt = (d, w, n) => [WRIST[0] + ARM_DIR[0] * d + PALM_N[0] * n, WRIST[1] + ARM_DIR[1] * d + PALM_N[1] * n, WRIST[2] + w];

const UPPER_SLEEVE = [
  [-0.016, 0.026],
  [0.006, 0.043],
  [0.04, 0.0545],
  [0.085, 0.058],
  [0.125, 0.0545],
  [0.152, 0.045],
  [0.168, 0.0365],
  [0.178, 0.0335],
];
const LOWER_SLEEVE = [
  [0.172, 0.0325],
  [0.19, 0.037],
  [0.225, 0.0435],
  [0.27, 0.048],
  [0.305, 0.0475],
  [0.328, 0.039],
  [0.342, 0.027],
  [0.352, 0.0225],
];

function armSkin(d) {
  const sh = 1 - smoothstep(-0.016, 0.045, d);
  const el = smoothstep(UPPER_ARM - 0.035, UPPER_ARM + 0.03, d);
  return [B.chest, sh * 0.55, B.shoulderL, sh * 0.45, B.upperArmL, (1 - sh) * (1 - el), B.lowerArmL, (1 - sh) * el];
}

function buildArm(parts) {
  const white = parts.white;
  // 부푼 윗소매
  sweep(white, {
    nu: 22,
    nv: 20,
    path: (t) => armAt(lerp(-0.016, 0.178, t)),
    hint: HAND_Z,
    section: (t, a) => {
      const d = lerp(-0.016, 0.178, t);
      const fold = 1 + 0.04 * Math.sin(a * 7 + 1) * smoothstep(0.09, 0.165, d) + 0.02 * Math.sin(a * 5) * (1 - smoothstep(0, 0.06, d));
      const r = table(UPPER_SLEEVE, d)[0] * fold;
      return [Math.cos(a) * r * 0.93, Math.sin(a) * r];
    },
    skin: (t) => armSkin(lerp(-0.016, 0.178, t)),
    prm: () => [1, 1, 0, 1], // 넷째 값: 셰이더가 주름선을 그린다
    capStart: true,
    capEnd: true,
  });
  // 아랫소매
  sweep(white, {
    nu: 22,
    nv: 20,
    path: (t) => armAt(lerp(0.172, 0.352, t)),
    hint: HAND_Z,
    section: (t, a) => {
      const d = lerp(0.172, 0.352, t);
      const fold = 1 + 0.045 * Math.sin(a * 8 + 2) * smoothstep(0.27, 0.335, d) + 0.03 * Math.sin(a * 6) * (1 - smoothstep(0.18, 0.22, d));
      const r = table(LOWER_SLEEVE, d)[0] * fold;
      // 아래로 처지는 소매의 무게
      return [Math.cos(a) * r * 0.94, Math.sin(a) * r + 0.004 * Math.sin((t * 0.9 + 0.05) * Math.PI)];
    },
    skin: (t) => armSkin(lerp(0.172, 0.352, t)),
    prm: () => [1, 1, 0, 1],
    capStart: true,
    capEnd: true,
  });
  // 팔꿈치와 손목의 띠
  for (const [d0, d1, r] of [[0.166, 0.182, 0.0345], [0.343, 0.356, 0.0238]]) {
    sweep(white, {
      nu: 18,
      nv: 3,
      path: (t) => armAt(lerp(d0, d1, t)),
      hint: HAND_Z,
      section: (t, a) => [Math.cos(a) * (r + 0.0015 * Math.sin(t * Math.PI)), Math.sin(a) * (r + 0.0015 * Math.sin(t * Math.PI))],
      skin: (t) => armSkin(lerp(d0, d1, t)),
      capStart: true,
      capEnd: true,
    });
  }
  // 띠 아래로 퍼지는 주름
  const ring = (d0, r0, chainName, baseBone, width, waves, flare) => {
    const c = chainByName(chainName);
    const center = armAt(d0);
    const N = HAND_Z;
    const Bv = cross(ARM_DIR, N);
    frill(parts.white, {
      nt: waves * 5,
      ns: 3,
      closed: true,
      width,
      waves,
      amp: 0.0052,
      amp2: 0.002,
      curve: (u) => {
        const a = u * TAU;
        const radial = [N[0] * Math.cos(a) + Bv[0] * Math.sin(a), N[1] * Math.cos(a) + Bv[1] * Math.sin(a), N[2] * Math.cos(a) + Bv[2] * Math.sin(a)];
        return {
          p: add(center, scale(radial, r0)),
          n: radial,
          d: normalize(add(scale(ARM_DIR, 1 - flare), scale(radial, flare))),
          t: [-N[0] * Math.sin(a) + Bv[0] * Math.cos(a), -N[1] * Math.sin(a) + Bv[1] * Math.cos(a), -N[2] * Math.sin(a) + Bv[2] * Math.cos(a)],
        };
      },
      skin: (u, v) => [baseBone, 1 - v * 0.85, c.joints[0], v * 0.85],
      prm: () => [0.8, 1, 0, 0],
    });
  };
  ring(0.176, 0.0335, 'elbowFrillL_', B.upperArmL, 0.03, 9, 0.42);
  ring(0.35, 0.0228, 'cuffFrillL_', B.lowerArmL, 0.03, 10, 0.55);

  /* ----- 손 ----- */
  const skin = parts.skin;
  const hand = [B.handL, 1];
  const PALM_W = [[-0.012, 0.0112], [0.006, 0.0128], [0.022, 0.0172], [0.04, 0.0195], [0.05, 0.0182]];
  const PALM_T = [[-0.012, 0.0102], [0.01, 0.0098], [0.035, 0.0086], [0.05, 0.0068]];
  sweep(skin, {
    nu: 14,
    nv: 10,
    path: (t) => handAt(lerp(-0.012, 0.05, t), 0, 0),
    hint: PALM_N,
    section: (t, a) => {
      const d = lerp(-0.012, 0.05, t);
      return [sgnPow(Math.cos(a), 0.8) * table(PALM_T, d)[0], sgnPow(Math.sin(a), 0.8) * table(PALM_W, d)[0]];
    },
    skin: () => hand,
    prm: () => [0.75, 1, 0, 0],
    capStart: true,
    capEnd: true,
  });
  // 손가락: [엄지 쪽 자리, 시작, 길이, 굵기, 뼈 이름]
  const fingers = [
    [0.0138, 0.044, 0.034, 0.0048, 'index'],
    [0.0046, 0.047, 0.038, 0.0049, 'fingers'],
    [-0.0046, 0.045, 0.035, 0.0047, 'fingers'],
    [-0.0132, 0.04, 0.028, 0.0042, 'fingers'],
  ];
  for (const [w, d0, len, r, name] of fingers) {
    const b1 = B[`${name}1L`];
    const b2 = B[`${name}2L`];
    sweep(skin, {
      nu: 8,
      nv: 9,
      path: (t) => handAt(d0 - 0.004 + (len + 0.004) * t, w * (1 + 0.12 * t), 0.006 * t * t),
      hint: PALM_N,
      section: (t, a) => {
        const k = t > 0.82 ? Math.sqrt(Math.max(0.05, 1 - ((t - 0.82) / 0.2) ** 2)) : 1;
        const rr = r * (1 - 0.16 * t) * k;
        return [Math.cos(a) * rr * 0.92, Math.sin(a) * rr];
      },
      skin: (t, p) => {
        const d = (p[1] - WRIST[1]) / ARM_DIR[1];
        const kb = smoothstep(0.04, 0.05, d);
        const k = smoothstep(0.056, 0.067, d);
        return [B.handL, 1 - kb, b1, kb * (1 - k), b2, kb * k];
      },
      prm: () => [0.6, 1, 0, 0],
      capStart: true,
      capEnd: true,
    });
  }
  // 엄지
  const thumbDir = normalize([ARM_DIR[0] * 0.66 + PALM_N[0] * 0.3, ARM_DIR[1] * 0.66 + PALM_N[1] * 0.3, 0.68]);
  const thumbBase = handAt(0.012, 0.011, 0.003);
  sweep(skin, {
    nu: 8,
    nv: 8,
    path: (t) => add(thumbBase, scale(thumbDir, 0.033 * t)),
    hint: PALM_N,
    section: (t, a) => {
      const k = t > 0.8 ? Math.sqrt(Math.max(0.05, 1 - ((t - 0.8) / 0.22) ** 2)) : 1;
      const rr = lerp(0.0066, 0.0048, t) * k;
      return [Math.cos(a) * rr, Math.sin(a) * rr];
    },
    skin: (t) => [B.handL, 1 - smoothstep(0.05, 0.4, t), B.thumbL, smoothstep(0.05, 0.4, t)],
    prm: () => [0.6, 1, 0, 0],
    capStart: true,
    capEnd: true,
  });
}

/* ---------- 다리 ---------- */

// [높이, 가운데 x, 가운데 z, 옆 반지름, 앞뒤 반지름]
const LEG = [
  [0.875, 0.054, 0.0, 0.052, 0.058],
  [0.8, 0.0535, 0.001, 0.0535, 0.059],
  [0.7, 0.052, 0.002, 0.051, 0.0555],
  [0.6, 0.0505, 0.003, 0.0445, 0.048],
  [0.5, 0.05, 0.005, 0.0378, 0.041],
  [0.455, 0.0495, 0.0065, 0.0345, 0.038],
  [0.41, 0.0492, 0.003, 0.0352, 0.039],
  [0.35, 0.0488, -0.004, 0.0372, 0.0415],
  [0.3, 0.0484, -0.008, 0.0328, 0.0362],
  [0.22, 0.048, -0.012, 0.024, 0.0265],
  [0.15, 0.0477, -0.015, 0.0197, 0.022],
  [0.1, 0.0475, -0.016, 0.0186, 0.0216],
  [0.05, 0.0475, -0.016, 0.019, 0.022],
].reverse();

const legSkin = (y) => {
  const knee = 1 - smoothstep(0.415, 0.495, y);
  const ankle = 1 - smoothstep(0.08, 0.125, y);
  return [B.upperLegL, 1 - knee, B.lowerLegL, knee * (1 - ankle), B.footL, knee * ankle];
};

// 구두의 단면: [z, 너비의 절반, 바닥 높이, 윗면 높이]
const SHOE = [
  [-0.061, 0.008, 0.05, 0.078],
  [-0.053, 0.019, 0.046, 0.09],
  [-0.036, 0.0255, 0.043, 0.092],
  [-0.012, 0.0275, 0.036, 0.074],
  [0.012, 0.029, 0.02, 0.058],
  [0.04, 0.0315, 0.005, 0.05],
  [0.065, 0.0335, 0.0, 0.052],
  [0.092, 0.0335, 0.0, 0.05],
  [0.112, 0.029, 0.001, 0.042],
  [0.124, 0.02, 0.004, 0.032],
  [0.131, 0.008, 0.009, 0.024],
];
const footX = (z) => 0.0475 + (z + 0.016) * 0.07;

function buildLeg(parts) {
  const legPath = (y) => {
    const r = table(LEG, y);
    return { c: [r[0], y, r[1]], rx: r[2], rz: r[3] };
  };
  // 맨다리
  sweep(parts.skin, {
    nu: 22,
    nv: 40,
    path: (t) => legPath(lerp(0.875, 0.19, t)).c,
    hint: HAND_Z,
    section: (t, a) => {
      const s = legPath(lerp(0.875, 0.19, t));
      return [Math.cos(a) * s.rz, Math.sin(a) * s.rx];
    },
    skin: (t) => legSkin(lerp(0.875, 0.19, t)),
    prm: (t) => [0.9, lerp(0.55, 1, smoothstep(0.02, 0.14, t)), 0, 0],
    capStart: true,
    capEnd: true,
  });
  // 양말
  sweep(parts.white, {
    nu: 18,
    nv: 12,
    path: (t) => legPath(lerp(0.214, 0.055, t)).c,
    hint: HAND_Z,
    section: (t, a) => {
      const s = legPath(lerp(0.214, 0.055, t));
      return [Math.cos(a) * (s.rz + 0.0024), Math.sin(a) * (s.rx + 0.0024)];
    },
    skin: (t) => legSkin(lerp(0.214, 0.055, t)),
    capStart: true,
    capEnd: true,
  });
  // 양말 위의 주름 두 겹
  for (const [y, width, waves, flare] of [[0.216, 0.024, 9, 0.72], [0.23, 0.017, 8, 0.9]]) {
    const s = legPath(y);
    frill(parts.white, {
      nt: waves * 5,
      ns: 3,
      closed: true,
      width,
      waves,
      amp: 0.0045,
      amp2: 0.002,
      phase: y * 40,
      curve: (u) => {
        const a = u * TAU;
        const radial = normalize([-Math.sin(a) * s.rz, 0, Math.cos(a) * s.rx]);
        return {
          p: [s.c[0] - Math.sin(a) * (s.rx + 0.002), y, s.c[2] + Math.cos(a) * (s.rz + 0.002)],
          n: radial,
          d: normalize([radial[0] * flare, -(1 - flare) - 0.25, radial[2] * flare]),
          t: [-Math.cos(a), 0, -Math.sin(a)],
        };
      },
      skin: () => [B.lowerLegL, 1],
      prm: () => [0.8, 1, 0, 0],
    });
  }
  // 구두 안의 발등
  const foot = [B.footL, 1];
  const instep = [[0.0475, 0.1, -0.016], [0.0484, 0.078, 0.004], [0.0496, 0.056, 0.03], [0.0508, 0.04, 0.06]];
  sweep(parts.white, {
    nu: 14,
    nv: 10,
    path: (t) => spline(instep, t),
    hint: [0, 0.6, 0.8],
    section: (t, a) => {
      const r = lerp(0.0215, 0.0245, Math.sin(t * Math.PI)) * (1 - 0.45 * smoothstep(0.7, 1, t));
      return [Math.cos(a) * r * 0.86, Math.sin(a) * r];
    },
    skin: () => foot,
    capStart: true,
    capEnd: true,
  });
  // 구두
  const shoe = parts.shoe;
  sweep(shoe, {
    nu: 22,
    nv: 26,
    path: (t) => {
      const z = lerp(-0.061, 0.131, t);
      const [, yb, yt] = table(SHOE, z);
      return [footX(z), (yb + yt) / 2, z];
    },
    hint: [0, 1, 0],
    section: (t, a) => {
      const z = lerp(-0.061, 0.131, t);
      const [hw, yb, yt] = table(SHOE, z);
      return [sgnPow(Math.cos(a), 0.6) * (yt - yb) / 2, sgnPow(Math.sin(a), 0.6) * hw];
    },
    skin: () => foot,
    capStart: true,
    capEnd: true,
  });
  // 굽
  sweep(shoe, {
    nu: 16,
    nv: 5,
    path: (t) => [footX(-0.036), lerp(0.05, 0.0, t), lerp(-0.034, -0.037, t)],
    hint: HAND_Z,
    section: (t, a) => [sgnPow(Math.cos(a), 0.5) * lerp(0.0225, 0.018, t), sgnPow(Math.sin(a), 0.5) * lerp(0.0235, 0.0195, t)],
    skin: () => foot,
    capStart: true,
    capEnd: true,
  });
  // 발등을 가로지르는 끈
  const x0 = footX(0.008);
  const strap = [[x0 + 0.0305, 0.046, -0.002], [x0 + 0.027, 0.072, 0.006], [x0 + 0.014, 0.088, 0.012], [x0, 0.093, 0.014], [x0 - 0.014, 0.088, 0.012], [x0 - 0.027, 0.072, 0.006], [x0 - 0.0305, 0.046, -0.002]];
  sweep(shoe, {
    nu: 8,
    nv: 18,
    path: (t) => spline(strap, t),
    hint: (t, p) => [p[0] - x0, p[1] - 0.05, 0.02],
    section: (t, a) => [Math.cos(a) * 0.0028, Math.sin(a) * 0.0068],
    skin: () => foot,
    capStart: true,
    capEnd: true,
  });
  // 끈 바깥쪽의 작은 리본과 금색 장식
  const bc = [x0 + 0.021, 0.083, 0.014];
  for (const s of [1, -1]) {
    ball(shoe, [bc[0] + 0.0105 * s * 0.6, bc[1] + 0.004 - 0.006 * s, bc[2] + 0.004 + 0.007 * s], [0.0055, 0.0085, 0.0105], {
      nu: 10, nv: 6, skin: foot, prm: [0.7, 1, 0, 0],
      basis: [normalize([0.8, 0.6, 0]), normalize([-0.6, 0.8, 0]), [0, 0, 1]],
    });
  }
  ball(parts.gold, [bc[0] + 0.004, bc[1] + 0.004, bc[2] + 0.004], [0.0042, 0.0042, 0.0042], { nu: 10, nv: 6, skin: foot });
}

export function buildBody(parts) {
  buildTorso(parts);
  bothSides(parts, (tmp) => {
    buildArm(tmp);
    // 다리는 모아 선 치수로 만들고 넣을 때 벌린 자리로 옮긴다.
    for (const m of Object.values(tmp)) m.warp = (p) => [p[0] + stance(p[1]), p[1], p[2]];
    buildLeg(tmp);
    for (const m of Object.values(tmp)) m.warp = null;
  });
}

export { armAt, handAt, FOREARM };

// 머리카락. 두피를 덮는 면 위에 끝이 가늘어지는 묶음을 여러 겹 얹는다. 긴 묶음은 스프링 사슬을 따라 움직인다.
import { DEG, TAU, clamp, cross, lerp, mix3, normalize, orthogonal, rng, smoothstep, spline, sub } from '../math.js';
import { grid, sweep } from '../geom.js';
import { B, BACK_ANGLES, backPoint, chainByName } from './rig.js';
import { headSurface } from './head.js';

const hs = (aDeg, h, off) => headSurface(aDeg * DEG, h, off);

// 머리 위에서는 머리 바깥쪽, 아래로 늘어진 곳에서는 몸통 바깥쪽을 겉면으로 삼는다.
function outward(p) {
  const k = smoothstep(1.27, 1.34, p[1]);
  const sph = normalize([p[0], p[1] - 1.385, p[2] + 0.01]);
  const cyl = normalize([p[0], 0, p[2] + 0.03]);
  return normalize(mix3(cyl, sph, k));
}

// 사슬의 마디 높이로 뼈 무게를 정한다. 첫 마디 위쪽은 머리를 따른다.
function chainWeights(chain, y, share = 1) {
  const ys = chain.points.map((p) => p[1]);
  const n = chain.joints.length;
  let s = -1; // 첫 마디에서 0, 다음 마디마다 1 씩 커진다.
  if (y >= ys[0]) s = -(y - ys[0]) / (ys[0] - ys[1]);
  else {
    for (let k = 0; k < n; k += 1) {
      if (y >= ys[k + 1] || k === n - 1) {
        s = k + (ys[k] - y) / (ys[k] - ys[k + 1]);
        break;
      }
    }
  }
  const edge = (c) => smoothstep(c - 0.4, c + 0.4, s);
  const out = [B.head, (1 - edge(0)) * share];
  for (let k = 0; k < n; k += 1) {
    const w = edge(k) - (k < n - 1 ? edge(k + 1) : 0);
    out.push(chain.joints[k], w * share);
  }
  return out;
}

// 뒷머리: 각도가 가까운 두 사슬을 섞는다.
function backSkin(angleDeg) {
  let a = ((angleDeg % 360) + 360) % 360;
  a = clamp(a, BACK_ANGLES[0], BACK_ANGLES[BACK_ANGLES.length - 1]);
  let i = 0;
  while (i < BACK_ANGLES.length - 2 && a > BACK_ANGLES[i + 1]) i += 1;
  const k = (a - BACK_ANGLES[i]) / (BACK_ANGLES[i + 1] - BACK_ANGLES[i]);
  const c0 = chainByName(`back${i}_`);
  const c1 = chainByName(`back${i + 1}_`);
  return (p) => {
    const w0 = chainWeights(c0, p[1], 1 - k);
    const w1 = chainWeights(c1, p[1], k);
    return [B.head, w0[1] + w1[1], ...w0.slice(2), ...w1.slice(2)];
  };
}

const singleSkin = (name) => {
  const c = chainByName(name);
  return (p) => chainWeights(c, p[1]);
};

let seedCounter = 1;

// 머리카락 묶음 하나.
// o: pts(지나는 점), w(너비), th(두께), wave({ amp, freq, phase, depth, from }), tipFrom, tipPow, skin(p), nv, ao, line
function lock(mesh, o) {
  const seed = seedCounter;
  seedCounter += 1;
  const base = (t) => spline(o.pts, t);
  const wave = o.wave;
  const path = (t) => {
    const p = base(t);
    if (!wave) return p;
    const e = 0.01;
    const T = normalize(sub(base(Math.min(1, t + e)), base(Math.max(0, t - e))));
    const N = orthogonal(outward(p), T);
    const Bv = cross(T, N);
    const curl = (wave.curl ?? 0) * smoothstep(0.72, 1, t);
    const grow = smoothstep(wave.from ?? 0.18, 1, t) ** 0.8 * (1 + curl);
    const ph = wave.phase + t * TAU * wave.freq * (1 + 0.4 * t * t + 0.5 * curl);
    const side = Math.sin(ph) * wave.amp * grow;
    const deep = Math.cos(ph) * (wave.depth ?? wave.amp * 0.35) * grow * (1 + curl);
    return [p[0] + Bv[0] * side + N[0] * deep, p[1] + Bv[1] * side + N[1] * deep, p[2] + Bv[2] * side + N[2] * deep];
  };
  const tipFrom = o.tipFrom ?? 0.5;
  const tipPow = o.tipPow ?? 0.8;
  const profile = (t) => (0.4 + 0.6 * smoothstep(0, 0.22, t)) * (1 - smoothstep(tipFrom, 1, t)) ** tipPow + 0.025;
  const ao = o.ao ?? 1;
  sweep(mesh, {
    nu: o.nu ?? 8,
    nv: o.nv ?? 20,
    path,
    hint: (t, p) => outward(p),
    section: (t, a) => {
      const k = profile(t);
      const w = (o.w / 2) * k;
      const th = (o.th / 2) * (0.45 + 0.55 * k);
      // 겉면은 둥글고 가장자리는 얇은 단면
      return [Math.cos(a) * th, Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.85 * w];
    },
    skin: (t, p) => o.skin(p),
    prm: (t, a) => [(o.line ?? 1) * (0.5 + 0.5 * profile(t)), lerp(ao, 1, smoothstep(-0.3, 0.5, Math.cos(a))), 0, 0],
    uv: (u, v) => [seed * 0.137 + u * 0.085, v],
    capStart: true,
    capEnd: true,
  });
}

export function buildHair(parts) {
  const hair = parts.hair;
  const head = [B.head, 1];
  seedCounter = 1;
  const rand = rng(20261225);
  const v0 = hair.count;

  /* ----- 두피를 덮는 면 ----- */
  // 머리선: 이마 가운데가 가장 높고 귀 앞에서 내려와 목덜미로 이어진다.
  const hairline = (a) => {
    const d = Math.abs(((a / DEG + 540) % 360) - 180);
    return 0.8 - 0.42 * smoothstep(26, 80, d) - 0.12 * smoothstep(84, 120, d);
  };
  grid(hair, 64, 22, (u, v) => {
    const a = u * TAU;
    const d = Math.abs(((a / DEG + 540) % 360) - 180);
    const h0 = hairline(a);
    const h = lerp(h0, 0.999, 1 - (1 - v) ** 1.5);
    // 옆과 뒤는 두껍게, 이마 쪽 가장자리는 얇게
    const full = 0.019 + 0.014 * smoothstep(0.95, 0.6, h) * smoothstep(20, 70, d);
    const off = lerp(0.005 + 0.014 * smoothstep(50, 100, d), full, smoothstep(0, 0.25, v));
    const p = headSurface(a, h, off);
    const q = headSurface(a, Math.max(0.01, h - 0.02), off);
    return { p, skin: head, tan: normalize(sub(q, p)), prm: [0.9, 0.9, 0, 0], uv: [u * 2.4, v] };
  }, { closeU: true, capV1: true });

  /* ----- 앞머리 ----- */
  const bang = (name) => {
    const c = chainByName(name);
    const top = c.points[0][1];
    return (p) => {
      const k = smoothstep(top - 0.005, top - 0.06, p[1]);
      return [B.head, 1 - k, c.joints[0], k];
    };
  };
  // 이마를 덮는 밑층
  for (const [name, a0, a1, tip] of [['bangC_', 0, -1, 0.56], ['bangL_', 14, 24, 0.55], ['bangR_', -14, -25, 0.56]]) {
    lock(hair, {
      pts: [hs(a0, 0.97, 0.016), hs(lerp(a0, a1, 0.5), 0.85, 0.023), hs(a1, 0.7, 0.022), hs(a1, tip, 0.012)],
      w: 0.066,
      th: 0.01,
      tipFrom: 0.75,
      tipPow: 0.6,
      skin: bang(name),
      nv: 14,
      ao: 0.8,
      line: 0.6,
    });
  }
  // [사슬, 뿌리 각, 가운데 각, 끝 각, 끝 높이, 너비]
  const bangs = [
    ['bangC_', 2, -6, -2, 0.405, 0.04],
    ['bangC_', 7, 11, 8, 0.455, 0.024],
    ['bangL_', 10, 20, 15, 0.43, 0.04],
    ['bangR_', -9, -21, -16, 0.44, 0.04],
    ['bangC_', -5, -12, -9.5, 0.47, 0.02],
    ['bangL_', 20, 35, 31, 0.415, 0.038],
    ['bangR_', -20, -36, -32, 0.42, 0.038],
    ['bangL_', 16, 27, 23.5, 0.465, 0.02],
    ['bangR_', -17, -29, -25.5, 0.47, 0.02],
    ['bangC_', 1, 3, 4.5, 0.44, 0.014],
  ];
  for (const [name, a0, a1, a2, tip, w] of bangs) {
    lock(hair, {
      pts: [hs(a0, 0.975, 0.018), hs(lerp(a0, a1, 0.6), 0.86, 0.03), hs(a1, 0.7, 0.03), hs(lerp(a1, a2, 0.7), 0.57, 0.023), hs(a2, tip, 0.01)],
      w,
      th: 0.014,
      tipFrom: 0.45,
      tipPow: 0.85,
      skin: bang(name),
      nv: 18,
      line: 0.85,
    });
  }
  // 볼 옆으로 내려오는 긴 앞머리. 옆에서 얼굴이 보이도록 귀 앞쪽에 붙인다.
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const cheek = singleSkin(`cheek${S}_`);
    lock(hair, {
      pts: [hs(34 * s, 0.965, 0.018), hs(50 * s, 0.82, 0.03), hs(62 * s, 0.62, 0.03), hs(69 * s, 0.42, 0.02), hs(70 * s, 0.26, 0.016), hs(68 * s, 0.08, 0.026)],
      w: 0.036,
      th: 0.013,
      tipFrom: 0.5,
      skin: cheek,
      wave: { amp: 0.004, freq: 1.1, phase: s * 0.6, from: 0.4 },
      nv: 22,
    });
    lock(hair, {
      pts: [hs(44 * s, 0.95, 0.018), hs(60 * s, 0.78, 0.03), hs(72 * s, 0.56, 0.03), hs(77 * s, 0.4, 0.02), hs(77 * s, 0.26, 0.016)],
      w: 0.03,
      th: 0.012,
      tipFrom: 0.5,
      skin: cheek,
      nv: 18,
      line: 0.85,
    });
  }

  /* ----- 어깨 앞으로 내려오는 옆머리 ----- */
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const side = singleSkin(`side${S}_`);
    const m = (p) => [p[0] * s, p[1], p[2]];
    lock(hair, {
      pts: [hs(56 * s, 0.94, 0.018), hs(76 * s, 0.74, 0.034), hs(84 * s, 0.5, 0.036), m([0.101, 1.318, 0.016]), m([0.109, 1.25, 0.05]), m([0.126, 1.17, 0.072]), m([0.142, 1.09, 0.072]), m([0.146, 1.0, 0.056])],
      w: 0.07,
      th: 0.017,
      tipFrom: 0.72,
      tipPow: 0.7,
      skin: side,
      wave: { amp: 0.021, freq: 1.7, phase: 0.4 + s, from: 0.4, curl: 0.8 },
      nv: 36,
    });
    lock(hair, {
      pts: [hs(66 * s, 0.9, 0.018), hs(86 * s, 0.68, 0.034), hs(92 * s, 0.46, 0.036), m([0.112, 1.31, -0.004]), m([0.134, 1.235, 0.02]), m([0.156, 1.15, 0.04]), m([0.168, 1.06, 0.04]), m([0.178, 0.975, 0.026])],
      w: 0.064,
      th: 0.016,
      tipFrom: 0.72,
      tipPow: 0.7,
      skin: side,
      wave: { amp: 0.022, freq: 1.9, phase: 2.2 - s, from: 0.4, curl: 0.85 },
      nv: 36,
    });
    lock(hair, {
      pts: [hs(50 * s, 0.95, 0.017), hs(70 * s, 0.76, 0.03), hs(80 * s, 0.52, 0.032), m([0.096, 1.325, 0.03]), m([0.098, 1.26, 0.062]), m([0.104, 1.19, 0.08]), m([0.1, 1.125, 0.084])],
      w: 0.034,
      th: 0.014,
      tipFrom: 0.6,
      skin: side,
      wave: { amp: 0.01, freq: 1.8, phase: 4 + s, from: 0.45 },
      nv: 28,
      line: 0.9,
    });
  }

  /* ----- 뒷머리 ----- */
  // 등 뒤를 채우는 안쪽 덩어리
  sweep(hair, {
    nu: 32,
    nv: 16,
    path: (t) => [0, lerp(1.38, 1.04, t), lerp(-0.04, -0.082, t)],
    hint: [0, 0, -1],
    section: (t, a) => {
      const wx = lerp(0.092, 0.235, smoothstep(0, 0.85, t)) * (1 - 0.3 * smoothstep(0.82, 1, t));
      const wz = lerp(0.055, 0.036, t);
      const ripple = 1 + 0.05 * Math.sin(a * 9 + t * 7) * smoothstep(0.2, 0.6, t);
      return [Math.cos(a) * wz * ripple, Math.sin(a) * wx * ripple];
    },
    skin: (t, p) => {
      const ang = Math.atan2(p[0], p[2] + 0.012) / DEG;
      return backSkin(ang < 0 ? ang + 360 : ang)(p);
    },
    prm: () => [0.9, 0.5, 0, 0],
    uv: (u, v) => [u * 3, v],
    capStart: true,
    capEnd: true,
  });

  const down = (ca, row, ext, dy = 0) => {
    const p = backPoint(ca, row);
    return [p[0] * ext, p[1] + dy, (p[2] + 0.012) * ext - 0.012];
  };
  // 넓은 묶음
  const N = 11;
  for (let i = 0; i < N; i += 1) {
    const f = i / (N - 1);
    const a = lerp(84, 276, f); // 머리 둘레의 각
    const ca = lerp(102, 258, f); // 내려온 뒤의 각
    const sideness = Math.abs(Math.sin(ca * DEG));
    const ext = 1.02 + 0.05 * sideness;
    const end = 3.55 + 0.55 * rand() - 0.25 * sideness;
    lock(hair, {
      pts: [hs(a, 0.975, 0.018), hs(a, 0.84, 0.028), hs(a, 0.62, 0.034), hs(a, 0.42, 0.036), down(ca, 0.2, ext), down(ca, 1, ext), down(ca, 2, ext), down(ca, 3, ext), down(ca, end, ext * 1.02)],
      w: 0.1 - 0.015 * rand(),
      th: 0.032,
      tipFrom: 0.8,
      tipPow: 0.65,
      skin: backSkin(ca),
      wave: { amp: 0.02 + 0.008 * rand(), freq: 1.8 + rand() * 0.6, phase: rand() * TAU, from: 0.4, depth: 0.009, curl: 0.55 },
      nv: 44,
      nu: 10,
    });
  }
  // 그 위에 얹히는 가는 묶음
  const M = 10;
  for (let i = 0; i < M; i += 1) {
    const f = (i + 0.5) / M;
    const a = lerp(90, 270, f);
    const ca = lerp(100, 260, f);
    const sideness = Math.abs(Math.sin(ca * DEG));
    const ext = 1.12 + 0.05 * sideness;
    const end = 3.1 + 0.9 * rand();
    lock(hair, {
      pts: [hs(a, 0.97, 0.02), hs(a, 0.8, 0.032), hs(a, 0.55, 0.04), hs(a, 0.38, 0.044), down(ca, 0.25, ext), down(ca, 1, ext), down(ca, 2, ext), down(ca, end - 0.5, ext), down(ca, end, ext * 1.03)],
      w: 0.05,
      th: 0.02,
      tipFrom: 0.66,
      tipPow: 0.75,
      skin: backSkin(ca),
      wave: { amp: 0.022 + 0.008 * rand(), freq: 2.1 + rand() * 0.8, phase: rand() * TAU, from: 0.38, depth: 0.008, curl: 0.8 },
      nv: 40,
      line: 0.9,
    });
  }

  // 덩어리 밖으로 삐져나온 가는 가닥
  for (let i = 0; i < 8; i += 1) {
    const f = (i + 0.5) / 8;
    const a = lerp(80, 280, f);
    const ca = lerp(98, 262, f);
    const ext = 1.15 + 0.05 * rand();
    const end = 2.2 + 1.6 * rand();
    lock(hair, {
      pts: [hs(a, 0.9, 0.03), hs(a, 0.6, 0.042), hs(a, 0.38, 0.046), down(ca, 0.3, ext), down(ca, end * 0.5, ext), down(ca, end, ext * 1.04)],
      w: 0.022,
      th: 0.011,
      tipFrom: 0.4,
      skin: backSkin(ca),
      wave: { amp: 0.013 + 0.006 * rand(), freq: 1.8 + rand() * 0.6, phase: rand() * TAU, from: 0.3, depth: 0.006, curl: 0.5 },
      nv: 30,
      nu: 6,
      line: 0.7,
    });
  }

  /* ----- 정수리의 잔머리 ----- */
  const ahoge = chainByName('ahoge_');
  const ah = (p) => {
    const k = smoothstep(1.512, 1.53, p[1]);
    return [B.head, 1 - k, ahoge.joints[0], k];
  };
  lock(hair, { pts: [[0.002, 1.508, 0.006], [0.004, 1.52, 0.012], [0.012, 1.526, 0.02], [0.021, 1.521, 0.026]], w: 0.006, th: 0.004, tipFrom: 0.3, skin: ah, nv: 12, nu: 6, line: 0.6 });
  lock(hair, { pts: [[-0.004, 1.508, 0.0], [-0.01, 1.517, 0.004], [-0.019, 1.517, 0.008]], w: 0.005, th: 0.0035, tipFrom: 0.3, skin: ah, nv: 10, nu: 6, line: 0.6 });

  // 윤기는 머리 위쪽에 모은다.
  for (let i = v0; i < hair.count; i += 1) hair.prm[i * 4 + 2] = smoothstep(1.31, 1.41, hair.pos[i * 3 + 1]);
}

// 머리카락. 두피를 덮는 면 위에 끝이 가늘어지는 묶음을 여러 겹 얹는다. 긴 묶음은 스프링 사슬을 따라 움직인다.
import { DEG, TAU, clamp, cross, lerp, mix3, normalize, orthogonal, rng, smoothstep, spline, sub } from '../math.js';
import { grid, sweep } from '../geom.js';
import { B, BACK_ANGLES, HEAD_FIT, backPoint, chainByName, hairFit } from './rig.js';
import { CHIN_Y, CROWN_Y, FACE, headPoint, headSurface } from './head.js';

const hs = (aDeg, h, off) => headSurface(aDeg * DEG, h, off);

// 앞머리는 원화를 정면에서 잰 자리로 적는다. 단위는 두 홍채 사이의 거리이고, x 는 보는 사람의 오른쪽(캐릭터의 왼쪽)이 +, up 은 눈높이에서 위쪽이다.
const IED = 0.0932;
function faceAH(x, up) {
  // 눈썹 위쪽은 도형을 넣을 때 위로 늘어나므로, 늘어난 뒤의 높이가 맞도록 거꾸로 푼다.
  const target = FACE.eyeY + up * IED;
  let lo = 1.2;
  let hi = 1.56;
  for (let i = 0; i < 28; i += 1) {
    const mid = (lo + hi) / 2;
    const t = clamp((mid - HEAD_FIT.liftFrom) / HEAD_FIT.liftSpan, 0, 1.4);
    if (mid + HEAD_FIT.lift * t ** 1.5 < target) lo = mid;
    else hi = mid;
  }
  const h = clamp((lo - CHIN_Y) / (CROWN_Y - CHIN_Y), 0.02, 0.992);
  // 그 높이에서 가로 자리가 x 가 되는 각
  const want = Math.abs(x) * IED;
  let a0 = 0;
  let a1 = 100 * DEG;
  for (let i = 0; i < 24; i += 1) {
    const mid = (a0 + a1) / 2;
    if (headPoint(mid, h)[0] < want) a0 = mid;
    else a1 = mid;
  }
  return [Math.sign(x) * a0, h];
}

// 정면에서 잰 자리(x, up)를 머리 겉에서 off 만큼 떨어진 점으로 바꾼다.
function facePoint(x, up, off) {
  const [a, h] = faceAH(x, up);
  return headSurface(a, h, off);
}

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
  const base0 = (t) => spline(o.pts, t);
  const wave = o.wave;
  // 원화는 머리카락이 얼굴 옆으로 더 풍성하다. puff 를 주면 귀 높이를 중심으로 옆과 뒤로 부풀린다.
  const puff = o.puff ?? 0;
  const base = (t) => {
    const p = base0(t);
    if (!puff) return p;
    const g = smoothstep(1.22, 1.33, p[1]) * (1 - 0.6 * smoothstep(1.38, 1.5, p[1]));
    const back = smoothstep(0.0, -0.05, p[2]);
    return [p[0] * (1 + puff * g), p[1], -0.012 + (p[2] + 0.012) * (1 + 0.5 * puff * g * back)];
  };
  const path = (t) => {
    const p = base(t);
    if (!wave) return p;
    const e = 0.01;
    const T = normalize(sub(base(Math.min(1, t + e)), base(Math.max(0, t - e))));
    const N = orthogonal(outward(p), T);
    const Bv = cross(T, N);
    const curl = (wave.curl ?? 0) * smoothstep(0.72, 1, t);
    const grow = smoothstep(wave.from ?? 0.18, 1, t) ** 0.8 * (1 + curl);
    const ph = wave.phase + t * TAU * wave.freq * (1 + 0.15 * t * t + 0.3 * curl);
    const side = Math.sin(ph) * wave.amp * grow;
    const deep = Math.cos(ph) * (wave.depth ?? wave.amp * 0.16) * grow * (1 + 0.5 * curl);
    return [p[0] + Bv[0] * side + N[0] * deep, p[1] + Bv[1] * side + N[1] * deep, p[2] + Bv[2] * side + N[2] * deep];
  };
  // 굵기 변화(테이퍼): 뿌리에서 조금 좁게 시작해 넓어졌다가 끝에서 붓끝처럼 뾰족하게 빠진다.
  const tipFrom = o.tipFrom ?? 0.55;
  const tipPow = o.tipPow ?? 0.9;
  const rootW = o.root ?? 0.55;
  // slim: [t0, t1, k] 를 주면 t0 까지는 너비를 k 배로 가늘게 두었다가 t1 에서 제 너비가 된다(얼굴 옆을 지나는 묶음이 뺨을 덮지 않게).
  const slim = o.slim ? (t) => lerp(o.slim[2], 1, smoothstep(o.slim[0], o.slim[1], t)) : () => 1;
  const profile = (t) => (rootW + (1 - rootW) * smoothstep(0, 0.2, t)) * (1 - smoothstep(tipFrom, 1, t)) ** tipPow * slim(t) + 0.004;
  const ao = o.ao ?? 1;
  // 면의 짜임: 길이를 따라 마디 간격이 고르도록 곡선을 실제 길이로 다시 나눈다.
  // 마디 수는 길이와 너비, 물결의 수로 정한다(넓은 덩어리는 성기게, 굽이치는 곳은 촘촘하게).
  const SAMPLES = 160;
  const acc = [0];
  let prev = path(0);
  for (let i = 1; i <= SAMPLES; i += 1) {
    const q = path(i / SAMPLES);
    acc.push(acc[i - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]));
    prev = q;
  }
  const total = acc[SAMPLES];
  const tOf = (v) => {
    const want = v * total;
    let lo = 0;
    let hi = SAMPLES;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (acc[mid] < want) lo = mid;
      else hi = mid;
    }
    const span = acc[hi] - acc[lo] || 1;
    return (lo + (want - acc[lo]) / span) / SAMPLES;
  };
  const step = clamp(o.w * 0.45, 0.009, 0.02);
  const waves = wave ? wave.freq * 1.6 * 10 : 0;
  const nv = clamp(Math.round(Math.max(total / step, waves)), 12, 72);
  sweep(mesh, {
    nu: o.nu ?? 8,
    nv,
    path: (v) => path(tOf(v)),
    hint: (t, p) => outward(p),
    // 단면(베벨): 겉은 볼록한 호, 안쪽은 얕은 호. 양 끝이 얇게 모여 덩어리의 가장자리가 날카롭게 선다.
    section: (v, a) => {
      const k = profile(tOf(v));
      const w = (o.w / 2) * k;
      // 뿌리는 얇게 시작한다(두꺼운 채로 모이면 정수리에 덩어리가 솟는다).
      const th = o.th * 0.75 * (0.35 + 0.65 * k) * (0.3 + 0.7 * smoothstep(0, 0.22, tOf(v)));
      const c = Math.cos(a);
      const sn = Math.sin(a);
      return [(c >= 0 ? th : -th * 0.25) * (1 - sn * sn), sn * w];
    },
    skin: (t, p) => o.skin(p),
    prm: (v, a) => [(o.line ?? 1) * (0.5 + 0.5 * profile(tOf(v))), lerp(ao, 1, smoothstep(0.1, 0.85, Math.cos(a))), 0, (o.glow ?? 0) * smoothstep(0.5, 1, tOf(v))],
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
  // 아래의 치수는 처음 크기 그대로 두고, 정점을 넣을 때 원화의 비율로 옮긴다.
  hair.warp = hairFit;

  /* ----- 두피를 덮는 면 ----- */
  // 머리선: 이마 가운데가 가장 높고 귀 앞에서 내려와 목덜미로 이어진다.
  const hairline = (a) => {
    const d = Math.abs(((a / DEG + 540) % 360) - 180);
    // 귀 둘레는 파서 귀가 드러나게 한다(새 시트의 옆모습).
    const ear = 0.2 * Math.exp(-(((d - 98) / 15) ** 2));
    return 0.8 - 0.42 * smoothstep(26, 80, d) - 0.12 * smoothstep(84, 120, d) + ear;
  };
  grid(hair, 64, 22, (u, v) => {
    const a = u * TAU;
    const d = Math.abs(((a / DEG + 540) % 360) - 180);
    const h0 = hairline(a);
    const h = lerp(h0, 0.999, 1 - (1 - v) ** 1.5);
    // 옆과 뒤는 두껍게, 이마 쪽 가장자리는 얇게
    const full = 0.02 + 0.022 * smoothstep(0.95, 0.6, h) * smoothstep(20, 70, d);
    const off = lerp(0.005 + 0.014 * smoothstep(50, 100, d), full, smoothstep(0, 0.25, v));
    const p = headSurface(a, h, off);
    const q = headSurface(a, Math.max(0.01, h - 0.02), off);
    return { p, skin: head, tan: normalize(sub(q, p)), prm: [0.9 * smoothstep(0.12, 0.4, v), 0.9, 0, 0], uv: [u * 2.4, v] };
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
  // 앞머리. 새 레퍼런스 시트의 정면 얼굴을 겹쳐 놓고 덩어리의 끝과 흐름을 쟀다.
  // 정수리의 가마에서 시작해 이마를 고르게 덮고, 끝은 눈썹과 눈 사이 높이에서 가지런히 끝난다. 가운데가 살짝 갈라진다.
  // [지나는 점 [x, up] ..., 너비(눈 사이 거리의 배수)]
  const clumps = [
    [[-0.03, 2.0], [-0.1, 1.4], [-0.14, 0.9], [-0.13, 0.5], [-0.1, 0.2], 0.3],
    [[-0.03, 2.0], [-0.24, 1.4], [-0.36, 0.9], [-0.38, 0.5], [-0.34, 0.18], 0.32],
    [[-0.04, 2.0], [-0.38, 1.42], [-0.6, 0.92], [-0.64, 0.5], [-0.6, 0.16], 0.32],
    [[-0.05, 2.0], [-0.5, 1.45], [-0.82, 0.95], [-0.9, 0.5], [-0.86, 0.15], 0.32],
    [[0.0, 2.0], [0.1, 1.4], [0.16, 0.9], [0.17, 0.5], [0.14, 0.21], 0.3],
    [[0.0, 2.0], [0.25, 1.4], [0.39, 0.9], [0.42, 0.5], [0.39, 0.18], 0.32],
    [[0.01, 2.0], [0.4, 1.42], [0.63, 0.92], [0.68, 0.5], [0.64, 0.16], 0.32],
    [[0.02, 2.0], [0.52, 1.45], [0.84, 0.95], [0.92, 0.5], [0.88, 0.15], 0.32],
    // 관자놀이를 덮고 귀 앞으로 이어지는 덩어리
    [[-0.06, 2.0], [-0.6, 1.48], [-0.92, 0.95], [-0.97, 0.5], [-0.95, 0.2], 0.26],
    [[0.03, 2.0], [0.62, 1.48], [0.94, 0.95], [0.99, 0.5], [0.97, 0.2], 0.26],
  ];
  // 덩어리 사이로 흘러내린 가는 가닥
  const wisps = [
    [[-0.01, 2.0], [0.0, 1.4], [0.02, 0.9], [0.02, 0.5], [0.0, 0.2], 0.1],
    [[-0.04, 2.0], [-0.3, 1.4], [-0.48, 0.9], [-0.5, 0.5], [-0.47, 0.18], 0.09],
    [[0.01, 2.0], [0.32, 1.4], [0.51, 0.9], [0.54, 0.5], [0.51, 0.14], 0.09],
    [[-0.03, 2.0], [-0.17, 1.4], [-0.25, 0.9], [-0.25, 0.5], [-0.22, 0.14], 0.08],
    [[0.0, 2.0], [0.18, 1.4], [0.28, 0.9], [0.29, 0.5], [0.26, 0.14], 0.08],
    [[-0.04, 2.0], [-0.44, 1.42], [-0.72, 0.92], [-0.77, 0.5], [-0.73, 0.1], 0.08],
    [[0.02, 2.0], [0.46, 1.42], [0.75, 0.92], [0.8, 0.5], [0.76, 0.1], 0.08],
  ];
  const strand = (row, lift, thin) => {
    const w = row[row.length - 1] * IED;
    const pts = row.slice(0, -1);
    const tipX = pts[pts.length - 1][0];
    const name = tipX > 0.3 ? 'bangL_' : tipX < -0.3 ? 'bangR_' : 'bangC_';
    // 정수리에서는 두피에 붙고, 이마 위에서 도톰하게 떴다가 끝은 살에 가깝게 내려온다.
    const offs = [0.015, 0.022, 0.018, 0.012, 0.007];
    // 뿌리는 한 점에 쌓이지 않게 가마 둘레에 조금씩 벌려 놓는다.
    const at = pts.map(([x, up], i) => (i === 0 ? [tipX * 0.1, 1.96] : [x, up]));
    lock(hair, {
      pts: at.map(([x, up], i) => facePoint(x, up, offs[i] + lift)),
      w,
      th: thin ? 0.005 : w * 0.2,
      tipFrom: thin ? 0.3 : 0.6,
      tipPow: 0.9,
      root: 0.7,
      skin: bang(name),
      nv: 28,
      nu: 8,
      ao: thin ? 0.9 : 0.6,
      line: thin ? 0.8 : 1.1,
      glow: 1,
    });
  };
  clumps.forEach((row, i) => strand(row, (i % 3) * 0.003, false));
  for (const row of wisps) strand(row, 0.009, true);

  // 귀 둘레의 머리. 옆에서 얼굴이 보이도록 귀 앞쪽에 붙인다.
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const cheek = singleSkin(`cheek${S}_`);
    const m = (p) => [p[0] * s, p[1], p[2]];
    // 귀 앞의 짧은 옆머리. 원화처럼 귓불 위에서 끝나 귀걸이가 보인다.
    lock(hair, {
      pts: [hs(40 * s, 0.965, 0.018), hs(58 * s, 0.82, 0.028), hs(72 * s, 0.62, 0.026), hs(80 * s, 0.46, 0.018), m([0.095, 1.35, 0.014]), m([0.095, 1.326, 0.012])],
      w: 0.03,
      th: 0.012,
      tipFrom: 0.55,
      skin: cheek,
      wave: { amp: 0.003, freq: 1.1, phase: s * 0.6, from: 0.4 },
      nv: 22,
    });
    // 귀 뒤로 넘어가 턱 아래로 내려오는 머리
    lock(hair, {
      pts: [hs(46 * s, 0.95, 0.018), hs(70 * s, 0.8, 0.03), hs(100 * s, 0.62, 0.03), hs(120 * s, 0.48, 0.026), m([0.084, 1.33, -0.048]), m([0.09, 1.295, -0.042]), m([0.094, 1.262, -0.03])],
      w: 0.032,
      th: 0.012,
      tipFrom: 0.5,
      skin: cheek,
      nv: 20,
      line: 0.85,
    });
  }

  /* ----- 어깨 앞으로 내려오는 옆머리 ----- */
  // 원화에서는 가는 묶음 두엇만 가슴 앞으로 넘어와 말리고, 나머지는 어깨와 소매 바깥을 덮어 블라우스 앞이 드러난다.
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const side = singleSkin(`side${S}_`);
    const m = (p) => [p[0] * s, p[1], p[2]];
    lock(hair, {
      pts: [hs(56 * s, 0.94, 0.018), hs(74 * s, 0.74, 0.03), hs(82 * s, 0.5, 0.026), m([0.098, 1.318, 0.006]), m([0.108, 1.25, 0.02]), m([0.112, 1.17, 0.05]), m([0.12, 1.1, 0.066]), m([0.11, 1.035, 0.064])],
      w: 0.05,
      th: 0.016,
      tipFrom: 0.7,
      tipPow: 0.75,
      skin: side,
      wave: { amp: 0.02, freq: 2.2, phase: 0.4 + s, from: 0.36, curl: 0.45 },
      slim: [0.4, 0.62, 0.36],
      nv: 36,
      puff: 0.04,
    });
    lock(hair, {
      pts: [hs(50 * s, 0.95, 0.017), hs(68 * s, 0.76, 0.028), hs(78 * s, 0.52, 0.026), m([0.094, 1.325, 0.012]), m([0.098, 1.26, 0.03]), m([0.096, 1.19, 0.06]), m([0.092, 1.125, 0.074])],
      w: 0.028,
      th: 0.013,
      tipFrom: 0.6,
      skin: side,
      wave: { amp: 0.012, freq: 2.0, phase: 4 + s, from: 0.45, curl: 0.9 },
      nv: 28,
      line: 0.9,
    });
  }

  /* ----- 어깨를 넘어 소매 바깥으로 굽이치며 퍼지는 옆머리 ----- */
  for (const s of [1, -1]) {
    const m = (p) => [p[0] * s, p[1], p[2]];
    const outer = backSkin(s > 0 ? 100 : 260);
    // [지나는 점, 너비, 물결의 크기, 물결의 수, 시작 위상]
    const rows = [
      // 어깨를 넘어 소매 앞쪽 바깥을 덮고 팔꿈치께에서 끝난다.
      [[hs(98 * s, 0.9, 0.02), hs(118 * s, 0.68, 0.036), hs(126 * s, 0.46, 0.04), m([0.112, 1.305, -0.058]), m([0.152, 1.235, 0.022]), m([0.172, 1.165, 0.046]), m([0.184, 1.1, 0.058]), m([0.192, 1.045, 0.058])], 0.062, 0.022, 2.2, 0.4 + s],
      // 소매 바깥쪽을 따라 내려온다.
      [[hs(106 * s, 0.92, 0.022), hs(122 * s, 0.7, 0.04), hs(130 * s, 0.46, 0.044), m([0.126, 1.3, -0.068]), m([0.174, 1.22, -0.01]), m([0.204, 1.14, 0.0]), m([0.222, 1.06, -0.004]), m([0.236, 0.99, -0.014]), m([0.246, 0.93, -0.026])], 0.07, 0.026, 2.6, 2.2 - s],
      // 팔 뒤에서 길게 내려온다.
      [[hs(104 * s, 0.92, 0.022), hs(120 * s, 0.68, 0.04), hs(126 * s, 0.44, 0.044), m([0.136, 1.3, -0.07]), m([0.176, 1.2, -0.066]), m([0.206, 1.1, -0.078]), m([0.228, 1.0, -0.086]), m([0.242, 0.9, -0.09]), m([0.25, 0.8, -0.09]), m([0.246, 0.73, -0.088])], 0.07, 0.03, 2.3, 3.6 + s],
      [[hs(100 * s, 0.93, 0.026), hs(118 * s, 0.7, 0.044), hs(124 * s, 0.46, 0.048), m([0.13, 1.29, -0.055]), m([0.186, 1.2, 0.016]), m([0.214, 1.11, 0.03]), m([0.228, 1.04, 0.03])], 0.028, 0.016, 2.6, 5.0 + s],
    ];
    for (const [pts, w, amp, freq, phase] of rows) {
      lock(hair, {
        pts,
        w,
        th: w > 0.04 ? 0.02 : 0.013,
        tipFrom: w > 0.04 ? 0.76 : 0.55,
        tipPow: 0.7,
        skin: outer,
        wave: { amp: amp * 1.35, freq: freq * 1.05, phase, from: 0.22, depth: amp * 0.25, curl: 0.3 },
        nv: 46,
        line: w > 0.04 ? 1 : 0.85,
        puff: 0.07,
      });
    }
  }

  /* ----- 뒷머리 ----- */
  // 등 뒤를 채우는 안쪽 덩어리
  sweep(hair, {
    nu: 32,
    nv: 16,
    path: (t) => [0, lerp(1.38, 1.04, t), lerp(-0.04, -0.082, t)],
    hint: [0, 0, -1],
    section: (t, a) => {
      const close = (1 - smoothstep(0.7, 1, t)) ** 0.6 + 0.03;
      const wx = lerp(0.092, 0.235, smoothstep(0, 0.85, t)) * close;
      const wz = lerp(0.055, 0.036, t) * (0.25 + 0.75 * close);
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
  // 뒷머리 덩어리의 윤곽을 줄마다 따라가도록, 끝 줄까지 한 줄 간격으로 점을 둔다.
  const rowsTo = (first, end) => {
    const out = [first];
    for (let r = 1; r < end - 0.45; r += 1) out.push(r);
    out.push(end);
    return out;
  };
  // 넓은 묶음
  const N = 11;
  for (let i = 0; i < N; i += 1) {
    const f = i / (N - 1);
    const a = lerp(106, 254, f); // 머리 둘레의 각(귀 뒤에서 시작한다)
    const ca = lerp(108, 252, f); // 내려온 뒤의 각
    const sideness = Math.abs(Math.sin(ca * DEG));
    const ext = 1.02 + 0.05 * sideness;
    const end = 5.2 + 1.4 * rand() + 0.6 * sideness;
    lock(hair, {
      pts: [hs(a, 0.975, 0.018), hs(a, 0.84, 0.028), hs(a, 0.62, 0.034), hs(a, 0.42, 0.036), ...rowsTo(0.2, end).map((r) => down(ca, r, r === end ? ext * 1.02 : ext))],
      w: 0.1 - 0.015 * rand(),
      th: 0.032,
      tipFrom: 0.8,
      tipPow: 0.65,
      skin: backSkin(ca),
      wave: { amp: 0.038 + 0.012 * rand(), freq: 2.5 + rand() * 0.5, phase: rand() * TAU, from: 0.24, depth: 0.008, curl: 0.25 },
      nv: 52,
      nu: 10,
      puff: 0.07,
    });
  }
  // 그 위에 얹히는 가는 묶음
  const M = 10;
  for (let i = 0; i < M; i += 1) {
    const f = (i + 0.5) / M;
    const a = lerp(110, 250, f);
    const ca = lerp(106, 254, f);
    const sideness = Math.abs(Math.sin(ca * DEG));
    const ext = 1.12 + 0.05 * sideness;
    const end = 4.4 + 2.2 * rand();
    lock(hair, {
      pts: [hs(a, 0.97, 0.02), hs(a, 0.8, 0.032), hs(a, 0.55, 0.04), hs(a, 0.38, 0.044), ...rowsTo(0.25, end).map((r) => down(ca, r, r === end ? ext * 1.03 : ext))],
      w: 0.05,
      th: 0.02,
      tipFrom: 0.66,
      tipPow: 0.75,
      skin: backSkin(ca),
      wave: { amp: 0.036 + 0.012 * rand(), freq: 2.7 + rand() * 0.6, phase: rand() * TAU, from: 0.22, depth: 0.008, curl: 0.3 },
      nv: 48,
      line: 0.9,
      puff: 0.07,
    });
  }

  // 덩어리 밖으로 삐져나온 가는 가닥
  for (let i = 0; i < 8; i += 1) {
    const f = (i + 0.5) / 8;
    const a = lerp(108, 252, f);
    const ca = lerp(104, 256, f);
    const ext = 1.15 + 0.05 * rand();
    const end = 3.0 + 3.2 * rand();
    lock(hair, {
      pts: [hs(a, 0.42, 0.03), hs(a, 0.36, 0.046), ...rowsTo(0.3, end).map((r) => down(ca, r, r === end ? ext * 1.04 : ext))],
      w: 0.022,
      th: 0.011,
      tipFrom: 0.4,
      skin: backSkin(ca),
      wave: { amp: 0.016 + 0.008 * rand(), freq: 2.2 + rand() * 0.8, phase: rand() * TAU, from: 0.3, depth: 0.004, curl: 0.5 },
      nv: 36,
      puff: 0.09,
      nu: 6,
      line: 0.7,
    });
  }

  // 윤곽 밖으로 날리는 실 같은 가닥. 원화의 가장자리처럼 덩어리의 윤곽을 흐트러뜨린다.
  for (let i = 0; i < 7; i += 1) {
    const f = (i + 0.5) / 7;
    const a = lerp(108, 252, f) + (rand() - 0.5) * 8;
    const ca = lerp(102, 258, f);
    const ext = 1.07 + 0.08 * rand();
    const start = 0.45 + 0.35 * rand();
    const end = 0.8 + 2.6 * rand();
    lock(hair, {
      pts: [hs(a, 0.4, 0.03), hs(a, 0.33, 0.046), ...rowsTo(0.35, end).map((r) => down(ca, r, r === end ? ext * 1.08 : ext))],
      w: 0.006 + 0.005 * rand(),
      th: 0.004,
      tipFrom: 0.25,
      tipPow: 1.1,
      skin: backSkin(ca),
      wave: { amp: 0.008 + 0.008 * rand(), freq: 2.4 + rand() * 1.4, phase: rand() * TAU, from: 0.2, depth: 0.003, curl: 0.6 },
      nv: 30,
      nu: 5,
      line: 0.75,
      puff: 0.07,
    });
  }

  /* ----- 정수리의 잔머리 ----- */
  const ahoge = chainByName('ahoge_');
  const ah = (p) => {
    const k = smoothstep(1.512, 1.53, p[1]);
    return [B.head, 1 - k, ahoge.joints[0], k];
  };
  lock(hair, { pts: [[0.002, 1.508, 0.006], [0.004, 1.52, 0.012], [0.012, 1.526, 0.02], [0.021, 1.521, 0.026]], w: 0.006, th: 0.004, tipFrom: 0.3, skin: ah, nv: 12, nu: 6, line: 0.6 });

  hair.warp = null;
  // 윤기는 머리 위쪽에 모은다.
  const g0 = hairFit([0, 1.31, 0])[1];
  const g1 = hairFit([0, 1.41, 0])[1];
  for (let i = v0; i < hair.count; i += 1) hair.prm[i * 4 + 2] = smoothstep(g0, g1, hair.pos[i * 3 + 1]);
}

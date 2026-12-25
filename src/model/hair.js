// 머리카락. 두피를 덮는 면 위에 끝이 가늘어지는 묶음을 여러 겹 얹는다. 긴 묶음은 스프링 사슬을 따라 움직인다.
import { DEG, TAU, clamp, cross, lerp, mix3, normalize, orthogonal, rng, smoothstep, spline, sub } from '../math.js';
import { grid, shell, sweep } from '../geom.js';
import { BANG_RECT, atlasUV, strandRect } from '../hairpaint.js';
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

// 그림을 입히는 머리 윗면이 덮는 범위: 머리를 한 바퀴(±180도) 두르고 정수리에서 눈 아래 높이까지 내려온다.
const BANG = { a: 180, top: 1.0, bottom: 0.33 };
// 정면에서 잰 자리를 앞머리 그림의 좌표(u: 왼쪽 0 → 오른쪽 1, v: 위 0 → 아래 1)로
function bangUV(x, up) {
  const [a, h] = faceAH(x, up);
  return [(a / DEG + BANG.a) / (2 * BANG.a), (BANG.top - h) / (BANG.top - BANG.bottom)];
}

// 그림으로 그릴 머리카락의 자료. buildHair 가 채운다.
export const hairArt = { bangs: null };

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
    // 그림을 입히는 넓은 면은 물결을 크고 느리게 한다(잘게 굽이치면 국수 가닥처럼 보인다).
    const freq = wave.freq * (o.card ? 0.8 : 1);
    const ph = wave.phase + t * TAU * freq * (1 + 0.4 * t * t + 0.5 * curl);
    const side = Math.sin(ph) * wave.amp * grow * (o.card ? 1.15 : 1);
    const deep = Math.cos(ph) * (wave.depth ?? wave.amp * 0.16) * grow * (1 + 0.5 * curl);
    return [p[0] + Bv[0] * side + N[0] * deep, p[1] + Bv[1] * side + N[1] * deep, p[2] + Bv[2] * side + N[2] * deep];
  };
  if (o.card) {
    // 그림을 입히는 얇은 면. 끝의 모양과 갈라짐은 그림의 투명한 부분이 만든다.
    const rect = strandRect(seed);
    const w = o.w * (o.cardScale ?? 1.9);
    const lift = (seed % 5) * 0.0014;
    const flip = seed % 2 === 0;
    shell(o.card, 4, o.nv ?? 24, (u, v) => {
      const p = path(v);
      const e = 0.01;
      const T = normalize(sub(path(Math.min(1, v + e)), path(Math.max(0, v - e))));
      const N = orthogonal(outward(p), T);
      const Bv = cross(T, N);
      // 뿌리는 좁고 납작하게 해서 그림을 입힌 윗면 아래에 숨긴다(넓은 채로 두면 둥근 정수리 위로 삐져나온다).
      const open = smoothstep(0.04, 0.3, v);
      const wv = w * (0.1 + 0.9 * open);
      const side = (u - 0.5) * wv;
      const cup = ((1 - (2 * u - 1) ** 2) * wv * 0.14 + lift) * open - 0.008 * (1 - open);
      const q = [p[0] + Bv[0] * side + N[0] * cup, p[1] + Bv[1] * side + N[1] * cup, p[2] + Bv[2] * side + N[2] * cup];
      return { p: q, skin: o.skin(q), prm: [0, 1, 0, 0], tan: T, uv: atlasUV(rect, flip ? 1 - u : u, v) };
    }, 0.0012);
    return;
  }
  const tipFrom = o.tipFrom ?? 0.5;
  const tipPow = o.tipPow ?? 0.8;
  // 끝은 붓끝처럼 뾰족하게 빠진다.
  const profile = (t) => (0.4 + 0.6 * smoothstep(0, 0.22, t)) * (1 - smoothstep(tipFrom, 1, t)) ** tipPow + 0.006;
  const ao = o.ao ?? 1;
  sweep(mesh, {
    nu: o.nu ?? 8,
    nv: o.nv ?? 20,
    path,
    hint: (t, p) => outward(p),
    section: (t, a) => {
      const k = profile(t);
      const w = (o.w / 2) * k;
      const th = (o.th / 2) * (0.25 + 0.5 * k);
      // 겉면은 둥글고 가장자리는 얇은 단면
      return [Math.cos(a) * th, Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.85 * w];
    },
    skin: (t, p) => o.skin(p),
    prm: (t, a) => [(o.line ?? 1) * (0.5 + 0.5 * profile(t)), lerp(ao, 1, smoothstep(0.1, 0.85, Math.cos(a))), 0, (o.glow ?? 0) * smoothstep(0.5, 1, t)],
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
    return 0.8 - 0.42 * smoothstep(26, 80, d) - 0.12 * smoothstep(84, 120, d);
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
  // 앞머리는 이마 앞에 뜬 한 장의 면에 그림으로 그린다. 아래는 그 그림에 들어갈 덩어리의 자리다.
  // 원화의 Normal 표정 칸과 정면 전신을 겹쳐 놓고 가닥의 끝과 틈의 자리를 쟀다.
  // [지나는 점 [x, up] ..., 너비(눈 사이 거리의 배수)]. 모두 가르마(정수리에서 조금 왼쪽)에서 시작해 바깥으로 부풀었다가 끝이 얼굴 쪽으로 돌아온다.
  const clumps = [
    // 보는 쪽에서 왼쪽: 눈꼬리 위로 내려와 옆머리와 이어진다.
    [[-0.14, 1.95], [-0.6, 1.45], [-0.95, 0.95], [-1.03, 0.45], [-0.97, 0.0], 0.42],
    [[-0.13, 1.95], [-0.48, 1.4], [-0.78, 0.95], [-0.83, 0.5], [-0.72, 0.13], 0.42],
    [[-0.12, 1.95], [-0.34, 1.4], [-0.53, 0.95], [-0.52, 0.5], [-0.4, 0.19], 0.38],
    // 가운데: 큰 덩어리가 두 눈 사이로 내려오고, 그 왼쪽에 작은 덩어리가 겹친다.
    [[-0.11, 1.95], [-0.16, 1.4], [-0.23, 0.95], [-0.25, 0.55], [-0.2, 0.23], 0.3],
    [[-0.1, 1.95], [0.02, 1.4], [0.1, 0.95], [0.06, 0.5], [-0.06, 0.12], 0.44],
    // 오른쪽: 눈 위를 덮고 눈꼬리 쪽으로 쓸린다. 가운데 덩어리와의 사이로 이마가 세모꼴로 드러난다.
    [[-0.08, 1.95], [0.2, 1.42], [0.41, 0.98], [0.51, 0.55], [0.45, 0.23], 0.34],
    [[-0.07, 1.95], [0.34, 1.45], [0.65, 1.0], [0.77, 0.55], [0.7, 0.17], 0.42],
    [[-0.06, 1.95], [0.5, 1.48], [0.9, 1.0], [1.03, 0.5], [0.97, 0.02], 0.42],
  ];
  // 틈을 가로지르는 가는 가닥
  const wisps = [
    [[-0.1, 1.95], [0.1, 1.4], [0.24, 0.95], [0.29, 0.6], [0.26, 0.36], 0.07],
    [[-0.12, 1.95], [-0.4, 1.4], [-0.64, 0.95], [-0.67, 0.55], [-0.6, 0.3], 0.07],
    [[-0.1, 1.95], [-0.06, 1.4], [-0.04, 0.9], [-0.1, 0.5], [-0.14, 0.2], 0.06],
  ];
  const ROUND = 0.5; // 이마 높이에서 머리 둘레의 길이(미터)
  const toArt = (row, thin) => ({ pts: row.slice(0, -1).map(([x, up]) => bangUV(x, up)), w: (row[row.length - 1] * IED) / ROUND, thin });
  // 옆과 뒤통수: 정수리에서 곧게 내려와 긴 머리 위에서 끝나는 덩어리를 둘레를 따라 놓는다.
  const around = [];
  for (const deg of [108, 128, 150, 172, 180, 188, 210, 232, 252]) {
    const u = ((deg > 180 ? deg - 360 : deg) + 180) / 360;
    const sway = ((deg * 7) % 5 - 2) * 0.004;
    const tip = 0.66 + ((deg * 3) % 7) * 0.02;
    const row = { pts: [[u, -0.01], [u + sway, 0.25], [u + sway * 2, 0.5], [u + sway * 3, tip]], w: 0.062, thin: false };
    around.push(row);
    // 뒤통수 한가운데의 덩어리는 그림의 양 끝에 걸치므로 반대쪽에도 한 번 더 그린다.
    if (deg === 180) around.push({ ...row, pts: row.pts.map(([x, y]) => [x - 1 + 2 * (x < 0.5 ? 1 : 0), y]) });
  }
  const front = [[-1.25, 0.0], [-1.05, 0.25], [-0.82, 0.62], [-0.5, 0.9], [-0.2, 0.98], [0.1, 0.99], [0.4, 0.94], [0.8, 0.66], [1.05, 0.25], [1.25, 0.0]].map(([x, up]) => bangUV(x, up));
  hairArt.bangs = {
    clumps: [...around, ...clumps.map((r) => toArt(r, false)), ...wisps.map((r) => toArt(r, true))],
    // 덮는 면의 아래 가장자리: 이마 가운데는 눈썹 위에서 끝나고 관자놀이 쪽은 귀 앞까지, 뒤통수는 긴 머리가 시작하는 높이까지 내려온다.
    cover: [[-0.01, 0.62], [0.12, 0.62], [front[0][0] - 0.02, 0.66], ...front, [front[front.length - 1][0] + 0.02, 0.66], [0.88, 0.62], [1.01, 0.62]],
    // 윤기 띠의 높이
    shine: [bangUV(0, 1.36)[1], bangUV(0, 1.06)[1]],
  };
  const card = parts.hairCard;
  card.warp = hairFit;
  shell(card, 96, 26, (u, v) => {
    const aDeg = lerp(-BANG.a, BANG.a, u);
    const h = lerp(BANG.top, BANG.bottom, v);
    // 정수리에서는 두피 면 위에 얹히고, 이마 아래로는 살에 가깝게 붙는다. 옆은 두피 면이 두꺼워 더 띄운다.
    const off = lerp(0.027, 0.011, smoothstep(0.8, 0.46, h)) + 0.026 * smoothstep(50, 95, Math.abs(aDeg)) * smoothstep(0.4, 0.7, h) * smoothstep(0.98, 0.64, h);
    // 꼭대기는 한 점으로 모아 닫는다(열려 있으면 고개를 숙였을 때 정수리가 파여 보인다).
    const p = v === 0 ? [0, CROWN_Y + 0.029, -0.006] : hs(aDeg, Math.min(h, 0.985), off);
    const name = aDeg > 14 ? 'bangL_' : aDeg < -14 ? 'bangR_' : 'bangC_';
    // 앞쪽만 앞머리 사슬을 따라 흔들리고 옆과 뒤는 머리에 붙어 있다.
    const skin = Math.abs(aDeg) < 100 ? bang(name)(p) : head;
    return { p, skin, prm: [0, 1, 0, 0], uv: atlasUV(BANG_RECT, u, v) };
  }, 0.001, { flip: true });

  // 귀 둘레의 머리. 옆에서 얼굴이 보이도록 귀 앞쪽에 붙인다.
  for (const s of [1, -1]) {
    const S = s > 0 ? 'L' : 'R';
    const cheek = singleSkin(`cheek${S}_`);
    const m = (p) => [p[0] * s, p[1], p[2]];
    // 귀 앞의 짧은 옆머리. 원화처럼 귓불 위에서 끝나 귀걸이가 보인다.
    lock(hair, {
      card,
      pts: [hs(34 * s, 0.965, 0.018), hs(50 * s, 0.82, 0.03), hs(62 * s, 0.62, 0.03), hs(70 * s, 0.44, 0.02), m([0.0885, 1.345, 0.03]), m([0.094, 1.322, 0.03])],
      w: 0.03,
      th: 0.012,
      tipFrom: 0.55,
      skin: cheek,
      wave: { amp: 0.003, freq: 1.1, phase: s * 0.6, from: 0.4 },
      nv: 22,
    });
    // 귀 뒤로 넘어가 턱 아래로 내려오는 머리
    lock(hair, {
      card,
      pts: [hs(46 * s, 0.95, 0.018), hs(64 * s, 0.78, 0.03), hs(80 * s, 0.56, 0.03), hs(92 * s, 0.42, 0.024), m([0.094, 1.33, -0.03]), m([0.098, 1.295, -0.026]), m([0.1, 1.262, -0.016])],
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
      card,
      pts: [hs(56 * s, 0.94, 0.018), hs(76 * s, 0.74, 0.034), hs(84 * s, 0.5, 0.036), m([0.108, 1.318, 0.018]), m([0.114, 1.25, 0.05]), m([0.112, 1.17, 0.072]), m([0.12, 1.1, 0.076]), m([0.11, 1.035, 0.07])],
      w: 0.05,
      th: 0.016,
      tipFrom: 0.7,
      tipPow: 0.75,
      skin: side,
      wave: { amp: 0.02, freq: 2.2, phase: 0.4 + s, from: 0.36, curl: 0.45 },
      nv: 36,
      puff: 0.04,
    });
    lock(hair, {
      card,
      pts: [hs(50 * s, 0.95, 0.017), hs(70 * s, 0.76, 0.03), hs(80 * s, 0.52, 0.032), m([0.1, 1.325, 0.03]), m([0.098, 1.26, 0.06]), m([0.094, 1.19, 0.078]), m([0.09, 1.125, 0.084])],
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
      [[hs(66 * s, 0.9, 0.02), hs(86 * s, 0.68, 0.036), hs(94 * s, 0.46, 0.04), m([0.128, 1.305, 0.0]), m([0.152, 1.235, 0.022]), m([0.172, 1.165, 0.046]), m([0.184, 1.1, 0.058]), m([0.192, 1.045, 0.058])], 0.062, 0.022, 2.2, 0.4 + s],
      // 소매 바깥쪽을 따라 내려온다.
      [[hs(78 * s, 0.92, 0.022), hs(94 * s, 0.7, 0.04), hs(101 * s, 0.46, 0.044), m([0.14, 1.3, -0.02]), m([0.174, 1.22, -0.01]), m([0.204, 1.14, 0.0]), m([0.222, 1.06, -0.004]), m([0.236, 0.99, -0.014]), m([0.246, 0.93, -0.026])], 0.07, 0.026, 2.6, 2.2 - s],
      // 팔 뒤에서 길게 내려온다.
      [[hs(90 * s, 0.92, 0.022), hs(102 * s, 0.68, 0.04), hs(108 * s, 0.44, 0.044), m([0.142, 1.3, -0.05]), m([0.176, 1.2, -0.066]), m([0.206, 1.1, -0.078]), m([0.228, 1.0, -0.086]), m([0.242, 0.9, -0.09]), m([0.25, 0.8, -0.09]), m([0.246, 0.73, -0.088])], 0.07, 0.03, 2.3, 3.6 + s],
      [[hs(72 * s, 0.93, 0.026), hs(90 * s, 0.7, 0.044), hs(98 * s, 0.46, 0.048), m([0.146, 1.29, -0.004]), m([0.186, 1.2, 0.016]), m([0.214, 1.11, 0.03]), m([0.228, 1.04, 0.03])], 0.028, 0.016, 2.6, 5.0 + s],
    ];
    for (const [pts, w, amp, freq, phase] of rows) {
      lock(hair, {
      card,
        pts,
        w,
        th: w > 0.04 ? 0.02 : 0.013,
        tipFrom: w > 0.04 ? 0.76 : 0.55,
        tipPow: 0.7,
        skin: outer,
        wave: { amp, freq, phase, from: 0.3, curl: 0.45 },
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
    const a = lerp(84, 276, f); // 머리 둘레의 각
    const ca = lerp(102, 258, f); // 내려온 뒤의 각
    const sideness = Math.abs(Math.sin(ca * DEG));
    const ext = 1.02 + 0.05 * sideness;
    const end = 5.2 + 1.4 * rand() + 0.6 * sideness;
    lock(hair, {
      card,
      pts: [hs(a, 0.975, 0.018), hs(a, 0.84, 0.028), hs(a, 0.62, 0.034), hs(a, 0.42, 0.036), ...rowsTo(0.2, end).map((r) => down(ca, r, r === end ? ext * 1.02 : ext))],
      w: 0.1 - 0.015 * rand(),
      th: 0.032,
      tipFrom: 0.8,
      tipPow: 0.65,
      skin: backSkin(ca),
      wave: { amp: 0.024 + 0.01 * rand(), freq: 2.2 + rand() * 0.7, phase: rand() * TAU, from: 0.36, depth: 0.005, curl: 0.4 },
      nv: 52,
      nu: 10,
      puff: 0.07,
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
    const end = 4.4 + 2.2 * rand();
    lock(hair, {
      card,
      pts: [hs(a, 0.97, 0.02), hs(a, 0.8, 0.032), hs(a, 0.55, 0.04), hs(a, 0.38, 0.044), ...rowsTo(0.25, end).map((r) => down(ca, r, r === end ? ext * 1.03 : ext))],
      w: 0.05,
      th: 0.02,
      tipFrom: 0.66,
      tipPow: 0.75,
      skin: backSkin(ca),
      wave: { amp: 0.026 + 0.01 * rand(), freq: 2.5 + rand() * 0.9, phase: rand() * TAU, from: 0.34, depth: 0.008, curl: 0.45 },
      nv: 48,
      line: 0.9,
      puff: 0.07,
    });
  }

  // 덩어리 밖으로 삐져나온 가는 가닥
  for (let i = 0; i < 8; i += 1) {
    const f = (i + 0.5) / 8;
    const a = lerp(80, 280, f);
    const ca = lerp(98, 262, f);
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
    const a = lerp(62, 298, f) + (rand() - 0.5) * 8;
    const ca = lerp(96, 264, f);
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
  card.warp = null;
  // 윤기는 머리 위쪽에 모은다.
  const g0 = hairFit([0, 1.31, 0])[1];
  const g1 = hairFit([0, 1.41, 0])[1];
  for (let i = v0; i < hair.count; i += 1) hair.prm[i * 4 + 2] = smoothstep(g0, g1, hair.pos[i * 3 + 1]);
}

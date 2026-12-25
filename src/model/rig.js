// 뼈대. 모든 뼈는 쉬는 자세에서 회전이 없고 위치만 다르다. 길이 단위는 미터, +X 는 캐릭터의 왼쪽, +Z 는 앞이다.
import { DEG, TAU, add, clamp, scale, smoothstep, table } from '../math.js';

export const BONES = []; // { name, parent(번호 또는 -1), pos, kind: 'fk' | 'ik' | 'spring' }
export const B = {}; // 이름 → 번호
export const CHAINS = []; // 스프링으로 움직이는 사슬

function bone(name, parent, pos, kind = 'fk') {
  B[name] = BONES.length;
  BONES.push({ name, parent: parent === null ? -1 : B[parent], pos, kind });
  return name;
}

/* ---------- 머리의 크기 ---------- */

// 머리 둘레의 치수는 처음 잡은 크기로 적혀 있다. 원화는 몸에 비해 얼굴이 작고 정수리가 높아서,
// 도형을 만들 때 아래 함수로 한꺼번에 옮긴다. 눈썹 위쪽을 위로 늘이고 턱 끝을 중심으로 줄인다.
export const HEAD_FIT = { scale: 0.85, base: [0, 1.2685, -0.01], lift: 0.043, liftFrom: 1.39, liftSpan: 0.125 };

function fitWith(p, k) {
  const f = HEAD_FIT;
  const t = clamp((p[1] - f.liftFrom) / f.liftSpan, 0, 1.4);
  const y = p[1] + f.lift * t ** 1.5;
  return [p[0] * k, f.base[1] + (y - f.base[1]) * k, f.base[2] + (p[2] - f.base[2]) * k];
}

// 얼굴과 머리에 붙은 것
export const headFit = (p) => fitWith(p, HEAD_FIT.scale);
// 머리카락: 턱 아래로 늘어진 부분은 몸의 크기를 따르도록 줄이는 정도를 높이에 따라 푼다.
export const hairFit = (p) => fitWith(p, 1 + (HEAD_FIT.scale - 1) * smoothstep(1.17, 1.275, p[1]));
// 꽃처럼 모양이 찌그러지면 안 되는 것: 기준점만 옮기고 크기는 고르게 줄인다.
export const rigidFit = (anchor) => {
  const to = headFit(anchor);
  const k = HEAD_FIT.scale;
  return (p) => [to[0] + (p[0] - anchor[0]) * k, to[1] + (p[1] - anchor[1]) * k, to[2] + (p[2] - anchor[2]) * k];
};

// points 의 마지막 점은 끝점이다. 그 앞의 점마다 뼈가 하나씩 생긴다.
// o.fit 을 주면 뼈와 스프링은 옮긴 자리(rest)를 쓰고, 도형을 만드는 쪽은 처음 크기의 자리(points)를 쓴다.
function chain(name, parent, points, o) {
  const joints = [];
  let prev = parent;
  const rest = o.fit ? points.map(o.fit) : points;
  for (let i = 0; i < points.length - 1; i += 1) {
    const n = `${name}${i}`;
    bone(n, prev, rest[i], 'spring');
    joints.push(B[n]);
    prev = n;
  }
  CHAINS.push({ name, anchor: B[parent], joints, points, rest, ...o });
  return joints;
}

/* ---------- 치수 ---------- */

export const ARM_DIR = [Math.sin(19 * DEG), -Math.cos(19 * DEG), 0]; // 왼팔이 내려가는 방향
export const SHOULDER = [0.088, 1.205, -0.006];
export const UPPER_ARM = 0.185;
export const FOREARM = 0.172;
export const HAND = 0.078;
export const ELBOW = add(SHOULDER, scale(ARM_DIR, UPPER_ARM));
export const WRIST = add(ELBOW, scale(ARM_DIR, FOREARM));
export const PALM_N = [-Math.cos(19 * DEG), -Math.sin(19 * DEG), 0]; // 왼손 손바닥이 향하는 쪽(몸 쪽)

// 원화는 다리를 조금 벌리고 선다. 다리의 치수는 모아 선 자세로 적어 두고, 높이에 따라 바깥으로 옮긴다.
const STANCE = [[0, 0.016], [0.1, 0.016], [0.31, 0.019], [0.39, 0.022], [0.47, 0.014], [0.55, 0.009], [0.63, 0.01], [0.85, 0.004], [0.9, 0.003]];
export const stance = (y) => table(STANCE, y)[0];

export const HIP = [0.05 + stance(0.845), 0.845, 0];
export const KNEE = [0.0495 + stance(0.455), 0.455, 0.004];
export const ANKLE = [0.0475 + stance(0.098), 0.098, -0.016];

export const HEAD_PIVOT = [0, 1.275, -0.008];
export const HEAD_CENTER = headFit([0, 1.385, 0]);

// 왼쪽 점을 오른쪽으로 옮긴다.
export const mirror = (p) => [-p[0], p[1], p[2]];
const sided = (p, s) => (s > 0 ? p : mirror(p));

/* ---------- 치마의 윤곽 ---------- */

export const SKIRT = { top: 0.992, drop: 0.248, sectors: 12 };

// v: 허리 0 → 밑단 1. 주름을 뺀 가운데 면의 반지름과 높이.
export function skirtProfile(v) {
  const k = Math.pow(v, 0.8);
  return {
    rx: 0.068 + 0.168 * k,
    rz: 0.054 + 0.172 * k,
    y: SKIRT.top - SKIRT.drop * Math.pow(v, 1.1),
  };
}

export function skirtPoint(theta, v, grow = 0) {
  const s = skirtProfile(v);
  return [Math.sin(theta) * (s.rx + grow), s.y, Math.cos(theta) * (s.rz + grow)];
}

/* ---------- 머리카락 덩어리의 윤곽 ---------- */

// 뒷머리 사슬이 지나는 자리. row: 0(뒤통수) → 4(끝). [높이, 옆 반지름, 뒤 반지름, 각을 뒤쪽으로 모으는 정도]
const BACK_ROWS = [
  [1.345, 0.116, 0.104, 1],
  [1.255, 0.158, 0.1, 0.9],
  [1.165, 0.207, 0.1, 0.82],
  [1.075, 0.226, 0.104, 0.78],
  // 팔꿈치 높이에서는 팔 뒤로 모였다가 그 아래에서 다시 바깥으로 퍼진다(원화의 정면 윤곽).
  [0.985, 0.188, 0.11, 0.76],
  [0.895, 0.232, 0.11, 0.74],
  [0.805, 0.256, 0.104, 0.72],
  [0.715, 0.262, 0.098, 0.7],
];
export const BACK_ANGLES = [105, 135, 160, 180, 200, 225, 255];

// 아래로 갈수록 팔 뒤로 돌아가도록 각을 등 가운데 쪽으로 모은다. row 는 소수여도 된다.
export function backPoint(angle, row) {
  const i = Math.min(Math.floor(row), BACK_ROWS.length - 2);
  const k = row - i;
  const r0 = BACK_ROWS[i];
  const r1 = BACK_ROWS[i + 1];
  const y = r0[0] + (r1[0] - r0[0]) * k;
  const rx = r0[1] + (r1[1] - r0[1]) * k;
  const rz = r0[2] + (r1[2] - r0[2]) * k;
  const shrink = r0[3] + (r1[3] - r0[3]) * k;
  const a = (180 + (angle - 180) * shrink) * DEG;
  return [Math.sin(a) * rx, y, -0.012 + Math.cos(a) * rz];
}

/* ---------- 몸 ---------- */

bone('root', null, [0, 0, 0]);
bone('hips', 'root', [0, 0.87, 0]);
bone('spine', 'hips', [0, 0.955, -0.002]);
bone('chest', 'spine', [0, 1.075, -0.004]);
bone('neck', 'chest', [0, 1.228, -0.012]);
bone('head', 'neck', HEAD_PIVOT);

for (const [S, s] of [['L', 1], ['R', -1]]) {
  bone(`shoulder${S}`, 'chest', sided([0.04, 1.214, -0.008], s));
  bone(`upperArm${S}`, `shoulder${S}`, sided(SHOULDER, s));
  bone(`lowerArm${S}`, `upperArm${S}`, sided(ELBOW, s));
  bone(`hand${S}`, `lowerArm${S}`, sided(WRIST, s));
  const along = (d, z = 0) => sided([WRIST[0] + ARM_DIR[0] * d, WRIST[1] + ARM_DIR[1] * d, WRIST[2] + z], s);
  bone(`index1${S}`, `hand${S}`, along(0.044, 0.013));
  bone(`index2${S}`, `index1${S}`, along(0.061, 0.013));
  bone(`fingers1${S}`, `hand${S}`, along(0.044, -0.004));
  bone(`fingers2${S}`, `fingers1${S}`, along(0.061, -0.004));
  bone(`thumb${S}`, `hand${S}`, along(0.016, 0.014));
}

for (const [S, s] of [['L', 1], ['R', -1]]) {
  bone(`upperLeg${S}`, 'hips', sided(HIP, s), 'ik');
  bone(`lowerLeg${S}`, `upperLeg${S}`, sided(KNEE, s), 'ik');
  bone(`foot${S}`, `lowerLeg${S}`, sided(ANKLE, s), 'ik');
}

/* ---------- 스프링 사슬 ---------- */

// 치마: 허리를 따라 12갈래, 갈래마다 두 마디
for (let k = 0; k < SKIRT.sectors; k += 1) {
  const th = (k / SKIRT.sectors) * TAU;
  chain(`skirt${k}_`, 'hips', [skirtPoint(th, 0.04), skirtPoint(th, 0.5), skirtPoint(th, 1)], {
    stiffness: 3.4, drag: 0.34, gravity: 0.25, radius: 0.012, group: 'skirt', theta: th,
  });
}

// 뒷머리
BACK_ANGLES.forEach((angle, k) => {
  chain(`back${k}_`, 'head', [0, 1, 2, 3, 4, 5, 6].map((row) => backPoint(angle, row)), {
    stiffness: 1.05, drag: 0.3, gravity: 0.55, radius: 0.03, group: 'hair', fit: hairFit,
  });
});

for (const [S, s] of [['L', 1], ['R', -1]]) {
  // 어깨 앞으로 내려오는 옆머리
  chain(`side${S}_`, 'head', [[0.102, 1.33, 0.02], [0.114, 1.245, 0.05], [0.13, 1.16, 0.07], [0.144, 1.07, 0.066]].map((p) => sided(p, s)), {
    stiffness: 1.15, drag: 0.3, gravity: 0.5, radius: 0.016, group: 'hair', fit: hairFit,
  });
  // 볼 옆으로 내려오는 긴 앞머리
  chain(`cheek${S}_`, 'head', [[0.088, 1.408, 0.036], [0.096, 1.342, 0.034], [0.094, 1.288, 0.034]].map((p) => sided(p, s)), {
    stiffness: 2.6, drag: 0.4, gravity: 0.3, radius: 0.008, group: 'bang', fit: hairFit,
  });
  chain(`bang${S}_`, 'head', [[0.042, 1.452, 0.066], [0.046, 1.384, 0.08]].map((p) => sided(p, s)), {
    stiffness: 4.2, drag: 0.45, gravity: 0.2, radius: 0.006, group: 'bang', fit: hairFit,
  });
  chain(`earring${S}_`, 'head', [[0.0835, 1.354, -0.006], [0.0835, 1.327, -0.006]].map((p) => sided(p, s)), {
    stiffness: 1.2, drag: 0.25, gravity: 0.9, radius: 0.004, group: 'small', fit: headFit,
  });
  chain(`neckTail${S}_`, 'chest', [[0.006, 1.21, 0.07], [0.036, 1.15, 0.08]].map((p) => sided(p, s)), {
    stiffness: 3.2, drag: 0.4, gravity: 0.5, radius: 0.006, group: 'cloth',
  });
  chain(`backTail${S}_`, 'hips', [0.05, 0.34, 0.64].map((v) => sided(skirtPoint(171 * DEG, v, 0.012), s)), {
    stiffness: 2.2, drag: 0.36, gravity: 0.5, radius: 0.012, group: 'cloth',
  });
  // 소매 주름
  const arm = (d, out) => sided([SHOULDER[0] + ARM_DIR[0] * d + out, SHOULDER[1] + ARM_DIR[1] * d, SHOULDER[2]], s);
  chain(`elbowFrill${S}_`, `upperArm${S}`, [arm(UPPER_ARM - 0.012, 0), arm(UPPER_ARM + 0.03, 0)], {
    stiffness: 5.5, drag: 0.5, gravity: 0.25, radius: 0, group: 'small',
  });
  chain(`cuffFrill${S}_`, `lowerArm${S}`, [arm(UPPER_ARM + FOREARM - 0.016, 0), arm(UPPER_ARM + FOREARM + 0.024, 0)], {
    stiffness: 5.5, drag: 0.5, gravity: 0.25, radius: 0, group: 'small',
  });
}
chain('bangC_', 'head', [[0, 1.458, 0.076], [0, 1.386, 0.09]], { stiffness: 4.2, drag: 0.45, gravity: 0.2, radius: 0.006, group: 'bang', fit: hairFit });
chain('ahoge_', 'head', [[0.004, 1.51, 0.006], [0.016, 1.526, 0.02]], { stiffness: 5, drag: 0.5, gravity: 0.05, radius: 0, group: 'small', fit: hairFit });
// 머리 장식 리본의 늘어진 끈 두 가닥
chain('ribbonA_', 'head', [[0.131, 1.452, 0.037], [0.143, 1.397, 0.043], [0.149, 1.341, 0.045]], { stiffness: 2.8, drag: 0.32, gravity: 0.4, radius: 0.006, group: 'cloth', fit: headFit });
chain('ribbonB_', 'head', [[0.139, 1.454, 0.031], [0.165, 1.411, 0.029], [0.191, 1.363, 0.025]], { stiffness: 3.4, drag: 0.32, gravity: 0.3, radius: 0.006, group: 'cloth', fit: headFit });
// 치마 앞의 꽃 달린 끈
chain('strap_', 'hips', [0.02, 0.38, 0.66].map((v) => skirtPoint(32 * DEG, v, 0.01)), { stiffness: 2.6, drag: 0.36, gravity: 0.6, radius: 0.012, group: 'cloth' });

/* ---------- 부딪힘 ---------- */

// 스프링 끝이 파고들지 못하게 막는 캡슐. 뼈에 붙어 움직인다. a, b 는 쉬는 자세의 자리다.
export const COLLIDERS = [
  { bone: 'head', a: headFit([0, 1.39, -0.004]), b: headFit([0, 1.39, -0.004]), r: 0.1 * HEAD_FIT.scale, groups: ['hair', 'cloth'] },
  { bone: 'neck', a: [0, 1.25, -0.012], b: [0, 1.3, -0.012], r: 0.03, groups: ['hair'] },
  { bone: 'chest', a: [0.03, 1.15, 0.0], b: [-0.03, 1.15, 0.0], r: 0.078, groups: ['hair', 'cloth'] },
  { bone: 'chest', a: [0.06, 1.2, -0.006], b: [-0.06, 1.2, -0.006], r: 0.05, groups: ['hair'] },
  { bone: 'spine', a: [0, 1.02, -0.002], b: [0, 0.96, -0.002], r: 0.07, groups: ['hair', 'cloth'] },
  // 소매가 부풀어 있어 팔보다 넉넉하게 잡는다.
  { bone: 'upperArmL', a: SHOULDER, b: ELBOW, r: 0.06, groups: ['hair'] },
  { bone: 'upperArmR', a: mirror(SHOULDER), b: mirror(ELBOW), r: 0.06, groups: ['hair'] },
  { bone: 'lowerArmL', a: ELBOW, b: WRIST, r: 0.05, groups: ['hair'] },
  { bone: 'lowerArmR', a: mirror(ELBOW), b: mirror(WRIST), r: 0.05, groups: ['hair'] },
  { bone: 'upperLegL', a: HIP, b: KNEE, r: 0.056, groups: ['skirt'] },
  { bone: 'upperLegR', a: mirror(HIP), b: mirror(KNEE), r: 0.056, groups: ['skirt'] },
  { bone: 'hips', a: [0.04, 0.88, 0], b: [-0.04, 0.88, 0], r: 0.085, groups: ['skirt', 'cloth'] },
];

// 사슬 이름으로 뼈 번호를 찾는다.
export const chainByName = (name) => CHAINS.find((c) => c.name === name);

// 좌우를 뒤집을 때 짝이 되는 뼈 번호
export const MIRROR = BONES.map((b, i) => {
  let name = b.name;
  let m = name.match(/^(.*)L(_\d+)?$/);
  if (m) name = `${m[1]}R${m[2] ?? ''}`;
  else {
    m = name.match(/^(.*)R(_\d+)?$/);
    if (m && B[`${m[1]}L${m[2] ?? ''}`] !== undefined) name = `${m[1]}L${m[2] ?? ''}`;
  }
  m = b.name.match(/^skirt(\d+)_(\d+)$/);
  if (m) name = `skirt${(SKIRT.sectors - Number(m[1])) % SKIRT.sectors}_${m[2]}`;
  m = b.name.match(/^back(\d+)_(\d+)$/);
  if (m) name = `back${BACK_ANGLES.length - 1 - Number(m[1])}_${m[2]}`;
  return B[name] ?? i;
});

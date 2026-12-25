// 모션. 뼈마다 시간에 따른 회전 값을 적어 두고 사이를 부드럽게 잇는다.
// 회전 값은 [가로축, 세로축, 앞뒤축, 뼈 방향 비틀기](도)이고 팔·손은 왼쪽 기준으로 적는다(오른쪽은 좌우를 뒤집어 쓴다).
// 왼팔 기준: 앞뒤축 + 는 옆으로 들기, 가로축 - 는 앞으로 들기.
import { clamp, lerp, smoothstep } from './math.js';

const ease = (k) => k * k * k * (k * (k * 6 - 15) + 10);

// keys: [[시각, 값...], ...] 를 t 에서 읽는다.
function track(keys, t) {
  if (t <= keys[0][0]) return keys[0].slice(1);
  const last = keys[keys.length - 1];
  if (t >= last[0]) return last.slice(1);
  let i = 0;
  while (t > keys[i + 1][0]) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  const k = ease((t - a[0]) / (b[0] - a[0]));
  const out = [];
  for (let c = 1; c < a.length; c += 1) out.push(lerp(a[c], b[c] ?? a[c], k));
  return out;
}

const pulse = (t, a, b, c, d) => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));

// 손 모양: [나머지 손가락 굽힘, 검지 굽힘, 엄지 굽힘]
export const HANDS = {
  relax: [16, 10, 8],
  open: [2, 0, -6],
  fist: [82, 84, 34],
  point: [84, -2, 36],
  pinch: [52, 44, 30],
};

function blank() {
  return {
    bones: {},
    hips: [0, 0, 0],
    rootY: 0,
    rootYaw: 0,
    footL: { pos: [0, 0, 0], pitch: 0, yaw: 0 },
    footR: { pos: [0, 0, 0], pitch: 0, yaw: 0 },
    handL: null,
    handR: null,
    face: null,
    faceMix: 0,
    faceExtra: null,
    grab: 0,
    look: 1,
    blinkHold: false,
  };
}

const add = (o, name, v) => {
  const cur = o.bones[name] || [0, 0, 0, 0];
  o.bones[name] = [cur[0] + (v[0] || 0), cur[1] + (v[1] || 0), cur[2] + (v[2] || 0), cur[3] + (v[3] || 0)];
};

// 왼쪽 기준 값을 오른쪽 뼈에 넣을 때 쓴다.
const flip = (v) => [v[0] || 0, -(v[1] || 0), -(v[2] || 0), -(v[3] || 0)];
const both = (o, name, v) => {
  add(o, `${name}L`, v);
  add(o, `${name}R`, flip(v));
};
const mixHand = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));

export const MOTIONS = [
  {
    id: 'wave',
    name: '손 흔들기',
    dur: 3.4,
    eval(t, o) {
      const up = pulse(t, 0.05, 0.55, 2.65, 3.3);
      const swing = Math.sin((t - 0.5) * Math.PI * 2 * 2.1) * pulse(t, 0.45, 0.8, 2.5, 2.8);
      add(o, 'shoulderR', flip([0, 0, 9 * up]));
      add(o, 'upperArmR', flip([-14 * up, -10 * up, 98 * up, 0]));
      add(o, 'lowerArmR', flip([-6 * up, 0, 62 * up + 15 * swing, 74 * up]));
      add(o, 'handR', flip([0, 0, 6 * up + 13 * Math.sin((t - 0.62) * Math.PI * 2 * 2.1) * pulse(t, 0.5, 0.8, 2.5, 2.8), 0]));
      o.handR = mixHand(HANDS.relax, HANDS.open, up);
      add(o, 'upperArmL', [3 * up, 0, -3 * up, 0]);
      add(o, 'chest', [0, -3 * up, 2.5 * up + 0.8 * swing]);
      add(o, 'spine', [0, -2 * up, 1.5 * up]);
      add(o, 'head', [0, 0, -7 * up + 1.2 * swing]);
      o.hips = [0.008 * up, 0, 0];
      o.face = 'happy';
      o.faceMix = pulse(t, 0.2, 0.45, 2.6, 2.95);
    },
  },
  {
    id: 'nod',
    name: '끄덕이기',
    dur: 2.3,
    eval(t, o) {
      const x = track([[0, 0], [0.28, -4], [0.62, 17], [0.98, -2], [1.32, 14], [1.75, -1], [2.3, 0]], t)[0];
      add(o, 'head', [x * 0.72, 0, 0]);
      add(o, 'neck', [x * 0.28, 0, 0]);
      add(o, 'chest', [x * 0.14, 0, 0]);
      o.faceExtra = { openL: 1 - 0.75 * clamp(x / 17, 0, 1), openR: 1 - 0.75 * clamp(x / 17, 0, 1), mouthCurve: 0.95 };
      o.faceMix = pulse(t, 0.1, 0.4, 1.7, 2.1);
      o.look = 1 - 0.6 * pulse(t, 0.1, 0.4, 1.7, 2.2);
    },
  },
  {
    id: 'tilt',
    name: '갸웃하기',
    dur: 2.9,
    eval(t, o) {
      const k = pulse(t, 0.1, 0.6, 2.1, 2.8);
      const over = Math.sin(clamp((t - 0.1) / 0.75, 0, 1) * Math.PI) * 3;
      add(o, 'head', [-2 * k, 7 * k, -15 * k - over]);
      add(o, 'neck', [0, 2 * k, -5 * k]);
      add(o, 'chest', [0, 2 * k, 3.5 * k]);
      add(o, 'spine', [0, 0, 2 * k]);
      // 검지를 턱 가까이로 올린다.
      add(o, 'shoulderL', [0, 0, 4 * k]);
      add(o, 'upperArmL', [-35 * k, 0, -15 * k, 0]);
      add(o, 'lowerArmL', [-140 * k, 0, -40 * k, 0]);
      o.handL = mixHand(HANDS.relax, HANDS.point, k);
      o.hips = [-0.006 * k, 0, 0];
      o.faceExtra = { browY: 0.4, browCurve: 0.8, mouthW: 0.42, mouthOpen: 0.45, mouthCurve: 0.1, mouthRound: 1, wide: 1.04 };
      o.faceMix = k;
    },
  },
  {
    id: 'jump',
    name: '폴짝 뛰기',
    dur: 2.5,
    eval(t, o) {
      // 두 번 뛴다. 공중에 떠 있는 동안은 포물선을 그린다.
      const hop = (t0, t1, h) => (t > t0 && t < t1 ? h * 4 * ((t - t0) / (t1 - t0)) * (1 - (t - t0) / (t1 - t0)) : 0);
      const air = hop(0.34, 0.8, 0.105) + hop(1.02, 1.56, 0.14);
      const crouch = track([[0, 0], [0.3, 1], [0.42, 0], [0.8, 0], [0.92, 0.85], [1.08, 0], [1.56, 0], [1.72, 1], [2.1, 0], [2.5, 0]], t)[0];
      const inAir = clamp(air / 0.05, 0, 1);
      o.rootY = air;
      o.hips = [0, -0.05 * crouch + 0.012 * inAir, -0.012 * crouch];
      const arms = pulse(t, 0.2, 0.55, 1.55, 2.05);
      const lift = arms * (0.72 + 0.28 * inAir);
      both(o, 'shoulder', [0, 0, 10 * lift]);
      both(o, 'upperArm', [-14 * lift, 0, 104 * lift, 0]);
      both(o, 'lowerArm', [-10 * lift, 0, 52 * lift - 14 * crouch * arms, 60 * lift]);
      o.handL = mixHand(HANDS.relax, HANDS.open, arms);
      o.handR = o.handL;
      add(o, 'chest', [7 * crouch - 6 * inAir, 0, 0]);
      add(o, 'spine', [5 * crouch - 3 * inAir, 0, 0]);
      add(o, 'head', [-5 * crouch - 6 * inAir, 0, 0]);
      for (const f of [o.footL, o.footR]) {
        f.pitch = 30 * inAir;
        f.pos = [0, 0.03 * inAir, -0.02 * inAir];
      }
      o.face = 'happy';
      o.faceMix = pulse(t, 0.15, 0.4, 1.9, 2.3);
    },
  },
  {
    id: 'surprised',
    name: '놀라기',
    dur: 2.7,
    eval(t, o) {
      const k = pulse(t, 0.02, 0.2, 1.75, 2.5);
      const jolt = Math.exp(-(((t - 0.16) / 0.12) ** 2));
      o.rootY = 0.03 * jolt;
      o.hips = [0, 0.004 * k, -0.012 * k];
      add(o, 'chest', [-8 * k - 4 * jolt, 0, 0]);
      add(o, 'spine', [-4 * k, 0, 0]);
      add(o, 'head', [-4 * k - 5 * jolt, 0, 0]);
      both(o, 'shoulder', [0, 0, 10 * k + 6 * jolt]);
      both(o, 'upperArm', [-30 * k, 0, -10 * k + 6 * jolt, 0]);
      both(o, 'lowerArm', [-126 * k, 0, -42 * k, 0]);
      o.handL = mixHand(HANDS.relax, HANDS.open, k);
      o.handR = o.handL;
      o.face = 'surprised';
      o.faceMix = pulse(t, 0, 0.12, 1.85, 2.4);
      o.blinkHold = t < 1.6;
    },
  },
  {
    id: 'sad',
    name: '시무룩',
    dur: 3.6,
    eval(t, o) {
      const k = pulse(t, 0.1, 0.9, 2.7, 3.5);
      const sigh = Math.sin(clamp((t - 1.1) / 1.3, 0, 1) * Math.PI);
      add(o, 'head', [19 * k - 3 * sigh, 0, -5 * k]);
      add(o, 'neck', [7 * k, 0, 0]);
      add(o, 'chest', [9 * k - 4 * sigh, 0, 0]);
      add(o, 'spine', [5 * k, 0, 0]);
      both(o, 'shoulder', [0, 6 * k, -6 * k + 4 * sigh]);
      // 팔은 치마 바깥에 둔 채 힘없이 늘어뜨린다.
      both(o, 'upperArm', [-3 * k, 0, 7 * k, 0]);
      both(o, 'lowerArm', [-5 * k, 0, 3 * k, 0]);
      both(o, 'hand', [0, 0, -10 * k, 0]);
      o.hips = [0, -0.012 * k, -0.006 * k];
      o.face = 'sad';
      o.faceMix = pulse(t, 0.1, 0.5, 2.8, 3.3);
      o.look = 1 - 0.75 * k;
    },
  },
  {
    id: 'angry',
    name: '화내기',
    dur: 3.4,
    eval(t, o) {
      const k = pulse(t, 0.05, 0.4, 2.8, 3.3);
      const shake = Math.sin(t * Math.PI * 2 * 7) * pulse(t, 0.5, 0.65, 1.15, 1.35);
      const stomp = pulse(t, 0.45, 0.62, 0.7, 0.78);
      const turn = pulse(t, 1.7, 2.0, 2.65, 3.05);
      both(o, 'shoulder', [0, 0, 9 * k]);
      both(o, 'upperArm', [12 * k, 0, 3 * k + 1.5 * shake, 0]);
      both(o, 'lowerArm', [-3 * k, 0, 3 * k + 1.5 * shake, 0]);
      both(o, 'hand', [0, 0, 14 * k, 0]);
      o.handL = mixHand(HANDS.relax, HANDS.fist, k);
      o.handR = o.handL;
      add(o, 'chest', [9 * k - 4 * turn, -4 * turn, 0]);
      add(o, 'spine', [5 * k, 0, 0]);
      add(o, 'head', [-7 * k - 5 * turn, -30 * turn, 3 * turn + 1.2 * shake]);
      o.hips = [0, -0.006 * k, 0.012 * k];
      o.footR.pos = [0, 0.045 * stomp, 0.02 * stomp];
      o.footR.pitch = -8 * stomp;
      o.face = 'angry';
      o.faceMix = pulse(t, 0.05, 0.3, 2.85, 3.25);
      o.faceExtra = { puff: 1 - turn * 0.2, openL: 0.92 * (1 - turn), openR: 0.92 * (1 - turn), mouthW: lerp(0.56, 0.46, turn) };
      o.look = 1 - turn;
    },
  },
  {
    id: 'wink',
    name: '윙크',
    dur: 2.6,
    eval(t, o) {
      const k = pulse(t, 0.05, 0.5, 1.85, 2.5);
      const pop = Math.exp(-(((t - 0.62) / 0.16) ** 2));
      add(o, 'head', [-3 * k, -6 * k, 10 * k + 3 * pop]);
      add(o, 'neck', [0, -2 * k, 3 * k]);
      add(o, 'chest', [-2 * k, -5 * k, -3 * k]);
      add(o, 'spine', [0, -3 * k, -2 * k]);
      o.hips = [0.01 * k, 0.004 * pop, 0];
      // 오른손을 볼 옆으로 올린다.
      add(o, 'shoulderR', flip([0, 0, 7 * k]));
      add(o, 'upperArmR', flip([-30 * k, 22 * k, 30 * k, 0]));
      add(o, 'lowerArmR', flip([-112 * k, 0, 30 * k, 30 * k]));
      add(o, 'handR', flip([0, 0, 12 * k, 0]));
      o.handR = mixHand(HANDS.relax, HANDS.point, k);
      add(o, 'upperArmL', [6 * k, 0, 5 * k, 0]);
      o.face = 'blink';
      o.faceMix = pulse(t, 0.4, 0.58, 1.6, 1.85);
      o.blinkHold = t > 0.2 && t < 2.0;
    },
  },
  {
    id: 'spin',
    name: '한 바퀴 돌기',
    dur: 2.9,
    eval(t, o) {
      const yaw = track([[0, 0], [0.34, -22], [1.62, 372], [2.05, 357], [2.4, 360], [2.9, 360]], t)[0];
      const fast = pulse(t, 0.34, 0.7, 1.4, 1.75);
      o.rootYaw = yaw;
      const dip = track([[0, 0], [0.3, 1], [0.6, 0], [1.6, 0], [1.85, 0.7], [2.3, 0], [2.9, 0]], t)[0];
      o.hips = [0, -0.03 * dip + 0.01 * fast, 0];
      o.rootY = 0.012 * fast;
      both(o, 'upperArm', [-4 * fast, 0, 34 * fast, 0]);
      both(o, 'lowerArm', [0, 0, 8 * fast, 0]);
      o.handL = mixHand(HANDS.relax, HANDS.open, fast);
      o.handR = o.handL;
      add(o, 'chest', [4 * dip - 3 * fast, 0, 0]);
      add(o, 'head', [-3 * fast, 12 * pulse(t, 0.1, 0.34, 0.5, 0.8) - 8 * pulse(t, 1.5, 1.7, 2.0, 2.4), 0]);
      // 오른발을 살짝 들고 왼발을 축으로 돈다.
      o.footR.pos = [0.012 * fast, 0.035 * fast, -0.03 * fast];
      o.footR.pitch = 26 * fast;
      o.footL.pitch = 10 * fast;
      o.footL.pos = [0, 0.012 * fast, 0];
      o.face = 'happy';
      o.faceMix = pulse(t, 0.4, 0.7, 2.0, 2.4);
      o.look = 1 - pulse(t, 0.2, 0.4, 1.9, 2.3);
    },
  },
  {
    id: 'curtsy',
    name: '치마 잡고 인사',
    dur: 3.8,
    eval(t, o) {
      const hold = pulse(t, 0.15, 0.75, 2.75, 3.6);
      const bow = pulse(t, 0.7, 1.4, 2.2, 2.9);
      both(o, 'shoulder', [0, 0, 4 * hold]);
      both(o, 'upperArm', [4 * hold, 0, 17 * hold + 5 * bow, 0]);
      both(o, 'lowerArm', [-10 * hold, 0, 5 * hold, 0]);
      both(o, 'hand', [0, 0, -18 * hold, 0]);
      o.handL = mixHand(HANDS.relax, HANDS.pinch, hold);
      o.handR = o.handL;
      o.grab = hold;
      o.hips = [0.006 * bow, -0.075 * bow, -0.01 * bow];
      add(o, 'spine', [4 * bow, 0, 0]);
      add(o, 'chest', [7 * bow, 0, 0]);
      add(o, 'neck', [5 * bow, 0, 0]);
      add(o, 'head', [13 * bow, 0, 3 * bow]);
      // 오른발을 뒤로 빼 발끝으로 딛는다.
      const step = pulse(t, 0.45, 0.95, 2.5, 3.1);
      const liftR = Math.sin(clamp((t - 0.45) / 0.5, 0, 1) * Math.PI) + Math.sin(clamp((t - 2.5) / 0.6, 0, 1) * Math.PI);
      o.footR.pos = [0.058 * step, 0.03 * liftR + 0.03 * step, -0.15 * step];
      o.footR.pitch = 42 * step;
      o.footR.yaw = -14 * step;
      o.footL.yaw = 8 * step;
      o.faceExtra = { openL: 1 - bow, openR: 1 - bow, smileL: 0.45 * bow, smileR: 0.45 * bow, mouthCurve: 1, mouthW: 1.0, blush: 1 };
      o.faceMix = pulse(t, 0.3, 0.8, 2.7, 3.3);
      o.look = 1 - 0.8 * bow;
    },
  },
];

export const MOTION_BY_ID = Object.fromEntries(MOTIONS.map((m) => [m.id, m]));

export function evalMotion(def, t) {
  const o = blank();
  if (def) def.eval(clamp(t, 0, def.dur), o);
  return o;
}

// 두 모션 결과를 섞는다. k 가 1 이면 b.
export function blendMotion(a, b, k) {
  if (k >= 1) return b;
  if (k <= 0) return a;
  const o = blank();
  const names = new Set([...Object.keys(a.bones), ...Object.keys(b.bones)]);
  for (const n of names) {
    const x = a.bones[n] || [0, 0, 0, 0];
    const y = b.bones[n] || [0, 0, 0, 0];
    o.bones[n] = [lerp(x[0], y[0], k), lerp(x[1], y[1], k), lerp(x[2], y[2], k), lerp(x[3], y[3], k)];
  }
  o.hips = a.hips.map((v, i) => lerp(v, b.hips[i], k));
  o.rootY = lerp(a.rootY, b.rootY, k);
  o.rootYaw = b.rootYaw;
  for (const f of ['footL', 'footR']) {
    o[f] = { pos: a[f].pos.map((v, i) => lerp(v, b[f].pos[i], k)), pitch: lerp(a[f].pitch, b[f].pitch, k), yaw: lerp(a[f].yaw, b[f].yaw, k) };
  }
  for (const h of ['handL', 'handR']) {
    const x = a[h] || HANDS.relax;
    const y = b[h] || HANDS.relax;
    o[h] = x.map((v, i) => lerp(v, y[i], k));
  }
  o.grab = lerp(a.grab, b.grab, k);
  o.look = lerp(a.look, b.look, k);
  o.face = b.face;
  o.faceExtra = b.faceExtra;
  o.faceMix = b.faceMix * k;
  o.blinkHold = b.blinkHold;
  return o;
}

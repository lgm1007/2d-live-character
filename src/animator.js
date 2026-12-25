// 대기 동작, 시선 따라가기, 모션, 표정을 합쳐 뼈대의 자세를 정한다.
import { DEG, clamp, damp, lerp, mix3, qAxis, qEuler, qMul, smoothstep, wobble } from './math.js';
import { ANKLE, B, BONES, CHAINS, HEAD_CENTER, WRIST, mirror } from './model/rig.js';
import { FACE } from './model/head.js';
import { Face, FACES, faceValues } from './face.js';
import { HANDS, MOTIONS, MOTION_BY_ID, blendMotion, evalMotion } from './motions.js';

const BLEND = 0.32; // 모션이 바뀔 때 섞이는 시간(초)
const IDLE = { id: 'idle', name: '대기' };

// 뼈 방향으로 비틀 때 쓰는 축(쉬는 자세)
const AXIS = {};
for (const b of BONES) {
  const child = BONES.find((c) => c.parent === B[b.name] && c.kind === 'fk');
  if (child) {
    const d = [child.pos[0] - b.pos[0], child.pos[1] - b.pos[1], child.pos[2] - b.pos[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    AXIS[b.name] = [d[0] / l, d[1] / l, d[2] / l];
  }
}
// 손은 팔과 같은 방향
AXIS.handL = AXIS.lowerArmL;
AXIS.handR = AXIS.lowerArmR;

const FK = BONES.filter((b) => b.kind === 'fk').map((b) => b.name);
const skirtChain = (k) => CHAINS.findIndex((c) => c.name === `skirt${k}_`);

export class Animator {
  constructor(skeleton) {
    this.skel = skeleton;
    this.face = new Face(FACE);
    this.time = 0;
    this.calm = false; // 움직임 줄이기
    // 시선: 목표와 부위별로 늦게 따라가는 값
    this.look = { x: 0, y: 0, active: false };
    this.eye = [0, 0];
    this.headLook = [0, 0];
    this.bodyLook = [0, 0];
    this.glance = null; // 혼자 둘러볼 때 보는 곳
    this.glanceAt = 4;
    // 모션
    this.cur = null; // { def, t }
    this.prev = null; // 섞여 나가는 이전 모션의 결과
    this.mix = 1;
    this.onchange = null;
    // 표정
    this.faceId = 'normal';
    this.blinkAt = 1.2;
    this.blinkT = -1;
    this.blinkTwice = false;
    // 보는 각도
    this.viewYaw = 0; // 지금 각도(도)
    this.viewTarget = 0;
    this.spin = 0;
    this.debugPose = null;
    this.out = evalMotion(null, 0);
  }

  get motionId() {
    return this.cur ? this.cur.def.id : IDLE.id;
  }

  get motionName() {
    return this.cur ? this.cur.def.name : IDLE.name;
  }

  play(id) {
    const def = MOTION_BY_ID[id] || MOTIONS.find((m) => m.name === id);
    if (!def) {
      if (id === 'idle' || id === IDLE.name) this.stop();
      return false;
    }
    this.prev = this.out;
    this.mix = 0;
    this.cur = { def, t: 0 };
    this.faceLocked = false;
    if (this.onchange) this.onchange(def.id, def.name);
    return true;
  }

  stop() {
    if (!this.cur) return;
    this.prev = this.out;
    this.mix = 0;
    this.cur = null;
    if (this.onchange) this.onchange(IDLE.id, IDLE.name);
  }

  setFace(id) {
    if (!FACES.some((f) => f.id === id)) return false;
    this.faceId = id;
    this.faceLocked = true; // 고른 표정이 진행 중인 모션의 표정보다 앞선다.
    return true;
  }

  setLook(x, y, active = true) {
    this.look.x = clamp(x, -1, 1);
    this.look.y = clamp(y, -1, 1);
    this.look.active = active;
  }

  update(dt) {
    const skel = this.skel;
    this.time += dt;
    const t = this.time;
    const calm = this.calm ? 0.35 : 1;

    /* ----- 모션 ----- */
    let out;
    if (this.cur) {
      this.cur.t += dt;
      if (this.cur.t >= this.cur.def.dur) {
        this.cur = null;
        out = evalMotion(null, 0);
        if (this.onchange) this.onchange(IDLE.id, IDLE.name);
      } else out = evalMotion(this.cur.def, this.cur.t);
    } else out = evalMotion(null, 0);
    if (this.mix < 1) {
      this.mix = Math.min(1, this.mix + dt / BLEND);
      const k = this.mix * this.mix * (3 - 2 * this.mix);
      out = blendMotion(this.prev, out, k);
    }
    this.out = out;

    // 한 바퀴 도는 각은 모션이 끊겨도 가까운 정면으로 이어서 돌아온다.
    if (this.cur && this.cur.def.id === 'spin') this.spin = out.rootYaw;
    else {
      const home = Math.round(this.spin / 360) * 360;
      this.spin = damp(this.spin, home, 7, dt);
      if (Math.abs(this.spin - home) < 0.02) this.spin = 0;
    }
    this.viewYaw = damp(this.viewYaw, this.viewTarget, 6.5, dt);

    /* ----- 시선 ----- */
    // 몸이 카메라를 등지면 따라가지 않는다.
    let turned = ((this.viewYaw + this.spin) % 360 + 540) % 360 - 180;
    const facing = smoothstep(125, 60, Math.abs(turned));
    let lx = 0;
    let ly = 0;
    if (this.look.active) {
      lx = this.look.x;
      ly = this.look.y;
      this.glanceAt = t + 5;
      this.glance = null;
    } else if (!this.calm && !this.cur) {
      // 따라갈 포인터가 없으면 가끔 혼자 주변을 둘러본다.
      if (this.glance && t > this.glance.until) {
        this.glance = null;
        this.glanceAt = t + 3.5 + Math.random() * 4.5;
      }
      if (!this.glance && t > this.glanceAt) {
        this.glance = { x: (Math.random() * 2 - 1) * 0.62, y: Math.random() * 0.5 - 0.18, until: t + 1.3 + Math.random() * 1.2 };
      }
      if (this.glance) {
        lx = this.glance.x;
        ly = this.glance.y;
      }
    }
    const gain = out.look * facing;
    // 정면으로 돌아올 때는 천천히 움직인다.
    const slow = this.look.active ? 1 : 0.5;
    this.eye[0] = damp(this.eye[0], lx * gain, 16 * slow, dt);
    this.eye[1] = damp(this.eye[1], ly * gain, 16 * slow, dt);
    this.headLook[0] = damp(this.headLook[0], lx * gain, 5.2 * slow, dt);
    this.headLook[1] = damp(this.headLook[1], ly * gain, 5.2 * slow, dt);
    this.bodyLook[0] = damp(this.bodyLook[0], lx * gain, 2.6 * slow, dt);
    this.bodyLook[1] = damp(this.bodyLook[1], ly * gain, 2.6 * slow, dt);
    // 몸이 옆으로 돌아가 있으면 고개를 카메라 쪽으로 조금 돌린다.
    turned = clamp(turned, -110, 110);
    const back = -turned * 0.42 * facing * out.look;
    const hx = this.headLook[0];
    const hy = this.headLook[1];
    const bx = this.bodyLook[0];
    const by = this.bodyLook[1];

    /* ----- 자세 모으기 ----- */
    const P = {};
    for (const n of FK) P[n] = [0, 0, 0, 0];
    const put = (n, x, y, z, tw = 0) => {
      const p = P[n];
      p[0] += x;
      p[1] += y;
      p[2] += z;
      p[3] += tw;
    };
    // 숨쉬기와 미세한 흔들림
    const breath = Math.sin((t * Math.PI * 2) / 3.7);
    const breath2 = Math.sin((t * Math.PI * 2) / 3.7 - 0.7);
    const sw = wobble(t * 0.55, 1) * calm;
    const sw2 = wobble(t * 0.47, 5) * calm;
    put('chest', -1.1 * breath, 0, 0.5 * sw);
    put('spine', 0.5 * breath, 0, -0.9 * sw);
    put('neck', 0.4 * breath2, 0, 0.4 * sw2);
    put('head', 0.5 * breath2 + 0.7 * wobble(t * 0.4, 9) * calm, 0.9 * wobble(t * 0.33, 12) * calm, 1.1 * sw2);
    put('shoulderL', 0, 0, 1.1 * breath);
    put('shoulderR', 0, 0, -1.1 * breath);
    // 원화의 선 자세: 팔을 조금 벌리고 아래팔은 그보다 살짝 더 바깥으로 둔다.
    put('upperArmL', 0.8 * sw2, 0, 4 - 0.9 * breath + 0.7 * sw);
    put('upperArmR', 0.8 * sw, 0, -4 + 0.9 * breath + 0.7 * sw2);
    put('lowerArmL', -3 - 1.2 * sw, 0, -4);
    put('lowerArmR', -3 - 1.2 * sw2, 0, 4);
    // 시선 따라가기: 눈, 머리, 상체 순으로 늦게 따라간다.
    const headYaw = clamp(hx * 17 + back, -40, 40);
    put('head', -hy * 8.5, headYaw * 0.64, -hx * 3.2);
    put('neck', -hy * 4, headYaw * 0.36, -hx * 1.3);
    put('chest', -by * 2.6, bx * 5, -bx * 1.2);
    put('spine', -by * 1.2, bx * 2.6, 0);
    put('hips', 0, bx * 1.2, 0);
    // 모션
    for (const [n, v] of Object.entries(out.bones)) if (P[n]) put(n, v[0], v[1], v[2], v[3]);
    // 손가락
    for (const [S, s] of [['L', 1], ['R', -1]]) {
      const h = out[`hand${S}`] || HANDS.relax;
      const idle = 2 * wobble(t * 0.6, s * 7) * calm;
      put(`fingers1${S}`, 0, 0, -s * (h[0] * 0.55 + idle));
      put(`fingers2${S}`, 0, 0, -s * (h[0] * 0.75 + idle));
      put(`index1${S}`, 0, 0, -s * (h[1] * 0.55 + idle));
      put(`index2${S}`, 0, 0, -s * (h[1] * 0.75 + idle));
      put(`thumb${S}`, -h[2] * 0.25, s * h[2] * 0.5, -s * h[2] * 0.7);
    }
    if (this.debugPose) for (const [n, v] of Object.entries(this.debugPose)) if (P[n]) put(n, v[0] || 0, v[1] || 0, v[2] || 0, v[3] || 0);

    for (const n of FK) {
      const p = P[n];
      let q = qEuler(p[0] * DEG, p[1] * DEG, p[2] * DEG);
      if (p[3] && AXIS[n]) q = qMul(q, qAxis(AXIS[n], p[3] * DEG));
      skel.q[B[n]] = q;
    }
    // 뿌리: 보는 각도와 도는 각, 뛰어오른 높이
    skel.q[B.root] = qEuler(0, (this.viewYaw + this.spin) * DEG, 0);
    skel.t[B.root] = [0, out.rootY, 0];
    skel.t[B.hips] = [out.hips[0] + 0.0045 * sw + bx * 0.007, out.hips[1] + 0.0018 * breath, out.hips[2]];
    for (const [S, s] of [['L', 1], ['R', -1]]) {
      const f = out[`foot${S}`];
      const target = skel.feet[S];
      target.pos = [ANKLE[0] * s + f.pos[0] * s, ANKLE[1] + f.pos[1], ANKLE[2] + f.pos[2]];
      target.q = qEuler(f.pitch * DEG, f.yaw * s * DEG, 0);
    }

    // 치마를 손으로 잡았을 때: 양옆 치맛자락의 끝을 손 쪽으로 당긴다.
    skel.pulls.length = 0;
    if (out.grab > 0.01) {
      skel.solveBody();
      for (const [S, s, sectors] of [['L', 1, [3, 2, 4]], ['R', -1, [9, 10, 8]]]) {
        const tip = skel.point(B[`hand${S}`], [(WRIST[0] + 0.02) * s, WRIST[1] - 0.062, WRIST[2] + 0.006]);
        sectors.forEach((k, i) => {
          const pull = out.grab * (i === 0 ? 0.6 : 0.2);
          const dz = i === 0 ? 0 : i === 1 ? 0.09 : -0.09;
          skel.pulls.push({ chain: skirtChain(k), seg: 1, target: [tip[0] + 0.01 * s, tip[1] - 0.045, tip[2] + dz], weight: pull });
        });
      }
    }
    skel.wind = [0.012 * wobble(t * 0.9, 3) * calm, 0, 0.012 * wobble(t * 0.7, 8) * calm];
    skel.update(dt);

    /* ----- 표정 ----- */
    let values = faceValues(this.faceId);
    if (!this.faceLocked && out.faceMix > 0.001) {
      const target = { ...(out.face ? faceValues(out.face) : values), ...(out.faceExtra || {}) };
      const mixed = {};
      for (const key of Object.keys(values)) mixed[key] = lerp(values[key], target[key], out.faceMix);
      values = mixed;
    }
    if (!this.cur) this.faceLocked = false;
    this.face.setTarget(values);
    // 깜빡임: 간격이 고르지 않고 가끔 두 번 잇달아 깜빡인다.
    const winking = this.face.target.openL < 0.3 !== this.face.target.openR < 0.3;
    if (this.blinkT < 0 && t >= this.blinkAt && !out.blinkHold && !winking) {
      this.blinkT = 0;
    }
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const b = this.blinkT;
      this.face.blink = b < 0.07 ? b / 0.07 : b < 0.11 ? 1 : Math.max(0, 1 - (b - 0.11) / 0.14);
      if (b > 0.25) {
        this.blinkT = -1;
        this.face.blink = 0;
        if (!this.blinkTwice && Math.random() < 0.22) {
          this.blinkTwice = true;
          this.blinkAt = t + 0.12;
        } else {
          this.blinkTwice = false;
          this.blinkAt = t + 1.6 + Math.random() * 3.6;
        }
      }
    }
    // 눈동자는 머리가 따라온 만큼 덜 움직인다.
    this.face.gaze[0] = clamp(this.eye[0] * 0.26 - hx * 0.1, -0.2, 0.2);
    this.face.gaze[1] = clamp(this.eye[1] * 0.17 - hy * 0.06, -0.12, 0.13);
    this.face.update(dt);
  }

  // 머리 가운데의 지금 자리(머리카락 명암의 기준)
  headCenter() {
    return this.skel.point(B.head, HEAD_CENTER);
  }

  // 카메라가 담아야 할 범위: 가장 높은 곳과 좌우로 가장 먼 곳(미터)
  extent(floor) {
    const s = this.skel;
    let top = s.wp[B.head][1] + 0.26;
    let wide = 0;
    for (const S of ['L', 'R']) {
      const tip = s.point(B[`hand${S}`], [WRIST[0] * (S === 'L' ? 1 : -1) * 1.1, WRIST[1] - 0.07, WRIST[2]]);
      top = Math.max(top, tip[1] + 0.05);
      if (tip[1] > floor + 0.05) wide = Math.max(wide, Math.abs(tip[0]) + 0.05);
    }
    return { top, wide };
  }

  feet() {
    const s = this.skel;
    const l = s.point(B.footL, [ANKLE[0] + 0.004, 0, ANKLE[2] + 0.045]);
    const r = s.point(B.footR, [-ANKLE[0] - 0.004, 0, ANKLE[2] + 0.045]);
    return new Float32Array([l[0], l[2], Math.max(0, l[1]), 0, r[0], r[2], Math.max(0, r[1]), 0]);
  }
}

export { mirror, mix3 };

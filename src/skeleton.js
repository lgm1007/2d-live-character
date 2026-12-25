// 뼈대의 자세를 계산한다. 몸은 회전값으로, 다리는 발의 자리에서 거꾸로, 머리카락과 천은 스프링으로 움직인다.
import { add, addScaled, clamp, cross, dot, length, mCompose, mix3, normalize, orthogonal, qBetween, qFromBasis, qMul, qRotate, scale, sub } from './math.js';
import { ANKLE, B, BONES, CHAINS, COLLIDERS, HIP, KNEE } from './model/rig.js';

const STEP = 1 / 60; // 스프링을 계산하는 간격(초)
const GRAVITY = [0, -1, 0];

// 방향 dir 과 무릎이 향하는 쪽 pole 로 다리 뼈의 회전을 만든다.
function legBasis(dir, pole) {
  const y = scale(dir, -1);
  const z = orthogonal(pole, y);
  const x = cross(y, z);
  return qFromBasis(x, y, z);
}

const conj = (q) => [-q[0], -q[1], -q[2], q[3]];

export class Skeleton {
  constructor() {
    this.n = BONES.length;
    this.rest = BONES.map((b) => b.pos);
    this.local = BONES.map((b) => (b.parent < 0 ? b.pos : sub(b.pos, BONES[b.parent].pos)));
    this.q = BONES.map(() => [0, 0, 0, 1]); // 부모 기준 회전
    this.t = BONES.map(() => [0, 0, 0]); // 부모 기준 추가 이동
    this.wq = BONES.map(() => [0, 0, 0, 1]); // 세계 기준 회전
    this.wp = BONES.map((b) => b.pos.slice()); // 세계 기준 위치
    this.skin = new Float32Array(this.n * 16);
    this.tmp = new Float32Array(16);
    // 발목의 목표(뿌리 뼈 기준)와 발의 회전
    this.feet = {
      L: { pos: ANKLE.slice(), q: [0, 0, 0, 1] },
      R: { pos: [-ANKLE[0], ANKLE[1], ANKLE[2]], q: [0, 0, 0, 1] },
    };
    this.legs = ['L', 'R'].map((S) => {
      const s = S === 'L' ? 1 : -1;
      const hip = [HIP[0] * s, HIP[1], HIP[2]];
      const knee = [KNEE[0] * s, KNEE[1], KNEE[2]];
      const ankle = [ANKLE[0] * s, ANKLE[1], ANKLE[2]];
      const d1 = sub(knee, hip);
      const d2 = sub(ankle, knee);
      return {
        S,
        upper: B[`upperLeg${S}`],
        lower: B[`lowerLeg${S}`],
        foot: B[`foot${S}`],
        l1: length(d1),
        l2: length(d2),
        rest1: conj(legBasis(normalize(d1), [0, 0, 1])),
        rest2: conj(legBasis(normalize(d2), [0, 0, 1])),
      };
    });
    this.chains = CHAINS.map((c) => {
      const segs = c.joints.map((bone, j) => {
        const d = sub(c.points[j + 1], c.points[j]);
        return { bone, axis: normalize(d), len: length(d), cur: c.points[j + 1].slice(), prev: c.points[j + 1].slice() };
      });
      const colliders = COLLIDERS.filter((k) => k.groups.includes(c.group)).map((k) => COLLIDERS.indexOf(k));
      return { ...c, segs, colliders };
    });
    this.colliders = COLLIDERS.map((c) => ({
      bone: B[c.bone],
      la: sub(c.a, BONES[B[c.bone]].pos),
      lb: sub(c.b, BONES[B[c.bone]].pos),
      r: c.r,
      a: c.a.slice(),
      b: c.b.slice(),
    }));
    this.pulls = []; // { chain, seg, target, weight }: 스프링 끝을 특정 자리로 끌어당긴다.
    this.acc = 0;
    this.wind = [0, 0, 0];
    this.needReset = true;
    this.kneeBias = 0; // 무릎이 벌어지는 정도
  }

  // 몸의 뼈를 부모에서 자식 순으로 계산한다.
  solveBody() {
    const { wq, wp, q, t, local } = this;
    for (let i = 0; i < this.n; i += 1) {
      const b = BONES[i];
      if (b.kind !== 'fk') continue;
      if (b.parent < 0) {
        wq[i] = q[i];
        wp[i] = add(local[i], t[i]);
      } else {
        const p = b.parent;
        wq[i] = qMul(wq[p], q[i]);
        wp[i] = add(wp[p], qRotate(wq[p], add(local[i], t[i])));
      }
    }
  }

  // 엉덩이와 발목의 자리로 무릎을 정한다.
  solveLegs() {
    const { wq, wp } = this;
    const root = B.root;
    const hips = B.hips;
    for (const leg of this.legs) {
      const hip = add(wp[hips], qRotate(wq[hips], this.local[leg.upper]));
      const f = this.feet[leg.S];
      const ankle = add(wp[root], qRotate(wq[root], f.pos));
      const footQ = qMul(wq[root], f.q);
      const d = sub(ankle, hip);
      const full = length(d);
      const dist = clamp(full, 0.02, leg.l1 + leg.l2 - 0.0004);
      const dir = scale(d, 1 / (full || 1));
      const a = (leg.l1 * leg.l1 - leg.l2 * leg.l2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, leg.l1 * leg.l1 - a * a));
      // 무릎은 발끝이 향하는 쪽으로 굽는다.
      const s = leg.S === 'L' ? 1 : -1;
      const fwd = qRotate(footQ, normalize([this.kneeBias * s, 0, 1]));
      const pole = orthogonal(fwd, dir);
      const knee = add(addScaled(hip, dir, a), scale(pole, h));
      const end = addScaled(hip, dir, dist);
      wq[leg.upper] = qMul(legBasis(normalize(sub(knee, hip)), pole), leg.rest1);
      wp[leg.upper] = hip;
      wq[leg.lower] = qMul(legBasis(normalize(sub(end, knee)), pole), leg.rest2);
      wp[leg.lower] = knee;
      wq[leg.foot] = footQ;
      wp[leg.foot] = end;
    }
  }

  updateColliders() {
    for (const c of this.colliders) {
      c.a = add(this.wp[c.bone], qRotate(this.wq[c.bone], c.la));
      c.b = add(this.wp[c.bone], qRotate(this.wq[c.bone], c.lb));
    }
  }

  collide(p, chain) {
    let out = p;
    for (const k of chain.colliders) {
      const c = this.colliders[k];
      const ab = sub(c.b, c.a);
      const l2 = dot(ab, ab);
      const h = l2 > 1e-9 ? clamp(dot(sub(out, c.a), ab) / l2, 0, 1) : 0;
      const near = addScaled(c.a, ab, h);
      const d = sub(out, near);
      const dist = length(d);
      const r = c.r + chain.radius;
      if (dist < r && dist > 1e-6) out = addScaled(near, d, r / dist);
    }
    return out;
  }

  // 사슬 하나를 따라가며 fn(seg, 마디 위치, 부모 회전, 쉬는 방향) 을 부른다. fn 은 끝점을 돌려준다.
  walkChain(chain, fn) {
    const { wq, wp } = this;
    let pq = wq[chain.anchor];
    let pp = wp[chain.anchor];
    for (const seg of chain.segs) {
      const jp = add(pp, qRotate(pq, this.local[seg.bone]));
      const restDir = qRotate(pq, seg.axis);
      const tail = fn(seg, jp, restDir);
      const dir = normalize(sub(tail, jp));
      const q = qMul(qBetween(restDir, dir), pq);
      wq[seg.bone] = q;
      wp[seg.bone] = jp;
      pq = q;
      pp = jp;
    }
  }

  resetSprings() {
    for (const chain of this.chains) {
      this.walkChain(chain, (seg, jp, restDir) => {
        const tail = addScaled(jp, restDir, seg.len);
        seg.cur = tail;
        seg.prev = tail.slice();
        return tail;
      });
    }
    this.acc = 0;
    this.needReset = false;
  }

  stepSprings() {
    for (let c = 0; c < this.chains.length; c += 1) {
      const chain = this.chains[c];
      const keep = 1 - chain.drag;
      this.walkChain(chain, (seg, jp, restDir) => {
        const cur = seg.cur;
        const prev = seg.prev;
        const k = chain.stiffness * STEP;
        const g = chain.gravity * STEP;
        let next = [
          cur[0] + (cur[0] - prev[0]) * keep + restDir[0] * k + GRAVITY[0] * g + this.wind[0] * STEP,
          cur[1] + (cur[1] - prev[1]) * keep + restDir[1] * k + GRAVITY[1] * g + this.wind[1] * STEP,
          cur[2] + (cur[2] - prev[2]) * keep + restDir[2] * k + GRAVITY[2] * g + this.wind[2] * STEP,
        ];
        for (const pull of this.pulls) {
          if (pull.chain === c && chain.segs[pull.seg] === seg) next = mix3(next, pull.target, pull.weight);
        }
        next = addScaled(jp, normalize(sub(next, jp)), seg.len);
        if (chain.colliders.length) {
          const hit = this.collide(next, chain);
          if (hit !== next) next = addScaled(jp, normalize(sub(hit, jp)), seg.len);
        }
        seg.prev = cur;
        seg.cur = next;
        return next;
      });
    }
  }

  // dt 만큼 진행하고 모든 뼈의 세계 자세와 스킨 행렬을 구한다.
  update(dt) {
    this.solveBody();
    this.solveLegs();
    this.updateColliders();
    if (this.needReset || dt > 0.25) this.resetSprings();
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 4) {
      this.stepSprings();
      this.acc -= STEP;
      steps += 1;
    }
    if (this.acc >= STEP) this.acc = 0;
    // 계산 간격 사이는 앞뒤 값을 섞어 매끄럽게 한다.
    const alpha = this.acc / STEP;
    for (const chain of this.chains) {
      this.walkChain(chain, (seg) => mix3(seg.prev, seg.cur, alpha));
    }
    const { wq, wp, rest, skin, tmp } = this;
    for (let i = 0; i < this.n; i += 1) {
      const off = qRotate(wq[i], rest[i]);
      mCompose(tmp, wq[i], [wp[i][0] - off[0], wp[i][1] - off[1], wp[i][2] - off[2]]);
      skin.set(tmp, i * 16);
    }
  }

  // 쉬는 자세의 점 p 가 뼈 bone 을 따라 지금 어디에 있는지
  point(bone, p) {
    return add(this.wp[bone], qRotate(this.wq[bone], sub(p, this.rest[bone])));
  }
}

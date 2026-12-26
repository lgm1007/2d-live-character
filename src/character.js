// 캐릭터의 상태: 시선, 표정, 모션, 숨쉬기와 깜빡임, 머리카락의 흔들림.
// 프레임마다 update 를 부르면 rig.js 가 쓰는 매개변수가 params 에 채워진다.

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ease = (k) => k * k * (3 - 2 * k);
// 0 에서 올라가 머물다가 0 으로 돌아오는 꼴
const hold = (k, a = 0.25, b = 0.75) => (k < a ? ease(k / a) : k > b ? ease((1 - k) / (1 - b)) : 1);
const fade = (k) => Math.sin(Math.PI * clamp(k, 0, 1)) ** 0.6;

// 표정이 바꾸는 값. 적지 않은 값은 원화 그대로다(눈을 뜨고 입을 벌려 웃는 얼굴).
const NEUTRAL = { eyeL: 1, eyeR: 1, arc: 0, lidTilt: 0, wide: 0, mouthOpen: 1, mouthForm: 0, mouthWide: 1, browLift: 0, browTilt: 0 };
export const FACES = [
  { id: 'normal', name: '기본', en: 'Normal', values: {} },
  { id: 'happy', name: '기쁨', en: 'Happy', values: { eyeL: 0, eyeR: 0, arc: 1, browLift: 0.4, mouthWide: 1.1 } },
  { id: 'surprised', name: '놀람', en: 'Surprised', values: { wide: 0.13, mouthWide: 0.6, mouthForm: -0.35, browLift: 1 } },
  { id: 'sad', name: '슬픔', en: 'Sad', values: { eyeL: 0.84, eyeR: 0.84, lidTilt: 0.85, mouthOpen: 0.1, mouthForm: -1, mouthWide: 0.9, browLift: 0.3, browTilt: 1 } },
  { id: 'angry', name: '화남', en: 'Angry', values: { eyeL: 0.84, eyeR: 0.84, lidTilt: -0.9, mouthOpen: 0.12, mouthForm: -0.75, mouthWide: 0.82, browLift: -0.7, browTilt: -1 } },
  { id: 'blink', name: '눈 감기', en: 'Blink', values: { eyeL: 0, eyeR: 0, arc: 0.35, mouthOpen: 0.34, mouthWide: 0.7, mouthForm: -0.15 } },
];

// 모션: k 는 0~1 로 흐르는 진행도. 고개(ax 좌우, ay 위아래, az 기울기), 몸(bx 기울기, by 뛰어오름)에 더해진다.
export const MOTIONS = [
  { id: 'shake', name: '도리도리', dur: 1.8, at: (k) => ({ ax: 0.9 * Math.sin(k * TAU * 3) * fade(k), az: 0.12 * Math.sin(k * TAU * 3 + 0.6) * fade(k) }) },
  { id: 'nod', name: '끄덕이기', dur: 1.5, at: (k) => ({ ay: 0.85 * Math.max(0, Math.sin(k * TAU * 2)) ** 0.8 * fade(k) - 0.1 * fade(k), by: -2.5 * Math.max(0, Math.sin(k * TAU * 2)) * fade(k) }) },
  { id: 'tilt', name: '갸웃', dur: 2.2, at: (k) => ({ az: 0.95 * hold(k), ax: 0.25 * hold(k), bx: 0.2 * hold(k), blink: k > 0.42 && k < 0.5 ? 1 : 0 }) },
  { id: 'jump', name: '깡충', dur: 1.5, at: (k) => ({ by: 17 * Math.abs(Math.sin(k * TAU)) ** 0.75 * fade(k), ay: -0.25 * Math.sin(k * TAU * 2) * fade(k) }), face: 'happy' },
  { id: 'surprised', name: '깜짝', dur: 1.7, at: (k) => ({ by: 12 * Math.exp(-k * 9) * Math.sin(Math.min(1, k * 7) * Math.PI), ay: -0.45 * hold(k, 0.08, 0.7), bx: -0.15 * hold(k, 0.08, 0.7) }), face: 'surprised' },
  { id: 'sad', name: '시무룩', dur: 2.8, at: (k) => ({ ay: 0.7 * hold(k), az: -0.25 * hold(k), by: -5 * hold(k), bx: 0.12 * Math.sin(k * TAU) * hold(k) }), face: 'sad' },
  { id: 'angry', name: '토라짐', dur: 2.4, at: (k) => ({ ax: -0.75 * hold(k, 0.18, 0.78), az: 0.3 * hold(k, 0.18, 0.78), ay: -0.2 * hold(k, 0.18, 0.78), by: 4 * Math.max(0, Math.sin(k * TAU * 4)) * (k < 0.25 ? 1 : 0) }), face: 'angry' },
  { id: 'wink', name: '윙크', dur: 1.7, at: (k) => ({ az: -0.5 * hold(k, 0.2, 0.75), ax: 0.2 * hold(k, 0.2, 0.75), winkL: hold(k, 0.22, 0.7), by: 3 * Math.sin(clamp(k * 4, 0, 1) * Math.PI) }) },
  { id: 'sway', name: '흔들흔들', dur: 3.2, at: (k) => ({ bx: 0.85 * Math.sin(k * TAU * 2) * fade(k), az: 0.5 * Math.sin(k * TAU * 2 - 0.5) * fade(k), by: 3 * Math.abs(Math.sin(k * TAU * 2)) * fade(k) }), face: 'happy' },
  { id: 'bow', name: '인사', dur: 2.4, at: (k) => ({ ay: 1.05 * hold(k, 0.3, 0.68), by: -11 * hold(k, 0.3, 0.68), blink: hold(k, 0.3, 0.68) > 0.6 ? 1 : 0 }) },
];

// 따라가는 값: 목표를 향해 용수철처럼 움직인다.
class Spring {
  constructor(freq, damping = 1) {
    this.w = freq;
    this.z = damping;
    this.x = 0;
    this.v = 0;
  }

  step(target, dt) {
    const a = this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v;
    this.v += a * dt;
    this.x += this.v * dt;
    return this.x;
  }
}

export class Character {
  constructor() {
    this.params = { ax: 0, ay: 0, az: 0, bx: 0, by: 0, breath: 0, gx: 0, gy: 0, swayL: 0, swayR: 0, tipL: 0, tipR: 0, swayY: 0, ...NEUTRAL };
    this.look = { x: 0, y: 0, active: false };
    this.calm = false; // 움직임 줄이기
    this.time = 0;
    this.faceId = 'normal';
    this.face = { ...NEUTRAL };
    this.motion = null;
    this.motionTime = 0;
    this.blinkAt = 1.6;
    this.blink = 0;
    this.onchange = null;
    this.s = {
      gx: new Spring(16), gy: new Spring(16),
      ax: new Spring(7.5), ay: new Spring(7.5), az: new Spring(5.5),
      bx: new Spring(3.6), by: new Spring(30, 0.9),
      // 머리카락: 뿌리 쪽과 끝 쪽, 왼쪽과 오른쪽이 조금씩 다른 빠르기로 흔들린다.
      nearL: new Spring(8.6, 0.32), nearR: new Spring(9.4, 0.34),
      tipL: new Spring(5.2, 0.24), tipR: new Spring(5.7, 0.26),
      hairY: new Spring(9, 0.3),
    };
  }

  get motionId() {
    return this.motion ? this.motion.id : 'idle';
  }

  get motionName() {
    return this.motion ? this.motion.name : '대기';
  }

  play(id) {
    const m = MOTIONS.find((x) => x.id === id || x.name === id);
    if (!m) {
      if (id === 'idle' || id === '대기') this.stop();
      return false;
    }
    this.motion = m;
    this.motionTime = 0;
    if (this.onchange) this.onchange(m.id, m.name);
    return true;
  }

  stop() {
    if (!this.motion) return;
    this.motion = null;
    if (this.onchange) this.onchange('idle', '대기');
  }

  setFace(id) {
    if (!FACES.some((f) => f.id === id)) return false;
    this.faceId = id;
    return true;
  }

  setLook(x, y, active = true) {
    this.look.x = clamp(x, -1, 1);
    this.look.y = clamp(y, -1, 1);
    this.look.active = active;
  }

  update(dt) {
    const p = this.params;
    const s = this.s;
    this.time += dt;
    const t = this.time;
    const amount = this.calm ? 0.35 : 1;

    // 모션
    let add = {};
    let faceId = this.faceId;
    if (this.motion) {
      this.motionTime += dt;
      const k = this.motionTime / this.motion.dur;
      if (k >= 1) this.stop();
      else {
        add = this.motion.at(k);
        if (this.motion.face) faceId = this.motion.face;
      }
    }

    // 시선: 눈이 먼저 가고, 고개가 따라가고, 몸이 가장 늦게 기운다.
    const lx = this.look.active ? this.look.x : 0;
    const ly = this.look.active ? this.look.y : 0;
    const idle = this.calm ? 0 : 1;
    p.gx = s.gx.step(lx, dt);
    p.gy = s.gy.step(-ly, dt);
    p.ax = s.ax.step(clamp(lx * 0.85 + (add.ax ?? 0) * amount + 0.035 * Math.sin(t * 0.63) * idle, -1.1, 1.1), dt);
    p.ay = s.ay.step(clamp(-ly * 0.8 + (add.ay ?? 0) * amount + 0.03 * Math.sin(t * 0.47 + 1) * idle, -1.1, 1.1), dt);
    p.az = s.az.step(clamp(lx * 0.2 + (add.az ?? 0) * amount + 0.05 * Math.sin(t * 0.39 + 2) * idle, -1.1, 1.1), dt);
    p.bx = s.bx.step(lx * 0.24 + (add.bx ?? 0) * amount, dt);
    p.by = s.by.step((add.by ?? 0) * amount, dt);
    p.breath = 0.5 - 0.5 * Math.cos((t * TAU) / 3.6);

    // 표정: 목표 값으로 부드럽게 옮겨 간다.
    const target = { ...NEUTRAL, ...FACES.find((f) => f.id === faceId).values };
    const rate = 1 - Math.exp(-dt * 13);
    for (const key of Object.keys(NEUTRAL)) this.face[key] += (target[key] - this.face[key]) * rate;

    // 깜빡임: 2~6초마다 한 번. 가끔 두 번 잇달아 깜빡인다.
    if (t > this.blinkAt) {
      const since = t - this.blinkAt;
      const len = 0.26;
      this.blink = since < len ? Math.sin((since / len) * Math.PI) ** 0.7 : 0;
      if (since >= len) this.blinkAt = t + (Math.random() < 0.18 ? 0.12 : 2 + Math.random() * 4);
    } else this.blink = 0;
    const shut = Math.max(this.blink, add.blink ?? 0);
    const wink = add.winkL ?? 0;
    for (const key of Object.keys(NEUTRAL)) p[key] = this.face[key];
    p.eyeL = this.face.eyeL * (1 - Math.max(shut, wink));
    p.eyeR = this.face.eyeR * (1 - shut);
    if (wink > 0) {
      p.arc = Math.max(p.arc, wink);
      p.mouthForm += 0.5 * wink;
    }
    // 눈을 거의 감았으면 눈동자는 움직이지 않는다.
    const openness = Math.min(p.eyeL, p.eyeR);
    p.gx *= clamp(openness * 2 - 0.4, 0, 1);
    p.gy *= clamp(openness * 2 - 0.4, 0, 1);

    // 머리카락: 머리가 움직인 만큼 늦게 따라오고, 가만히 있을 때는 바람에 조금 흔들린다.
    const anchor = (p.ax * 20 + p.az * 26 + p.bx * 13) / 30;
    const wind = idle * 0.02;
    p.swayL = clamp(s.nearL.step(anchor, dt) - anchor + wind * Math.sin(t * 1.1), -1, 1);
    p.swayR = clamp(s.nearR.step(anchor, dt) - anchor + wind * Math.sin(t * 1.27 + 1.7), -1, 1);
    p.tipL = clamp(s.tipL.step(anchor, dt) - anchor + wind * 1.6 * Math.sin(t * 0.83 + 0.4), -1.2, 1.2);
    p.tipR = clamp(s.tipR.step(anchor, dt) - anchor + wind * 1.6 * Math.sin(t * 0.91 + 2.6), -1.2, 1.2);
    const lift = (p.by + p.ay * -6) / 9;
    p.swayY = clamp(lift - s.hairY.step(lift, dt), -1.5, 1.5);
    return p;
  }
}

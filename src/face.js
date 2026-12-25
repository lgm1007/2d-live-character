// 표정. 눈, 눈썹, 입의 값 묶음을 정해 두고 그 사이를 부드럽게 오간다.
import { damp } from './math.js';

// open: 눈을 뜬 정도(왼쪽·오른쪽), smile: 감은 눈이 위로 휘는 정도, lidTop/lidSlope: 윗눈꺼풀이 덮는 높이와 기울기(9 는 덮지 않음)
// iris: 홍채 크기, wide: 눈 크기, browY/browAngle/browCurve: 눈썹의 높이·기울기·휨
// mouthW/mouthOpen/mouthCurve/mouthRound: 입의 너비·벌린 정도·입꼬리·둥글기
const BASE = {
  openL: 1, openR: 1, smileL: 0, smileR: 0, lidTop: 1.6, lidSlope: 0, iris: 1, wide: 1,
  browY: 0, browAngle: -0.08, browCurve: 0.55,
  mouthW: 0.62, mouthOpen: 0, mouthCurve: 0.75, mouthRound: 0,
  blush: 0.75, puff: 0, spark: 1, gazeY: 0,
};

export const FACES = [
  { id: 'normal', name: '기본', en: 'Normal', values: {} },
  { id: 'happy', name: '기쁨', en: 'Happy', values: { openL: 0, openR: 0, smileL: 1, smileR: 1, browY: 0.3, browCurve: 0.85, mouthW: 1.12, mouthOpen: 1, mouthCurve: 0.55, blush: 1 } },
  { id: 'surprised', name: '놀람', en: 'Surprised', values: { wide: 1.13, iris: 0.8, browY: 0.62, browCurve: 0.85, mouthW: 0.4, mouthOpen: 0.6, mouthCurve: 0, mouthRound: 1, blush: 0.55 } },
  { id: 'sad', name: '슬픔', en: 'Sad', values: { openL: 0.9, openR: 0.9, lidTop: 0.7, lidSlope: -0.32, browY: 0.16, browAngle: -0.46, browCurve: 0.15, mouthW: 0.46, mouthCurve: -0.85, blush: 0.55, spark: 0.4, gazeY: -0.05 } },
  { id: 'angry', name: '화남', en: 'Angry', values: { openL: 0.92, openR: 0.92, lidTop: 0.58, lidSlope: 0.44, browY: -0.42, browAngle: 0.52, browCurve: 0, mouthW: 0.4, mouthCurve: -1, blush: 0.95 } },
  { id: 'blink', name: '윙크', en: 'Blink', values: { openL: 0, smileL: 0.8, browY: 0.16, mouthW: 0.8, mouthOpen: 0.55, mouthCurve: 0.7, blush: 0.95 } },
];

const byId = Object.fromEntries(FACES.map((f) => [f.id, f]));

export function faceValues(id) {
  return { ...BASE, ...(byId[id] ? byId[id].values : {}) };
}

export class Face {
  constructor(layout) {
    this.now = { ...BASE };
    this.target = { ...BASE };
    this.blink = 0; // 깜빡임으로 감긴 정도
    this.gaze = [0, 0];
    this.uniforms = {
      a: new Float32Array([layout.zc, layout.R, layout.eyeX, layout.eyeY]),
      b: new Float32Array([layout.eyeR, layout.browDY, layout.mouthY, layout.noseY]),
      eyeP: new Float32Array(8),
      eyeQ: new Float32Array(8),
      brow: new Float32Array(8),
      mouth: new Float32Array(4),
      fx: new Float32Array(4),
    };
  }

  // values: 표정 값 묶음(일부만 있어도 된다)
  setTarget(values) {
    this.target = { ...BASE, ...values };
  }

  update(dt, rate = 14) {
    for (const key of Object.keys(BASE)) this.now[key] = damp(this.now[key], this.target[key], rate, dt);
    const n = this.now;
    const u = this.uniforms;
    const lid = 1 - this.blink;
    // 0 은 캐릭터의 오른쪽 눈(화면 왼쪽), 1 은 왼쪽 눈
    u.eyeP.set([n.openR * lid, n.smileR, -this.gaze[0], this.gaze[1] + n.gazeY, n.openL * lid, n.smileL, this.gaze[0], this.gaze[1] + n.gazeY]);
    u.eyeQ.set([n.lidTop, n.lidSlope, n.iris, n.wide, n.lidTop, n.lidSlope, n.iris, n.wide]);
    u.brow.set([n.browY, n.browAngle, n.browCurve, 0.6, n.browY, n.browAngle, n.browCurve, 0.6]);
    u.mouth.set([n.mouthW, n.mouthOpen, n.mouthCurve, n.mouthRound]);
    u.fx.set([n.blush, n.puff, n.spark, 0]);
  }
}

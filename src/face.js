// 표정. 눈, 눈썹, 입의 값 묶음을 정해 두고 그 사이를 부드럽게 오간다. 값이 바뀌면 얼굴 그림을 다시 그린다.
import { damp } from './math.js';
import { paintFace } from './facepaint.js';

// open: 눈을 뜬 정도(왼쪽·오른쪽), smile: 감은 눈이 위로 휘는 정도, lidTop/lidSlope: 윗눈꺼풀이 덮는 높이와 기울기(1.6 은 덮지 않음)
// iris: 홍채 크기, wide: 눈 크기, browY/browAngle/browCurve: 눈썹의 높이·기울기·휨
// mouthW/mouthOpen/mouthCurve/mouthRound: 입의 너비·벌린 정도·입꼬리·둥글기
const BASE = {
  openL: 1, openR: 1, smileL: 0, smileR: 0, lidTop: 1.6, lidSlope: 0, iris: 1, wide: 1,
  browY: 0, browAngle: -0.06, browCurve: 0.6,
  mouthW: 0.92, mouthOpen: 0, mouthCurve: 0.8, mouthRound: 0,
  blush: 0.8, puff: 0, spark: 1, gazeY: 0,
};

export const FACES = [
  { id: 'normal', name: '기본', en: 'Normal', values: {} },
  { id: 'happy', name: '기쁨', en: 'Happy', values: { openL: 0, openR: 0, smileL: 1, smileR: 1, browY: 0.3, browCurve: 0.9, mouthW: 1.5, mouthOpen: 1.3, mouthCurve: 0.7, blush: 1 } },
  { id: 'surprised', name: '놀람', en: 'Surprised', values: { wide: 1.12, iris: 0.84, browY: 0.6, browCurve: 0.9, mouthW: 0.5, mouthOpen: 0.52, mouthCurve: 0, mouthRound: 1, blush: 0.6 } },
  { id: 'sad', name: '슬픔', en: 'Sad', values: { openL: 0.92, openR: 0.92, lidTop: 0.37, lidSlope: -0.17, browY: 0.2, browAngle: -0.5, browCurve: 0.2, mouthW: 0.66, mouthCurve: -0.85, blush: 0.6, spark: 0.75, gazeY: -0.05 } },
  { id: 'angry', name: '화남', en: 'Angry', values: { openL: 0.94, openR: 0.94, lidTop: 0.3, lidSlope: 0.24, browY: -0.5, browAngle: 0.55, browCurve: 0, mouthW: 0.56, mouthCurve: -1, blush: 1 } },
  { id: 'blink', name: '윙크', en: 'Blink', values: { openL: 0, smileL: 0.85, browY: 0.16, mouthW: 1.15, mouthOpen: 0.8, mouthCurve: 0.75, blush: 1 } },
];

const byId = Object.fromEntries(FACES.map((f) => [f.id, f]));

export function faceValues(id) {
  return { ...BASE, ...(byId[id] ? byId[id].values : {}) };
}

export class Face {
  constructor(layout) {
    this.layout = layout;
    this.now = { ...BASE };
    this.target = { ...BASE };
    this.blink = 0; // 깜빡임으로 감긴 정도
    this.gaze = [0, 0];
    this.size = 1024; // 얼굴 그림의 한 변(픽셀)
    this.version = 0; // 그림이 바뀔 때마다 올라간다.
    this.key = '';
    this.canvas = null;
    this.lines = null; // 머리카락 위로 비치는 눈썹과 속눈썹만 그린 그림
    if (typeof document !== 'undefined') {
      this.canvas = document.createElement('canvas');
      this.lines = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d');
      this.lineCtx = this.lines.getContext('2d');
      this.resize(this.size);
    }
  }

  resize(n) {
    this.size = n;
    if (!this.canvas) return;
    for (const c of [this.canvas, this.lines]) {
      c.width = n;
      c.height = n;
    }
    this.key = '';
  }

  // values: 표정 값 묶음(일부만 있어도 된다)
  setTarget(values) {
    this.target = { ...BASE, ...values };
  }

  update(dt, rate = 14) {
    for (const key of Object.keys(BASE)) this.now[key] = damp(this.now[key], this.target[key], rate, dt);
    if (!this.canvas) return;
    // 값이 눈에 띄게 달라졌을 때만 다시 그린다.
    const n = this.now;
    let key = `${this.size}|${Math.round(this.blink * 40)}|${Math.round(this.gaze[0] * 300)}|${Math.round(this.gaze[1] * 300)}`;
    for (const k of Object.keys(BASE)) key += `|${Math.round(n[k] * 120)}`;
    if (key === this.key) return;
    this.key = key;
    paintFace(this.ctx, this.lineCtx, this.size, this.layout, n, this.gaze, this.blink);
    this.version += 1;
  }
}

// 그림을 움직이는 규칙. 좌표는 잘라 낸 원화의 화소 자리(가로 440, 세로 524)다.
// 레이어마다 격자를 깔고, 격자의 점을 아래 규칙으로 옮겨서 그린다. 아무것도 움직이지 않으면 원화 그대로다.

export const ART = { w: 440, h: 524 };

// 아래에서 위로 그리는 순서. step 은 격자 한 칸의 크기(화소).
export const LAYERS = [
  { name: 'body', step: 10 },
  { name: 'under', step: 8 }, // 얼굴 뒤로 조금 이어 그린 머리카락(얼굴이 움직일 때 틈이 보이지 않게)
  { name: 'face', step: 3 }, // 눈을 뺀 얼굴. 눈 자리는 살색으로 메워져 있다.
  { name: 'eyeL', step: 3 },
  { name: 'eyeR', step: 3 },
  // 감은 눈. 시트의 눈꺼풀 그림을 눈 자리에 맞춰 놓은 것으로, 눈을 감을 때만 보인다.
  { name: 'shutL', step: 4 },
  { name: 'shutR', step: 4 },
  { name: 'hair', step: 8 },
  // 눈썹. 이마 위와 앞머리 위에 걸쳐 있어서 머리카락보다 위에 그린다.
  { name: 'browL', step: 3 },
  { name: 'browR', step: 3 },
  // 가슴의 리본과 브로치. 몸과 똑같이 움직이지만 머리카락보다 앞에 있어서 따로 그린다.
  { name: 'bow', step: 10 },
  { name: 'orn', step: 6 },
];

// 얼굴의 기준: 두 눈동자의 가운데, 얼굴의 가로축(왼쪽 눈에서 오른쪽 눈으로)과 세로축(이마에서 턱으로)
const EYE_L = [156, 245.5];
const EYE_R = [263.6, 220];
const TILT = Math.atan2(EYE_R[1] - EYE_L[1], EYE_R[0] - EYE_L[0]);
const EX = [Math.cos(TILT), Math.sin(TILT)];
const EY = [-Math.sin(TILT), Math.cos(TILT)];
const MID = [(EYE_L[0] + EYE_R[0]) / 2, (EYE_L[1] + EYE_R[1]) / 2];
const MOUTH = [224.5, 300.5];
const NECK = [229, 350]; // 고개를 기울일 때의 중심(턱 밑)
// 머리를 타원체로 본다. 가운데일수록 앞으로 나와 있어서 고개를 돌릴 때 더 많이 움직인다.
const SKULL = { c: [MID[0] - EY[0] * 42, MID[1] - EY[1] * 42], a: 125, b: 165 };

export const HEAD = { eyeL: EYE_L, eyeR: EYE_R, mid: MID, mouth: MOUTH, neck: NECK, tilt: TILT, ex: EX, ey: EY };

// 오른쪽 가슴의 프릴 위에 얹힌 가는 머리카락 가닥(안으로 말린 두 가닥과 프릴 옆으로 내려오는 가닥)의 자리.
// 옷 위에 얹힌 머리카락이라 몸과 함께 움직이게 한다. 따로 흔들리면 가닥이 프릴의 테두리와 어긋나 끊겨 보인다.
// 가운데에서 rx, ry 안쪽은 완전히 몸을 따르고, 그 1.9배 거리까지 차츰 풀린다.
const REST = { c: [350, 428], rx: 36, ry: 24 };

// 얼굴 둘레. 얼굴과 목 바로 옆의 머리카락은 따로 흔들리지 않고 머리와 한 덩어리로 움직인다.
// 여기서 흔들리면 머리카락이 얼굴의 윤곽선에서 벌어졌다 겹쳤다 해서 턱과 뺨에 선의 자국이 생긴다.
// 가운데에서 rx, ry 안쪽은 흔들리지 않고, 그 1.5배 거리까지 차츰 풀린다.
const FACE_AREA = { c: [212, 248], rx: 105, ry: 112 };

// 움직임의 크기(화소, 도)
const YAW = 15;
const PITCH = 11;
const ROLL = (6.5 * Math.PI) / 180;
const SHIFT = 5;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// 점마다 한 번만 계산해 두는 값
// 0 depth: 머리 타원체에서의 앞뒤 자리(0 가장자리 ~ 1 가운데)
// 1 head: 머리를 따라 움직이는 정도
// 2 sway: 머리카락이 흔들리는 정도(끝으로 갈수록 크다)
// 3 side: 흔들림을 좌우 어느 묶음에서 받는가(0 왼쪽 ~ 1 오른쪽)
export const STATIC = 4;
export function prepare(kind, x, y, out, o) {
  const dx = x - SKULL.c[0];
  const dy = y - SKULL.c[1];
  const u = (dx * EX[0] + dy * EX[1]) / SKULL.a;
  const v = (dx * EY[0] + dy * EY[1]) / SKULL.b;
  const depth = Math.sqrt(Math.max(0, 1 - u * u - v * v));
  // 턱 아래로 내려갈수록 머리를 덜 따라간다.
  const below = (x - NECK[0]) * EY[0] + (y - NECK[1]) * EY[1];
  let head = 1;
  let sway = 0;
  let k = 1;
  if (kind === 'body' || kind === 'bow') {
    head = 0.32 * (1 - smooth(-12, 30, below)) * (1 - smooth(34, 60, Math.abs((x - NECK[0]) * EX[0] + (y - NECK[1]) * EX[1])));
    k = 0;
  } else if (kind === 'hair' || kind === 'under') {
    head = 1 - 0.86 * smooth(-10, 170, below);
    // 어깨에 얹힌 머리카락은 고개를 덜 따라간다. 얼굴이 기울어 있어서 왼쪽 어깨는 얼굴의 축으로 재면 턱보다 위가 되는데,
    // 그대로 두면 고개를 기울일 때 어깨 위의 머리카락이 통째로 들린다.
    head = Math.min(head, 1 - 0.62 * smooth(318, 430, y));
    sway = Math.max(0, (y - 165) / (ART.h - 165)) ** 1.45;
    sway *= smooth(1, 1.5, Math.hypot((x - FACE_AREA.c[0]) / FACE_AREA.rx, (y - FACE_AREA.c[1]) / FACE_AREA.ry));
    k = 1.12;
    const free = smooth(1, 1.9, Math.hypot((x - REST.c[0]) / REST.rx, (y - REST.c[1]) / REST.ry));
    head *= free;
    sway *= free;
  } else if (kind === 'orn') {
    sway = Math.max(0, (y - 150) / 140) ** 1.3 * 0.42;
    k = 1.12;
  }
  out[o] = depth * k;
  out[o + 1] = head;
  out[o + 2] = sway;
  out[o + 3] = smooth(150, 290, x);
}

// 눈 하나의 변형. 눈동자 가운데를 원점으로, 얼굴의 축을 따라 잰다.
// 감을 때는 윗속눈썹이 아랫눈꺼풀까지 내려오고 그 사이가 눌린다. 속눈썹의 두께는 그대로 둔다.
// rise: 다 감았을 때 아랫눈꺼풀이 올라오는 높이. 감긴 선이 눈의 가운데쯤(감은 눈 그림이 놓인 자리)에 오게 한다.
const LID = { top: -26, lash: 7, bottom: 25, rise: 15 };
function eye(px, py, c, open, arc, tilt, gx, gy, wide) {
  const dx = px - c[0];
  const dy = py - c[1];
  let u = dx * EX[0] + dy * EX[1];
  let v = dx * EY[0] + dy * EY[1];
  const au = Math.abs(u);
  if (au > 62) return null;
  const wu = 1;
  const u0 = u;
  const v0 = v;
  // 놀랄 때: 눈 둘레를 가운데에서 바깥으로 조금 키운다.
  if (wide !== 0) {
    const g = 1 + wide * (1 - smooth(26, 52, Math.hypot(u, v)));
    u *= g;
    v *= g;
  }
  // 눈동자: 눈을 뜬 자리 안에서만 밀리고 눈꺼풀에 닿는 곳에서는 0 이다.
  if (gx !== 0 || gy !== 0) {
    const b = Math.max(0, 1 - (u0 / 27) ** 2) * Math.max(0, 1 - ((v0 - 1) / 20) ** 2);
    u += gx * 5 * b;
    v += gy * 3.2 * b;
  }
  // 눈꺼풀. 화나거나 슬플 때는 윗눈꺼풀이 한쪽으로 기운다.
  const span = LID.bottom - LID.top - LID.lash;
  const down = Math.min(span, Math.max(0, span * (1 - open) + tilt * (u0 / 38) * 7));
  if (down > 0) {
    let moved = 0;
    if (v0 <= LID.top + LID.lash) moved = down;
    else if (v0 <= LID.bottom) moved = (down * (LID.bottom - v0)) / span;
    // 눈웃음: 감긴 선의 가운데가 위로 솟는다.
    const lift = arc * (down / span) * 7 * Math.max(0, 1 - (u0 / 36) ** 2);
    v += (moved - lift) * wu;
    // 윗눈꺼풀이 내려오는 만큼 아랫눈꺼풀도 조금 올라온다.
    v -= LID.rise * (down / span);
  }
  return [c[0] + u * EX[0] + v * EY[0], c[1] + u * EX[1] + v * EY[1]];
}

// 입. 원화의 입은 벌린 모양이다. 다물 때는 위아래로 누르고, 입꼬리는 올리거나 내린다.
function mouth(px, py, open, form, wide) {
  const dx = px - MOUTH[0];
  const dy = py - MOUTH[1];
  const u = dx * EX[0] + dy * EX[1];
  const v = dx * EY[0] + dy * EY[1];
  const au = Math.abs(u);
  const av = Math.abs(v);
  if (au > 40 || av > 30) return null;
  const wu = 1 - smooth(22, 36, au);
  const wv = 1 - smooth(12, 28, av);
  const inner = 11;
  const outer = 27;
  let nv = v;
  if (av <= inner) nv = v * open;
  else if (av <= outer) nv = Math.sign(v) * (inner * open + ((av - inner) * (outer - inner * open)) / (outer - inner));
  nv = v + (nv - v) * wu;
  // 입꼬리
  nv -= form * 4.5 * (Math.min(au, 24) / 20) ** 2 * wu * wv;
  nv += form * 1.2 * wu * wv;
  const nu = u * (1 + (wide - 1) * wu * wv);
  return [MOUTH[0] + nu * EX[0] + nv * EY[0], MOUTH[1] + nu * EX[1] + nv * EY[1]];
}

// 눈썹: 통째로 위아래로 움직이고 기운다. u 는 눈 가운데에서 잰 가로 자리.
function brow(px, py, c, lift, tilt) {
  const u = (px - c[0]) * EX[0] + (py - c[1]) * EX[1];
  return -lift * 4 + tilt * (u / 34) * 4;
}

// 레이어의 불투명도. 눈을 감으면 뜬 눈이 눌리면서 사라지고 감은 눈 그림이 나타난다.
export function opacity(kind, p) {
  // 바뀌는 구간은 좁게 잡는다. 넓으면 두 그림이 함께 옅게 보이는 화면이 길어져 눈이 회색으로 흐려진다.
  if (kind === 'eyeL') return smooth(0.1, 0.2, p.eyeL);
  if (kind === 'eyeR') return smooth(0.1, 0.2, p.eyeR);
  if (kind === 'shutL') return 1 - smooth(0.1, 0.2, p.eyeL);
  if (kind === 'shutR') return 1 - smooth(0.1, 0.2, p.eyeR);
  return 1;
}

/**
 * 한 레이어의 모든 점을 옮긴다.
 * rest: 원래 자리(x, y), stat: prepare 가 채운 값, out: 옮긴 자리, p: 지금의 매개변수
 */
export function deform(kind, rest, stat, out, p) {
  const n = rest.length / 2;
  const face = kind === 'face';
  const eyeL = kind === 'eyeL';
  const eyeR = kind === 'eyeR';
  const shut = kind === 'shutL' ? EYE_L : kind === 'shutR' ? EYE_R : null;
  const browEye = kind === 'browL' ? EYE_L : kind === 'browR' ? EYE_R : null;
  const cos = Math.cos(p.az * ROLL);
  const sin = Math.sin(p.az * ROLL);
  const eyesMoving = p.eyeL !== 1 || p.eyeR !== 1 || p.arc !== 0 || p.lidTilt !== 0 || p.gx !== 0 || p.gy !== 0 || p.wide !== 0;
  const mouthMoving = p.mouthOpen !== 1 || p.mouthForm !== 0 || p.mouthWide !== 1;
  const browMoving = p.browLift !== 0 || p.browTilt !== 0;
  for (let i = 0; i < n; i += 1) {
    let x = rest[i * 2];
    let y = rest[i * 2 + 1];
    const depth = stat[i * STATIC];
    const head = stat[i * STATIC + 1];
    const sway = stat[i * STATIC + 2];
    const side = stat[i * STATIC + 3];

    if ((eyeL || eyeR) && eyesMoving) {
      const moved = eyeL ? eye(x, y, EYE_L, p.eyeL, p.arc, -p.lidTilt, p.gx, p.gy, p.wide) : eye(x, y, EYE_R, p.eyeR, p.arc, p.lidTilt, p.gx, p.gy, p.wide);
      if (moved) [x, y] = moved;
    }
    if (shut) {
      // 감은 눈의 선: 웃을 때는 조금 더 솟고, 그냥 감을 때는 조금 눕는다.
      const u = (x - shut[0]) * EX[0] + (y - shut[1]) * EX[1];
      const bend = (2.2 - 4.4 * p.arc) * Math.max(0, 1 - (u / 40) ** 2);
      // 눈이 조금 떠 있을 때는 그만큼 위로 올려서, 바뀌는 동안 뜬 눈의 속눈썹과 같은 자리에 있게 한다.
      const rise = (LID.bottom - LID.top - LID.lash - LID.rise) * Math.min(0.3, kind === 'shutL' ? p.eyeL : p.eyeR);
      x += EY[0] * (bend - rise);
      y += EY[1] * (bend - rise);
    }
    if (face) {
      if (mouthMoving) {
        const m = mouth(x, y, p.mouthOpen, p.mouthForm, p.mouthWide);
        if (m) [x, y] = m;
      }
    }
    if (browEye && browMoving) {
      const d = brow(x, y, browEye, p.browLift, kind === 'browL' ? -p.browTilt : p.browTilt);
      x += d * EY[0];
      y += d * EY[1];
    }

    // 머리카락과 리본의 흔들림: 좌우 묶음이 따로 움직이고, 끝은 한 박자 늦게 따라온다.
    if (sway > 0) {
      const near = p.swayL * (1 - side) + p.swayR * side;
      const far = p.tipL * (1 - side) + p.tipR * side;
      x += (near * (1 - sway) + far * sway) * sway * 30;
      y += p.swayY * sway * 9;
    }

    // 고개: 앞으로 나온 곳일수록 많이 밀린다(돌리기, 끄덕이기). 그다음 목을 중심으로 기울인다.
    if (head > 0) {
      const mx = (p.ax * (YAW * depth + SHIFT)) * head;
      const my = (p.ay * (PITCH * depth + SHIFT * 0.6)) * head;
      x += EX[0] * mx + EY[0] * my;
      y += EX[1] * mx + EY[1] * my;
      if (p.az !== 0) {
        const rx = x - NECK[0];
        const ry = y - NECK[1];
        x += (rx * cos - ry * sin - rx) * head;
        y += (rx * sin + ry * cos - ry) * head;
      }
    }

    // 몸: 아래쪽을 붙잡은 채 좌우로 기울고, 숨을 쉬면 위쪽이 조금 들린다.
    const up = 1 - y / ART.h;
    x += p.bx * 13 * up ** 1.15;
    y -= p.breath * 2.2 * smooth(0, 0.42, up);
    y -= p.by;
    out[i * 2] = x;
    out[i * 2 + 1] = y;
  }
}

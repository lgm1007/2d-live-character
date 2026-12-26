// 그림을 움직이는 규칙. 좌표는 전신 원화에서 잘라 낸 그림의 화소 자리다. 화면에는 상반신만 잡는다.
// 캐릭터마다 다른 값(눈·입·목의 자리, 크기, 레이어)은 src/characters/ 의 설정에서 받는다.
// 레이어마다 격자를 깔고, 격자의 점을 아래 규칙으로 옮겨서 그린다. 아무것도 움직이지 않으면 원화 그대로다.

// 점마다 한 번만 계산해 두는 값의 개수
export const STATIC = 4;

export function makeRig(C) {
  const ART = C.art;
  // 움직임의 크기는 두 눈 사이가 110.6 화소인 그림을 기준으로 정해 두었다. scale 은 이 그림의 두 눈 사이가 그 몇 배인가다.
  const S = C.scale;
  // 몸이 기울 때 붙잡는 자리(허리 아래)
  const HIP = C.hip;
  // 아래에서 위로 그리는 순서. step 은 격자 한 칸의 크기(화소).
  const LAYERS = C.layers;

  // 얼굴의 기준: 두 눈동자의 가운데, 얼굴의 가로축(왼쪽 눈에서 오른쪽 눈으로)과 세로축(이마에서 턱으로)
  const EYE_L = C.eyeL;
  const EYE_R = C.eyeR;
  const TILT = Math.atan2(EYE_R[1] - EYE_L[1], EYE_R[0] - EYE_L[0]);
  const EX = [Math.cos(TILT), Math.sin(TILT)];
  const EY = [-Math.sin(TILT), Math.cos(TILT)];
  const MID = [(EYE_L[0] + EYE_R[0]) / 2, (EYE_L[1] + EYE_R[1]) / 2];
  const MOUTH = C.mouth;
  const NECK = C.neck; // 고개를 기울일 때의 중심(턱 밑)
  // 머리를 타원체로 본다. 가운데일수록 앞으로 나와 있어서 고개를 돌릴 때 더 많이 움직인다.
  const SKULL = { c: [MID[0] - EY[0] * 42 * S, MID[1] - EY[1] * 42 * S], a: 125 * S, b: 165 * S };

  const HEAD = { eyeL: EYE_L, eyeR: EYE_R, mid: MID, mouth: MOUTH, neck: NECK, tilt: TILT, ex: EX, ey: EY };

  // 옷 위에 얹힌 머리카락 가닥의 자리(rest). 몸과 함께 움직이게 한다. 가운데에서 rx, ry 안쪽은 완전히 몸을 따르고, 그 1.9배 거리까지 차츰 풀린다.
  const REST = C.rest ?? [];
  // 얼굴 둘레(faceArea). 얼굴과 목 바로 옆의 머리카락은 따로 흔들리지 않고 머리와 한 덩어리로 움직인다.
  // 여기서 흔들리면 머리카락이 얼굴의 윤곽선에서 벌어졌다 겹쳤다 해서 턱과 뺨에 선의 자국이 생긴다.
  // 가운데에서 rx, ry 안쪽은 흔들리지 않고, 그 1.5배 거리까지 차츰 풀린다.
  const FACE_AREA = C.faceArea;
  const HAIR = C.hair;
  // 입을 움직이는 정도. 원화의 입이 가는 선에 가까운 캐릭터는 다 누르면 입이 사라지므로 줄여 쓴다.
  const MOUTH_AMOUNT = C.mouthAmount ?? { open: 1, form: 1, wide: 1 };

  // 움직임의 크기(화소, 도)
  const YAW = 15 * S;
  const PITCH = 11 * S;
  const ROLL = (6.5 * Math.PI) / 180;
  const SHIFT = 5 * S;

  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  // 점마다 한 번만 계산해 두는 값
  // 0 depth: 머리 타원체에서의 앞뒤 자리(0 가장자리 ~ 1 가운데)
  // 1 head: 머리를 따라 움직이는 정도
  // 2 sway: 머리카락이 흔들리는 정도(끝으로 갈수록 크다)
  // 3 side: 흔들림을 좌우 어느 묶음에서 받는가(0 왼쪽 ~ 1 오른쪽)
  function prepare(kind, x, y, out, o) {
    const dx = x - SKULL.c[0];
    const dy = y - SKULL.c[1];
    const u = (dx * EX[0] + dy * EX[1]) / SKULL.a;
    const v = (dx * EY[0] + dy * EY[1]) / SKULL.b;
    const depth = Math.sqrt(Math.max(0, 1 - u * u - v * v));
    // 턱 아래로 내려갈수록 머리를 덜 따라간다.
    const below = (x - NECK[0]) * EY[0] + (y - NECK[1]) * EY[1];
    // 몸(목과 어깨)이 고개를 따라가는 정도. 목 위쪽만 조금 따라간다.
    const bodyHead = 0.32 * (1 - smooth(-12 * S, 30 * S, below)) * (1 - smooth(34 * S, 60 * S, Math.abs((x - NECK[0]) * EX[0] + (y - NECK[1]) * EX[1])));
    let head = 1;
    let sway = 0;
    let k = 1;
    if (kind === 'body' || kind === 'bow') {
      head = bodyHead;
      k = 0;
    } else if (kind === 'hair' || kind === 'under') {
      head = 1 - 0.86 * smooth(-10 * S, 170 * S, below);
      // 어깨에 얹힌 머리카락은 고개를 덜 따라간다. 얼굴이 기울어 있어서 왼쪽 어깨는 얼굴의 축으로 재면 턱보다 위가 되는데,
      // 그대로 두면 고개를 기울일 때 어깨 위의 머리카락이 통째로 들린다.
      if (HAIR.shoulder) head = Math.min(head, 1 - 0.62 * smooth(HAIR.shoulder[0], HAIR.shoulder[1], y));
      // 머리카락은 허리 아래까지 내려온다. 화면에 보이는 가슴 높이에서 이미 넉넉히 흔들리고, 그 아래로는 조금 더 커지다 멈춘다.
      sway = Math.min(HAIR.max, Math.max(0, (y - HAIR.from) / HAIR.span) ** HAIR.pow);
      sway *= smooth(1, 1.5, Math.hypot((x - FACE_AREA.c[0]) / FACE_AREA.rx, (y - FACE_AREA.c[1]) / FACE_AREA.ry));
      k = 1.12;
      for (const r of REST) {
        const free = smooth(1, 1.9, Math.hypot((x - r.c[0]) / r.rx, (y - r.c[1]) / r.ry));
        head = head * free + bodyHead * (1 - free);
        sway *= free;
      }
    } else if (kind === 'orn') {
      sway = Math.max(0, (y - C.orn.from) / C.orn.span) ** 1.3 * 0.42;
      k = 1.12;
    }
    out[o] = depth * k;
    out[o + 1] = head;
    out[o + 2] = sway;
    out[o + 3] = smooth(C.side[0], C.side[1], x);
  }

  // 눈 하나의 변형. 눈동자 가운데를 원점으로, 얼굴의 축을 따라 잰다.
  // 감을 때는 윗속눈썹이 아랫눈꺼풀까지 내려오고 그 사이가 눌린다. 속눈썹의 두께는 그대로 둔다.
  // rise: 다 감았을 때 아랫눈꺼풀이 올라오는 높이. 감긴 선이 눈의 가운데쯤(감은 눈 그림이 놓인 자리)에 오게 한다.
  const LID = C.lid;
  function eye(px, py, c, open, arc, tilt, gx, gy, wide) {
    const dx = px - c[0];
    const dy = py - c[1];
    let u = (dx * EX[0] + dy * EX[1]) / S;
    let v = (dx * EY[0] + dy * EY[1]) / S;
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
    // 반쯤 뜬 구간은 빨리 지나가게 한다. 속눈썹이 내려와 있는 동안에는 그 위의 쌍꺼풀 선과 앞머리 밑에 가려 있던 조각이 함께 내려와 보이는데,
    // 표정이 바뀌며 눈이 천천히 뜨일 때는 그 모습이 여러 프레임 이어진다. 눈꺼풀이 기운 표정(슬픔, 화남)은 그 높이에 머물러야 하므로 그대로 둔다.
    if (open > 0.42) {
      const quick = 0.42 + 0.58 * Math.min(1, (open - 0.42) / 0.16);
      const keep = Math.min(1, Math.abs(tilt) / 0.8);
      open = quick + (open - quick) * keep;
    }
    const down = Math.min(span, Math.max(0, span * (1 - open) + tilt * (u0 / 38) * 5));
    if (down > 0) {
      let moved = 0;
      // 속눈썹의 윗선은 조금만 내려오고 아랫선이 다 내려온다(속눈썹이 두꺼워진다). 윗선까지 통째로 내려오면
      // 그 위에 있던 머리카락과의 사이가 벌어져서, 머리카락의 잘린 가장자리가 톱니처럼 드러난다.
      // 두꺼워지는 양에는 상한을 둔다. 눈을 거의 감았을 때까지 늘리면 속눈썹이 눈을 다 덮는 검은 덩어리가 된다.
      // 속눈썹은 눈의 양 끝으로 갈수록 아래로 휜다. 윗선의 자리를 그 모양대로 잡아야, 눈꼬리 쪽에서 속눈썹 위의 살색까지 함께 늘어나지 않는다.
      const top = LID.top + Math.min(14, 12 * (u0 / 38) ** 2);
      // 두꺼워지는 것은 눈꺼풀이 기운 표정(슬픔, 화남)에서만 다 쓴다. 깜빡일 때까지 두꺼워지면 감기는 도중의 눈이 검게 뭉쳐 보인다.
      const thick = 0.25 + 0.75 * Math.min(1, Math.abs(tilt) / 0.8);
      if (v0 <= top + LID.lash) moved = down - Math.min(down * 0.85, 7) * thick * (1 - smooth(top - 1, top + LID.lash, v0));
      else if (v0 <= LID.bottom) moved = (down * (LID.bottom - v0)) / (LID.bottom - top - LID.lash);
      // 눈웃음: 감긴 선의 가운데가 위로 솟는다.
      const lift = arc * (down / span) * 7 * Math.max(0, 1 - (u0 / 36) ** 2);
      v += (moved - lift) * wu;
      // 윗눈꺼풀이 내려오는 만큼 아랫눈꺼풀도 조금 올라온다.
      v -= LID.rise * (down / span);
    }
    u *= S;
    v *= S;
    return [c[0] + u * EX[0] + v * EY[0], c[1] + u * EX[1] + v * EY[1]];
  }

  // 입. 원화의 입은 조금 벌린 작은 모양이다. 다물 때는 위아래로 누르고, 벌릴 때는 늘이고, 입꼬리는 올리거나 내린다.
  function mouth(px, py, open, form, wide) {
    const dx = px - MOUTH[0];
    const dy = py - MOUTH[1];
    const u = (dx * EX[0] + dy * EX[1]) / S;
    const v = (dx * EY[0] + dy * EY[1]) / S;
    const au = Math.abs(u);
    const av = Math.abs(v);
    if (au > 28 || av > 20) return null;
    const wu = 1 - smooth(13, 24, au);
    const wv = 1 - smooth(8, 18, av);
    const inner = 5.5;
    const outer = 17;
    let nv = v;
    if (av <= inner) nv = v * open;
    else if (av <= outer) nv = Math.sign(v) * (inner * open + ((av - inner) * (outer - inner * open)) / (outer - inner));
    nv = v + (nv - v) * wu;
    // 입꼬리
    nv -= form * 3.4 * (Math.min(au, 14) / 11) ** 2 * wu * wv;
    nv += form * 0.9 * wu * wv;
    const nu = u * (1 + (wide - 1) * wu * wv);
    return [MOUTH[0] + (nu * EX[0] + nv * EY[0]) * S, MOUTH[1] + (nu * EX[1] + nv * EY[1]) * S];
  }

  // 눈썹: 통째로 위아래로 움직이고 기운다. u 는 눈 가운데에서 잰 가로 자리.
  function brow(px, py, c, lift, tilt) {
    const u = ((px - c[0]) * EX[0] + (py - c[1]) * EX[1]) / S;
    return (-lift * 4 + tilt * (u / 34) * 4) * S;
  }

  // 레이어의 불투명도. 눈을 감으면 뜬 눈이 눌리면서 사라지고 감은 눈 그림이 나타난다.
  function opacity(kind, p) {
    // 바뀌는 구간은 한 프레임에 지나가도록 아주 좁게 잡는다. 넓으면 두 그림이 함께 옅게 보여서 눈이 회색으로 흐려진다.
    // 눈이 절반쯤 감겼을 때 바꾼다. 더 늦게 바꾸면 눈동자가 납작하게 눌린 모습이 한두 프레임 보인다.
    if (kind === 'eyeL') return smooth(0.4, 0.42, p.eyeL);
    if (kind === 'eyeR') return smooth(0.4, 0.42, p.eyeR);
    if (kind === 'shutL') return 1 - smooth(0.4, 0.42, p.eyeL);
    if (kind === 'shutR') return 1 - smooth(0.4, 0.42, p.eyeR);
    return 1;
  }

  /**
   * 한 레이어의 모든 점을 옮긴다.
   * rest: 원래 자리(x, y), stat: prepare 가 채운 값, out: 옮긴 자리, p: 지금의 매개변수
   */
  function deform(kind, rest, stat, out, p) {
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
        const u = ((x - shut[0]) * EX[0] + (y - shut[1]) * EX[1]) / S;
        const bend = (2.2 - 4.4 * p.arc) * Math.max(0, 1 - (u / 40) ** 2) * S;
        // 눈이 조금 떠 있을 때는 그만큼 위로 올려서, 바뀌는 동안 뜬 눈의 속눈썹과 같은 자리에 있게 한다.
        const rise = (LID.bottom - LID.top - LID.lash - LID.rise) * S * Math.min(0.44, kind === 'shutL' ? p.eyeL : p.eyeR);
        x += EY[0] * (bend - rise);
        y += EY[1] * (bend - rise);
      }
      if (face) {
        if (mouthMoving) {
          const m = mouth(x, y, 1 - (1 - p.mouthOpen) * MOUTH_AMOUNT.open, p.mouthForm * MOUTH_AMOUNT.form, 1 + (p.mouthWide - 1) * MOUTH_AMOUNT.wide);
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
        const far1 = Math.min(1, sway);
        x += (near * (1 - far1) + far * far1) * sway * 30 * S;
        y += p.swayY * sway * 9 * S;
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

      // 몸: 허리 아래를 붙잡은 채 좌우로 기울고, 숨을 쉬면 가슴 위쪽이 조금 들린다. 뛰면 전신이 함께 오른다.
      const up = Math.max(0, 1 - y / HIP);
      x += p.bx * 13 * S * up ** 1.15;
      y -= p.breath * 2.2 * S * smooth(0.34, 0.53, up);
      y -= p.by * S;
      out[i * 2] = x;
      out[i * 2 + 1] = y;
    }
  }

  return { id: C.id, ART, LAYERS, HEAD, prepare, deform, opacity };
}

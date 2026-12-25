// 얼굴 그림. 눈, 눈썹, 입, 코, 홍조를 2D 캔버스에 곡선으로 그려 머리 면에 입힌다.
// 모양과 색은 레퍼런스 시트의 눈 확대 그림과 표정 그림에서 재어 옮겼다.
import { clamp, lerp, table } from './math.js';

// 그림이 덮는 얼굴 면의 범위(미터). 가로는 얼굴 가운데에서 잰 거리, 세로는 높이다.
export const TEX = { s0: -0.1, y0: 1.264, size: 0.2 };

// 눈의 윤곽. 눈 너비의 절반이 1 이고 바깥쪽이 +x, 위가 +y 다.
const LID = [[-1.0, 0.16], [-0.76, 0.22], [-0.54, 0.41], [-0.15, 0.5], [0.24, 0.47], [0.56, 0.31], [0.75, 0.12], [0.86, 0.0]]; // 윗눈꺼풀 선
const TOP = [[-1.0, 0.19], [-0.73, 0.41], [-0.41, 0.61], [-0.08, 0.7], [0.24, 0.68], [0.56, 0.55], [0.82, 0.34], [1.0, 0.09]]; // 윗속눈썹의 위쪽 가장자리
const LOW = [[-0.86, -0.08], [-0.75, -0.3], [-0.5, -0.55], [-0.08, -0.68], [0.4, -0.6], [0.72, -0.32], [0.86, -0.1]]; // 아랫눈꺼풀 선

const at = (rows, x) => table(rows, x)[0];
const rgba = (r, g, b, a) => `rgba(${r},${g},${b},${a})`;

function trace(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

// 눈 하나의 곡선을 표정 값에 맞춰 만든다.
function eyeShape(e) {
  const closed = (x) => lerp(at(LOW, clamp(x, -0.86, 0.86)) * 0.58, 0.15 - 0.42 * x * x, e.smile);
  const low = (x) => lerp(closed(x), at(LOW, clamp(x, -0.86, 0.86)) * e.wide, e.open);
  const lid = (x) => {
    const y = lerp(closed(x), at(LID, Math.min(x, 0.86)) * e.wide, e.open);
    return Math.max(Math.min(y, e.lidTop + e.lidSlope * x), low(x));
  };
  const thick = (x) => (at(TOP, x) - at(LID, Math.min(x, 0.86))) * (0.76 + 0.5 * e.open);
  return { closed, low, lid, thick };
}

function drawEye(ctx, lines, e, side) {
  const { closed, low, lid, thick } = eyeShape(e);
  const xs = [];
  for (let i = 0; i <= 40; i += 1) xs.push(-1 + (1.86 * i) / 40);
  const upper = xs.map((x) => [x, lid(x)]);
  const lower = xs.filter((x) => x >= -0.86).map((x) => [x, low(x)]);
  const opening = [...upper, ...lower.slice().reverse()];
  const visible = clamp(e.open * 1.4, 0, 1);

  if (e.open > 0.03) {
    ctx.save();
    trace(ctx, opening);
    ctx.clip();
    // 흰자와 눈꺼풀 그늘
    ctx.fillStyle = '#fdf4f7';
    ctx.fillRect(-1.2, -1, 2.4, 2);
    const top = 0.5 * e.wide;
    let g = ctx.createLinearGradient(0, top, 0, top - 0.6);
    g.addColorStop(0, rgba(176, 142, 176, 0.9));
    g.addColorStop(0.6, rgba(196, 164, 194, 0.4));
    g.addColorStop(1, rgba(196, 164, 194, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-1.2, -1, 2.4, 2);

    // 홍채: 위는 짙은 자주색, 아래는 연분홍
    const cx = -0.13 + e.gx;
    const cy = -0.06 + e.gy;
    const rx = 0.52 * e.iris;
    const ry = 0.6 * e.iris;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();
    g = ctx.createLinearGradient(0, cy + ry, 0, cy - ry);
    // 새 레퍼런스 시트의 눈 확대 그림에서 잰 색(어두운 쪽에서 밝은 쪽으로)
    g.addColorStop(0, '#5f3a63');
    g.addColorStop(0.26, '#6f4874');
    g.addColorStop(0.46, '#8c5d8a');
    g.addColorStop(0.64, '#b779a8');
    g.addColorStop(0.84, '#e09fc2');
    g.addColorStop(1, '#f1b3d1');
    ctx.fillStyle = g;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
    // 위쪽을 덮는 어두운 층
    ctx.beginPath();
    ctx.moveTo(cx - rx, cy + ry);
    ctx.lineTo(cx - rx, cy + 0.12 * ry);
    ctx.quadraticCurveTo(cx, cy - 0.16 * ry, cx + rx, cy + 0.12 * ry);
    ctx.lineTo(cx + rx, cy + ry);
    ctx.closePath();
    ctx.fillStyle = rgba(84, 46, 92, 0.3);
    ctx.fill();
    // 동공 아래의 밝은 고리
    ctx.lineCap = 'round';
    for (const [r, w, a] of [[0.44, 0.05, 0.7], [0.66, 0.04, 0.55]]) {
      ctx.beginPath();
      ctx.ellipse(cx, cy - 0.06 * ry, rx * r, ry * r, 0, Math.PI * 1.12, Math.PI * 1.88);
      ctx.strokeStyle = rgba(250, 206, 226, a);
      ctx.lineWidth = w * e.iris;
      ctx.stroke();
    }
    // 아래쪽의 밝은 빛
    g = ctx.createRadialGradient(cx, cy - 0.62 * ry, 0, cx, cy - 0.62 * ry, rx * 0.8);
    g.addColorStop(0, rgba(255, 238, 245, 0.95));
    g.addColorStop(1, rgba(255, 238, 245, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
    // 동공
    ctx.beginPath();
    ctx.ellipse(cx, cy + 0.05 * ry, rx * 0.2, ry * 0.31, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#6e3a62';
    ctx.fill();
    ctx.strokeStyle = '#44203c';
    ctx.lineWidth = 0.04 * e.iris;
    ctx.stroke();
    ctx.restore();
    // 홍채의 테두리
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 0.012, ry - 0.012, 0, 0, Math.PI * 2);
    ctx.strokeStyle = '#3f1d35';
    ctx.lineWidth = 0.032;
    ctx.stroke();
    // 눈꺼풀이 홍채에 드리우는 그늘
    const edge = Math.min(top, e.lidTop + 0.1);
    g = ctx.createLinearGradient(0, edge, 0, edge - 0.5);
    g.addColorStop(0, rgba(52, 28, 60, 0.62));
    g.addColorStop(0.35, rgba(52, 28, 60, 0.3));
    g.addColorStop(1, rgba(52, 28, 60, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    // 하이라이트. 두 눈 모두 화면의 같은 쪽에 찍는다.
    const hx = cx - 0.01 * side;
    ctx.fillStyle = rgba(255, 255, 255, 0.98 * e.spark + 0.0);
    ctx.beginPath();
    ctx.ellipse(hx, cy + 0.44 * ry, 0.066, 0.076, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(255, 255, 255, 0.95 * e.spark);
    for (const [dx, dy, r] of [[0.72 * side, -0.42, 0.04], [-0.74 * side, 0.34, 0.032], [0.1 * side, -0.76, 0.026]]) {
      ctx.beginPath();
      ctx.arc(cx + dx * rx, cy + dy * ry, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 아랫눈꺼풀: 바깥쪽의 가는 선과 짧은 속눈썹
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(186, 118, 124, 0.6 * visible);
    ctx.lineWidth = 0.022;
    ctx.beginPath();
    for (let i = 0; i <= 12; i += 1) {
      const x = 0.18 + (0.66 * i) / 12;
      if (i === 0) ctx.moveTo(x, low(x) - 0.012);
      else ctx.lineTo(x, low(x) - 0.012);
    }
    ctx.stroke();
    ctx.strokeStyle = rgba(196, 126, 132, 0.7 * visible);
    ctx.lineWidth = 0.02;
    for (const x of [-0.34, -0.1, 0.14, 0.36, 0.56]) {
      ctx.beginPath();
      ctx.moveTo(x, low(x) - 0.015);
      ctx.lineTo(x + 0.035, low(x) - 0.085);
      ctx.stroke();
    }
  }

  // 쌍꺼풀 선
  ctx.strokeStyle = rgba(214, 160, 168, 0.9);
  ctx.lineWidth = 0.022;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 20; i += 1) {
    const x = -0.92 + (1.74 * i) / 20;
    const y = lid(x) + thick(x) + 0.055 + 0.03 * (1 - x * x);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // 윗속눈썹. 머리카락 위로 비치는 그림에도 같이 그린다.
  for (const c of [ctx, lines]) {
    const g = c.createLinearGradient(-1, 0, 1.05, 0);
    g.addColorStop(0, '#8a5058');
    g.addColorStop(0.2, '#4f2a36');
    g.addColorStop(0.45, '#30121d');
    g.addColorStop(0.8, '#30121d');
    g.addColorStop(1, '#66384a');
    c.fillStyle = g;
    const wing = lid(0.86);
    // 띠는 눈꼬리에서 바깥 아래로 길게 빠지며 눈을 감싼다.
    const down = (y) => lerp(closed(0.8) - 0.03, y, e.open);
    const band = [
      ...xs.map((x) => [x, lid(x) + thick(x)]),
      [0.94, wing + 0.2 * (0.5 + 0.5 * e.open)],
      [1.01, wing + 0.1 * (0.5 + 0.5 * e.open)],
      [1.035, down(0.0) + (1 - e.open) * 0.06],
      [1.01, down(-0.11)],
      [0.93, down(-0.23)],
      [0.84, down(-0.31)],
      [0.76, down(-0.345)],
      [0.8, down(-0.27)],
      [0.86, down(-0.16)],
      [0.885, down(-0.05)],
      ...upper.slice().reverse(),
    ];
    trace(c, band);
    c.fill();
    // 위로 삐친 속눈썹
    for (const [x, h, lean] of [[-0.02, 0.085, 0.03], [0.3, 0.09, 0.06], [0.6, 0.085, 0.09]]) {
      const y = lid(x) + thick(x) - 0.02;
      trace(c, [[x - 0.055, y], [x + 0.065, y], [x + lean, y + h]]);
      c.fill();
    }
    // 안쪽 끝의 가는 속눈썹 가닥
    c.strokeStyle = rgba(150, 96, 100, 0.85);
    c.lineWidth = 0.02;
    c.lineCap = 'round';
    for (const [x, dx, dy] of [[-0.98, -0.07, 0.01], [-0.9, -0.08, 0.06]]) {
      c.beginPath();
      c.moveTo(x, lid(x) + 0.02);
      c.lineTo(x + dx, lid(x) + 0.02 + dy);
      c.stroke();
    }
  }
}

function drawBrow(c, v, alpha) {
  const y0 = 1.34 + v.browY * 0.32;
  const f = (x) => y0 + v.browAngle * 0.5 * x + v.browCurve * 0.16 * (1 - (x / 0.8) ** 2);
  const pts = [];
  const back = [];
  for (let i = 0; i <= 16; i += 1) {
    const x = -0.72 + (1.44 * i) / 16;
    const th = lerp(0.055, 0.016, i / 16);
    pts.push([x, f(x) + th]);
    back.push([x, f(x) - th]);
  }
  trace(c, [...pts, ...back.reverse()]);
  c.fillStyle = rgba(110, 74, 84, alpha);
  c.fill();
}

function drawMouth(ctx, v) {
  const w = v.mouthW;
  const open = v.mouthOpen;
  const c = v.mouthCurve;
  const end = c * 0.24;
  const mid = -c * 0.34 + v.mouthRound * open * 0.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (open > 0.04) {
    const depth = open * (1.25 + 0.5 * v.mouthRound);
    ctx.beginPath();
    ctx.moveTo(-w, end);
    ctx.quadraticCurveTo(0, mid * 2 - end, w, end);
    ctx.bezierCurveTo(w * 0.95, end - depth * 1.25, -w * 0.95, end - depth * 1.25, -w, end);
    ctx.closePath();
    ctx.save();
    ctx.clip();
    const g = ctx.createLinearGradient(0, end, 0, end - depth);
    g.addColorStop(0, '#d9707f');
    g.addColorStop(0.55, '#ee8f9c');
    g.addColorStop(1, '#f6a9b4');
    ctx.fillStyle = g;
    ctx.fillRect(-w - 0.2, -3, w * 2 + 0.4, 6);
    // 혀
    ctx.beginPath();
    ctx.ellipse(0, end - depth * 0.98, w * 0.62, depth * 0.42, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbfc7';
    ctx.fill();
    // 윗니
    if (open > 0.5 && w > 0.9) {
      ctx.beginPath();
      ctx.ellipse(0, mid + 0.04, w * 0.6, 0.15 * open, 0, 0, Math.PI * 2);
      ctx.fillStyle = rgba(255, 252, 250, clamp((open - 0.5) * 3, 0, 1));
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = '#a85665';
    ctx.lineWidth = 0.075;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-w, end);
    ctx.quadraticCurveTo(0, mid * 2 - end, w, end);
    ctx.strokeStyle = '#b06573';
    ctx.lineWidth = 0.085;
    ctx.stroke();
  }
}

// v: 표정 값, gaze: 시선, layout: 얼굴 부위의 자리, n: 캔버스 한 변의 픽셀 수
export function paintFace(ctx, lines, n, layout, v, gaze, blink) {
  const scale = n / TEX.size;
  const px = (s) => (s - TEX.s0) * scale;
  const py = (y) => n - (y - TEX.y0) * scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, n, n);
  lines.setTransform(1, 0, 0, 1, 0, 0);
  lines.clearRect(0, 0, n, n);
  const E = layout.eyeR * scale;
  const tall = layout.eyeTall;

  for (const side of [1, -1]) {
    const L = side > 0;
    const ex = px(layout.eyeX * side);
    const ey = py(layout.eyeY);
    // 홍조: 번진 분홍과 빗금
    ctx.setTransform(E * side, 0, 0, -E, ex, ey);
    let g = ctx.createRadialGradient(0.05, -1.05, 0, 0.05, -1.05, 1.15);
    g.addColorStop(0, rgba(248, 160, 182, 0.72 * v.blush));
    g.addColorStop(0.5, rgba(248, 160, 182, 0.36 * v.blush));
    g.addColorStop(1, rgba(248, 166, 186, 0));
    ctx.fillStyle = g;
    ctx.fillRect(-1.3, -2.4, 2.8, 2.6);
    ctx.strokeStyle = rgba(232, 132, 156, 0.55 * v.blush);
    ctx.lineWidth = 0.026;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo(-0.2 + i * 0.17, -1.26);
      ctx.lineTo(-0.09 + i * 0.17, -1.02);
      ctx.stroke();
    }
    // 눈꼬리 주변의 옅은 붉은 기
    g = ctx.createRadialGradient(0.78, -0.12, 0, 0.78, -0.12, 0.55);
    g.addColorStop(0, rgba(246, 176, 190, 0.42));
    g.addColorStop(1, rgba(246, 176, 190, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0.1, -0.8, 1.3, 1.4);

    const e = {
      open: (L ? v.openL : v.openR) * (1 - blink),
      smile: L ? v.smileL : v.smileR,
      lidTop: v.lidTop,
      lidSlope: v.lidSlope,
      iris: v.iris,
      wide: v.wide,
      spark: v.spark,
      gx: gaze[0] * side,
      gy: gaze[1] + v.gazeY,
    };
    ctx.setTransform(E * side, 0, 0, -E * tall, ex, ey);
    lines.setTransform(E * side, 0, 0, -E * tall, ex, ey);
    drawEye(ctx, lines, e, side);
    ctx.setTransform(E * side, 0, 0, -E, ex, ey);
    lines.setTransform(E * side, 0, 0, -E, ex, ey);
    drawBrow(ctx, v, 0.9);
    drawBrow(lines, v, 1);
  }

  // 코: 작은 그늘과 빛
  ctx.setTransform(scale, 0, 0, -scale, px(0), py(layout.noseY));
  ctx.fillStyle = rgba(222, 150, 160, 0.75);
  ctx.beginPath();
  ctx.ellipse(0.0008, -0.0022, 0.0013, 0.0009, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba(255, 255, 255, 0.75);
  ctx.beginPath();
  ctx.ellipse(-0.0008, 0.0012, 0.0019, 0.0016, 0, 0, Math.PI * 2);
  ctx.fill();

  // 입
  const M = layout.mouthR * scale;
  ctx.setTransform(M, 0, 0, -M, px(0), py(layout.mouthY));
  drawMouth(ctx, v);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  lines.setTransform(1, 0, 0, 1, 0, 0);
}

// 머리카락 그림. 앞머리와 긴 가닥을 2D 캔버스에 펜선과 채색으로 그려 얇은 면에 입힌다.
// 덩어리의 바깥은 투명하게 남겨, 뾰족한 끝과 갈라진 틈이 그린 모양 그대로 윤곽이 된다.
import { clamp, rng, smoothstep } from './math.js';

export const ATLAS = { w: 3072, h: 1024 };
// 그림을 넣는 칸: [x, y, 너비, 높이] (픽셀, 위가 0)
// 앞머리 칸은 머리를 한 바퀴 두른 면에 입힌다(가운데가 정면, 양 끝이 뒤통수).
export const BANG_RECT = [0, 0, 2048, 1024];
export const STRAND_COUNT = 4;
export const strandRect = (i) => [2048 + 256 * (i % STRAND_COUNT), 0, 256, 1024];

// 칸 안의 자리(u: 왼쪽 0 → 오른쪽 1, v: 위 0 → 아래 1)를 텍스처 좌표로 바꾼다. 가장자리가 번지지 않게 조금 안쪽만 쓴다.
export function atlasUV(rect, u, v) {
  const pad = 6;
  const x = rect[0] + pad + u * (rect[2] - pad * 2);
  const y = rect[1] + pad + v * (rect[3] - pad * 2);
  return [x / ATLAS.w, 1 - y / ATLAS.h];
}

// 원화에서 잰 머리카락의 색
const COL = {
  base: [135, 99, 111],
  mid: [122, 90, 102],
  shade: [95, 67, 79],
  deep: [70, 46, 58],
  light: [166, 130, 142],
  line: [52, 30, 40],
  tip: [214, 160, 168],
};
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// 점들을 부드럽게 잇는 곡선 위의 점 n 개
function curve(pts, n) {
  const out = [];
  const m = pts.length - 1;
  for (let i = 0; i <= n; i += 1) {
    const f = (i / n) * m;
    const k = Math.min(m - 1, Math.floor(f));
    const t = f - k;
    const p0 = pts[Math.max(0, k - 1)];
    const p1 = pts[k];
    const p2 = pts[k + 1];
    const p3 = pts[Math.min(m, k + 2)];
    const q = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    out.push([q(p0[0], p1[0], p2[0], p3[0]), q(p0[1], p1[1], p2[1], p3[1])]);
  }
  return out;
}

// 덩어리 하나: 가운데 선을 따라 넓어졌다가 붓끝처럼 뾰족하게 끝난다.
// o: { hw(가장 넓은 곳의 반너비, 픽셀), tipFrom, hook(끝이 휘는 쪽 -1~1), seed, lines, shine: [v0, v1](윤기 띠의 세로 범위, 픽셀) }
function clump(ctx, pts, o) {
  const N = 48;
  const mid = curve(pts, N);
  const rand = rng(o.seed * 977 + 13);
  const tipFrom = o.tipFrom ?? 0.6;
  const width = (t) => o.hw * (0.5 + 0.5 * smoothstep(0, 0.28, t)) * (1 - smoothstep(tipFrom, 1, t)) ** 0.85;
  const left = [];
  const right = [];
  for (let i = 0; i <= N; i += 1) {
    const t = i / N;
    const a = mid[Math.max(0, i - 1)];
    const b = mid[Math.min(N, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const ny = (b[0] - a[0]) / len;
    // 끝은 한쪽으로 살짝 휜다.
    const bend = (o.hook ?? 0) * o.hw * 0.5 * smoothstep(0.7, 1, t) ** 2;
    const c = [mid[i][0] + bend, mid[i][1]];
    const w = width(t);
    left.push([c[0] + nx * w, c[1] + ny * w]);
    right.push([c[0] - nx * w, c[1] - ny * w]);
    mid[i] = c;
  }
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (const p of left) ctx.lineTo(p[0], p[1]);
    for (let i = N; i >= 0; i -= 1) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
  };
  const top = mid[0][1];
  const bottom = mid[N][1];

  // 바탕: 위는 짙고 가운데가 밝으며 끝으로 가면서 살빛이 옅게 비친다.
  ctx.save();
  outline();
  ctx.clip();
  let g = ctx.createLinearGradient(0, top, 0, bottom);
  const tone = 0.96 + 0.16 * rand();
  const base = COL.base.map((v) => Math.round(v * tone));
  g.addColorStop(0, css(base));
  g.addColorStop(0.45, css(base));
  g.addColorStop(0.8, css(base));
  g.addColorStop(1, css(COL.base.map((v, k) => Math.round(v * 0.72 + COL.tip[k] * 0.28))));
  ctx.fillStyle = g;
  ctx.fillRect(mid[0][0] - o.hw * 8, top - 4, o.hw * 16, bottom - top + 8);

  // 가장자리의 그늘: 한쪽 가장자리를 따라 짙은 띠가 번진다.
  const dark = rand() < 0.5 ? left : right;
  ctx.filter = 'blur(5px)';
  ctx.strokeStyle = css(COL.shade, 0.34);
  ctx.lineWidth = o.hw * 0.6;
  ctx.beginPath();
  dark.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.stroke();
  ctx.filter = 'blur(2px)';
  ctx.strokeStyle = css(COL.deep, 0.3);
  ctx.lineWidth = o.hw * 0.22;
  ctx.stroke();
  ctx.filter = 'none';

  // 윤기: 가닥을 따라 놓인 밝은 조각 두엇. 아래쪽이 둥글게 끊긴다.
  if (o.shine) {
    const [v0, v1] = o.shine;
    const at = (v) => clamp(Math.round(((v - top) / (bottom - top)) * N), 0, N);
    ctx.filter = 'blur(1.5px)';
    for (let k = 0; k < 2; k += 1) {
      const shift = (rand() - 0.5) * (v1 - v0) * 0.6;
      const i0 = at(v0 + shift);
      const i1 = at(v1 + shift);
      const off = (rand() * 2 - 1) * 0.55;
      const sw = o.hw * (0.13 + 0.12 * rand());
      const p = (i) => [mid[i][0] + (left[i][0] - mid[i][0]) * off, mid[i][1]];
      const a = p(i0);
      const b = p(i1);
      ctx.fillStyle = css(COL.light, 0.72);
      ctx.beginPath();
      ctx.moveTo(a[0] - sw, a[1]);
      ctx.lineTo(a[0] + sw, a[1]);
      ctx.lineTo(b[0] + sw, b[1] - sw * 0.6);
      ctx.quadraticCurveTo(b[0], b[1] + sw, b[0] - sw, b[1] - sw * 0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.filter = 'none';
  }

  // 안쪽의 가는 가닥 선
  const lines = o.lines ?? 3;
  for (let k = 0; k < lines; k += 1) {
    const off = (rand() * 2 - 1) * 0.72;
    const t0 = rand() * 0.3;
    const t1 = Math.min(0.97, t0 + 0.3 + rand() * 0.5);
    ctx.strokeStyle = css(rand() < 0.78 ? COL.line : COL.light, 0.5 + 0.4 * rand());
    ctx.lineWidth = 0.9 + rand() * 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = Math.round(t0 * N); i <= Math.round(t1 * N); i += 1) {
      const p = [mid[i][0] + (left[i][0] - mid[i][0]) * off, mid[i][1] + (left[i][1] - mid[i][1]) * off];
      if (i === Math.round(t0 * N)) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
  }
  ctx.restore();

  // 펜선: 굵기가 위에서 가늘게 시작해 가운데에서 굵어지고 끝에서 다시 빠진다.
  ctx.strokeStyle = css(COL.line, 0.95);
  ctx.lineCap = 'round';
  for (const side of [left, right]) {
    const from = Math.round((o.lineFrom ?? 0.12) * N);
    for (let i = from; i < N; i += 1) {
      const t = i / N;
      ctx.lineWidth = (o.pen ?? 2.4) * (0.35 + 0.65 * smoothstep(0.1, 0.5, t)) * (0.45 + 0.55 * (1 - smoothstep(0.82, 1, t)));
      ctx.beginPath();
      ctx.moveTo(side[i][0], side[i][1]);
      ctx.lineTo(side[i + 1][0], side[i + 1][1]);
      ctx.stroke();
    }
  }
}

// 앞머리. art: { cover: [[u, v], ...](이마 위쪽을 덮는 면의 아래 가장자리), clumps: [{ pts: [[u, v], ...], w }], shine: [v0, v1] }
function paintBangs(ctx, rect, art) {
  const [x0, y0, W, H] = rect;
  const px = ([u, v]) => [x0 + u * W, y0 + v * H];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, W, H);
  ctx.clip();
  // 이마 위쪽을 덮는 면
  const edge = curve(art.cover.map(px), 60);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + W, y0);
  for (let i = edge.length - 1; i >= 0; i -= 1) ctx.lineTo(edge[i][0], edge[i][1]);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, y0, 0, y0 + H * 0.6);
  g.addColorStop(0, css(COL.base));
  g.addColorStop(0.5, css(COL.mid));
  g.addColorStop(1, css(COL.base));
  ctx.fillStyle = g;
  ctx.fill();
  const shine = art.shine.map((v) => y0 + v * H);
  // 덩어리는 바깥쪽부터 그려 가운데 것이 위에 오게 한다.
  const order = art.clumps.map((c, i) => [Math.abs(c.pts[c.pts.length - 1][0] - 0.5), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    const c = art.clumps[i];
    const tipU = c.pts[c.pts.length - 1][0];
    clump(ctx, c.pts.map(px), {
      hw: (c.w * W) / 2,
      seed: i + 1,
      tipFrom: c.thin ? 0.3 : 0.58,
      hook: c.thin ? 0 : (tipU < 0.5 ? 0.5 : -0.5) * (Math.abs(tipU - 0.5) < 0.12 ? -1 : 1),
      lines: c.thin ? 0 : 6,
      pen: c.thin ? 1.6 : 2.6,
      shine: c.thin ? null : shine,
    });
  }
  // 가르마가 있는 정수리 쪽은 짙다. 이미 칠한 자리에만 얹는다.
  ctx.globalCompositeOperation = 'source-atop';
  const root = ctx.createLinearGradient(0, y0, 0, y0 + H * 0.11);
  root.addColorStop(0, css(COL.shade, 0.42));
  root.addColorStop(0.5, css(COL.shade, 0.18));
  root.addColorStop(1, css(COL.shade, 0));
  ctx.fillStyle = root;
  ctx.fillRect(x0, y0, W, H * 0.11);
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

// 긴 가닥 한 묶음: 위에서는 하나였다가 아래에서 두세 갈래로 갈라져 길이가 다른 끝으로 빠진다.
function paintStrand(ctx, rect, seed) {
  const [x0, y0, W, H] = rect;
  const rand = rng(seed * 131 + 7);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, W, H);
  ctx.clip();
  // 곁가닥(먼저 끝난다) → 큰 덩어리 → 실 같은 가닥 순서로 그린다.
  const side = rand() < 0.5 ? -1 : 1;
  const specs = [
    { cx: 0.5 + side * 0.2, hw: 0.2, end: 0.74 + 0.14 * rand(), lines: 3, pen: 1.8, tipFrom: 0.6 },
    { cx: 0.5 - side * 0.06, hw: 0.34, end: 0.985, lines: 7, pen: 2.4, tipFrom: 0.7 },
    { cx: 0.5 - side * 0.3, hw: 0.045, end: 0.8 + 0.15 * rand(), lines: 0, pen: 1.4, tipFrom: 0.3 },
    { cx: 0.5 + side * 0.36, hw: 0.035, end: 0.6 + 0.2 * rand(), lines: 0, pen: 1.3, tipFrom: 0.3 },
  ];
  specs.forEach((sp, k) => {
    const cx = x0 + W * sp.cx;
    const end = y0 + H * sp.end;
    const sway = (rand() - 0.5) * W * 0.14;
    const pts = [
      [x0 + W * (0.5 + (sp.cx - 0.5) * 0.7), y0 + 2],
      [cx, y0 + H * 0.25],
      [cx + sway * 0.4, y0 + H * 0.5],
      [cx + sway, end - H * 0.14],
      [cx + sway * 1.8, end],
    ];
    clump(ctx, pts, { hw: W * sp.hw, seed: seed * 10 + k, tipFrom: sp.tipFrom, hook: (rand() - 0.5) * 2.2, lines: sp.lines, pen: sp.pen, lineFrom: 0.02 });
  });
  ctx.restore();
}

// 머리카락 그림 전체를 한 장에 그린다.
export function paintHair(art) {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS.w;
  canvas.height = ATLAS.h;
  const ctx = canvas.getContext('2d');
  const inset = (r) => [r[0] + 6, r[1] + 6, r[2] - 12, r[3] - 12];
  paintBangs(ctx, inset(BANG_RECT), art.bangs);
  for (let i = 0; i < STRAND_COUNT; i += 1) paintStrand(ctx, inset(strandRect(i)), i + 1);
  return canvas;
}

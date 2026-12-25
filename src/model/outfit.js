// 옷의 장식과 치마, 리본, 꽃. 몸통 위에 얹히는 것은 몸통 면에서 조금 띄워 만든다.
import { DEG, TAU, add, cross, lerp, normalize, orthogonal, scale, smoothstep, spline, sub } from '../math.js';
import { ball, frill, grid, shell, sweep } from '../geom.js';
import { B, SKIRT, chainByName, headFit, rigidFit, skirtProfile } from './rig.js';
import { headNormal, headSurface } from './head.js';
import { bothSides, torsoFront, torsoFrontNormal, torsoPoint } from './body.js';

const sgnPow = (v, e) => Math.sign(v) * Math.abs(v) ** e;
const CHEST = [B.chest, 1];

/* ---------- 작은 부품 ---------- */

// 꽃잎 다섯 장과 금색 꽃술. c 가운데, n 꽃이 향하는 쪽, R 반지름
function flower(parts, c, n, R, skin, rot = 0) {
  const ref = Math.abs(n[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  const X = normalize(cross(ref, n));
  const Y = cross(n, X);
  for (let k = 0; k < 5; k += 1) {
    const ang = (k / 5) * TAU + rot;
    const dir = add(scale(X, Math.cos(ang)), scale(Y, Math.sin(ang)));
    const tan = add(scale(X, -Math.sin(ang)), scale(Y, Math.cos(ang)));
    // 꽃잎: 납작하고 둥근 타원체. 바깥쪽이 살짝 들린다.
    const lift = 0.2;
    const along = normalize(add(dir, scale(n, lift)));
    const up = normalize(add(n, scale(dir, -lift)));
    ball(parts.flower, add(add(c, scale(dir, R * 0.54)), scale(n, R * 0.1)), [R * 0.41, R * 0.52, R * 0.07], {
      nu: 14, nv: 8, skin, basis: [scale(tan, -1), along, up], prm: [0.75, 1, 0, 0],
    });
  }
  ball(parts.gold, add(c, scale(n, R * 0.14)), [R * 0.14, R * 0.14, R * 0.1], { nu: 10, nv: 6, skin, basis: [X, Y, n], prm: [0.7, 1, 0, 0] });
}

// 리본의 통통한 고리. k 매듭 자리, dir 뻗는 방향, out 두께 방향
function bowLoop(mesh, k, dir, out, len, height, thick, skin, droop = 0) {
  const up = normalize(cross(out, dir));
  sweep(mesh, {
    nu: 12,
    nv: 12,
    path: (t) => [
      k[0] + dir[0] * len * t + up[0] * droop * t * t + out[0] * thick * 0.25 * Math.sin(t * Math.PI),
      k[1] + dir[1] * len * t + up[1] * droop * t * t + out[1] * thick * 0.25 * Math.sin(t * Math.PI),
      k[2] + dir[2] * len * t + up[2] * droop * t * t + out[2] * thick * 0.25 * Math.sin(t * Math.PI),
    ],
    hint: out,
    section: (t, a) => {
      const round = t > 0.8 ? Math.sqrt(Math.max(0.03, 1 - ((t - 0.8) / 0.21) ** 2)) : 1;
      const h = (height / 2) * lerp(0.28, 1, smoothstep(0, 0.5, t)) * round;
      const th = (thick / 2) * (0.55 + 0.45 * Math.sin(t * Math.PI)) * (0.6 + 0.4 * round);
      // 가운데가 살짝 접힌 모양
      const crease = 1 - 0.22 * Math.exp(-((Math.sin(a) * 3) ** 2)) * (1 - t);
      return [Math.cos(a) * th * crease, Math.sin(a) * h];
    },
    skin: (t, p) => (typeof skin === 'function' ? skin(p) : skin),
    uv: (u, v) => [u, v * 0.5],
    capStart: true,
    capEnd: true,
  });
}

// 늘어진 리본 끈. pts 가운데 선, normal(p) 겉으로 나오는 방향
function ribbonTail(mesh, pts, w0, w1, o) {
  shell(mesh, 6, o.nv ?? 12, (u, v) => {
    const c = spline(pts, v);
    const T = normalize(sub(spline(pts, Math.min(1, v + 0.02)), spline(pts, Math.max(0, v - 0.02))));
    const N = orthogonal(o.normal(c), T);
    const Bv = cross(T, N);
    const s = u - 0.5;
    const w = lerp(w0, w1, v);
    const notch = (o.notch ?? 0) * Math.abs(s * 2) * smoothstep(0.75, 1, v);
    const cup = w * 0.22 * (s * s * 4 - 0.4) * (o.cup ?? 1);
    return {
      p: [c[0] + Bv[0] * s * w + T[0] * notch - N[0] * cup, c[1] + Bv[1] * s * w + T[1] * notch - N[1] * cup, c[2] + Bv[2] * s * w + T[2] * notch - N[2] * cup],
      skin: o.skin(c, v),
      uv: [u, v],
      prm: [0.85, 1, 0, 0],
    };
  }, o.th ?? 0.003, { inner: (i) => { i.prm = [0.85, 0.7, 1, 0]; } });
}

// 사슬의 마디 높이로 무게를 나눈다. base 는 사슬 위쪽이 따르는 뼈.
function chainSkin(name, base) {
  const c = chainByName(name);
  const ys = c.points.map((p) => p[1]);
  return (p) => {
    const out = [];
    const n = c.joints.length;
    let s = -1;
    if (p[1] >= ys[0]) s = -(p[1] - ys[0]) / (ys[0] - ys[1]);
    else {
      for (let k = 0; k < n; k += 1) {
        if (p[1] >= ys[k + 1] || k === n - 1) {
          s = k + (ys[k] - p[1]) / (ys[k] - ys[k + 1]);
          break;
        }
      }
    }
    const edge = (x) => smoothstep(x - 0.35, x + 0.35, s);
    out.push(base, 1 - edge(0));
    for (let k = 0; k < n; k += 1) out.push(c.joints[k], edge(k) - (k < n - 1 ? edge(k + 1) : 0));
    return out;
  };
}

/* ---------- 치마 ---------- */

function skirtSkin(theta, v) {
  const n = SKIRT.sectors;
  const f = ((((theta / TAU) % 1) + 1) % 1) * n;
  const i0 = Math.floor(f) % n;
  const i1 = (i0 + 1) % n;
  const k = f - Math.floor(f);
  const ks = k * k * (3 - 2 * k);
  const c0 = chainByName(`skirt${i0}_`);
  const c1 = chainByName(`skirt${i1}_`);
  const wh = 1 - smoothstep(0.02, 0.3, v);
  const w1 = smoothstep(0.38, 0.8, v);
  const w0 = Math.max(0, 1 - wh - w1);
  return [B.hips, wh, c0.joints[0], w0 * (1 - ks), c1.joints[0], w0 * ks, c0.joints[1], w1 * (1 - ks), c1.joints[1], w1 * ks];
}

const fold = (theta) => 0.6 * Math.sin(theta * 8 + 0.4) + 0.4 * Math.sin(theta * 13 + 1.7);

// 주름이 들어간 치마 면. grow 는 반지름을 더하는 양.
export function skirtSurface(theta, v, grow = 0, phase = 0) {
  const s = skirtProfile(v);
  const f = fold(theta + phase);
  const a = 0.029 * Math.max(0, v) ** 1.35;
  return [Math.sin(theta) * (s.rx + grow + a * f), s.y - 0.009 * v * v * f, Math.cos(theta) * (s.rz + grow + a * f)];
}

function skirtNormal(theta, v) {
  const e = 0.01;
  const du = sub(skirtSurface(theta + e, v), skirtSurface(theta - e, v));
  const dv = sub(skirtSurface(theta, v + e), skirtSurface(theta, v - e));
  return normalize(cross(dv, du));
}

function buildSkirt(parts) {
  // 남색 겉치마
  shell(parts.skirt, 112, 18, (u, v) => {
    const th = u * TAU;
    // 주름의 골은 조금 어둡게
    const valley = smoothstep(0.25, -0.85, fold(th)) * smoothstep(0.15, 0.7, v);
    return { p: skirtSurface(th, v), skin: skirtSkin(th, v), uv: [u, v], prm: [1, 1 - 0.42 * valley, 0, 0] };
  }, 0.004, { closeU: true, flip: true, inner: (i) => { i.prm = [1, 0.45, 1, 0]; } });

  // 그 아래로 보이는 연보라 단과 흰 주름 두 단
  const tiers = [
    { mesh: parts.lavender, v: 0.86, grow: -0.009, width: 0.056, waves: 24, amp: 0.006, out: 0.6, phase: 0.7, ao: 0.9 },
    { mesh: parts.white, v: 0.88, grow: -0.026, width: 0.094, waves: 22, amp: 0.011, out: 0.58, phase: 0, ao: 0.82 },
    { mesh: parts.white, v: 0.83, grow: -0.05, width: 0.158, waves: 19, amp: 0.0135, out: 0.46, phase: 1.3, ao: 0.74 },
  ];
  for (const t of tiers) {
    frill(t.mesh, {
      nt: t.waves * 6,
      ns: 5,
      closed: true,
      width: t.width,
      waves: t.waves,
      amp: t.amp,
      amp2: t.amp * 0.45,
      phase: t.phase,
      th: 0.003,
      curve: (u) => {
        const th = u * TAU;
        const p = skirtSurface(th, t.v, t.grow);
        const radial = normalize([p[0], 0, p[2]]);
        const down = Math.sqrt(1 - t.out * t.out);
        return { p, n: normalize([radial[0] * down, t.out, radial[2] * down]), d: [radial[0] * t.out, -down, radial[2] * t.out], t: [Math.cos(th), 0, -Math.sin(th)] };
      },
      skin: (u) => skirtSkin(u * TAU, 0.92),
      prm: (u, v) => [0.85, lerp(t.ao, 1, smoothstep(0.3, 0.9, v)), 0, 0],
      inner: (i) => { i.prm = [0.85, 0.5, 1, 0]; },
    });
  }

  // 치마 안쪽을 막는 속치마
  grid(parts.white, 48, 6, (u, v) => {
    const th = u * TAU;
    const outer = skirtSurface(th, 0.83, -0.054);
    const s = Math.sin(th);
    const c = Math.cos(th);
    const inner = [s * 0.08, 0.875, c * 0.06];
    const k = v ** 0.8;
    const sk = skirtSkin(th, 0.9).map((x, i) => (i % 2 ? x * (1 - k) : x));
    return { p: [lerp(outer[0], inner[0], k), lerp(outer[1], inner[1], k) + 0.012 * Math.sin(k * Math.PI), lerp(outer[2], inner[2], k)], skin: [...sk, B.hips, k + 0.001], prm: [0, 0.4, 0, 0] };
  }, { closeU: true, flip: true });

  // 치마 앞의 꽃 달린 끈(캐릭터의 왼쪽)
  const strap = chainByName('strap_');
  const strapSkin = chainSkin('strap_', B.hips);
  const onSkirt = (deg, v, lift) => {
    const p = skirtSurface(deg * DEG, v);
    const n = skirtNormal(deg * DEG, v);
    return add(p, scale(n, lift));
  };
  const pts = [onSkirt(30, 0.0, 0.006), onSkirt(31, 0.18, 0.008), onSkirt(32.5, 0.4, 0.009), onSkirt(33.5, 0.62, 0.01)];
  ribbonTail(parts.ribbon, pts, 0.016, 0.022, {
    normal: (p) => normalize([p[0], 0.5 * Math.hypot(p[0], p[2]), p[2]]),
    skin: (c) => strapSkin(c),
    notch: 0.012,
    th: 0.0026,
    cup: 0.3,
  });
  const fp = onSkirt(32.3, 0.36, 0.014);
  const fn = skirtNormal(32.3 * DEG, 0.36);
  flower(parts, fp, normalize([fn[0], fn[1] + 0.15, fn[2]]), 0.023, [strap.joints[0], 0.5, strap.joints[1], 0.5], 0.3);
}

/* ---------- 상의의 장식 ---------- */

function buildCollar(parts) {
  const white = parts.white;
  const NECK = [B.chest, 0.75, B.neck, 0.25];
  // 목을 두른 깃
  sweep(white, {
    nu: 24,
    nv: 4,
    path: (t) => [0, lerp(1.232, 1.2505, t), lerp(-0.0135, -0.0115, t)],
    hint: [0, 0, 1],
    section: (t, a) => [Math.cos(a) * lerp(0.0262, 0.0242, t), Math.sin(a) * lerp(0.0265, 0.0245, t)],
    skin: () => NECK,
    capEnd: true,
  });
  // 접혀 내려온 깃. 앞쪽 끝이 뾰족하다.
  bothSides(parts, (tmp) => {
    shell(tmp.white, 22, 6, (u, v) => {
      const a = lerp(4, 172, u) * DEG;
      const deg = a / DEG;
      const tip = Math.exp(-(((deg - 30) / 19) ** 2));
      const len = 0.026 + 0.034 * tip + 0.004 * smoothstep(120, 172, deg) - 0.012 * smoothstep(16, 4, deg);
      const steep = lerp(0.7, 0.5, smoothstep(10, 80, deg));
      const out = Math.sqrt(1 - steep * steep);
      const r = 0.0262 + len * v * out;
      const puff = 0.004 * Math.sin(v * Math.PI);
      return {
        p: [Math.sin(a) * (r + puff), 1.2495 - len * v * steep + puff * 0.6, -0.0125 + Math.cos(a) * (r + puff) + 0.01 * tip * v],
        skin: NECK,
        prm: [0.9, 1, 0, 0],
      };
    }, 0.003, { inner: (i) => { i.prm = [0.85, 0.6, 0, 0]; } });
  });
}

function buildBlouseFront(parts) {
  // 단추가 달린 앞섶
  shell(parts.white, 4, 14, (u, v) => {
    const y = lerp(1.229, 1.04, v);
    const x = (u - 0.5) * 0.019;
    return { p: torsoFront(x, y, 0.0035 - 0.002 * (u - 0.5) ** 2 * 4), skin: skinAt(y), prm: [0.6, 1, 0, 0] };
  }, 0.003);
  for (const y of [1.172, 1.136, 1.1, 1.064]) {
    const p = torsoFront(0, y, 0.0058);
    const n = torsoFrontNormal(0, y);
    const X = [1, 0, 0];
    ball(parts.gold, p, [0.0042, 0.0042, 0.0022], { nu: 10, nv: 6, skin: skinAt(y), basis: [X, cross(n, X), n], prm: [0.6, 1, 0, 0] });
  }
  bothSides(parts, (tmp) => {
    // 앞섶 옆의 세로 주름
    const along = (x0, y0, y1, width, waves, mesh, amp) => frill(mesh, {
      nt: waves * 5,
      ns: 3,
      width,
      waves,
      amp,
      amp2: amp * 0.4,
      lift: 0.004,
      curve: (u) => {
        const y = lerp(y0, y1, u);
        return { p: torsoFront(x0, y, 0.003), n: torsoFrontNormal(x0 + 0.01, y), d: normalize([1, -0.12, -0.25 - x0 * 3]) };
      },
      skin: (u) => skinAt(lerp(y0, y1, u)),
      prm: (u, v) => [0.75, 1, 0, 0],
      inner: (i) => { i.prm = [0.75, 0.6, 0, 0]; },
    });
    along(0.0105, 1.218, 1.046, 0.019, 15, tmp.white, 0.0048);
    along(0.0265, 1.125, 1.046, 0.014, 7, tmp.lavender, 0.004);
    // 어깨에서 가슴으로 내려오는 넓은 주름
    // 원화처럼 어깨선에서 시작해 가슴 가운데로 모이는 V 자 모양. 물결은 크고 완만하게 한다.
    const yoke = [[0.05, 1.238], [0.068, 1.214], [0.07, 1.18], [0.056, 1.146], [0.036, 1.118]];
    frill(tmp.white, {
      nt: 60,
      ns: 4,
      width: 0.031,
      waves: 7,
      amp: 0.0048,
      amp2: 0.002,
      lift: 0.008,
      curve: (u) => {
        const [x, y] = spline(yoke, u);
        const [x1, y1] = spline(yoke, Math.min(1, u + 0.02));
        const [x0, y0] = spline(yoke, Math.max(0, u - 0.02));
        const n = torsoFrontNormal(x, y);
        const tan = normalize(sub(torsoFront(x1, y1), torsoFront(x0, y0)));
        // 주름은 몸의 바깥쪽으로 뻗는다.
        let d = normalize(cross(n, tan));
        if (d[0] < 0) d = scale(d, -1);
        return { p: torsoFront(x, y, 0.0035), n, d, t: tan };
      },
      skin: (u) => skinAt(spline(yoke, u)[1]),
      prm: () => [0.8, 1, 0, 0],
      inner: (i) => { i.prm = [0.8, 0.6, 0, 0]; },
    });
  });
}

const skinAt = (y) => {
  const k = smoothstep(1.04, 1.12, y);
  return [B.spine, 1 - k, B.chest, k];
};

function buildNeckBow(parts) {
  const bow = parts.bow;
  const K = [0, 1.2135, torsoFront(0, 1.2135)[2] + 0.012];
  bothSides(parts, (tmp) => {
    bowLoop(tmp.bow, [0.004, K[1], K[2]], normalize([1, -0.04, -0.3]), normalize([0.2, 0, 1]), 0.066, 0.046, 0.019, CHEST, 0.004);
    // 아래로 늘어진 끈
    const tail = chainSkin('neckTailL_', B.chest);
    const pts = [[0.004, 1.2095, K[2] + 0.002], torsoFront(0.016, 1.19, 0.011), torsoFront(0.028, 1.168, 0.0085), torsoFront(0.04, 1.146, 0.0085)];
    ribbonTail(tmp.bow, pts, 0.017, 0.035, {
      normal: (p) => torsoFrontNormal(p[0], p[1]),
      skin: (c) => tail(c),
      notch: 0.014,
      cup: 0.25,
    });
  });
  // 매듭과 보석
  ball(bow, [K[0], K[1], K[2] + 0.002], [0.0105, 0.0125, 0.009], { nu: 12, nv: 8, skin: CHEST });
  ball(parts.gold, [K[0], K[1], K[2] + 0.0085], [0.0108, 0.0136, 0.0045], { nu: 16, nv: 8, skin: CHEST });
  ball(parts.gem, [K[0], K[1], K[2] + 0.011], [0.0078, 0.0104, 0.0052], { nu: 16, nv: 8, skin: CHEST });
}

// 모서리가 둥근 납작한 판. c 가운데, n 판이 향하는 쪽
function plate(mesh, c, n, hw, hh, depth, skin, prm) {
  sweep(mesh, {
    nu: 16,
    nv: 2,
    path: (t) => add(c, scale(n, depth * (t - 0.5))),
    hint: [0, 1, 0],
    section: (t, a) => [sgnPow(Math.cos(a), 0.35) * hh, sgnPow(Math.sin(a), 0.35) * hw],
    skin: () => skin,
    prm: () => prm,
    capStart: true,
    capEnd: true,
  });
}

function buildBelt(parts) {
  // 버클 두 개와 버클을 지나는 세로 끈
  bothSides(parts, (tmp) => {
    const ang = 0.38;
    const n = normalize([Math.sin(ang) * 0.9, 0, Math.cos(ang)]);
    const skin = [B.spine, 1];
    plate(tmp.belt, torsoPoint(ang, 1.012, 0.0052), n, 0.0062, 0.036, 0.004, skin, [0.6, 1, 0, 0]);
    const c = torsoPoint(ang, 1.012, 0.0085);
    plate(tmp.gold, c, n, 0.0092, 0.0128, 0.0045, skin, [0.7, 1, 0, 0]);
    plate(tmp.belt, add(c, scale(n, 0.0012)), n, 0.0056, 0.0088, 0.0045, skin, [0, 1, 0, 0]);
    plate(tmp.gold, add(c, scale(n, 0.002)), n, 0.0013, 0.0092, 0.0045, skin, [0, 1, 0, 0]);
  });
}

function buildBackBow(parts) {
  const HIPS = [B.hips, 0.6, B.spine, 0.4];
  const K = [0, 1.008, -0.064];
  bothSides(parts, (tmp) => {
    bowLoop(tmp.bow, [0.006, K[1], K[2]], normalize([1, 0.1, 0.12]), [0, 0, -1], 0.082, 0.064, 0.024, HIPS, -0.004);
    const tail = chainSkin('backTailL_', B.hips);
    const c = chainByName('backTailL_');
    const pts = [[0.008, 1.004, K[2] - 0.004], add(c.points[0], [0.004, -0.02, -0.008]), add(c.points[1], [0.004, 0, -0.004]), add(c.points[2], [0.004, 0, -0.003])];
    ribbonTail(tmp.bow, pts, 0.03, 0.05, {
      normal: (p) => normalize([p[0] * 0.5, 0.55, -1]),
      skin: (cc) => tail(cc),
      notch: 0.02,
      cup: 0.25,
      nv: 14,
    });
  });
  ball(parts.bow, [K[0], K[1], K[2] - 0.004], [0.014, 0.017, 0.012], { nu: 12, nv: 8, skin: HIPS });
}

/* ---------- 머리 장식과 귀걸이 ---------- */

function buildHairOrnament(parts) {
  const HEAD = [B.head, 1];
  // 원화의 자리: 귀 위쪽 옆머리. 그림을 입힌 머리카락 면보다 바깥에 둔다.
  // 새 시트의 자리: 귀 바로 뒤 위쪽. 옆에서는 리본 끈이 귀 뒤로 내려오고, 정면에서는 머리 윤곽 밖으로 보인다.
  // 꽃은 정면과 옆 모두에서 보이도록 앞과 옆의 사이를 향하게 한다.
  const a = 98 * DEG;
  const base = headSurface(a, 0.82, 0.052);
  const hn = headNormal(a, 0.82);
  const face = normalize([hn[0] * 0.7, hn[1] * 0.4 + 0.1, hn[2] * 0.7 + 0.5]);
  const right = normalize(cross([0, 1, 0], face));
  const up = cross(face, right);
  // 줄무늬 리본: 꽃 뒤의 고리 둘
  const K = add(add(base, scale(right, 0.012)), scale(face, -0.004));
  const out = face;
  const mixDir = (r, u, f) => normalize(add(add(scale(right, r), scale(up, u)), scale(face, f)));
  // 치수는 처음 크기로 적고, 넣을 때 머리 크기에 맞춰 옮긴다. 고리와 꽃은 모양이 찌그러지지 않게 통째로 옮긴다.
  const rigid = rigidFit(base);
  parts.ribbon.warp = rigid;
  // 고리 둘: 하나는 꽃 위 바깥으로, 하나는 옆으로 뻗어 꽃 뒤에서 보인다.
  // 납작한 띠가 접힌 고리: 하나는 꽃 위 바깥으로, 하나는 옆 아래로 뻗는다.
  // 시트의 리본: 양옆으로 뻗은 고리 둘(안쪽 고리는 꽃에 가린다)과 아래로 늘어진 끈 둘
  bowLoop(parts.ribbon, K, mixDir(0.95, 0.3, -0.05), out, 0.05, 0.046, 0.009, HEAD, 0.002);
  bowLoop(parts.ribbon, K, mixDir(-0.9, 0.36, -0.08), out, 0.044, 0.042, 0.009, HEAD, 0.002);
  ball(parts.ribbon, add(K, scale(out, 0.004)), [0.009, 0.01, 0.008], { nu: 10, nv: 6, skin: HEAD });
  // 늘어진 끈 두 가닥
  parts.ribbon.warp = (p) => {
    // 매듭 가까이는 통째로 옮긴 자리, 아래로는 사슬을 따라 옮긴 자리
    const u = rigid(p);
    const v = headFit(p);
    const k = smoothstep(K[1] - 0.004, K[1] - 0.05, p[1]);
    return [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k, u[2] + (v[2] - u[2]) * k];
  };
  for (const name of ['ribbonA_', 'ribbonB_']) {
    const c = chainByName(name);
    const skin = chainSkin(name, B.head);
    const pts = [add(K, [0.002, -0.004, 0]), add(c.points[0], [0, 0.004, 0]), c.points[1], c.points[2]];
    ribbonTail(parts.ribbon, pts, 0.022, 0.034, {
      normal: () => face,
      skin: (cc) => skin(cc),
      notch: 0.02,
      cup: 0.5,
      nv: 14,
    });
  }
  parts.ribbon.warp = null;
  for (const m of [parts.flower, parts.gold]) m.warp = rigid;
  flower(parts, add(base, scale(face, 0.016)), face, 0.035, HEAD, 0.5);
  for (const m of [parts.flower, parts.gold]) m.warp = null;
}

function buildEarrings(parts) {
  for (const s of [1, -1]) {
    const c = chainByName(s > 0 ? 'earringL_' : 'earringR_');
    const skin = [c.joints[0], 1];
    for (const m of [parts.flower, parts.gold]) m.warp = headFit;
    ball(parts.gold, [0.091 * s, 1.3495, -0.0105], [0.0022, 0.0045, 0.0022], { nu: 8, nv: 5, skin, prm: [0.5, 1, 0, 0] });
    flower(parts, [0.0922 * s, 1.3375, -0.0095], normalize([0.78 * s, 0.05, 0.62]), 0.0115, skin, 0.3);
    for (const m of [parts.flower, parts.gold]) m.warp = null;
  }
}

export function buildOutfit(parts) {
  buildCollar(parts);
  buildBlouseFront(parts);
  buildNeckBow(parts);
  buildBelt(parts);
  buildSkirt(parts);
  buildBackBow(parts);
  buildHairOrnament(parts);
  buildEarrings(parts);
}

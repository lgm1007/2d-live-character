// 전신 원화(art/<캐릭터>/full-body.png)를 레이어로 나누는 계산. 브라우저(tools/cut.html)에서 돈다.
// 좌표는 모두 전신 원화의 화소 자리다.

// 캐릭터마다 다른 값(tools/spec-*.js): 자르는 범위, 부위의 자리, 머리카락 색.
// useSpec 으로 캐릭터를 고른 뒤 matteWhite 와 cut 을 부른다. head 는 그 캐릭터의 얼굴 기준(makeRig(...).HEAD)이다.
export let FULL, CROP, LID, SOLID, POLY;
let HEAD, hairColor, FIX, VOID, SOFT;
export function useSpec(spec, head) {
  ({ FULL, CROP, LID, SOLID, POLY, hairColor } = spec);
  FIX = spec.fix ?? {};
  VOID = spec.VOID ?? [];
  SOFT = spec.SOFT ?? null;
  HEAD = head;
}

export function matteWhite(image, origin) {
  const { width: W, height: H, data } = image;
  const N = W * H;
  // 몸의 자리(SOLID)
  const solid = new Uint8Array(N);
  for (const poly of SOLID) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (let y = Math.max(0, Math.floor(y0 - origin.y)); y <= Math.min(H - 1, Math.ceil(y1 - origin.y)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0 - origin.x)); x <= Math.min(W - 1, Math.ceil(x1 - origin.x)); x += 1) {
        if (inside(poly, x + origin.x + 0.5, y + origin.y + 0.5)) solid[y * W + x] = 1;
      }
    }
  }
  // 배경으로 볼 만큼 흰가. 머리카락 둘레(SOFT.maxY 위, SOLID 밖)에서는 조금 덜 흰 화소도 배경으로 본다.
  // 가닥에 둘러싸인 좁은 틈은 완전히 희지 않아서, 그대로 두면 틈이 불투명한 흰 조각으로 남는다.
  const softRows = SOFT ? Math.max(0, Math.min(H, SOFT.maxY - origin.y)) * W : 0;
  const near = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) near[i] = Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) >= (i < softRows && !solid[i] ? SOFT.min : 249) ? 1 : 0;

  const bg = new Uint8Array(N);
  const stack = [];
  const push = (i) => { if (near[i] && !bg[i]) { bg[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x += 1) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y += 1) { push(y * W); push(y * W + W - 1); }
  // 윤곽선에 둘러싸여 가장자리에서 닿지 못하지만 배경인 자리(VOID: 두 다리 사이 따위)에서도 따라 들어간다.
  for (const poly of VOID) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (let y = Math.max(0, Math.floor(y0 - origin.y)); y <= Math.min(H - 1, Math.ceil(y1 - origin.y)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0 - origin.x)); x <= Math.min(W - 1, Math.ceil(x1 - origin.x)); x += 1) {
        if (inside(poly, x + origin.x + 0.5, y + origin.y + 0.5)) push(y * W + x);
      }
    }
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % W;
    if (x > 0) push(i - 1);
    if (x < W - 1) push(i + 1);
    if (i >= W) push(i - W);
    if (i < N - W) push(i + W);
  }
  const hole = new Uint8Array(N);
  const seen = new Uint8Array(N);
  const limit = (CROP.y + CROP.h - origin.y) * W;
  for (let s = 0; s < limit; s += 1) {
    if (!near[s] || bg[s] || seen[s]) continue;
    const list = [s];
    seen[s] = 1;
    let inSolid = 0;
    for (let k = 0; k < list.length; k += 1) {
      const i = list[k];
      inSolid += solid[i];
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (j >= 0 && j < N && near[j] && !bg[j] && !seen[j]) { seen[j] = 1; list.push(j); }
      }
    }
    if (inSolid * 2 < list.length) for (const i of list) hole[i] = 1;
  }
  for (let i = 0; i < N; i += 1) if (hole[i]) bg[i] = 1;
  // 가장자리의 섞인 화소: 둘레에서 가장 짙은 화소의 색이 흰 바탕을 얼마만큼 덮었는가로 푼다.
  const lum = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x;
    if (bg[i]) { out[i * 4 + 3] = 0; continue; }
    let edge = false;
    for (let dy = -1; dy <= 1 && !edge; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      if (bg[yy * W + xx]) { edge = true; break; }
    }
    if (!edge) continue;
    let ref = i, refL = lum(i);
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const j = yy * W + xx;
      if (!bg[j] && lum(j) < refL) { refL = lum(j); ref = j; }
    }
    let num = 0, den = 0;
    for (let c = 0; c < 3; c += 1) {
      const d = data[ref * 4 + c] - 254;
      num += (data[i * 4 + c] - 254) * d;
      den += d * d;
    }
    if (den < 1200) continue;
    const a = Math.min(1, Math.max(0, num / den));
    for (let c = 0; c < 3; c += 1) out[i * 4 + c] = data[ref * 4 + c];
    out[i * 4 + 3] = a < 0.06 ? 0 : Math.round(a * 255);
  }
  data.set(out);
  return { bg, hole, solid };
}

function inside(poly, x, y) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export { inside };

export function cut(image, lid) {
  // 머리카락의 색: 윤곽선(ink), 옅은 가닥을 풀 때의 기준(ref), 뒤로 넘어간 머리카락(shade), 턱 밑의 그늘(dim)
  const TONE = FIX.tone;
  const { width: W, height: H, data } = image;
  const N = W * H;
  const polyMask = (poly) => {
    const m = new Uint8Array(N);
    if (!poly.length) return m;
    const list = Array.isArray(poly[0][0]) ? poly : [poly];
    for (const one of list) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const [x, y] of one) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      for (let y = Math.max(0, Math.floor(y0 - CROP.y)); y <= Math.min(H - 1, Math.ceil(y1 - CROP.y)); y += 1) {
        for (let x = Math.max(0, Math.floor(x0 - CROP.x)); x <= Math.min(W - 1, Math.ceil(x1 - CROP.x)); x += 1) {
          if (inside(one, x + CROP.x + 0.5, y + CROP.y + 0.5)) m[y * W + x] = 1;
        }
      }
    }
    return m;
  };
  // 번갈아 4방향과 8방향으로 넓혀 둥근 꼴에 가깝게 한다.
  const grow = (m, r, value = 1) => {
    let cur = m;
    for (let k = 0; k < r; k += 1) {
      const next = Uint8Array.from(cur);
      const diag = k % 2 === 1;
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const i = y * W + x;
        if (cur[i] === value) continue;
        let hit = (x > 0 && cur[i - 1] === value) || (x < W - 1 && cur[i + 1] === value) || (y > 0 && cur[i - W] === value) || (y < H - 1 && cur[i + W] === value);
        if (!hit && diag) hit = (x > 0 && y > 0 && cur[i - W - 1] === value) || (x < W - 1 && y > 0 && cur[i - W + 1] === value) || (x > 0 && y < H - 1 && cur[i + W - 1] === value) || (x < W - 1 && y < H - 1 && cur[i + W + 1] === value);
        if (hit) next[i] = value;
      }
      cur = next;
    }
    return cur;
  };
  const dilate = (m, r) => grow(m, r, 1);
  const erode = (m, r) => grow(m, r, 0);
  const and = (a, b) => a.map((v, i) => v & b[i]);
  const not = (a) => a.map((v) => 1 - v);
  // 가장 큰 덩어리만 남긴다(min 보다 작은 덩어리는 버린다).
  const components = (m, keep) => {
    const label = new Int32Array(N);
    const sizes = [0];
    const stack = [];
    for (let s = 0; s < N; s += 1) {
      if (!m[s] || label[s]) continue;
      const id = sizes.length;
      let size = 0;
      stack.push(s);
      label[s] = id;
      while (stack.length) {
        const i = stack.pop();
        size += 1;
        const x = i % W;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
          if (j >= 0 && j < N && m[j] && !label[j]) { label[j] = id; stack.push(j); }
        }
      }
      sizes.push(size);
    }
    const out = new Uint8Array(N);
    const biggest = sizes.indexOf(Math.max(...sizes));
    for (let i = 0; i < N; i += 1) if (label[i] && (keep === 'biggest' ? label[i] === biggest : sizes[label[i]] >= keep)) out[i] = 1;
    return out;
  };

  const upperOf = (a, b) => a.map((v, i) => v | b[i]);

  // 1. 그림의 바깥 윤곽. 배경을 뗀 투명도(matteWhite)를 그대로 쓰고, 그림에서 떨어진 작은 점은 버린다.
  const alpha = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) alpha[i] = data[i * 4 + 3];
  const figure = dilate(components(alpha.map((a) => (a > 96 ? 1 : 0)), 20), 2);
  for (let i = 0; i < N; i += 1) if (!figure[i]) alpha[i] = 0;
  const A = alpha.map((a) => (a > 20 ? 1 : 0));
  const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const patch = new Uint8Array(N);
  const cutNear = new Uint8Array(N);

  // 2. 머리카락 색. 가는 선(턱선, 눈썹, 옷의 윤곽선)은 열림 연산으로 떨어낸다.
  const hc = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) hc[i] = A[i] && hairColor(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) ? 1 : 0;
  const eyes = polyMask([POLY.eyeL, POLY.eyeR]);
  let hair = components(and(dilate(erode(hc, 1), 2), hc), 80);
  // 옷이 머리카락과 같은 색인 캐릭터는 머리카락이 있는 자리(hairZone)를 따로 잡아 둔다.
  if (POLY.hairZone) hair = and(hair, polyMask(POLY.hairZone));
  const neckSide = polyMask(POLY.neck);
  // 프릴의 테두리 둘레에서는 밝은 화소를 머리카락으로 보지 않는다. 머리카락에 섞이면 머리카락이 한 화소 움직일 때
  // 그 밝은 화소가 제자리에 남은 프릴의 테두리선을 덮어 흰 점선이 된다.
  const frillNear = dilate(polyMask(POLY.frillEdge), 3);
  for (let i = 0; i < N; i += 1) if (frillNear[i] && hair[i] && 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] > 165) hair[i] = 0;
  for (let i = 0; i < N; i += 1) if (neckSide[i]) hair[i] = 0;

  // 2-1. 눈. 눈 자리 안에서 속눈썹(아주 어두운 색), 눈동자(보랏빛), 그 선에 둘러싸인 흰자만 뗀다.
  // 같은 자리에 걸친 앞머리(중간 밝기의 갈색)와 살색은 건드리지 않는다.
  const dark = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    if (!eyes[i] || !A[i]) continue;
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // 아랫눈꺼풀의 분홍 선처럼 살색보다 짙은 곳도 눈에 넣는다. 다만 머리카락으로 읽힌 곳(눈에 걸친 앞머리)은 아주 어두울 때만 넣는다.
    if (lum < 80 || (b - g > 26 && r - g > 12 && lum < 232) || (lum < 204 && !hair[i])) dark[i] = 1;
  }
  const lashes = components(dilate(dark, 1), 50);
  for (let i = 0; i < N; i += 1) if (!lashes[i]) dark[i] = 0;
  const wall = dilate(dark, 2);
  const outside = new Uint8Array(N);
  const queue = [];
  for (let i = 0; i < N; i += 1) {
    if (!eyes[i] || wall[i]) continue;
    if (!eyes[i - 1] || !eyes[i + 1] || !eyes[i - W] || !eyes[i + W]) { outside[i] = 1; queue.push(i); }
  }
  while (queue.length) {
    const i = queue.pop();
    for (const j of [i - 1, i + 1, i - W, i + W]) if (j >= 0 && j < N && eyes[j] && !wall[j] && !outside[j]) { outside[j] = 1; queue.push(j); }
  }
  const enclosed = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) enclosed[i] = eyes[i] && !outside[i] ? 1 : 0;
  const core = and(dilate(upperOf(dark, erode(enclosed, 2)), 1), eyes);
  // 머리카락과 이어진 속눈썹 조각과 쌍꺼풀 선도 눈에 넣는다. 얼굴이나 머리카락에 남으면 눈을 감아도 사라지지 않는다.
  const lashMask = polyMask(POLY.lash);
  const creaseMask = polyMask(POLY.crease);
  for (let i = 0; i < N; i += 1) {
    if (!A[i]) continue;
    const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    // 쌍꺼풀 자리에서는 살색(밝기 232 안팎)보다 짙은 선만 고른다.
    if (lashMask[i] || (creaseMask[i] && !hair[i] && lum < 222)) core[i] = 1;
  }
  // 속눈썹에 이어진 아주 짙은 화소는 눈 자리 안에서 끝까지 따라가 눈에 넣는다. 속눈썹과 머리카락은 색이 같아서
  // 속눈썹의 윗부분이 군데군데 머리카락으로 읽히는데, 그대로 두면 눈꺼풀이 내려올 때 그 조각만 제자리에 남아 윗선이 톱니처럼 보인다.
  {
    const list = [];
    for (let i = 0; i < N; i += 1) if (core[i]) list.push(i);
    while (list.length) {
      const i = list.pop();
      for (const j of [i - 1, i + 1, i - W, i + W]) {
        if (j < 0 || j >= N || core[j] || !eyes[j] || !A[j]) continue;
        if (0.299 * data[j * 4] + 0.587 * data[j * 4 + 1] + 0.114 * data[j * 4 + 2] < 72) { core[j] = 1; list.push(j); }
      }
    }
  }
  // 속눈썹은 머리카락과 색이 같아서 그 가장자리가 머리카락으로 읽힌다. 큰 머리카락 덩어리와 떨어진 조각은 버린다.
  hair = components(and(hair, not(core)), 150);
  // 눈 바로 둘레에서는 한두 화소 굵기의 머리카락 조각도 버린다(속눈썹의 흐린 가장자리가 점처럼 남지 않게).
  const around = dilate(core, 5);
  const thick = dilate(erode(hair, 1), 1);
  for (let i = 0; i < N; i += 1) if (around[i] && hair[i] && !thick[i]) hair[i] = 0;
  // 속눈썹 둘레의 두 화소도 눈과 함께 뗀다(선의 흐린 가장자리가 얼굴에 남지 않게).
  // 더 넓게 떼면 앞머리 끝의 가는 선까지 딸려 와서, 눈꺼풀이 내려올 때 조각처럼 따라 움직인다.
  // 그 안에 섬처럼 남는 밝은 점(눈가의 반사광)은 메워서 함께 뗀다.
  const rim = upperOf(core, and(dilate(core, 2), not(hair)));
  const eyeOnly = and(and(erode(dilate(rim, 3), 3), not(hair)), A);
  const lumAt = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  // 앞머리 가닥의 끝은 눈에 넣지 않는다(아래에서 머리카락으로 돌린다).
  const tipMask = polyMask(POLY.tip);
  for (let i = 0; i < N; i += 1) tipMask[i] = tipMask[i] && A[i] && lumAt(i) < 226 ? 1 : 0;
  for (let i = 0; i < N; i += 1) if (tipMask[i]) eyeOnly[i] = 0;
  // 속눈썹과 머리카락 사이에 낀 밝은 틈도 눈과 함께 뗀다. 머리카락 쪽에 남으면 눈을 감았을 때 흰 점으로 보인다.
  const sidePoly = polyMask(POLY.hairSide);
  const nearCore = dilate(core, 3);
  for (let i = 0; i < N; i += 1) {
    if (!sidePoly[i] || !nearCore[i] || !A[i] || eyeOnly[i]) continue;
    if (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] > 160) eyeOnly[i] = 1;
  }

  // 3. 머리 장식, 얼굴, 몸. 나머지는 모두 머리카락이다.
  // 리본 둘레에는 색이 옅은 가는 머리카락이 지나간다. 색으로 머리카락이 아니라고만 보면 그 가닥이 장식에 섞여 들어가므로,
  // 리본은 파란 화소(와 그 안에 박힌 밝은 무늬)만, 꽃은 꽃의 자리 안에서만 고른다.
  const ornPoly = polyMask(POLY.orn);
  const flowerPoly = polyMask(POLY.flower);
  const blue = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    if (!ornPoly[i] || !A[i] || hair[i]) continue;
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    if (flowerPoly[i] || (b - r > 12 && b >= g)) blue[i] = 1;
  }
  // 꽃잎의 윤곽선은 짙어서 머리카락으로 읽힌다. 꽃에 붙은 두 화소 안의 짙은 화소는 꽃에 넣는다(꽃이 흔들릴 때 윤곽선이 떨어지지 않게).
  const petalRim = and(and(dilate(and(blue, flowerPoly), 2), dilate(flowerPoly, 2)), A);
  for (let i = 0; i < N; i += 1) if (petalRim[i] && !blue[i] && 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] < 150) { blue[i] = 1; hair[i] = 0; }
  const ornFill = and(and(erode(dilate(blue, 2), 2), ornPoly), A);
  const orn = components(upperOf(blue, and(ornFill, not(hair))), 15);
  let face = and(and(and(polyMask(POLY.face), not(hair)), not(orn)), A);
  // 머리카락 사이로 한두 화소 굵기로 뻗은 가지(턱선이 머리카락 밑으로 이어진 자리 따위)는 떼어 낸다.
  // 얼굴에 두면 고개를 돌릴 때 그 점들이 얼굴을 따라 살 위로 나오고, 머리카락에는 구멍이 남는다.
  face = and(dilate(erode(face, 1), 1), face);
  face = components(upperOf(face, eyeOnly), 'biggest');
  // 목의 왼쪽 윤곽선 위쪽과, 양쪽 턱선 바로 밑의 목 살(얼굴의 자리가 턱선보다 조금 넓어서 얼굴로 읽힌 부분)
  const neckLeftLine = polyMask(FIX.neckUnder ?? []);
  // 턱 밑의 그늘진 머리카락과 맞닿은 턱선은 짙어서 머리카락으로 읽힌다. 그 머리카락은 몸 레이어로 옮기므로(POLY.back),
  // 턱선은 얼굴에 넣어야 고개를 움직일 때 얼굴과 함께 간다.
  {
    // 목의 윤곽선이 턱에 닿는 자리는 뺀다(거기까지 얼굴에 넣으면 턱 밑에 짧은 선이 매달린다).
    const neckTop = upperOf(dilate(neckSide, 1), polyMask(FIX.neckTopL ?? []));
    // 목의 왼쪽 윤곽선 위쪽은 얼굴의 자리 안에 들어와 있다. 얼굴에서 빼서 몸(목)에 둔다.
    for (let i = 0; i < N; i += 1) if (neckLeftLine[i]) face[i] = 0;
    const neckTopR = polyMask(FIX.neckTopR ?? []);
    // 턱 아래쪽(목 위)에서도 같다. 얼굴의 자리 바로 밖에 남은 턱선의 짙은 화소가 몸에 있으면 턱이 움직일 때 점으로 남는다.
    const chin = polyMask(FIX.chin ?? []);
    const zone = and(and(upperOf(dilate(polyMask(POLY.back ?? []), 9), chin), dilate(face, 2)), not(upperOf(neckTop, neckTopR)));
    for (let i = 0; i < N; i += 1) {
      if (!zone[i] || face[i] || !A[i] || orn[i]) continue;
      if (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] < 150) { face[i] = 1; hair[i] = 0; }
    }
    // 턱선과 살 사이의 섞인 화소(중간 밝기)는 머리카락으로 읽히기도 한다. 얼굴에 둘러싸인 그런 화소를 얼굴에 넣지 않으면
    // 얼굴 레이어에 구멍으로 남아서, 밑의 짙은 머리카락이 비쳐 턱선이 톱니처럼 보인다.
    const holes = [];
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      if (!zone[i] || face[i] || !A[i] || orn[i]) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if ((dx || dy) && face[i + dy * W + dx]) n += 1;
      if (n >= 5) holes.push(i);
    }
    for (const i of holes) { face[i] = 1; hair[i] = 0; }
  }
  // 턱선이 목선에 닿는 끝(FIX.jawJoin)은 얼굴에 넣는다. 비어 있으면 고개를 돌릴 때 턱선의 끝과 목선 사이가 벌어진다.
  {
    const join = polyMask(FIX.jawJoin ?? []);
    for (let i = 0; i < N; i += 1) if (join[i] && A[i]) { face[i] = 1; hair[i] = 0; }
  }
  const earrings = and(polyMask(POLY.earrings), A);
  face = and(and(face, not(earrings)), not(tipMask));

  // 3-1. 눈썹. 선 둘레의 띠에서, 눈썹이 없었다면 보였을 색을 먼저 짐작한다: 앞머리의 결을 따라 띠의 위아래 바깥 색을 이어 붙인다.
  // 결을 따라 잇기 때문에 눈썹과 엇갈리는 가닥의 윤곽선이 끊기지 않는다.
  // 눈썹 레이어에는 그 색과 원화의 차이만 반투명하게 담는다. 짐작한 색 위에 눈썹을 겹치면 원화와 같아진다.
  const browFill = new Float32Array(N * 3);
  const browZone = new Uint8Array(N);
  const sampleAt = (x, y) => {
    const fx = Math.min(W - 1.001, Math.max(0, x - 0.5));
    const fy = Math.min(H - 1.001, Math.max(0, y - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const out = [0, 0, 0];
    for (const [j, w] of [[y0 * W + x0, (1 - tx) * (1 - ty)], [y0 * W + x0 + 1, tx * (1 - ty)], [(y0 + 1) * W + x0, (1 - tx) * ty], [(y0 + 1) * W + x0 + 1, tx * ty]]) {
      for (let c = 0; c < 3; c += 1) out[c] += data[j * 4 + c] * w;
    }
    return out;
  };
  const browOf = ({ line, dir }) => {
    const zone = new Uint8Array(N);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const px = x + CROP.x + 0.5, py = y + CROP.y + 0.5;
      let best = 1e9;
      for (let k = 0; k < line.length - 1; k += 1) {
        const [ax, ay] = line[k];
        const [bx, by] = line[k + 1];
        const t = Math.min(1, Math.max(0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        best = Math.min(best, Math.hypot(px - ax - (bx - ax) * t, py - ay - (by - ay) * t));
      }
      const i = y * W + x;
      if (best <= 2.8 && A[i] && !orn[i] && !eyeOnly[i]) zone[i] = 1;
    }
    const len = Math.hypot(dir[0], dir[1]);
    const d = [dir[0] / len, dir[1] / len];
    const reach = (x, y, sign) => {
      let t = 0;
      while (t < 10) {
        t += 0.5;
        const xx = Math.floor(x + 0.5 + d[0] * t * sign), yy = Math.floor(y + 0.5 + d[1] * t * sign);
        if (xx < 0 || yy < 0 || xx >= W || yy >= H || !zone[yy * W + xx]) break;
      }
      return t + 0.6;
    };
    const own = new ImageData(W, H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (!zone[i]) continue;
      browZone[i] = 1;
      const ta = reach(x, y, 1), tb = reach(x, y, -1);
      const ca = sampleAt(x + 0.5 + d[0] * ta, y + 0.5 + d[1] * ta);
      const cb = sampleAt(x + 0.5 - d[0] * tb, y + 0.5 - d[1] * tb);
      // 원화를 그대로 되살리는 데 필요한 가장 작은 불투명도를 구하고, 먹이 너무 검어지지 않게 조금 올린다.
      let need = 0;
      const f = [0, 0, 0];
      for (let c = 0; c < 3; c += 1) f[c] = (ca[c] * tb + cb[c] * ta) / (ta + tb);
      // 눈썹의 먹은 밑의 색보다 어둡다. 원화가 짐작한 색보다 밝은 곳은 짐작이 틀린 곳이므로(살이 머리카락 사이로 보이는 자리) 원화를 그대로 둔다.
      if (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] > 0.299 * f[0] + 0.587 * f[1] + 0.114 * f[2] - 3) {
        for (let c = 0; c < 3; c += 1) browFill[i * 3 + c] = data[i * 4 + c];
        continue;
      }
      for (let c = 0; c < 3; c += 1) {
        browFill[i * 3 + c] = f[c];
        const o = data[i * 4 + c];
        need = Math.max(need, o < f[c] ? (f[c] - o) / Math.max(1, f[c]) : (o - f[c]) / Math.max(1, 255 - f[c]));
      }
      if (need < 0.03) continue;
      const a = Math.min(1, need * 1.6 + 0.02);
      for (let c = 0; c < 3; c += 1) own.data[i * 4 + c] = Math.min(255, Math.max(0, (data[i * 4 + c] - f[c] * (1 - a)) / a));
      own.data[i * 4 + 3] = Math.round(a * alpha[i]);
    }
    return own;
  };
  const browL = POLY.brow ? browOf(POLY.brow.L) : new ImageData(W, H);
  const browR = POLY.brow ? browOf(POLY.brow.R) : new ImageData(W, H);
  // 머리카락을 앞에 있는 것(리본, 머리 장식) 밑으로 이어 그린다. 경계를 거울 삼아 안쪽의 그림을 뒤집어 붙이므로
  // 가닥의 결과 명암이 이어진다. 끝에는 짙은 윤곽선을 두고 흐리게 닫는다. 머리카락이 흔들려 앞의 것에서 벗어날 때만 보인다.
  const extendUnder = (out, own, cover, reach) => {
    // 머리카락 레이어에는 가닥 사이로 비치는 흰 옷 화소도 섞여 있다. 그런 밝은 화소는 베끼지 않는다.
    // 베끼면 이어 그린 부분에 흰 점이 생겨서, 머리카락이 비켜날 때 리본 옆에 흰 점으로 나온다.
    const dim = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] < 145;
    const src = erode(own, 1).map((v, i) => (v && dim(i) ? 1 : 0));
    // 가닥의 윤곽선을 리본 뒤로 곧게 이었을 때 그 바깥이 되는 자리에는 그리지 않는다.
    // 거기까지 그리면 머리카락이 비켜날 때 가닥의 끝 옆으로 네모난 덩어리가 삐져나온다.
    const behind = and(dilate(own, reach), cover);
    const clip = polyMask(POLY.noHairBehind);
    const target = and(behind, not(clip));
    for (let i = 0; i < N; i += 1) if (behind[i] && clip[i]) out.data[i * 4 + 3] = 0;
    const ink = TONE.ink;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (!target[i]) continue;
      let best = 1e9, bx = -1, by = -1;
      for (let dy = -reach - 2; dy <= reach + 2; dy += 1) for (let dx = -reach - 2; dx <= reach + 2; dx += 1) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H || !src[yy * W + xx]) continue;
        const d = dx * dx + dy * dy;
        if (d < best) { best = d; bx = xx; by = yy; }
      }
      if (bx < 0) { out.data[i * 4 + 3] = 0; continue; }
      const d = Math.sqrt(best);
      // 경계 너머 같은 거리에 있는 머리카락의 색. 거기가 머리카락이 아니면 경계의 색을 쓴다.
      let mx = Math.round(2 * bx - x), my = Math.round(2 * by - y);
      if (mx < 0 || my < 0 || mx >= W || my >= H || !own[my * W + mx] || !dim(my * W + mx)) { mx = bx; my = by; }
      const j = my * W + mx;
      const edge = Math.min(1, Math.max(0, (d - (reach - 3.2)) / 1.6)) * 0.75;
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = data[j * 4 + c] * (1 - edge) + ink[c] * edge;
      out.data[i * 4 + 3] = Math.round(alpha[i] * Math.min(1, Math.max(0, reach - d)));
    }
    return out;
  };
  // 얼굴 뒤로 이어 그린 머리카락은 턱 밑(목 둘레)에서는 지운다. 거기서는 고개를 돌릴 때 목이 보여야 하는데,
  // 머리카락이 깔려 있으면 턱선 옆에 짙은 줄이 따로 떠 보인다.
  const clearNearNeck = (out) => {
    const nearNeck = dilate(body, 14);
    for (let i = 0; i < N; i += 1) if (nearNeck[i] && !hairAll[i]) out.data[i * 4 + 3] = 0;
    return out;
  };
  // 얼굴도 머리카락 밑으로 이어 그리는데, 목 옆에서는 지운다. 얼굴의 살색은 목보다 밝아서,
  // 머리카락이 목에서 벌어질 때 목 옆에 밝은 줄로 보인다. 거기서는 몸 레이어의 목 색이 보여야 한다.
  const clearFaceByNeck = (out) => {
    const nearNeck = dilate(body, 20);
    // 살과 맞닿은 섞인 화소의 자리는 남긴다. 그 위의 머리카락이 반투명해서 밑의 살색이 비쳐야 원화와 같아진다.
    // 목 바로 옆에서는 그 자리도 지운다. 남기면 고개를 돌릴 때 목의 윤곽선 바깥에 밝은 점으로 따라 나온다.
    const byNeck = dilate(neckSide, 8);
    for (let i = 0; i < N; i += 1) if (nearNeck[i] && hairAll[i] && (!fringeBySkin[i] || byNeck[i])) out.data[i * 4 + 3] = 0;
    return out;
  };
  // 눈썹 밑에 깔리는 레이어의 그 자리를 짐작한 색으로 바꾼다.
  const underBrow = (out, mask) => {
    for (let i = 0; i < N; i += 1) {
      if (!browZone[i] || !mask[i]) continue;
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = browFill[i * 3 + c];
    }
    return out;
  };
  const skin = and(face, not(eyeOnly));
  let body = and(and(and(and(polyMask(POLY.body), not(hair)), not(face)), not(orn)), A);
  body = and(components(body, 25), not(earrings));
  // 머리카락의 윤곽선이 옷에 번진 화소를 몸에서 머리카락으로 돌린다. 몸에 두면 머리카락이 비켜날 때 옷 위에 점이나 점선으로 남는다.
  // 다만 옷의 주름선(프릴의 접힌 선)도 머리카락과 색이 비슷하고 머리카락에 닿아 있다. 그것까지 돌리면 프릴이 머리카락을 따라 움직인다.
  // 그래서 머리카락에 바로 붙은 한 화소와, 그 둘레에 따로 떨어진 아주 작은 점만 고른다. 길게 뻗은 선은 옷의 것으로 둔다.
  // 고르는 일은 모두 처음의 몸을 보고 한 번에 한다(차례로 하면 선이 끝에서부터 조금씩 깎여 나간다).
  const lumOf = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const touching = dilate(hair, 1);
  const closeBy = dilate(hair, 2);
  const darkBody = body.map((v, i) => (v && lumOf(i) < 120 ? 1 : 0));
  const bigDark = components(darkBody, 8);
  const midBody = body.map((v, i) => (v && lumOf(i) < 175 ? 1 : 0));
  const bigMid = components(midBody, 5);
  // 머리카락과 같은 색이지만 옷의 것인 선(FIX.keepBody: 가닥 끝이 닿는 후드의 윤곽선). 머리카락으로 돌리면 가닥 끝에 점으로 매달리고 옷의 선에는 밝은 구멍이 난다.
  const keepBody = polyMask(FIX.keepBody ?? []);
  const toHair = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    if (!body[i] || !closeBy[i] || neckSide[i] || keepBody[i]) continue;
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const lum = lumOf(i);
    if ((darkBody[i] && !bigDark[i]) || (midBody[i] && !bigMid[i])) toHair[i] = 1;
    // 목 옆에서는 두 화소까지, 조금 더 밝은 화소까지 머리카락으로 본다. 목의 가장자리에 남으면 머리카락이 벌어질 때 가는 세로줄이 된다.
    else if (touching[i] && hairColor(r, g, b) && lum < 165) toHair[i] = 1;
    // 옷은 희거나 옅은 보랏빛이다. 머리카락에 붙어서 붉은 기가 도는 밝은 화소는 머리카락 윤곽선이 옷에 번진 것이다(목 옆은 살색이라 뺀다).
    else if (touching[i] && !neckSide[i] && r - g > 14 && b - r < -12 && lum < 200) toHair[i] = 1;
  }
  for (let i = 0; i < N; i += 1) if (toHair[i] && !(frillNear[i] && lumOf(i) > 165)) body[i] = 0;
  // 몸과 머리카락의 경계를 고른다. 화소마다 색으로 갈라서 경계가 들쭉날쭉하고, 머리카락 안에 몸으로 읽힌 점이나
  // 몸 안에 머리카락으로 읽힌 점이 남는다. 머리카락이 비켜나면 그 점들이 제자리에 남아 자국으로 보인다.
  // 둘레 여덟 화소 가운데 같은 쪽이 셋이 안 되는 화소는 반대쪽으로 넘긴다.
  for (let pass = 0; pass < 2; pass += 1) {
    const next = Uint8Array.from(body);
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      if (!A[i] || face[i] || orn[i]) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (dx || dy) n += body[i + dy * W + dx];
      if (body[i] && n < 3) next[i] = 0;
      else if (!body[i] && n > 5) next[i] = 1;
    }
    body = next;
  }
  body = components(body, 25);
  const hairAll = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) hairAll[i] = A[i] && !face[i] && !orn[i] && !body[i] ? 1 : 0;

  // 그림의 바깥 가장자리(배경과 맞닿은 두 화소 안)에 있는 아주 옅은 머리카락 화소는 가는 가닥이 흰 바탕에 섞인 것이다.
  // 그대로 두면 바탕색이 다른 화면에서 흰 점이나 흰 테두리로 보인다. 머리카락의 색이 흰 바탕을 얼마만큼 덮었는가로 풀어 반투명하게 한다.
  {
    const nearBg = dilate(not(A), 2);
    const nearSolid = dilate(upperOf(upperOf(body, face), orn), 2);
    const ref = TONE.ref;
    for (let i = 0; i < N; i += 1) {
      if (!hairAll[i] || !nearBg[i] || nearSolid[i]) continue;
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      if (0.299 * r + 0.587 * g + 0.114 * b < 185) continue;
      let num = 0, den = 0;
      for (let c = 0; c < 3; c += 1) { const d = ref[c] - 254; num += (data[i * 4 + c] - 254) * d; den += d * d; }
      const a = Math.min(1, Math.max(0, num / den));
      for (let c = 0; c < 3; c += 1) data[i * 4 + c] = ref[c];
      alpha[i] = a < 0.08 ? 0 : Math.round(alpha[i] * a);
    }
  }

  // 3-0. 리본. 몸 가운데 남색인 곳을 고르고(가는 윤곽선은 떨어낸다) 안쪽의 밝은 무늬와 브로치를 메운다.
  const bowArea = polyMask(POLY.bowArea);
  const navy = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    if (!body[i] || !bowArea[i]) continue;
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    if (0.299 * r + 0.587 * g + 0.114 * b < 150 && b - r > 4) navy[i] = 1;
  }
  const bowCore = components(dilate(erode(navy, 1), 1), 190);
  const brooch = polyMask(POLY.brooch);
  const bowFill = and(upperOf(erode(dilate(upperOf(bowCore, brooch), 4), 4), dilate(bowCore, 1)), body);
  // 리본의 윤곽선은 거의 검은색이라 남색으로 읽히지 않는다. 둘레 세 화소 안의 짙은 화소를 리본에 넣는다.
  // 빠지면 윤곽선이 몸 레이어에 남아서 머리카락이 그 위로 지나가고, 리본 밑으로 이어 그린 머리카락도 거기서 끊긴다.
  const bowLine = and(dilate(bowFill, 3), body).map((v, i) => (v && 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] < 110 ? 1 : 0));
  const bowInner = upperOf(bowFill, bowLine);
  // 리본과 머리카락 사이에 낀 짙은 화소(윤곽선의 흐린 가장자리)도 리본에 넣는다. 빠지면 머리카락이 흔들릴 때 그 줄만 제자리에 남는다.
  // 그 사이로 보이는 흰 옷은 넣지 않는다. 리본과 함께 앞에 그려지면 머리카락이 지나갈 때 흰 점으로 뜬다.
  const between = and(and(dilate(bowInner, 3), dilate(hairAll, 3)), body);
  const bow = upperOf(bowInner, between.map((v, i) => (v && 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2] < 150 ? 1 : 0)));
  // 리본과 맞닿은 머리카락 두 화소는 리본에 넣는다. 리본의 윤곽선이 번진 자리라 색이 고르지 않아서,
  // 머리카락에 두거나 색으로 골라 나누면 머리카락이 비켜날 때 리본 옆에 점선이 남는다.
  const nearBow = dilate(bow, 2);
  for (let i = 0; i < N; i += 1) if (nearBow[i] && hairAll[i]) { hairAll[i] = 0; body[i] = 1; bow[i] = 1; }

  // 4. 가려진 자리 메우기: 아는 색을 이웃으로 한 화소씩 번지게 한 뒤 고르게 편다.
  const layer = (own, under, reach, o = {}) => {
    const out = new ImageData(W, H);
    const target = reach > 0 ? and(dilate(own, reach), under) : new Uint8Array(N);
    if (o.extra) for (let i = 0; i < N; i += 1) target[i] |= o.extra[i];
    // 번지는 색. 경계의 화소는 위 레이어의 색(윤곽선)이 섞여 있으므로 출발점에서 빼고, 안쪽 색이 그 자리부터 번지게 한다.
    const seed = reach > 0 ? erode(own, 2) : Uint8Array.from(own);
    if (o.seed) for (let i = 0; i < N; i += 1) if (seed[i] && !o.seed(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])) seed[i] = 0;
    const rgb = new Float32Array(N * 3);
    for (let i = 0; i < N; i += 1) if (seed[i]) { rgb[i * 3] = data[i * 4]; rgb[i * 3 + 1] = data[i * 4 + 1]; rgb[i * 3 + 2] = data[i * 4 + 2]; }
    const filled = Uint8Array.from(seed);
    for (let pass = 0; pass < reach + 60; pass += 1) {
      const add = [];
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const i = y * W + x;
        if (filled[i] || !(target[i] || own[i])) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx;
          if (!filled[j]) continue;
          const w = dx && dy ? 0.7 : 1;
          r += rgb[j * 3] * w; g += rgb[j * 3 + 1] * w; b += rgb[j * 3 + 2] * w; n += w;
        }
        if (n > 0) add.push([i, r / n, g / n, b / n]);
      }
      if (!add.length) break;
      for (const [i, r, g, b] of add) { filled[i] = 1; rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b; }
    }
    for (let pass = 0; pass < (o.smooth ?? 14); pass += 1) {
      const next = Float32Array.from(rgb);
      for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        if (own[i] || !target[i] || !filled[i]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (const j of [i - 1, i + 1, i - W, i + W, i]) if (filled[j]) { r += rgb[j * 3]; g += rgb[j * 3 + 1]; b += rgb[j * 3 + 2]; n += 1; }
        next[i * 3] = r / n; next[i * 3 + 1] = g / n; next[i * 3 + 2] = b / n;
      }
      rgb.set(next);
    }
    for (let i = 0; i < N; i += 1) if (own[i]) { rgb[i * 3] = data[i * 4]; rgb[i * 3 + 1] = data[i * 4 + 1]; rgb[i * 3 + 2] = data[i * 4 + 2]; }
    for (let i = 0; i < N; i += 1) {
      const on = own[i] || (target[i] && filled[i]);
      out.data[i * 4] = rgb[i * 3];
      out.data[i * 4 + 1] = rgb[i * 3 + 1];
      out.data[i * 4 + 2] = rgb[i * 3 + 2];
      out.data[i * 4 + 3] = on ? alpha[i] : 0;
    }
    return out;
  };
  const upper = (...masks) => { const m = new Uint8Array(N); for (const one of masks) for (let i = 0; i < N; i += 1) m[i] |= one[i]; return m; };
  // 감은 눈: 시트의 그림을 배경에서 떼어(배경과 색이 다른 만큼 불투명하게) 눈 자리에 얼굴의 기울기대로 놓는다.
  // side 가 -1 이면 좌우를 뒤집는다(그림은 보는 쪽에서 왼쪽 눈의 것이다).
  function closedEye(center, side) {
    const out = new ImageData(W, H);
    const src = lid.data;
    const bg = [0, 0, 0];
    let count = 0;
    for (let x = 0; x < lid.width; x += 1) for (const y of [0, 1, lid.height - 2, lid.height - 1]) {
      for (let c = 0; c < 3; c += 1) bg[c] += src[(y * lid.width + x) * 4 + c];
      count += 1;
    }
    for (let c = 0; c < 3; c += 1) bg[c] /= count;
    const cover = (i) => Math.min(1, Math.max(0, (Math.hypot(src[i * 4] - bg[0], src[i * 4 + 1] - bg[1], src[i * 4 + 2] - bg[2]) - 7) / 95));
    // 그림에는 감은 눈 위에 흐린 회색 선(쌍꺼풀)도 그려져 있다. 표정 그림에는 없는 선이라 짙은 선과 그 가장자리만 남긴다.
    const LW = lid.width, LH = lid.height;
    let keep = new Uint8Array(LW * LH);
    for (let i = 0; i < LW * LH; i += 1) keep[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2] < 120 ? 1 : 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const next = Uint8Array.from(keep);
      for (let y = 1; y < LH - 1; y += 1) for (let x = 1; x < LW - 1; x += 1) {
        const i = y * LW + x;
        if (keep[i - 1] || keep[i + 1] || keep[i - LW] || keep[i + LW] || (pass === 0 && (keep[i - LW - 1] || keep[i - LW + 1] || keep[i + LW - 1] || keep[i + LW + 1]))) next[i] = 1;
      }
      keep = next;
    }
    const matte = (x, y) => {
      if (x < 0 || y < 0 || x >= lid.width || y >= lid.height) return [0, 0, 0, 0];
      const i = (y * lid.width + x) * 4;
      const a = keep[y * lid.width + x] ? cover(y * lid.width + x) : 0;
      if (a <= 0) return [0, 0, 0, 0];
      // 배경이 섞인 색에서 배경을 덜어 낸다.
      return [0, 1, 2].map((c) => Math.min(255, Math.max(0, (src[i + c] - bg[c] * (1 - a)) / a))).concat(a);
    };
    const { ex, ey } = HEAD;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const dx = x + 0.5 - center[0];
      const dy = y + 0.5 - center[1];
      const u = (dx * ex[0] + dy * ex[1]) * side + LID.shift[0];
      const v = dx * ey[0] + dy * ey[1] - LID.shift[1];
      const sx = u / LID.scale + (LID.anchor[0] - LID.x) - 0.5;
      // 표정 그림의 감은 눈은 선이 가늘어서 세로로 조금 줄인다.
      const sy = v / (LID.scale * LID.thin) + (LID.anchor[1] - LID.y) - 0.5;
      if (sx < -1 || sy < -1 || sx > lid.width || sy > lid.height) continue;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const fx = sx - x0, fy = sy - y0;
      const acc = [0, 0, 0, 0];
      for (const [px, py, w] of [[x0, y0, (1 - fx) * (1 - fy)], [x0 + 1, y0, fx * (1 - fy)], [x0, y0 + 1, (1 - fx) * fy], [x0 + 1, y0 + 1, fx * fy]]) {
        const m = matte(px, py);
        acc[0] += m[0] * m[3] * w; acc[1] += m[1] * m[3] * w; acc[2] += m[2] * m[3] * w; acc[3] += m[3] * w;
      }
      if (acc[3] <= 0.004) continue;
      const i = (y * W + x) * 4;
      out.data[i] = acc[0] / acc[3];
      out.data[i + 1] = acc[1] / acc[3];
      out.data[i + 2] = acc[2] / acc[3];
      out.data[i + 3] = Math.round(acc[3] * 255);
    }
    return out;
  }

  // 눈 둘레에서는 머리카락의 가장자리를 흐리게 한다. 눈을 감으면 속눈썹이 덮고 있던 자리에 살색이 드러나는데,
  // 그 경계가 계단처럼 보이지 않게 하려는 것이다. 눈을 뜬 원래 상태에서는 그 밑이 어두운 속눈썹이라 달라지지 않는다.
  const nearEye = dilate(eyeOnly, 5);
  const hairEdge = and(and(dilate(hairAll, 3), nearEye), not(hairAll));
  const soften = (out, own) => {
    let m = Float32Array.from(own);
    for (let pass = 0; pass < 2; pass += 1) {
      const next = Float32Array.from(m);
      for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        if (!nearEye[i]) continue;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += m[i + dy * W + dx];
        next[i] = sum / 9;
      }
      m = next;
    }
    // 머리카락 자신의 화소는 그대로 두고, 속눈썹이 있던 자리로만 흐린 가장자리를 낸다(어두운 색 위라 원화와 차이가 거의 없다).
    for (let i = 0; i < N; i += 1) if (hairEdge[i]) out.data[i * 4 + 3] = core[i] ? Math.round(m[i] * alpha[i]) : 0;
    return out;
  };
  // 속눈썹 끝이 머리카락을 덮고 있던 자리는 얼굴 레이어에서 머리카락 색으로 칠해 둔다(눈 레이어 밑이라 눈을 뜨면 보이지 않는다).
  // 살색으로 두면 눈을 감았을 때 머리카락의 가장자리가 뜯긴 것처럼 보인다.
  const hairSide = and(sidePoly, eyeOnly);
  const sideZone = and(dilate(hairSide, 3), eyeOnly);
  const sideFill = layer(hairAll, sideZone, 40, { seed: (r, g, b) => { const l = 0.299 * r + 0.587 * g + 0.114 * b; return l > 70 && l < 122; }, smooth: 30 });
  const paintHairSide = (out) => {
    let m = Float32Array.from(hairSide);
    for (let pass = 0; pass < 2; pass += 1) {
      const next = Float32Array.from(m);
      for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        if (!sideZone[i]) continue;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += m[i + dy * W + dx];
        next[i] = sum / 9;
      }
      m = next;
    }
    for (let i = 0; i < N; i += 1) {
      if (!sideZone[i] || !sideFill.data[i * 4 + 3]) continue;
      // 자리 안은 머리카락 색으로 꽉 채우고, 그 둘레만 흐리게 섞는다.
      const w = hairSide[i] ? 1 : Math.min(1, m[i] * 1.6);
      // 번지게 한 색은 둘레의 머리카락보다 조금 밝게 나온다. 눈을 감았을 때 그 자리만 밝은 띠로 보이지 않게 조금 낮춘다.
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = out.data[i * 4 + c] * (1 - w) + sideFill.data[i * 4 + c] * 0.94 * w;
    }
    return out;
  };
  // 목이 머리카락과 맞닿는 두 화소는 원화에서 목보다 조금 밝다. 머리카락이 벌어지면 그 줄만 따로 보이므로,
  // 몸 레이어에서는 그 두 화소를 안쪽의 목 색으로 메운다.
  const neckRim = new Uint8Array(N);
  // 목의 가장자리 두 화소(neckRim)는 같은 줄에서 목 안쪽으로 들어간 자리의 색을 베낀다.
  // 번지게 해서 메우면 아래의 옷깃 색이 섞여 올라와 목 옆에 밝은 세로줄이 생긴다.
  const fixNeckRim = (out) => {
    const mid = Math.round(HEAD.neck[0]);
    const nearHair = dilate(hairAll, 4);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (!neckRim[i]) continue;
      // 살색이 아닌 화소(옷깃 끝에서 목 쪽으로 삐져나온 흰 조각)는 목에서 네 화소 안에 있을 때만 고친다. 옷깃의 면은 그대로 둔다.
      const reach = data[i * 4] - data[i * 4 + 2] < 22 ? 4 : 10;
      const step = x < mid ? 1 : -1;
      for (let k = 1; k <= reach; k += 1) {
        const j = i + step * k;
        if (!body[j] || lumAt(j) < 120) break;
        if (nearHair[j] || data[j * 4] - data[j * 4 + 2] < 22) continue;
        for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = data[j * 4 + c];
        break;
      }
    }
    return out;
  };
  const frillZone = polyMask(POLY.frillEdge);
  const frillLine = and(and(hairAll, frillZone), dilate(body, 3)).map((v, i) => (v && lumAt(i) < 165 ? 1 : 0));
  // 머리카락에 가려진 몸. 보이는 몸(옷과 리본)의 틈을 메운 자리(torso)까지만 옷이 이어진다고 본다.
  // 가슴 위로 내려온 가닥의 밑은 옷 색으로 메우고, 그 바깥(어깨 너머)은 뒤로 넘어간 머리카락으로 보고 짙은 머리카락 색으로 채운다.
  // 앞의 머리카락이 들리거나 비켜날 때 흰 배경이나 지어 그린 옷이 아니라 그늘진 머리카락이 보인다.
  // 그림의 바깥 윤곽에서 네 화소 안쪽까지만 채우고 가장자리는 흐리게 닫는다(윤곽 밖으로 움직이지 않는 덩어리가 보이지 않게).
  const torsoFill = erode(dilate(body, 10), 10);
  const torso = new Uint8Array(N);
  const collarTop = (FIX.collarTop ?? 0) - CROP.y;
  for (let i = 0; i < N; i += 1) torso[i] = body[i] || (torsoFill[i] && Math.floor(i / W) >= collarTop) ? 1 : 0;
  const torsoWide = dilate(torso, 4);
  // 옷과 뒤 머리카락의 경계는 한 화소쯤 흐리게 섞는다(계단이 지지 않게). 옷의 가장자리에는 윤곽선의 흐린 화소가 이미 있어서 옷을 더 넓히지는 않는다.
  let torsoSoft = Float32Array.from(torso);
  for (let pass = 0; pass < 2; pass += 1) {
    const next = Float32Array.from(torsoSoft);
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      if (!torsoWide[i] || torso[i]) continue;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += torsoSoft[i + dy * W + dx];
      next[i] = sum / 9;
    }
    torsoSoft = next;
  }
  // 머리카락이 짧아 어깨 뒤로 넘어가지 않는 캐릭터(FIX.noBackShade)는 채우지 않는다.
  const backZone = FIX.noBackShade ? new Uint8Array(N) : and(and(and(hairAll, not(torso)), dilate(torso, 16)), erode(A, 4));
  let backSoft = Float32Array.from(backZone);
  for (let pass = 0; pass < 3; pass += 1) {
    const next = Float32Array.from(backSoft);
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += backSoft[i + dy * W + dx];
      next[i] = sum / 9;
    }
    backSoft = next;
  }
  const nearNeckSide = dilate(neckSide, 3);
  const wideNeckSide = dilate(neckSide, 14);
  const shadeFrill = (out) => {
    const shade = TONE.shade;
    for (let i = 0; i < N; i += 1) {
      if (frillLine[i] || torso[i] || !hairAll[i]) continue;
      // 몸에 바로 붙은 자리는 꽉 채운다(틈으로 배경이 비치지 않게). 바깥쪽 가장자리만 흐리게 한다.
      const back = backZone[i] ? Math.max(ramp(0.25, 0.75, backSoft[i]), torsoWide[i] ? 1 : 0) : 0;
      // 옷에서 번진 색(밑에 깔린 옷)과 뒤 머리카락의 색을 섞는다.
      // 목 옆에서는 섞지 않는다. 살색이 번진 화소가 목의 윤곽선 바깥에 밝은 점으로 남는다.
      const cloth = out.data[i * 4 + 3] > 0 && !nearNeckSide[i] ? ramp(0.15, 0.6, torsoSoft[i]) * 0.8 : 0;
      // 목 옆의 머리카락은 턱 밑의 그늘이라 더 짙고 보랏빛이 돈다. 같은 색으로 채워야 고개를 돌릴 때 네모난 조각으로 보이지 않는다.
      const tone = wideNeckSide[i] ? TONE.dim : shade;
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = out.data[i * 4 + c] * cloth + tone[c] * (1 - cloth);
      out.data[i * 4 + 3] = Math.round(Math.max(cloth, back) * 255);
    }
    return out;
  };
  // 그 선의 가장자리에서 옷의 흰색과 섞인 밝은 화소는 머리카락 레이어에서 뺀다(몸 레이어에 같은 화소가 있다).
  // 머리카락에 남으면 머리카락이 비켜날 때 그 화소만 짙은 선 위로 옮겨 가서 흰 점선으로 보인다.
  const frillRim = and(frillLine, dilate(body, 1)).map((v, i) => (v && lumAt(i) > 105 ? 1 : 0));
  const dropFrillRim = (out) => {
    for (let i = 0; i < N; i += 1) if (frillRim[i]) out.data[i * 4 + 3] = 0;
    return out;
  };
  // 3-9. 머리카락이 살이나 옷과 맞닿은 경계의 섞인 화소.
  // 경계의 화소는 머리카락의 짙은 선과 살(옷)의 밝은 색이 섞여 있다. 한쪽 레이어에 그대로 두면,
  // 머리카락 쪽에 있는 것은 머리카락이 움직일 때 밝은 점선으로, 살 쪽에 있는 것은 살 위에 남는 흐린 선으로 보인다.
  // 그래서 그 화소를 "짙은 선이 얼마만큼 덮였는가"로 풀어서, 머리카락 레이어에는 짙은 색을 그만큼의 불투명도로 두고
  // 밑의 레이어는 안쪽의 밝은 색으로 메운다. 겹치면 원화와 거의 같고, 어긋나도 자국이 남지 않는다.
  const fb = upper(skin, and(body, not(bow)));
  // 턱 밑의 자리(POLY.back)에서도 풀지 않는다. 거기서는 머리카락을 몸 레이어로 옮기므로 턱선이 얼굴에 온전히 있어야 한다.
  const keepOut = upper(dilate(eyeOnly, FIX.matteEyeGap ?? 4), browZone, frillNear, dilate(bow, 3), neckSide, and(dilate(polyMask(POLY.back ?? []), 8), dilate(face, 4)));
  const fbNear1 = dilate(fb, 1);
  const hairBand = and(and(hairAll, dilate(fb, 2)), not(keepOut));
  const fbBand = and(and(fb, dilate(hairAll, 1)), not(keepOut));
  const fringeHair = new Uint8Array(N);
  const fringeFb = new Uint8Array(N);
  const matteA = new Float32Array(N);
  const matteRef = new Uint8Array(N * 3);
  for (let y = 3; y < H - 3; y += 1) for (let x = 3; x < W - 3; x += 1) {
    const i = y * W + x;
    if (!hairBand[i] && !fbBand[i]) continue;
    // 둘레에서 가장 짙은 머리카락 화소(윤곽선)와, 경계에서 떨어진 살(옷) 화소의 평균
    let refL = 1e9, ref = -1, n = 0;
    const bg = [0, 0, 0];
    for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) {
      const j = i + dy * W + dx;
      if (hairAll[j]) {
        if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2 && lumAt(j) < refL) { refL = lumAt(j); ref = j; }
      } else if (fb[j] && !fbBand[j]) {
        for (let c = 0; c < 3; c += 1) bg[c] += data[j * 4 + c];
        n += 1;
      }
    }
    if (ref < 0 || n < 2) continue;
    let num = 0, den = 0;
    for (let c = 0; c < 3; c += 1) {
      bg[c] /= n;
      const d = data[ref * 4 + c] - bg[c];
      num += (data[i * 4 + c] - bg[c]) * d;
      den += d * d;
    }
    if (den < 2500) continue;
    const a = Math.min(1, Math.max(0, num / den));
    if (hairBand[i]) {
      // 바로 맞닿은 화소는 윤곽선보다 뚜렷이 밝으면, 한 화소 안쪽은 아주 밝을 때만 섞인 화소로 본다(머리카락의 면은 건드리지 않는다).
      const lum = lumAt(i);
      if (a >= 0.9 || lum < (fbNear1[i] ? Math.min(120, refL + 45) : 165)) continue;
      fringeHair[i] = 1;
    } else {
      // 살(옷) 쪽에서는 조금 섞인 화소만 푼다. 짙은 화소는 옷의 선일 수 있어서 그대로 둔다.
      // 옷에서는 머리카락에 바로 붙은 화소라면 짙어도 푼다. 머리카락의 윤곽선이 옷 쪽으로 한 화소 넘어온 것인데,
      // 옷에 두면 군데군데만 남아서 머리카락이 비켜날 때 점선으로 보인다.
      const touch = body[i] && !bow[i] && (hairAll[i - 1] || hairAll[i + 1] || hairAll[i - W] || hairAll[i + W]);
      if (a < 0.08 || (a > 0.5 && !touch)) continue;
      fringeFb[i] = 1;
    }
    matteA[i] = a;
    for (let c = 0; c < 3; c += 1) matteRef[i * 3 + c] = data[ref * 4 + c];
  }
  const fringeBySkin = and(fringeHair, dilate(skin, 2));
  const applyMatte = (out) => {
    for (let i = 0; i < N; i += 1) {
      if (!fringeHair[i] && !fringeFb[i]) continue;
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = matteRef[i * 3 + c];
      out.data[i * 4 + 3] = Math.round(matteA[i] * alpha[i]);
    }
    return out;
  };
  // 리본의 가장자리에 섞여 들어온 밝은 화소(윤곽선이 흰 옷에 번진 자리)는 리본 레이어에서 뺀다. 같은 화소가 몸 레이어에도 있어서
  // 가만히 있을 때는 달라지지 않는다. 리본은 머리카락보다 앞에 그려지므로, 밝은 화소가 남아 있으면 머리카락이 그 뒤를 지날 때
  // 리본 둘레에 흰 점선으로 뜬다.
  const bowFringe = and(and(bow, dilate(not(bow), 3)), not(dilate(brooch, 3))).map((v, i) => (v && lumAt(i) >= 150 ? 1 : 0));
  const matteBow = (out) => {
    for (let i = 0; i < N; i += 1) if (bowFringe[i]) out.data[i * 4 + 3] = 0;
    return out;
  };
  // 턱 밑의 머리카락을 몸 레이어로 옮긴다.
  const backMask = polyMask(POLY.back ?? []);
  // 머리카락 레이어에서는 턱 바로 밑(목 위)에 남는 조각도 함께 뺀다.
  const backDrop = upper(backMask, polyMask(FIX.backDrop ?? []));
  let backSoftM = Float32Array.from(backDrop);
  for (let pass = 0; pass < 3; pass += 1) {
    const next = Float32Array.from(backSoftM);
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += backSoftM[i + dy * W + dx];
      next[i] = sum / 9;
    }
    backSoftM = next;
  }
  const nearFace2 = dilate(face, 2);
  const nearFace6 = dilate(face, 6);
  // 몸 레이어에는 자리보다 여덟 화소 넓게 둔다. 머리카락 레이어의 경계가 움직여도 그 밑이 비지 않는다.
  const backWide = dilate(backMask, 8);
  const backToBody = (out) => {
    const tone = TONE.dim;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      // 옷의 가장자리에서 머리카락 레이어로 풀어 두었던 섞인 화소는 원래 색으로 되돌린다(그 위의 머리카락 레이어를 뺐으므로).
      if (backWide[i] && fringeFb[i] && body[i]) {
        for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = data[i * 4 + c];
        continue;
      }
      if (!(backMask[i] && face[i]) && !(backWide[i] && hairAll[i])) continue;
      // 턱선에 닿아 있던 두 화소는 살색이 섞여 있다. 그대로 두면 턱이 비켜날 때 옛 턱선이 밝은 줄로 남는다.
      // 그늘 속에 박힌 밝은 화소(턱선의 반사광이 번진 점)도 그늘 색으로 덮는다.
      // (옷의 가장자리에 있는 밝은 화소는 윤곽선의 흐린 가장자리이므로 그대로 둔다.)
      const own = hairAll[i] && !nearFace2[i] && (lumAt(i) < 150 || !nearFace6[i]);
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = own ? data[i * 4 + c] : tone[c];
      out.data[i * 4 + 3] = 255;
    }
    // 턱에 가려진 목의 위쪽을 정해 둔다(턱이 들리거나 옆으로 비켜나면 보인다). 목의 윤곽선은 바로 아래의 화소를 그대로 올려 써서
    // 굵기와 색이 이어지게 하고, 그 안쪽은 목의 살색, 바깥쪽은 그늘진 머리카락 색으로 채운다.
    // 정해 두지 않으면 번진 살색이 윤곽선 바깥까지 나가 있어서, 턱 끝 옆에 분홍 조각으로 보인다.
    for (const side of FIX.neckSides ?? []) {
      for (let fy = side.y0; fy < side.y1; fy += 1) for (let fx = side.x0; fx < side.x1; fx += 1) {
        const i = (fy - CROP.y) * W + fx - CROP.x;
        if (!face[i] && !hairAll[i]) continue;
        // 턱에 가려지지 않은(원화에서 보이는) 머리카락은 그대로 둔다.
        if (hairAll[i] && !nearFace2[i]) continue;
        const inLine = fx >= side.line[0] && fx <= side.line[1];
        const inSkin = side.skin > 0 ? fx > side.line[1] : fx < side.line[0];
        // 윤곽선은 바로 아래의 선을, 살색은 턱선에 걸리지 않게 더 아래의 목을 베낀다.
        const src = ((inLine ? side.src : side.fill) - CROP.y) * W + fx - CROP.x;
        for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = inLine || inSkin ? data[src * 4 + c] : tone[c];
        out.data[i * 4 + 3] = 255;
      }
    }
    // 머리카락과 턱에 가려진 목을 위로 이어 그린다(FIX.neckExtend). 목의 윤곽선이 머리카락 밑에서 끊겨 있으면
    // 고개를 움직일 때 끊긴 자리의 가장자리가 흰 톱니로 드러난다.
    for (const side of FIX.neckExtend ?? []) {
      for (let fy = side.y0; fy < side.y1; fy += 1) for (let fx = side.x0; fx < side.x1; fx += 1) {
        const i = (fy - CROP.y) * W + fx - CROP.x;
        const inLine = fx >= side.line[0] && fx <= side.line[1];
        const inSkin = side.skin > 0 ? fx > side.line[1] : fx < side.line[0];
        if (!inLine && !inSkin) { if (!body[i] || fy < side.clearTo) out.data[i * 4 + 3] = 0; continue; }
        if (body[i] && fy >= side.keepFrom) continue;
        const src = (side.src - CROP.y) * W + fx - CROP.x;
        for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = data[src * 4 + c];
        out.data[i * 4 + 3] = 255;
      }
    }
    // 턱선 바로 밑에서 얼굴에서 떼어 몸에 둔 목 살에는 턱선의 흐린 가장자리가 섞여 있다. 그대로 두면 턱이 비켜날 때 점선으로 남으므로
    // 더 아래의 목 색으로 덮는다(목의 윤곽선 자리는 그대로 둔다).
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      const fx = x + CROP.x;
      if (!neckLeftLine[i] || !body[i] || lumAt(i) > 212 || (FIX.neckCols ?? []).some(([c0, c1]) => fx >= c0 && fx <= c1)) continue;
      const src = ((FIX.neckFillRow ?? 0) - CROP.y) * W + x;
      for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = data[src * 4 + c];
    }
    return out;
  };
  // 머리카락 레이어에서는 그 자리를 뺀다. 가장자리는 흐리게 닫아서, 바깥의 머리카락이 움직일 때 경계가 선으로 보이지 않게 한다.
  const dropBack = (out, soft) => {
    for (let i = 0; i < N; i += 1) {
      if (soft) out.data[i * 4 + 3] = Math.round(out.data[i * 4 + 3] * (1 - ramp(0.2, 0.9, backSoftM[i])));
      else if (backDrop[i]) out.data[i * 4 + 3] = 0;
    }
    return out;
  };
  // 얼굴을 머리카락 밑으로 이어 그리는 범위(FIX.faceUnder). 얼굴의 윤곽 밖에서 배경 위로 지나가는 가닥 밑에는 살색을 깔지 않는다.
  // 깔려 있으면 가닥의 반투명한 가장자리로 살색이 비쳐서, 가닥이 옷 위로 올라올 때 흰 조각으로 보인다.
  const faceUnder = FIX.faceUnder ? polyMask(FIX.faceUnder) : null;
  const limitFaceUnder = (out) => {
    if (faceUnder) for (let i = 0; i < N; i += 1) if (!skin[i] && !faceUnder[i]) out.data[i * 4 + 3] = 0;
    return out;
  };
  const dropBackFace = (out) => {
    // 자리보다 넓게 지운다. 머리카락 레이어가 흐려지는 경계 밑에 살색이 남아 있으면 밝은 줄로 비친다.
    for (let i = 0; i < N; i += 1) if ((backWide[i] || backDrop[i]) && !face[i]) out.data[i * 4 + 3] = 0;
    // 턱선 바깥에 따로 떨어진 밝은 점도 지운다(머리카락에 가려 있던 것이 드러난다).
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      if (!backWide[i] || !face[i] || lumAt(i) < 150) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if ((dx || dy) && face[i + dy * W + dx] && lumAt(i + dy * W + dx) >= 150) n += 1;
      if (n <= 2) out.data[i * 4 + 3] = 0;
    }
    // 턱선의 바깥 가장자리를 고른다. 화소마다 색으로 갈라서 윤곽선의 굵기가 들쭉날쭉하고 가장자리가 딱 끊겨 있는데,
    // 턱 밑의 머리카락은 몸 레이어에 있어서 고개를 움직이면 그 가장자리가 그대로 드러나 계단처럼 보인다.
    // 불투명도를 흐리게 편 뒤 다시 세워서 튀어나온 조각은 깎고 패인 곳은 메우고, 가장자리 한 화소는 반투명하게 둔다.
    // 목 위를 지나는 구간(양쪽 목선 사이)은 그대로 둔다. 거기서는 밑이 밝은 살색이라, 가는 턱선을 깎으면 선이 끊겨 점으로 보인다.
    const zone = dilate(backWide, 2);
    const lines = (FIX.neckSides ?? []).map((side) => side.line);
    if (lines.length) {
      const lo = Math.min(...lines.map((l) => l[0])) - 1 - CROP.x;
      const hi = Math.max(...lines.map((l) => l[1])) + 1 - CROP.x;
      for (let y = 0; y < H; y += 1) for (let x = Math.max(0, lo); x <= Math.min(W - 1, hi); x += 1) zone[y * W + x] = 0;
    }
    const a0 = new Float32Array(N);
    for (let i = 0; i < N; i += 1) a0[i] = out.data[i * 4 + 3] / 255;
    let a1 = a0;
    for (let pass = 0; pass < 2; pass += 1) {
      const next = Float32Array.from(a1);
      for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
        const i = y * W + x;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += a1[i + dy * W + dx];
        next[i] = sum / 9;
      }
      a1 = next;
    }
    const src = Uint8ClampedArray.from(out.data);
    for (let y = 2; y < H - 2; y += 1) for (let x = 2; x < W - 2; x += 1) {
      const i = y * W + x;
      if (!zone[i] || a1[i] <= 0.02 || a1[i] >= 0.98) continue;
      const a = Math.min(1, Math.max(0, (a1[i] - 0.5) * 2.2 + 0.5));
      if (a0[i] < 0.5 && a > 0) {
        // 새로 메우는 화소의 색은 둘레의 얼굴 화소 가운데 가장 짙은 것(윤곽선)에서 가져온다.
        let best = -1, low = 1e9;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
          const j = i + dy * W + dx;
          if (a0[j] < 0.5) continue;
          const l = 0.299 * src[j * 4] + 0.587 * src[j * 4 + 1] + 0.114 * src[j * 4 + 2];
          if (l < low) { low = l; best = j; }
        }
        if (best < 0) continue;
        for (let c = 0; c < 3; c += 1) out.data[i * 4 + c] = src[best * 4 + c];
      }
      out.data[i * 4 + 3] = Math.round(a * 255);
    }
    return out;
  };
  // 속눈썹 위쪽에서 머리카락과 맞닿은 밝은 화소(선의 흐린 가장자리)는 눈 레이어에서 뺀다. 같은 자리의 얼굴 레이어는 살색으로 메워져 있다.
  // 눈에 남아 있으면 눈꺼풀이 내려올 때 속눈썹 윗선을 따라 밝은 점들이 머리카락 위로 옮겨 가서 구슬처럼 보인다.
  const eyeByHair = dilate(hairAll, 2);
  const dropEyeRim = (out) => {
    // 속눈썹보다 위에 있는 밝은 화소도 같다(머리카락에 닿아 있지 않아도). 눈꺼풀이 내려올 때 속눈썹과 함께 늘어나서 속눈썹 위에 밝은 네모로 얹힌다.
    for (let i = 0; i < N; i += 1) {
      if (!eyeOnly[i] || lumAt(i) <= 150) continue;
      // 쌍꺼풀 선(살색보다 조금 짙은 선)은 남긴다.
      const skinBright = lumAt(i) > 212;
      const x = i % W, y = Math.floor(i / W);
      const c = x < HEAD.mid[0] ? HEAD.eyeL : HEAD.eyeR;
      const v = (x + 0.5 - c[0]) * HEAD.ey[0] + (y + 0.5 - c[1]) * HEAD.ey[1];
      // 쌍꺼풀 선과 속눈썹 사이의 살색도 여기에 든다(선에 둘러싸여 눈으로 읽힌 자리).
      if ((eyeByHair[i] && !core[i]) || (v < -11 && skinBright)) out.data[i * 4 + 3] = 0;
    }
    return out;
  };
  // 얼굴 밑으로 몸을 이어 그리는 자리. 정해 주면(FIX.underFace) 그 안에서만 잇는다(목만 잇고 옷깃은 잇지 않을 때).
  const underFace = FIX.underFace ? polyMask(FIX.underFace) : new Uint8Array(N).fill(1);
  const layers = {
    // 가려진 자리는 밝은 색(살, 옷)으로만 메운다. 윤곽선이나 리본의 짙은 색이 번지면 고개를 돌릴 때 턱 밑에 얼룩이 보인다.
    body: backToBody(fixNeckRim(shadeFrill(layer(upper(and(and(body, not(neckRim)), not(fringeFb)), frillLine), upper(and(hairAll, torsoWide), and(and(face, dilate(body, 18)), underFace), orn), 18, { extra: upper(neckRim, and(fringeFb, body)), seed: (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b > 150 })))),
    // 얼굴 뒤에 깔리는 머리카락에서는 섞인 화소를 머리카락의 색으로 메운다(얼굴이 비켜날 때 밝은 점선이 보이지 않게).
    under: dropBack(dropFrillRim(clearNearNeck(layer(and(hairAll, not(fringeHair)), upper(face, fringeBySkin), 8))), false),
    // 앞머리 밑의 얼굴은 살색으로만 메운다(속눈썹이나 윤곽선의 어두운 색이 번지지 않게).
    face: limitFaceUnder(dropBackFace(clearFaceByNeck(underBrow(paintHairSide(layer(and(skin, not(fringeFb)), upper(hairAll, orn), 12, { extra: upper(eyeOnly, and(fringeFb, skin)), seed: (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b > 196 && b - g < 16, smooth: 260 })), skin)))),
    eyeL: dropEyeRim(layer(eyeOnly.map((v, i) => (v && i % W < HEAD.mid[0] ? 1 : 0)), new Uint8Array(N), 0)),
    eyeR: dropEyeRim(layer(eyeOnly.map((v, i) => (v && i % W >= HEAD.mid[0] ? 1 : 0)), new Uint8Array(N), 0)),
    shutL: closedEye(HEAD.eyeL, 1),
    shutR: closedEye(HEAD.eyeR, -1),
    // 머리카락은 머리 장식과 리본 밑으로 조금 이어 그린다(흔들릴 때 단면이 보이지 않게).
    hair: dropBack(applyMatte(dropFrillRim(underBrow(soften(extendUnder(layer(hairAll, upper(orn, bow), 10, { extra: hairEdge }), hairAll, upper(orn, bow), 10), hairAll), hairAll))), true),
    browL,
    browR,
    bow: matteBow(layer(bow, new Uint8Array(N), 0)),
    orn: layer(orn, new Uint8Array(N), 0),
  };
  // 몸 레이어에서 비울 자리(FIX.bodyClear). 머리카락 밑으로 이어 그린 몸이 옷의 윗선 위로 번져 나온 곳은,
  // 머리카락이 비켜날 때 선 위에 옅은 자국으로 보이므로 지운다.
  {
    const clear = polyMask(FIX.bodyClear ?? []);
    for (let i = 0; i < N; i += 1) if (clear[i]) layers.body.data[i * 4 + 3] = 0;
  }

  // 5. 확인용: 부위 지도, 다시 겹친 그림, 원화와의 차이
  const mask = new ImageData(W, H);
  const all = new ImageData(W, H);
  const diff = new ImageData(W, H);
  let worst = 0, changed = 0;
  const tint = (m) => (m === 1 ? [255, 190, 150] : m === 2 ? [120, 80, 60] : m === 3 ? [90, 120, 255] : m === 4 ? [255, 240, 120] : m === 5 ? [60, 220, 120] : [0, 0, 0]);
  for (let i = 0; i < N; i += 1) {
    const cls = face[i] ? 1 : orn[i] ? 4 : bow[i] ? 5 : body[i] ? 3 : hairAll[i] ? 2 : 0;
    const t = tint(cls);
    for (let c = 0; c < 3; c += 1) mask.data[i * 4 + c] = cls ? data[i * 4 + c] * 0.45 + t[c] * 0.55 : 0;
    mask.data[i * 4 + 3] = cls ? 255 : 0;
    let col = [255, 255, 255];
    for (const name of ['body', 'under', 'face', 'eyeL', 'eyeR', 'hair', 'browL', 'browR', 'bow', 'orn']) {
      const d = layers[name].data;
      const a = d[i * 4 + 3] / 255;
      col = [col[0] * (1 - a) + d[i * 4] * a, col[1] * (1 - a) + d[i * 4 + 1] * a, col[2] * (1 - a) + d[i * 4 + 2] * a];
    }
    const a0 = alpha[i] / 255;
    let e = 0;
    for (let c = 0; c < 3; c += 1) {
      all.data[i * 4 + c] = col[c];
      const want = 255 * (1 - a0) + data[i * 4 + c] * a0;
      e = Math.max(e, Math.abs(col[c] - want));
    }
    all.data[i * 4 + 3] = 255;
    worst = Math.max(worst, e);
    if (e > 1.5) changed += 1;
    diff.data[i * 4] = diff.data[i * 4 + 1] = diff.data[i * 4 + 2] = Math.min(255, e * 16);
    diff.data[i * 4 + 3] = 255;
  }
  // 눈을 감은 상태(뜬 눈 대신 감은 눈 그림)와, 눈 레이어로 떼어 낸 자리를 초록으로 칠한 그림
  const closed = new ImageData(W, H);
  const eyeMask = new ImageData(W, H);
  for (let i = 0; i < N; i += 1) {
    let col = [255, 255, 255];
    for (const name of ['body', 'under', 'face', 'shutL', 'shutR', 'hair', 'orn']) { // 눈썹을 뺀 그림(눈썹 밑이 어떻게 메워졌는지 본다)
      const d = layers[name].data;
      const a = d[i * 4 + 3] / 255;
      col = [col[0] * (1 - a) + d[i * 4] * a, col[1] * (1 - a) + d[i * 4 + 1] * a, col[2] * (1 - a) + d[i * 4 + 2] * a];
    }
    for (let c = 0; c < 3; c += 1) {
      closed.data[i * 4 + c] = col[c];
      eyeMask.data[i * 4 + c] = browZone[i] ? data[i * 4 + c] * 0.4 + (c === 0 ? 150 : 0) : eyeOnly[i] ? data[i * 4 + c] * 0.5 + (c === 1 ? 128 : 0) : hairAll[i] ? data[i * 4 + c] * 0.6 + (c === 2 ? 100 : 0) : data[i * 4 + c];
    }
    closed.data[i * 4 + 3] = eyeMask.data[i * 4 + 3] = 255;
  }
  const count = (m) => m.reduce((s, v) => s + v, 0);
  return { layers, debug: { mask, all, diff, closed, eyeMask }, stats: { W, H, worst, changed, face: count(face), hair: count(hairAll), body: count(body), orn: count(orn) } };
}

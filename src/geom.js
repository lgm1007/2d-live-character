// 도형 자료를 코드로 만든다. 격자 곡면, 두께가 있는 천, 길을 따라 쓸어 만든 관이 기본이다.
import { TAU, addScaled, cross, normalize, orthogonal, sub } from './math.js';

const ZERO2 = [0, 0];
const ZERO3 = [0, 0, 0];
const PRM = [1, 1, 0, 0]; // 외곽선 굵기 배율, 그늘(1 이면 없음), 재질별 값 둘

// 정점 하나에 뼈 넷까지만 남기고 합이 1이 되게 한다.
function packSkin(skin) {
  const list = [];
  for (let k = 0; k + 1 < skin.length; k += 2) {
    if (skin[k + 1] > 1e-4) list.push([skin[k], skin[k + 1]]);
  }
  list.sort((a, b) => b[1] - a[1]);
  list.length = Math.min(list.length, 4);
  let total = 0;
  for (const s of list) total += s[1];
  const out = [0, 0, 0, 0, 0, 0, 0, 0];
  list.forEach((s, k) => {
    out[k] = s[0];
    out[4 + k] = s[1] / total;
  });
  return out;
}

export class Mesh {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.tan = [];
    this.prm = [];
    this.bi = [];
    this.bw = [];
    this.idx = [];
    this.warp = null; // 정점을 넣을 때 자리를 옮기는 함수(머리 크기를 맞출 때 쓴다)
  }

  get count() {
    return this.pos.length / 3;
  }

  // v: { p, skin: [뼈, 무게, ...], uv, prm, tan }
  vert(v) {
    const i = this.count;
    const p = this.warp && !v.raw ? this.warp(v.p) : v.p;
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(0, 0, 0);
    const uv = v.uv || ZERO2;
    this.uv.push(uv[0], uv[1]);
    const tan = v.tan || ZERO3;
    this.tan.push(tan[0], tan[1], tan[2]);
    const prm = v.prm || PRM;
    this.prm.push(prm[0] ?? 1, prm[1] ?? 1, prm[2] ?? 0, prm[3] ?? 0);
    const s = packSkin(v.skin);
    this.bi.push(s[0], s[1], s[2], s[3]);
    this.bw.push(s[4], s[5], s[6], s[7]);
    return i;
  }

  tri(a, b, c) {
    this.idx.push(a, b, c);
  }

  point(i) {
    return [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
  }

  normal(i) {
    return [this.nrm[i * 3], this.nrm[i * 3 + 1], this.nrm[i * 3 + 2]];
  }

  // 삼각형 넓이를 무게로 정점 법선을 구한다. welds 는 같은 자리에 겹친 정점 쌍이다.
  computeNormals(v0, v1, i0, i1, welds = []) {
    const { pos, nrm, idx } = this;
    for (let i = v0 * 3; i < v1 * 3; i += 1) nrm[i] = 0;
    for (let i = i0; i < i1; i += 3) {
      const a = idx[i] * 3;
      const b = idx[i + 1] * 3;
      const c = idx[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) {
        nrm[k] += nx;
        nrm[k + 1] += ny;
        nrm[k + 2] += nz;
      }
    }
    for (const [a, b] of welds) {
      for (let c = 0; c < 3; c += 1) {
        const s = nrm[a * 3 + c] + nrm[b * 3 + c];
        nrm[a * 3 + c] = s;
        nrm[b * 3 + c] = s;
      }
    }
    for (let i = v0 * 3; i < v1 * 3; i += 3) {
      const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
      nrm[i] /= l;
      nrm[i + 1] /= l;
      nrm[i + 2] /= l;
    }
  }
}

// 격자 곡면. fn(u, v, i, j) 가 정점을 돌려준다. 바깥쪽은 ∂p/∂u × ∂p/∂v 방향이다.
// opts: closeU(u 방향으로 이어 붙임), capV0/capV1(끝을 막음), flip(면을 뒤집음)
export function grid(mesh, nu, nv, fn, opts = {}) {
  const v0 = mesh.count;
  const i0 = mesh.idx.length;
  const cols = nu + 1;
  const verts = [];
  for (let j = 0; j <= nv; j += 1) {
    for (let i = 0; i <= nu; i += 1) {
      const o = fn(i / nu, j / nv, i, j);
      if (!o.uv) o.uv = [i / nu, j / nv];
      verts.push(o);
      mesh.vert(o);
    }
  }
  const at = (i, j) => v0 + j * cols + i;
  const tri = (a, b, c) => (opts.flip ? mesh.tri(a, c, b) : mesh.tri(a, b, c));
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      tri(at(i, j), at(i + 1, j), at(i, j + 1));
      tri(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  const cap = (j, start) => {
    const c = [0, 0, 0];
    for (let i = 0; i < nu; i += 1) {
      const p = mesh.point(at(i, j));
      c[0] += p[0] / nu;
      c[1] += p[1] / nu;
      c[2] += p[2] / nu;
    }
    const src = verts[j * cols];
    const ci = mesh.vert({ ...src, p: c, raw: true, uv: [0.5, start ? 0 : 1] });
    for (let i = 0; i < nu; i += 1) {
      if (start) tri(ci, at(i + 1, j), at(i, j));
      else tri(ci, at(i, j), at(i + 1, j));
    }
  };
  if (opts.capV0) cap(0, true);
  if (opts.capV1) cap(nv, false);
  const welds = [];
  if (opts.closeU) for (let j = 0; j <= nv; j += 1) welds.push([at(0, j), at(nu, j)]);
  mesh.computeNormals(v0, mesh.count, i0, mesh.idx.length, welds);
  return { v0, cols, rows: nv + 1, at };
}

// 두께가 있는 천. 겉면은 격자 그대로, 안면은 법선 반대로 th 만큼 들어간 자리에 만든다.
// opts: closeU, flip, inner(v) 는 안면 정점의 속성을 바꾼다.
export function shell(mesh, nu, nv, fn, th, opts = {}) {
  const tmp = new Mesh();
  const verts = [];
  grid(tmp, nu, nv, (u, v, i, j) => {
    const o = fn(u, v, i, j);
    if (!o.uv) o.uv = [u, v];
    verts.push(o);
    return o;
  }, { closeU: opts.closeU, flip: opts.flip });
  const v0 = mesh.count;
  const i0 = mesh.idx.length;
  const cols = nu + 1;
  const n = verts.length;
  for (let k = 0; k < n; k += 1) mesh.vert(verts[k]);
  for (let k = 0; k < n; k += 1) {
    const o = verts[k];
    const inner = { ...o, p: addScaled(o.p, tmp.normal(k), -th) };
    if (opts.inner) opts.inner(inner, o);
    mesh.vert(inner);
  }
  const O = (i, j) => v0 + j * cols + i;
  const I = (i, j) => v0 + n + j * cols + i;
  const tri = (a, b, c) => (opts.flip ? mesh.tri(a, c, b) : mesh.tri(a, b, c));
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      tri(O(i, j), O(i + 1, j), O(i, j + 1));
      tri(O(i + 1, j), O(i + 1, j + 1), O(i, j + 1));
      tri(I(i, j), I(i, j + 1), I(i + 1, j));
      tri(I(i + 1, j), I(i, j + 1), I(i + 1, j + 1));
    }
  }
  // 가장자리를 겉면과 안면 사이의 띠로 막는다.
  for (let i = 0; i < nu; i += 1) {
    if (!opts.openV1) {
      tri(O(i, nv), O(i + 1, nv), I(i, nv));
      tri(O(i + 1, nv), I(i + 1, nv), I(i, nv));
    }
    if (!opts.openV0) {
      tri(O(i, 0), I(i, 0), O(i + 1, 0));
      tri(O(i + 1, 0), I(i, 0), I(i + 1, 0));
    }
  }
  if (!opts.closeU) {
    for (let j = 0; j < nv; j += 1) {
      tri(O(nu, j), I(nu, j), O(nu, j + 1));
      tri(I(nu, j), I(nu, j + 1), O(nu, j + 1));
      tri(O(0, j), O(0, j + 1), I(0, j));
      tri(I(0, j), O(0, j + 1), I(0, j + 1));
    }
  }
  const welds = [];
  if (opts.closeU) {
    for (let j = 0; j <= nv; j += 1) {
      welds.push([O(0, j), O(nu, j)]);
      welds.push([I(0, j), I(nu, j)]);
    }
  }
  mesh.computeNormals(v0, mesh.count, i0, mesh.idx.length, welds);
  return { v0, cols, rows: nv + 1 };
}

// 길을 따라 단면을 쓸어 만든 관.
// o: nu, nv, path(t), hint(벡터 또는 t→벡터: 단면의 0도 방향), section(t, a)→[n, b], skin(t, p, a), prm(t, a), capStart, capEnd
export function sweep(mesh, o) {
  const { nu, nv } = o;
  const rings = [];
  const eps = 0.5 / nv;
  for (let j = 0; j <= nv; j += 1) {
    const t = j / nv;
    const p = o.path(t);
    const T = normalize(sub(o.path(Math.min(1, t + eps)), o.path(Math.max(0, t - eps))));
    const hint = typeof o.hint === 'function' ? o.hint(t, p, T) : o.hint || [0, 0, 1];
    const N = orthogonal(hint, T);
    const B = cross(T, N);
    rings.push({ p, T, N, B });
  }
  const phase = o.phase || 0;
  return grid(mesh, nu, nv, (u, v, i, j) => {
    const r = rings[j];
    const a = u * TAU + phase;
    const [sn, sb] = o.section(v, a);
    const p = [r.p[0] + r.N[0] * sn + r.B[0] * sb, r.p[1] + r.N[1] * sn + r.B[1] * sb, r.p[2] + r.N[2] * sn + r.B[2] * sb];
    return {
      p,
      skin: o.skin(v, p, a),
      prm: o.prm ? o.prm(v, a) : undefined,
      tan: r.T,
      uv: o.uv ? o.uv(u, v) : [u, v],
    };
  }, { closeU: true, capV0: o.capStart, capV1: o.capEnd, flip: o.flip });
}

// 타원체. radii 는 반지름 셋, basis 는 [x축, y축, z축](없으면 좌표축 그대로).
export function ball(mesh, center, radii, o) {
  const nu = o.nu || 12;
  const nv = o.nv || 8;
  const bx = o.basis ? o.basis[0] : [1, 0, 0];
  const by = o.basis ? o.basis[1] : [0, 1, 0];
  const bz = o.basis ? o.basis[2] : [0, 0, 1];
  return grid(mesh, nu, nv, (u, v) => {
    const a = u * TAU;
    const b = (0.04 + v * 0.92) * Math.PI;
    const x = Math.sin(b) * Math.sin(a) * radii[0];
    const y = -Math.cos(b) * radii[1];
    const z = Math.sin(b) * Math.cos(a) * radii[2];
    const p = [center[0] + bx[0] * x + by[0] * y + bz[0] * z, center[1] + bx[1] * x + by[1] * y + bz[1] * z, center[2] + bx[2] * x + by[2] * y + bz[2] * z];
    return { p, skin: typeof o.skin === 'function' ? o.skin(p) : o.skin, prm: o.prm, uv: [u, v] };
  }, { closeU: true, capV0: true, capV1: true });
}

// 곡선을 따라 붙는 주름 장식. curve(t) 는 { p, n(겉으로 나오는 방향), d(주름이 뻗는 방향) } 를 준다.
// o: nt, ns, width, waves, amp, lift, closed, skin(t, s, p), prm(t, s), th
export function frill(mesh, o) {
  const ns = o.ns || 3;
  // 겉면이 n 쪽을 보도록 면의 방향을 정한다.
  const c0 = o.curve(0.5);
  const c1 = o.curve(0.5 + 0.5 / o.nt);
  const along = sub(c1.p, c0.p);
  const flip = o.flip ?? (cross(along, c0.d)[0] * c0.n[0] + cross(along, c0.d)[1] * c0.n[1] + cross(along, c0.d)[2] * c0.n[2] < 0);
  return shell(mesh, o.nt, ns, (u, v) => {
    const c = o.curve(u);
    const w = typeof o.width === 'function' ? o.width(u) : o.width;
    const ph = u * TAU * o.waves + (o.phase || 0);
    const k = v * v * 0.4 + v * 0.6;
    const wave = Math.sin(ph) * o.amp * k;
    const side = Math.cos(ph) * (o.amp2 ?? o.amp * 0.5) * k;
    const t = c.t || normalize(cross(c.n, c.d));
    const lift = (o.lift || 0) * v;
    const p = [
      c.p[0] + c.d[0] * w * v + c.n[0] * (wave + lift) + t[0] * side,
      c.p[1] + c.d[1] * w * v + c.n[1] * (wave + lift) + t[1] * side,
      c.p[2] + c.d[2] * w * v + c.n[2] * (wave + lift) + t[2] * side,
    ];
    return { p, skin: o.skin(u, v, p), prm: o.prm ? o.prm(u, v) : undefined, uv: [u, v] };
  }, o.th ?? 0.0025, { closeU: o.closed, flip, inner: o.inner });
}

// 여러 Mesh 를 하나로 합친다.
export function merge(target, source) {
  const base = target.count;
  for (const key of ['pos', 'nrm', 'uv', 'tan', 'prm', 'bi', 'bw']) {
    const a = target[key];
    const b = source[key];
    for (let i = 0; i < b.length; i += 1) a.push(b[i]);
  }
  for (let i = 0; i < source.idx.length; i += 1) target.idx.push(source.idx[i] + base);
}

// 왼쪽에 만든 도형을 오른쪽으로 뒤집어 붙인다. boneMap 은 뼈 번호를 반대쪽 번호로 바꾼다.
export function mirrorInto(target, source, boneMap) {
  const base = target.count;
  const n = source.count;
  for (let i = 0; i < n; i += 1) {
    target.pos.push(-source.pos[i * 3], source.pos[i * 3 + 1], source.pos[i * 3 + 2]);
    target.nrm.push(-source.nrm[i * 3], source.nrm[i * 3 + 1], source.nrm[i * 3 + 2]);
    target.tan.push(-source.tan[i * 3], source.tan[i * 3 + 1], source.tan[i * 3 + 2]);
    target.uv.push(source.uv[i * 2], source.uv[i * 2 + 1]);
    for (let k = 0; k < 4; k += 1) {
      target.prm.push(source.prm[i * 4 + k]);
      target.bw.push(source.bw[i * 4 + k]);
      target.bi.push(boneMap[source.bi[i * 4 + k]]);
    }
  }
  for (let i = 0; i < source.idx.length; i += 3) {
    target.idx.push(source.idx[i] + base, source.idx[i + 2] + base, source.idx[i + 1] + base);
  }
}

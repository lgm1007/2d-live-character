// 캐릭터의 모든 부분을 재질별 도형 자료로 만든다.
import { Mesh } from '../geom.js';
import { MATERIALS } from './palette.js';
import { BONES } from './rig.js';
import { buildHead } from './head.js';
import { buildHair, hairArt } from './hair.js';
import { buildBody } from './body.js';
import { buildOutfit } from './outfit.js';

export function buildModel() {
  const parts = {};
  for (const name of Object.keys(MATERIALS)) parts[name] = new Mesh();
  buildHead(parts);
  buildHair(parts);
  buildBody(parts);
  buildOutfit(parts);
  const list = [];
  let triangles = 0;
  for (const [name, mesh] of Object.entries(parts)) {
    if (!mesh.idx.length) continue;
    triangles += mesh.idx.length / 3;
    list.push({ name, mesh, material: MATERIALS[name] });
  }
  return { parts: list, boneCount: BONES.length, triangles, hairArt };
}

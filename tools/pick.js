// 확인 도구가 캐릭터를 고를 때 쓴다: 그 캐릭터의 자르기 값(spec-*.js)과 설정(src/characters/*.js)을 불러 cut.js 에 넘긴다.
import { useSpec } from './cut.js';
import { makeRig } from '../src/rig.js';

export async function pick(id = 'girl') {
  const [spec, cfg] = await Promise.all([import(`./spec-${id}.js`), import(`../src/characters/${id}.js`)]);
  useSpec(spec.default, makeRig(cfg.default).HEAD);
  return { id, spec: spec.default, cfg: cfg.default, art: `../art/${id}/` };
}

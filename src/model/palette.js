// 색과 재질. 색은 레퍼런스 시트의 팔레트를 기준으로 골랐다.

export function hex(code) {
  const n = parseInt(code.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// type: 0 기본, 1 얼굴, 2 머리카락, 3 치마 무늬, 4 줄무늬 리본, 5 광택, 6 끝에 금색 선이 있는 리본, 7 허리띠, 8 보석
// ramp: [밝고 어두움이 갈리는 자리, 경계의 폭, 광택의 날카로움, 광택의 세기]
// look: [경계의 붉은 기, 테두리 빛의 세기, 테두리 빛의 폭, 머리카락 윤기의 자리]
// line: 외곽선 굵기 배율(0 이면 그리지 않는다)
function material(o) {
  return {
    type: 0,
    spec: [1, 1, 1],
    rim: hex('#3a3336'),
    alt: [0, 0, 0],
    alt2: [0, 0, 0],
    ramp: [0.02, 0.13, 24, 0],
    look: [0, 0.75, 2.6, 0],
    line: 1,
    cast: true,
    ...o,
  };
}

const GOLD = hex('#eccb98');

export const MATERIALS = {
  skin: material({ base: hex('#fef0f1'), shade: hex('#f6cdd5'), outline: hex('#a8656f'), ramp: [-0.06, 0.1, 24, 0], look: [1, 0.7, 2.8, 0] }),
  face: material({ type: 1, base: hex('#fef1f3'), shade: hex('#fbe0e6'), outline: hex('#a8656f'), ramp: [-0.3, 0.14, 24, 0], look: [0.6, 0.6, 3, 0], line: 0.8 }),
  hair: material({ type: 2, base: hex('#846775'), shade: hex('#674c5a'), spec: hex('#b598a6'), outline: hex('#3f2836'), ramp: [-0.06, 0.3, 0, 0.62], look: [0, 0.45, 2.4, 0.1], rim: hex('#2c2024'), line: 0.62 }),
  white: material({ base: hex('#fff8f5'), shade: hex('#ecd9e0'), outline: hex('#a38894'), ramp: [0.0, 0.17, 24, 0], rim: hex('#141014') }),
  flower: material({ type: 10, base: hex('#fffdfb'), shade: hex('#ecdcea'), outline: hex('#b497ad'), ramp: [-0.1, 0.2, 24, 0], rim: hex('#0c0a0c'), line: 0.8 }),
  navy: material({ base: hex('#635d85'), shade: hex('#4a4468'), outline: hex('#221d38'), ramp: [0.02, 0.15, 24, 0], rim: hex('#50456a') }),
  skirt: material({ type: 3, base: hex('#635d85'), shade: hex('#4a4468'), outline: hex('#221d38'), alt: GOLD, alt2: hex('#a7a5d6'), ramp: [0.02, 0.15, 30, 0], rim: hex('#50456a') }),
  belt: material({ type: 7, base: hex('#585278'), shade: hex('#3f3960'), outline: hex('#1f1a33'), alt: hex('#a79dc6'), ramp: [0.02, 0.12, 24, 0], rim: hex('#50456a') }),
  bow: material({ type: 6, base: hex('#5f597f'), shade: hex('#433d60'), outline: hex('#1f1a33'), alt: GOLD, ramp: [0.02, 0.13, 24, 0], rim: hex('#584c72') }),
  lavender: material({ base: hex('#c2c5e8'), shade: hex('#9b97c6'), outline: hex('#5c5484'), ramp: [0.0, 0.17, 24, 0], rim: hex('#1c1a22') }),
  ribbon: material({ type: 4, base: hex('#9896c4'), shade: hex('#716e9f'), alt: hex('#bcbae0'), alt2: hex('#8f8cbc'), outline: hex('#3a3560'), ramp: [0.0, 0.15, 24, 0], rim: hex('#2c2838') }),
  gold: material({ type: 5, base: hex('#f3d5a2'), shade: hex('#c79d70'), outline: hex('#7b5a46'), ramp: [0.0, 0.12, 18, 0.75], rim: hex('#2a2218'), line: 0.7 }),
  gem: material({ type: 8, base: hex('#d5e4f8'), shade: hex('#a8b3e2'), alt: hex('#f4cdea'), outline: hex('#7b5a46'), ramp: [-0.1, 0.2, 40, 0.95], line: 0.5 }),
  shoe: material({ type: 5, base: hex('#575176'), shade: hex('#3a3456'), spec: hex('#efe6fa'), outline: hex('#1d1830'), ramp: [0.02, 0.12, 34, 0.85], rim: hex('#5a4e76') }),
};

export const STAGE = {
  top: hex('#efe6f8'),
  mid: hex('#fcf1f6'),
  bottom: hex('#f6e3ee'),
  near: hex('#fbeef4'),
  far: hex('#f6e3ee'),
  shadow: hex('#b79cc3'),
};

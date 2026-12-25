// 색과 재질. 색은 레퍼런스 시트의 팔레트를 기준으로 골랐다.

export function hex(code) {
  const n = parseInt(code.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// type: 0 기본, 1 얼굴, 2 머리카락(두피와 안쪽 덩어리), 9 그림을 입힌 머리카락, 3 치마 무늬, 4 줄무늬 리본, 5 광택, 6 끝에 금색 선이 있는 리본, 7 허리띠, 8 보석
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
  skin: material({ base: hex('#feedeb'), shade: hex('#f5cbcf'), outline: hex('#a8656f'), ramp: [-0.06, 0.1, 24, 0], look: [1, 0.7, 2.8, 0] }),
  face: material({ type: 1, base: hex('#feeeed'), shade: hex('#fadfe0'), outline: hex('#a8656f'), ramp: [-0.3, 0.14, 24, 0], look: [0.6, 0.6, 3, 0], line: 0.8 }),
  hair: material({ type: 2, base: hex('#87636f'), shade: hex('#5f434f'), spec: hex('#ad8893'), outline: hex('#3a232d'), ramp: [-0.06, 0.3, 0, 0.8], look: [0, 0.45, 2.4, 0.1], rim: hex('#2c2024'), line: 0.62 }),
  // 그림을 입히는 머리카락 면. 펜선은 그림에 들어 있어 외곽선을 따로 그리지 않는다.
  hairCard: material({ type: 9, base: hex('#87636f'), shade: hex('#5f434f'), outline: hex('#3a232d'), line: 0, cast: false }),
  white: material({ base: hex('#fff8f5'), shade: hex('#ecd9e0'), outline: hex('#a38894'), ramp: [0.0, 0.17, 24, 0], rim: hex('#141014') }),
  flower: material({ type: 10, base: hex('#fffdfb'), shade: hex('#ecdcea'), outline: hex('#b497ad'), ramp: [-0.1, 0.2, 24, 0], rim: hex('#0c0a0c'), line: 0.8 }),
  navy: material({ base: hex('#5e5071'), shade: hex('#41334f'), outline: hex('#251b2e'), ramp: [0.02, 0.15, 24, 0], rim: hex('#50456a') }),
  skirt: material({ type: 3, base: hex('#5e5071'), shade: hex('#41334f'), outline: hex('#251b2e'), alt: GOLD, alt2: hex('#a7a5d6'), ramp: [0.02, 0.15, 30, 0], rim: hex('#50456a') }),
  belt: material({ type: 7, base: hex('#544663'), shade: hex('#392d47'), outline: hex('#21182a'), alt: hex('#a79dc6'), ramp: [0.02, 0.12, 24, 0], rim: hex('#50456a') }),
  bow: material({ type: 6, base: hex('#5a4965'), shade: hex('#3e2f49'), outline: hex('#211727'), alt: GOLD, ramp: [0.02, 0.13, 24, 0], rim: hex('#584c72') }),
  lavender: material({ base: hex('#c2c5e8'), shade: hex('#9b97c6'), outline: hex('#5c5484'), ramp: [0.0, 0.17, 24, 0], rim: hex('#1c1a22') }),
  ribbon: material({ type: 4, base: hex('#6f6690'), shade: hex('#4f4468'), alt: hex('#9a92b8'), alt2: hex('#726a92'), outline: hex('#2b2139'), ramp: [0.0, 0.15, 24, 0], rim: hex('#2c2838') }),
  gold: material({ type: 5, base: hex('#f3d5a2'), shade: hex('#c79d70'), outline: hex('#7b5a46'), ramp: [0.0, 0.12, 18, 0.75], rim: hex('#2a2218'), line: 0.7 }),
  gem: material({ type: 8, base: hex('#d5e4f8'), shade: hex('#a8b3e2'), alt: hex('#f4cdea'), outline: hex('#7b5a46'), ramp: [-0.1, 0.2, 40, 0.95], line: 0.5 }),
  shoe: material({ type: 5, base: hex('#55475f'), shade: hex('#362a42'), spec: hex('#efe6fa'), outline: hex('#1d1629'), ramp: [0.02, 0.12, 34, 0.85], rim: hex('#5a4e76') }),
};

export const STAGE = {
  top: hex('#efe6f8'),
  mid: hex('#fcf1f6'),
  bottom: hex('#f6e3ee'),
  near: hex('#fbeef4'),
  far: hex('#f6e3ee'),
  shadow: hex('#b79cc3'),
};

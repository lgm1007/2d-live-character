// 소년 캐릭터의 설정. 좌표는 전신 원화에서 잘라 낸 그림(가로 480, 세로 1536)의 화소 자리다.
export default {
  id: 'boy',
  name: '소년',
  art: { w: 480, h: 1536 },
  // 두 눈 사이가 기준 그림(110.6 화소)의 몇 배인가
  scale: 0.525,
  hip: 760,
  layers: [
    { name: 'body', step: 10 },
    { name: 'under', step: 6 },
    { name: 'face', step: 3 },
    { name: 'eyeL', step: 3 },
    { name: 'eyeR', step: 3 },
    { name: 'shutL', step: 4 },
    { name: 'shutR', step: 4 },
    { name: 'hair', step: 6 },
  ],
  eyeL: [196.5, 139.5],
  eyeR: [253, 126],
  mouth: [231.5, 169.5],
  neck: [236, 195],
  lid: { top: -13, lash: 6, bottom: 13, rise: 7 },
  // 원화의 입이 조금만 벌린 가는 모양이라 누르는 정도를 줄인다.
  mouthAmount: { open: 0.35, form: 0.55, wide: 0.6 },
  rest: [],
  faceArea: { c: [224, 150], rx: 52, ry: 55 },
  // 짧은 머리라 끝이 조금만 흔들린다.
  hair: { from: 60, span: 400, max: 0.5, pow: 1.3 },
  side: [196, 253],
  frames: {
    bust: { top: -10, bottom: 300, cx: 230, half: 140, anchor: 'bottom' },
    face: { top: 60, bottom: 215, cx: 228, half: 80, anchor: 'center' },
    art: { top: 0, bottom: 1536, cx: 240, half: 240, anchor: 'bottom' },
  },
};

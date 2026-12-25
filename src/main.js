import { Renderer, drawStill } from './renderer.js';
import { Character, FACES, MOTIONS } from './character.js';
import { HEAD } from './rig.js';

const MESSAGE_READY = 'live-character:ready';
const MESSAGE_CHANGE = 'live-character:change';
const MESSAGE_SET = 'live-character:set';

const ART_URL = new URL('./art/', import.meta.url).href;
const MAX_PIXELS = 2600000; // 캔버스 해상도 상한(가로×세로)
const DPR = [2, 1.5, 1.25, 1, 0.8]; // ?q=0~4: 화면 배율의 상한
const IDLE_LOOK = 3600; // 포인터가 이만큼 멈춰 있으면(밀리초) 정면을 본다

// 화면에 담는 범위(원화의 화소): 위·아래, 가로 가운데, 좌우 너비의 절반. anchor 가 bottom 이면 그림의 아래를 틀의 아래에 붙인다.
const FRAMES = {
  bust: { name: '상반신', top: 0, bottom: 500, cx: 216, half: 200, anchor: 'bottom' },
  face: { name: '얼굴', top: 96, bottom: 392, cx: 212, half: 150, anchor: 'center' },
  // 원화 전체를 그대로(440×524 틀에서 화소가 일대일로 맞는다). 원화와 대조할 때 쓰고 단추는 없다.
  art: { top: 0, bottom: 524, cx: 220, half: 220, anchor: 'bottom' },
};

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const panel = document.getElementById('panel');
const nowEl = document.getElementById('now');
const nowText = document.getElementById('now-text');

const params = new URLSearchParams(window.location.search);
if (params.get('ui') === '0') stage.classList.add('no-ui');
const fixedLevel = params.has('q') ? Math.min(DPR.length - 1, Math.max(0, Math.round(Number(params.get('q')) || 0))) : null;

const renderer = new Renderer(canvas);
const character = new Character();
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
character.calm = reduceMotion.matches;
reduceMotion.addEventListener('change', () => {
  character.calm = reduceMotion.matches;
});

let size = { W: 0, H: 0, right: 0, bottom: 0 };
let view = null; // 지금 그리는 배치 { scale, x, y, width, height }
let frameId = 'bust';
let userFrame = params.get('zoom') in FRAMES ? params.get('zoom') : null;
let onScreen = true;
let paused = false;
let raf = 0;
let stamp = 0;
let fps = 60;
let lastMove = -1e9;
let manualLook = false;
let pointerType = 'mouse';
let pose = null; // 확인용: 매개변수를 고정한다

/* ---------- 바깥 화면에 알리기 ---------- */

function notify(type, value) {
  // 같은 페이지에서는 이벤트로, iframe 안에서는 메시지로 알린다.
  stage.dispatchEvent(new CustomEvent(type, { bubbles: true, detail: { value } }));
  if (window.parent !== window) window.parent.postMessage({ type, value }, '*');
}

/* ---------- 단추 ---------- */

function button(text, key) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  if (key) {
    const k = document.createElement('span');
    k.className = 'key';
    k.textContent = key;
    k.setAttribute('aria-hidden', 'true');
    b.append(k);
  }
  b.append(text);
  return b;
}

const motionButtons = new Map();
MOTIONS.forEach((m, i) => {
  const b = button(m.name, String((i + 1) % 10));
  b.addEventListener('click', () => character.play(m.id));
  motionButtons.set(m.id, b);
  document.getElementById('motions').append(b);
});

const faceButtons = new Map();
FACES.forEach((f) => {
  const b = button(f.name);
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => setFace(f.id));
  faceButtons.set(f.id, b);
  document.getElementById('faces').append(b);
});

const zoomButtons = new Map();
for (const id of Object.keys(FRAMES)) {
  if (!FRAMES[id].name) continue;
  const b = button(FRAMES[id].name);
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => setZoom(id));
  zoomButtons.set(id, b);
  document.getElementById('views').append(b);
}

function setFace(id) {
  if (!character.setFace(id)) return false;
  for (const [key, b] of faceButtons) b.setAttribute('aria-pressed', String(key === id));
  return true;
}

function setZoom(id) {
  if (!(id in FRAMES)) return false;
  userFrame = id;
  layout();
  kick();
  return true;
}

character.onchange = (id, name) => {
  for (const [key, b] of motionButtons) b.classList.toggle('playing', key === id);
  nowText.textContent = name;
  nowEl.classList.toggle('playing', id !== 'idle');
  notify(MESSAGE_CHANGE, name);
};

/* ---------- 크기와 화면 구성 ---------- */

function layout() {
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  if (W < 2 || H < 2) {
    size = { W: 0, H: 0, right: 0, bottom: 0 };
    return;
  }
  const ui = !stage.classList.contains('no-ui');
  // 작은 틀에서는 단추를 감추고 캐릭터만 보여 준다.
  const side = ui && W >= 620 && H >= 400 && W / H >= 1.12;
  const sheet = ui && !side && W >= 300 && H >= 560 && H / W >= 1.15;
  stage.classList.toggle('side', side);
  stage.classList.toggle('sheet', sheet);
  stage.classList.toggle('bare', !side && !sheet);
  let right = 0;
  let bottom = 0;
  if (side) right = panel.offsetWidth + 16;
  if (sheet) bottom = panel.offsetHeight;
  size = { W, H, right, bottom };
  frameId = userFrame ?? 'bust';
  for (const [key, b] of zoomButtons) b.setAttribute('aria-pressed', String(key === frameId));

  const level = fixedLevel ?? 0;
  const ratio = Math.min(window.devicePixelRatio || 1, DPR[level], Math.sqrt(MAX_PIXELS / (W * H)));
  renderer.resize(Math.max(2, Math.round(W * ratio)), Math.max(2, Math.round(H * ratio)));
}

// 고른 범위가 남는 자리에 들어가도록 그림의 크기와 자리를 정한다.
function viewTarget() {
  const f = FRAMES[frameId];
  const { W, H, right, bottom } = size;
  const aw = W - right;
  const ah = H - bottom;
  const scale = Math.min(ah / (f.bottom - f.top), aw / (f.half * 2));
  const x = aw / 2 - f.cx * scale;
  const y = f.anchor === 'bottom' ? ah - f.bottom * scale : ah / 2 - ((f.top + f.bottom) / 2) * scale;
  return { scale, x, y, width: W, height: H };
}

/* ---------- 그리기 ---------- */

function step(dt) {
  if (!size.W) return;
  const target = viewTarget();
  if (!view || view.width !== target.width || view.height !== target.height) view = { ...target };
  else {
    const k = 1 - Math.exp(-dt * 7);
    view.scale += (target.scale - view.scale) * k;
    view.x += (target.x - view.x) * k;
    view.y += (target.y - view.y) * k;
  }
  // 포인터가 한동안 멈춰 있으면 정면으로 돌아온다.
  if (!manualLook && character.look.active && performance.now() - lastMove > IDLE_LOOK) character.look.active = false;
  const p = character.update(dt);
  renderer.draw(pose ? { ...p, ...pose } : p, view);
}

function running() {
  return renderer.ready && !paused && onScreen && !document.hidden && size.W > 0;
}

function frame(now) {
  raf = 0;
  if (!running()) return;
  let dt = stamp ? (now - stamp) / 1000 : 1 / 60;
  stamp = now;
  if (dt < 0.2) fps += (1 / Math.max(dt, 0.001) - fps) * 0.08;
  dt = Math.min(dt, 0.05);
  step(dt);
  raf = requestAnimationFrame(frame);
}

function kick() {
  if (!running()) {
    stamp = 0;
    return;
  }
  if (!raf) {
    stamp = 0;
    raf = requestAnimationFrame(frame);
  }
}

renderer.onrestore = () => {
  layout();
  kick();
};

/* ---------- 포인터 ---------- */

function lookAtPointer(x, y) {
  if (!view) return;
  const rect = stage.getBoundingClientRect();
  const hx = view.x + HEAD.mid[0] * view.scale;
  const hy = view.y + HEAD.mid[1] * view.scale;
  const range = Math.max(150, Math.min(size.W, size.H) * 0.55);
  character.setLook((x - rect.left - hx) / range, -(y - rect.top - hy) / range, true);
  lastMove = performance.now();
  manualLook = false;
}

window.addEventListener('pointermove', (e) => {
  pointerType = e.pointerType;
  lookAtPointer(e.clientX, e.clientY);
});
canvas.addEventListener('pointerdown', (e) => {
  pointerType = e.pointerType;
  lookAtPointer(e.clientX, e.clientY);
});
window.addEventListener('pointerup', () => {
  // 손가락을 떼면 잠시 뒤 정면을 본다.
  if (pointerType !== 'mouse') lastMove = performance.now() - IDLE_LOOK + 1400;
});
function leave() {
  if (!manualLook) character.look.active = false;
}
document.documentElement.addEventListener('pointerleave', leave);
document.addEventListener('mouseout', (e) => {
  if (!e.relatedTarget) leave();
});
window.addEventListener('blur', leave);

/* ---------- 키보드 ---------- */

window.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key >= '0' && e.key <= '9') {
    const index = (Number(e.key) + 9) % 10;
    if (MOTIONS[index]) character.play(MOTIONS[index].id);
    e.preventDefault();
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // 표정을 차례로 바꾼다.
    const i = FACES.findIndex((f) => f.id === character.faceId);
    setFace(FACES[(i + (e.key === 'ArrowRight' ? 1 : FACES.length - 1)) % FACES.length].id);
    e.preventDefault();
  }
});

/* ---------- 바깥에서 오는 요청 ---------- */

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== MESSAGE_SET) return;
  character.play(String(data.value));
});

document.addEventListener('visibilitychange', kick);
if ('IntersectionObserver' in window) {
  new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    kick();
  }).observe(stage);
}
if ('ResizeObserver' in window) {
  new ResizeObserver(() => {
    layout();
    kick();
  }).observe(stage);
} else {
  window.addEventListener('resize', () => {
    layout();
    kick();
  });
}

/* ---------- 확인용 API ---------- */

window.liveCharacter = {
  motions: MOTIONS.map((m) => ({ id: m.id, name: m.name, duration: m.dur })),
  faces: FACES.map((f) => ({ id: f.id, name: f.name })),
  zooms: Object.keys(FRAMES).filter((id) => FRAMES[id].name),
  get motion() {
    return character.motionId;
  },
  get motionName() {
    return character.motionName;
  },
  get face() {
    return character.faceId;
  },
  // 지금 따라가는 시선의 목표. active 가 false 면 정면으로 돌아오는 중이다.
  get gaze() {
    return { x: character.look.x, y: character.look.y, active: character.look.active };
  },
  get zoom() {
    return frameId;
  },
  get paused() {
    return paused;
  },
  // 지금 화면을 그리고 있는지(가려지거나 멈추면 false)
  get running() {
    return running();
  },
  get quality() {
    return fixedLevel ?? 0;
  },
  // 움직임 줄이기(prefers-reduced-motion)가 켜져 있는지
  get calm() {
    return character.calm;
  },
  get fps() {
    return Math.round(fps);
  },
  get mesh() {
    return renderer.stats;
  },
  // 지금의 움직임 매개변수(확인용)
  get params() {
    return { ...character.params };
  },
  play: (id) => character.play(id),
  stop: () => character.stop(),
  setFace,
  // x, y 는 -1~1. 오른쪽과 위가 +. 인자를 주지 않으면 다시 포인터를 따라간다.
  look(x, y) {
    if (x === undefined) {
      manualLook = false;
      character.look.active = false;
      return;
    }
    manualLook = true;
    character.setLook(x, y, true);
  },
  setZoom,
  pause() {
    paused = true;
  },
  resume() {
    paused = false;
    kick();
  },
  // 멈춘 채로 시간을 dt 초만큼 진행해 한 장을 그린다(화면을 찍을 때 쓴다).
  advance(dt = 1 / 60) {
    let left = dt;
    while (left > 1e-6) {
      step(Math.min(left, 1 / 60));
      left -= 1 / 60;
    }
  },
  // 매개변수를 고정한다(확인용). 예: pose({ eyeL: 0, eyeR: 0 }). 인자를 주지 않으면 푼다.
  pose(p) {
    pose = p || null;
  },
  // 눈 깜빡임을 끄거나 켠다(화면을 찍을 때 쓴다).
  blink(on) {
    character.blinkAt = on ? character.time + 1 : Infinity;
  },
};

/* ---------- 시작 ---------- */

// 여기까지 왔으면 모듈을 모두 받은 것이므로, 다시 불러오기 표시를 지운다(index.html 참고).
try {
  sessionStorage.removeItem('live-character:retry');
} catch {
  // 저장소를 쓸 수 없는 틀에서는 그대로 둔다.
}

layout();
setFace(FACES.some((f) => f.id === params.get('face')) ? params.get('face') : 'normal');
nowText.textContent = character.motionName;

if (renderer.ok) {
  renderer
    .load(ART_URL)
    .then(() => {
      layout();
      step(1 / 60);
      notify(MESSAGE_READY, character.motionName);
      if (params.has('motion')) character.play(params.get('motion'));
      document.documentElement.dataset.ready = '1';
      kick();
    })
    .catch((error) => {
      console.error(error);
    });
} else {
  // WebGL 을 쓸 수 없으면 움직이지 않는 원화와 짧은 안내를 보여 준다.
  document.getElementById('nogl').hidden = false;
  stage.classList.add('no-ui');
  layout();
  if (size.W) drawStill(canvas, ART_URL, viewTarget(), Math.min(window.devicePixelRatio || 1, 2)).catch(() => {});
}

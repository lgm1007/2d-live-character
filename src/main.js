import { Renderer } from './renderer.js';
import { Skeleton } from './skeleton.js';
import { Animator } from './animator.js';
import { FACES } from './face.js';
import { TEX } from './facepaint.js';
import { MOTIONS } from './motions.js';
import { buildModel } from './model/index.js';
import { paintHair } from './hairpaint.js';
import { STAGE } from './model/palette.js';
import { DEG, clamp, damp, mLookAt, mMul, mPerspective } from './math.js';

const MESSAGE_READY = 'live-character:ready';
const MESSAGE_CHANGE = 'live-character:change';
const MESSAGE_SET = 'live-character:set';

const FOV = 24 * DEG;
const MAX_PIXELS = 2300000; // 캔버스 해상도 상한(가로×세로)
// 그리기 품질. 프레임이 계속 늦으면 한 단계씩 내린다. dpr 은 화면 배율의 상한, shadow 는 그림자 텍스처의 한 변.
const LEVELS = [
  { dpr: 2, shadow: 2048 },
  { dpr: 1.5, shadow: 2048 },
  { dpr: 1.25, shadow: 1024 },
  { dpr: 1, shadow: 1024 },
  { dpr: 0.8, shadow: 0 },
];
const SLOW_MS = 30; // 한 프레임을 그리는 데 이보다 오래 걸리면(밀리초) 늦은 것으로 센다
const PROBE_MS = 500; // 그리는 시간을 재는 간격
const IDLE_LOOK = 3600; // 포인터가 이만큼 멈춰 있으면(밀리초) 정면을 본다
const RETURN_MS = 2400; // 끌어서 돌린 뒤 고른 방향으로 돌아가기까지

// 화면에 담는 범위: 아래·위 높이(미터), 좌우 너비의 절반, 카메라가 내려다보는 정도
const FRAMES = {
  full: { name: '전신', y0: -0.045, y1: 1.6, half: 0.37, pitch: 0.06 },
  half: { name: '반신', y0: 0.63, y1: 1.59, half: 0.34, pitch: 0.035 },
  bust: { name: '상반신', y0: 1.02, y1: 1.595, half: 0.26, pitch: 0.02 },
  face: { name: '얼굴', y0: 1.25, y1: 1.55, half: 0.14, pitch: 0 },
};
const VIEWS = [
  { id: 'front', name: '정면', yaw: 0 },
  { id: 'left', name: '왼쪽', yaw: -90 },
  { id: 'right', name: '오른쪽', yaw: 90 },
  { id: 'back', name: '뒤', yaw: 180 },
];

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const panel = document.getElementById('panel');
const nowEl = document.getElementById('now');
const nowText = document.getElementById('now-text');

const params = new URLSearchParams(window.location.search);
if (params.get('ui') === '0') stage.classList.add('no-ui');
const fixedLevel = params.has('q') ? clamp(Math.round(Number(params.get('q')) || 0), 0, LEVELS.length - 1) : null;

const renderer = new Renderer(canvas);
if (!renderer.ok) {
  document.getElementById('nogl').hidden = false;
  stage.classList.add('no-ui');
}
const skeleton = new Skeleton();
const animator = new Animator(skeleton);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
animator.calm = reduceMotion.matches;
reduceMotion.addEventListener('change', () => {
  animator.calm = reduceMotion.matches;
});
if (renderer.ok) {
  const model = buildModel();
  renderer.setModel(model.parts, model.boneCount);
  renderer.setHairArt(paintHair(model.hairArt));
}

let view = { W: 0, H: 0, ratio: 1, right: 0, bottom: 0 };
let level = fixedLevel ?? 0;
let small = false;
let frameId = 'full';
let userFrame = params.get('zoom') in FRAMES ? params.get('zoom') : null;
let baseView = VIEWS.find((v) => v.id === params.get('view')) || VIEWS[0];
let cam = null; // { dist, y, pitch, sx, sy }
let onScreen = true;
let paused = false;
let raf = 0;
let stamp = 0;
let slow = 0;
let fps = 60;
let cost = 0; // 마지막으로 잰 한 프레임의 그리기 시간(밀리초)
let probed = 0;
let lastMove = -1e9;
let manualLook = false;
let pointerType = 'mouse';
let drag = null; // { id, x, yaw, moved }
let returnTimer = 0;
let headPx = [0, 0];
const proj = new Float32Array(16);
const viewM = new Float32Array(16);
const vp = new Float32Array(16);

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
  b.addEventListener('click', () => animator.play(m.id));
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

const viewButtons = new Map();
VIEWS.forEach((v) => {
  const b = button(v.name);
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => setView(v.id));
  viewButtons.set(v.id, b);
  document.getElementById('views').append(b);
});
const zoomButtons = new Map();
for (const id of ['full', 'bust']) {
  const b = button(FRAMES[id].name);
  b.setAttribute('aria-pressed', 'false');
  if (id === 'full') b.classList.add('gap');
  b.addEventListener('click', () => setZoom(id));
  zoomButtons.set(id, b);
  document.getElementById('views').append(b);
}

function setFace(id) {
  if (!animator.setFace(id)) return false;
  for (const [key, b] of faceButtons) b.setAttribute('aria-pressed', String(key === id));
  return true;
}

// 지금 각도에서 가장 가까운 쪽으로 돌도록 목표 각을 고른다.
function nearestYaw(yaw) {
  const cur = animator.viewTarget;
  return yaw + Math.round((cur - yaw) / 360) * 360;
}

function setView(v, immediate = false) {
  const found = typeof v === 'number' ? { id: '', name: '', yaw: v } : VIEWS.find((x) => x.id === v || x.name === v);
  if (!found) return false;
  baseView = found;
  window.clearTimeout(returnTimer);
  animator.viewTarget = nearestYaw(found.yaw);
  if (immediate) {
    animator.viewYaw = animator.viewTarget;
    skeleton.needReset = true;
  }
  for (const [key, b] of viewButtons) b.setAttribute('aria-pressed', String(key === found.id));
  return true;
}

function setZoom(id) {
  if (!(id in FRAMES)) return false;
  userFrame = id;
  layout();
  return true;
}

animator.onchange = (id, name) => {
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
    view = { W: 0, H: 0, ratio: 1, right: 0, bottom: 0 };
    return;
  }
  const ui = !stage.classList.contains('no-ui');
  // 작은 틀에서는 단추를 감추고 캐릭터만 보여 준다.
  const side = ui && W >= 620 && H >= 400 && W / H >= 1.12;
  const sheet = ui && !side && W >= 300 && H >= 560 && H / W >= 1.15;
  small = !side && !sheet;
  stage.classList.toggle('side', side);
  stage.classList.toggle('sheet', sheet);
  stage.classList.toggle('bare', small);
  let right = 0;
  let bottom = 0;
  if (side) right = panel.offsetWidth + 16;
  if (sheet) bottom = panel.offsetHeight;
  // 담는 범위: 고른 것이 없으면 틀의 모양으로 정한다.
  const aw = W - right;
  const ah = H - bottom;
  let id = userFrame;
  if (!id) {
    if (ah < 300 || aw / ah > 2.1) id = 'bust';
    else if (ah < 430) id = 'half';
    else id = 'full';
  }
  frameId = id;
  for (const [key, b] of zoomButtons) b.setAttribute('aria-pressed', String(key === id));

  const cap = Math.sqrt(MAX_PIXELS / (W * H));
  let ratio = Math.min(window.devicePixelRatio || 1, LEVELS[level].dpr, cap);
  // 아주 작은 틀은 화면 배율을 1.5 까지만 쓴다.
  if (W * H < 130000) ratio = Math.min(ratio, 1.5);
  const pw = Math.max(2, Math.round(W * ratio));
  const ph = Math.max(2, Math.round(H * ratio));
  let shadow = LEVELS[level].shadow;
  if (W * H < 130000) shadow = Math.min(shadow, 1024);
  // 얼굴 그림은 화면에 크게 보일 때만 큰 해상도로 그린다.
  const faceSize = ph >= 400 ? 1024 : 512;
  if (animator.face.size !== faceSize) animator.face.resize(faceSize);
  renderer.setQuality({ shadow });
  renderer.resize(pw, ph);
  view = { W, H, ratio: pw / W, right, bottom };
}

function cameraTarget() {
  const f = FRAMES[frameId];
  const { W, H, right, bottom } = view;
  const aw = W - right;
  const ah = H - bottom;
  const th = Math.tan(FOV / 2);
  const fill = 0.93;
  // 손을 들거나 뛰어오르면 그만큼 범위를 넓힌다.
  const ext = animator.extent(f.y0);
  const y1 = Math.max(f.y1, ext.top);
  const half = Math.max(f.half, ext.wide);
  const dist = Math.max(((y1 - f.y0) * H) / (2 * th * ah * fill), (half * H) / (th * aw * fill));
  return { dist, y: (f.y0 + y1) / 2, pitch: f.pitch, sx: -right / W, sy: bottom / H };
}

/* ---------- 그리기 ---------- */

function step(dt) {
  if (!view.W) return;
  const { W, H } = view;
  const target = cameraTarget();
  if (!cam) cam = { ...target };
  else for (const key of Object.keys(target)) cam[key] = damp(cam[key], target[key], key === 'dist' || key === 'y' ? (target.dist > cam.dist ? 6 : 1.8) : 9, dt);

  // 포인터가 한동안 멈춰 있으면 정면으로 돌아온다.
  if (!manualLook && animator.look.active && performance.now() - lastMove > IDLE_LOOK) animator.look.active = false;
  animator.update(dt);

  mPerspective(proj, FOV, W / H, 0.2, 40);
  proj[8] = -cam.sx;
  proj[9] = -cam.sy;
  const eye = [0, cam.y + Math.sin(cam.pitch) * cam.dist, Math.cos(cam.pitch) * cam.dist];
  mLookAt(viewM, eye, [0, cam.y, 0], [0, 1, 0]);
  mMul(vp, proj, viewM);

  const head = animator.headCenter();
  const cw = vp[3] * head[0] + vp[7] * head[1] + vp[11] * head[2] + vp[15];
  const cx = (vp[0] * head[0] + vp[4] * head[1] + vp[8] * head[2] + vp[12]) / cw;
  const cy = (vp[1] * head[0] + vp[5] * head[1] + vp[9] * head[2] + vp[13]) / cw;
  headPx = [(cx * 0.5 + 0.5) * W, (0.5 - cy * 0.5) * H];

  renderer.render({
    bones: skeleton.skin,
    vp,
    cam: eye,
    projScale: ((H * view.ratio) / 2) * proj[5],
    lineScale: clamp(view.ratio * Math.min(1, Math.max(0.6, H / 620)), 0.6, 2.2),
    face: animator.face,
    faceRect: [TEX.s0, TEX.y0, 1 / TEX.size],
    morph: animator.face.now.puff,
    feet: animator.feet(),
    head,
    hairRing: 0.58,
    stage: STAGE,
    glow: [cam.sx, 0.12 + cam.sy, 0.95, 0.14],
    center: [0, 0.85, 0],
  });
}

function running() {
  return renderer.ok && !paused && onScreen && !document.hidden && view.W > 0;
}

function frame(now) {
  raf = 0;
  if (!running()) return;
  let dt = stamp ? (now - stamp) / 1000 : 1 / 60;
  stamp = now;
  if (dt < 0.2) fps += (1 / Math.max(dt, 0.001) - fps) * 0.08;
  dt = Math.min(dt, 0.05);
  const t0 = performance.now();
  step(dt);
  if (fixedLevel === null && now - probed > PROBE_MS) {
    probed = now;
    renderer.measure(t0, onCost);
  }
  raf = requestAnimationFrame(frame);
}

// 그리는 데 걸린 시간이 세 번 잇달아 길면 품질을 한 단계 내린다. 다시 올리지는 않는다.
function onCost(ms) {
  cost = ms;
  slow = ms > SLOW_MS ? slow + 1 : 0;
  if (slow < 3 || level >= LEVELS.length - 1) return;
  level += 1;
  slow = 0;
  layout();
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
  const rect = stage.getBoundingClientRect();
  const range = Math.max(150, Math.min(view.W, view.H) * 0.55);
  animator.setLook((x - rect.left - headPx[0]) / range, -(y - rect.top - headPx[1]) / range, true);
  lastMove = performance.now();
  manualLook = false;
}

window.addEventListener('pointermove', (e) => {
  pointerType = e.pointerType;
  if (drag && e.pointerId === drag.id) {
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 7) {
      drag.moved = true;
      stage.classList.add('dragging');
    }
    if (drag.moved) {
      animator.viewTarget = drag.yaw + (dx / Math.max(view.W, 200)) * 300;
      return;
    }
  }
  lookAtPointer(e.clientX, e.clientY);
});

canvas.addEventListener('pointerdown', (e) => {
  pointerType = e.pointerType;
  if (e.button !== 0) return;
  window.clearTimeout(returnTimer);
  drag = { id: e.pointerId, x: e.clientX, yaw: animator.viewTarget, moved: false };
  lookAtPointer(e.clientX, e.clientY);
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    // 고정할 수 없는 포인터는 그대로 둔다.
  }
});

function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const moved = drag.moved;
  drag = null;
  stage.classList.remove('dragging');
  if (moved) {
    // 놓으면 잠시 뒤 고른 방향으로 돌아간다.
    returnTimer = window.setTimeout(() => {
      animator.viewTarget = nearestYaw(baseView.yaw);
    }, RETURN_MS);
  }
  if (pointerType !== 'mouse') lastMove = performance.now() - IDLE_LOOK + 1400;
}

window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
function leave() {
  if (!manualLook && !drag) animator.look.active = false;
}
document.documentElement.addEventListener('pointerleave', leave);
document.addEventListener('mouseout', (e) => {
  if (!e.relatedTarget) leave();
});
window.addEventListener('blur', () => {
  if (!manualLook) animator.look.active = false;
});

/* ---------- 키보드 ---------- */

window.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key >= '0' && e.key <= '9') {
    const index = (Number(e.key) + 9) % 10;
    if (MOTIONS[index]) animator.play(MOTIONS[index].id);
    e.preventDefault();
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // 보는 방향을 차례로 바꾼다.
    const order = ['front', 'right', 'back', 'left'];
    const i = Math.max(0, order.indexOf(baseView.id));
    setView(order[(i + (e.key === 'ArrowRight' ? 1 : 3)) % 4]);
    e.preventDefault();
  }
});

/* ---------- 바깥에서 오는 요청 ---------- */

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== MESSAGE_SET) return;
  animator.play(String(data.value));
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
  views: VIEWS.map((v) => v.id),
  get motion() {
    return animator.motionId;
  },
  get motionName() {
    return animator.motionName;
  },
  get face() {
    return animator.faceId;
  },
  get view() {
    return baseView.id || baseView.yaw;
  },
  // 지금 따라가는 시선의 목표. active 가 false 면 정면으로 돌아오는 중이다.
  get gaze() {
    return { x: animator.look.x, y: animator.look.y, active: animator.look.active };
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
    return level;
  },
  // 움직임 줄이기(prefers-reduced-motion)가 켜져 있는지
  get calm() {
    return animator.calm;
  },
  get fps() {
    return Math.round(fps);
  },
  get cost() {
    return Math.round(cost * 10) / 10;
  },
  play: (id) => animator.play(id),
  stop: () => animator.stop(),
  setFace,
  // x, y 는 -1~1. 오른쪽과 위가 +. 인자를 주지 않으면 다시 포인터를 따라간다.
  look(x, y) {
    if (x === undefined) {
      manualLook = false;
      animator.look.active = false;
      return;
    }
    manualLook = true;
    animator.setLook(x, y, true);
  },
  setView: (v, immediate) => setView(v, immediate),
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
  pose(p) {
    animator.debugPose = p || null;
  },
  // 얼굴 그림을 그리는 캔버스와 그 배치(확인용)
  get faceCanvas() {
    return animator.face.canvas;
  },
  get faceLayout() {
    return { ...animator.face.layout, tex: { ...TEX } };
  },
  // 눈 깜빡임을 끄거나 켠다(화면을 찍을 때 쓴다).
  blink(on) {
    animator.blinkAt = on ? animator.time + 1 : Infinity;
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
setView(baseView.id, true);
nowText.textContent = animator.motionName;
if (renderer.ok) {
  step(1 / 60);
  notify(MESSAGE_READY, animator.motionName);
  if (params.has('motion')) animator.play(params.get('motion'));
  kick();
}

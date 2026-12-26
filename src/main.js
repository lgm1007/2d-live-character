import { Renderer, drawStill } from './renderer.js';
import { Character, FACES, MOTIONS } from './character.js';
import { makeRig } from './rig.js';
import girl from './characters/girl.js';
import boy from './characters/boy.js';

const MESSAGE_READY = 'live-character:ready';
const MESSAGE_CHANGE = 'live-character:change';
const MESSAGE_SET = 'live-character:set';
const MESSAGE_CHARACTER = 'live-character:character';

// 고를 수 있는 캐릭터. 첫째가 처음에 나온다.
const CHARACTERS = [girl, boy];

const artUrl = (id) => new URL(`./art/${id}/`, import.meta.url).href;
const MAX_PIXELS = 2600000; // 캔버스 해상도 상한(가로×세로)
const DPR = [2, 1.5, 1.25, 1, 0.8]; // ?q=0~4: 화면 배율의 상한
const IDLE_LOOK = 3600; // 포인터가 이만큼 멈춰 있으면(밀리초) 정면을 본다

const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const panel = document.getElementById('panel');
const nowEl = document.getElementById('now');
const nowText = document.getElementById('now-text');

const params = new URLSearchParams(window.location.search);
if (params.get('ui') === '0') stage.classList.add('no-ui');
// 지금 캐릭터와 그 변형 규칙, 화면에 담는 범위. 화면에는 언제나 상반신(bust)이 나오고 나머지는 tools/ 의 확인 도구가 ?zoom= 으로만 쓴다.
let who = CHARACTERS.find((c) => c.id === params.get('char')) ?? CHARACTERS[0];
let rig = makeRig(who);
let FRAMES = who.frames;
const fixedLevel = params.has('q') ? Math.min(DPR.length - 1, Math.max(0, Math.round(Number(params.get('q')) || 0))) : null;

const renderer = new Renderer(canvas);
// 확인용: ?hide=hair,under 처럼 주면 그 레이어를 그리지 않는다(어긋남이 어느 레이어에서 나오는지 가릴 때).
if (params.get('hide')) renderer.hidden = new Set(params.get('hide').split(','));
// 확인용: ?sharp=0 이면 키워 그릴 때 선을 또렷하게 하는 처리를 끈다.
if (params.get('sharp') === '0') renderer.sharp = false;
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
let switching = 0; // 캐릭터를 바꾸는 요청의 번호(늦게 끝난 앞선 요청을 버린다)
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

const whoButtons = new Map();
CHARACTERS.forEach((c) => {
  const b = button(c.name);
  b.setAttribute('aria-pressed', String(c === who));
  b.addEventListener('click', () => setCharacter(c.id));
  whoButtons.set(c.id, b);
  document.getElementById('characters').append(b);
});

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

function setFace(id) {
  if (!character.setFace(id)) return false;
  for (const [key, b] of faceButtons) b.setAttribute('aria-pressed', String(key === id));
  return true;
}

// 캐릭터를 바꾼다. 새 그림을 다 받은 뒤에 바꾸므로 그동안에는 앞의 캐릭터가 그대로 보인다.
function setCharacter(id) {
  const next = CHARACTERS.find((c) => c.id === id);
  if (!next) return Promise.resolve(false);
  if (next === who && renderer.rig) return Promise.resolve(true);
  const ticket = (switching += 1);
  const nextRig = makeRig(next);
  for (const [key, b] of whoButtons) b.setAttribute('aria-pressed', String(key === id));
  if (!renderer.ok) {
    who = next;
    rig = nextRig;
    FRAMES = next.frames;
    layout();
    if (size.W) drawStill(canvas, artUrl(who.id), viewTarget(), Math.min(window.devicePixelRatio || 1, 2), rig).catch(() => {});
    return Promise.resolve(true);
  }
  return renderer.load(artUrl(next.id), nextRig).then(() => {
    if (ticket !== switching) return false;
    who = next;
    rig = nextRig;
    FRAMES = next.frames;
    view = null;
    layout();
    step(1 / 60);
    kick();
    notify(MESSAGE_CHARACTER, who.id);
    return true;
  });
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
  const hx = view.x + rig.HEAD.mid[0] * view.scale;
  const hy = view.y + rig.HEAD.mid[1] * view.scale;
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
    return;
  }
  if (e.key === 'c' || e.key === 'C') {
    // 다음 캐릭터로 바꾼다.
    setCharacter(CHARACTERS[(CHARACTERS.indexOf(who) + 1) % CHARACTERS.length].id);
    e.preventDefault();
  }
});

/* ---------- 바깥에서 오는 요청 ---------- */

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== MESSAGE_SET) return;
  // 캐릭터의 이름이 오면 캐릭터를 바꾸고, 그 밖에는 모션으로 본다.
  if (CHARACTERS.some((c) => c.id === data.value)) setCharacter(data.value);
  else character.play(String(data.value));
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
  characters: CHARACTERS.map((c) => ({ id: c.id, name: c.name })),
  get character() {
    return who.id;
  },
  // 캐릭터를 바꾼다. 다 바뀌면 true 로 끝나는 Promise 를 준다.
  setCharacter,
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
    .load(artUrl(who.id), rig)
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
  if (size.W) drawStill(canvas, artUrl(who.id), viewTarget(), Math.min(window.devicePixelRatio || 1, 2), rig).catch(() => {});
}

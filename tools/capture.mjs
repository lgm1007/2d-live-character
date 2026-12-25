// README 에 넣을 화면과 시연 gif 를 헤드리스 크롬으로 찍는다. 외부 패키지 없이 Node 22 의 WebSocket 과 zlib 만 쓴다.
// 사용: (다른 터미널에서) python3 -m http.server 4356 --bind 127.0.0.1
//       node tools/capture.mjs shots   → docs/screenshots/*.jpg
//       node tools/capture.mjs gif     → docs/demo.gif
//       node tools/capture.mjs nogl    → WebGL 을 끈 크롬에서 안내문이 보이는지 확인
//       node tools/capture.mjs check   → 불러오는 주소, 콘솔 오류, 움직임 줄이기 설정 확인
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE ?? 'http://127.0.0.1:4356/index.html';
// 앞서 띄운 크롬이 아직 닫히는 중이어도 겹치지 않게 실행할 때마다 포트를 달리한다.
const PORT = 9300 + Math.floor(Math.random() * 600);
const root = new URL('..', import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch(width, height, scale = 1, flags = []) {
  const dir = mkdtempSync(join(tmpdir(), 'lc-chrome-'));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--disable-extensions', `--window-size=${width},${height}`, `--force-device-scale-factor=${scale}`, ...flags, 'about:blank',
  ], { stdio: 'ignore' });
  // 도중에 오류로 끝나도 크롬이 남지 않게 한다.
  process.on('exit', () => proc.kill());
  let target = null;
  for (let i = 0; i < 50 && !target; i += 1) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {
      // 아직 뜨는 중
    }
  }
  if (!target) throw new Error('크롬에 연결하지 못했습니다');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  let onRequest = null;
  let loaded = false;
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && waiting.has(msg.id)) {
      waiting.get(msg.id)(msg);
      waiting.delete(msg.id);
    }
    if (msg.method === 'Page.loadEventFired') loaded = true;
    if (msg.method === 'Network.requestWillBeSent' && onRequest) onRequest(msg.params.request.url);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    waiting.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  const size = async (w, h, s = scale) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: s, mobile: false });
  await size(width, height);
  return {
    send,
    size,
    errors,
    onRequest(fn) {
      onRequest = fn;
    },
    async open(query = '') {
      loaded = false;
      await send('Page.navigate', { url: BASE + query });
      // 새 문서가 다 뜨고 준비될 때까지 기다린다.
      for (let i = 0; i < 60; i += 1) {
        await sleep(200);
        if (!loaded) continue;
        try {
          const r = await send('Runtime.evaluate', { expression: "typeof window.liveCharacter === 'object'", returnByValue: true });
          if (r.result.value === true) break;
        } catch {
          // 페이지가 바뀌는 중
        }
      }
      await sleep(300);
    },
    async run(code) {
      const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async shot(format = 'png') {
      return Buffer.from((await send('Page.captureScreenshot', { format, quality: 90 })).data, 'base64');
    },
    close() {
      ws.close();
      proc.kill();
    },
  };
}

// ───── PNG 풀기(8비트 RGB/RGBA, 인터레이스 없음)
function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 4;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 3);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 255;
    }
    for (let x = 0; x < width; x += 1) {
      out[(y * width + x) * 3] = cur[x * channels];
      out[(y * width + x) * 3 + 1] = cur[x * channels + 1];
      out[(y * width + x) * 3 + 2] = cur[x * channels + 2];
    }
    prev = cur;
  }
  return { width, height, rgb: out };
}

// ───── GIF 만들기: 전체 프레임에서 많이 쓰인 색 255개 + 투명색, 앞 프레임과 같은 픽셀은 투명으로 둔다.
function encodeGif(frames, width, height, delayCs) {
  const hist = new Map();
  for (const f of frames) {
    for (let i = 0; i < f.length; i += 3) {
      const k = ((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3);
      hist.set(k, (hist.get(k) ?? 0) + 1);
    }
  }
  const top = [...hist].sort((a, b) => b[1] - a[1]).slice(0, 255).map(([k]) => k);
  const palette = top.map((k) => [((k >> 10) & 31) * 8 + 4, ((k >> 5) & 31) * 8 + 4, (k & 31) * 8 + 4]);
  const lookup = new Map(top.map((k, i) => [k, i]));
  const nearest = (k) => {
    let idx = lookup.get(k);
    if (idx !== undefined) return idx;
    const r = ((k >> 10) & 31) * 8 + 4;
    const g = ((k >> 5) & 31) * 8 + 4;
    const b = (k & 31) * 8 + 4;
    let best = Infinity;
    for (let i = 0; i < palette.length; i += 1) {
      const d = (palette[i][0] - r) ** 2 + (palette[i][1] - g) ** 2 + (palette[i][2] - b) ** 2;
      if (d < best) {
        best = d;
        idx = i;
      }
    }
    lookup.set(k, idx);
    return idx;
  };
  const TRANSPARENT = 255;
  const bytes = [];
  const push = (...v) => bytes.push(...v);
  const word = (v) => push(v & 255, (v >> 8) & 255);
  push(...Buffer.from('GIF89a'));
  word(width);
  word(height);
  push(0xf7, 0, 0);
  for (let i = 0; i < 256; i += 1) push(...(palette[i] ?? [0, 0, 0]));
  push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  let prev = null;
  for (const f of frames) {
    const idx = new Uint8Array(width * height);
    for (let p = 0; p < idx.length; p += 1) {
      const i = p * 3;
      const k = ((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3);
      const c = nearest(k);
      idx[p] = prev && prev[p] === c ? TRANSPARENT : c;
      if (prev) prev[p] = c;
    }
    if (!prev) prev = Uint8Array.from(idx);
    push(0x21, 0xf9, 4, 0x05, delayCs & 255, delayCs >> 8, TRANSPARENT, 0);
    push(0x2c);
    word(0);
    word(0);
    word(width);
    word(height);
    push(0, 8);
    const out = [];
    let cur = 0;
    let bits = 0;
    const emit = (code, size) => {
      cur |= code << bits;
      bits += size;
      while (bits >= 8) {
        out.push(cur & 255);
        cur >>>= 8;
        bits -= 8;
      }
    };
    let dict = new Map();
    let next = 258;
    let size = 9;
    emit(256, size);
    let w = idx[0];
    for (let p = 1; p < idx.length; p += 1) {
      const c = idx[p];
      const key = w * 256 + c;
      const found = dict.get(key);
      if (found !== undefined) w = found;
      else {
        emit(w, size);
        dict.set(key, next);
        next += 1;
        if (next > (1 << size) && size < 12) size += 1;
        if (next >= 4095) {
          emit(256, size);
          dict = new Map();
          next = 258;
          size = 9;
        }
        w = c;
      }
    }
    emit(w, size);
    emit(257, size);
    if (bits > 0) out.push(cur & 255);
    for (let i = 0; i < out.length; i += 255) {
      const chunk = out.slice(i, i + 255);
      push(chunk.length, ...chunk);
    }
    push(0);
  }
  push(0x3b);
  return Buffer.from(bytes);
}

// 멈춘 채로 원하는 자세를 만든 뒤 한 장을 찍기 위한 준비
const READY = 'const L = liveCharacter; L.pause(); L.blink(false); L.look(0, 0);';
const mode = process.argv[2];

if (mode === 'shots') {
  const dir = join(root, 'docs/screenshots');
  mkdirSync(dir, { recursive: true });
  const b = await launch(440, 760, 1);
  const save = async (name) => writeFileSync(join(dir, `${name}.jpg`), await b.shot('jpeg'));

  // 네 방향
  await b.open('?ui=0&q=0');
  for (const v of ['front', 'left', 'right', 'back']) {
    await b.run(`${READY} L.setView('${v}', true); L.advance(1.2);`);
    await save(`view-${v}`);
  }
  // 표정
  await b.size(480, 480);
  await b.open('?ui=0&q=0&zoom=bust');
  for (const f of ['normal', 'happy', 'surprised', 'sad', 'angry', 'blink']) {
    await b.run(`${READY} L.setFace('${f}'); L.advance(1.2);`);
    await save(`face-${f}`);
  }
  // 모션
  await b.size(480, 640);
  const motions = { wave: 1.5, nod: 0.62, tilt: 1.3, jump: 1.3, surprised: 0.8, sad: 1.7, angry: 1.0, wink: 1.0, spin: 1.05, curtsy: 1.8 };
  for (const [id, t] of Object.entries(motions)) {
    await b.open('?ui=0&q=0');
    await b.run(`${READY} L.advance(0.8); L.play('${id}'); L.advance(${t});`);
    await save(`motion-${id}`);
  }
  // 포인터를 따라 보기
  await b.size(480, 480);
  await b.open('?ui=0&q=0&zoom=half');
  for (const [name, x, y] of [['look-left', -1, 0.6], ['look-right', 1, -0.5]]) {
    await b.run(`${READY} L.look(${x}, ${y}); L.advance(1.6);`);
    await save(name);
  }
  // 화면 구성
  await b.size(1118, 628);
  await b.open('?q=0');
  await b.run(`${READY} L.advance(1.0);`);
  await save('layout-wide');
  await b.size(375, 812, 2);
  await b.open('?q=0');
  await b.run(`${READY} L.advance(1.0);`);
  await save('layout-tall');
  await b.size(328, 328, 2);
  await b.open('?q=0');
  await b.run(`${READY} L.advance(1.0);`);
  await save('layout-card');
  await b.size(333, 186, 2);
  await b.open('?q=0');
  await b.run(`${READY} L.advance(1.0);`);
  await save('layout-small');
  if (b.errors.length) console.log('콘솔 오류:', b.errors);
  b.close();
  console.log('docs/screenshots 에 저장했습니다');
} else if (mode === 'gif') {
  const W = 360;
  const H = 480;
  const FPS = 10;
  const b = await launch(W, H, 1);
  await b.open('?ui=0&q=0');
  await b.run(`${READY} L.advance(1.0);`);
  // [시작 시각, 실행할 코드]
  const script = [
    [0.0, 'L.look(-0.9, 0.5)'],
    [0.9, 'L.look(0.9, 0.4)'],
    [1.8, 'L.look(0.2, -0.7)'],
    [2.5, 'L.look(0, 0)'],
    [2.9, "L.play('wave')"],
    [6.4, "L.play('spin')"],
    [9.4, "L.play('curtsy')"],
    [13.3, "L.play('wink')"],
  ];
  const total = 16.0;
  const frames = [];
  let cursor = 0;
  for (let i = 0; i < total * FPS; i += 1) {
    const t = i / FPS;
    while (cursor < script.length && script[cursor][0] <= t) {
      await b.run(`const L = liveCharacter; ${script[cursor][1]};`);
      cursor += 1;
    }
    await b.run(`liveCharacter.advance(${1 / FPS});`);
    const png = decodePng(await b.shot());
    frames.push(png.rgb);
  }
  b.close();
  const gif = encodeGif(frames, W, H, 100 / FPS);
  writeFileSync(join(root, 'docs/demo.gif'), gif);
  console.log(`docs/demo.gif ${frames.length}프레임 ${(gif.length / 1048576).toFixed(2)}MB`);
} else if (mode === 'nogl') {
  const b = await launch(640, 400, 1, ['--disable-gpu', '--disable-3d-apis']);
  await b.open('');
  const info = await b.run("const n = document.getElementById('nogl'); return { shown: !n.hidden, text: n.textContent, api: typeof window.liveCharacter };");
  console.log(info);
  writeFileSync(join(tmpdir(), 'live-character-nogl.png'), await b.shot());
  b.close();
} else if (mode === 'check') {
  // 불러오는 주소가 모두 같은 출처인지, 콘솔 오류가 없는지, 움직임 줄이기 설정을 따르는지 본다.
  const b = await launch(1118, 628, 1);
  const urls = [];
  await b.send('Network.enable');
  b.onRequest((url) => urls.push(url));
  await b.open('');
  await sleep(1500);
  const origin = new URL(BASE).origin;
  const outside = urls.filter((u) => !u.startsWith(origin) && !u.startsWith('data:'));
  const state = await b.run('const L = liveCharacter; return { calm: L.calm, running: L.running, motion: L.motion, zoom: L.zoom, quality: L.quality };');
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await b.open('');
  const calm = await b.run('return liveCharacter.calm;');
  console.log({ requests: urls.length, outside, errors: b.errors, state, calmWhenReduced: calm });
  b.close();
} else {
  console.log('사용: node tools/capture.mjs shots | gif | nogl | check');
}

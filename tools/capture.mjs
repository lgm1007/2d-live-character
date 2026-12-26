// README 에 넣을 화면과 시연 gif 를 헤드리스 크롬으로 찍는다. 외부 패키지 없이 Node 22 의 WebSocket 과 zlib 만 쓴다.
// 사용: (다른 터미널에서, 저장소 폴더에서) python3 -m http.server 4356 --bind 127.0.0.1
//       node tools/capture.mjs shots   → docs/screenshots/*.jpg
//       node tools/capture.mjs gif     → docs/demo.gif
//       node tools/capture.mjs nogl    → WebGL 을 끈 크롬에서 안내문과 정지 그림이 보이는지 확인
//       node tools/capture.mjs check   → 불러오는 주소, 콘솔 오류, 움직임 줄이기 설정, 원화와의 대조
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { ORIGIN, launch, sleep } from './chrome.mjs';

const root = new URL('..', import.meta.url).pathname;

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
  const b = await launch(560, 628, 1);
  const save = async (name) => writeFileSync(join(dir, `${name}.jpg`), await b.shot('jpeg'));

  await b.open('index.html?ui=0');
  await b.run(`${READY} L.advance(1.0);`);
  await save('rest');
  // 표정
  await b.size(440, 440);
  await b.open('index.html?ui=0&zoom=face');
  for (const f of ['normal', 'happy', 'surprised', 'sad', 'angry', 'blink']) {
    await b.run(`${READY} L.setFace('${f}'); L.advance(1.2);`);
    await save(`face-${f}`);
  }
  // 모션: 가장 큰 동작이 나오는 때
  await b.size(440, 500);
  const motions = { shake: 0.75, nod: 0.5, tilt: 1.1, jump: 0.4, surprised: 0.3, sad: 1.4, angry: 1.2, wink: 0.8, sway: 1.2, bow: 1.2 };
  for (const [id, t] of Object.entries(motions)) {
    await b.open('index.html?ui=0');
    await b.run(`${READY} L.advance(0.5); L.play('${id}'); L.advance(${t});`);
    await save(`motion-${id}`);
  }
  // 포인터를 따라 보기
  await b.open('index.html?ui=0');
  for (const [name, x, y] of [['look-left', -1, 0.5], ['look-right', 1, -0.4]]) {
    await b.run(`${READY} L.look(${x}, ${y}); L.advance(1.6);`);
    await save(name);
  }
  // 화면 구성
  for (const [name, w, h, s] of [['layout-wide', 1118, 628, 1], ['layout-tall', 375, 812, 2], ['layout-card', 328, 328, 2], ['layout-small', 333, 186, 2]]) {
    await b.size(w, h, s);
    await b.open('index.html');
    await b.run(`${READY} L.advance(1.0);`);
    await save(name);
  }
  // 소년: 가만히 있을 때와 표정
  await b.size(560, 628, 1);
  await b.open('index.html?ui=0&char=boy');
  await b.run(`${READY} L.advance(1.0);`);
  await save('boy-rest');
  await b.size(440, 440);
  await b.open('index.html?ui=0&zoom=face&char=boy');
  for (const f of ['normal', 'happy', 'surprised', 'sad', 'angry', 'blink']) {
    await b.run(`${READY} L.setFace('${f}'); L.advance(1.2);`);
    await save(`boy-face-${f}`);
  }
  // 레이어
  await b.size(2470, 2170, 0.5);
  await b.open('tools/cut.html?show=body,under,face,eyeL,eyeR,shutL,shutR,hair,browL,browR,bow,orn');
  await save('layers');
  if (b.errors.length) console.log('콘솔 오류:', b.errors);
  b.close();
  console.log('docs/screenshots 에 저장했습니다');
} else if (mode === 'gif') {
  const W = 280;
  const H = 308;
  const FPS = 10;
  const b = await launch(W, H, 1);
  await b.open('index.html?ui=0');
  await b.run(`${READY} L.blink(true); L.advance(0.5);`);
  // [시작 시각, 실행할 코드]
  const script = [
    [0.0, 'L.look(-0.9, 0.4)'],
    [1.0, 'L.look(0.9, 0.5)'],
    [2.0, 'L.look(0.3, -0.8)'],
    [2.8, 'L.look(0, 0)'],
    [3.3, "L.play('shake')"],
    [5.3, "L.play('tilt')"],
    [7.7, "L.play('jump')"],
    [9.4, "L.play('wink')"],
    [11.3, "L.setFace('surprised')"],
    [12.3, "L.setFace('sad')"],
    [13.3, "L.setFace('normal'); L.play('bow')"],
  ];
  const total = 15.5;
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
  const gif = encodeGif(frames, W, H, Math.round(100 / FPS));
  writeFileSync(join(root, 'docs/demo.gif'), gif);
  console.log(`docs/demo.gif ${frames.length}프레임 ${(gif.length / 1048576).toFixed(2)}MB`);
} else if (mode === 'nogl') {
  const b = await launch(640, 400, 1, ['--disable-gpu', '--disable-3d-apis']);
  await b.open('index.html');
  await sleep(800);
  const info = await b.run("const n = document.getElementById('nogl'); const c = document.getElementById('canvas'); const d = c.getContext('2d') ? c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data : [0, 0, 0, 0]; return { shown: !n.hidden, text: n.textContent, stillDrawn: d[3] > 0 };");
  console.log(info);
  writeFileSync(join(tmpdir(), 'live-character-nogl.png'), await b.shot());
  b.close();
} else if (mode === 'check') {
  // 불러오는 주소가 모두 같은 출처인지, 콘솔 오류가 없는지, 움직임 줄이기 설정을 따르는지 본다.
  const b = await launch(1118, 628, 1);
  const urls = [];
  await b.send('Network.enable');
  b.onRequest((url) => urls.push(url));
  await b.open('index.html');
  await sleep(1500);
  const origin = new URL(ORIGIN).origin;
  const outside = urls.filter((u) => !u.startsWith(origin) && !u.startsWith('data:'));
  const state = await b.run('const L = liveCharacter; return { calm: L.calm, running: L.running, motion: L.motion, zoom: L.zoom, mesh: L.mesh };');
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await b.open('index.html');
  const calm = await b.run('return liveCharacter.calm;');
  await b.send('Emulation.setEmulatedMedia', { features: [] });
  await b.size(1350, 556, 1);
  await b.open('tools/identity.html');
  const identity = JSON.parse(await b.run('return JSON.stringify(window.result)'));
  // 다른 캐릭터로 바꿔도 오류 없이 그려지는지, 그 캐릭터도 원화와 같은지 본다.
  await b.open('index.html');
  const switched = await b.run('const L = liveCharacter; const ok = await L.setCharacter("boy"); return { ok, character: L.character, mesh: L.mesh, characters: L.characters.map((c) => c.id) };');
  await b.open('tools/identity.html?char=boy');
  const identityBoy = JSON.parse(await b.run('return JSON.stringify(window.result)'));
  console.log({ requests: urls.length, outside, errors: b.errors, state, calmWhenReduced: calm, identity, switched, identityBoy });
  b.close();
} else {
  console.log('사용: node tools/capture.mjs shots | gif | nogl | check');
}

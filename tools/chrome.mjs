// 헤드리스 크롬을 띄워 페이지를 열고 찍는 공통 코드. 외부 패키지 없이 Node 22 의 WebSocket 만 쓴다.
// 먼저 저장소 폴더에서 정적 서버를 띄운다: python3 -m http.server 4356 --bind 127.0.0.1
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ORIGIN = process.env.ORIGIN ?? 'http://127.0.0.1:4356/';
// 앞서 띄운 크롬이 아직 닫히는 중이어도 겹치지 않게 실행할 때마다 포트를 달리한다.
const PORT = 9300 + Math.floor(Math.random() * 600);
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
    async open(path = 'index.html') {
      loaded = false;
      await send('Page.navigate', { url: ORIGIN + path });
      // 새 문서가 다 뜨고 준비될 때까지 기다린다.
      for (let i = 0; i < 60; i += 1) {
        await sleep(200);
        if (!loaded) continue;
        try {
          const r = await send('Runtime.evaluate', { expression: "document.title === 'ready' || document.documentElement.dataset.ready === '1'", returnByValue: true });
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

export { launch, sleep, ORIGIN };

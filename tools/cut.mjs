// 전신 원화(art/<캐릭터>/full-body.png)에서 레이어를 잘라 src/art/<캐릭터>/*.png 로 쓴다.
// 사용: python3 -m http.server 4356 --bind 127.0.0.1  (저장소 폴더에서)  →  node tools/cut.mjs girl   또는   node tools/cut.mjs boy
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './chrome.mjs';

const id = process.argv[2] ?? 'girl';
const out = new URL(`../src/art/${id}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const b = await launch(900, 600, 1);
await b.open(`tools/cut.html?char=${id}`);
const layers = JSON.parse(await b.run('return JSON.stringify(window.layers)'));
for (const [name, url] of Object.entries(layers)) {
  const png = Buffer.from(url.split(',')[1], 'base64');
  writeFileSync(out + name + '.png', png);
  console.log(name + '.png', png.length);
}
console.log(await b.run('return JSON.stringify(window.result.stats)'));
if (b.errors.length) console.log('errors', b.errors);
b.close();

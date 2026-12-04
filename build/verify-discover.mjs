import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === 'page');
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  }
});
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const activePage = () => evaluate(`Array.from(document.querySelectorAll('.main-content')).filter(e => !e.hidden).map(e => e.dataset.page).join(',')`);

for (let attempt = 0; attempt < 8; attempt += 1) {
  if ((await activePage()) === 'browse') break;
  await evaluate(`(document.querySelector('button[aria-label="返回发现短剧"]') || document.querySelector('button[aria-label="发现片库"]'))?.click()`);
  await wait(900);
}
await wait(1500);

const state = await evaluate(`JSON.stringify((() => {
  const active = Array.from(document.querySelectorAll('.main-content')).find(e => !e.hidden);
  const cards = Array.from(active?.querySelectorAll('.hg-poster-card') || []);
  const mini = document.querySelector('#mini-continue-btn');
  const hero = active?.querySelector('.hg-hero');
  return {
    page: active?.dataset.page,
    posters: cards.length,
    mini: mini ? { w: Math.round(mini.getBoundingClientRect().width), h: Math.round(mini.getBoundingClientRect().height), thumb: !!mini.querySelector('.sidebar-mini-continue-thumb'), info: !!mini.querySelector('.sidebar-mini-continue-info') } : null,
    hero: hero ? { w: Math.round(hero.getBoundingClientRect().width), h: Math.round(hero.getBoundingClientRect().height) } : null,
    fonts: active ? getComputedStyle(active).fontFamily : null,
    infoBlur: cards[0] ? getComputedStyle(cards[0].querySelector('.hg-poster-info')).backdropFilter : null,
  };
})())`);
console.log(state);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/discover-final-5.png', Buffer.from(shot.data, 'base64'));
console.log('SHOT build/discover-final-5.png');
ws.close();

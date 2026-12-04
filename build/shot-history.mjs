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

await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await wait(3500);
for (let attempt = 0; attempt < 10; attempt += 1) {
  if ((await activePage()) === 'history') break;
  const opened = await evaluate(`(() => {
    const back = document.querySelector('button[aria-label="返回发现短剧"]');
    if (back) { back.click(); return 'back'; }
    const nav = document.querySelector('button[aria-label="追剧与历史"]');
    if (nav) { nav.click(); return 'nav'; }
    return 'none';
  })()`);
  if (opened === 'none') break;
  await wait(1000);
}
await wait(2200);

const state = await evaluate(`JSON.stringify((() => {
  const active = Array.from(document.querySelectorAll('.main-content')).find(e => !e.hidden);
  const hero = active?.querySelector('.wh-page > section:first-child > div:first-child');
  const recent = active?.querySelectorAll('button[class*="w-[84px]"]');
  const cards = active?.querySelectorAll('.wh-poster-card');
  const rows = active?.querySelectorAll('.wh-history-row');
  const tabs = active?.querySelectorAll('[role="tab"]');
  return {
    page: active?.dataset.page,
    hero: hero ? { w: Math.round(hero.getBoundingClientRect().width), h: Math.round(hero.getBoundingClientRect().height) } : null,
    recent: recent ? recent.length : 0,
    cards: cards ? cards.length : 0,
    rows: rows ? rows.length : 0,
    tabs: tabs ? Array.from(tabs).map(b => b.textContent.trim()) : [],
    title: active?.querySelector('#history-title')?.textContent || '',
  };
})())`);
console.log(state);
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/history-page.png', Buffer.from(shot.data, 'base64'));
console.log('SHOT build/history-page.png');
ws.close();

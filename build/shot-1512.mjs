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
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};

await send('Emulation.setDeviceMetricsOverride', { width: 1512, height: 850, deviceScaleFactor: 1, mobile: false });
await new Promise(r => setTimeout(r, 700));

const metrics = await evaluate(`JSON.stringify((() => {
  const active = Array.from(document.querySelectorAll('.main-content')).find(e => !e.hidden);
  const q = (s) => active?.querySelector(s);
  const box = (s) => { const el = q(s); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const hero = box('.hg-hero');
  const side = box('.hg-bento-side');
  const rail = box('.hg-bento-rail');
  const card = box('.hg-poster-card');
  return {
    viewport: [innerWidth, innerHeight],
    discoverInner: box('.hg-discover-inner'),
    bento: box('.hg-bento'),
    side, hero, rail,
    filters: box('.hg-filters'),
    library: box('.hg-library'),
    firstCard: card,
    grid: box('.hg-poster-grid'),
    columns: getComputedStyle(q('.hg-poster-grid')).gridTemplateColumns,
    gap: getComputedStyle(q('.hg-poster-grid')).gap,
  };
})())`);
console.log(metrics);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/discover-1512.png', Buffer.from(shot.data, 'base64'));
await send('Emulation.clearDeviceMetricsOverride');
console.log('SHOT build/discover-1512.png');
ws.close();

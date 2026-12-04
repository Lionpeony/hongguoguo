import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9225;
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

await evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent.includes('观看历史'))?.click()`);
await wait(900);
const state = await evaluate(`JSON.stringify((() => {
  const active = Array.from(document.querySelectorAll('.main-content')).find(e => !e.hidden);
  return {
    page: active?.dataset.page,
    rows: active?.querySelectorAll('.wh-history-row').length || 0,
    groups: Array.from(active?.querySelectorAll('#view-history h2') || []).map(h => h.textContent.trim()),
    tab: Array.from(active?.querySelectorAll('[role="tab"]') || []).map(b => ({ text: b.textContent.trim(), selected: b.getAttribute('aria-selected') })),
  };
})())`);
console.log(state);
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/history-tab.png', Buffer.from(shot.data, 'base64'));
console.log('SHOT build/history-tab.png');
ws.close();

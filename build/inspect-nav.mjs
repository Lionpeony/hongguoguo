import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === 'page');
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
  if (r.exceptionDetails) return { error: r.exceptionDetails };
  return r.result.value;
};

console.log(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('button, a')).map(el => ({ tag: el.tagName, label: el.getAttribute('aria-label'), title: el.getAttribute('title'), text: (el.textContent || '').trim().slice(0, 24), cls: el.className && String(el.className).slice(0, 80) })).filter(x => x.label || x.title || /发现|片库|推荐/.test(x.text)))`));
console.log('PAGE', await evaluate(`Array.from(document.querySelectorAll('.main-content')).filter(e => !e.hidden).map(e => e.dataset.page).join(',')`));
ws.close();

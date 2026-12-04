import fs from 'node:fs';

const targets = await (await fetch('http://127.0.0.1:9225/json')).json();
const page = targets.find(target => target.type === 'page');
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener('message', event => {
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
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = expression => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

await evaluate(`document.querySelector('button[aria-label="发现片库"]')?.click()`);
await wait(1600);
await evaluate(`document.querySelector('#view-all-btn')?.click()`);
await wait(900);
const state = await evaluate(`JSON.stringify({ page: Array.from(document.querySelectorAll('.main-content')).find(e => !e.hidden)?.dataset.page, modal: document.querySelector('#all-library-modal')?.getBoundingClientRect().height, title: document.querySelector('#all-library-modal h2')?.textContent })`);
console.log(state.result.value);
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('build/discover-modal-2.png', Buffer.from(shot.data, 'base64'));
console.log('SHOT build/discover-modal-2.png');
ws.close();

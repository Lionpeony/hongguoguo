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

const expression = process.argv[2] === '--click' ? null : process.argv[2] || 'document.body.innerText.slice(0,2000)';
if (process.argv[2] === '--click') {
  const x = Number(process.argv[3]);
  const y = Number(process.argv[4]);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  console.log('CLICK', x, y);
} else if (process.argv[2] === '--move') {
  const x = Number(process.argv[3]);
  const y = Number(process.argv[4]);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  console.log('MOVE', x, y);
} else {
  const evaluate = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (evaluate.exceptionDetails) console.error(JSON.stringify(evaluate.exceptionDetails));
  else console.log(JSON.stringify(evaluate.result?.value, null, 2));
}
if (process.argv[3] === '--shot') {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(process.argv[4] || 'build/cdp.png', Buffer.from(shot.data, 'base64'));
  console.log('SHOT', process.argv[4] || 'build/cdp.png');
}
ws.close();

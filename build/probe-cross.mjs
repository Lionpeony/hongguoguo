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
  if (r.exceptionDetails) return { error: JSON.stringify(r.exceptionDetails) };
  return r.result.value;
};

console.log(await evaluate(`(async () => {
  const base = { source: 'hongguo', catalogChannel: 'app', catalogScope: 'browse', page: 1 };
  const out = {};
  for (const slug of ['cate_9281', 'cate_5876']) {
    for (const c of ['real-drama', 'comic-drama', 'ai-drama']) {
      const r = await window.electronAPI.browseList({ ...base, category: c, genre: slug });
      out[slug + '|' + c] = { ok: r?.success, n: r?.results?.length, total: r?.total, pages: r?.totalPages, err: r?.error };
    }
  }
  const hot = await window.electronAPI.browseList({ ...base, category: 'hot-drama' });
  out.hot = { ok: hot?.success, n: hot?.results?.length, total: hot?.total, pages: hot?.totalPages, hasMore: hot?.hasMore };
  return JSON.stringify(out);
})()`));
ws.close();

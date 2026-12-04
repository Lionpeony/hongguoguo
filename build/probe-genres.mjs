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

const expr = `(async () => {
  const out = {};
  const base = { source: 'hongguo', catalogChannel: 'app', catalogScope: 'browse', page: 1 };
  const real = await window.electronAPI.browseList({ ...base, category: 'real-drama' });
  out.realTotal = real?.total;
  out.genres = (real?.genres || []).map(g => ({ id: g.id || g.selector_item_id, name: g.name || g.show_name }));
  out.cats = {};
  for (const c of ['real-drama', 'comic-drama', 'ai-drama']) {
    const r = await window.electronAPI.browseList({ ...base, category: c });
    out.cats[c] = { ok: r?.success, count: r?.results?.length, total: r?.total, genres: (r?.genres || []).map(g => (g.id || g.selector_item_id) + ':' + (g.name || g.show_name)) };
  }
  const slug = out.cats['comic-drama']?.genres?.[0]?.split(':')[0];
  out.slug = slug;
  if (slug) {
    for (const c of ['real-drama', 'ai-drama']) {
      const r = await window.electronAPI.browseList({ ...base, category: c, genre: slug });
      out['x_' + c] = { ok: r?.success, count: r?.results?.length, total: r?.total, error: r?.error };
    }
  }
  const hot = await window.electronAPI.browseList({ ...base, category: 'hot-drama' });
  out.hot = { ok: hot?.success, count: hot?.results?.length, total: hot?.total, totalPages: hot?.totalPages, error: hot?.error };
  return JSON.stringify(out);
})()`;
console.log(await evaluate(expr));
ws.close();

import assert from 'node:assert/strict';
import test from 'node:test';

const KEY = 'hongguo:account-sync:v1';

function makeStorage(seed) {
  const map = new Map(seed ? Object.entries(seed) : []);
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}

async function loadModule(seed, electronAPI) {
  globalThis.window = { localStorage: makeStorage(seed), electronAPI };
  const mod = await import(`./account-sync.js?case=${Math.random()}`);
  return { mod, storage: globalThis.window.localStorage };
}

test('首次启动无缓存：同步并写入本地缓存', async () => {
  const calls = [];
  const electronAPI = {
    getAccountStatus: async () => ({ success: true, signedIn: true }),
    getAccountHistory: async options => { calls.push(options); return { success: true, signedIn: true, results: [{ series_id: '1' }] }; },
    getAccountFavorites: async options => { calls.push(options); return { success: true, signedIn: true, results: [{ series_id: '2' }] }; },
  };
  const { mod, storage } = await loadModule(null, electronAPI);
  const snap = await mod.startAccountSync();
  assert.equal(snap.status, 'done');
  assert.deepEqual(snap.history, [{ series_id: '1' }]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(options => options.refresh === true), '同步必须强制刷新云端');
  const saved = JSON.parse(storage.getItem(KEY));
  assert.ok(saved.lastSyncedAt > 0);
  assert.deepEqual(saved.favorites, [{ series_id: '2' }]);
});

test('24 小时内且已有数据：同账号启动同步跳过请求', async () => {
  let requested = 0;
  const electronAPI = {
    getAccountStatus: async () => ({ success: true, signedIn: true, account: { id: 'u1' } }),
    getAccountHistory: async () => { requested++; return { success: true, results: [] }; },
    getAccountFavorites: async () => { requested++; return { success: true, results: [] }; },
  };
  const seed = { [KEY]: JSON.stringify({ version: 1, lastSyncedAt: Date.now(), accountId: 'u1', history: [{ series_id: '1' }], favorites: [] }) };
  const { mod } = await loadModule(seed, electronAPI);
  const snap = await mod.startAccountSync();
  assert.equal(snap.status, 'idle');
  assert.equal(requested, 0, '新鲜缓存不应触发同步请求');
});

test('切换账号后不误用上一位账号的缓存', async () => {
  let requested = 0;
  const electronAPI = {
    getAccountStatus: async () => ({ success: true, signedIn: true, account: { id: 'u2' } }),
    getAccountHistory: async () => { requested++; return { success: true, signedIn: true, results: [{ series_id: 'u2-1' }] }; },
    getAccountFavorites: async () => { requested++; return { success: true, signedIn: true, results: [] }; },
  };
  const seed = { [KEY]: JSON.stringify({ version: 1, lastSyncedAt: Date.now(), accountId: 'u1', history: [{ series_id: 'u1-1' }], favorites: [] }) };
  const { mod } = await loadModule(seed, electronAPI);
  const snap = await mod.startAccountSync();
  assert.ok(requested > 0, '账号不一致必须重新同步');
  assert.deepEqual(snap.history, [{ series_id: 'u2-1' }]);
});

test('同步失败：标记错误并保留本地旧数据', async () => {
  const seed = { [KEY]: JSON.stringify({ version: 1, lastSyncedAt: 1, history: [{ series_id: 'old' }], favorites: [] }) };
  const electronAPI = {
    getAccountStatus: async () => ({ success: true, signedIn: true }),
    getAccountHistory: async () => ({ success: false, error: '网络错误' }),
    getAccountFavorites: async () => ({ success: true, results: [] }),
  };
  const { mod } = await loadModule(seed, electronAPI);
  const snap = await mod.startAccountSync({ force: true });
  assert.equal(snap.status, 'error');
  assert.match(snap.error, /网络错误/);
  assert.deepEqual(snap.history, [{ series_id: 'old' }], '失败不得清空旧数据');
});

test('并发触发只执行一次同步', async () => {
  let historyCalls = 0;
  const electronAPI = {
    getAccountStatus: async () => ({ success: true, signedIn: true }),
    getAccountHistory: async () => { historyCalls++; return { success: true, results: [] }; },
    getAccountFavorites: async () => ({ success: true, results: [] }),
  };
  const { mod } = await loadModule(null, electronAPI);
  const [first, second] = await Promise.all([mod.startAccountSync(), mod.startAccountSync()]);
  assert.equal(historyCalls, 1);
  assert.equal(first, second);
});

test('未登录时不请求同步接口', async () => {
  let requested = 0;
  const electronAPI = {
    getAccountStatus: async () => ({ success: true, signedIn: false }),
    getAccountHistory: async () => { requested++; return { success: true, results: [] }; },
    getAccountFavorites: async () => { requested++; return { success: true, results: [] }; },
  };
  const { mod } = await loadModule(null, electronAPI);
  const snap = await mod.startAccountSync();
  assert.equal(snap.status, 'signed-out');
  assert.equal(requested, 0);
});

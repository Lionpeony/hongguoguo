// 应用启动时的账号数据同步：一次同步、24h 内复用本地缓存，失败保留旧数据。
// 只缓存剧单（观看记录/收藏），不涉及登录凭据。
const STORAGE_KEY = 'hongguo:account-sync:v1';
const MAX_AGE = 24 * 60 * 60 * 1000;

function readCache() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    return {
      lastSyncedAt: Number(value.lastSyncedAt) || 0,
      history: Array.isArray(value.history) ? value.history : [],
      favorites: Array.isArray(value.favorites) ? value.favorites : [],
      accountId: String(value.accountId || ''),
    };
  } catch {
    return null;
  }
}

function writeCache(state) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      lastSyncedAt: Number(state.lastSyncedAt) || 0,
      history: Array.isArray(state.history) ? state.history : [],
      favorites: Array.isArray(state.favorites) ? state.favorites : [],
      accountId: String(state.accountId || ''),
    }));
  } catch {
    /* 缓存写入失败不影响本次同步结果 */
  }
}

const cached = readCache();
let snapshot = {
  status: 'idle',
  lastSyncedAt: cached?.lastSyncedAt || 0,
  history: cached?.history || [],
  favorites: cached?.favorites || [],
  accountId: cached?.accountId || '',
  error: '',
};
const listeners = new Set();
let running = null;

function emit(patch) {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) {
    try { listener(); } catch { /* 单个订阅者异常不应中断其它订阅 */ }
  }
}

export function getAccountSync() {
  return snapshot;
}

export function subscribeAccountSync(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function hasFreshAccountCache(state = snapshot) {
  const count = (state.history?.length || 0) + (state.favorites?.length || 0);
  return count > 0 && state.lastSyncedAt > 0 && Date.now() - state.lastSyncedAt < MAX_AGE;
}

// 收藏变更后调用：让下一次同步重新拉取云端数据，而不是复用旧缓存。
export function invalidateAccountSync() {
  if (!snapshot.lastSyncedAt) return;
  emit({ lastSyncedAt: 0 });
  writeCache(snapshot);
}

export function startAccountSync({ force = false } = {}) {
  if (running) return running;
  running = (async () => {
    try {
      if (typeof window.electronAPI?.getAccountStatus !== 'function'
        || typeof window.electronAPI?.getAccountHistory !== 'function'
        || typeof window.electronAPI?.getAccountFavorites !== 'function') return snapshot;
      const status = await window.electronAPI?.getAccountStatus?.();
      if (!status?.success) throw new Error(status?.error || '账号状态读取失败');
      if (!status.signedIn) {
        emit({ status: 'signed-out', error: '' });
        return snapshot;
      }
      const accountId = String(status.account?.id || '');
      // 仅当缓存属于当前账号时才复用，避免切换账号后误用上一位账号的数据。
      if (!force && hasFreshAccountCache() && accountId && snapshot.accountId === accountId) {
        emit({ status: 'idle', error: '' });
        return snapshot;
      }
      emit({ status: 'loading', error: '' });
      const [historyResult, favoritesResult] = await Promise.all([
        window.electronAPI?.getAccountHistory?.({ refresh: true }),
        window.electronAPI?.getAccountFavorites?.({ refresh: true }),
      ]);
      if (!historyResult?.success) throw new Error(historyResult?.error || '观看记录同步失败');
      if (!favoritesResult?.success) throw new Error(favoritesResult?.error || '收藏同步失败');
      emit({
        status: 'done',
        lastSyncedAt: Date.now(),
        history: historyResult.signedIn ? historyResult.results || [] : [],
        favorites: favoritesResult.signedIn ? favoritesResult.results || [] : [],
        accountId,
        error: '',
      });
      writeCache(snapshot);
      return snapshot;
    } catch (error) {
      // 失败时保留 snapshot 中已有的 history/favorites，仅标记错误供界面提示。
      emit({ status: 'error', error: String(error?.message || '账号数据同步失败') });
      return snapshot;
    } finally {
      running = null;
    }
  })();
  return running;
}

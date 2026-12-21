// 切页高频读取类 IPC 的短期缓存与并发合并。
//
// 页面切换时多个常驻/新挂载组件会同时请求同一份账号数据（收藏、观看记录、预约、消息等），
// 而 Rust 侧 AccountService 为串行锁，云端解析在慢网络或调试构建下单个请求可能要数秒：
// - 同一时刻的重复请求合并为一次（in-flight dedupe）；
// - 短时间内重复读取直接返回缓存；
// - 带 refresh:true 的显式刷新绕过缓存并回填；
// - 收到 account-updated 事件（登录态/收藏/预约等变更）立即失效。

const ACCOUNT_TTL_MS = 45_000;
const CACHEABLE = new Map([
  ['getAccountStatus', ACCOUNT_TTL_MS],
  ['getAccountLoginRegions', ACCOUNT_TTL_MS],
  ['getAccountHistory', ACCOUNT_TTL_MS],
  ['getAccountFavorites', ACCOUNT_TTL_MS],
  ['getAccountLikes', ACCOUNT_TTL_MS],
  ['getAccountReservations', ACCOUNT_TTL_MS],
  ['getAccountMessageUnread', ACCOUNT_TTL_MS],
  ['getAccountMessages', ACCOUNT_TTL_MS],
  ['getNewReleases', 60_000],
  ['getSeriesList', 8_000],
]);

const cache = new Map();
const inflight = new Map();
let accountEpoch = 0;

function normalizeArg(arg) {
  if (arg && typeof arg === 'object' && !Array.isArray(arg)) {
    const rest = {};
    for (const [key, value] of Object.entries(arg)) {
      if (key === 'refresh' || key === 'forceRefresh' || key === '__refresh') continue;
      rest[key] = value;
    }
    return Object.keys(rest).length ? rest : undefined;
  }
  return arg;
}

function cacheKey(method, args) {
  const normalized = args.map(normalizeArg).filter(arg => arg !== undefined);
  return `${method}:${JSON.stringify(normalized)}`;
}

function wantsRefresh(method, args) {
  const first = args[0];
  if (!first || typeof first !== 'object') return false;
  if (first.refresh === true || first.__refresh === true) return true;
  return method === 'getNewReleases' && first.forceRefresh === true;
}

// `__refresh` 只用于让前端缓存失效，不传给 Rust 命令（部分命令的 options 会切换 API 路径）。
function stripFrontendFlags(args) {
  return args.map(arg => {
    if (!arg || typeof arg !== 'object' || Array.isArray(arg) || !Object.prototype.hasOwnProperty.call(arg, '__refresh')) return arg;
    const { __refresh, ...rest } = arg;
    return Object.keys(rest).length ? rest : undefined;
  });
}

function isFresh(entry, ttl) {
  return entry && Date.now() - entry.at < ttl;
}

function clearAccountCache() {
  accountEpoch += 1;
  for (const key of [...cache.keys()]) {
    if (key.startsWith('getAccount')) cache.delete(key);
  }
  // 同时丢弃账号类 in-flight 合并项：事件之后的新调用不应再搭上旧凭据/旧收藏的在途请求。
  for (const key of [...inflight.keys()]) {
    if (key.startsWith('getAccount')) inflight.delete(key);
  }
}

let installed = false;
export function installIpcCache() {
  if (installed) return;
  const api = typeof window !== 'undefined' ? window.electronAPI : null;
  if (!api) return;
  installed = true;
  for (const [method, ttl] of CACHEABLE) {
    const original = api[method];
    if (typeof original !== 'function') continue;
    api[method] = function cachedInvoke(...args) {
      const refresh = wantsRefresh(method, args);
      const key = cacheKey(method, args);
      const entry = cache.get(key);
      if (!refresh && isFresh(entry, ttl)) return Promise.resolve(entry.value);
      if (!refresh && inflight.has(key)) return inflight.get(key);
      const epoch = method.startsWith('getAccount') ? accountEpoch : 0;
      const pending = Promise.resolve()
        .then(() => original.apply(api, stripFrontendFlags(args)))
        .then(value => {
          const validEpoch = method.startsWith('getAccount') ? epoch === accountEpoch : true;
          if (value && value.success !== false && validEpoch) cache.set(key, { at: Date.now(), value });
          return value;
        })
        .finally(() => {
          if (inflight.get(key) === pending) inflight.delete(key);
        });
      inflight.set(key, pending);
      return pending;
    };
  }
  try {
    api.onAccountUpdated?.(() => { clearAccountCache(); });
  } catch { /* 事件桥不可用时仅依赖 TTL 失效 */ }
}

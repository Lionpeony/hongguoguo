// 统一播放状态机、切集导航解析与在线准备预算（供 RecommendFeed 与 Player 共用）。

export const PLAYBACK_STATUS = Object.freeze({
  IDLE: 'idle',
  PREPARING: 'preparing',
  READY: 'ready',
  ERROR: 'error',
});

export const PLAYBACK_BUDGET_MS = Object.freeze({
  PREFETCH: 25000,
  INTERACTIVE: 50000,
  BUFFERING_DEBOUNCE: 450,
  SWITCH_RETRY_DELAY: 600,
});

export function createPlaybackState(overrides = {}) {
  return {
    status: PLAYBACK_STATUS.IDLE,
    error: '',
    errorCode: '',
    ...overrides,
  };
}

export function playbackReducer(state, action) {
  switch (action?.type) {
    case 'PREPARE':
      return { status: PLAYBACK_STATUS.PREPARING, error: '', errorCode: '' };
    case 'READY':
      return { status: PLAYBACK_STATUS.READY, error: '', errorCode: '' };
    case 'ERROR':
      return {
        status: PLAYBACK_STATUS.ERROR,
        error: String(action.error || '暂时无法播放本集'),
        errorCode: String(action.errorCode || ''),
      };
    case 'RESET':
      return createPlaybackState();
    default:
      return state;
  }
}

export const rejectsPlaybackSource = (result) =>
  /^(?:DEVICE_REGISTRATION_FAILED|BUSINESS_REJECTED|SECURITY_BLOCKED)$/.test(result?.code || '')
  || (Array.isArray(result?.sources)
    && result.sources.some(
      (item) =>
        item?.source === 'app'
        && /^(?:DEVICE_REGISTRATION_FAILED|HTTP_(?:403|429)|BUSINESS_REJECTED|SECURITY_BLOCKED)$/.test(item?.code || ''),
    ));

// 同一集不同清晰度请求的是同一份完整 model，空响应无法通过降清晰度修复。
export const stopsQualityFallback = (result) =>
  result?.cancelled === true
  || result?.code === 'ERR_CANCELED'
  || rejectsPlaybackSource(result)
  || result?.code === 'EMPTY_RESPONSE'
  || result?.code === 'PREPARE_TIMEOUT'
  || (Array.isArray(result?.sources)
    && result.sources.some((item) => item?.source === 'app' && item?.code === 'EMPTY_RESPONSE'));

/**
 * 统一解析当前集、上一集、下一集、以及准备中/报错态的目标集与下一可播集。
 * 避免切集失败时顶栏仍停留在旧集号或跳过按钮指向错误分集。
 */
export function resolveEpisodeNavigation({
  episodes = [],
  currentEpisode = null,
  selectedVid = '',
  status = PLAYBACK_STATUS.IDLE,
  isPlayable = (ep) => Boolean(ep && ep.vid && ep.locked !== true),
} = {}) {
  const list = Array.isArray(episodes) ? episodes : [];
  const currentVid = String(currentEpisode?.vid || '');
  const currentPos = currentVid ? list.findIndex((ep) => String(ep?.vid || '') === currentVid) : -1;
  const nextEpisode = currentPos >= 0 ? (list.slice(currentPos + 1).find(isPlayable) || null) : null;
  const prevEpisode = currentPos > 0 ? ([...list.slice(0, currentPos)].reverse().find(isPlayable) || null) : null;

  const isPendingOrError = status === PLAYBACK_STATUS.ERROR || status === PLAYBACK_STATUS.PREPARING;
  const targetVid = String(selectedVid || '');
  const pendingOrErrorEpisode = isPendingOrError && targetVid
    ? (list.find((ep) => String(ep?.vid || '') === targetVid) || null)
    : null;
  const headerEpisode = pendingOrErrorEpisode || currentEpisode || null;

  const errorAnchorPos = pendingOrErrorEpisode
    ? list.findIndex((ep) => String(ep?.vid || '') === String(pendingOrErrorEpisode.vid))
    : currentPos;
  const errorNextEpisode = errorAnchorPos >= 0 ? (list.slice(errorAnchorPos + 1).find(isPlayable) || null) : null;

  return {
    currentPos,
    nextEpisode,
    prevEpisode,
    pendingOrErrorEpisode,
    headerEpisode,
    errorNextEpisode,
  };
}

/**
 * 统一解析报错卡片的“继续下一项”按钮语义。
 */
export function resolveErrorAction({ theaterMode = false, errorNextEpisode = null, hasNextItem = false } = {}) {
  if (theaterMode) {
    return {
      kind: 'next-episode',
      label: '下一集',
      disabled: !errorNextEpisode,
      targetVid: errorNextEpisode ? String(errorNextEpisode.vid) : '',
    };
  }
  return {
    kind: 'next-item',
    label: '下一条',
    disabled: !hasNextItem,
    targetVid: '',
  };
}

/**
 * 带超时与 AbortSignal 兜底的在线片源准备调用；失败/超时/取消时显式释放主进程会话。
 */
export async function prepareOnlineWithBudget(
  payload,
  timeoutMs,
  {
    signal = null,
    prepareFn = (p) => window.electronAPI.prepareOnlinePlay(p),
    releaseFn = (p) => window.electronAPI?.releaseOnlinePlay?.(p),
    timeoutMessage = '准备片源超时，请重试',
  } = {},
) {
  if (signal?.aborted) {
    const err = new Error('准备已取消');
    err.name = 'AbortError';
    throw err;
  }
  const budget = Number(timeoutMs) > 0 ? Number(timeoutMs) : PLAYBACK_BUDGET_MS.INTERACTIVE;
  let timer = null;
  let onAbort = null;
  const releaseSafe = () => {
    if (!payload?.requestId || typeof releaseFn !== 'function') return;
    try { Promise.resolve(releaseFn({ requestId: payload.requestId })).catch(() => {}); } catch {}
  };
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(timeoutMessage), { code: 'PREPARE_TIMEOUT' }));
    }, budget);
  });
  const abortPromise = signal
    ? new Promise((_, reject) => {
        onAbort = () => {
          releaseSafe();
          const err = new Error('准备已取消');
          err.name = 'AbortError';
          reject(err);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      })
    : null;
  const playPromise = Promise.resolve().then(() => prepareFn(payload));
  const racers = abortPromise ? [playPromise, timeoutPromise, abortPromise] : [playPromise, timeoutPromise];
  try {
    return await Promise.race(racers);
  } catch (error) {
    releaseSafe();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export function classifyPlaybackErrorHint(errorMessage = '', errorCode = '', sources = []) {
  const code = String(errorCode || '');
  const list = Array.isArray(sources) ? sources : [];
  if (code === 'PREPARE_TIMEOUT' || list.some((s) => s?.code === 'TIMEOUT')) {
    return { category: 'timeout', label: '连接超时' };
  }
  if (code === 'HTTP_444' || code === 'HTTP_429' || list.some((s) => ['HTTP_444', 'HTTP_429', 'ANONYMOUS_LIMITED', 'BUSINESS_REJECTED'].includes(s?.code))) {
    return { category: 'rate_limited', label: '接口限流' };
  }
  if (code === 'PUBLIC_ACCESS_LIMITED' || list.some((s) => s?.code === 'PUBLIC_ACCESS_LIMITED') || /官网公开片源不提供/.test(String(errorMessage))) {
    return { category: 'access_limited', label: '访问受限' };
  }
  if (code === 'EMPTY_RESPONSE' || list.some((s) => s?.code === 'EMPTY_RESPONSE')) {
    return { category: 'empty_response', label: '上游空响应' };
  }
  return { category: 'unknown', label: '播放异常' };
}

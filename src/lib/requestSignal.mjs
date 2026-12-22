// 统一请求取消、超时与错误分类工具（借鉴参考项目 hongguo-drama/src/native/request-signal.js）。

export function abortError(signal, fallbackMessage = '请求已取消') {
  const timeout = signal?.reason?.name === 'TimeoutError';
  const message = timeout
    ? (signal?.reason?.message || '请求超时，请重试')
    : fallbackMessage;
  return Object.assign(new Error(message), {
    code: timeout ? 'ETIMEDOUT' : 'ERR_CANCELED',
  });
}

export function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

export function boundedSignal(parent, timeoutMs, timeoutMessage = '请求超时，请重试') {
  const controller = new AbortController();
  const timeoutReason = () => Object.assign(new Error(timeoutMessage), { name: 'TimeoutError' });
  const onAbort = () => {
    controller.abort(parent?.reason?.name === 'TimeoutError' ? timeoutReason() : undefined);
  };
  let timer;
  if (parent?.aborted) {
    onAbort();
  } else {
    parent?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => controller.abort(timeoutReason()), timeoutMs);
    timer?.unref?.();
  }
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

export function withAbort(promise, signal) {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', handleAbort);
    const handleAbort = () => {
      cleanup();
      reject(abortError(signal));
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
    if (signal.aborted) handleAbort();
  });
}

export function withTimeout(promise, ms = 12000, message = '请求超时，请重试') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error(message), { code: 'ETIMEDOUT', name: 'TimeoutError' }));
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// 统一错误分类，供 UI 层区分限流、超时、网络断开、空响应与异常结构。
export function classifyRequestError(error) {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || error || '');
  if (code === 'ERR_CANCELED' || error?.name === 'AbortError') return 'CANCELED';
  if (code === 'ETIMEDOUT' || error?.name === 'TimeoutError' || /超时|timeout/i.test(msg)) return 'TIMEOUT';
  if (/444|429|限流|过于频繁|rate/i.test(msg)) return 'RATE_LIMITED';
  if (/ENOTFOUND|ECONN|网络异常|网络断开|offline|fetch failed/i.test(msg)) return 'NETWORK';
  if (/解析失败|异常数据|gzip|空响应|结构异常/i.test(msg)) return 'BAD_RESPONSE';
  return 'UNKNOWN';
}

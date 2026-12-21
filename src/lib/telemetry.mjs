// 播放/推荐本地指标：只写 localStorage 环形缓冲，不上报、不含个人信息。
// 目的：先拿到真实占比（首帧、失败、切条），再决定是否值得做成远端埋点。
const KEY = 'hongguo:playback-metrics:v1';
const MAX = 500;

export function track(event, payload = {}) {
  const entry = { t: Date.now(), event, ...payload };
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) || '[]');
    const list = Array.isArray(raw) ? raw : [];
    list.push(entry);
    if (list.length > MAX) list.splice(0, list.length - MAX);
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* 存储不可用时只打日志 */ }
  // [BootR] 前缀会被主进程转发到终端，开发期可直接观察
  try { if (import.meta.env?.DEV) console.log('[BootR] track', event, JSON.stringify(payload)); } catch { /* noop */ }
}

export function readMetrics() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export function trackPlayback(source, event, payload = {}) {
  track(`${source}:${event}`, payload);
}

export function clearMetrics() {
  try { window.localStorage.removeItem(KEY); } catch { /* noop */ }
}

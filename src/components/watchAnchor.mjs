// 推荐流 → 发现页的内容锚点：记住最近在推荐流里看的那一集，回到片库时置顶到「继续观看」。
const KEY = 'hg.recommend.lastWatched.v1';
const EVENT = 'hg:watch-anchor';
const FRESH_MS = 12 * 60 * 60 * 1000;

const parse = (raw) => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    const seriesId = value?.seriesId ? String(value.seriesId) : '';
    if (!seriesId) return null;
    return {
      seriesId,
      title: String(value.title || ''),
      cover: String(value.cover || ''),
      vidIndex: Number(value.vidIndex) || 1,
      total: Number(value.total) || 0,
      position: Math.max(0, Number(value.position) || 0),
      duration: Math.max(0, Number(value.duration) || 0),
      at: Number(value.at) || 0,
    };
  } catch { return null; }
};

export const readWatchAnchor = () => {
  try { return parse(window.localStorage.getItem(KEY)); } catch { return null; }
};

export const writeWatchAnchor = (record) => {
  if (!record?.seriesId) return null;
  const value = { ...record, seriesId: String(record.seriesId), at: Number(record.at) || Date.now() };
  try { window.localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* 存储不可用时只影响锚点 */ }
  try { window.dispatchEvent(new CustomEvent(EVENT, { detail: value })); } catch {}
  return value;
};

export const isFreshWatchAnchor = (record, now = Date.now()) => Boolean(
  record && record.seriesId && now - Number(record.at || 0) >= 0 && now - Number(record.at || 0) < FRESH_MS,
);

export const subscribeWatchAnchor = (fn) => {
  if (typeof window === 'undefined') return () => {};
  const handler = event => fn(event?.detail ?? readWatchAnchor());
  const onStorage = event => { if (event.key === KEY) fn(readWatchAnchor()); };
  window.addEventListener(EVENT, handler);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener('storage', onStorage);
  };
};

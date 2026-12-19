import { readJsonPreference, readStringPreference, writeJsonPreference } from '../../lib/preferences.mjs';
import { normalizePlaybackPrefs } from '../playback/playbackPrefs.mjs';

export const PREF_KEY = 'hongguo:playback-preferences';
export const SERIES_LOCK_KEY = 'hongguo:immersive-lock-series:v1';
export const QUALITY_KEY = 'hongguo:online-quality';
export const FIT_KEY = 'hongguo:feed-fit';
export const DISMISS_KEY = 'hongguo:recommend-dismissed:v1';
export const SEEN_KEY = 'hongguo:recommend-seen:v1';
export const EP_CACHE_KEY = 'hongguo:recommend-ep-cache:v1';
export const LIKE_KEY = 'hongguo:feed-liked:v1';

// 首页每滑一条都会记 seen / 分集快照，合并到内存后定时落盘，避免逐条同步写 localStorage。
const DEFERRED_WRITE_MS = 1000;
let epCacheMem = null;
let epWriteTimer = null;
let seenIdsCache = null;
let seenWriteTimer = null;

export const readJson = (key, fallback) => readJsonPreference(key, fallback);
export const writeJson = (key, value) => writeJsonPreference(key, value);

export const readEpCache = () => {
  if (!epCacheMem) {
    const saved = readJson(EP_CACHE_KEY, {});
    epCacheMem = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  }
  return epCacheMem;
};

export const writeEpCache = (seriesId, ep, contentType = '') => {
  const id = String(seriesId || '').trim();
  if (!id || !ep?.vid || !ep?.vid_index) return;
  try {
    const cache = readEpCache();
    cache[id] = { vid: ep.vid, vid_index: ep.vid_index, content_type: contentType || '', ts: Date.now() };
    const keys = Object.keys(cache);
    if (keys.length > 60) {
      keys.sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0));
      for (const k of keys.slice(0, keys.length - 60)) delete cache[k];
    }
    if (epWriteTimer) return;
    epWriteTimer = setTimeout(() => {
      epWriteTimer = null;
      writeJson(EP_CACHE_KEY, epCacheMem || {});
    }, DEFERRED_WRITE_MS);
  } catch {}
};

export const readSeenIds = () => {
  if (!seenIdsCache) {
    const list = readJson(SEEN_KEY, []);
    seenIdsCache = Array.isArray(list) ? list.map(String) : [];
  }
  return seenIdsCache;
};

export const recordSeenId = (seriesId) => {
  const id = String(seriesId || '').trim();
  if (!id) return;
  seenIdsCache = [id, ...readSeenIds().filter(item => item !== id)].slice(0, 80);
  if (seenWriteTimer) return;
  seenWriteTimer = setTimeout(() => {
    seenWriteTimer = null;
    writeJson(SEEN_KEY, seenIdsCache || []);
  }, DEFERRED_WRITE_MS);
};

// 取不到流的剧本地拉黑（24h）：冷启动片单与刷新结果都过滤，避免反复首推同一部坏剧。
const BAD_FEED_KEY = 'hongguo:feed-bad:v1';
const BAD_FEED_TTL = 24 * 60 * 60 * 1000;
let badFeedCache = null;

export const readBadFeedIds = () => {
  if (badFeedCache) return badFeedCache;
  const map = readJson(BAD_FEED_KEY, {});
  const now = Date.now();
  const set = new Set();
  if (map && typeof map === 'object') {
    for (const [id, ts] of Object.entries(map)) if (now - Number(ts) < BAD_FEED_TTL) set.add(id);
  }
  badFeedCache = set;
  return set;
};

export const markBadFeedId = seriesId => {
  const id = String(seriesId || '').trim();
  if (!id) return;
  const set = readBadFeedIds();
  set.add(id);
  const now = Date.now();
  const map = {};
  for (const key of set) map[key] = now;
  writeJson(BAD_FEED_KEY, map);
};

export const QUALITY_OPTIONS = [
  { id: 'auto', label: '自动' },
  { id: '1080p', label: '1080P' },
  { id: '720p', label: '720P' },
  { id: '540p', label: '540P' },
  { id: '360p', label: '360P' },
  { id: 'compat', label: '兼容' },
];

export const RATE_OPTIONS = Array.from({ length: 11 }, (_, index) => 0.5 + index * 0.25);
export const formatRateLabel = value => `${Number(value).toFixed(2).replace(/0$/, '')}x`;
// 音量图标：0 为关闭，低于一半为低音量，其余为正常音量。
export const volumeIcon = (value, isMuted) => isMuted || value <= 0 ? 'volume_off' : value < 0.5 ? 'volume_down' : 'volume_up';
export const QUALITY_MENU = ['auto', 'compat', '1080p', '720p', '540p', '360p']
  .map(id => QUALITY_OPTIONS.find(option => option.id === id))
  .filter(Boolean);
// 画质浮层的标题与副标题（设计稿）
export const QUALITY_DESC = {
  '1080p': ['1080P 臻彩高清', '高码率 · 影院级画质'],
  '720p': ['720P 高清', '均衡清晰 · 流畅播放'],
  '540p': ['540P 标清', '省流 · 稳定播放'],
  '360p': ['360P 流畅', '弱网极速'],
  auto: ['自动', '根据网络智能切换'],
  compat: ['兼容', '弱网兜底'],
};
export const FIT_OPTIONS = [
  { id: 'contain', label: '适应' },
  { id: 'cover', label: '填充' },
  { id: 'fill', label: '拉伸' },
];

export const readPrefs = () => normalizePlaybackPrefs(readJson(PREF_KEY, {}), { rateMin: 0.5, rateMax: 3 });
export const readQuality = () => {
  const value = readStringPreference(QUALITY_KEY, 'auto');
  return QUALITY_OPTIONS.some(option => option.id === value) ? value : 'auto';
};
export const readFit = () => {
  const value = readStringPreference(FIT_KEY, 'contain');
  return FIT_OPTIONS.some(option => option.id === value) ? value : 'contain';
};

export const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

export const itemKey = item => String(item?.series_id || '');
export const playable = episode => episode && !episode.locked && episode.vid
  && Number.isSafeInteger(episode.vid_index) && episode.vid_index > 0;

// 秒开快照：对齐 hongguoTV FeedStartupSnapshot（10 分钟有效期）
const FEED_CACHE_KEY = 'hongguo:official-feed-cache:v2';
const FEED_CACHE_TTL = 10 * 60 * 1000;
export const readFeedCache = () => {
  const raw = readJson(FEED_CACHE_KEY, null);
  if (raw && Array.isArray(raw.items) && raw.items.length && Date.now() - (raw.ts || 0) < FEED_CACHE_TTL) return raw.items;
  return null;
};
export const writeFeedCache = (value) => {
  if (Array.isArray(value) && value.length) writeJson(FEED_CACHE_KEY, { ts: Date.now(), items: value });
};

// 按频道磁盘 SWR（参考 MyDouyin）：仅缓存游客结果，24h 内冷启动先出旧卡再后台刷新。
const CHANNEL_CACHE_KEY = 'hongguo:feed-channel-cache:v1';
const CHANNEL_CACHE_TTL = 24 * 60 * 60 * 1000;
const CHANNEL_CACHE_LIMIT = 6;
const CHANNEL_CACHE_SKIP = new Set(['following', 'guess']);
export const readChannelCache = tab => {
  const all = readJson(CHANNEL_CACHE_KEY, {});
  const row = all && typeof all === 'object' && !Array.isArray(all) ? all[tab] : null;
  if (!row || !Array.isArray(row.items) || !row.items.length) return null;
  if (Date.now() - (Number(row.ts) || 0) >= CHANNEL_CACHE_TTL) return null;
  return row.items.filter(item => item && item.series_id && item.series_title);
};
export const writeChannelCache = (tab, items, personalized) => {
  if (personalized || CHANNEL_CACHE_SKIP.has(tab) || !Array.isArray(items) || !items.length) return;
  const all = readJson(CHANNEL_CACHE_KEY, {});
  const next = all && typeof all === 'object' && !Array.isArray(all) ? { ...all } : {};
  next[tab] = { ts: Date.now(), items: items.slice(0, 30) };
  const keys = Object.keys(next);
  if (keys.length > CHANNEL_CACHE_LIMIT) {
    keys.sort((a, b) => (next[a]?.ts || 0) - (next[b]?.ts || 0));
    for (const key of keys.slice(0, keys.length - CHANNEL_CACHE_LIMIT)) delete next[key];
  }
  writeJson(CHANNEL_CACHE_KEY, next);
};

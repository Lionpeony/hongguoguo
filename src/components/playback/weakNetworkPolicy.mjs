// 弱网连续卡顿自动降级策略：仅做当前会话降级，不改写用户持久化清晰度偏好。

export const WEAK_NET_DEFAULTS = Object.freeze({
  WINDOW_MS: 20000,
  THRESHOLD: 3,
  MIN_GAP_MS: 1200,
});

export function canDowngradeForWeakNetwork({
  quality = 'auto',
  resolvedQuality = '',
  softwareDecode = false,
  alreadyDowngraded = false,
} = {}) {
  if (softwareDecode || alreadyDowngraded) return false;
  if (quality === '720p' || quality === '540p' || quality === '360p') return false;
  if (quality === '1080p') return true;
  // auto 模式下，若已确认当前分辨率为 720p 或更低，无需再次降级到 720p。
  if (quality === 'auto') {
    const q = String(resolvedQuality || '').toLowerCase();
    if (q === '720p' || q === '540p' || q === '360p') return false;
    return true;
  }
  return false;
}

export function createStallTracker({
  windowMs = WEAK_NET_DEFAULTS.WINDOW_MS,
  threshold = WEAK_NET_DEFAULTS.THRESHOLD,
  minGapMs = WEAK_NET_DEFAULTS.MIN_GAP_MS,
  now = () => Date.now(),
} = {}) {
  let stamps = [];
  let lastEpKey = '';
  let downgradedKeys = new Set();

  const resetForEpisode = (epKey = '') => {
    const nextKey = String(epKey || '');
    if (nextKey !== lastEpKey) {
      stamps = [];
      lastEpKey = nextKey;
    }
  };

  const recordStall = ({
    epKey = '',
    quality = 'auto',
    resolvedQuality = '',
    softwareDecode = false,
  } = {}) => {
    const key = String(epKey || '');
    resetForEpisode(key);
    const ts = now();
    if (stamps.length && ts - stamps[stamps.length - 1] < minGapMs) {
      return { shouldDowngrade: false, count: stamps.length };
    }
    stamps = [...stamps.filter((t) => ts - t <= windowMs), ts];
    if (
      stamps.length >= threshold
      && canDowngradeForWeakNetwork({
        quality,
        resolvedQuality,
        softwareDecode,
        alreadyDowngraded: key ? downgradedKeys.has(key) : false,
      })
    ) {
      if (key) downgradedKeys.add(key);
      stamps = [];
      return {
        shouldDowngrade: true,
        nextQuality: '720p',
        persistPreference: false,
        count: threshold,
      };
    }
    return { shouldDowngrade: false, count: stamps.length };
  };

  const resetAll = () => {
    stamps = [];
    lastEpKey = '';
    downgradedKeys.clear();
  };

  return { recordStall, resetForEpisode, resetAll };
}

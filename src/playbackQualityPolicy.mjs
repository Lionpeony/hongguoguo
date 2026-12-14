// 播放清晰度策略单一真源：播放页与推荐流共用，避免同一选择在不同入口行为不同。
export const PLAYBACK_QUALITIES = ['auto', '720p', '1080p', '540p', '360p'];

export function normalizePlaybackQuality(value) {
  return PLAYBACK_QUALITIES.includes(value) ? value : 'auto';
}

/**
 * auto：允许回退到较低清晰度的完整片源，优先保证能播。
 * 显式选择：只接受不低于所选清晰度的完整片源，不静默降级。
 */
export function playbackQualityPolicy(value) {
  const quality = normalizePlaybackQuality(value);
  return { quality, allowLowerQuality: quality === 'auto' };
}

export function allowsLowerQuality(value) {
  return playbackQualityPolicy(value).allowLowerQuality;
}

/**
 * 播放错误后的降级是否值得写入用户偏好：
 * 只有解码失败（3）或格式不支持（4）说明该清晰度在本机不可用；
 * 网络类错误（1/2）与明确离线只做本次会话降级，不永久改写偏好。
 */
export function shouldPersistQualityFallback(errorCode, { offline = false } = {}) {
  if (offline === true) return false;
  return errorCode === 3 || errorCode === 4;
}

// 播放偏好（音量 / 静音 / 倍速）的校验：Player 与 RecommendFeed 共用。
// 两处的倍速允许范围不同，因此范围由调用方传入，不改变各自原有行为。
export function normalizePlaybackPrefs(saved, { rateMin = 0.25, rateMax = 4, defaultVolume = 0.5 } = {}) {
  const volume = Number(saved?.volume);
  const rate = Number(saved?.rate);
  return {
    rate: Number.isFinite(saved?.rate) && rate >= rateMin && rate <= rateMax ? rate : 1,
    volume: Number.isFinite(saved?.volume) && volume >= 0 && volume <= 1 ? volume : defaultVolume,
    muted: saved?.muted === true,
  };
}

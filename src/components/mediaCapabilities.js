let cachedHevcSupport = null;

/** 检测当前 Chromium/Electron 环境是否支持原生 HEVC 解码 */
export function detectHevcSupport() {
  if (cachedHevcSupport !== null) return cachedHevcSupport;
  try {
    if (typeof document === 'undefined') {
      cachedHevcSupport = true;
      return true;
    }
    const video = document.createElement('video');
    const support = video.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"')
      || video.canPlayType('video/mp4; codecs="hev1.1.6.L120.90"');
    cachedHevcSupport = support === 'probably' || support === 'maybe';
  } catch {
    cachedHevcSupport = true;
  }
  return cachedHevcSupport;
}

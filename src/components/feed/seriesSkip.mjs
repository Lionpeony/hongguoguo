// 按剧片头/片尾跳过：纯逻辑集中在此，播放器与测试共用。
export const SERIES_SKIP_SECONDS_MAX = 600;
const SERIES_SKIP_KEY_PREFIX = 'hongguo:series-skip:';

const normalizeSkipSeconds = value => {
  const seconds = Math.round(Number(value));
  return Number.isFinite(seconds) ? Math.max(0, Math.min(SERIES_SKIP_SECONDS_MAX, seconds)) : 0;
};

export const normalizeSeriesSkipSettings = value => ({
  intro: normalizeSkipSeconds(value?.intro),
  outro: normalizeSkipSeconds(value?.outro),
});

export const seriesIntroSeekTime = (requested, duration, intro) => {
  const start = Math.max(0, Number(requested) || 0);
  const limit = Number.isFinite(duration) && duration > 0 ? Math.max(0, duration - 5) : Infinity;
  return Math.max(start, Math.min(normalizeSkipSeconds(intro), limit));
};

export const reachesSeriesOutro = (currentTime, duration, outro) => {
  const seconds = normalizeSkipSeconds(outro);
  return seconds > 0 && Number.isFinite(duration) && duration > 0
    && currentTime >= duration - Math.min(seconds, Math.max(0, duration - 5));
};

export const shouldTriggerSeriesOutro = (media, currentTime, duration, completionHandled) =>
  !media?.outroTriggered
  && completionHandled !== `${String(media?.seriesId)}:${media?.vidIndex}`
  && reachesSeriesOutro(currentTime, duration, media?.skip?.outro);

export const readSeriesSkipSettings = seriesId => {
  if (!seriesId) return { intro: 0, outro: 0 };
  try { return normalizeSeriesSkipSettings(JSON.parse(window.localStorage.getItem(`${SERIES_SKIP_KEY_PREFIX}${seriesId}`))); }
  catch { return { intro: 0, outro: 0 }; }
};

export const saveSeriesSkipSettings = (seriesId, value) => {
  if (!seriesId) return false;
  const normalized = normalizeSeriesSkipSettings(value);
  const key = `${SERIES_SKIP_KEY_PREFIX}${seriesId}`;
  try {
    if (!normalized.intro && !normalized.outro) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(normalized));
    return true;
  } catch { return false; }
};

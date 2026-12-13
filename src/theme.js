import { readStringPreference, writeStringPreference } from './lib/preferences.mjs';

const PREFERENCES = ['dark'];
const POSTER_SIZE_KEY = 'hongguo-experience-preview:poster-size';
const POSTER_SIZES = ['small', 'standard', 'large', 'extra-large'];

export function getPosterSize() {
  const stored = readStringPreference(POSTER_SIZE_KEY, 'standard');
  return POSTER_SIZES.includes(stored) ? stored : 'standard';
}

export function initializePosterSize() {
  document.documentElement.dataset.posterSize = getPosterSize();
}

export function setPosterSize(size) {
  if (!POSTER_SIZES.includes(size)) throw new Error('请选择有效的海报大小');
  writeStringPreference(POSTER_SIZE_KEY, size);
  initializePosterSize();
}

// 2026-12-13 用户确认：产品只提供深色主题，不再跟随系统或切换浅色。
export function getThemePreference() {
  return 'dark';
}

export function setThemePreference(preference) {
  if (!PREFERENCES.includes(preference)) throw new Error('当前仅支持深色主题');
  document.documentElement.dataset.theme = 'dark';
}

export function initializeTheme() {
  document.documentElement.dataset.theme = 'dark';
  delete document.documentElement.dataset.palette;
  return () => {};
}

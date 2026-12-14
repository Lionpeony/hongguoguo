import { createTranslator, formatMessage } from './translator.mjs';
import { useSyncExternalStore } from 'react';
import { resolveLanguage, readPreference, savePreference, LANGUAGE_KEY } from './language.mjs';

let locale = typeof navigator === 'undefined' ? '' : navigator.language;
const storage = () => window.localStorage;
let preference;
try { preference = readPreference(storage()); } catch { preference = 'system'; }
let language = resolveLanguage(preference, locale);
let translationRevision = 0;
const listeners = new Set();
const missingKeys = new Set();
const reportMissing = (key, value) => {
  if (!import.meta.env?.DEV || missingKeys.has(key) || missingKeys.size >= 200) return;
  missingKeys.add(key);
  console.warn('[i18n] 缺少英文翻译：', value === key ? key : `${key} -> ${value}`);
};
// 英文词典约 120KB：仅当界面语言为英文时才加载，中文用户不再为首屏承担解析成本。
let englishTranslator = null;
let englishLoading = null;
function loadEnglish() {
  if (englishTranslator) return Promise.resolve(englishTranslator);
  if (!englishLoading) {
    englishLoading = Promise.all([import('./en.json'), import('./templates.json')])
      .then(([en, templates]) => {
        englishTranslator = createTranslator(en.default || en, templates.default || templates, { onMissing: reportMissing });
      })
      .catch(() => { /* 词典加载失败时保持中文回退 */ })
      .finally(() => {
        englishLoading = null;
        translationRevision += 1;
        for (const listener of listeners) listener();
      });
  }
  return englishLoading;
}

export function ensureEnglish() { return loadEnglish(); }

let traditionalTranslator = null;
let traditionalLoading = null;
function loadTraditional() {
  if (traditionalTranslator) return Promise.resolve(traditionalTranslator);
  if (!traditionalLoading) {
    traditionalLoading = Promise.all([import('./zh-TW.json'), import('./templates.zh-TW.json')])
      .then(([dictionary, templates]) => {
        traditionalTranslator = createTranslator(dictionary.default || dictionary, templates.default || templates, { onMissing: reportMissing });
      })
      .catch(() => { /* 词典加载失败时保持简体回退 */ })
      .finally(() => {
        traditionalLoading = null;
        translationRevision += 1;
        for (const listener of listeners) listener();
      });
  }
  return traditionalLoading;
}

export function ensureTraditional() { return loadTraditional(); }

export function t(value, values) {
  if (language === 'en') {
    if (!englishTranslator) { void loadEnglish(); return formatMessage(value, values); }
    return englishTranslator(value, values);
  }
  if (language === 'zh-TW') {
    if (!traditionalTranslator) { void loadTraditional(); return formatMessage(value, values); }
    return traditionalTranslator(value, values);
  }
  return formatMessage(value, values);
}
export function getLanguagePreference() { return preference; }
export function getLanguage() { return language; }
function refresh() {
  language = resolveLanguage(preference, locale);
  if (language === 'en') void loadEnglish();
  else if (language === 'zh-TW') void loadTraditional();
  document.documentElement.lang = language;
  document.title = language === 'en' ? 'Hongguo Drama' : language === 'zh-TW' ? '紅果短劇' : '红果短剧';
  for (const listener of listeners) listener();
  try {
    Promise.resolve(window.electronAPI?.setInterfaceLanguage?.(language)).catch(() => {});
  } catch { /* Native menu updates must not block interface language or saved preferences. */ }
}
export async function initializeLanguage() {
  try {
    const info = await window.electronAPI?.getAppInfo?.();
    locale = info?.systemLocale || locale;
  } catch { /* Browser locale remains available when the native bridge is absent. */ }
  refresh();
}
export function setLanguagePreference(value) {
  savePreference(value, storage());
  preference = value;
  refresh();
}
export function useLanguage() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => `${language}:${preference}:${translationRevision}`);
}
if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => { void initializeLanguage(); });
  window.addEventListener('storage', event => {
    if (event.key === LANGUAGE_KEY || event.key === null) { preference = readPreference(storage()); refresh(); }
  });
}

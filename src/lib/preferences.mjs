// 渲染层设备级偏好仓库：统一读写、失败上报、同窗口/跨窗口变更通知。
// 内容级数据（收藏、追剧、下载任务）仍在主进程 store；这里只放设备偏好。
import { createLogger } from './logger.mjs';

const CHANGE_EVENT = 'hongguo:preference-changed';
const listeners = new Map();
const log = createLogger('preferences');

function report(key, error) {
  log.warn(key, error?.message || error);
}

function decode(raw) {
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

function emit(key, value) {
  for (const callback of listeners.get(key) || []) {
    try { callback(value); } catch (error) { report(key, error); }
  }
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  const detail = { key, value };
  window.dispatchEvent(typeof CustomEvent === 'function'
    ? new CustomEvent(CHANGE_EVENT, { detail })
    : new Event(CHANGE_EVENT));
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', event => {
    if (!event.key) return;
    emit(event.key, decode(event.newValue));
  });
}

export function readStringPreference(key, fallback = '') {
  try {
    const value = window.localStorage.getItem(key);
    return value == null ? fallback : value;
  } catch (error) {
    report(key, error);
    return fallback;
  }
}

export function writeStringPreference(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
    emit(key, String(value));
    return true;
  } catch (error) {
    report(key, error);
    return false;
  }
}

export function readJsonPreference(key, fallback = null) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch (error) {
    report(key, error);
    return fallback;
  }
}

export function writeJsonPreference(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    emit(key, value);
    return true;
  } catch (error) {
    report(key, error);
    return false;
  }
}

export function removePreference(key) {
  try {
    window.localStorage.removeItem(key);
    emit(key, null);
    return true;
  } catch (error) {
    report(key, error);
    return false;
  }
}

export function subscribePreference(key, callback) {
  const set = listeners.get(key) || new Set();
  set.add(callback);
  listeners.set(key, set);
  return () => {
    set.delete(callback);
    if (!set.size) listeners.delete(key);
  };
}

export function listPreferenceKeys(prefix = 'hongguo:') {
  try {
    const keys = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    return keys;
  } catch (error) {
    report(prefix, error);
    return [];
  }
}

// 导出/清除入口给设置页与支持排查使用；只处理设备级偏好，不触碰主进程内容数据。
export function exportPreferences(keys = listPreferenceKeys()) {
  const result = {};
  for (const key of keys) result[key] = readStringPreference(key, null);
  return result;
}

export function clearPreferences(keys) {
  let cleared = 0;
  for (const key of Array.isArray(keys) ? keys : []) if (removePreference(key)) cleared += 1;
  return cleared;
}

export { CHANGE_EVENT as PREFERENCE_CHANGE_EVENT };

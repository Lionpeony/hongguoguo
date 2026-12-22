const STORAGE_KEY = 'hg_decoder_lessons_v1';
const LESSON_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_THRESHOLD = 2;

const memoryLessons = new Map();

function buildKey({ codec = '', quality = '' } = {}) {
  const c = String(codec || 'unknown').trim().toLowerCase() || 'unknown';
  const q = String(quality || 'auto').trim().toLowerCase() || 'auto';
  return `${c}|${q}`;
}

function getStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readAll(storage, now = Date.now()) {
  const target = getStorage(storage);
  let raw = null;
  if (target) {
    try {
      raw = JSON.parse(target.getItem(STORAGE_KEY) || 'null');
    } catch {
      raw = null;
    }
  }
  const result = new Map();
  if (raw && typeof raw === 'object') {
    for (const [key, entry] of Object.entries(raw)) {
      if (!entry || typeof entry !== 'object') continue;
      const expiresAt = Number(entry.expiresAt) || 0;
      const failures = Number(entry.failures) || 0;
      if (expiresAt > now && failures > 0) {
        result.set(key, { failures, expiresAt });
      }
    }
  }
  for (const [key, entry] of memoryLessons.entries()) {
    if (entry.expiresAt > now && entry.failures > 0) {
      result.set(key, entry);
    } else {
      memoryLessons.delete(key);
    }
  }
  return result;
}

function writeAll(map, storage) {
  memoryLessons.clear();
  for (const [k, v] of map.entries()) memoryLessons.set(k, v);
  const target = getStorage(storage);
  if (!target) return;
  try {
    const obj = {};
    for (const [k, v] of map.entries()) obj[k] = v;
    target.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // 忽略存储配额或隐私模式异常
  }
}

/**
 * 记录一次硬解失败（黑屏/有声无画或 MEDIA_ERR_DECODE），达到阈值后后续同编码+清晰度优先软解。
 */
export function recordDecoderFailure(meta, { storage, now = Date.now() } = {}) {
  const key = buildKey(meta);
  const map = readAll(storage, now);
  const prev = map.get(key);
  const failures = (prev?.failures || 0) + 1;
  map.set(key, { failures, expiresAt: now + LESSON_TTL_MS });
  writeAll(map, storage);
  return failures;
}

/**
 * 硬解成功出画后清理对应组合的失败记录。
 */
export function recordDecoderSuccess(meta, { storage, now = Date.now() } = {}) {
  const key = buildKey(meta);
  const map = readAll(storage, now);
  if (!map.has(key)) return;
  map.delete(key);
  writeAll(map, storage);
}

/**
 * 判断指定 codec+quality 组合是否应跳过硬解直接软解。
 */
export function shouldPreferSoftware(meta, { storage, now = Date.now() } = {}) {
  const key = buildKey(meta);
  const map = readAll(storage, now);
  const entry = map.get(key);
  return Boolean(entry && entry.failures >= FAILURE_THRESHOLD);
}

export function resetDecoderLessons({ storage } = {}) {
  memoryLessons.clear();
  const target = getStorage(storage);
  if (!target) return;
  try {
    target.removeItem(STORAGE_KEY);
  } catch {
    // 忽略
  }
}

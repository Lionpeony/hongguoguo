/**
 * store.js - 红果短剧持久化模块（兼容原资料格式）
 * 主 JSON 保存设置与资料索引；高频播放进度单独原子写入，避免拖慢播放。
 */
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('./native/atomic-json');

let dataFile = null;
let playbackFile = null;
let cache = null; // { settings, announcement } (主轻量 JSON)
let playbackCache = null;
let shardCaches = { series: null, tasks: null, mergeTasks: null };
let shardFiles = { series: null, tasks: null, mergeTasks: null };
let shardMaxBytes = 64 * 1024 * 1024;
const SHARD_KEYS = Object.freeze(['series', 'tasks', 'mergeTasks']);
let durable = '{}';
let errorHandler = null;
let readError = null;
let playbackReadError = null;
let playbackCleanupPending = false;
let writeError = false;
let safeStorage = null;
let runtimeProxyPassword = '';
let proxyPasswordWarning = '';
let maxBytes = 32 * 1024 * 1024;
let playbackMaxBytes = 16 * 1024 * 1024;
const PLAYBACK_FLUSH_MS = 1000;
let playbackFlushTimer = null;
let playbackDirty = false;
let playbackFlushReported = false;
const PROXY_PASSWORD_CIPHER = 'proxy_password_ciphertext';
const SECURE_STORAGE_UNAVAILABLE = '系统安全存储不可用；代理密码仅在本次运行期间保留，重启后需要重新输入。';
const PROXY_PASSWORD_DECRYPT_FAILED = '已保存的代理密码无法解密；原密文已保留，可重新输入密码或清除。';
const READ_ERROR_MESSAGE = '读取本地数据失败，已保留原文件并暂停保存；请检查文件或目录权限，恢复数据后重启应用。';
const PLAYBACK_READ_ERROR_MESSAGE = '读取播放进度失败，已保留原文件并暂停覆盖；请检查文件或目录权限，恢复数据后重启应用。';

function reportReadError(message = READ_ERROR_MESSAGE) {
  try { errorHandler?.({ error: message }); } catch {}
}

function encryptionAvailable() {
  try {
    return safeStorage?.isEncryptionAvailable?.() === true
      && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  } catch { return false; }
}

function encryptProxyPassword(password) {
  if (!encryptionAvailable()) return null;
  try {
    const encrypted = safeStorage.encryptString(password);
    if (!encrypted?.length) return null;
    return Buffer.from(encrypted).toString('base64');
  } catch {
    return null;
  }
}

function decodeUrlPart(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function extractEmbeddedProxyPassword(settings) {
  const original = String(settings.proxy_host || '').trim();
  if (!original.includes('@')) return '';
  let username = '';
  let password = '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(original) ? original : `http://${original}`);
    username = decodeUrlPart(url.username);
    password = decodeUrlPart(url.password);
  } catch {
    const at = original.lastIndexOf('@');
    const userInfo = original.slice(0, at).split('://').pop();
    const separator = userInfo.indexOf(':');
    username = decodeUrlPart(separator < 0 ? userInfo : userInfo.slice(0, separator));
    password = separator < 0 ? '' : decodeUrlPart(userInfo.slice(separator + 1));
  }
  settings.proxy_host = original.replace(/^((?:[a-z][a-z0-9+.-]*:\/\/)?)[^/]*@/i, '$1');
  if (username) settings.proxy_username = username;
  return password;
}

function stripPublicSecretFields(settings) {
  delete settings.proxy_password;
  delete settings.proxy_password_set;
  delete settings.proxy_password_warning;
  delete settings.clear_proxy_password;
}

function hydrateProxyPassword(settings) {
  let changed = false;
  const embeddedPassword = extractEmbeddedProxyPassword(settings);
  if (Object.prototype.hasOwnProperty.call(settings, 'proxy_password')) changed = true;
  const plaintext = typeof settings.proxy_password === 'string' ? settings.proxy_password : '';
  const storedCipher = typeof settings[PROXY_PASSWORD_CIPHER] === 'string'
    ? settings[PROXY_PASSWORD_CIPHER] : '';
  stripPublicSecretFields(settings);
  delete settings[PROXY_PASSWORD_CIPHER];
  runtimeProxyPassword = '';
  proxyPasswordWarning = '';

  const password = plaintext || embeddedPassword;
  if (password) {
    runtimeProxyPassword = password;
    const encrypted = encryptProxyPassword(password);
    if (encrypted) settings[PROXY_PASSWORD_CIPHER] = encrypted;
    else proxyPasswordWarning = SECURE_STORAGE_UNAVAILABLE;
    return true;
  }
  if (!storedCipher) return changed;
  settings[PROXY_PASSWORD_CIPHER] = storedCipher;
  if (!encryptionAvailable()) {
    proxyPasswordWarning = SECURE_STORAGE_UNAVAILABLE;
    return changed;
  }
  try {
    const decrypted = safeStorage.decryptString(Buffer.from(storedCipher, 'base64'));
    if (typeof decrypted !== 'string') throw new TypeError('Invalid decrypted proxy password');
    runtimeProxyPassword = decrypted;
  } catch {
    proxyPasswordWarning = PROXY_PASSWORD_DECRYPT_FAILED;
  }
  return changed;
}

function serializableCache() {
  const copy = structuredClone(cache || {});
  if (playbackCache !== null) delete copy.playback;
  for (const key of SHARD_KEYS) {
    if (shardCaches[key] !== null) delete copy[key];
  }
  if (copy.settings) {
    stripPublicSecretFields(copy.settings);
    if (!copy.settings[PROXY_PASSWORD_CIPHER]) delete copy.settings[PROXY_PASSWORD_CIPHER];
  }
  return copy;
}

function shardPathFor(filePath, shardKey) {
  const extension = path.extname(filePath);
  return path.join(path.dirname(filePath), `${path.basename(filePath, extension)}.${shardKey}${extension || '.json'}`);
}

function loadShard(key) {
  if (!dataFile) throw new Error('store 未初始化');
  if (shardCaches[key] !== null) return shardCaches[key];
  const file = shardFiles[key];
  const legacy = Array.isArray(cache?.[key]) ? cache[key] : null;
  try {
    if (file && fs.existsSync(file)) {
      if (fs.statSync(file).size > shardMaxBytes) {
        throw Object.assign(new Error(`SHARD_${key.toUpperCase()}_TOO_LARGE`), { code: 'STORE_TOO_LARGE' });
      }
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(parsed)) throw new TypeError(`Invalid shard ${key}`);
      shardCaches[key] = parsed;
      return shardCaches[key];
    }
  } catch (error) {
    if (error.code === 'STORE_TOO_LARGE') throw error;
    const backupPath = quarantineCorruptFile(file);
    console.warn(`[Store] 分片 ${key} 已损坏，已隔离备份:`, backupPath || file, error.message);
  }
  shardCaches[key] = legacy ? structuredClone(legacy) : [];
  return shardCaches[key];
}

function saveShard(key, list) {
  loadCache();
  if (readError) throw readError;
  const file = shardFiles[key];
  const next = Array.isArray(list) ? list : [];
  const prev = shardCaches[key];
  try {
    writeJsonAtomic(file, next, { maxBytes: shardMaxBytes });
    shardCaches[key] = next;
    if (writeError) {
      writeError = false;
      try { errorHandler?.(null); } catch {}
    }
  } catch (error) {
    shardCaches[key] = prev;
    writeError = true;
    const message = error.code === 'STORE_TOO_LARGE'
      ? error.message
      : `保存 ${key} 分片失败，请检查磁盘空间或目录权限；本次变更未能保存。`;
    try { errorHandler?.({ error: message }); } catch {}
    throw error;
  }
}

function migrateLegacyShards() {
  if (!dataFile || readError || !cache) return;
  const keysToMigrate = SHARD_KEYS.filter((key) => Object.prototype.hasOwnProperty.call(cache, key));
  if (!keysToMigrate.length) return;
  const hasPayload = keysToMigrate.some((key) => Array.isArray(cache[key]) && cache[key].length > 0);
  const backupFile = `${dataFile}.bak-pre-shard`;
  if (hasPayload && fs.existsSync(dataFile) && !fs.existsSync(backupFile)) {
    try { fs.copyFileSync(dataFile, backupFile); } catch {}
  }
  try {
    for (const key of keysToMigrate) {
      const file = shardFiles[key];
      const legacy = Array.isArray(cache[key]) ? cache[key] : [];
      if (fs.existsSync(file)) {
        const existing = loadShard(key);
        if (existing.length === 0 && legacy.length > 0) {
          writeJsonAtomic(file, legacy, { maxBytes: shardMaxBytes });
          shardCaches[key] = legacy;
        }
      } else if (legacy.length > 0) {
        writeJsonAtomic(file, legacy, { maxBytes: shardMaxBytes });
        shardCaches[key] = legacy;
      } else {
        shardCaches[key] = [];
      }
    }
    for (const key of keysToMigrate) delete cache[key];
    flush();
  } catch (error) {
    // 任一分片写入失败时保留原 data.json 与 bak-pre-shard，不丢弃旧数据。
    console.warn('[Store] 分片迁移未完成，已保留原主文件:', error.message);
  }
}

function quarantineCorruptFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const backupPath = `${filePath}.corrupt-${stamp}`;
  try {
    fs.renameSync(filePath, backupPath);
    try {
      if (fs.existsSync(`${filePath}.bak`)) {
        fs.renameSync(`${filePath}.bak`, `${filePath}.bak.corrupt-${stamp}`);
      }
    } catch {}
    return backupPath;
  } catch {
    return null;
  }
}

function loadCache() {
  if (!dataFile) throw new Error('store 未初始化');
  if (cache) return cache;
  let secretsChanged = false;
  try {
    if (fs.statSync(dataFile).size > maxBytes) {
      throw Object.assign(new Error('STORE_TOO_LARGE'), { code: 'STORE_TOO_LARGE' });
    }
    cache = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (!cache || typeof cache !== 'object' || Array.isArray(cache)) {
      throw new TypeError('Invalid store document');
    }
    for (const key of ['tasks', 'series', 'mergeTasks']) {
      if (key in cache && !Array.isArray(cache[key])) throw new TypeError(`Invalid store ${key}`);
    }
    for (const key of ['settings', 'playback']) {
      if (key in cache && (!cache[key] || typeof cache[key] !== 'object' || Array.isArray(cache[key]))) {
        throw new TypeError(`Invalid store ${key}`);
      }
    }
  } catch (e) {
    cache = {};
    if (e.code === 'STORE_TOO_LARGE') {
      const message = `本地记录超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限；已保留原文件并暂停保存，请先备份并清理旧任务或剧库。`;
      readError = new Error(message, { cause: e });
      readError.code = 'STORE_READ_FAILED';
      reportReadError(message);
    } else if (e.code !== 'ENOENT') {
      const backupPath = quarantineCorruptFile(dataFile);
      console.warn('[Store] 用户数据文件已损坏，已隔离备份并恢复可写:', backupPath || dataFile, e.message);
      readError = null;
    }
  }
  if (!Array.isArray(cache.tasks)) cache.tasks = [];
  if (!cache.settings || typeof cache.settings !== 'object') cache.settings = {};
  secretsChanged = hydrateProxyPassword(cache.settings);
  durable = JSON.stringify(serializableCache());
  if (secretsChanged && !readError) flush();
  return cache;
}

function flush() {
  if (!dataFile) return;
  if (readError) {
    cache = JSON.parse(durable);
    reportReadError(readError.message);
    throw readError;
  }
  try {
    const serialized = writeJsonAtomic(dataFile, serializableCache(), { maxBytes });
    durable = serialized;
    if (writeError) {
      writeError = false;
      try { errorHandler?.(null); } catch {}
    }
    if (playbackCache !== null) playbackCleanupPending = false;
  } catch (e) {
    cache = JSON.parse(durable);
    writeError = true;
    const message = e.code === 'STORE_TOO_LARGE'
      ? e.message
      : '保存失败，请检查磁盘空间或目录权限；本次变更未能保存。';
    try { errorHandler?.({ error: message }); } catch {}
    throw e;
  }
}

function playbackPathFor(filePath) {
  const extension = path.extname(filePath);
  return path.join(path.dirname(filePath), `${path.basename(filePath, extension)}.playback${extension || '.json'}`);
}

function playbackReadFailure(cause) {
  const error = new Error(PLAYBACK_READ_ERROR_MESSAGE, { cause });
  error.code = 'PLAYBACK_READ_FAILED';
  return error;
}

function loadPlaybackCache() {
  if (playbackCache) return playbackCache;
  if (playbackReadError) throw playbackReadError;
  const legacy = cache?.playback && typeof cache.playback === 'object' && !Array.isArray(cache.playback)
    ? cache.playback : null;
  try {
    if (fs.existsSync(playbackFile)) {
      if (fs.statSync(playbackFile).size > playbackMaxBytes) {
        throw Object.assign(new Error('PLAYBACK_TOO_LARGE'), { code: 'STORE_TOO_LARGE' });
      }
      const parsed = JSON.parse(fs.readFileSync(playbackFile, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TypeError('Invalid playback document');
      playbackCache = { ...parsed };
      if (legacy) {
        let changed = false;
        for (const [seriesId, record] of Object.entries(legacy)) {
          const current = playbackCache[seriesId];
          if (!current || Number(record?.updatedAt) > Number(current?.updatedAt)) {
            playbackCache[seriesId] = record;
            changed = true;
          }
        }
        if (changed) writeJsonAtomic(playbackFile, playbackCache, { maxBytes: playbackMaxBytes });
      }
    } else {
      playbackCache = legacy || {};
      if (legacy && Object.keys(legacy).length) {
        writeJsonAtomic(playbackFile, legacy, { maxBytes: playbackMaxBytes });
      }
    }
    if (cache && Object.prototype.hasOwnProperty.call(cache, 'playback')) {
      delete cache.playback;
      if (!readError) {
        try {
          flush();
          playbackCleanupPending = false;
        } catch {
          playbackCleanupPending = true;
        }
      }
    }
    return playbackCache;
  } catch (error) {
    if (error.code === 'ENOENT') {
      playbackCache = legacy || {};
      return playbackCache;
    }
    if (error.code === 'STORE_TOO_LARGE') {
      playbackReadError = playbackReadFailure(error);
      reportReadError(PLAYBACK_READ_ERROR_MESSAGE);
      throw playbackReadError;
    }
    const backupPath = quarantineCorruptFile(playbackFile);
    console.warn('[Store] 播放进度文件已损坏，已隔离备份并恢复可写:', backupPath || playbackFile, error.message);
    playbackReadError = null;
    playbackCache = legacy || {};
    return playbackCache;
  }
}

function init(filePath, {
  safeStorage: injectedSafeStorage,
  maxBytes: injectedMaxBytes,
  playbackMaxBytes: injectedPlaybackMaxBytes,
  shardMaxBytes: injectedShardMaxBytes,
} = {}) {
  dataFile = filePath;
  playbackFile = playbackPathFor(filePath);
  shardFiles = {
    series: shardPathFor(filePath, 'series'),
    tasks: shardPathFor(filePath, 'tasks'),
    mergeTasks: shardPathFor(filePath, 'mergeTasks'),
  };
  shardCaches = { series: null, tasks: null, mergeTasks: null };
  safeStorage = injectedSafeStorage || null;
  maxBytes = Number(injectedMaxBytes) > 0 ? Number(injectedMaxBytes) : 32 * 1024 * 1024;
  playbackMaxBytes = Number(injectedPlaybackMaxBytes) > 0 ? Number(injectedPlaybackMaxBytes) : 16 * 1024 * 1024;
  shardMaxBytes = Number(injectedShardMaxBytes) > 0 ? Number(injectedShardMaxBytes) : 64 * 1024 * 1024;
  cache = null;
  playbackCache = null;
  if (playbackFlushTimer) { clearTimeout(playbackFlushTimer); playbackFlushTimer = null; }
  playbackDirty = false;
  playbackFlushReported = false;
  readError = null;
  playbackReadError = null;
  playbackCleanupPending = false;
  writeError = false;
  runtimeProxyPassword = '';
  proxyPasswordWarning = '';
  loadCache();
  migrateLegacyShards();
  try { loadPlaybackCache(); }
  catch { /* The error handler has already reported it; keep the rest of the app usable. */ }
}

function getSettings() {
  const settings = { ...loadCache().settings };
  const hasStoredPassword = Object.prototype.hasOwnProperty.call(settings, PROXY_PASSWORD_CIPHER);
  delete settings[PROXY_PASSWORD_CIPHER];
  if (runtimeProxyPassword || hasStoredPassword || proxyPasswordWarning) {
    settings.proxy_password = runtimeProxyPassword;
    settings.proxy_password_set = !!runtimeProxyPassword || hasStoredPassword;
    settings.proxy_password_warning = proxyPasswordWarning;
  }
  return settings;
}

function saveSettings(settings, { clearProxyPassword = false } = {}) {
  const current = loadCache();
  const previousCache = structuredClone(current);
  const previousPassword = runtimeProxyPassword;
  const previousWarning = proxyPasswordWarning;
  const incoming = settings && typeof settings === 'object' ? structuredClone(settings) : {};
  const shouldClear = clearProxyPassword === true || incoming.clear_proxy_password === true;
  const embeddedPassword = extractEmbeddedProxyPassword(incoming);
  const requestedPassword = typeof incoming.proxy_password === 'string' ? incoming.proxy_password : '';
  const currentCipher = typeof current.settings[PROXY_PASSWORD_CIPHER] === 'string'
    ? current.settings[PROXY_PASSWORD_CIPHER] : '';
  stripPublicSecretFields(incoming);
  delete incoming[PROXY_PASSWORD_CIPHER];

  let nextPassword = runtimeProxyPassword;
  let nextCipher = currentCipher;
  let nextWarning = proxyPasswordWarning;
  if (shouldClear) {
    nextPassword = '';
    nextCipher = '';
    nextWarning = '';
  } else if (requestedPassword || embeddedPassword) {
    const password = requestedPassword || embeddedPassword;
    if (password === nextPassword && nextCipher) {
      nextWarning = proxyPasswordWarning;
    } else {
      nextPassword = password;
      nextCipher = encryptProxyPassword(password) || '';
      nextWarning = nextCipher ? '' : SECURE_STORAGE_UNAVAILABLE;
    }
  } else if (nextPassword && !nextCipher) {
    nextCipher = encryptProxyPassword(nextPassword) || '';
    if (nextCipher) nextWarning = '';
  }

  if (nextCipher) incoming[PROXY_PASSWORD_CIPHER] = nextCipher;
  current.settings = incoming;
  runtimeProxyPassword = nextPassword;
  proxyPasswordWarning = nextWarning;
  try {
    flush();
  } catch (error) {
    cache = previousCache;
    runtimeProxyPassword = previousPassword;
    proxyPasswordWarning = previousWarning;
    throw error;
  }
}

function getAnnouncementState() {
  const state = loadCache().announcement;
  return state && typeof state === 'object' && !Array.isArray(state) ? structuredClone(state) : {};
}

function saveAnnouncementState(patch) {
  loadCache().announcement = { ...getAnnouncementState(), ...patch };
  flush();
}

function getTasks() {
  loadCache();
  return loadShard('tasks').map((t) => ({ ...t }));
}

function saveTasks(tasks) {
  saveShard('tasks', tasks || []);
}

// ===== 短剧档案（让播放页在没有下载任务时也能列出完整分集）=====
function getSeries() {
  loadCache();
  return loadShard('series').map((s) => ({ ...s }));
}

function saveSeries(list) {
  saveShard('series', list || []);
}

// ===== 播放进度（断点续播）=====
function getPlayback() {
  loadCache();
  return structuredClone(loadPlaybackCache());
}

/** 只读访问：调用方不得修改返回对象；用于列表渲染等高频读取，避免整表深拷贝。 */
function peekPlayback() {
  loadCache();
  if (readError) throw readError;
  return loadPlaybackCache();
}

/**
 * Playback progress is high-frequency: update memory immediately and coalesce
 * disk writes, so a batch of episode/history updates no longer clones and
 * rewrites the whole map for every entry.
 */
function flushPlayback() {
  if (playbackFlushTimer) { clearTimeout(playbackFlushTimer); playbackFlushTimer = null; }
  if (!playbackDirty || !playbackFile) return true;
  try {
    writeJsonAtomic(playbackFile, playbackCache || {}, { maxBytes: playbackMaxBytes });
    playbackDirty = false;
    playbackFlushReported = false;
    if (writeError) {
      writeError = false;
      try { errorHandler?.(null); } catch {}
    }
    return true;
  } catch (error) {
    // Keep the dirty flag so the next update or quit retries the write.
    playbackDirty = true;
    writeError = true;
    if (!playbackFlushReported) {
      playbackFlushReported = true;
      const message = error.code === 'STORE_TOO_LARGE'
        ? error.message
        : '播放进度保存失败，已保留上次成功记录；请检查磁盘空间或目录权限。';
      try { errorHandler?.({ error: message }); } catch {}
    }
    return false;
  }
}

function schedulePlaybackFlush() {
  playbackDirty = true;
  if (playbackFlushTimer || !playbackFile) return;
  playbackFlushTimer = setTimeout(() => {
    playbackFlushTimer = null;
    flushPlayback();
  }, PLAYBACK_FLUSH_MS);
  playbackFlushTimer.unref?.();
}

function savePlayback(map) {
  loadCache();
  if (readError) throw readError;
  loadPlaybackCache();
  if (playbackCleanupPending) {
    delete cache.playback;
    try {
      flush();
      playbackCleanupPending = false;
    } catch {
      /* Playback is saved independently; a later main save will retry the cleanup. */
    }
  }
  const next = structuredClone(map || {});
  try {
    if (playbackFlushTimer) { clearTimeout(playbackFlushTimer); playbackFlushTimer = null; }
    writeJsonAtomic(playbackFile, next, { maxBytes: playbackMaxBytes });
    playbackCache = next;
    playbackDirty = false;
    playbackFlushReported = false;
    if (writeError) {
      writeError = false;
      try { errorHandler?.(null); } catch {}
    }
  } catch (error) {
    writeError = true;
    const message = error.code === 'STORE_TOO_LARGE'
      ? error.message
      : '播放进度保存失败，已保留上次成功记录；请检查磁盘空间或目录权限。';
    try { errorHandler?.({ error: message }); } catch {}
    throw error;
  }
}

function updatePlayback(updater) {
  loadCache();
  if (readError) throw readError;
  if (!playbackCache) loadPlaybackCache();
  if (!playbackCache) playbackCache = {};
  const result = updater(playbackCache);
  schedulePlaybackFlush();
  return result;
}

// ===== 合并任务记录 =====
function getMergeTasks() {
  loadCache();
  return loadShard('mergeTasks').map((m) => ({ ...m }));
}

function saveMergeTasks(list) {
  saveShard('mergeTasks', list || []);
}

function getStorageStats() {
  const sizeOf = (file) => {
    try { return file && fs.existsSync(file) ? fs.statSync(file).size : 0; } catch { return 0; }
  };
  return {
    mainBytes: sizeOf(dataFile),
    playbackBytes: sizeOf(playbackFile),
    seriesBytes: sizeOf(shardFiles.series),
    tasksBytes: sizeOf(shardFiles.tasks),
    mergeTasksBytes: sizeOf(shardFiles.mergeTasks),
    sharded: true,
  };
}

module.exports = {
  setErrorHandler: (handler) => { errorHandler = handler; },
  init,
  getSettings,
  saveSettings,
  getAnnouncementState,
  saveAnnouncementState,
  getTasks,
  saveTasks,
  getSeries,
  saveSeries,
  getPlayback,
  peekPlayback,
  savePlayback,
  updatePlayback,
  flushPlayback,
  getMergeTasks,
  saveMergeTasks,
  getStorageStats,
};

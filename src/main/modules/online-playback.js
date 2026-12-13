'use strict';
// 在线播放会话与缓存生命周期：集中管理 Map、淘汰、取消与磁盘临时目录。
// prepare 的媒体处理仍留在 main.js，本模块只管会话状态，避免状态散落。
const fs = require('fs');
const { randomUUID } = require('node:crypto');

const DEFAULT_MAX_BYTES = 300 * 1024 * 1024;

function createOnlinePlayback({ maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const cache = new Map(); // vid / vid:quality -> entry
  const preparing = new Map(); // cacheKey -> shared job
  const work = new Set(); // canceled work stays until cleanup finishes
  const sessions = new Map(); // opaque stream id -> playback lifetime

  const cacheKey = (vid, quality = 'auto') => quality === 'auto' ? String(vid) : `${vid}:${quality}`;

  function cacheTotal() {
    let total = 0;
    for (const entry of cache.values()) total += entry.size || 0;
    return total;
  }

  function disposeDisk(entry) {
    if (!entry?.disk || entry.disk.readers) return;
    if ([...cache.values()].some(item => item.disk === entry.disk)) return;
    if ([...sessions.values()].some(session => session.entry?.disk === entry.disk)) return;
    try { fs.rmSync(entry.disk.directory, { recursive: true, force: true }); } catch (_) {}
  }

  function deleteEntry(key) {
    const entry = cache.get(key);
    cache.delete(key);
    disposeDisk(entry);
  }

  function trim() {
    let total = cacheTotal();
    // 只钉住正在播放的条目；预取条目（含已完成的流式缓存）允许按 LRU 淘汰，
    // 否则一路预取会把 300MB 上限顶满且谁都不能删。
    const pinned = new Set();
    for (const session of sessions.values()) {
      if (session.prefetch) continue;
      if (session.cacheKey) pinned.add(session.cacheKey);
      if (session.vid) pinned.add(session.vid);
    }
    while (total > maxBytes && cache.size > 1) {
      let oldestKey = null;
      let oldest = Infinity;
      for (const [key, entry] of cache) {
        if (pinned.has(key)) continue;
        if (entry.lastUsed < oldest) { oldest = entry.lastUsed; oldestKey = key; }
      }
      if (!oldestKey) break;
      total -= cache.get(oldestKey).size || 0;
      deleteEntry(oldestKey);
    }
  }

  function releaseSession(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    disposeDisk(session.entry);
    for (const controller of session.requests) controller.abort();
    const pending = session.job;
    if (pending && ![...sessions.values()].some(item => item.job === pending)) {
      pending.controller.abort();
      if (preparing.get(session.cacheKey || session.vid) === pending) preparing.delete(session.cacheKey || session.vid);
    }
  }

  function clear() {
    for (const id of [...sessions.keys()]) releaseSession(id);
    for (const key of [...cache.keys()]) deleteEntry(key);
  }

  function trackWork(controller, promise) {
    const job = { controller, promise };
    work.add(job);
    return promise.finally(() => work.delete(job));
  }

  function createSession({ vid, seriesId, vidIndex, requestId, prefetch, cacheKey: key }) {
    const streamId = randomUUID();
    const session = {
      vid: String(vid),
      seriesId: String(seriesId || ''),
      vidIndex: Number(vidIndex),
      cacheKey: key,
      requestId,
      prefetch: Boolean(prefetch),
      requests: new Set(),
      entry: null,
    };
    sessions.set(streamId, session);
    return { streamId, session };
  }

  function promote(requestId) {
    let changed = false;
    for (const session of sessions.values()) {
      if (requestId && session.requestId === requestId) {
        session.prefetch = false;
        changed = true;
      }
    }
    return changed;
  }

  function release({ streamId, requestId } = {}) {
    for (const [id, session] of [...sessions]) {
      if ((streamId && id === streamId) || (requestId && session.requestId === requestId)) releaseSession(id);
    }
  }

  function status() {
    const items = [...cache.entries()].map(([vid, entry]) => ({
      vid,
      size: entry.size,
      vidIndex: entry.vidIndex,
      seriesId: entry.seriesId,
    }));
    return { count: items.length, bytes: cacheTotal(), items };
  }

  function seriesEntries(seriesId) {
    const id = String(seriesId || '');
    return {
      sessions: [...sessions.entries()].filter(([, session]) => String(session.seriesId || '') === id),
      cacheKeys: [...cache.entries()].filter(([, entry]) => String(entry?.seriesId || '') === id).map(([key]) => key),
    };
  }

  return {
    cache, preparing, work, sessions,
    cacheKey, cacheTotal, disposeDisk, deleteEntry, trim, releaseSession, clear,
    trackWork, createSession, promote, release, status, seriesEntries,
  };
}

module.exports = { createOnlinePlayback, DEFAULT_MAX_BYTES };

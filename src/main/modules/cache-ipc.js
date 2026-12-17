// SPDX-License-Identifier: GPL-3.0-only
'use strict';

function registerCacheIpc({
  ipc,
  session,
  onlinePlaybackStatus,
  clearOnlineCache,
  compatCacheStatus,
  clearCompatCacheNow,
  compatMaxBytes,
  getCompatEncoder,
  getCompatDir,
}) {
  async function cacheUsageSnapshot() {
    const media = onlinePlaybackStatus();
    const compat = compatCacheStatus();
    let httpBytes = 0;
    try {
      httpBytes = await session.defaultSession.getCacheSize();
    } catch (_) {}
    const mediaBytes = Math.max(0, Number(media?.bytes) || 0);
    const compatBytes = Math.max(0, Number(compat?.bytes) || 0);
    const http = Math.max(0, Number(httpBytes) || 0);
    return {
      success: true,
      media: { bytes: mediaBytes, count: Math.max(0, Number(media?.count) || 0) },
      compat: { bytes: compatBytes, count: Math.max(0, Number(compat?.files) || 0) },
      http: { bytes: http },
      total: mediaBytes + compatBytes + http,
    };
  }

  ipc.handle('compat-cache-status', async () => {
    const st = compatCacheStatus();
    return { success: true, ...st, maxBytes: compatMaxBytes };
  });

  ipc.handle('clear-compat-cache', async () => clearCompatCacheNow());

  ipc.handle('get-cache-usage', async () => {
    try {
      return await cacheUsageSnapshot();
    } catch (_) {
      return { success: false, error: '读取缓存占用失败' };
    }
  });

  ipc.handle('clear-cache', async (_event, category) => {
    const which = String(category || '');
    if (!['media', 'compat', 'http', 'all'].includes(which)) {
      return { success: false, error: '不支持的缓存类型' };
    }
    const before = await cacheUsageSnapshot();
    let warning = '';
    try {
      if (which === 'media' || which === 'all') clearOnlineCache();
      if (which === 'compat' || which === 'all') {
        const result = await clearCompatCacheNow();
        if (result?.success === false) warning = result.error || '部分转码缓存删除失败，请稍后重试';
      }
      if (which === 'http' || which === 'all') await session.defaultSession.clearCache();
    } catch (_) {
      return { success: false, error: '清理缓存失败，请稍后重试' };
    }
    const after = await cacheUsageSnapshot();
    return {
      ...after,
      freed: Math.max(0, (before.total || 0) - (after.total || 0)),
      success: !warning,
      ...(warning ? { error: warning } : {}),
    };
  });

  ipc.handle('decode-capability', async () => ({
    ffmpegEncoder: getCompatEncoder?.() || null,
    compatDir: getCompatDir(),
  }));
}

module.exports = { registerCacheIpc };

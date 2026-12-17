// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sanitizeValue } = require('../../native/diagnostics-sanitizer');

function registerComplianceAndDiagnostics({
  ipc,
  app,
  dialog,
  session,
  store,
  sourceHealth,
  mainLogger,
  clearOnlineCache,
  getMainWindow,
  appVersion,
}) {
  ipc.handle('get-source-health', async () => {
    try {
      return { success: true, data: sourceHealth.getHealthSummary() };
    } catch (error) {
      return { success: false, error: error?.message || '获取片源状态失败' };
    }
  });

  ipc.handle('clear-all-local-data', async (_event, payload = {}) => {
    if (payload?.confirm !== true) {
      return { success: false, error: '需要明确确认后才能清除全部本地数据' };
    }
    const userData = app.getPath('userData');
    const removed = [];
    const safeRemove = (relOrAbs) => {
      const target = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(userData, relOrAbs);
      try {
        if (!fs.existsSync(target)) return;
        fs.rmSync(target, { recursive: true, force: true });
        removed.push(path.basename(target));
      } catch (error) {
        mainLogger?.push?.('clear_data_warn', { file: path.basename(target), error: error?.message });
      }
    };
    try {
      try { clearOnlineCache?.(); } catch {}
      const files = [
        'data.json',
        'data.json.bak',
        'data.json.bak-pre-shard',
        'data.playback.json',
        'data.playback.json.bak',
        'data.series.json',
        'data.tasks.json',
        'data.mergeTasks.json',
        'account-session.bin',
        'account-device.bin',
        'danmaku-client.json',
        'recommend-state.json',
        'source-packs.json',
        'openhongguo',
        'compat-cache',
      ];
      for (const f of files) safeRemove(f);
      try {
        await session?.defaultSession?.clearStorageData?.({
          storages: ['cookies', 'localstorage', 'sessionstorage', 'indexdb', 'cachestorage'],
        });
        await session?.defaultSession?.clearCache?.();
      } catch {}
      try {
        store.init(path.join(userData, 'data.json'));
      } catch {}
      mainLogger?.clear?.();
      return { success: true, removed };
    } catch (error) {
      return { success: false, error: error?.message || '清除本地数据失败' };
    }
  });

  ipc.handle('export-diagnostic-bundle', async (_event, payload = {}) => {
    try {
      const bundle = sanitizeValue({
        exportedAt: new Date().toISOString(),
        app: {
          version: appVersion || app.getVersion?.() || '',
          platform: process.platform,
          arch: process.arch,
          electron: process.versions.electron || '',
          node: process.versions.node || '',
        },
        storage: typeof store.getStorageStats === 'function' ? store.getStorageStats() : null,
        sourceHealth: sourceHealth.getHealthSummary(),
        mainEvents: mainLogger?.list?.() || [],
        rendererEvents: Array.isArray(payload?.rendererEvents) ? payload.rendererEvents.slice(-500) : [],
      });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const defaultPath = path.join(app.getPath('downloads'), `hongguo-diagnostics-${stamp}.json`);
      const win = getMainWindow?.();
      const chosen = await dialog.showSaveDialog(win || undefined, {
        title: '导出脱敏诊断包',
        defaultPath,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (chosen.canceled || !chosen.filePath) {
        return { success: false, canceled: true };
      }
      fs.writeFileSync(chosen.filePath, JSON.stringify(bundle, null, 2), 'utf8');
      return { success: true, filePath: chosen.filePath };
    } catch (error) {
      return { success: false, error: error?.message || '导出诊断包失败' };
    }
  });
}

module.exports = { registerComplianceAndDiagnostics };

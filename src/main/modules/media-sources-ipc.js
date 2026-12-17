// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const { randomUUID } = require('node:crypto');

function registerMediaSourcesIpc({
  ipc,
  store,
  getCurrentSettings,
  enqueueSettings,
  invalidateCustomSource,
  broadcastMediaSourcesChanged,
}) {
  const serialize = (fn) => (typeof enqueueSettings === 'function' ? enqueueSettings : (task) => task())(fn);

  ipc.handle('get-custom-sources', async () => ({
    success: true,
    sources: getCurrentSettings().custom_sources || [],
  }));

  ipc.handle('get-media-sources', async () => ({
    success: true,
    sources: require('../../native/media-sources').getMediaSources(getCurrentSettings()),
  }));

  ipc.handle('set-builtin-source-enabled', (_event, id, enabled) => serialize(async () => {
    try {
      store.saveSettings(
        require('../../native/media-sources').setBuiltinSourceEnabled(getCurrentSettings(), id, enabled),
      );
      broadcastMediaSourcesChanged?.();
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }));

  ipc.handle('save-custom-source', (_event, draft) => serialize(async () => {
    try {
      const source = require('../../native/custom-source').validateSource(draft);
      const settings = getCurrentSettings();
      const sources = settings.custom_sources || [];
      if (source.id && !sources.some((item) => item.id === source.id)) {
        throw new Error('播放源不存在');
      }
      source.id ||= randomUUID();
      const next = sources.some((item) => item.id === source.id)
        ? sources.map((item) => (item.id === source.id ? source : item))
        : [...sources, source];
      store.saveSettings({ ...settings, custom_sources: next });
      await invalidateCustomSource(source.id);
      return { success: true, source };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }));

  ipc.handle('delete-custom-source', (_event, id) => serialize(async () => {
    try {
      const settings = getCurrentSettings();
      if (!(settings.custom_sources || []).some((source) => source.id === id)) {
        throw new Error('播放源不存在');
      }
      store.saveSettings({
        ...settings,
        custom_sources: settings.custom_sources.filter((source) => source.id !== id),
      });
      await invalidateCustomSource(id);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }));

  ipc.handle('test-custom-source', async (_event, draft) => {
    try {
      return await require('../../native/custom-source').testCustomSource(draft);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { registerMediaSourcesIpc };

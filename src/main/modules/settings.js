// 设置：只读与播放源顺序（save-settings 枢纽暂留 main.js，待 context.js 再迁）。
function settingsForRenderer(settings) {
  const copy = { ...settings };
  copy.proxy_password_set = copy.proxy_password_set === true || !!copy.proxy_password;
  delete copy.proxy_password;
  return copy;
}

function registerSettingsRead({ ipc, getCurrentSettings, playbackSourceOrder, store, sdkPlaybackAvailable }) {
  ipc.handle('get-settings', async () => settingsForRenderer(getCurrentSettings()));
  ipc.handle('get-playback-source-order', () => ({
    success: true,
    order: playbackSourceOrder.getSourceOrder(),
    availability: { sdk: sdkPlaybackAvailable() },
  }));
  ipc.handle('set-playback-source-order', (_event, value) => enqueueSettings(async () => {
    try {
      const order = playbackSourceOrder.normalizeSourceOrder(value);
      store.saveSettings({ ...getCurrentSettings(), playback_source_order: order });
      playbackSourceOrder.setSourceOrder(order);
      return { success: true, order, availability: { sdk: sdkPlaybackAvailable() } };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }));
}

let settingsSaveQueue = Promise.resolve();
function enqueueSettings(task) {
  const result = settingsSaveQueue.then(task);
  settingsSaveQueue = result.catch(() => {});
  return result;
}

function registerSettingsWrite({ ipc, saveSettings }) {
  ipc.handle('save-settings', (_event, settings) => enqueueSettings(() => saveSettings(settings)));
}

module.exports = { registerSettingsRead, registerSettingsWrite, enqueueSettings };

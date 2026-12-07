'use strict';
// 统一注册已抽出到 src/main/modules 的 IPC 模块（单一装配点）。
const { registerAnnouncements } = require('./modules/announcements');
const { registerSourcePack } = require('./modules/source-pack');
const { registerSettingsRead, registerSettingsWrite } = require('./modules/settings');
const { registerAppInfoRead } = require('./modules/app-info');

function registerAll(ctx) {
  registerAnnouncements({
    ipc: ctx.ipc,
    store: ctx.store,
    version: ctx.appVersion,
    axios: ctx.axios,
    isEnabled: ctx.announcementsEnabled,
    sendToRenderer: ctx.sendToRenderer,
  });
  registerSourcePack({ ipc: ctx.ipc, getService: ctx.getSourcePack, sendToRenderer: ctx.sendToRenderer });
  registerSettingsRead({
    ipc: ctx.ipc,
    getCurrentSettings: ctx.getCurrentSettings,
    playbackSourceOrder: ctx.playbackSourceOrder,
    store: ctx.store,
    sdkPlaybackAvailable: ctx.sdkPlaybackAvailable,
  });
  registerSettingsWrite({ ipc: ctx.ipc, saveSettings: ctx.saveSettings });
  registerAppInfoRead({ ipc: ctx.ipc, getMainWindow: ctx.getMainWindow });
}

module.exports = { registerAll };

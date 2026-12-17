'use strict';
// 统一注册已抽出到 src/main/modules 的 IPC 模块（单一装配点）。
const { registerAnnouncements } = require('./modules/announcements');
const { registerSourcePack } = require('./modules/source-pack');
const { registerSettingsRead, registerSettingsWrite } = require('./modules/settings');
const { registerAppInfoRead } = require('./modules/app-info');
const { registerComplianceAndDiagnostics } = require('./modules/compliance-diagnostics');
const { registerMediaSourcesIpc } = require('./modules/media-sources-ipc');
const { registerAccountSocialIpc } = require('./modules/account-social-ipc');
const { registerCastingIpc } = require('./modules/casting-ipc');
const { registerCacheIpc } = require('./modules/cache-ipc');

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
  if (ctx.app && ctx.dialog && ctx.sourceHealth) {
    registerComplianceAndDiagnostics({
      ipc: ctx.ipc,
      app: ctx.app,
      dialog: ctx.dialog,
      session: ctx.session,
      store: ctx.store,
      sourceHealth: ctx.sourceHealth,
      mainLogger: ctx.mainLogger,
      clearOnlineCache: ctx.clearOnlineCache,
      getMainWindow: ctx.getMainWindow,
      appVersion: ctx.appVersion,
    });
  }
  if (ctx.invalidateCustomSource) {
    registerMediaSourcesIpc({
      ipc: ctx.ipc,
      store: ctx.store,
      getCurrentSettings: ctx.getCurrentSettings,
      enqueueSettings: ctx.enqueueSettings,
      invalidateCustomSource: ctx.invalidateCustomSource,
      broadcastMediaSourcesChanged: ctx.broadcastMediaSourcesChanged,
    });
  }
  if (ctx.getAccountHost) {
    registerAccountSocialIpc({
      ipc: ctx.ipc,
      getMainWindow: ctx.getMainWindow,
      getAccountHost: ctx.getAccountHost,
    });
  }
  if (ctx.getCasting && ctx.castFileRefs) {
    registerCastingIpc({
      ipc: ctx.ipc,
      getCasting: ctx.getCasting,
      castFileRefs: ctx.castFileRefs,
      mediaAccess: ctx.mediaAccess,
      streamScheme: ctx.streamScheme,
      onlineSessions: ctx.onlineSessions,
      disposeOnlineDisk: ctx.disposeOnlineDisk,
    });
  }
  if (ctx.compatCacheStatus && ctx.clearCompatCacheNow) {
    registerCacheIpc({
      ipc: ctx.ipc,
      session: ctx.session,
      onlinePlaybackStatus: ctx.onlinePlaybackStatus,
      clearOnlineCache: ctx.clearOnlineCache,
      compatCacheStatus: ctx.compatCacheStatus,
      clearCompatCacheNow: ctx.clearCompatCacheNow,
      compatMaxBytes: ctx.compatMaxBytes,
      getCompatEncoder: ctx.getCompatEncoder,
      getCompatDir: ctx.getCompatDir,
    });
  }
}

module.exports = { registerAll };

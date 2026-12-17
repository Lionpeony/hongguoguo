'use strict';
// 主进程共享上下文：集中跨模块依赖与惰性访问器。
// 未来的核心模块（playback/download/merge/transcode）也通过 ctx 取共享状态，避免互相 require 成环。
function createMainContext(parts) {
  if (!parts || !parts.ipc) throw new Error('createMainContext 需要 ipc');
  return {
    ipc: parts.ipc,
    store: parts.store,
    axios: parts.axios,
    appVersion: parts.appVersion,
    announcementsEnabled: parts.announcementsEnabled,
    sendToRenderer: parts.sendToRenderer,
    getSourcePack: parts.getSourcePack,
    getCurrentSettings: parts.getCurrentSettings,
    getMainWindow: parts.getMainWindow,
    playbackSourceOrder: parts.playbackSourceOrder,
    sdkPlaybackAvailable: parts.sdkPlaybackAvailable,
    saveSettings: parts.saveSettings,
    app: parts.app,
    dialog: parts.dialog,
    session: parts.session,
    sourceHealth: parts.sourceHealth,
    mainLogger: parts.mainLogger,
    clearOnlineCache: parts.clearOnlineCache,
    enqueueSettings: parts.enqueueSettings,
    invalidateCustomSource: parts.invalidateCustomSource,
    broadcastMediaSourcesChanged: parts.broadcastMediaSourcesChanged,
    getAccountHost: parts.getAccountHost,
    getCasting: parts.getCasting,
    castFileRefs: parts.castFileRefs,
    mediaAccess: parts.mediaAccess,
    streamScheme: parts.streamScheme,
    onlineSessions: parts.onlineSessions,
    disposeOnlineDisk: parts.disposeOnlineDisk,
    onlinePlaybackStatus: parts.onlinePlaybackStatus,
    compatCacheStatus: parts.compatCacheStatus,
    clearCompatCacheNow: parts.clearCompatCacheNow,
    compatMaxBytes: parts.compatMaxBytes,
    getCompatEncoder: parts.getCompatEncoder,
    getCompatDir: parts.getCompatDir,
  };
}

module.exports = { createMainContext };

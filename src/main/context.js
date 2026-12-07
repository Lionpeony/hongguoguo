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
  };
}

module.exports = { createMainContext };

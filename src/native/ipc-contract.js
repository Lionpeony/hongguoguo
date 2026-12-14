'use strict';
// IPC 单一契约：方法名、通道名、参数上限与少量类型约束。
// main 注册、preload 生成、契约检查都以此为准。
// 修改后运行：npm run gen:preload && npm run check:ipc
const METHODS = [
  { method: 'getPublicDetails', channel: 'get-public-details', kind: 'invoke', arity: 2 },
  { method: 'getPcComments', channel: 'get-pc-comments', kind: 'invoke', arity: 1 },
  { method: 'accountHostStatus', channel: 'account-host-status', kind: 'invoke', arity: 0 },
  { method: 'accountHostQrStart', channel: 'account-host-qr-start', kind: 'invoke', arity: 0 },
  { method: 'accountHostQrPoll', channel: 'account-host-qr-poll', kind: 'invoke', arity: 1 },
  { method: 'accountHostQrCommit', channel: 'account-host-qr-commit', kind: 'invoke', arity: 1 },
  { method: 'accountHostQrCancel', channel: 'account-host-qr-cancel', kind: 'invoke', arity: 1 },
  { method: 'accountHostSendCode', channel: 'account-host-send-code', kind: 'invoke', arity: 1 },
  { method: 'accountHostLogin', channel: 'account-host-login', kind: 'invoke', arity: 2 },
  { method: 'accountHostContinue', channel: 'account-host-continue', kind: 'invoke', arity: 0 },
  { method: 'accountHostLogout', channel: 'account-host-logout', kind: 'invoke', arity: 0 },
  { method: 'publishSocial', channel: 'publish-social', kind: 'invoke', arity: 1 },
  { method: 'deleteSocialComment', channel: 'delete-social-comment', kind: 'invoke', arity: 1 },
  { method: 'getEpisodeComments', channel: 'get-episode-comments', kind: 'invoke', arity: 1 },
  { method: 'getEpisodeDanmaku', channel: 'get-episode-danmaku', kind: 'invoke', arity: 1 },
  { method: 'onTextExportDone', channel: 'text-export-done', kind: 'event' },
  { method: 'setStealthMode', channel: 'set-stealth-mode', kind: 'invoke', arity: 1 },
  { method: 'setFloatingPlayerAspectRatio', channel: 'floating-player-aspect-ratio', kind: 'send', arity: 2, shape: 'aspect-ratio' },
  { method: 'getBossKeyState', channel: 'get-boss-key-state', kind: 'invoke', arity: 0 },
  { method: 'setBossKey', channel: 'set-boss-key', kind: 'invoke', arity: 1 },
  { method: 'onBossKeyState', channel: 'boss-key-state', kind: 'event' },
  { method: 'onStealthState', channel: 'stealth-state', kind: 'event' },
  { method: 'checkAnnouncements', channel: 'check-announcements', kind: 'invoke', arity: 1 },
  { method: 'getCurrentAnnouncement', channel: 'get-current-announcement', kind: 'invoke', arity: 0 },
  { method: 'acknowledgeAnnouncement', channel: 'acknowledge-announcement', kind: 'invoke', arity: 1 },
  { method: 'dismissAnnouncement', channel: 'dismiss-announcement', kind: 'invoke', arity: 1 },
  { method: 'getAnnouncementPreferences', channel: 'get-announcement-preferences', kind: 'invoke', arity: 0 },
  { method: 'setAnnouncementPreferences', channel: 'set-announcement-preferences', kind: 'invoke', arity: 1 },
  { method: 'onAnnouncementPreferences', channel: 'announcement-preferences-changed', kind: 'event' },
  { method: 'getSourcePackStatus', channel: 'get-source-pack-status', kind: 'invoke', arity: 0 },
  { method: 'setSourcePackEnabled', channel: 'set-source-pack-enabled', kind: 'invoke', arity: 1 },
  { method: 'checkSourcePack', channel: 'check-source-pack', kind: 'invoke', arity: 0 },
  { method: 'rollbackSourcePack', channel: 'rollback-source-pack', kind: 'invoke', arity: 0 },
  { method: 'getPlaybackSourceOrder', channel: 'get-playback-source-order', kind: 'invoke', arity: 0 },
  { method: 'setPlaybackSourceOrder', channel: 'set-playback-source-order', kind: 'invoke', arity: 1 },
  { method: 'onSourcePackStatus', channel: 'source-pack-status', kind: 'event' },
  { method: 'checkAppUpdate', channel: 'check-app-update', kind: 'invoke', arity: 0 },
  { method: 'openAppUpdate', channel: 'open-app-update', kind: 'invoke', arity: 0 },
  { method: 'getAppUpdateState', channel: 'get-app-update-state', kind: 'invoke', arity: 0 },
  { method: 'downloadAppUpdate', channel: 'download-app-update', kind: 'invoke', arity: 0 },
  { method: 'cancelAppUpdate', channel: 'cancel-app-update', kind: 'invoke', arity: 0 },
  { method: 'installAppUpdate', channel: 'install-app-update', kind: 'invoke', arity: 0 },
  { method: 'onAppUpdateState', channel: 'app-update-state', kind: 'event' },
  { method: 'onAppUpdatePreference', channel: 'app-update-preference', kind: 'event' },
  { method: 'getAppInfo', channel: 'get-app-info', kind: 'invoke', arity: 0 },
  { method: 'setInterfaceLanguage', channel: 'set-interface-language', kind: 'invoke', arity: 1 },
  { method: 'openExternalUrl', channel: 'open-external-url', kind: 'invoke', arity: 1 },
  { method: 'hongguoResolve', channel: 'hongguo-resolve', kind: 'invoke', arity: 1 },
  { method: 'hongguoDownloadBatch', channel: 'hongguo-download-batch', kind: 'invoke', arity: 1 },
  { method: 'downloadSeriesToNas', channel: 'download-series-to-nas', kind: 'invoke', arity: 3 },
  { method: 'onNasExportDone', channel: 'nas-export-done', kind: 'event' },
  { method: 'searchSeries', channel: 'search-series', kind: 'invoke', arity: 2 },
  { method: 'searchSeriesMore', channel: 'search-series-more', kind: 'invoke', arity: 2 },
  { method: 'findSeriesSequels', channel: 'find-series-sequels', kind: 'invoke', arity: 2 },
  { method: 'searchResolve', channel: 'search-resolve', kind: 'invoke', arity: 2 },
  { method: 'searchWindowShow', channel: 'search-window-show', kind: 'invoke', arity: 2 },
  { method: 'getSeriesList', channel: 'get-series-list', kind: 'invoke', arity: 1 },
  { method: 'forgetSeries', channel: 'forget-series', kind: 'invoke', arity: 2 },
  { method: 'removeWatchHistory', channel: 'remove-watch-history', kind: 'invoke', arity: 1 },
  { method: 'cleanupWatchedEpisode', channel: 'cleanup-watched-episode', kind: 'invoke', arity: 2 },
  { method: 'removeSeries', channel: 'remove-series', kind: 'invoke', arity: 1 },
  { method: 'purgeEmptySeries', channel: 'purge-empty-series', kind: 'invoke', arity: 0 },
  { method: 'restoreDismissedSeries', channel: 'restore-dismissed-series', kind: 'invoke', arity: 0 },
  { method: 'dismissedCount', channel: 'dismissed-count', kind: 'invoke', arity: 0 },
  { method: 'rescanDownloads', channel: 'rescan-downloads', kind: 'invoke', arity: 0 },
  { method: 'prepareOnlinePlay', channel: 'prepare-online-play', kind: 'invoke', arity: 1 },
  { method: 'promoteOnlinePlay', channel: 'promote-online-play', kind: 'invoke', arity: 1 },
  { method: 'releaseOnlinePlay', channel: 'release-online-play', kind: 'invoke', arity: 1 },
  { method: 'onlineCacheStatus', channel: 'online-cache-status', kind: 'invoke', arity: 0 },
  { method: 'discoverCastDevices', channel: 'discover-cast-devices', kind: 'invoke', arity: 0 },
  { method: 'startCasting', channel: 'start-casting', kind: 'invoke', arity: 1 },
  { method: 'controlCasting', channel: 'control-casting', kind: 'invoke', arity: 1 },
  { method: 'clearSeriesPlaybackCache', channel: 'clear-series-playback-cache', kind: 'invoke', arity: 1 },
  { method: 'clearOnlineCache', channel: 'clear-online-cache', kind: 'invoke', arity: 0 },
  { method: 'onOnlinePlayProgress', channel: 'online-play-progress', kind: 'event' },
  { method: 'transcodeForPlayback', channel: 'transcode-for-playback', kind: 'invoke', arity: 1 },
  { method: 'cancelTranscodeForPlayback', channel: 'cancel-transcode-for-playback', kind: 'invoke', arity: 1 },
  { method: 'compatCacheStatus', channel: 'compat-cache-status', kind: 'invoke', arity: 0 },
  { method: 'clearCompatCache', channel: 'clear-compat-cache', kind: 'invoke', arity: 0 },
  { method: 'decodeCapability', channel: 'decode-capability', kind: 'invoke', arity: 0 },
  { method: 'onTranscodeProgress', channel: 'transcode-progress', kind: 'event' },
  { method: 'getCustomSources', channel: 'get-custom-sources', kind: 'invoke', arity: 0 },
  { method: 'saveCustomSource', channel: 'save-custom-source', kind: 'invoke', arity: 1 },
  { method: 'deleteCustomSource', channel: 'delete-custom-source', kind: 'invoke', arity: 1 },
  { method: 'testCustomSource', channel: 'test-custom-source', kind: 'invoke', arity: 1 },
  { method: 'getMediaSources', channel: 'get-media-sources', kind: 'invoke', arity: 0 },
  { method: 'setBuiltinSourceEnabled', channel: 'set-builtin-source-enabled', kind: 'invoke', arity: 2 },
  { method: 'onMediaSourcesChanged', channel: 'media-sources-changed', kind: 'event' },
  { method: 'browseCategories', channel: 'browse-categories', kind: 'invoke', arity: 0 },
  { method: 'browseList', channel: 'browse-list', kind: 'invoke', arity: 1 },
  { method: 'getRecommendFeed', channel: 'recommend-feed', kind: 'invoke', arity: 1 },
  { method: 'getNewReleases', channel: 'get-new-releases', kind: 'invoke', arity: 1 },
  { method: 'playSeries', channel: 'play-series', kind: 'invoke', arity: 1 },
  { method: 'onNavigate', channel: 'navigate', kind: 'event' },
  { method: 'getSeriesProgress', channel: 'get-series-progress', kind: 'invoke', arity: 0 },
  { method: 'warmSeriesProgress', channel: 'warm-series-progress', kind: 'invoke', arity: 1 },
  { method: 'getSeriesEpisodes', channel: 'get-series-episodes', kind: 'invoke', arity: 1 },
  { method: 'downloadSingleEpisode', channel: 'download-single-episode', kind: 'invoke', arity: 3 },
  { method: 'downloadFollowingEpisodes', channel: 'download-following-episodes', kind: 'invoke', arity: 3 },
  { method: 'savePlaybackPosition', channel: 'save-playback-position', kind: 'invoke', arity: 4 },
  { method: 'getPlaybackPosition', channel: 'get-playback-position', kind: 'invoke', arity: 1 },
  { method: 'getWatchHistory', channel: 'get-watch-history', kind: 'invoke', arity: 0 },
  { method: 'refreshWatchHistory', channel: 'refresh-watch-history', kind: 'invoke', arity: 1 },
  { method: 'checkWatchHistoryItem', channel: 'check-watch-history-item', kind: 'invoke', arity: 1 },
  { method: 'acknowledgeWatchUpdates', channel: 'acknowledge-watch-updates', kind: 'invoke', arity: 2 },
  { method: 'onWatchHistoryUpdated', channel: 'watch-history-updated', kind: 'event' },
  { method: 'onWatchHistoryProgress', channel: 'watch-history-progress', kind: 'event' },
  { method: 'getAccountStatus', channel: 'get-account-status', kind: 'invoke', arity: 0 },
  { method: 'openAccountWebLogin', channel: 'open-account-web-login', kind: 'invoke', arity: 0 },
  { method: 'startAccountLogin', channel: 'start-account-login', kind: 'invoke', arity: 0 },
  { method: 'pollAccountLogin', channel: 'poll-account-login', kind: 'invoke', arity: 1 },
  { method: 'cancelAccountLogin', channel: 'cancel-account-login', kind: 'invoke', arity: 1 },
  { method: 'logoutAccount', channel: 'logout-account', kind: 'invoke', arity: 0 },
  { method: 'getAccountHistory', channel: 'get-account-history', kind: 'invoke', arity: 1 },
  { method: 'getAccountFavorites', channel: 'get-account-favorites', kind: 'invoke', arity: 1 },
  { method: 'setAccountFavorite', channel: 'set-account-favorite', kind: 'invoke', arity: 2 },
  { method: 'moveAccountFavorite', channel: 'move-account-favorite', kind: 'invoke', arity: 1 },
  { method: 'uploadAccountProgress', channel: 'upload-account-progress', kind: 'invoke', arity: 1 },
  { method: 'getAccountReservations', channel: 'get-account-reservations', kind: 'invoke', arity: 0 },
  { method: 'playAccountFavorite', channel: 'play-account-favorite', kind: 'invoke', arity: 1 },
  { method: 'playAccountHistory', channel: 'play-account-history', kind: 'invoke', arity: 1 },
  { method: 'onAccountUpdated', channel: 'account-updated', kind: 'event' },
  { method: 'getFfmpegStatus', channel: 'get-ffmpeg-status', kind: 'invoke', arity: 0 },
  { method: 'mergeSeries', channel: 'merge-series', kind: 'invoke', arity: 3 },
  { method: 'cancelMerge', channel: 'cancel-merge', kind: 'invoke', arity: 1 },
  { method: 'getMergeTasks', channel: 'get-merge-tasks', kind: 'invoke', arity: 0 },
  { method: 'deleteMergeTask', channel: 'delete-merge-task', kind: 'invoke', arity: 1 },
  { method: 'onMergeProgress', channel: 'merge-progress', kind: 'event' },
  { method: 'onMergeTaskAdded', channel: 'merge-task-added', kind: 'event' },
  { method: 'onMergeCompleted', channel: 'merge-completed', kind: 'event' },
  { method: 'onMergeFailed', channel: 'merge-failed', kind: 'event' },
  { method: 'selectFolder', channel: 'select-folder', kind: 'invoke', arity: 0 },
  { method: 'getWindowLayout', channel: 'get-window-layout', kind: 'invoke', arity: 0 },
  { method: 'setWindowLayout', channel: 'set-window-layout', kind: 'invoke', arity: 1 },
  { method: 'setWindowChrome', channel: 'set-window-chrome', kind: 'invoke', arity: 1 },
  { method: 'changeWindowZoom', channel: 'change-window-zoom', kind: 'invoke', arity: 1 },
  { method: 'onInterfaceZoomChanged', channel: 'interface-zoom-changed', kind: 'event' },
  { method: 'getAlwaysOnTop', channel: 'get-always-on-top', kind: 'invoke', arity: 0 },
  { method: 'setAlwaysOnTop', channel: 'set-always-on-top', kind: 'invoke', arity: 1 },
  { method: 'windowControl', channel: 'window-control', kind: 'invoke', arity: 1 },
  { method: 'setEpisodePanelOpen', channel: 'set-episode-panel-open', kind: 'invoke', arity: 1 },
  { method: 'getSettings', channel: 'get-settings', kind: 'invoke', arity: 0 },
  { method: 'saveSettings', channel: 'save-settings', kind: 'invoke', arity: 1 },
  { method: 'onStorageError', channel: 'storage-error', kind: 'event' },
  { method: 'getProxyStatus', channel: 'get-proxy-status', kind: 'invoke', arity: 0 },
  { method: 'testProxy', channel: 'test-proxy', kind: 'invoke', arity: 1 },
  { method: 'getDownloadTasks', channel: 'get-download-tasks', kind: 'invoke', arity: 1 },
  { method: 'deleteTask', channel: 'delete-task', kind: 'invoke', arity: 1 },
  { method: 'deleteTasks', channel: 'delete-tasks', kind: 'invoke', arity: 1 },
  { method: 'deleteTaskWithFiles', channel: 'delete-task', kind: 'invoke', arity: 2, shape: 'files-option' },
  { method: 'deleteTasksWithFiles', channel: 'delete-tasks', kind: 'invoke', arity: 2, shape: 'files-option' },
  { method: 'deleteSeriesFiles', channel: 'delete-series-files', kind: 'invoke', arity: 2 },
  { method: 'deleteEpisodeFile', channel: 'delete-episode-file', kind: 'invoke', arity: 2 },
  { method: 'getStorageUsage', channel: 'get-storage-usage', kind: 'invoke', arity: 0 },
  { method: 'deleteAllDownloaded', channel: 'delete-all-downloaded', kind: 'invoke', arity: 0 },
  { method: 'stopDownload', channel: 'stop-download', kind: 'invoke', arity: 1 },
  { method: 'retryTask', channel: 'retry-task', kind: 'invoke', arity: 1 },
  { method: 'retryTasks', channel: 'retry-tasks', kind: 'invoke', arity: 1 },
  { method: 'openFolder', channel: 'open-folder', kind: 'invoke', arity: 1 },
  { method: 'showInFolder', channel: 'show-in-folder', kind: 'invoke', arity: 1 },
  { method: 'openEpisodeExternal', channel: 'open-episode-external', kind: 'invoke', arity: 2 },
  { method: 'pauseAll', channel: 'pause-all', kind: 'invoke', arity: 0 },
  { method: 'resumeAll', channel: 'resume-all', kind: 'invoke', arity: 0 },
  { method: 'getQueueStatus', channel: 'get-queue-status', kind: 'invoke', arity: 0 },
  { method: 'onDownloadProgress', channel: 'download-progress', kind: 'event' },
  { method: 'onDownloadTaskAdded', channel: 'download-task-added', kind: 'event' },
  { method: 'onDownloadCompleted', channel: 'download-completed', kind: 'event' },
  { method: 'onDownloadFailed', channel: 'download-failed', kind: 'event' },
  { method: 'onDownloadStopped', channel: 'download-stopped', kind: 'event' },
  { method: 'onDownloadQueueChanged', channel: 'download-queue-changed', kind: 'event' },
  { method: 'deleteSocialCommentStatus', channel: 'delete-social-comment-status', kind: 'invoke', arity: 1 },
];

const INVOKE_BY_CHANNEL = new Map();
for (const entry of METHODS) {
  if (entry.kind !== 'invoke') continue;
  const current = INVOKE_BY_CHANNEL.get(entry.channel);
  const arity = entry.arity ?? 0;
  if (!current || arity > current.arity) {
    INVOKE_BY_CHANNEL.set(entry.channel, { ...entry, arity });
  }
}

const TYPE_CHECKS = {
  string: value => typeof value === 'string',
  number: value => typeof value === 'number' && Number.isFinite(value),
  boolean: value => typeof value === 'boolean',
  object: value => value !== null && typeof value === 'object' && !Array.isArray(value),
  array: value => Array.isArray(value),
};

// 只给参数形状明确的通道声明类型；未声明的仅校验参数个数。
const ARG_TYPES = {
  'set-stealth-mode': ['boolean'],
  'set-source-pack-enabled': ['boolean'],
  'set-playback-source-order': ['array'],
  'set-interface-language': ['string'],
  'open-external-url': ['string'],
  'set-window-layout': ['string'],
  'set-window-chrome': ['string'],
  'change-window-zoom': ['string'],
  'window-control': ['string'],
  'set-episode-panel-open': ['boolean'],
  'set-always-on-top': ['boolean'],
  'set-builtin-source-enabled': ['string', 'boolean'],
  'save-settings': ['object'],
  'prepare-online-play': ['object'],
  'promote-online-play': ['object'],
  'release-online-play': ['object'],
  'transcode-for-playback': ['object'],
  'cancel-transcode-for-playback': ['object'],
  'hongguo-download-batch': ['object'],
  'download-series-to-nas': ['string', 'string', 'object'],
  'merge-series': ['string', 'string', 'object'],
};

function matchesType(value, type) {
  if (value === undefined) return true;
  const check = TYPE_CHECKS[type];
  return check ? check(value) : true;
}

function assertInvokeChannel(channel) {
  if (!INVOKE_BY_CHANNEL.has(channel)) {
    throw new Error(`IPC 契约缺少通道：${channel}`);
  }
}

function validateInvokeArgs(channel, args) {
  const spec = INVOKE_BY_CHANNEL.get(channel);
  if (!spec) return;
  if (args.length > spec.arity) {
    throw new Error(`IPC 参数过多：${channel}（期望 ${spec.arity}，实际 ${args.length}）`);
  }
  const types = ARG_TYPES[channel];
  if (!types) return;
  for (let index = 0; index < Math.min(args.length, types.length); index += 1) {
    if (!matchesType(args[index], types[index])) {
      throw new Error(`IPC 参数类型错误：${channel}[${index}] 应为 ${types[index]}`);
    }
  }
}

module.exports = { METHODS, INVOKE_BY_CHANNEL, ARG_TYPES, assertInvokeChannel, validateInvokeArgs };

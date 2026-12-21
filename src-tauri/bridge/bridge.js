// AUTO-GENERATED FILE. 由 scripts/gen-tauri-bridge.cjs 生成，请勿手改。
// 在页面脚本之前注入，提供与 preload.js 同形的 window.electronAPI。
(function () {
  if (window.electronAPI) return;
  var METHODS = [{"method":"getPublicDetails","channel":"get-public-details","kind":"invoke","arity":2,"shape":null},{"method":"getSeriesProducer","channel":"get-series-producer","kind":"invoke","arity":1,"shape":null},{"method":"getPcComments","channel":"get-pc-comments","kind":"invoke","arity":1,"shape":null},{"method":"accountHostStatus","channel":"account-host-status","kind":"invoke","arity":0,"shape":null},{"method":"accountHostQrStart","channel":"account-host-qr-start","kind":"invoke","arity":0,"shape":null},{"method":"accountHostQrPoll","channel":"account-host-qr-poll","kind":"invoke","arity":1,"shape":null},{"method":"accountHostQrCommit","channel":"account-host-qr-commit","kind":"invoke","arity":1,"shape":null},{"method":"accountHostQrCancel","channel":"account-host-qr-cancel","kind":"invoke","arity":1,"shape":null},{"method":"accountHostSendCode","channel":"account-host-send-code","kind":"invoke","arity":1,"shape":null},{"method":"accountHostLogin","channel":"account-host-login","kind":"invoke","arity":2,"shape":null},{"method":"accountHostContinue","channel":"account-host-continue","kind":"invoke","arity":0,"shape":null},{"method":"accountHostLogout","channel":"account-host-logout","kind":"invoke","arity":0,"shape":null},{"method":"publishSocial","channel":"publish-social","kind":"invoke","arity":1,"shape":null},{"method":"deleteSocialComment","channel":"delete-social-comment","kind":"invoke","arity":1,"shape":null},{"method":"getEpisodeComments","channel":"get-episode-comments","kind":"invoke","arity":1,"shape":null},{"method":"getEpisodeDanmaku","channel":"get-episode-danmaku","kind":"invoke","arity":1,"shape":null},{"method":"onTextExportDone","channel":"text-export-done","kind":"event","arity":null,"shape":null},{"method":"setStealthMode","channel":"set-stealth-mode","kind":"invoke","arity":1,"shape":null},{"method":"setFloatingPlayerAspectRatio","channel":"floating-player-aspect-ratio","kind":"send","arity":2,"shape":"aspect-ratio"},{"method":"getWindowOpacity","channel":"get-window-opacity","kind":"invoke","arity":0,"shape":null},{"method":"setWindowOpacity","channel":"set-window-opacity","kind":"invoke","arity":1,"shape":null},{"method":"onWindowOpacityChanged","channel":"window-opacity-changed","kind":"event","arity":null,"shape":null},{"method":"getMousePassthrough","channel":"get-mouse-passthrough","kind":"invoke","arity":0,"shape":null},{"method":"setMousePassthrough","channel":"set-mouse-passthrough","kind":"invoke","arity":1,"shape":null},{"method":"toggleMousePassthrough","channel":"toggle-mouse-passthrough","kind":"invoke","arity":0,"shape":null},{"method":"setMousePassthroughKey","channel":"set-mouse-passthrough-key","kind":"invoke","arity":1,"shape":null},{"method":"onMousePassthroughState","channel":"mouse-passthrough-state","kind":"event","arity":null,"shape":null},{"method":"setKeepAwake","channel":"set-keep-awake","kind":"invoke","arity":1,"shape":null},{"method":"getPortraitFit","channel":"get-portrait-fit","kind":"invoke","arity":0,"shape":null},{"method":"fitPortraitWindow","channel":"fit-portrait-window","kind":"invoke","arity":1,"shape":null},{"method":"onPortraitFitState","channel":"portrait-fit-state","kind":"event","arity":null,"shape":null},{"method":"saveVideoScreenshot","channel":"save-video-screenshot","kind":"invoke","arity":1,"shape":null},{"method":"hideToTray","channel":"hide-to-tray","kind":"invoke","arity":0,"shape":null},{"method":"dislikeSeries","channel":"dislike-series","kind":"invoke","arity":2,"shape":null},{"method":"saveTastePreferences","channel":"save-taste-preferences","kind":"invoke","arity":1,"shape":null},{"method":"getBossKeyState","channel":"get-boss-key-state","kind":"invoke","arity":0,"shape":null},{"method":"setBossKey","channel":"set-boss-key","kind":"invoke","arity":1,"shape":null},{"method":"onBossKeyState","channel":"boss-key-state","kind":"event","arity":null,"shape":null},{"method":"onStealthState","channel":"stealth-state","kind":"event","arity":null,"shape":null},{"method":"checkAnnouncements","channel":"check-announcements","kind":"invoke","arity":1,"shape":null},{"method":"getCurrentAnnouncement","channel":"get-current-announcement","kind":"invoke","arity":0,"shape":null},{"method":"acknowledgeAnnouncement","channel":"acknowledge-announcement","kind":"invoke","arity":1,"shape":null},{"method":"dismissAnnouncement","channel":"dismiss-announcement","kind":"invoke","arity":1,"shape":null},{"method":"getAnnouncementPreferences","channel":"get-announcement-preferences","kind":"invoke","arity":0,"shape":null},{"method":"setAnnouncementPreferences","channel":"set-announcement-preferences","kind":"invoke","arity":1,"shape":null},{"method":"onAnnouncementPreferences","channel":"announcement-preferences-changed","kind":"event","arity":null,"shape":null},{"method":"getSourcePackStatus","channel":"get-source-pack-status","kind":"invoke","arity":0,"shape":null},{"method":"setSourcePackEnabled","channel":"set-source-pack-enabled","kind":"invoke","arity":1,"shape":null},{"method":"checkSourcePack","channel":"check-source-pack","kind":"invoke","arity":0,"shape":null},{"method":"rollbackSourcePack","channel":"rollback-source-pack","kind":"invoke","arity":0,"shape":null},{"method":"getPlaybackSourceOrder","channel":"get-playback-source-order","kind":"invoke","arity":0,"shape":null},{"method":"setPlaybackSourceOrder","channel":"set-playback-source-order","kind":"invoke","arity":1,"shape":null},{"method":"onSourcePackStatus","channel":"source-pack-status","kind":"event","arity":null,"shape":null},{"method":"checkAppUpdate","channel":"check-app-update","kind":"invoke","arity":0,"shape":null},{"method":"openAppUpdate","channel":"open-app-update","kind":"invoke","arity":0,"shape":null},{"method":"getAppUpdateState","channel":"get-app-update-state","kind":"invoke","arity":0,"shape":null},{"method":"downloadAppUpdate","channel":"download-app-update","kind":"invoke","arity":0,"shape":null},{"method":"cancelAppUpdate","channel":"cancel-app-update","kind":"invoke","arity":0,"shape":null},{"method":"installAppUpdate","channel":"install-app-update","kind":"invoke","arity":0,"shape":null},{"method":"onAppUpdateState","channel":"app-update-state","kind":"event","arity":null,"shape":null},{"method":"onAppUpdatePreference","channel":"app-update-preference","kind":"event","arity":null,"shape":null},{"method":"getAppInfo","channel":"get-app-info","kind":"invoke","arity":0,"shape":null},{"method":"setInterfaceLanguage","channel":"set-interface-language","kind":"invoke","arity":1,"shape":null},{"method":"openExternalUrl","channel":"open-external-url","kind":"invoke","arity":1,"shape":null},{"method":"hongguoResolve","channel":"hongguo-resolve","kind":"invoke","arity":1,"shape":null},{"method":"hongguoDownloadBatch","channel":"hongguo-download-batch","kind":"invoke","arity":1,"shape":null},{"method":"downloadSeriesToNas","channel":"download-series-to-nas","kind":"invoke","arity":3,"shape":null},{"method":"onNasExportDone","channel":"nas-export-done","kind":"event","arity":null,"shape":null},{"method":"searchSeries","channel":"search-series","kind":"invoke","arity":2,"shape":null},{"method":"searchSeriesMore","channel":"search-series-more","kind":"invoke","arity":2,"shape":null},{"method":"findSeriesSequels","channel":"find-series-sequels","kind":"invoke","arity":2,"shape":null},{"method":"searchResolve","channel":"search-resolve","kind":"invoke","arity":2,"shape":null},{"method":"searchWindowShow","channel":"search-window-show","kind":"invoke","arity":2,"shape":null},{"method":"getSeriesList","channel":"get-series-list","kind":"invoke","arity":1,"shape":null},{"method":"forgetSeries","channel":"forget-series","kind":"invoke","arity":2,"shape":null},{"method":"removeWatchHistory","channel":"remove-watch-history","kind":"invoke","arity":1,"shape":null},{"method":"cleanupWatchedEpisode","channel":"cleanup-watched-episode","kind":"invoke","arity":2,"shape":null},{"method":"removeSeries","channel":"remove-series","kind":"invoke","arity":1,"shape":null},{"method":"purgeEmptySeries","channel":"purge-empty-series","kind":"invoke","arity":0,"shape":null},{"method":"restoreDismissedSeries","channel":"restore-dismissed-series","kind":"invoke","arity":0,"shape":null},{"method":"dismissedCount","channel":"dismissed-count","kind":"invoke","arity":0,"shape":null},{"method":"rescanDownloads","channel":"rescan-downloads","kind":"invoke","arity":0,"shape":null},{"method":"prepareOnlinePlay","channel":"prepare-online-play","kind":"invoke","arity":1,"shape":null},{"method":"promoteOnlinePlay","channel":"promote-online-play","kind":"invoke","arity":1,"shape":null},{"method":"releaseOnlinePlay","channel":"release-online-play","kind":"invoke","arity":1,"shape":null},{"method":"onlineCacheStatus","channel":"online-cache-status","kind":"invoke","arity":0,"shape":null},{"method":"discoverCastDevices","channel":"discover-cast-devices","kind":"invoke","arity":0,"shape":null},{"method":"startCasting","channel":"start-casting","kind":"invoke","arity":1,"shape":null},{"method":"controlCasting","channel":"control-casting","kind":"invoke","arity":1,"shape":null},{"method":"clearSeriesPlaybackCache","channel":"clear-series-playback-cache","kind":"invoke","arity":1,"shape":null},{"method":"clearOnlineCache","channel":"clear-online-cache","kind":"invoke","arity":0,"shape":null},{"method":"onOnlinePlayProgress","channel":"online-play-progress","kind":"event","arity":null,"shape":null},{"method":"transcodeForPlayback","channel":"transcode-for-playback","kind":"invoke","arity":1,"shape":null},{"method":"cancelTranscodeForPlayback","channel":"cancel-transcode-for-playback","kind":"invoke","arity":1,"shape":null},{"method":"compatCacheStatus","channel":"compat-cache-status","kind":"invoke","arity":0,"shape":null},{"method":"clearCompatCache","channel":"clear-compat-cache","kind":"invoke","arity":0,"shape":null},{"method":"getCacheUsage","channel":"get-cache-usage","kind":"invoke","arity":0,"shape":null},{"method":"clearCache","channel":"clear-cache","kind":"invoke","arity":1,"shape":null},{"method":"decodeCapability","channel":"decode-capability","kind":"invoke","arity":0,"shape":null},{"method":"onTranscodeProgress","channel":"transcode-progress","kind":"event","arity":null,"shape":null},{"method":"getCustomSources","channel":"get-custom-sources","kind":"invoke","arity":0,"shape":null},{"method":"saveCustomSource","channel":"save-custom-source","kind":"invoke","arity":1,"shape":null},{"method":"deleteCustomSource","channel":"delete-custom-source","kind":"invoke","arity":1,"shape":null},{"method":"testCustomSource","channel":"test-custom-source","kind":"invoke","arity":1,"shape":null},{"method":"getMediaSources","channel":"get-media-sources","kind":"invoke","arity":0,"shape":null},{"method":"setBuiltinSourceEnabled","channel":"set-builtin-source-enabled","kind":"invoke","arity":2,"shape":null},{"method":"onMediaSourcesChanged","channel":"media-sources-changed","kind":"event","arity":null,"shape":null},{"method":"browseCategories","channel":"browse-categories","kind":"invoke","arity":0,"shape":null},{"method":"browseList","channel":"browse-list","kind":"invoke","arity":1,"shape":null},{"method":"getRecommendFeed","channel":"recommend-feed","kind":"invoke","arity":1,"shape":null},{"method":"getNewReleases","channel":"get-new-releases","kind":"invoke","arity":1,"shape":null},{"method":"playSeries","channel":"play-series","kind":"invoke","arity":1,"shape":null},{"method":"onNavigate","channel":"navigate","kind":"event","arity":null,"shape":null},{"method":"getSeriesProgress","channel":"get-series-progress","kind":"invoke","arity":0,"shape":null},{"method":"warmSeriesProgress","channel":"warm-series-progress","kind":"invoke","arity":1,"shape":null},{"method":"getSeriesEpisodes","channel":"get-series-episodes","kind":"invoke","arity":1,"shape":null},{"method":"downloadSingleEpisode","channel":"download-single-episode","kind":"invoke","arity":3,"shape":null},{"method":"downloadFollowingEpisodes","channel":"download-following-episodes","kind":"invoke","arity":3,"shape":null},{"method":"savePlaybackPosition","channel":"save-playback-position","kind":"invoke","arity":4,"shape":null},{"method":"getPlaybackPosition","channel":"get-playback-position","kind":"invoke","arity":1,"shape":null},{"method":"getWatchHistory","channel":"get-watch-history","kind":"invoke","arity":0,"shape":null},{"method":"refreshWatchHistory","channel":"refresh-watch-history","kind":"invoke","arity":1,"shape":null},{"method":"checkWatchHistoryItem","channel":"check-watch-history-item","kind":"invoke","arity":1,"shape":null},{"method":"acknowledgeWatchUpdates","channel":"acknowledge-watch-updates","kind":"invoke","arity":2,"shape":null},{"method":"onWatchHistoryUpdated","channel":"watch-history-updated","kind":"event","arity":null,"shape":null},{"method":"onWatchHistoryProgress","channel":"watch-history-progress","kind":"event","arity":null,"shape":null},{"method":"getAccountStatus","channel":"get-account-status","kind":"invoke","arity":0,"shape":null},{"method":"openAccountWebLogin","channel":"open-account-web-login","kind":"invoke","arity":0,"shape":null},{"method":"startAccountLogin","channel":"start-account-login","kind":"invoke","arity":0,"shape":null},{"method":"pollAccountLogin","channel":"poll-account-login","kind":"invoke","arity":1,"shape":null},{"method":"cancelAccountLogin","channel":"cancel-account-login","kind":"invoke","arity":1,"shape":null},{"method":"getAccountLoginRegions","channel":"get-account-login-regions","kind":"invoke","arity":0,"shape":null},{"method":"sendAccountSmsCode","channel":"send-account-sms-code","kind":"invoke","arity":1,"shape":null},{"method":"loginAccountSms","channel":"login-account-sms","kind":"invoke","arity":1,"shape":null},{"method":"verifyAccountSmsMfa","channel":"verify-account-sms-mfa","kind":"invoke","arity":0,"shape":null},{"method":"cancelAccountSmsLogin","channel":"cancel-account-sms-login","kind":"invoke","arity":0,"shape":null},{"method":"logoutAccount","channel":"logout-account","kind":"invoke","arity":0,"shape":null},{"method":"getAccountHistory","channel":"get-account-history","kind":"invoke","arity":1,"shape":null},{"method":"getAccountFavorites","channel":"get-account-favorites","kind":"invoke","arity":1,"shape":null},{"method":"setAccountFavorite","channel":"set-account-favorite","kind":"invoke","arity":2,"shape":null},{"method":"moveAccountFavorite","channel":"move-account-favorite","kind":"invoke","arity":1,"shape":null},{"method":"createAccountFolder","channel":"create-account-folder","kind":"invoke","arity":1,"shape":null},{"method":"renameAccountFolder","channel":"rename-account-folder","kind":"invoke","arity":2,"shape":null},{"method":"deleteAccountFolders","channel":"delete-account-folders","kind":"invoke","arity":1,"shape":null},{"method":"getAccountLikes","channel":"get-account-likes","kind":"invoke","arity":1,"shape":null},{"method":"setSeriesLike","channel":"set-series-like","kind":"invoke","arity":1,"shape":null},{"method":"uploadAccountProgress","channel":"upload-account-progress","kind":"invoke","arity":1,"shape":null},{"method":"getAccountReservations","channel":"get-account-reservations","kind":"invoke","arity":1,"shape":null},{"method":"setSeriesReservation","channel":"set-series-reservation","kind":"invoke","arity":1,"shape":null},{"method":"deleteAccountReservations","channel":"delete-account-reservations","kind":"invoke","arity":1,"shape":null},{"method":"publishAccountInteraction","channel":"publish-account-interaction","kind":"invoke","arity":1,"shape":null},{"method":"likeAccountInteraction","channel":"like-account-interaction","kind":"invoke","arity":1,"shape":null},{"method":"deleteAccountInteraction","channel":"delete-account-interaction","kind":"invoke","arity":1,"shape":null},{"method":"getAccountMessageUnread","channel":"get-account-message-unread","kind":"invoke","arity":0,"shape":null},{"method":"getAccountMessages","channel":"get-account-messages","kind":"invoke","arity":1,"shape":null},{"method":"getCreatorProfile","channel":"get-creator-profile","kind":"invoke","arity":1,"shape":null},{"method":"getCreatorWorks","channel":"get-creator-works","kind":"invoke","arity":2,"shape":null},{"method":"setFollowCreator","channel":"set-follow-creator","kind":"invoke","arity":1,"shape":null},{"method":"playAccountFavorite","channel":"play-account-favorite","kind":"invoke","arity":1,"shape":null},{"method":"playAccountHistory","channel":"play-account-history","kind":"invoke","arity":1,"shape":null},{"method":"onAccountUpdated","channel":"account-updated","kind":"event","arity":null,"shape":null},{"method":"getFfmpegStatus","channel":"get-ffmpeg-status","kind":"invoke","arity":0,"shape":null},{"method":"mergeSeries","channel":"merge-series","kind":"invoke","arity":3,"shape":null},{"method":"cancelMerge","channel":"cancel-merge","kind":"invoke","arity":1,"shape":null},{"method":"getMergeTasks","channel":"get-merge-tasks","kind":"invoke","arity":0,"shape":null},{"method":"deleteMergeTask","channel":"delete-merge-task","kind":"invoke","arity":1,"shape":null},{"method":"onMergeProgress","channel":"merge-progress","kind":"event","arity":null,"shape":null},{"method":"onMergeTaskAdded","channel":"merge-task-added","kind":"event","arity":null,"shape":null},{"method":"onMergeCompleted","channel":"merge-completed","kind":"event","arity":null,"shape":null},{"method":"onMergeFailed","channel":"merge-failed","kind":"event","arity":null,"shape":null},{"method":"selectFolder","channel":"select-folder","kind":"invoke","arity":0,"shape":null},{"method":"getWindowLayout","channel":"get-window-layout","kind":"invoke","arity":0,"shape":null},{"method":"setWindowLayout","channel":"set-window-layout","kind":"invoke","arity":1,"shape":null},{"method":"setWindowChrome","channel":"set-window-chrome","kind":"invoke","arity":1,"shape":null},{"method":"changeWindowZoom","channel":"change-window-zoom","kind":"invoke","arity":1,"shape":null},{"method":"onInterfaceZoomChanged","channel":"interface-zoom-changed","kind":"event","arity":null,"shape":null},{"method":"getAlwaysOnTop","channel":"get-always-on-top","kind":"invoke","arity":0,"shape":null},{"method":"setAlwaysOnTop","channel":"set-always-on-top","kind":"invoke","arity":1,"shape":null},{"method":"windowControl","channel":"window-control","kind":"invoke","arity":1,"shape":null},{"method":"setEpisodePanelOpen","channel":"set-episode-panel-open","kind":"invoke","arity":1,"shape":null},{"method":"getSettings","channel":"get-settings","kind":"invoke","arity":0,"shape":null},{"method":"saveSettings","channel":"save-settings","kind":"invoke","arity":1,"shape":null},{"method":"onStorageError","channel":"storage-error","kind":"event","arity":null,"shape":null},{"method":"getProxyStatus","channel":"get-proxy-status","kind":"invoke","arity":0,"shape":null},{"method":"testProxy","channel":"test-proxy","kind":"invoke","arity":1,"shape":null},{"method":"getDownloadTasks","channel":"get-download-tasks","kind":"invoke","arity":1,"shape":null},{"method":"deleteTask","channel":"delete-task","kind":"invoke","arity":1,"shape":null},{"method":"deleteTasks","channel":"delete-tasks","kind":"invoke","arity":1,"shape":null},{"method":"deleteTaskWithFiles","channel":"delete-task","kind":"invoke","arity":2,"shape":"files-option"},{"method":"deleteTasksWithFiles","channel":"delete-tasks","kind":"invoke","arity":2,"shape":"files-option"},{"method":"deleteSeriesFiles","channel":"delete-series-files","kind":"invoke","arity":2,"shape":null},{"method":"deleteEpisodeFile","channel":"delete-episode-file","kind":"invoke","arity":2,"shape":null},{"method":"getStorageUsage","channel":"get-storage-usage","kind":"invoke","arity":0,"shape":null},{"method":"deleteAllDownloaded","channel":"delete-all-downloaded","kind":"invoke","arity":0,"shape":null},{"method":"stopDownload","channel":"stop-download","kind":"invoke","arity":1,"shape":null},{"method":"retryTask","channel":"retry-task","kind":"invoke","arity":1,"shape":null},{"method":"retryTasks","channel":"retry-tasks","kind":"invoke","arity":1,"shape":null},{"method":"openFolder","channel":"open-folder","kind":"invoke","arity":1,"shape":null},{"method":"showInFolder","channel":"show-in-folder","kind":"invoke","arity":1,"shape":null},{"method":"openEpisodeExternal","channel":"open-episode-external","kind":"invoke","arity":2,"shape":null},{"method":"pauseAll","channel":"pause-all","kind":"invoke","arity":0,"shape":null},{"method":"resumeAll","channel":"resume-all","kind":"invoke","arity":0,"shape":null},{"method":"getQueueStatus","channel":"get-queue-status","kind":"invoke","arity":0,"shape":null},{"method":"onDownloadProgress","channel":"download-progress","kind":"event","arity":null,"shape":null},{"method":"onDownloadTaskAdded","channel":"download-task-added","kind":"event","arity":null,"shape":null},{"method":"onDownloadCompleted","channel":"download-completed","kind":"event","arity":null,"shape":null},{"method":"onDownloadFailed","channel":"download-failed","kind":"event","arity":null,"shape":null},{"method":"onDownloadStopped","channel":"download-stopped","kind":"event","arity":null,"shape":null},{"method":"onDownloadQueueChanged","channel":"download-queue-changed","kind":"event","arity":null,"shape":null},{"method":"deleteSocialCommentStatus","channel":"delete-social-comment-status","kind":"invoke","arity":1,"shape":null},{"method":"getSourceHealth","channel":"get-source-health","kind":"invoke","arity":0,"shape":null},{"method":"clearAllLocalData","channel":"clear-all-local-data","kind":"invoke","arity":1,"shape":null},{"method":"exportDiagnosticBundle","channel":"export-diagnostic-bundle","kind":"invoke","arity":1,"shape":null}];
  // 全部 181 个非事件通道由纯 Rust 命令直接处理。
  var RUST_CHANNELS = {
    'get-always-on-top': { cmd: 'hg_native_get_always_on_top', params: [] },
    'set-always-on-top': { cmd: 'hg_native_set_always_on_top', params: ['enabled'] },
    'get-window-opacity': { cmd: 'hg_native_get_window_opacity', params: [] },
    'set-window-opacity': { cmd: 'hg_native_set_window_opacity', params: ['value'] },
    'open-external-url': { cmd: 'hg_native_open_external_url', params: ['url'] },
    'select-folder': { cmd: 'hg_native_select_folder', params: [] },
    'browse-categories': { cmd: 'hg_native_browse_categories', params: [] },
    'browse-list': { cmd: 'hg_native_browse_list', params: ['options'] },
    'get-ffmpeg-status': { cmd: 'hg_native_get_ffmpeg_status', params: [] },
    'get-public-details': { cmd: 'hg_native_public_details', params: ['series_id', 'vid'] },
    'get-episode-danmaku': { cmd: 'hg_native_app_danmaku_options', params: ['options'] },
    'get-episode-comments': { cmd: 'hg_native_episode_comments_options', params: ['options'] },
    'get-pc-comments': { cmd: 'hg_native_pc_comments', params: ['options'] },
    'get-series-producer': { cmd: 'hg_native_series_producer', params: ['series_id'] },
    'get-window-layout': { cmd: 'hg_native_get_window_layout', params: [] },
    'get-app-info': { cmd: 'hg_native_get_app_info', params: [] },
    'get-cache-usage': { cmd: 'hg_native_get_cache_usage', params: [] },
    'compat-cache-status': { cmd: 'hg_native_compat_cache_status', params: [] },
    'online-cache-status': { cmd: 'hg_native_online_cache_status', params: [] },
    'clear-compat-cache': { cmd: 'hg_native_clear_compat_cache', params: [] },
    'clear-online-cache': { cmd: 'hg_native_clear_online_cache', params: [] },
    'clear-cache': { cmd: 'hg_native_clear_cache', params: ['category'] },
    'decode-capability': { cmd: 'hg_native_decode_capability', params: [] },
    'get-proxy-status': { cmd: 'hg_native_get_proxy_status', params: [] },
    'test-proxy': { cmd: 'hg_native_test_proxy', params: ['draft'] },
    'hide-to-tray': { cmd: 'hg_native_hide_to_tray', params: [] },
    'window-control': { cmd: 'hg_native_window_control', params: ['action'] },
    'set-keep-awake': { cmd: 'hg_native_set_keep_awake', params: ['enabled'] },
    'check-announcements': { cmd: 'hg_native_check_announcements', params: [] },
    'get-current-announcement': { cmd: 'hg_native_get_current_announcement', params: [] },
    'acknowledge-announcement': { cmd: 'hg_native_acknowledge_announcement', params: [] },
    'dismiss-announcement': { cmd: 'hg_native_dismiss_announcement', params: ['payload'] },
    'get-announcement-preferences': { cmd: 'hg_native_get_announcement_preferences', params: [] },
    'set-announcement-preferences': { cmd: 'hg_native_set_announcement_preferences', params: ['patch'] },
    'get-app-update-state': { cmd: 'hg_native_get_app_update_state', params: [] },
    'get-queue-status': { cmd: 'hg_native_get_queue_status', params: [] },
    'get-source-health': { cmd: 'hg_native_get_source_health', params: [] },
    'dismissed-count': { cmd: 'hg_native_dismissed_count', params: [] },
    'set-window-layout': { cmd: 'hg_native_set_window_layout', params: ['layout'] },
    'get-portrait-fit': { cmd: 'hg_native_get_portrait_fit', params: [] },
    'get-mouse-passthrough': { cmd: 'hg_native_get_mouse_passthrough', params: [] },
    'set-mouse-passthrough': { cmd: 'hg_native_set_mouse_passthrough', params: ['enabled'] },
    'toggle-mouse-passthrough': { cmd: 'hg_native_toggle_mouse_passthrough', params: [] },
    'get-settings': { cmd: 'hg_native_get_settings', params: [] },
    'get-playback-source-order': { cmd: 'hg_native_get_playback_source_order', params: [] },
    'set-playback-source-order': { cmd: 'hg_native_set_playback_source_order', params: ['value'] },
    'dislike-series': { cmd: 'hg_native_dislike_series', params: ['series_id', 'disliked'] },
    'save-taste-preferences': { cmd: 'hg_native_save_taste_preferences', params: ['payload'] },
    'set-window-chrome': { cmd: 'hg_native_set_window_chrome', params: ['mode'] },
    'get-custom-sources': { cmd: 'hg_native_get_custom_sources', params: [] },
    'get-boss-key-state': { cmd: 'hg_native_get_boss_key_state', params: [] },
    'set-mouse-passthrough-key': { cmd: 'hg_native_set_mouse_passthrough_key', params: ['key'] },
    'get-media-sources': { cmd: 'hg_native_get_media_sources', params: [] },
    'set-builtin-source-enabled': { cmd: 'hg_native_set_builtin_source_enabled', params: ['id', 'enabled'] },
    'delete-custom-source': { cmd: 'hg_native_delete_custom_source', params: ['id'] },
    'get-merge-tasks': { cmd: 'hg_native_get_merge_tasks', params: [] },
    'cancel-app-update': { cmd: 'hg_native_cancel_app_update', params: [] },
    'get-account-login-regions': { cmd: 'hg_native_get_account_login_regions', params: [] },
    'delete-merge-task': { cmd: 'hg_native_delete_merge_task', params: ['id'] },
    'get-playback-position': { cmd: 'hg_native_get_playback_position', params: ['key'] },
    'restore-dismissed-series': { cmd: 'hg_native_restore_dismissed_series', params: [] },
    'clear-all-local-data': { cmd: 'hg_native_clear_all_local_data', params: ['payload'] },
    'remove-series': { cmd: 'hg_native_remove_series', params: ['series_id'] },
    'remove-watch-history': { cmd: 'hg_native_remove_watch_history', params: ['series_id'] },
    'forget-series': { cmd: 'hg_native_forget_series', params: ['series_id', 'options'] },
    'get-source-pack-status': { cmd: 'hg_native_get_source_pack_status', params: [] },
    'set-source-pack-enabled': { cmd: 'hg_native_set_source_pack_enabled', params: ['enabled'] },
    'rollback-source-pack': { cmd: 'hg_native_rollback_source_pack', params: [] },
    'check-app-update': { cmd: 'hg_native_check_app_update', params: [] },
    'open-app-update': { cmd: 'hg_native_open_app_update', params: [] },
    'download-app-update': { cmd: 'hg_native_download_app_update', params: [] },
    'install-app-update': { cmd: 'hg_native_install_app_update', params: [] },
    'export-diagnostic-bundle': { cmd: 'hg_native_export_diagnostic_bundle', params: ['payload'] },
    'save-video-screenshot': { cmd: 'hg_native_save_video_screenshot', params: ['payload'] },
    'get-series-list': { cmd: 'hg_native_get_series_list', params: [] },
    'show-in-folder': { cmd: 'hg_native_show_in_folder', params: ['file_path'] },
    'open-folder': { cmd: 'hg_native_open_folder', params: ['task_id'] },
    'open-episode-external': { cmd: 'hg_native_open_episode_external', params: ['series_id', 'vid_index'] },
    'set-interface-language': { cmd: 'hg_native_set_interface_language', params: ['language'] },
    'purge-empty-series': { cmd: 'hg_native_purge_empty_series', params: [] },
    'set-boss-key': { cmd: 'hg_native_set_boss_key', params: ['value'] },
    'change-window-zoom': { cmd: 'hg_native_change_window_zoom', params: ['direction'] },
    'set-episode-panel-open': { cmd: 'hg_native_set_episode_panel_open', params: ['value'] },
    'acknowledge-watch-updates': { cmd: 'hg_native_acknowledge_watch_updates', params: ['series_id', 'snapshot'] },
    'save-custom-source': { cmd: 'hg_native_save_custom_source', params: ['draft'] },
    'get-series-progress': { cmd: 'hg_native_get_series_progress', params: [] },
    'get-watch-history': { cmd: 'hg_native_get_watch_history', params: [] },
    'get-download-tasks': { cmd: 'hg_native_get_download_tasks', params: ['options'] },
    'save-playback-position': { cmd: 'hg_native_save_playback_position', params: ['series_id', 'vid_index', 'current_time', 'metadata'] },
    'save-settings': { cmd: 'hg_native_save_settings', params: ['settings'] },
    'test-custom-source': { cmd: 'hg_native_test_custom_source', params: ['draft'] },
    'search-series': { cmd: 'hg_native_search_series', params: ['keyword', 'options'] },
    'search-series-more': { cmd: 'hg_native_search_series_more', params: ['keyword', 'options'] },
    'get-new-releases': { cmd: 'hg_native_get_new_releases', params: ['options'] },
    'recommend-feed': { cmd: 'hg_native_recommend_feed', params: ['options'] },
    'find-series-sequels': { cmd: 'hg_native_find_series_sequels', params: ['series_id', 'options'] },
    'hongguo-resolve': { cmd: 'hg_native_hongguo_resolve', params: ['input'] },
    'search-resolve': { cmd: 'hg_native_search_resolve', params: ['series_id', 'options'] },
    'prepare-online-play': { cmd: 'hg_native_prepare_online_play', params: ['payload'] },
    'clear-series-playback-cache': { cmd: 'hg_native_clear_series_playback_cache', params: ['series_id'] },
    'get-storage-usage': { cmd: 'hg_native_get_storage_usage', params: [] },
    'play-series': { cmd: 'hg_native_play_series', params: ['payload'] },
    'fit-portrait-window': { cmd: 'hg_native_fit_portrait_window', params: ['payload'] },
    'set-stealth-mode': { cmd: 'hg_native_set_stealth_mode', params: ['enabled'] },
    'floating-player-aspect-ratio': { cmd: 'hg_native_floating_player_aspect_ratio', params: ['width', 'height'] },
    'search-window-show': { cmd: 'hg_native_search_window_show', params: ['visible', 'source_url'] },
    'delete-task': { cmd: 'hg_native_delete_task', params: ['task_id', 'options'] },
    'delete-tasks': { cmd: 'hg_native_delete_tasks', params: ['task_ids', 'options'] },
    'stop-download': { cmd: 'hg_native_stop_download', params: ['task_id'] },
    'pause-all': { cmd: 'hg_native_pause_all', params: [] },
    'resume-all': { cmd: 'hg_native_resume_all', params: [] },
    'delete-series-files': { cmd: 'hg_native_delete_series_files', params: ['series_id', 'options'] },
    'delete-episode-file': { cmd: 'hg_native_delete_episode_file', params: ['series_id', 'vid_index'] },
    'delete-all-downloaded': { cmd: 'hg_native_delete_all_downloaded', params: [] },
    'retry-task': { cmd: 'hg_native_retry_task', params: ['task_id'] },
    'retry-tasks': { cmd: 'hg_native_retry_tasks', params: ['task_ids'] },
    'get-series-episodes': { cmd: 'hg_native_get_series_episodes', params: ['series_id'] },
    'warm-series-progress': { cmd: 'hg_native_warm_series_progress', params: ['series_id'] },
    'cleanup-watched-episode': { cmd: 'hg_native_cleanup_watched_episode', params: ['series_id', 'vid_index'] },
    'rescan-downloads': { cmd: 'hg_native_rescan_downloads', params: [] },
    'promote-online-play': { cmd: 'hg_native_promote_online_play', params: ['payload'] },
    'release-online-play': { cmd: 'hg_native_release_online_play', params: ['payload'] },
    'cancel-transcode-for-playback': { cmd: 'hg_native_cancel_transcode_for_playback', params: ['payload'] },
    'cancel-merge': { cmd: 'hg_native_cancel_merge', params: ['id'] },
    'discover-cast-devices': { cmd: 'hg_native_discover_cast_devices', params: [] },
    'start-casting': { cmd: 'hg_native_start_casting', params: ['payload'] },
    'control-casting': { cmd: 'hg_native_control_casting', params: ['action'] },
    'check-watch-history-item': { cmd: 'hg_native_check_watch_history_item', params: ['series_id'] },
    'refresh-watch-history': { cmd: 'hg_native_refresh_watch_history', params: ['selected'] },
    'check-source-pack': { cmd: 'hg_native_check_source_pack', params: [] },
    'merge-series': { cmd: 'hg_native_merge_series', params: ['series_id', 'output_name', 'options'] },
    'download-single-episode': { cmd: 'hg_native_download_single_episode', params: ['series_id', 'vid_index', 'quality'] },
    'download-following-episodes': { cmd: 'hg_native_download_following_episodes', params: ['series_id', 'vid_index', 'quality'] },
    'hongguo-download-batch': { cmd: 'hg_native_hongguo_download_batch', params: ['payload'] },
    'download-series-to-nas': { cmd: 'hg_native_download_series_to_nas', params: ['series_id', 'quality', 'options'] },
    'transcode-for-playback': { cmd: 'hg_native_transcode_for_playback', params: ['payload'] },
    'get-account-status': { cmd: 'hg_native_get_account_status', params: [] },
    'logout-account': { cmd: 'hg_native_logout_account', params: [] },
    'account-host-status': { cmd: 'hg_native_account_host_status', params: [] },
    'account-host-logout': { cmd: 'hg_native_account_host_logout', params: [] },
    'play-account-favorite': { cmd: 'hg_native_play_account_favorite', params: ['payload'] },
    'play-account-history': { cmd: 'hg_native_play_account_history', params: ['payload'] },
    'publish-account-interaction': { cmd: 'hg_native_publish_account_interaction', params: ['payload'] },
    'like-account-interaction': { cmd: 'hg_native_like_account_interaction', params: ['payload'] },
    'delete-account-interaction': { cmd: 'hg_native_delete_account_interaction', params: ['payload'] },
    'publish-social': { cmd: 'hg_native_publish_social', params: ['payload'] },
    'delete-social-comment': { cmd: 'hg_native_delete_social_comment', params: ['payload'] },
    'delete-social-comment-status': { cmd: 'hg_native_delete_social_comment_status', params: ['payload'] },
    'get-account-history': { cmd: 'hg_native_get_account_history', params: ['options'] },
    'get-account-favorites': { cmd: 'hg_native_get_account_favorites', params: ['options'] },
    'get-account-likes': { cmd: 'hg_native_get_account_likes', params: ['options'] },
    'get-account-reservations': { cmd: 'hg_native_get_account_reservations', params: ['options'] },
    'get-account-message-unread': { cmd: 'hg_native_get_account_message_unread', params: [] },
    'get-account-messages': { cmd: 'hg_native_get_account_messages', params: ['options'] },
    'get-creator-profile': { cmd: 'hg_native_get_creator_profile', params: ['user_id'] },
    'get-creator-works': { cmd: 'hg_native_get_creator_works', params: ['user_id', 'cursor'] },
    'set-account-favorite': { cmd: 'hg_native_set_account_favorite', params: ['series_id', 'favorite'] },
    'move-account-favorite': { cmd: 'hg_native_move_account_favorite', params: ['payload'] },
    'create-account-folder': { cmd: 'hg_native_create_account_folder', params: ['name'] },
    'rename-account-folder': { cmd: 'hg_native_rename_account_folder', params: ['folder_id', 'name'] },
    'delete-account-folders': { cmd: 'hg_native_delete_account_folders', params: ['folder_ids'] },
    'set-series-like': { cmd: 'hg_native_set_series_like', params: ['payload'] },
    'upload-account-progress': { cmd: 'hg_native_upload_account_progress', params: ['payload'] },
    'set-series-reservation': { cmd: 'hg_native_set_series_reservation', params: ['payload'] },
    'delete-account-reservations': { cmd: 'hg_native_delete_account_reservations', params: ['payload'] },
    'set-follow-creator': { cmd: 'hg_native_set_follow_creator', params: ['payload'] },
    'start-account-login': { cmd: 'hg_native_start_account_login', params: [] },
    'poll-account-login': { cmd: 'hg_native_poll_account_login', params: ['login_id'] },
    'cancel-account-login': { cmd: 'hg_native_cancel_account_login', params: ['login_id'] },
    'account-host-qr-start': { cmd: 'hg_native_account_host_qr_start', params: [] },
    'account-host-qr-poll': { cmd: 'hg_native_account_host_qr_poll', params: ['session_id'] },
    'account-host-qr-cancel': { cmd: 'hg_native_account_host_qr_cancel', params: ['session_id'] },
    'open-account-web-login': { cmd: 'hg_native_open_account_web_login', params: [] },
    'account-host-qr-commit': { cmd: 'hg_native_account_host_qr_commit', params: ['session_id'] },
    'send-account-sms-code': { cmd: 'hg_native_send_account_sms_code', params: ['payload'] },
    'login-account-sms': { cmd: 'hg_native_login_account_sms', params: ['payload'] },
    'verify-account-sms-mfa': { cmd: 'hg_native_verify_account_sms_mfa', params: [] },
    'cancel-account-sms-login': { cmd: 'hg_native_cancel_account_sms_login', params: [] },
    'account-host-send-code': { cmd: 'hg_native_account_host_send_code', params: ['phone'] },
    'account-host-login': { cmd: 'hg_native_account_host_login', params: ['phone', 'code'] },
    'account-host-continue': { cmd: 'hg_native_account_host_continue', params: [] }
  };
  var api = {};
  // 每次调用时再取 __TAURI__：注入时机早于宿主注入该对象。
  METHODS.forEach(function (entry) {
    if (entry.kind === 'event') {
      api[entry.method] = function (callback) {
        var t = window.__TAURI__;
        if (!t) return function () {};
        var unlisten = null;
        var disposed = false;
        t.event.listen(entry.channel, function (event) { callback(event.payload); })
          .then(function (fn) { if (disposed) fn(); else unlisten = fn; })
          .catch(function () {});
        return function () { disposed = true; if (unlisten) unlisten(); };
      };
      return;
    }
    var nativeSpec = RUST_CHANNELS[entry.channel];
    api[entry.method] = function () {
      var t = window.__TAURI__;
      if (!t) return Promise.reject(new Error('TAURI_UNAVAILABLE'));
      var args = Array.prototype.slice.call(arguments);
      if (!nativeSpec) {
        // 全部业务通道均由 Rust 原生实现；缺失映射直接显式失败，不再回退 Node sidecar。
        return Promise.reject(new Error('TAURI_NATIVE_CHANNEL_MISSING: ' + entry.channel));
      }
      var rustArgs = {};
      nativeSpec.params.forEach(function (name, idx) {
        // Tauri 2 默认按 camelCase 匹配 invoke 参数键：series_id → seriesId
        rustArgs[name.replace(/_([a-z])/g, function (_, c) { return c.toUpperCase(); })] = args[idx];
      });
      return t.core.invoke(nativeSpec.cmd, rustArgs);
    };
  });
  window.electronAPI = api;
})();

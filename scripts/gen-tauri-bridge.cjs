'use strict';
// 从 src/native/ipc-contract.js 生成 Tauri 注入脚本 src-tauri/bridge/bridge.js。
// 与 preload.js 同源：渲染层只认 window.electronAPI，不关心宿主是 Electron 还是 Tauri。
const fs = require('fs');
const path = require('path');
const { METHODS } = require('../src/native/ipc-contract');

function generateBridge() {
  const manifest = METHODS.map(({ method, channel, kind, arity, shape }) => ({
    method, channel, kind, arity: Number.isInteger(arity) ? arity : null, shape: shape || null,
  }));
  return `// AUTO-GENERATED FILE. 由 scripts/gen-tauri-bridge.cjs 生成，请勿手改。
// 在页面脚本之前注入，提供与 preload.js 同形的 window.electronAPI。
(function () {
  if (window.electronAPI) return;
  var METHODS = ${JSON.stringify(manifest)};
  // 全部 181 个非事件通道由纯 Rust 命令直接处理。
  var RUST_CHANNELS = {
    'get-always-on-top': { cmd: 'hg_native_get_always_on_top', params: [] },
    'set-always-on-top': { cmd: 'hg_native_set_always_on_top', params: ['enabled'] },
    'get-window-opacity': { cmd: 'hg_native_get_window_opacity', params: [] },
    'set-window-opacity': { cmd: 'hg_native_set_window_opacity', params: ['value'] },
    'set-window-backdrop': { cmd: 'hg_native_set_window_backdrop', params: ['mode'] },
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
`;
}

if (require.main === module) {
  const target = path.join(__dirname, '..', 'src-tauri', 'bridge', 'bridge.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, generateBridge(), 'utf8');
  console.log(`wrote ${target} (${METHODS.length} methods)`);
}

module.exports = { generateBridge };

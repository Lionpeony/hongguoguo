// 红果短剧 Tauri 2 外壳（纯 Rust，无 Node sidecar）。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![recursion_limit = "512"]

mod commands;
mod core_bridge;
mod cover_cache;
mod dpapi;
mod fs_utils;
mod hongguo;
mod hotkeys;
mod media_proxy;
mod paths;
mod runtime;
mod source_pack;
mod store;
mod text_export;

use serde_json::{json, Value};
use tauri::{Emitter, Manager};

#[cfg(windows)]
fn run_powershell_dialog(script: &str, envs: &[(&str, &str)]) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let mut cmd = std::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-STA", "-Command", script])
        .creation_flags(0x0800_0000);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub(crate) fn handle_host_request(op: &str, data: &Value) -> Value {
    #[cfg(windows)]
    match op {
        "dialog:open" => {
            let props = data.get("properties").and_then(Value::as_array);
            let pick_dir = props.map_or(false, |arr| arr.iter().any(|v| v.as_str() == Some("openDirectory")));
            let title = data.get("title").and_then(Value::as_str).unwrap_or("选择");
            if pick_dir {
                let script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = $env:HG_DLG_TITLE; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }";
                if let Some(p) = run_powershell_dialog(script, &[("HG_DLG_TITLE", title)]).filter(|s| !s.is_empty()) {
                    return json!({ "canceled": false, "filePaths": [p] });
                }
            } else {
                let script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = $env:HG_DLG_TITLE; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }";
                if let Some(p) = run_powershell_dialog(script, &[("HG_DLG_TITLE", title)]).filter(|s| !s.is_empty()) {
                    return json!({ "canceled": false, "filePaths": [p] });
                }
            }
            json!({ "canceled": true, "filePaths": [] })
        }
        "dialog:save" => {
            let title = data.get("title").and_then(Value::as_str).unwrap_or("保存");
            let default_path = data.get("defaultPath").and_then(Value::as_str).unwrap_or("");
            let filters = data
                .get("filters")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|f| f.get("extensions"))
                .and_then(Value::as_array)
                .map(|exts| {
                    exts.iter()
                        .filter_map(Value::as_str)
                        .map(|e| e.trim_start_matches('.'))
                        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
                        .map(|e| format!("*.{}", e))
                        .collect::<Vec<_>>()
                        .join(";")
                })
                .unwrap_or_default();
            let script = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.SaveFileDialog; $d.Title = $env:HG_DLG_TITLE; if ($env:HG_DLG_PATH -ne '') { $d.FileName = $env:HG_DLG_PATH }; if ($env:HG_DLG_FILTER -ne '') { $d.Filter = '文件|' + $env:HG_DLG_FILTER }; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }";
            let envs = [
                ("HG_DLG_TITLE", title),
                ("HG_DLG_PATH", default_path),
                ("HG_DLG_FILTER", filters.as_str()),
            ];
            if let Some(p) = run_powershell_dialog(script, &envs).filter(|s| !s.is_empty()) {
                return json!({ "canceled": false, "filePath": p });
            }
            json!({ "canceled": true, "filePath": null })
        }
        "dialog:message" => {
            let msg = data.get("message").and_then(Value::as_str).unwrap_or("");
            let title = data.get("title").and_then(Value::as_str).unwrap_or("红果短剧");
            let script = "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($env:HG_DLG_MSG, $env:HG_DLG_TITLE) | Out-Null";
            let _ = run_powershell_dialog(script, &[("HG_DLG_MSG", msg), ("HG_DLG_TITLE", title)]);
            json!({ "response": 0, "checkboxChecked": false })
        }
        "notify:show" => {
            let title = data.get("title").and_then(Value::as_str).unwrap_or("红果短剧");
            let body = data.get("body").and_then(Value::as_str).unwrap_or("");
            let script = "try { \
                [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
                [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
                $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
                $t = [System.Security.SecurityElement]::Escape($env:HG_DLG_TITLE); \
                $b = [System.Security.SecurityElement]::Escape($env:HG_DLG_BODY); \
                $xml.LoadXml(\"<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>\"); \
                $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
                [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('红果短剧').Show($toast); \
            } catch { \
                Add-Type -AssemblyName System.Windows.Forms; \
                Add-Type -AssemblyName System.Drawing; \
                $n = New-Object System.Windows.Forms.NotifyIcon; \
                $n.Icon = [System.Drawing.SystemIcons]::Information; \
                $n.BalloonTipTitle = $env:HG_DLG_TITLE; \
                $n.BalloonTipText = $env:HG_DLG_BODY; \
                $n.Visible = $true; \
                $n.ShowBalloonTip(4000); \
                Start-Sleep -Milliseconds 1200; \
                $n.Dispose(); \
            }";
            let ok = run_powershell_dialog(script, &[("HG_DLG_TITLE", title), ("HG_DLG_BODY", body)]).is_some();
            json!({ "ok": ok })
        }
        _ => Value::Null,
    }
    #[cfg(not(windows))]
    {
        let _ = (op, data);
        Value::Null
    }
}

#[cfg(windows)]
fn acquire_single_instance_guard() -> Option<isize> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(lp_mutex_attributes: *mut core::ffi::c_void, b_initial_owner: i32, lp_name: *const u16) -> isize;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: isize) -> i32;
    }
    const ERROR_ALREADY_EXISTS: u32 = 183;
    let name: Vec<u16> = OsStr::new("Global\\HongguoDramaSingleInstanceMutex")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let handle = CreateMutexW(std::ptr::null_mut(), 0, name.as_ptr());
        if handle == 0 {
            // 权限受限时回退 Local 命名空间
            let local_name: Vec<u16> = OsStr::new("Local\\HongguoDramaSingleInstanceMutex")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let local_handle = CreateMutexW(std::ptr::null_mut(), 0, local_name.as_ptr());
            if local_handle == 0 {
                return Some(0);
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                let _ = CloseHandle(local_handle);
                return None;
            }
            return Some(local_handle);
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = CloseHandle(handle);
            return None;
        }
        Some(handle)
    }
}

fn main() {
    if std::env::args().any(|a| a == "--core-server") {
        core_bridge::run_blocking();
        return;
    }
    #[cfg(windows)]
    {
        // 让 WebView2 所有原生 <img> / new Image() / CSS 背景图 / 直链媒体跳过代理访问红果国内域名。
        const BYPASS: &str = "--proxy-bypass-list=*.byteimg.com;*.fqnovelpic.com;*.fqnovel.com;*.hongguoduanju.com";
        let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
        if !existing.contains("--proxy-bypass-list=") {
            let next = if existing.trim().is_empty() {
                BYPASS.to_string()
            } else {
                format!("{} {}", existing.trim(), BYPASS)
            };
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", next);
        }
    }
    #[cfg(windows)]
    let _single_instance = match acquire_single_instance_guard() {
        Some(h) => h,
        None => {
            return;
        }
    };
    let builder = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("hgimg", |_ctx, request, responder| {
            cover_cache::handle_protocol_request(request.uri(), responder);
        })
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    builder
        .invoke_handler(tauri::generate_handler![
            commands::core::hg_native_get_always_on_top,
            commands::core::hg_native_set_always_on_top,
            commands::core::hg_native_get_window_opacity,
            commands::core::hg_native_set_window_opacity,
            commands::core::hg_native_open_external_url,
            commands::core::hg_native_select_folder,
            commands::core::hg_native_get_app_info,
            commands::core::hg_native_get_window_layout,
            commands::core::hg_native_set_window_layout,
            commands::core::hg_native_set_window_chrome,
            commands::core::hg_native_get_portrait_fit,
            commands::core::hg_native_get_mouse_passthrough,
            commands::core::hg_native_set_mouse_passthrough,
            commands::core::hg_native_toggle_mouse_passthrough,
            commands::core::hg_native_set_keep_awake,
            commands::core::hg_native_set_episode_panel_open,
            commands::core::hg_native_hide_to_tray,
            commands::core::hg_native_window_control,
            commands::core::hg_native_test_proxy,
            commands::core::hg_native_show_in_folder,
            commands::core::hg_native_open_folder,
            commands::core::hg_native_open_episode_external,
            commands::core::hg_native_status,
            commands::core::hg_native_fit_portrait_window,
            commands::core::hg_native_set_stealth_mode,
            commands::core::hg_native_floating_player_aspect_ratio,
            commands::core::hg_native_search_window_show,
            commands::announcements::hg_native_check_announcements,
            commands::announcements::hg_native_get_current_announcement,
            commands::announcements::hg_native_acknowledge_announcement,
            commands::announcements::hg_native_dismiss_announcement,
            commands::announcements::hg_native_get_announcement_preferences,
            commands::announcements::hg_native_set_announcement_preferences,
            commands::media::hg_native_media_status,
            commands::media::hg_native_proxy_probe,
            commands::hongguo::hg_native_browse_categories,
            commands::hongguo::hg_native_browse_list,
            commands::hongguo::hg_native_search_web,
            commands::hongguo::hg_native_search_series,
            commands::hongguo::hg_native_public_details,
            commands::hongguo::hg_native_app_comments,
            commands::hongguo::hg_native_app_danmaku,
            commands::hongguo::hg_native_app_danmaku_options,
            commands::hongguo::hg_native_episode_comments_options,
            commands::hongguo::hg_native_pc_comments,
            commands::hongguo::hg_native_series_producer,
            commands::hongguo::hg_native_hongguo_status,
            commands::library::hg_native_get_playback_position,
            commands::library::hg_native_acknowledge_watch_updates,
            commands::library::hg_native_save_playback_position,
            commands::library::hg_native_cache_disk_stats,
            commands::library::hg_native_get_cache_usage,
            commands::library::hg_native_compat_cache_status,
            commands::library::hg_native_online_cache_status,
            commands::library::hg_native_clear_compat_cache,
            commands::library::hg_native_clear_online_cache,
            commands::library::hg_native_clear_cache,
            commands::library::hg_native_decode_capability,
            commands::library::hg_native_get_proxy_status,
            commands::ffmpeg::hg_native_get_ffmpeg_status,
            commands::status::hg_native_get_app_update_state,
            commands::status::hg_native_check_app_update,
            commands::status::hg_native_open_app_update,
            commands::status::hg_native_download_app_update,
            commands::status::hg_native_install_app_update,
            commands::status::hg_native_export_diagnostic_bundle,
            commands::status::hg_native_cancel_app_update,
            commands::status::hg_native_get_account_login_regions,
            commands::status::hg_native_get_queue_status,
            commands::status::hg_native_get_source_health,
            commands::status::hg_native_get_source_pack_status,
            commands::status::hg_native_set_source_pack_enabled,
            commands::status::hg_native_rollback_source_pack,
            commands::status::hg_native_get_merge_tasks,
            commands::status::hg_native_delete_merge_task,
            commands::status::hg_native_dismissed_count,
            commands::status::hg_native_save_video_screenshot,
            commands::status::hg_native_get_series_list,
            commands::status::hg_native_get_series_progress,
            commands::status::hg_native_get_download_tasks,
            commands::status::hg_native_get_watch_history,
            commands::status::hg_native_forget_series,
            commands::status::hg_native_remove_series,
            commands::status::hg_native_remove_watch_history,
            commands::status::hg_native_purge_empty_series,
            commands::status::hg_native_restore_dismissed_series,
            commands::status::hg_native_clear_all_local_data,
            commands::status::hg_native_clear_series_playback_cache,
            commands::status::hg_native_get_storage_usage,
            commands::status::hg_native_play_series,
            commands::status::hg_native_delete_task,
            commands::status::hg_native_delete_tasks,
            commands::status::hg_native_stop_download,
            commands::status::hg_native_pause_all,
            commands::status::hg_native_resume_all,
            commands::status::hg_native_delete_series_files,
            commands::status::hg_native_delete_episode_file,
            commands::status::hg_native_delete_all_downloaded,
            commands::status::hg_native_retry_task,
            commands::status::hg_native_retry_tasks,
            commands::status::hg_native_get_series_episodes,
            commands::status::hg_native_warm_series_progress,
            commands::status::hg_native_cleanup_watched_episode,
            commands::status::hg_native_rescan_downloads,
            commands::status::hg_native_promote_online_play,
            commands::status::hg_native_release_online_play,
            commands::status::hg_native_cancel_transcode_for_playback,
            commands::status::hg_native_cancel_merge,
            commands::status::hg_native_discover_cast_devices,
            commands::status::hg_native_start_casting,
            commands::status::hg_native_control_casting,
            commands::status::hg_native_check_watch_history_item,
            commands::status::hg_native_refresh_watch_history,
            commands::status::hg_native_check_source_pack,
            commands::status::hg_native_merge_series,
            commands::status::hg_native_download_single_episode,
            commands::status::hg_native_download_following_episodes,
            commands::status::hg_native_hongguo_download_batch,
            commands::status::hg_native_download_series_to_nas,
            commands::status::hg_native_transcode_for_playback,
            commands::prefs::hg_native_get_settings,
            commands::prefs::hg_native_save_settings,
            commands::prefs::hg_native_get_playback_source_order,
            commands::prefs::hg_native_set_playback_source_order,
            commands::prefs::hg_native_dislike_series,
            commands::prefs::hg_native_save_taste_preferences,
            commands::prefs::hg_native_get_custom_sources,
            commands::prefs::hg_native_get_media_sources,
            commands::prefs::hg_native_set_builtin_source_enabled,
            commands::prefs::hg_native_delete_custom_source,
            commands::prefs::hg_native_save_custom_source,
            commands::prefs::hg_native_test_custom_source,
            commands::prefs::hg_native_set_interface_language,
            commands::prefs::hg_native_get_boss_key_state,
            commands::prefs::hg_native_set_boss_key,
            commands::prefs::hg_native_change_window_zoom,
            commands::prefs::hg_native_set_mouse_passthrough_key,
            commands::hongguo::hg_native_search_series_more,
            commands::hongguo::hg_native_get_new_releases,
            commands::hongguo::hg_native_recommend_feed,
            commands::hongguo::hg_native_find_series_sequels,
            commands::hongguo::hg_native_hongguo_resolve,
            commands::hongguo::hg_native_search_resolve,
            commands::hongguo::hg_native_prepare_online_play,
            commands::account::hg_native_get_account_status,
            commands::account::hg_native_logout_account,
            commands::account::hg_native_account_host_status,
            commands::account::hg_native_account_host_logout,
            commands::account::hg_native_play_account_favorite,
            commands::account::hg_native_play_account_history,
            commands::account::hg_native_publish_account_interaction,
            commands::account::hg_native_like_account_interaction,
            commands::account::hg_native_delete_account_interaction,
            commands::account::hg_native_publish_social,
            commands::account::hg_native_delete_social_comment,
            commands::account::hg_native_delete_social_comment_status,
            commands::account::hg_native_get_account_history,
            commands::account::hg_native_get_account_favorites,
            commands::account::hg_native_get_account_likes,
            commands::account::hg_native_get_account_reservations,
            commands::account::hg_native_get_account_message_unread,
            commands::account::hg_native_get_account_messages,
            commands::account::hg_native_get_creator_profile,
            commands::account::hg_native_get_creator_works,
            commands::account::hg_native_set_account_favorite,
            commands::account::hg_native_move_account_favorite,
            commands::account::hg_native_create_account_folder,
            commands::account::hg_native_rename_account_folder,
            commands::account::hg_native_delete_account_folders,
            commands::account::hg_native_set_series_like,
            commands::account::hg_native_upload_account_progress,
            commands::account::hg_native_set_series_reservation,
            commands::account::hg_native_delete_account_reservations,
            commands::account::hg_native_set_follow_creator,
            commands::account::hg_native_start_account_login,
            commands::account::hg_native_poll_account_login,
            commands::account::hg_native_cancel_account_login,
            commands::account::hg_native_account_host_qr_start,
            commands::account::hg_native_account_host_qr_poll,
            commands::account::hg_native_account_host_qr_cancel,
            commands::account::hg_native_open_account_web_login,
            commands::account::hg_native_account_host_qr_commit,
            commands::account::hg_native_send_account_sms_code,
            commands::account::hg_native_login_account_sms,
            commands::account::hg_native_verify_account_sms_mfa,
            commands::account::hg_native_cancel_account_sms_login,
            commands::account::hg_native_account_host_send_code,
            commands::account::hg_native_account_host_login,
            commands::account::hg_native_account_host_continue,
            hg_native_set_window_backdrop,
        ])
        .setup(|app| {
            let native_state = commands::core::NativeState::new();
            let playback_file = native_state.paths.playback_file.clone();
            let hongguo_data_file = native_state.paths.data_file.clone();
            let user_data = native_state.paths.user_data.clone();
            app.manage(native_state);
            app.manage(commands::library::PlaybackState::open(playback_file));
            let media_state = commands::media::MediaState::start()
                .map_err(|err| format!("媒体代理启动失败：{}", err))?;
            app.manage(media_state);
            let hg_state = commands::hongguo::HongguoState::start()
                .map_err(|err| format!("红果服务启动失败：{}", err))?;
            app.manage(hg_state);
            let account_state = commands::account::AccountState::open(&user_data, hongguo_data_file);
            app.manage(account_state);

            let mut builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("红果短剧")
            .inner_size(1600.0, 900.0)
            .min_inner_size(960.0, 640.0)
            .decorations(false)
            .initialization_script(include_str!("../bridge/bridge.js"));

            #[cfg(target_os = "windows")]
            if windows_supports_mica_alt() {
                builder = builder
                    .transparent(true)
                    .effects(
                        tauri::window::EffectsBuilder::new()
                            .effect(tauri::window::Effect::TabbedDark)
                            .build(),
                    )
                    .initialization_script(
                        "try{document.documentElement.dataset.backdrop='mica-alt';}catch(_){}",
                    );
            }

            let window = builder.build()?;

            let close_handle = app.handle().clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    let state = close_handle.state::<commands::core::NativeState>();
                    if state.quitting.load(std::sync::atomic::Ordering::SeqCst) {
                        return;
                    }
                    api.prevent_close();
                    if !runtime::handle_close_requested(&close_handle) {
                        runtime::quit_app(&close_handle);
                    }
                }
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                    runtime::schedule_main_window_scale(&close_handle);
                }
                _ => {}
            });

            runtime::init(app.handle());
            commands::announcements::on_startup(app.handle());
            commands::status::on_startup(app.handle());
            tauri::async_runtime::spawn(async {
                hongguo::app_playback::preconnect_hot_hosts().await;
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                runtime::shutdown_runtime(app_handle);
                let _ = app_handle.emit("app-exit", json!(true));
            }
        });
}

/// 动态切换主窗口背景材质（仅 Windows 11 Build >= 22523 生效，支持 "none" | "mica" | "mica-alt"）。
#[tauri::command]
fn hg_native_set_window_backdrop(app: tauri::AppHandle, mode: String) -> serde_json::Value {
    let normalized = match mode.trim() {
        "mica" => "mica",
        "none" => "none",
        _ => "mica-alt",
    };
    #[cfg(target_os = "windows")]
    {
        if !windows_supports_mica_alt() {
            return serde_json::json!({ "success": true, "supported": false, "mode": "none" });
        }
        if let Some(window) = app.get_webview_window("main") {
            let res = match normalized {
                "none" => window.set_effects(None),
                "mica" => window.set_effects(
                    tauri::window::EffectsBuilder::new()
                        .effect(tauri::window::Effect::MicaDark)
                        .build(),
                ),
                _ => window.set_effects(
                    tauri::window::EffectsBuilder::new()
                        .effect(tauri::window::Effect::TabbedDark)
                        .build(),
                ),
            };
            if let Err(err) = res {
                return serde_json::json!({ "success": false, "supported": true, "mode": normalized, "error": err.to_string() });
            }
        }
        serde_json::json!({ "success": true, "supported": true, "mode": normalized })
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&app, normalized);
        serde_json::json!({ "success": true, "supported": false, "mode": "none" })
    }
}

/// 仅在 Windows 11 Build >= 22523 时启用原生 Mica Alt（TabbedDark）。
#[cfg(target_os = "windows")]
fn windows_supports_mica_alt() -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let Ok(output) = std::process::Command::new("reg")
        .args([
            "query",
            r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "/v",
            "CurrentBuildNumber",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return false;
    };
    if !output.status.success() {
        return false;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.split_whitespace()
        .last()
        .and_then(|s| s.parse::<u32>().ok())
        .is_some_and(|build| build >= 22523)
}

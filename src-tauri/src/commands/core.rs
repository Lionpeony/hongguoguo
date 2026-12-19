//! 第一批纯 Rust 原生命令（绕过 Node sidecar 直接由宿主执行）。

use std::process::Command;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{Emitter, Manager};

use crate::paths::AppPaths;
use crate::store::JsonStore;

pub struct NativeState {
    pub paths: AppPaths,
    pub store: JsonStore,
    pub always_on_top: Mutex<bool>,
    pub opacity: Mutex<f64>,
    pub window_layout: Mutex<String>,
}

impl NativeState {
    pub fn new() -> Self {
        let paths = AppPaths::resolve();
        let store = JsonStore::open(paths.data_file.clone());
        Self {
            paths,
            store,
            always_on_top: Mutex::new(false),
            opacity: Mutex::new(1.0),
            window_layout: Mutex::new("landscape".to_string()),
        }
    }
}

#[tauri::command]
pub fn hg_native_get_window_layout(state: tauri::State<'_, NativeState>) -> String {
    state
        .window_layout
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

fn clamp_opacity(value: f64) -> f64 {
    if !value.is_finite() {
        return 1.0;
    }
    (value.clamp(0.2, 1.0) * 100.0).round() / 100.0
}

#[tauri::command]
pub fn hg_native_get_always_on_top(
    state: tauri::State<'_, NativeState>,
) -> bool {
    *state.always_on_top.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
pub fn hg_native_set_always_on_top(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    enabled: bool,
) -> Value {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_always_on_top(enabled);
    }
    *state.always_on_top.lock().unwrap_or_else(|e| e.into_inner()) = enabled;
    json!(enabled)
}

#[tauri::command]
pub fn hg_native_get_window_opacity(
    state: tauri::State<'_, NativeState>,
) -> Value {
    let opacity = *state.opacity.lock().unwrap_or_else(|e| e.into_inner());
    json!({ "success": true, "opacity": opacity })
}

#[tauri::command]
pub fn hg_native_set_window_opacity(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    value: f64,
) -> Value {
    let next = clamp_opacity(value);
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(windows)]
        if let Ok(hwnd) = window.hwnd() {
            crate::win_native::set_window_opacity(hwnd.0, next);
        }
        #[cfg(not(windows))]
        let _ = window;
    }
    *state.opacity.lock().unwrap_or_else(|e| e.into_inner()) = next;
    let _ = app.emit("window-opacity-changed", json!({ "opacity": next }));
    json!({ "success": true, "opacity": next })
}

#[tauri::command]
pub fn hg_native_open_external_url(url: String) -> Value {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return json!({ "success": false, "error": "缺少链接" });
    }
    let Ok(parsed) = tauri::Url::parse(trimmed) else {
        return json!({ "success": false, "error": "链接格式无效" });
    };
    let scheme = parsed.scheme();
    if (scheme != "http" && scheme != "https")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return json!({ "success": false, "error": "仅支持打开网页链接" });
    }
    let target = parsed.to_string();
    let result = {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            Command::new("rundll32.exe")
                .args(["url.dll,FileProtocolHandler", &target])
                .creation_flags(0x0800_0000)
                .spawn()
        }
        #[cfg(target_os = "macos")]
        {
            Command::new("open").arg(&target).spawn()
        }
        #[cfg(all(not(windows), not(target_os = "macos")))]
        {
            Command::new("xdg-open").arg(&target).spawn()
        }
    };
    match result {
        Ok(_) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

#[tauri::command]
pub async fn hg_native_select_folder() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let res = crate::handle_host_request(
            "dialog:open",
            &json!({ "title": "选择下载目录", "properties": ["openDirectory"] }),
        );
        res.get("filePaths")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(Value::as_str)
            .map(str::to_string)
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub fn hg_native_get_app_info(state: tauri::State<'_, NativeState>) -> Value {
    let platform = if cfg!(target_os = "windows") {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    };
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "brand": "红果短剧",
        "appName": "红果短剧",
        "platform": platform,
        "preview": false,
        "dataDir": state.paths.user_data.to_string_lossy(),
        "systemLocale": "zh-CN",
        "configMode": "default",
        "configNote": "",
        "sdkPlaybackAvailable": false,
    })
}

#[tauri::command]
pub fn hg_native_status(state: tauri::State<'_, NativeState>) -> Value {
    state.store.reload();
    let has_settings = state.store.get_section("settings").is_object();
    json!({
        "phase": 1,
        "nativeCommands": [
            "get-always-on-top",
            "set-always-on-top",
            "get-window-opacity",
            "set-window-opacity",
            "open-external-url",
            "select-folder",
        ],
        "userData": state.paths.user_data.to_string_lossy(),
        "dataFile": state.paths.data_file.to_string_lossy(),
        "hasSettingsFile": has_settings,
    })
}

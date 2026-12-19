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
    pub passthrough: Mutex<bool>,
    pub portrait_fitted: Mutex<bool>,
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
            passthrough: Mutex::new(false),
            portrait_fitted: Mutex::new(false),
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

#[tauri::command]
pub fn hg_native_set_window_layout(
    state: tauri::State<'_, NativeState>,
    layout: String,
) -> Value {
    if layout == "portrait" {
        return json!({ "success": false, "error": "竖屏模式已移除" });
    }
    *state.window_layout.lock().unwrap_or_else(|e| e.into_inner()) = "landscape".to_string();
    json!({ "success": true, "mode": "landscape" })
}

#[tauri::command]
pub fn hg_native_set_window_chrome(mode: String) -> Value {
    if mode != "light" && mode != "dark" {
        return json!({ "success": false, "error": "无法切换窗口配色" });
    }
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_get_portrait_fit(state: tauri::State<'_, NativeState>) -> Value {
    let fitted = *state.portrait_fitted.lock().unwrap_or_else(|e| e.into_inner());
    json!({ "success": true, "fitted": fitted })
}

#[tauri::command]
pub fn hg_native_get_mouse_passthrough(state: tauri::State<'_, NativeState>) -> Value {
    let enabled = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
    let key = state
        .store
        .get_section("settings")
        .get("mouse_passthrough_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    json!({
        "success": true,
        "enabled": enabled,
        "key": key,
        "shortcutRegistered": false,
    })
}

fn apply_mouse_passthrough(
    app: &tauri::AppHandle,
    state: &NativeState,
    enabled: bool,
) -> Value {
    let Some(window) = app.get_webview_window("main") else {
        return json!({ "success": false, "error": "主窗口尚未就绪" });
    };
    let _ = window.set_ignore_cursor_events(enabled);
    if enabled {
        let _ = window.set_always_on_top(true);
    } else {
        let prev_top = *state.always_on_top.lock().unwrap_or_else(|e| e.into_inner());
        let _ = window.set_always_on_top(prev_top);
    }
    *state.passthrough.lock().unwrap_or_else(|e| e.into_inner()) = enabled;
    let key = state
        .store
        .get_section("settings")
        .get("mouse_passthrough_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let payload = json!({
        "success": true,
        "enabled": enabled,
        "key": key,
        "shortcutRegistered": false,
    });
    let _ = app.emit("mouse-passthrough-state", payload.clone());
    payload
}

#[tauri::command]
pub fn hg_native_set_mouse_passthrough(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    enabled: bool,
) -> Value {
    apply_mouse_passthrough(&app, &state, enabled)
}

#[tauri::command]
pub fn hg_native_toggle_mouse_passthrough(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    let current = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
    apply_mouse_passthrough(&app, &state, !current)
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

#[cfg(windows)]
fn apply_keep_awake(active: bool) {
    #[link(name = "kernel32")]
    extern "system" {
        fn SetThreadExecutionState(es_flags: u32) -> u32;
    }
    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
    let flags = if active {
        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    unsafe {
        let _ = SetThreadExecutionState(flags);
    }
}

#[tauri::command]
pub fn hg_native_set_keep_awake(enabled: bool) -> Value {
    #[cfg(windows)]
    {
        apply_keep_awake(enabled);
        json!({ "success": true, "active": enabled })
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        json!({ "success": true, "active": false })
    }
}

#[tauri::command]
pub fn hg_native_hide_to_tray(app: tauri::AppHandle) -> Value {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        return json!({ "success": true });
    }
    json!({ "success": false, "error": "主窗口不可用" })
}

#[tauri::command]
pub fn hg_native_window_control(
    app: tauri::AppHandle,
    sidecar: tauri::State<'_, std::sync::Arc<crate::Sidecar>>,
    action: String,
) -> Value {
    let Some(window) = app.get_webview_window("main") else {
        return json!(false);
    };
    match action.as_str() {
        "minimize" => json!(window.minimize().is_ok()),
        "maximize" => {
            if window.is_maximized().unwrap_or(false) {
                json!(window.unmaximize().is_ok())
            } else {
                json!(window.maximize().is_ok())
            }
        }
        "isMaximized" => json!(window.is_maximized().unwrap_or(false)),
        "close" => {
            if sidecar.ready.load(std::sync::atomic::Ordering::SeqCst) {
                let sc = std::sync::Arc::clone(&*sidecar);
                std::thread::spawn(move || {
                    let _ = sc.call("window-control", vec![json!("close")]);
                });
                json!(true)
            } else {
                app.exit(0);
                json!(true)
            }
        }
        _ => json!(false),
    }
}

#[tauri::command]
pub async fn hg_native_test_proxy(draft: Option<Value>) -> Result<Value, String> {
    let obj = draft.as_ref().and_then(Value::as_object);
    let enabled = obj
        .and_then(|m| m.get("proxy_enabled"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mode = obj
        .and_then(|m| m.get("proxy_mode"))
        .and_then(Value::as_str)
        .unwrap_or("direct");
    let host = obj
        .and_then(|m| m.get("proxy_host"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let port = obj
        .and_then(|m| m.get("proxy_port"))
        .and_then(|v| {
            v.as_u64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(|s| s.trim().to_string()))
        })
        .unwrap_or_default();

    let mut proxy_url = String::new();
    let mut builder = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Mozilla/5.0");

    if enabled && mode == "custom" {
        if host.is_empty() {
            return Ok(json!({ "success": false, "error": "请填写完整的代理地址与端口" }));
        }
        let base = if host.contains("://") {
            host.to_string()
        } else {
            format!("http://{}", host)
        };
        proxy_url = if !port.is_empty() && !base.split("://").nth(1).unwrap_or("").contains(':') {
            format!("{}:{}", base.trim_end_matches('/'), port)
        } else {
            base
        };
        let Ok(mut proxy) = reqwest::Proxy::all(&proxy_url) else {
            return Ok(json!({ "success": false, "error": "代理地址格式无效" }));
        };
        let user = obj
            .and_then(|m| m.get("proxy_username"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let pass = obj
            .and_then(|m| m.get("proxy_password"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if !user.is_empty() {
            proxy = proxy.basic_auth(user, pass);
        }
        builder = builder.proxy(proxy);
    } else if !enabled || mode == "direct" {
        builder = builder.no_proxy();
    }

    let client = match builder.build() {
        Ok(c) => c,
        Err(err) => return Ok(json!({ "success": false, "error": err.to_string() })),
    };

    let started = std::time::Instant::now();
    match client.get("https://hongguoduanju.com/").send().await {
        Ok(resp) => {
            let ms = started.elapsed().as_millis() as u64;
            let status = resp.status().as_u16();
            if (200..400).contains(&status) {
                Ok(json!({
                    "success": true,
                    "elapsed": ms,
                    "mode": if enabled { mode } else { "direct" },
                    "via": if proxy_url.is_empty() { "(直连)" } else { &proxy_url },
                    "message": format!("红果官网连接正常（HTTP {}，耗时 {}ms）", status, ms),
                }))
            } else {
                Ok(json!({
                    "success": false,
                    "error": format!("请求返回 HTTP {}（耗时 {}ms）", status, ms),
                }))
            }
        }
        Err(err) => {
            let ms = started.elapsed().as_millis() as u64;
            Ok(json!({
                "success": false,
                "error": format!("连接失败：{}（耗时 {}ms）", err, ms),
            }))
        }
    }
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

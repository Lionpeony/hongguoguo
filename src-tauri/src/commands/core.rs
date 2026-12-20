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
pub fn hg_native_set_episode_panel_open(value: bool) -> Result<i32, String> {
    if !value {
        return Ok(0);
    }
    Err("请在竖屏模式打开选集".to_string())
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

fn load_tasks_array(user_data: &std::path::Path) -> Vec<Value> {
    let path = user_data.join("data.tasks.json");
    let raw = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    raw.as_ref()
        .and_then(|v| {
            v.as_array()
                .or_else(|| v.get("tasks").and_then(Value::as_array))
        })
        .cloned()
        .unwrap_or_default()
}

fn open_path_with_shell(target: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("explorer.exe")
            .arg(target)
            .creation_flags(0x0800_0000)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

fn reveal_path_in_folder(target: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("explorer.exe")
            .arg(format!("/select,{}", target))
            .creation_flags(0x0800_0000)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", target])
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let parent = std::path::Path::new(target)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| target.to_string());
        Command::new("xdg-open")
            .arg(&parent)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

fn is_path_inside(root: &std::path::Path, candidate: &std::path::Path) -> bool {
    let Ok(root_c) = std::fs::canonicalize(root) else {
        return false;
    };
    let Ok(cand_c) = std::fs::canonicalize(candidate) else {
        return false;
    };
    cand_c.starts_with(root_c)
}

#[tauri::command]
pub fn hg_native_show_in_folder(
    state: tauri::State<'_, NativeState>,
    file_path: String,
) -> Value {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return json!({ "success": false, "error": "缺少路径" });
    }
    let candidate = std::path::PathBuf::from(trimmed);
    let target = if candidate.exists() {
        candidate.clone()
    } else if let Some(parent) = candidate.parent().filter(|p| p.exists()) {
        parent.to_path_buf()
    } else {
        return json!({ "success": false, "error": "路径不存在" });
    };
    let settings = state.store.get_section("settings");
    let root = settings
        .get("root")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| state.paths.downloads.clone());
    let tasks = load_tasks_array(&state.paths.user_data);
    let target_str = target.to_string_lossy().to_string();
    let recorded = tasks.iter().any(|t| {
        t.get("savePath")
            .and_then(Value::as_str)
            .map_or(false, |sp| sp == trimmed || sp == target_str)
    });
    if !recorded && !is_path_inside(&root, &target) {
        return json!({ "success": false, "error": "只能打开下载目录中的文件" });
    }
    match reveal_path_in_folder(&target_str) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_open_folder(
    state: tauri::State<'_, NativeState>,
    task_id: String,
) -> Value {
    let tasks = load_tasks_array(&state.paths.user_data);
    let Some(task) = tasks
        .iter()
        .find(|t| t.get("id").and_then(Value::as_str) == Some(task_id.as_str()))
    else {
        return json!({ "success": false, "error": "任务不存在" });
    };
    let save_path = task
        .get("savePath")
        .and_then(Value::as_str)
        .unwrap_or("");
    let custom_dir = task
        .get("customDir")
        .and_then(Value::as_str)
        .unwrap_or("");
    let dir = if !custom_dir.is_empty() && std::path::Path::new(custom_dir).exists() {
        custom_dir.to_string()
    } else if !save_path.is_empty() {
        std::path::Path::new(save_path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default()
    } else {
        String::new()
    };
    if dir.is_empty() || !std::path::Path::new(&dir).exists() {
        return json!({ "success": false, "error": "保存目录不存在" });
    }
    match open_path_with_shell(&dir) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_open_episode_external(
    state: tauri::State<'_, NativeState>,
    series_id: String,
    vid_index: u64,
) -> Value {
    let tasks = load_tasks_array(&state.paths.user_data);
    let Some(save_path) = tasks.iter().find_map(|t| {
        if t.get("status").and_then(Value::as_str) != Some("completed") {
            return None;
        }
        let info = t.get("hongguoInfo")?;
        let sid = info
            .get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        let idx = info.get("vid_index").and_then(Value::as_u64).unwrap_or(0);
        if sid != series_id.trim() || idx != vid_index {
            return None;
        }
        let sp = t.get("savePath").and_then(Value::as_str)?;
        if sp.to_ascii_lowercase().ends_with(".mp4") && std::path::Path::new(sp).exists() {
            Some(sp.to_string())
        } else {
            None
        }
    }) else {
        return json!({ "success": false, "error": "请先完整下载本集，再使用系统播放器打开" });
    };
    match open_path_with_shell(&save_path) {
        Ok(()) => json!({ "success": true }),
        Err(_) => json!({ "success": false, "error": "无法打开系统播放器，请检查 MP4 的默认打开方式" }),
    }
}

fn compute_portrait_fit_size(
    vw: f64,
    vh: f64,
    work_w: f64,
    work_h: f64,
) -> Result<(f64, f64), String> {
    if !vw.is_finite() || !vh.is_finite() || vw <= 0.0 || vh <= 0.0 {
        return Err("视频画面尺寸尚未就绪，请开始播放后再试".to_string());
    }
    let ratio = vw / vh;
    let max_h = (work_h * 0.88).max(560.0);
    let max_w = (work_w * 0.88).max(360.0);
    let chrome_h = 56.0;
    let min_w = if ratio < 0.85 { 420.0 } else { 520.0 };
    let mut video_h = (max_h - chrome_h).max(504.0);
    let mut width = (video_h * ratio).round();
    if width > max_w {
        width = max_w;
        video_h = (width / ratio).round();
    }
    let final_w = width.max(min_w).min(max_w).round();
    let final_h = (video_h + chrome_h).max(560.0).min(max_h).round();
    Ok((final_w, final_h))
}

#[tauri::command]
pub fn hg_native_fit_portrait_window(
    app: tauri::AppHandle,
    payload: Option<Value>,
) -> Value {
    let Some(win) = app.get_webview_window("main") else {
        return json!({ "success": false, "error": "主窗口尚未就绪" });
    };
    if win.is_fullscreen().unwrap_or(false) {
        return json!({ "success": false, "error": "全屏状态下无法贴合窗口，请先退出全屏" });
    }
    let restore = payload
        .as_ref()
        .and_then(|p| p.get("restore"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if restore {
        let _ = win.set_size(tauri::LogicalSize::new(1600.0, 900.0));
        let _ = win.center();
        let _ = app.emit("portrait-fit-state", json!({ "fitted": false }));
        return json!({
            "success": true,
            "fitted": false,
            "bounds": { "x": 0, "y": 0, "width": 1600, "height": 900 },
            "layout": "default",
        });
    }
    let vw = payload
        .as_ref()
        .and_then(|p| p.get("videoWidth"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let vh = payload
        .as_ref()
        .and_then(|p| p.get("videoHeight"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let scale = win.scale_factor().unwrap_or(1.0);
    let (work_w, work_h) = win
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let sz = m.size();
            (sz.width as f64 / scale, sz.height as f64 / scale)
        })
        .unwrap_or((1920.0, 1080.0));
    let (w, h) = match compute_portrait_fit_size(vw, vh, work_w, work_h) {
        Ok(sz) => sz,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let _ = win.unmaximize();
    let _ = win.set_size(tauri::LogicalSize::new(w, h));
    let _ = win.center();
    let _ = app.emit("portrait-fit-state", json!({ "fitted": true }));
    json!({
        "success": true,
        "fitted": true,
        "bounds": { "x": 0, "y": 0, "width": w as i64, "height": h as i64 },
        "layout": "portrait",
    })
}

#[tauri::command]
pub fn hg_native_set_stealth_mode(
    app: tauri::AppHandle,
    enabled: bool,
) -> Value {
    let Some(win) = app.get_webview_window("main") else {
        return json!({ "success": false, "error": "无法切换小窗" });
    };
    if enabled {
        let _ = win.unmaximize();
        let _ = win.set_always_on_top(true);
        let _ = win.set_size(tauri::LogicalSize::new(360.0, 640.0));
    } else {
        let _ = win.set_always_on_top(false);
        let _ = win.set_size(tauri::LogicalSize::new(1600.0, 900.0));
        let _ = win.center();
    }
    let _ = app.emit("stealth-state", json!({ "enabled": enabled }));
    json!({ "success": true, "enabled": enabled })
}

#[tauri::command]
pub fn hg_native_floating_player_aspect_ratio(
    app: tauri::AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Value {
    let (Some(w), Some(h)) = (width, height) else {
        return json!({ "success": false });
    };
    if !w.is_finite() || !h.is_finite() || w <= 0.0 || h <= 0.0 {
        return json!({ "success": false });
    }
    if let Some(win) = app.get_webview_window("floating") {
        let ratio = (w / h).clamp(0.4, 2.5);
        let cur_w = win
            .inner_size()
            .ok()
            .map(|sz| sz.width as f64 / win.scale_factor().unwrap_or(1.0))
            .unwrap_or(360.0)
            .clamp(240.0, 1200.0);
        let next_h = (cur_w / ratio).round().clamp(180.0, 1200.0);
        let _ = win.set_size(tauri::LogicalSize::new(cur_w, next_h));
    }
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_search_window_show(
    _app: tauri::AppHandle,
    visible: Option<bool>,
    source_url: Option<String>,
) -> Value {
    let show = visible.unwrap_or(false);
    if !show {
        return json!({ "success": true });
    }
    if let Some(url) = source_url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return json!({ "success": false, "error": "搜索链接协议无效" });
        }
        return hg_native_open_external_url(url.to_string());
    }
    json!({ "success": true })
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

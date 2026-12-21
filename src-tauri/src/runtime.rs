//! 桌面运行时：老板键、鼠标穿透、系统托盘、隐身小窗、关闭/退出语义与后台调度。
//!
//! 纯 Rust 实现，对齐 Electron 版 `boss-key.js` / `desktop-ux.js` / `stealth-window.js`
//! 的可观察行为，不依赖 Node sidecar。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::core::NativeState;

pub const DEFAULT_BOSS_KEY_ACCELERATOR: &str = "CommandOrControl+Shift+H";
pub const DEFAULT_PASSTHROUGH_KEY: &str = "CommandOrControl+Shift+T";

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static TRAY: OnceLock<Mutex<Option<TrayIcon>>> = OnceLock::new();
static BOSS_SAVED_WINDOWS: Mutex<Vec<(String, bool, bool)>> = Mutex::new(Vec::new());
static BOSS_LOCK: Mutex<()> = Mutex::new(());

fn tray_slot() -> &'static Mutex<Option<TrayIcon>> {
    TRAY.get_or_init(|| Mutex::new(None))
}

fn app_handle() -> Option<&'static AppHandle> {
    APP_HANDLE.get()
}

fn apply_control_rule() -> &'static str {
    "请使用 Ctrl、Cmd 或 Alt 组合键，或 F1–F12；不能使用普通单键"
}

fn platform_primary_modifier() -> &'static str {
    if cfg!(target_os = "macos") {
        "Command"
    } else {
        "Control"
    }
}

/// 归一化鼠标穿透快捷键：与老板键同一套规则，但把平台主修饰键还原为 CommandOrControl。
pub fn normalize_passthrough_key(accelerator: Option<&str>) -> Result<String, String> {
    let cleaned = accelerator.unwrap_or("").trim();
    if cleaned.is_empty() {
        return Ok(String::new());
    }
    if cleaned.chars().count() > 64 {
        return Err("快捷键格式无效".to_string());
    }
    let validated = crate::commands::prefs::normalize_boss_key(Some(&json!({
        "enabled": true,
        "accelerator": cleaned,
    })))
    .map_err(|err| if err == "老板键设置无效" { "快捷键格式无效".to_string() } else { err })?;
    let (_, canonical) = validated;
    let parts: Vec<&str> = cleaned
        .split('+')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    let uses_cmd_or_ctrl = parts
        .iter()
        .take(parts.len().saturating_sub(1))
        .any(|p| p.eq_ignore_ascii_case("commandorcontrol") || p.eq_ignore_ascii_case("cmdorctrl"));
    if !uses_cmd_or_ctrl {
        return Ok(canonical);
    }
    let prim = platform_primary_modifier();
    let mapped: Vec<String> = canonical
        .split('+')
        .enumerate()
        .map(|(idx, part)| {
            if idx + 1 < canonical.split('+').count() && part == prim {
                "CommandOrControl".to_string()
            } else {
                part.to_string()
            }
        })
        .collect();
    Ok(mapped.join("+"))
}

fn settings_obj(state: &NativeState) -> serde_json::Map<String, Value> {
    state
        .store
        .get_section("settings")
        .as_object()
        .cloned()
        .unwrap_or_default()
}

fn save_settings_obj(state: &NativeState, settings: Value) -> Result<(), String> {
    state.store.set_section("settings", settings)
}

fn configured_passthrough_key(state: &NativeState) -> String {
    if state.passthrough_key_initialized.load(Ordering::SeqCst) {
        return state
            .passthrough_key
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
    }
    let settings = state.store.get_section("settings");
    match settings.get("mouse_passthrough_key") {
        None | Some(Value::Null) => {
            if settings.get("mouse_passthrough_key").is_none() {
                DEFAULT_PASSTHROUGH_KEY.to_string()
            } else {
                String::new()
            }
        }
        Some(Value::String(s)) => s.trim().to_string(),
        Some(_) => String::new(),
    }
}

fn boss_key_config(state: &NativeState) -> (bool, String) {
    let settings = state.store.get_section("settings");
    let stored = settings.get("boss_key");
    match stored {
        Some(v) if v.is_object() => match crate::commands::prefs::normalize_boss_key(Some(v)) {
            Ok(pair) => pair,
            Err(_) => (false, DEFAULT_BOSS_KEY_ACCELERATOR.to_string()),
        },
        _ => (false, DEFAULT_BOSS_KEY_ACCELERATOR.to_string()),
    }
}

pub fn get_boss_key_state(app: &AppHandle) -> Value {
    let state = app.state::<NativeState>();
    let (enabled, accelerator) = boss_key_config(&state);
    let registered = state
        .boss_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let error = state
        .boss_error
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    json!({
        "enabled": enabled,
        "accelerator": accelerator,
        "registered": !registered.is_empty(),
        "error": error,
        "hidden": state.boss_hidden.load(Ordering::SeqCst),
    })
}

fn emit_boss_state(app: &AppHandle, hidden: bool) {
    let _ = app.emit("boss-key-state", json!({ "hidden": hidden }));
}

fn pause_media_in_window(window: &tauri::WebviewWindow) {
    let _ = window.eval(
        "(() => { try { document.querySelectorAll('video, audio').forEach(media => { try { media.pause(); } catch (_) {} }); return true; } catch (_) { return false; } })()",
    );
}

pub fn toggle_boss_key(app: &AppHandle) -> bool {
    let _guard = BOSS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let state = app.state::<NativeState>();
    if state.boss_hidden.load(Ordering::SeqCst) {
        return restore_boss_key_locked(app);
    }
    let windows = app.webview_windows();
    let mut saved: Vec<(String, bool, bool)> = Vec::new();
    for (label, window) in windows {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if !visible && !minimized {
            continue;
        }
        let focused = window.is_focused().unwrap_or(false);
        saved.push((label, minimized, focused));
    }
    if saved.is_empty() {
        return false;
    }
    *BOSS_SAVED_WINDOWS.lock().unwrap_or_else(|e| e.into_inner()) = saved.clone();
    state.boss_hidden.store(true, Ordering::SeqCst);
    emit_boss_state(app, true);
    for (label, _, _) in &saved {
        if let Some(window) = app.get_webview_window(label) {
            pause_media_in_window(&window);
            let _ = window.hide();
        }
    }
    true
}

fn restore_boss_key_locked(app: &AppHandle) -> bool {
    let state = app.state::<NativeState>();
    if !state.boss_hidden.load(Ordering::SeqCst) {
        return false;
    }
    state.boss_hidden.store(false, Ordering::SeqCst);
    emit_boss_state(app, false);
    let windows = std::mem::take(&mut *BOSS_SAVED_WINDOWS.lock().unwrap_or_else(|e| e.into_inner()));
    let live: Vec<(String, bool, bool)> = windows
        .into_iter()
        .filter(|(label, _, _)| app.get_webview_window(label).is_some())
        .collect();
    for (label, minimized, _) in live.iter().rev() {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.show();
            if *minimized {
                let _ = window.minimize();
            }
        }
    }
    let focus = live
        .iter()
        .find(|(_, minimized, focused)| *focused && !*minimized)
        .or_else(|| live.iter().find(|(_, minimized, _)| !*minimized));
    if let Some((label, _, _)) = focus {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_focus();
        }
    }
    !live.is_empty()
}

pub fn restore_boss_key(app: &AppHandle) -> bool {
    let _guard = BOSS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    restore_boss_key_locked(app)
}

pub fn set_boss_key(app: &AppHandle, value: Option<Value>) -> Value {
    let (enabled, accelerator) = match crate::commands::prefs::normalize_boss_key(value.as_ref()) {
        Ok(pair) => pair,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let state = app.state::<NativeState>();
    if enabled {
        let pt_key = configured_passthrough_key(&state);
        if !pt_key.is_empty() {
            if let Ok((_, norm_pt)) = crate::commands::prefs::normalize_boss_key(Some(&json!({
                "enabled": true,
                "accelerator": pt_key,
            }))) {
                if norm_pt == accelerator {
                    return json!({
                        "success": false,
                        "error": "该快捷键与鼠标穿透快捷键冲突，请换一组按键",
                    });
                }
            }
        }
    }
    let prev_registered = state
        .boss_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let added = enabled && prev_registered != accelerator;
    if added && !crate::hotkeys::register_hotkey(&accelerator, "boss-key") {
        return json!({
            "success": false,
            "error": "快捷键已被占用或系统不支持，请换一组按键",
        });
    }
    let mut settings = state.store.get_section("settings");
    if !settings.is_object() {
        settings = json!({});
    }
    if let Some(obj) = settings.as_object_mut() {
        obj.insert(
            "boss_key".to_string(),
            json!({ "enabled": enabled, "accelerator": accelerator }),
        );
    }
    if let Err(err) = save_settings_obj(&state, settings) {
        if added {
            crate::hotkeys::unregister_hotkey(&accelerator);
        }
        return json!({ "success": false, "error": err });
    }
    if !prev_registered.is_empty() && (!enabled || prev_registered != accelerator) {
        crate::hotkeys::unregister_hotkey(&prev_registered);
    }
    *state
        .boss_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = if enabled {
        accelerator.clone()
    } else {
        String::new()
    };
    *state
        .boss_error
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = String::new();
    if !enabled {
        restore_boss_key(app);
    }
    let mut result = get_boss_key_state(app);
    if let Some(obj) = result.as_object_mut() {
        obj.insert("success".to_string(), json!(true));
    }
    result
}

fn normalized_boss_accelerator(state: &NativeState) -> String {
    let (_, accelerator) = boss_key_config(state);
    match crate::commands::prefs::normalize_boss_key(Some(&json!({
        "enabled": true,
        "accelerator": accelerator,
    }))) {
        Ok((_, canonical)) => canonical,
        Err(_) => String::new(),
    }
}

fn register_passthrough_shortcut(app: &AppHandle, accelerator: &str) -> bool {
    let state = app.state::<NativeState>();
    let prev_key = state
        .passthrough_key
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    let prev_registered = *state
        .passthrough_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let next_key = match normalize_passthrough_key(Some(accelerator)) {
        Ok(key) => key,
        Err(_) => return false,
    };
    if !next_key.is_empty() {
        let boss_acc = normalized_boss_accelerator(&state);
        if !boss_acc.is_empty() {
            if let Ok((_, canonical_next)) = crate::commands::prefs::normalize_boss_key(Some(&json!({
                "enabled": true,
                "accelerator": next_key,
            }))) {
                if canonical_next == boss_acc {
                    return false;
                }
            }
        }
    }
    if !prev_key.is_empty() && prev_registered {
        crate::hotkeys::unregister_hotkey(&prev_key);
    }
    *state
        .passthrough_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = false;
    if next_key.is_empty() {
        *state
            .passthrough_key
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = String::new();
        state.passthrough_key_initialized.store(true, Ordering::SeqCst);
        return false;
    }
    let registered = crate::hotkeys::register_hotkey(&next_key, "mouse-passthrough");
    if !registered {
        if !prev_key.is_empty() && prev_registered && prev_key != next_key {
            let restored = crate::hotkeys::register_hotkey(&prev_key, "mouse-passthrough");
            *state
                .passthrough_key
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = prev_key;
            *state
                .passthrough_registered
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = restored;
        }
        return false;
    }
    *state
        .passthrough_key
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = next_key;
    state.passthrough_key_initialized.store(true, Ordering::SeqCst);
    *state
        .passthrough_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = true;
    true
}

fn passthrough_event_payload(state: &NativeState) -> Value {
    json!({
        "enabled": *state.passthrough.lock().unwrap_or_else(|e| e.into_inner()),
        "key": configured_passthrough_key(state),
        "shortcutRegistered": *state.passthrough_registered.lock().unwrap_or_else(|e| e.into_inner()),
    })
}

fn notify_passthrough(app: &AppHandle) {
    let state = app.state::<NativeState>();
    let _ = app.emit("mouse-passthrough-state", passthrough_event_payload(&state));
    refresh_tray_menu(app);
}

pub fn get_mouse_passthrough(app: &AppHandle) -> Value {
    let state = app.state::<NativeState>();
    let mut payload = passthrough_event_payload(&state);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("success".to_string(), json!(true));
    }
    payload
}

fn main_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window("main")
}

/// 设计稿画布宽度：整个界面按 `窗口逻辑宽度 / 1280` 等比缩放，版式不随窗口尺寸重排（对齐 Electron 版）。
const DESIGN_CANVAS_WIDTH: f64 = 1280.0;
const SCALE_SYNC_DELAY_MS: u64 = 100;
static SCALE_SYNC_SCHEDULED: AtomicBool = AtomicBool::new(false);

fn get_design_scale(width: f64) -> f64 {
    if !width.is_finite() || width <= 0.0 {
        return 1.0;
    }
    (width / DESIGN_CANVAS_WIDTH).clamp(0.5, 3.0)
}

/// 计算并应用 webview 缩放：非隐身时 CSS 视口恒为 1280 设计画布宽，隐身小窗为 1.0，再乘以用户 ui_zoom。
pub fn sync_main_window_scale(app: &AppHandle) {
    let Some(win) = main_window(app) else {
        return;
    };
    let state = app.state::<NativeState>();
    let stealth_enabled = state.stealth.lock().unwrap_or_else(|e| e.into_inner()).enabled;
    let width = win
        .inner_size()
        .ok()
        .map(|sz| sz.width as f64 / win.scale_factor().unwrap_or(1.0))
        .unwrap_or(0.0);
    let design_scale = if stealth_enabled {
        1.0
    } else {
        get_design_scale(width)
    };
    let settings = state.store.get_section("settings");
    let ui_zoom = crate::commands::prefs::get_window_scale(settings.get("ui_zoom"));
    let scale = (design_scale * ui_zoom).clamp(0.25, 5.0);
    let _ = win.set_zoom(scale);
}

/// 窗口尺寸变化期间 100ms 节流后再同步，避免拖拽时每帧 set_zoom；同步时读取的是最新宽度。
pub fn schedule_main_window_scale(app: &AppHandle) {
    if SCALE_SYNC_SCHEDULED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(SCALE_SYNC_DELAY_MS));
        SCALE_SYNC_SCHEDULED.store(false, Ordering::SeqCst);
        sync_main_window_scale(&app);
    });
}

fn tray_available() -> bool {
    tray_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
}

fn ensure_tray(app: &AppHandle) -> bool {
    if !tray_available() {
        return false;
    }
    if let Some(tray) = tray_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
    {
        let _ = tray.set_visible(true);
    }
    let state = app.state::<NativeState>();
    state.tray_visible.store(true, Ordering::SeqCst);
    refresh_tray_menu(app);
    true
}

fn destroy_tray_if_unused(app: &AppHandle) {
    let state = app.state::<NativeState>();
    let tray_enabled = settings_obj(&state)
        .get("tray_enabled")
        .and_then(Value::as_bool)
        == Some(true);
    let passthrough = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
    if tray_enabled || passthrough {
        return;
    }
    if let Some(tray) = tray_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
    {
        let _ = tray.set_visible(false);
    }
    state.tray_visible.store(false, Ordering::SeqCst);
}

fn sync_tray_for_settings(app: &AppHandle, tray_enabled: bool) {
    if tray_enabled {
        ensure_tray(app);
    } else {
        destroy_tray_if_unused(app);
    }
}

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let state = app.state::<NativeState>();
    let passthrough = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
    let stealth_enabled = state
        .stealth
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .enabled;
    let show_item = MenuItem::with_id(app, "show", "显示 红果短剧", true, None::<&str>)?;
    let close_passthrough = if passthrough {
        Some(MenuItem::with_id(
            app,
            "close_passthrough",
            "关闭鼠标穿透",
            true,
            None::<&str>,
        )?)
    } else {
        None
    };
    let exit_stealth = if stealth_enabled {
        Some(MenuItem::with_id(
            app,
            "exit_stealth",
            "退出隐身小窗",
            true,
            None::<&str>,
        )?)
    } else {
        None
    };
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 红果短剧", true, None::<&str>)?;
    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![&show_item];
    if let Some(item) = &close_passthrough {
        items.push(item);
    }
    if let Some(item) = &exit_stealth {
        items.push(item);
    }
    items.push(&sep);
    items.push(&quit_item);
    Menu::with_items(app, &items)
}

fn refresh_tray_menu(app: &AppHandle) {
    let Some(tray) = tray_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .cloned()
    else {
        return;
    };
    if let Ok(menu) = build_tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn handle_tray_menu(app: &AppHandle, id: &str) {
    match id {
        "show" => show_main_window(app),
        "close_passthrough" => {
            set_mouse_passthrough(app, false);
        }
        "exit_stealth" => {
            let _ = set_stealth_mode(app, false);
        }
        "quit" => quit_app(app),
        _ => {}
    }
}

fn init_tray(app: &AppHandle) -> tauri::Result<()> {
    if tray_available() {
        return Ok(());
    }
    let menu = build_tray_menu(app)?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("红果短剧")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            handle_tray_menu(app, event.id().as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    let _ = tray.set_visible(false);
    *tray_slot().lock().unwrap_or_else(|e| e.into_inner()) = Some(tray);
    app.state::<NativeState>()
        .tray_visible
        .store(false, Ordering::SeqCst);
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    restore_boss_key(app);
    let state = app.state::<NativeState>();
    if *state.passthrough.lock().unwrap_or_else(|e| e.into_inner()) {
        set_mouse_passthrough(app, false);
    }
    let Some(win) = main_window(app) else {
        return;
    };
    if win.is_minimized().unwrap_or(false) {
        let _ = win.unminimize();
    }
    let _ = win.show();
    let _ = win.set_focus();
}

pub fn set_mouse_passthrough(app: &AppHandle, enabled: bool) -> Value {
    let next = enabled;
    let Some(win) = main_window(app) else {
        return json!({ "success": false, "error": "主窗口尚未就绪" });
    };
    let state = app.state::<NativeState>();
    let prev = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
    if next {
        let tray_ok = ensure_tray(app) || tray_available();
        let configured = configured_passthrough_key(&state);
        let mut registered = *state
            .passthrough_registered
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if !registered && !configured.is_empty() {
            registered = register_passthrough_shortcut(app, &configured);
        }
        if !registered && !tray_ok {
            destroy_tray_if_unused(app);
            return json!({
                "success": false,
                "error": "无法开启鼠标穿透：全局快捷键不可用且系统托盘图标未就绪，已取消以防窗口无法恢复",
            });
        }
        if !prev {
            let current_aot = *state.always_on_top.lock().unwrap_or_else(|e| e.into_inner());
            *state
                .passthrough_prev_aot
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(current_aot);
        }
        let _ = win.set_always_on_top(true);
    } else if prev {
        let prev_aot = state
            .passthrough_prev_aot
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(aot) = prev_aot {
            let _ = win.set_always_on_top(aot);
        }
    }
    let _ = win.set_ignore_cursor_events(next);
    *state.passthrough.lock().unwrap_or_else(|e| e.into_inner()) = next;
    if !next {
        destroy_tray_if_unused(app);
    }
    notify_passthrough(app);
    let mut payload = passthrough_event_payload(&state);
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("success".to_string(), json!(true));
    }
    payload
}

pub fn toggle_mouse_passthrough(app: &AppHandle) -> Value {
    let state = app.state::<NativeState>();
    let current = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
    set_mouse_passthrough(app, !current)
}

pub fn set_mouse_passthrough_key(app: &AppHandle, key: Option<String>, persist: bool) -> Value {
    let normalized = match normalize_passthrough_key(key.as_deref()) {
        Ok(key) => key,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let state = app.state::<NativeState>();
    if !normalized.is_empty() {
        let boss_acc = normalized_boss_accelerator(&state);
        if !boss_acc.is_empty() {
            if let Ok((_, canonical)) = crate::commands::prefs::normalize_boss_key(Some(&json!({
                "enabled": true,
                "accelerator": normalized,
            }))) {
                if canonical == boss_acc {
                    return json!({
                        "success": false,
                        "error": "该快捷键与老板键冲突，请换一组按键",
                    });
                }
            }
        }
    }
    let registered = register_passthrough_shortcut(app, &normalized);
    if !normalized.is_empty() && !registered {
        return json!({
            "success": false,
            "error": "该全局快捷键已被其他程序占用，请换一个组合键",
        });
    }
    if persist {
        let mut settings = state.store.get_section("settings");
        if !settings.is_object() {
            settings = json!({});
        }
        if let Some(obj) = settings.as_object_mut() {
            obj.insert("mouse_passthrough_key".to_string(), json!(normalized));
        }
        let _ = save_settings_obj(&state, settings);
    }
    notify_passthrough(app);
    json!({
        "success": true,
        "key": configured_passthrough_key(&state),
        "shortcutRegistered": *state.passthrough_registered.lock().unwrap_or_else(|e| e.into_inner()),
    })
}

pub fn hide_to_tray(app: &AppHandle) -> Value {
    let Some(win) = main_window(app) else {
        return json!({ "success": false, "error": "主窗口尚未就绪" });
    };
    if !ensure_tray(app) {
        return json!({ "success": false, "error": "系统托盘不可用，无法隐藏到托盘" });
    }
    let state = app.state::<NativeState>();
    if *state.passthrough.lock().unwrap_or_else(|e| e.into_inner()) {
        set_mouse_passthrough(app, false);
    }
    let _ = win.hide();
    json!({ "success": true })
}

pub fn handle_close_requested(app: &AppHandle) -> bool {
    let state = app.state::<NativeState>();
    if state.quitting.load(Ordering::SeqCst) {
        return false;
    }
    let tray_enabled = settings_obj(&state)
        .get("tray_enabled")
        .and_then(Value::as_bool)
        == Some(true);
    if tray_enabled {
        let result = hide_to_tray(app);
        if result.get("success").and_then(Value::as_bool) == Some(true) {
            return true;
        }
    }
    false
}

fn emit_stealth_state(app: &AppHandle, state: &NativeState) {
    let st = state.stealth.lock().unwrap_or_else(|e| e.into_inner());
    let _ = app.emit(
        "stealth-state",
        json!({ "enabled": st.enabled, "concealed": st.concealed }),
    );
}

fn parse_wake_region(state: &NativeState) -> (f64, f64, f64, f64) {
    let settings = state.store.get_section("settings");
    let raw = settings.get("stealth_wake_region");
    if let Some(obj) = raw.and_then(Value::as_object) {
        let x = obj.get("x").and_then(Value::as_f64);
        let y = obj.get("y").and_then(Value::as_f64);
        let w = obj.get("width").and_then(Value::as_f64);
        let h = obj.get("height").and_then(Value::as_f64);
        if let (Some(x), Some(y), Some(w), Some(h)) = (x, y, w, h) {
            if obj.len() == 4
                && x.is_finite()
                && y.is_finite()
                && w.is_finite()
                && h.is_finite()
                && x >= 0.0
                && y >= 0.0
                && w >= 0.05
                && h >= 0.05
                && x + w <= 1.0
                && y + h <= 1.0
            {
                return (x, y, w, h);
            }
        }
    }
    (0.0, 0.0, 1.0, 1.0)
}

fn stealth_reveal(window: &tauri::WebviewWindow, _state: &NativeState) {
    let _ = window.set_ignore_cursor_events(false);
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        crate::hotkeys::set_window_opacity(hwnd.0, 1.0);
    }
}

fn stealth_conceal(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        crate::hotkeys::set_window_opacity(hwnd.0, 0.0);
    }
    #[cfg(not(windows))]
    let _ = window;
    let _ = window.set_ignore_cursor_events(true);
}

pub fn set_stealth_mode(app: &AppHandle, enabled: bool) -> Value {
    let Some(win) = main_window(app) else {
        return json!({ "success": false, "error": "无法切换小窗" });
    };
    let state = app.state::<NativeState>();
    {
        let st = state.stealth.lock().unwrap_or_else(|e| e.into_inner());
        if enabled == st.enabled {
            return json!({ "success": true });
        }
    }
    if enabled {
        if win.is_fullscreen().unwrap_or(false) {
            return json!({ "success": false, "error": "请先退出全屏，再开启隐身小窗" });
        }
        let mut st = state.stealth.lock().unwrap_or_else(|e| e.into_inner());
        let maximized = win.is_maximized().unwrap_or(false);
        if maximized {
            let _ = win.unmaximize();
        }
        let pos = win
            .outer_position()
            .unwrap_or(tauri::PhysicalPosition::new(0, 0));
        let size = win
            .outer_size()
            .unwrap_or(tauri::PhysicalSize::new(1280, 720));
        let on_top = *state.always_on_top.lock().unwrap_or_else(|e| e.into_inner());
        let saved = crate::commands::core::StealthSaved {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            always_on_top: on_top,
            maximized,
        };
        let cursor = crate::hotkeys::cursor_position().unwrap_or((400, 320));
        let area = crate::hotkeys::work_area_for_point(cursor.0, cursor.1)
            .or_else(crate::hotkeys::primary_work_area)
            .unwrap_or((0, 0, 1920, 1080));
        let (ax, ay, aw, ah) = area;
        let width = 400i32.min(aw.max(1));
        let height = 600i32.min(ah.max(1));
        let x = (cursor.0 - width / 2).clamp(ax, (ax + aw - width).max(ax));
        let y = (cursor.1 - 60).clamp(ay, (ay + ah - height).max(ay));
        let _ = win.set_min_size(Some(tauri::PhysicalSize::new(
            width.min(300).max(1) as u32,
            height.min(360).max(1) as u32,
        )));
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = win.set_size(tauri::PhysicalSize::new(width as u32, height as u32));
        let _ = win.set_always_on_top(true);
        stealth_reveal(&win, &state);
        st.enabled = true;
        st.concealed = false;
        st.saved = Some(saved);
        st.generation = st.generation.wrapping_add(1);
        let generation = st.generation;
        drop(st);
        emit_stealth_state(app, &state);
        refresh_tray_menu(app);
        spawn_stealth_poll(app.clone(), generation);
        sync_main_window_scale(app);
    } else {
        let mut st = state.stealth.lock().unwrap_or_else(|e| e.into_inner());
        st.generation = st.generation.wrapping_add(1);
        let saved = st.saved.take();
        st.enabled = false;
        st.concealed = false;
        drop(st);
        stealth_reveal(&win, &state);
        if let Some(saved) = saved {
            let _ = win.set_min_size(Some(tauri::LogicalSize::new(960.0, 640.0)));
            let _ = win.set_position(tauri::PhysicalPosition::new(saved.x, saved.y));
            let _ = win.set_size(tauri::PhysicalSize::new(
                saved.width.max(1),
                saved.height.max(1),
            ));
            let _ = win.set_always_on_top(saved.always_on_top);
            if saved.maximized {
                let _ = win.maximize();
            }
        }
        let user_opacity = *state.opacity.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(windows)]
        if let Ok(hwnd) = win.hwnd() {
            crate::hotkeys::set_window_opacity(hwnd.0, user_opacity);
        }
        emit_stealth_state(app, &state);
        refresh_tray_menu(app);
        sync_main_window_scale(app);
    }
    json!({ "success": true })
}

fn spawn_stealth_poll(app: AppHandle, generation: u64) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let Some(win) = app.get_webview_window("main") else {
            return;
        };
        let state = app.state::<NativeState>();
        {
            let st = state.stealth.lock().unwrap_or_else(|e| e.into_inner());
            if !st.enabled || st.generation != generation {
                return;
            }
        }
        let Some((cx, cy)) = crate::hotkeys::cursor_position() else {
            continue;
        };
        let pos = match win.outer_position() {
            Ok(p) => p,
            Err(_) => continue,
        };
        let size = match win.outer_size() {
            Ok(s) => s,
            Err(_) => continue,
        };
        let minimized = win.is_minimized().unwrap_or(false);
        let bx = pos.x as f64;
        let by = pos.y as f64;
        let bw = size.width as f64;
        let bh = size.height as f64;
        let cx_f = cx as f64;
        let cy_f = cy as f64;
        let outside = minimized
            || cx_f < bx
            || cx_f >= bx + bw
            || cy_f < by
            || cy_f >= by + bh;
        let mut st = state.stealth.lock().unwrap_or_else(|e| e.into_inner());
        if !st.enabled || st.generation != generation {
            return;
        }
        let region = if st.concealed {
            Some(parse_wake_region(&state))
        } else {
            None
        };
        let inside_wake = match region {
            Some((rx, ry, rw, rh)) => {
                !outside
                    && cx_f >= bx + bw * rx
                    && cx_f < bx + bw * (rx + rw)
                    && cy_f >= by + bh * ry
                    && cy_f < by + bh * (ry + rh)
            }
            None => false,
        };
        let next_concealed = if st.concealed {
            !inside_wake
        } else {
            outside
        };
        if next_concealed == st.concealed {
            continue;
        }
        st.concealed = next_concealed;
        drop(st);
        if next_concealed {
            stealth_conceal(&win);
        } else {
            stealth_reveal(&win, &state);
        }
        emit_stealth_state(&app, &state);
    });
}

pub fn sync_passthrough_key(app: &AppHandle, key: Option<String>) -> Value {
    set_mouse_passthrough_key(app, key, false)
}

pub fn on_settings_saved(app: &AppHandle, submitted: Option<&Value>) {
    let Some(obj) = submitted.and_then(Value::as_object) else {
        return;
    };
    if obj.contains_key("mouse_passthrough_key") {
        let state = app.state::<NativeState>();
        let latest = settings_obj(&state);
        let key = match latest.get("mouse_passthrough_key") {
            Some(Value::String(s)) => Some(s.clone()),
            Some(Value::Null) | None => None,
            Some(_) => None,
        };
        let _ = sync_passthrough_key(app, key);
    }
    if obj.contains_key("tray_enabled") {
        let state = app.state::<NativeState>();
        let enabled = settings_obj(&state)
            .get("tray_enabled")
            .and_then(Value::as_bool)
            == Some(true);
        sync_tray_for_settings(app, enabled);
    }
    if obj.contains_key("stealth_wake_region") {
        // 新区域立即由隐身轮询线程读取；这里无需重启轮询。
    }
}

pub fn quit_app(app: &AppHandle) {
    let state = app.state::<NativeState>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    shutdown_runtime(app);
    app.exit(0);
}

pub fn shutdown_runtime(app: &AppHandle) {
    crate::hotkeys::unregister_all_hotkeys();
    let _ = crate::downloads::shutdown(app);
    if let Some(tray) = tray_slot()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    {
        let _ = tray.set_visible(false);
    }
    let state = app.state::<NativeState>();
    state.boss_hidden.store(false, Ordering::SeqCst);
}

pub fn dispatch_hotkey(action: &str) {
    let Some(app) = app_handle().cloned() else {
        return;
    };
    match action {
        "boss-key" => {
            toggle_boss_key(&app);
        }
        "mouse-passthrough" => {
            let state = app.state::<NativeState>();
            let current = *state.passthrough.lock().unwrap_or_else(|e| e.into_inner());
            set_mouse_passthrough(&app, !current);
        }
        _ => {}
    }
}

/// 启动时注册快捷键、初始化托盘并拉起后台调度。需在主窗口创建后调用。
pub fn init(app: &AppHandle) {
    let _ = APP_HANDLE.set(app.clone());
    let state = app.state::<NativeState>();

    // 老板键
    let settings = state.store.get_section("settings");
    let stored_boss = settings.get("boss_key");
    let (boss_enabled, boss_acc) = match stored_boss {
        Some(v) if v.is_object() => match crate::commands::prefs::normalize_boss_key(Some(v)) {
            Ok(pair) => pair,
            Err(err) => {
                *state.boss_error.lock().unwrap_or_else(|e| e.into_inner()) = err;
                (false, DEFAULT_BOSS_KEY_ACCELERATOR.to_string())
            }
        },
        None | Some(Value::Null) => (false, DEFAULT_BOSS_KEY_ACCELERATOR.to_string()),
        Some(_) => {
            *state.boss_error.lock().unwrap_or_else(|e| e.into_inner()) =
                "老板键设置无效".to_string();
            (false, DEFAULT_BOSS_KEY_ACCELERATOR.to_string())
        }
    };
    if boss_enabled {
        if crate::hotkeys::register_hotkey(&boss_acc, "boss-key") {
            *state
                .boss_registered
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = boss_acc.clone();
        } else {
            *state.boss_error.lock().unwrap_or_else(|e| e.into_inner()) =
                "快捷键已被占用或系统不支持，请换一组按键".to_string();
        }
    }

    // 鼠标穿透快捷键
    let raw_key = settings.get("mouse_passthrough_key");
    let initial_key = match raw_key {
        None => DEFAULT_PASSTHROUGH_KEY.to_string(),
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Null) => String::new(),
        Some(_) => String::new(),
    };
    *state
        .passthrough_key
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = String::new();
    state.passthrough_key_initialized.store(true, Ordering::SeqCst);
    *state
        .passthrough_registered
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = false;
    if !initial_key.is_empty() {
        let _ = register_passthrough_shortcut(app, &initial_key);
    }

    // 托盘（默认隐藏，按 tray_enabled / 鼠标穿透按需显示）
    if let Err(err) = init_tray(app) {
        eprintln!("[runtime] 初始化系统托盘失败: {}", err);
    }
    let tray_enabled = settings.get("tray_enabled").and_then(Value::as_bool) == Some(true);
    sync_tray_for_settings(app, tray_enabled);

    start_background_tasks(app);
    sync_main_window_scale(app);
}

fn start_background_tasks(app: &AppHandle) {
    let _ = app;
    // 后台任务（片源策略、观看记录检查、下载恢复）由各自模块在初始化时启动。
    crate::downloads::on_startup(app);
    crate::source_pack::start_scheduler(app);
}

pub fn current_timestamp_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 生成 UUID v4（用于扫码登录会话、设备 cdid 等）。
pub fn random_uuid_v4() -> String {
    use sha2::{Digest, Sha256};
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let mut hasher = Sha256::new();
    hasher.update(nanos.to_le_bytes());
    hasher.update(seq.to_le_bytes());
    hasher.update(pid.to_le_bytes());
    let hash = hasher.finalize();
    let mut b = [0u8; 16];
    b.copy_from_slice(&hash[..16]);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

/// 读取设置里的最大并发下载数（1..=10，默认 3）。
pub fn max_concurrent_downloads(state: &NativeState) -> usize {
    let settings = state.store.get_section("settings");
    settings
        .get("max_concurrent")
        .and_then(|v| {
            v.as_u64()
                .map(|n| n as i64)
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
                .or_else(|| v.as_f64().map(|f| f as i64))
        })
        .filter(|n| (1..=10).contains(n))
        .map(|n| n as usize)
        .unwrap_or(3)
}

#[allow(dead_code)]
fn _keep_control_rule_referenced() -> &'static str {
    apply_control_rule()
}

#[allow(dead_code)]
fn _runtime_uses_bool() -> AtomicBool {
    AtomicBool::new(false)
}

#[cfg(test)]
mod tests {
    use super::get_design_scale;

    #[test]
    fn design_scale_clamps_to_canvas_ratio() {
        assert_eq!(get_design_scale(1280.0), 1.0);
        assert_eq!(get_design_scale(1600.0), 1.25);
        assert_eq!(get_design_scale(100.0), 0.5);
        assert_eq!(get_design_scale(10000.0), 3.0);
        assert_eq!(get_design_scale(0.0), 1.0);
        assert_eq!(get_design_scale(f64::NAN), 1.0);
    }
}

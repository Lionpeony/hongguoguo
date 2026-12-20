// 红果短剧 Tauri 2 外壳（Windows 优先）：真实窗口在 Rust，Electron 主进程逻辑以 Node sidecar 运行。
// 渲染层 bridge.js 调 hg_invoke → stdin/stdout JSON 行往返；事件与窗口操作由 stdout 推回 Rust。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod downloader;
mod dpapi;
mod hongguo;
mod media_proxy;
mod paths;
mod store;

use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

const READY_TIMEOUT: Duration = Duration::from_secs(30);
const CALL_TIMEOUT: Duration = Duration::from_secs(600);

struct Sidecar {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    next_id: AtomicU64,
    ready: AtomicBool,
    failure: Mutex<Option<String>>,
    media_port: Mutex<u16>,
    media_token: Mutex<String>,
}

impl Sidecar {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            stdin: Mutex::new(None),
            child: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            ready: AtomicBool::new(false),
            failure: Mutex::new(None),
            media_port: Mutex::new(0),
            media_token: Mutex::new(String::new()),
        })
    }

    fn write_json(&self, value: &Value) -> Result<(), String> {
        let line = value.to_string();
        let mut guard = self.stdin.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_mut() {
            Some(stdin) => stdin
                .write_all(line.as_bytes())
                .and_then(|_| stdin.write_all(b"\n"))
                .and_then(|_| stdin.flush())
                .map_err(|e| format!("SIDECAR_WRITE_FAILED: {}", e)),
            None => Err("SIDECAR_WRITE_FAILED: stdin closed".to_string()),
        }
    }

    // 开发构建优先使用源码目录 sidecar，确保 ROOT 指向仓库根目录；打包版本使用资源目录。
    fn resolve_script(app: &tauri::AppHandle) -> PathBuf {
        let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("sidecar")
            .join("index.cjs");
        if cfg!(debug_assertions) && dev_path.exists() {
            return dev_path;
        }
        let packaged = app
            .path()
            .resource_dir()
            .ok()
            .map(|dir| dir.join("sidecar").join("index.cjs"))
            .filter(|path| path.exists());
        packaged.unwrap_or(dev_path)
    }

    fn fail(&self, reason: String) {
        let mut failure = self.failure.lock().unwrap_or_else(|e| e.into_inner());
        if failure.is_none() {
            *failure = Some(reason);
        }
        let reason = failure.clone().unwrap_or_default();
        drop(failure);
        self.ready.store(false, Ordering::SeqCst);
        let pending = std::mem::take(&mut *self.pending.lock().unwrap_or_else(|e| e.into_inner()));
        for (_, tx) in pending {
            let _ = tx.send(Err(reason.clone()));
        }
    }

    fn start(app: tauri::AppHandle) -> Arc<Self> {
        let state = Self::new();
        let script = Self::resolve_script(&app);
        let root = script
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        let node_program = std::env::var("HG_SIDECAR_NODE").unwrap_or_else(|_| "node".to_string());

        let mut command = Command::new(&node_program);
        command
            .arg(&script)
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // 逻辑像素尺寸（物理像素 / 缩放）传给 sidecar，供 screen 模块返回正确显示器尺寸。
        if let Ok(Some(monitor)) = app.primary_monitor() {
            let scale = monitor.scale_factor();
            let size = monitor.size();
            let width = (size.width as f64 / scale).round() as u32;
            let height = (size.height as f64 / scale).round() as u32;
            command.env("HG_DISPLAY_SIZE", format!("{}x{}", width, height));
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }

        match command.spawn() {
            Ok(mut child) => {
                let stdin = child.stdin.take();
                let stdout = child.stdout.take();
                let stderr = child.stderr.take();
                *state.stdin.lock().unwrap_or_else(|e| e.into_inner()) = stdin;
                *state.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);

                if let Some(stderr) = stderr {
                    std::thread::spawn(move || {
                        for line in std::io::BufReader::new(stderr).lines().map_while(Result::ok) {
                            eprintln!("[sidecar] {}", line);
                        }
                    });
                }
                if let Some(stdout) = stdout {
                    let state_for_reader = Arc::clone(&state);
                    let app_for_reader = app.clone();
                    std::thread::spawn(move || read_stdout(app_for_reader, state_for_reader, stdout));
                }
            }
            Err(error) => {
                state.fail(format!("SIDECAR_SPAWN_FAILED: {} ({})", error, node_program));
                eprintln!("[sidecar] spawn failed: {}", error);
            }
        }
        state
    }

    fn call(&self, channel: &str, args: Vec<Value>) -> Result<Value, String> {
        let deadline = Instant::now() + READY_TIMEOUT;
        while !self.ready.load(Ordering::SeqCst) {
            if let Some(reason) = self.failure.lock().unwrap_or_else(|e| e.into_inner()).clone() {
                return Err(reason);
            }
            if Instant::now() >= deadline {
                return Err(format!("SIDECAR_NOT_READY: {}", channel));
            }
            std::thread::sleep(Duration::from_millis(20));
        }

        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);

        let line = json!({ "id": id, "channel": channel, "args": args }).to_string();
        let write_result = {
            let mut guard = self.stdin.lock().unwrap_or_else(|e| e.into_inner());
            match guard.as_mut() {
                Some(stdin) => stdin
                    .write_all(line.as_bytes())
                    .and_then(|_| stdin.write_all(b"\n"))
                    .and_then(|_| stdin.flush()),
                None => Err(std::io::Error::new(
                    std::io::ErrorKind::NotConnected,
                    "stdin closed",
                )),
            }
        };
        if let Err(error) = write_result {
            self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            return Err(format!("SIDECAR_WRITE_FAILED: {}", error));
        }

        match rx.recv_timeout(CALL_TIMEOUT) {
            Ok(result) => result,
            Err(_) => {
                self.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                Err(format!("SIDECAR_TIMEOUT: {}", channel))
            }
        }
    }

    fn shutdown(&self) {
        if let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *self.stdin.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

// ===== 全局快捷键（Windows RegisterHotKey 消息线程，零新依赖） =====
#[cfg(windows)]
mod win_native {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::sync::{Arc, OnceLock};

    use serde_json::json;

    use super::Sidecar;

    type HWND = *mut c_void;

    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_LAYERED: isize = 0x0008_0000;
    const LWA_ALPHA: u32 = 0x0000_0002;
    const WM_HOTKEY: u32 = 0x0312;
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;
    const MOD_NOREPEAT: u32 = 0x4000;
    const PM_REMOVE: u32 = 0x0001;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MSG {
        hwnd: HWND,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: POINT,
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongW(hwnd: HWND, n_index: i32) -> isize;
        fn SetWindowLongW(hwnd: HWND, n_index: i32, dw_new_long: isize) -> isize;
        fn SetLayeredWindowAttributes(hwnd: HWND, cr_key: u32, b_alpha: u8, dw_flags: u32) -> i32;
        fn RegisterHotKey(hwnd: HWND, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: HWND, id: i32) -> i32;
        fn PeekMessageW(lp_msg: *mut MSG, hwnd: HWND, w_msg_filter_min: u32, w_msg_filter_max: u32, w_remove_msg: u32) -> i32;
    }

    pub fn set_window_opacity(hwnd_raw: *mut c_void, opacity: f64) {
        let clamped = opacity.clamp(0.0, 1.0);
        let alpha = (clamped * 255.0).round() as u8;
        unsafe {
            let ex_style = GetWindowLongW(hwnd_raw, GWL_EXSTYLE);
            if ex_style & WS_EX_LAYERED == 0 {
                SetWindowLongW(hwnd_raw, GWL_EXSTYLE, ex_style | WS_EX_LAYERED);
            }
            let _ = SetLayeredWindowAttributes(hwnd_raw, 0, alpha, LWA_ALPHA);
        }
    }

    enum HotkeyCmd {
        Register { accelerator: String, sidecar: Arc<Sidecar> },
        Unregister { accelerator: String },
        UnregisterAll,
    }

    fn parse_accelerator(acc: &str) -> Option<(u32, u32)> {
        let mut mods = MOD_NOREPEAT;
        let parts: Vec<&str> = acc.split('+').map(str::trim).filter(|s| !s.is_empty()).collect();
        let key = parts.last()?.to_ascii_uppercase();
        for m in &parts[..parts.len().saturating_sub(1)] {
            match m.to_ascii_lowercase().as_str() {
                "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => mods |= MOD_CONTROL,
                "alt" | "option" => mods |= MOD_ALT,
                "shift" => mods |= MOD_SHIFT,
                "cmd" | "command" | "meta" | "super" | "win" => mods |= MOD_WIN,
                _ => return None,
            }
        }
        let vk = if key.len() == 1 {
            let b = key.as_bytes()[0];
            if b.is_ascii_uppercase() || b.is_ascii_digit() {
                b as u32
            } else {
                return None;
            }
        } else if key == "SPACE" {
            0x20
        } else if let Some(num) = key.strip_prefix('F').and_then(|s| s.parse::<u32>().ok()) {
            if (1..=12).contains(&num) {
                0x6F + num // VK_F1 = 0x70
            } else {
                return None;
            }
        } else {
            return None;
        };
        Some((mods, vk))
    }

    static HOTKEY_TX: OnceLock<Sender<HotkeyCmd>> = OnceLock::new();

    fn sender() -> &'static Sender<HotkeyCmd> {
        HOTKEY_TX.get_or_init(|| {
            let (tx, rx): (Sender<HotkeyCmd>, Receiver<HotkeyCmd>) = mpsc::channel();
            std::thread::spawn(move || {
                let mut next_id: i32 = 1;
                let mut by_acc: HashMap<String, i32> = HashMap::new();
                let mut by_id: HashMap<i32, (String, Arc<Sidecar>)> = HashMap::new();
                let mut msg = MSG {
                    hwnd: std::ptr::null_mut(),
                    message: 0,
                    w_param: 0,
                    l_param: 0,
                    time: 0,
                    pt: POINT { x: 0, y: 0 },
                };
                loop {
                    while let Ok(cmd) = rx.try_recv() {
                        match cmd {
                            HotkeyCmd::Register { accelerator, sidecar } => {
                                if let Some(old_id) = by_acc.remove(&accelerator) {
                                    unsafe { let _ = UnregisterHotKey(std::ptr::null_mut(), old_id); }
                                    by_id.remove(&old_id);
                                }
                                let Some((mods, vk)) = parse_accelerator(&accelerator) else {
                                    let _ = sidecar.write_json(&json!({ "hotkeyFailed": accelerator }));
                                    continue;
                                };
                                let id = next_id;
                                next_id = next_id.wrapping_add(1).max(1);
                                let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), id, mods, vk) } != 0;
                                if ok {
                                    by_acc.insert(accelerator.clone(), id);
                                    by_id.insert(id, (accelerator, sidecar));
                                } else {
                                    let _ = sidecar.write_json(&json!({ "hotkeyFailed": accelerator }));
                                }
                            }
                            HotkeyCmd::Unregister { accelerator } => {
                                if let Some(id) = by_acc.remove(&accelerator) {
                                    unsafe { let _ = UnregisterHotKey(std::ptr::null_mut(), id); }
                                    by_id.remove(&id);
                                }
                            }
                            HotkeyCmd::UnregisterAll => {
                                for (_, id) in by_acc.drain() {
                                    unsafe { let _ = UnregisterHotKey(std::ptr::null_mut(), id); }
                                }
                                by_id.clear();
                            }
                        }
                    }
                    unsafe {
                        while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                            if msg.message == WM_HOTKEY {
                                let id = msg.w_param as i32;
                                if let Some((acc, sidecar)) = by_id.get(&id) {
                                    let _ = sidecar.write_json(&json!({ "hotkey": acc }));
                                }
                            }
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(16));
                }
            });
            tx
        })
    }

    pub fn register_hotkey(accelerator: String, sidecar: Arc<Sidecar>) {
        let _ = sender().send(HotkeyCmd::Register { accelerator, sidecar });
    }

    pub fn unregister_hotkey(accelerator: String) {
        let _ = sender().send(HotkeyCmd::Unregister { accelerator });
    }

    pub fn unregister_all() {
        let _ = sender().send(HotkeyCmd::UnregisterAll);
    }
}

fn read_stdout(app: tauri::AppHandle, state: Arc<Sidecar>, stdout: impl Read) {
    for line in std::io::BufReader::new(stdout).lines().map_while(Result::ok) {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Value>(line) else { continue; };

        if message.get("ready").and_then(Value::as_bool) == Some(true) {
            if let Some(port) = message.get("mediaPort").and_then(Value::as_u64) {
                *state.media_port.lock().unwrap_or_else(|e| e.into_inner()) = port as u16;
            }
            if let Some(token) = message.get("mediaToken").and_then(Value::as_str) {
                *state.media_token.lock().unwrap_or_else(|e| e.into_inner()) = token.to_string();
            }
            state.ready.store(true, Ordering::SeqCst);
            continue;
        }
        if let Some(host_req_id) = message.get("hostReqId").and_then(Value::as_u64) {
            let op = message.get("op").and_then(Value::as_str).unwrap_or("").to_string();
            let data = message.get("data").cloned().unwrap_or(Value::Null);
            let sidecar = Arc::clone(&state);
            std::thread::spawn(move || {
                let result = handle_host_request(&op, &data);
                let _ = sidecar.write_json(&json!({
                    "hostResId": host_req_id,
                    "ok": true,
                    "result": result,
                }));
            });
            continue;
        }
        if let Some(id) = message.get("id").and_then(Value::as_u64) {
            let sender = state.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            if let Some(tx) = sender {
                let result = if message.get("ok").and_then(Value::as_bool) == Some(true) {
                    Ok(message.get("result").cloned().unwrap_or(Value::Null))
                } else {
                    Err(message
                        .get("error")
                        .and_then(Value::as_str)
                        .unwrap_or("SIDECAR_ERROR")
                        .to_string())
                };
                let _ = tx.send(result);
            }
            continue;
        }
        if let Some(op) = message.get("winop").and_then(Value::as_str) {
            let data = message.get("data").cloned().unwrap_or(Value::Null);
            let label = message.get("window").and_then(Value::as_str).unwrap_or("main");
            apply_winop(&app, &state, label, op, &data);
            continue;
        }
        if let Some(channel) = message.get("event").and_then(Value::as_str) {
            let payload = message.get("payload").cloned().unwrap_or(Value::Null);
            if let Some(label) = message.get("window").and_then(Value::as_str).filter(|l| *l != "main") {
                let _ = app.emit_to(label, channel, payload);
            } else {
                let _ = app.emit(channel, payload);
            }
        }
    }

    // sidecar 退出即应用退出（正常 app.quit() 或崩溃），关掉 Tauri 侧窗口。
    state.fail("SIDECAR_EXITED: Node 后台服务已退出".to_string());
    app.exit(0);
}

// 支持主窗口（main）及副窗口/悬浮窗（win-N）的创建与原生操作，并处理全局快捷键指令。
fn apply_winop(app: &tauri::AppHandle, sidecar: &Arc<Sidecar>, label: &str, op: &str, data: &Value) {
    match op {
        "registerHotkey" => {
            #[cfg(windows)]
            if let Some(acc) = data.as_str().filter(|s| !s.is_empty()) {
                win_native::register_hotkey(acc.to_string(), Arc::clone(sidecar));
            }
            return;
        }
        "unregisterHotkey" => {
            #[cfg(windows)]
            if let Some(acc) = data.as_str().filter(|s| !s.is_empty()) {
                win_native::unregister_hotkey(acc.to_string());
            }
            return;
        }
        "unregisterAllHotkeys" => {
            #[cfg(windows)]
            win_native::unregister_all();
            return;
        }
        "createWindow" => {
            if app.get_webview_window(label).is_some() {
                return;
            }
            let title = data.get("title").and_then(Value::as_str).unwrap_or("红果短剧");
            let width = data.get("width").and_then(Value::as_f64).unwrap_or(480.0).max(160.0);
            let height = data.get("height").and_then(Value::as_f64).unwrap_or(270.0).max(90.0);
            let always_on_top = data.get("alwaysOnTop").and_then(Value::as_bool).unwrap_or(false);
            let resizable = data.get("resizable").and_then(Value::as_bool).unwrap_or(true);
            let decorations = data.get("decorations").and_then(Value::as_bool).unwrap_or(true);
            let visible = data.get("visible").and_then(Value::as_bool).unwrap_or(true);
            let target_url = data
                .get("url")
                .and_then(Value::as_str)
                .filter(|u| !u.is_empty() && *u != "about:blank");
            let webview_url = match target_url {
                Some(raw) => match raw.parse::<tauri::Url>() {
                    Ok(parsed) => tauri::WebviewUrl::External(parsed),
                    Err(_) => tauri::WebviewUrl::App("index.html".into()),
                },
                None => tauri::WebviewUrl::App("index.html".into()),
            };
            let mut builder = tauri::WebviewWindowBuilder::new(app, label, webview_url)
                .title(title)
                .inner_size(width, height)
                .resizable(resizable)
                .decorations(decorations)
                .visible(visible)
                .always_on_top(always_on_top)
                .initialization_script(include_str!("../bridge/bridge.js"));
            if let (Some(x), Some(y)) = (
                data.get("x").and_then(Value::as_f64),
                data.get("y").and_then(Value::as_f64),
            ) {
                builder = builder.position(x, y);
            }
            let _ = builder.build();
            return;
        }
        _ => {}
    }

    let Some(window) = app.get_webview_window(label) else { return; };
    match op {
        "minimize" => { let _ = window.minimize(); }
        "maximize" => { let _ = window.maximize(); }
        "unmaximize" => { let _ = window.unmaximize(); }
        "restore" => { let _ = window.unminimize(); let _ = window.unmaximize(); }
        "show" => { let _ = window.show(); let _ = window.set_focus(); }
        "hide" => { let _ = window.hide(); }
        "focus" => { let _ = window.set_focus(); }
        "close" => { let _ = window.destroy(); }
        "setTitle" => { let _ = window.set_title(data.as_str().unwrap_or("红果短剧")); }
        "setAlwaysOnTop" => { let _ = window.set_always_on_top(data.as_bool().unwrap_or(false)); }
        "setIgnoreMouseEvents" => { let _ = window.set_ignore_cursor_events(data.as_bool().unwrap_or(false)); }
        "setOpacity" => {
            #[cfg(windows)]
            if let (Some(opacity), Ok(hwnd)) = (data.as_f64(), window.hwnd()) {
                win_native::set_window_opacity(hwnd.0, opacity);
            }
        }
        "setFullScreen" => {
            let _ = window.set_fullscreen(data.as_bool().unwrap_or(false));
        }
        "setBounds" => {
            let x = data.get("x").and_then(Value::as_f64).unwrap_or(0.0);
            let y = data.get("y").and_then(Value::as_f64).unwrap_or(0.0);
            let width = data.get("width").and_then(Value::as_f64).unwrap_or(960.0);
            let height = data.get("height").and_then(Value::as_f64).unwrap_or(640.0);
            let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y)));
            let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(width, height)));
        }
        _ => {}
    }
}

#[cfg(windows)]
fn run_powershell_dialog(script: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let output = Command::new("powershell")
        .args(["-NoProfile", "-STA", "-Command", script])
        .creation_flags(0x0800_0000)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn handle_host_request(op: &str, data: &Value) -> Value {
    #[cfg(windows)]
    match op {
        "dialog:open" => {
            let props = data.get("properties").and_then(Value::as_array);
            let pick_dir = props.map_or(false, |arr| arr.iter().any(|v| v.as_str() == Some("openDirectory")));
            let title = data.get("title").and_then(Value::as_str).unwrap_or("选择");
            let safe_title = title.replace('\'', "''");
            if pick_dir {
                let script = format!(
                    "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '{}'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.SelectedPath }}",
                    safe_title
                );
                if let Some(p) = run_powershell_dialog(&script).filter(|s| !s.is_empty()) {
                    return json!({ "canceled": false, "filePaths": [p] });
                }
            } else {
                let script = format!(
                    "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = '{}'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.FileName }}",
                    safe_title
                );
                if let Some(p) = run_powershell_dialog(&script).filter(|s| !s.is_empty()) {
                    return json!({ "canceled": false, "filePaths": [p] });
                }
            }
            json!({ "canceled": true, "filePaths": [] })
        }
        "dialog:save" => {
            let title = data.get("title").and_then(Value::as_str).unwrap_or("保存");
            let safe_title = title.replace('\'', "''");
            let script = format!(
                "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.SaveFileDialog; $d.Title = '{}'; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.FileName }}",
                safe_title
            );
            if let Some(p) = run_powershell_dialog(&script).filter(|s| !s.is_empty()) {
                return json!({ "canceled": false, "filePath": p });
            }
            json!({ "canceled": true, "filePath": null })
        }
        "dialog:message" => {
            let msg = data.get("message").and_then(Value::as_str).unwrap_or("");
            let title = data.get("title").and_then(Value::as_str).unwrap_or("红果短剧");
            let safe_msg = msg.replace('\'', "''");
            let safe_title = title.replace('\'', "''");
            let script = format!(
                "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('{}', '{}') | Out-Null",
                safe_msg, safe_title
            );
            let _ = run_powershell_dialog(&script);
            json!({ "response": 0, "checkboxChecked": false })
        }
        "notify:show" => {
            let title = data.get("title").and_then(Value::as_str).unwrap_or("红果短剧");
            let body = data.get("body").and_then(Value::as_str).unwrap_or("");
            let safe_title = title.replace('\'', "''");
            let safe_body = body.replace('\'', "''");
            let script = format!(
                "try {{ \
                    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
                    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
                    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
                    $t = [System.Security.SecurityElement]::Escape('{}'); \
                    $b = [System.Security.SecurityElement]::Escape('{}'); \
                    $xml.LoadXml(\"<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>\"); \
                    $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
                    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('红果短剧').Show($toast); \
                }} catch {{ \
                    Add-Type -AssemblyName System.Windows.Forms; \
                    Add-Type -AssemblyName System.Drawing; \
                    $n = New-Object System.Windows.Forms.NotifyIcon; \
                    $n.Icon = [System.Drawing.SystemIcons]::Information; \
                    $n.BalloonTipTitle = '{}'; \
                    $n.BalloonTipText = '{}'; \
                    $n.Visible = $true; \
                    $n.ShowBalloonTip(4000); \
                    Start-Sleep -Milliseconds 4200; \
                    $n.Dispose(); \
                }}",
                safe_title, safe_body, safe_title, safe_body
            );
            let ok = run_powershell_dialog(&script).is_some();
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

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn build_err_response(status: u16, text: &str) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", "text/plain")
        .header("Access-Control-Allow-Origin", "*")
        .body(text.as_bytes().to_vec())
        .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
}

fn handle_media_protocol(
    sidecar: Arc<Sidecar>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(10);
        let (port, token) = loop {
            let p = *sidecar.media_port.lock().unwrap_or_else(|e| e.into_inner());
            let t = sidecar.media_token.lock().unwrap_or_else(|e| e.into_inner()).clone();
            if p > 0 && !t.is_empty() {
                break (p, t);
            }
            if Instant::now() >= deadline {
                responder.respond(build_err_response(503, "media proxy not ready"));
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        };

        let method = request.method().as_str();
        if method != "GET" && method != "HEAD" {
            responder.respond(build_err_response(405, "method not allowed"));
            return;
        }
        let target_url = request.uri().to_string();
        let range_hdr = request
            .headers()
            .get("range")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);

        let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
            responder.respond(build_err_response(502, "media proxy connect failed"));
            return;
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));

        // 使用 HTTP/1.0 + Connection: close，保证 Node 服务端不输出 chunked 编码，直接读原始媒体字节。
        let mut req_text = format!(
            "{} / HTTP/1.0\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nX-HG-Media-Token: {}\r\nX-HG-Target-Url: {}\r\n",
            method, port, token, target_url
        );
        if let Some(range) = range_hdr {
            req_text.push_str(&format!("Range: {}\r\n", range));
        }
        req_text.push_str("\r\n");

        if stream.write_all(req_text.as_bytes()).is_err() {
            responder.respond(build_err_response(502, "media proxy write failed"));
            return;
        }

        let mut raw = Vec::new();
        let mut buf = [0u8; 16384];
        let header_end = loop {
            match stream.read(&mut buf) {
                Ok(0) => break find_header_end(&raw),
                Ok(n) => {
                    raw.extend_from_slice(&buf[..n]);
                    if let Some(pos) = find_header_end(&raw) {
                        break Some(pos);
                    }
                    if raw.len() > 65536 {
                        responder.respond(build_err_response(502, "response header too large"));
                        return;
                    }
                }
                Err(_) => {
                    responder.respond(build_err_response(502, "media proxy read failed"));
                    return;
                }
            }
        };

        let Some(hdr_end) = header_end else {
            responder.respond(build_err_response(502, "invalid http response"));
            return;
        };

        let header_text = String::from_utf8_lossy(&raw[..hdr_end]);
        let mut body = raw[(hdr_end + 4)..].to_vec();
        if method != "HEAD" {
            let _ = stream.read_to_end(&mut body);
        }

        let mut lines = header_text.split("\r\n");
        let status_line = lines.next().unwrap_or("HTTP/1.0 502 Bad Gateway");
        let status_code = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(502);

        let mut builder = tauri::http::Response::builder().status(status_code);
        for line in lines {
            if let Some((k, v)) = line.split_once(':') {
                let name = k.trim();
                let val = v.trim();
                if !name.eq_ignore_ascii_case("transfer-encoding")
                    && !name.eq_ignore_ascii_case("connection")
                {
                    builder = builder.header(name, val);
                }
            }
        }
        let res = builder
            .body(body)
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()));
        responder.respond(res);
    });
}

#[tauri::command]
async fn hg_invoke(
    state: tauri::State<'_, Arc<Sidecar>>,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    let sidecar = Arc::clone(&state);
    match tauri::async_runtime::spawn_blocking(move || sidecar.call(&channel, args)).await {
        Ok(result) => result,
        Err(error) => Err(format!("SIDECAR_JOIN_FAILED: {}", error)),
    }
}

// 旧桥接保留兼容：窗口控制现在统一走 JS 侧 window-control 处理器（保证 before-quit 清理链）。
#[tauri::command]
async fn hg_window_control(state: tauri::State<'_, Arc<Sidecar>>, action: String) -> Result<Value, String> {
    let sidecar = Arc::clone(&state);
    let value = match tauri::async_runtime::spawn_blocking(move || sidecar.call("window-control", vec![json!(action)])).await {
        Ok(Ok(value)) => value,
        _ => json!(false),
    };
    Ok(value)
}

fn main() {
    let builder = tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("hongguo-stream", |ctx, request, responder| {
            let sidecar = Arc::clone(&*ctx.app_handle().state::<Arc<Sidecar>>());
            handle_media_protocol(sidecar, request, responder);
        })
        .register_asynchronous_uri_scheme_protocol("hongguo-local", |ctx, request, responder| {
            let sidecar = Arc::clone(&*ctx.app_handle().state::<Arc<Sidecar>>());
            handle_media_protocol(sidecar, request, responder);
        });
    builder
        .invoke_handler(tauri::generate_handler![
            hg_window_control,
            hg_invoke,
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
            commands::core::hg_native_fit_portrait_window,
            commands::core::hg_native_set_stealth_mode,
            commands::core::hg_native_floating_player_aspect_ratio,
            commands::core::hg_native_search_window_show,
        ])
        .setup(|app| {
            let native_state = commands::core::NativeState::new();
            let playback_file = native_state.paths.playback_file.clone();
            app.manage(native_state);
            app.manage(commands::library::PlaybackState::open(playback_file));
            if let Ok(media_state) = commands::media::MediaState::start() {
                app.manage(media_state);
            }
            if let Ok(hg_state) = commands::hongguo::HongguoState::start() {
                app.manage(hg_state);
            }
            let handle = app.handle().clone();
            let sidecar = Sidecar::start(handle);
            app.manage(Arc::clone(&sidecar));

            let close_sidecar = Arc::clone(&sidecar);
            let builder = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("红果短剧")
                .inner_size(1600.0, 900.0)
                .min_inner_size(960.0, 640.0)
                .decorations(false)
                .initialization_script(include_str!("../bridge/bridge.js"));
            let window = builder.build()?;
            let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;
            let tray_sidecar = Arc::clone(&sidecar);
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("红果短剧")
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| {
                    if event.id.as_ref() == "show" {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    } else if event.id.as_ref() == "quit" {
                        if tray_sidecar.ready.load(Ordering::SeqCst) {
                            let sc = Arc::clone(&tray_sidecar);
                            std::thread::spawn(move || {
                                let _ = sc.call("window-control", vec![json!("close")]);
                            });
                        } else {
                            app.exit(0);
                        }
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(win) = tray.app_handle().get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;
            // 原生关闭请求先转给 JS 侧 window-control，保留 before-quit 清理链；清理完才真正 destroy。
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if close_sidecar.ready.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let sidecar = Arc::clone(&close_sidecar);
                        std::thread::spawn(move || {
                            let _ = sidecar.call("window-control", vec![json!("close")]);
                        });
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(sidecar) = app_handle.try_state::<Arc<Sidecar>>() {
                    sidecar.shutdown();
                }
            }
        });
}

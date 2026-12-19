// 红果短剧 Tauri 2 外壳（Windows 优先）：真实窗口在 Rust，Electron 主进程逻辑以 Node sidecar 运行。
// 渲染层 bridge.js 调 hg_invoke → stdin/stdout JSON 行往返；事件与窗口操作由 stdout 推回 Rust。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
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
        })
    }

    // 打包后从资源目录 sidecar/index.cjs 启动；开发时回退到 crate 目录。
    fn resolve_script(app: &tauri::AppHandle) -> PathBuf {
        let packaged = app
            .path()
            .resource_dir()
            .ok()
            .map(|dir| dir.join("sidecar").join("index.cjs"))
            .filter(|path| path.exists());
        packaged.unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("sidecar")
                .join("index.cjs")
        })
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

fn read_stdout(app: tauri::AppHandle, state: Arc<Sidecar>, stdout: impl Read) {
    for line in std::io::BufReader::new(stdout).lines().map_while(Result::ok) {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Value>(line) else { continue; };

        if message.get("ready").and_then(Value::as_bool) == Some(true) {
            state.ready.store(true, Ordering::SeqCst);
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
            apply_winop(&app, op, &data);
            continue;
        }
        if let Some(channel) = message.get("event").and_then(Value::as_str) {
            let payload = message.get("payload").cloned().unwrap_or(Value::Null);
            let _ = app.emit(channel, payload);
        }
    }

    // sidecar 退出即应用退出（正常 app.quit() 或崩溃），关掉 Tauri 侧窗口。
    state.fail("SIDECAR_EXITED: Node 后台服务已退出".to_string());
    app.exit(0);
}

// 只处理第一个窗口（shim 的 primary）对应的真实窗口操作，与 Electron 端窗口行为对齐。
fn apply_winop(app: &tauri::AppHandle, op: &str, data: &Value) {
    let Some(window) = app.get_webview_window("main") else { return; };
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
        "setBounds" => {
            let x = data.get("x").and_then(Value::as_f64).unwrap_or(0.0);
            let y = data.get("y").and_then(Value::as_f64).unwrap_or(0.0);
            let width = data.get("width").and_then(Value::as_f64).unwrap_or(960.0);
            let height = data.get("height").and_then(Value::as_f64).unwrap_or(640.0);
            let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y)));
            let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(width, height)));
        }
        // shortcut: opacity / 全屏 / 托盘 / 全局快捷键 / 原生对话框等 op 待后续接入，暂忽略。
        _ => {}
    }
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
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![hg_window_control, hg_invoke])
        .setup(|app| {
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

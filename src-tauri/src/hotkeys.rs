//! 全局快捷键与 Windows 原生窗口/光标辅助（零额外依赖，直接调用 user32）。
//!
//! Windows 下使用 `RegisterHotKey` 消息线程；其他平台当前返回未注册，
//! 由上层根据返回值给出明确的“系统不支持”提示或走托盘回退。

#[cfg(windows)]
pub mod win_native {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::mpsc::{self, Sender};
    use std::sync::{Mutex, OnceLock};
    use std::time::Duration;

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
    const MONITOR_DEFAULTTONEAREST: u32 = 0x0002;
    const SPI_GETWORKAREA: u32 = 0x0030;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct RECT {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    struct MSG {
        hwnd: HWND,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: POINT,
    }

    #[repr(C)]
    struct MONITORINFO {
        cb_size: u32,
        rc_monitor: RECT,
        rc_work: RECT,
        dw_flags: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowLongW(hwnd: HWND, n_index: i32) -> isize;
        fn SetWindowLongW(hwnd: HWND, n_index: i32, dw_new_long: isize) -> isize;
        fn SetLayeredWindowAttributes(hwnd: HWND, cr_key: u32, b_alpha: u8, dw_flags: u32) -> i32;
        fn RegisterHotKey(hwnd: HWND, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: HWND, id: i32) -> i32;
        fn PeekMessageW(lp_msg: *mut MSG, hwnd: HWND, min: u32, max: u32, remove: u32) -> i32;
        fn GetCursorPos(lp_point: *mut POINT) -> i32;
        fn MonitorFromPoint(pt: POINT, flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(hmonitor: *mut c_void, lpmi: *mut MONITORINFO) -> i32;
        fn SystemParametersInfoW(action: u32, param: u32, pv_param: *mut c_void, win_ini: u32) -> i32;
    }

    pub fn set_window_opacity(hwnd: *mut c_void, opacity: f64) {
        let clamped = opacity.clamp(0.0, 1.0);
        let alpha = (clamped * 255.0).round() as u8;
        unsafe {
            let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
            if ex_style & WS_EX_LAYERED == 0 {
                SetWindowLongW(hwnd, GWL_EXSTYLE, ex_style | WS_EX_LAYERED);
            }
            let _ = SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
        }
    }

    pub fn cursor_position() -> Option<(i32, i32)> {
        let mut point = POINT { x: 0, y: 0 };
        let ok = unsafe { GetCursorPos(&mut point) };
        if ok != 0 {
            Some((point.x, point.y))
        } else {
            None
        }
    }

    /// 返回光标所在显示器的可用工作区（已排除任务栏），格式 (x, y, width, height)。
    pub fn work_area_for_point(x: i32, y: i32) -> Option<(i32, i32, i32, i32)> {
        unsafe {
            let monitor = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
            if monitor.is_null() {
                return None;
            }
            let mut info = MONITORINFO {
                cb_size: std::mem::size_of::<MONITORINFO>() as u32,
                rc_monitor: RECT { left: 0, top: 0, right: 0, bottom: 0 },
                rc_work: RECT { left: 0, top: 0, right: 0, bottom: 0 },
                dw_flags: 0,
            };
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return None;
            }
            let w = (info.rc_work.right - info.rc_work.left).max(0);
            let h = (info.rc_work.bottom - info.rc_work.top).max(0);
            Some((info.rc_work.left, info.rc_work.top, w, h))
        }
    }

    pub fn primary_work_area() -> Option<(i32, i32, i32, i32)> {
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let ok = unsafe {
            SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                &mut rect as *mut RECT as *mut c_void,
                0,
            )
        };
        if ok == 0 {
            return None;
        }
        Some((
            rect.left,
            rect.top,
            (rect.right - rect.left).max(0),
            (rect.bottom - rect.top).max(0),
        ))
    }

    enum HotkeyCmd {
        Register {
            accelerator: String,
            action: &'static str,
            reply: Sender<bool>,
        },
        Unregister {
            accelerator: String,
        },
        UnregisterAll,
    }

    fn parse_accelerator(acc: &str) -> Option<(u32, u32)> {
        let mut mods = MOD_NOREPEAT;
        let parts: Vec<&str> = acc
            .split('+')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if parts.is_empty() {
            return None;
        }
        let key = parts[parts.len() - 1].to_ascii_uppercase();
        for m in &parts[..parts.len() - 1] {
            match m.to_ascii_lowercase().as_str() {
                "ctrl" | "control" => mods |= MOD_CONTROL,
                "commandorcontrol" | "cmdorctrl" => mods |= MOD_CONTROL,
                "cmd" | "command" | "meta" | "super" | "win" => mods |= MOD_WIN,
                "alt" | "option" => mods |= MOD_ALT,
                "shift" => mods |= MOD_SHIFT,
                _ => return None,
            }
        }
        let vk = if key.len() == 1 {
            let b = key.as_bytes()[0];
            if b.is_ascii_alphanumeric() {
                b as u32
            } else {
                return None;
            }
        } else if key == "SPACE" {
            0x20
        } else if let Some(num) = key.strip_prefix('F').and_then(|s| s.parse::<u32>().ok()) {
            if (1..=12).contains(&num) {
                0x6F + num
            } else {
                return None;
            }
        } else {
            return None;
        };
        Some((mods, vk))
    }

    static HOTKEY_TX: OnceLock<Mutex<Sender<HotkeyCmd>>> = OnceLock::new();

    fn sender() -> &'static Mutex<Sender<HotkeyCmd>> {
        HOTKEY_TX.get_or_init(|| {
            let (tx, rx) = mpsc::channel::<HotkeyCmd>();
            std::thread::spawn(move || {
                let mut next_id: i32 = 1;
                let mut by_acc: HashMap<String, i32> = HashMap::new();
                let mut by_id: HashMap<i32, (&'static str, String)> = HashMap::new();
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
                            HotkeyCmd::Register {
                                accelerator,
                                action,
                                reply,
                            } => {
                                if by_acc.contains_key(&accelerator) {
                                    let _ = reply.send(false);
                                    continue;
                                }
                                let Some((mods, vk)) = parse_accelerator(&accelerator) else {
                                    let _ = reply.send(false);
                                    continue;
                                };
                                let id = next_id;
                                next_id = next_id.wrapping_add(1).max(1);
                                let ok =
                                    unsafe { RegisterHotKey(std::ptr::null_mut(), id, mods, vk) } != 0;
                                if ok {
                                    by_acc.insert(accelerator.clone(), id);
                                    by_id.insert(id, (action, accelerator));
                                }
                                let _ = reply.send(ok);
                            }
                            HotkeyCmd::Unregister { accelerator } => {
                                if let Some(id) = by_acc.remove(&accelerator) {
                                    unsafe {
                                        let _ = UnregisterHotKey(std::ptr::null_mut(), id);
                                    }
                                    by_id.remove(&id);
                                }
                            }
                            HotkeyCmd::UnregisterAll => {
                                for (_, id) in by_acc.drain() {
                                    unsafe {
                                        let _ = UnregisterHotKey(std::ptr::null_mut(), id);
                                    }
                                }
                                by_id.clear();
                            }
                        }
                    }
                    unsafe {
                        while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                            if msg.message == WM_HOTKEY {
                                let id = msg.w_param as i32;
                                if let Some((action, _)) = by_id.get(&id) {
                                    let action = *action;
                                    std::thread::spawn(move || {
                                        crate::runtime::dispatch_hotkey(action);
                                    });
                                }
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(16));
                }
            });
            Mutex::new(tx)
        })
    }

    pub fn register_hotkey(accelerator: &str, action: &'static str) -> bool {
        let (tx, rx) = mpsc::channel();
        let guard = sender().lock().unwrap_or_else(|e| e.into_inner());
        if guard
            .send(HotkeyCmd::Register {
                accelerator: accelerator.to_string(),
                action,
                reply: tx,
            })
            .is_err()
        {
            return false;
        }
        drop(guard);
        rx.recv_timeout(Duration::from_secs(2)).unwrap_or(false)
    }

    pub fn unregister_hotkey(accelerator: &str) {
        let guard = sender().lock().unwrap_or_else(|e| e.into_inner());
        let _ = guard.send(HotkeyCmd::Unregister {
            accelerator: accelerator.to_string(),
        });
    }

    pub fn unregister_all_hotkeys() {
        let guard = sender().lock().unwrap_or_else(|e| e.into_inner());
        let _ = guard.send(HotkeyCmd::UnregisterAll);
    }
}

#[cfg(windows)]
pub use win_native::{
    cursor_position, primary_work_area, register_hotkey, set_window_opacity, unregister_all_hotkeys,
    unregister_hotkey, work_area_for_point,
};

#[cfg(not(windows))]
pub fn register_hotkey(_accelerator: &str, _action: &'static str) -> bool {
    false
}

#[cfg(not(windows))]
pub fn unregister_hotkey(_accelerator: &str) {}

#[cfg(not(windows))]
pub fn unregister_all_hotkeys() {}

#[cfg(not(windows))]
pub fn set_window_opacity(_hwnd: *mut std::ffi::c_void, _opacity: f64) {}

#[cfg(not(windows))]
pub fn cursor_position() -> Option<(i32, i32)> {
    None
}

#[cfg(not(windows))]
pub fn work_area_for_point(_x: i32, _y: i32) -> Option<(i32, i32, i32, i32)> {
    None
}

#[cfg(not(windows))]
pub fn primary_work_area() -> Option<(i32, i32, i32, i32)> {
    None
}

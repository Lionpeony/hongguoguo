//! 纯 Rust 远程公告偏好与本地状态命令（对齐 src/native/app-announcements.js）。

use serde_json::{json, Value};
use tauri::Emitter;

use crate::commands::core::NativeState;

fn read_announcement_state(state: &NativeState) -> Value {
    let ann = state.store.get_section("announcement");
    if ann.is_object() {
        ann
    } else {
        json!({})
    }
}

fn read_preferences(state: &NativeState) -> Value {
    let ann = read_announcement_state(state);
    let prefs = ann.get("preferences");
    json!({
        "normalEnabled": prefs.and_then(|p| p.get("normalEnabled")).and_then(Value::as_bool).unwrap_or(true),
        "emergencyEnabled": prefs.and_then(|p| p.get("emergencyEnabled")).and_then(Value::as_bool).unwrap_or(true),
    })
}

#[tauri::command(async)]
pub fn hg_native_check_announcements() -> Value {
    // 二创版本默认不连接上游作者公告源。
    json!({ "announcement": Value::Null })
}

#[tauri::command(async)]
pub fn hg_native_get_current_announcement() -> Value {
    json!({ "announcement": Value::Null })
}

#[tauri::command(async)]
pub fn hg_native_acknowledge_announcement() -> Value {
    json!({ "success": false, "error": "公告无效或尚未展示。" })
}

#[tauri::command(async)]
pub fn hg_native_dismiss_announcement(
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Value {
    let mode = payload
        .as_ref()
        .and_then(|p| p.get("mode"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if mode != "day" && mode != "version" {
        return json!({ "success": false, "error": "公告免提醒方式无效。" });
    }
    let mut ann = read_announcement_state(&state);
    if let Some(obj) = ann.as_object_mut() {
        obj.insert(
            "normalSuppression".to_string(),
            json!({
                "mode": mode,
                "version": env!("CARGO_PKG_VERSION"),
            }),
        );
    }
    match state.store.set_section("announcement", ann) {
        Ok(()) => json!({ "success": true }),
        Err(_) => json!({ "success": false, "error": "普通公告免提醒设置保存失败，请检查磁盘空间或目录权限后重试。" }),
    }
}

#[tauri::command(async)]
pub fn hg_native_get_announcement_preferences(
    state: tauri::State<'_, NativeState>,
) -> Value {
    state.store.reload();
    read_preferences(&state)
}

#[tauri::command(async)]
pub fn hg_native_set_announcement_preferences(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    patch: Option<Value>,
) -> Value {
    let Some(patch_obj) = patch.as_ref().and_then(Value::as_object) else {
        return json!({ "success": false, "error": "公告开关设置无效。" });
    };
    for (k, v) in patch_obj {
        if (k != "normalEnabled" && k != "emergencyEnabled") || !v.is_boolean() {
            return json!({ "success": false, "error": "公告开关设置无效。" });
        }
    }
    let mut prefs = read_preferences(&state);
    if let Some(prefs_obj) = prefs.as_object_mut() {
        for (k, v) in patch_obj {
            prefs_obj.insert(k.clone(), v.clone());
        }
    }
    let mut ann = read_announcement_state(&state);
    if let Some(ann_obj) = ann.as_object_mut() {
        ann_obj.insert("preferences".to_string(), prefs.clone());
    }
    match state.store.set_section("announcement", ann) {
        Ok(()) => {
            let _ = app.emit("announcement-preferences-changed", prefs.clone());
            json!({ "success": true, "preferences": prefs })
        }
        Err(_) => json!({ "success": false, "error": "公告开关保存失败，请检查磁盘空间或目录权限后重试。" }),
    }
}

/// 启动时公告检查：不连接上游公告源，无需执行任何操作。
pub fn on_startup(_app: &tauri::AppHandle) {}

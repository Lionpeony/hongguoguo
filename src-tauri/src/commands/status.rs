//! 纯 Rust 应用更新状态、片源健康摘要、下载队列状态与已隐藏剧集计数命令。

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::commands::core::NativeState;
use crate::commands::media::MediaState;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn hg_native_get_app_update_state() -> Value {
    json!({
        "supported": false,
        "reason": "当前 Tauri 版本暂不支持应用内自动安装，请前往发布页手动更新。",
        "status": "idle",
        "version": Value::Null,
        "percent": 0,
        "error": "",
    })
}

#[tauri::command]
pub async fn hg_native_get_queue_status(
    media: tauri::State<'_, MediaState>,
) -> Result<Value, String> {
    let tasks = media.downloader.list().await;
    let active = tasks.iter().filter(|t| t.status == "downloading").count();
    let queued = tasks.iter().filter(|t| t.status == "queued").count();
    Ok(json!({
        "active": active,
        "queued": queued,
        "maxConcurrent": 3,
    }))
}

#[tauri::command]
pub fn hg_native_get_source_health() -> Value {
    json!({
        "success": true,
        "data": {
            "updatedAt": now_ms(),
            "hint": "各片源暂未检测到异常",
            "healthy": [],
            "rateLimited": [],
            "accessLimited": [],
            "degraded": [],
            "items": [],
        }
    })
}

#[tauri::command]
pub fn hg_native_get_merge_tasks(state: tauri::State<'_, NativeState>) -> Value {
    let path = state.paths.user_data.join("mergeTasks.json");
    let raw = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let arr = raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("mergeTasks").and_then(Value::as_array)));
    let items: Vec<Value> = arr
        .map(|list| {
            list.iter()
                .map(|item| {
                    let mut copy = item.clone();
                    if let Some(obj) = copy.as_object_mut() {
                        obj.remove("child");
                    }
                    copy
                })
                .collect()
        })
        .unwrap_or_default();
    json!(items)
}

#[tauri::command]
pub fn hg_native_dismissed_count(state: tauri::State<'_, NativeState>) -> u64 {
    let series_path = state.paths.user_data.join("series.json");
    let raw = fs::read_to_string(&series_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let arr = raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("series").and_then(Value::as_array)));
    arr.map(|list| {
        list.iter()
            .filter(|s| {
                s.get("dismissed").and_then(Value::as_bool) == Some(true)
                    && s.get("forgotten").and_then(Value::as_bool) != Some(true)
            })
            .count() as u64
    })
    .unwrap_or(0)
}

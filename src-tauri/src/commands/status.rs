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
pub fn hg_native_cancel_app_update() -> Value {
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_get_account_login_regions() -> Value {
    json!({
        "success": true,
        "regions": [
            { "code": "86", "name": "中国大陆", "iso": "cn", "min": 11, "max": 11 },
            { "code": "852", "name": "中国香港", "iso": "cn-hk", "min": 8, "max": 8 },
            { "code": "853", "name": "中国澳门", "iso": "cn-mo", "min": 8, "max": 8 },
            { "code": "886", "name": "中国台湾", "iso": "cn-tw", "min": 9, "max": 10 },
            { "code": "60", "name": "马来西亚", "iso": "my", "min": 9, "max": 10 },
            { "code": "65", "name": "新加坡", "iso": "sg", "min": 8, "max": 8 },
            { "code": "62", "name": "印度尼西亚", "iso": "id", "min": 10, "max": 13 },
            { "code": "95", "name": "缅甸", "iso": "mm", "min": 9, "max": 10 },
            { "code": "63", "name": "菲律宾", "iso": "ph", "min": 7, "max": 10 },
            { "code": "84", "name": "越南", "iso": "vn", "min": 9, "max": 10 },
            { "code": "855", "name": "柬埔寨", "iso": "kh", "min": 8, "max": 9 },
            { "code": "81", "name": "日本", "iso": "jp", "min": 9, "max": 11 },
            { "code": "82", "name": "韩国", "iso": "kr", "min": 8, "max": 11 },
            { "code": "971", "name": "阿拉伯联合酋长国", "iso": "ae", "min": 9, "max": 9 }
        ]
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
pub fn hg_native_delete_merge_task(
    state: tauri::State<'_, NativeState>,
    id: String,
) -> Value {
    let path = state.paths.user_data.join("mergeTasks.json");
    let raw = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let Some(val) = raw else {
        return json!({ "success": true });
    };
    let is_wrapped = val.is_object();
    let list_opt = if is_wrapped {
        val.get("mergeTasks").and_then(Value::as_array)
    } else {
        val.as_array()
    };
    let Some(list) = list_opt else {
        return json!({ "success": true });
    };
    if list.iter().any(|t| {
        t.get("id").and_then(Value::as_str) == Some(id.as_str())
            && t.get("status").and_then(Value::as_str) == Some("running")
    }) {
        return json!({ "success": false, "error": "请先取消合并，再移除记录" });
    }
    let filtered: Vec<Value> = list
        .iter()
        .filter(|t| t.get("id").and_then(Value::as_str) != Some(id.as_str()))
        .cloned()
        .collect();
    let next = if is_wrapped {
        let mut obj = val.clone();
        if let Some(m) = obj.as_object_mut() {
            m.insert("mergeTasks".to_string(), json!(filtered));
        }
        obj
    } else {
        json!(filtered)
    };
    let tmp = path.with_extension("json.tmp");
    let Ok(text) = serde_json::to_string_pretty(&next) else {
        return json!({ "success": false, "error": "无法保存任务记录" });
    };
    if fs::write(&tmp, text.as_bytes()).is_err() || fs::rename(&tmp, &path).is_err() {
        return json!({ "success": false, "error": "无法保存任务记录" });
    }
    json!({ "success": true })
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

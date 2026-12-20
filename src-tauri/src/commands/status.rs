//! 纯 Rust 应用更新状态、片源健康摘要、下载队列状态与已隐藏剧集计数命令。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::Emitter;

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
pub fn hg_native_check_app_update() -> Value {
    json!({
        "enabled": false,
        "release": Value::Null,
        "error": "当前为二创版本，未配置更新来源。",
    })
}

#[tauri::command]
pub fn hg_native_open_app_update() -> Value {
    json!({ "success": false, "error": "当前为二创版本，未配置更新来源。" })
}

#[tauri::command]
pub fn hg_native_download_app_update() -> Value {
    json!({ "success": false, "error": "当前 Tauri 版本暂不支持应用内自动下载更新。" })
}

#[tauri::command]
pub fn hg_native_install_app_update() -> Value {
    json!({ "success": false, "error": "当前 Tauri 版本暂不支持应用内自动安装更新。" })
}

#[tauri::command]
pub async fn hg_native_export_diagnostic_bundle(
    payload: Option<Value>,
) -> Result<Value, String> {
    let renderer_events = payload
        .as_ref()
        .and_then(|p| p.get("rendererEvents"))
        .and_then(Value::as_array)
        .map(|arr| {
            let start = arr.len().saturating_sub(500);
            arr[start..].to_vec()
        })
        .unwrap_or_default();
    let bundle = json!({
        "exportedAtMs": now_ms(),
        "app": {
            "version": env!("CARGO_PKG_VERSION"),
            "runtime": "tauri-2-rust",
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        },
        "rendererEvents": renderer_events,
    });
    let chosen = tauri::async_runtime::spawn_blocking(|| {
        crate::handle_host_request(
            "dialog:save",
            &json!({ "title": "导出脱敏诊断包" }),
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    let canceled = chosen
        .get("canceled")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let Some(file_path) = chosen
        .get("filePath")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && !canceled)
    else {
        return Ok(json!({ "success": false, "canceled": true }));
    };
    let text = serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())?;
    fs::write(file_path, text.as_bytes()).map_err(|e| format!("导出诊断包失败: {}", e))?;
    Ok(json!({ "success": true, "filePath": file_path }))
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

fn read_source_pack_record(user_data: &std::path::Path) -> Value {
    let path = user_data.join("source-packs.json");
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| {
            json!({
                "enabled": true,
                "activeEnvelope": Value::Null,
                "activeSource": "embedded",
                "previousEnvelope": Value::Null,
                "previousSource": "",
                "lastCheckAt": 0,
                "suppressAutoThroughRevision": 0,
                "error": "",
            })
        })
}

fn write_source_pack_record(user_data: &std::path::Path, record: &Value) -> Result<(), String> {
    let path = user_data.join("source-packs.json");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(record).map_err(|e| e.to_string())?;
    fs::write(&tmp, text.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn source_pack_public_status(record: &Value, extra_error: Option<&str>) -> Value {
    json!({
        "success": true,
        "enabled": record.get("enabled").and_then(Value::as_bool).unwrap_or(true),
        "revision": record.get("activeEnvelope").and_then(|e| e.get("revision")).and_then(Value::as_u64).unwrap_or(0),
        "issuedAt": record.get("activeEnvelope").and_then(|e| e.get("issuedAt")).and_then(Value::as_str).unwrap_or(""),
        "source": record.get("activeSource").and_then(Value::as_str).unwrap_or("embedded"),
        "keyId": record.get("activeEnvelope").and_then(|e| e.get("keyId")).and_then(Value::as_str).unwrap_or(""),
        "lastCheckAt": record.get("lastCheckAt").and_then(Value::as_u64).unwrap_or(0),
        "canRollback": record.get("previousEnvelope").map_or(false, |v| !v.is_null()),
        "suppressedRevision": record.get("suppressAutoThroughRevision").and_then(Value::as_u64).unwrap_or(0),
        "error": extra_error.unwrap_or_else(|| record.get("error").and_then(Value::as_str).unwrap_or("")),
    })
}

#[tauri::command]
pub fn hg_native_get_source_pack_status(state: tauri::State<'_, NativeState>) -> Value {
    let record = read_source_pack_record(&state.paths.user_data);
    source_pack_public_status(&record, None)
}

#[tauri::command]
pub fn hg_native_set_source_pack_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    enabled: bool,
) -> Value {
    use tauri::Emitter;
    let mut record = read_source_pack_record(&state.paths.user_data);
    if let Some(obj) = record.as_object_mut() {
        obj.insert("enabled".to_string(), json!(enabled));
        obj.insert("error".to_string(), json!(""));
    }
    let res = match write_source_pack_record(&state.paths.user_data, &record) {
        Ok(()) => source_pack_public_status(&record, None),
        Err(err) => json!({ "success": false, "error": err }),
    };
    let _ = app.emit("source-pack-status", res.clone());
    res
}

#[tauri::command]
pub fn hg_native_rollback_source_pack(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    use tauri::Emitter;
    let mut record = read_source_pack_record(&state.paths.user_data);
    let prev = record.get("previousEnvelope").cloned().unwrap_or(Value::Null);
    if prev.is_null() {
        let res = source_pack_public_status(&record, Some("当前没有可回滚的历史取源版本"));
        let _ = app.emit("source-pack-status", res.clone());
        return res;
    }
    let prev_source = record
        .get("previousSource")
        .and_then(Value::as_str)
        .unwrap_or("saved")
        .to_string();
    if let Some(obj) = record.as_object_mut() {
        obj.insert("activeEnvelope".to_string(), prev);
        obj.insert("activeSource".to_string(), json!(prev_source));
        obj.insert("previousEnvelope".to_string(), Value::Null);
        obj.insert("previousSource".to_string(), json!(""));
        obj.insert("error".to_string(), json!(""));
    }
    let res = match write_source_pack_record(&state.paths.user_data, &record) {
        Ok(()) => source_pack_public_status(&record, None),
        Err(err) => json!({ "success": false, "error": err }),
    };
    let _ = app.emit("source-pack-status", res.clone());
    res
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
    let path = state.paths.user_data.join("data.mergeTasks.json");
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
    let path = state.paths.user_data.join("data.mergeTasks.json");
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

fn sanitize_filename_part(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

#[tauri::command]
pub fn hg_native_save_video_screenshot(
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Value {
    use base64::engine::general_purpose::STANDARD as BASE64_STD;
    use base64::Engine;
    let obj = payload.as_ref().and_then(Value::as_object);
    let data_url = obj
        .and_then(|o| o.get("dataUrl"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let Some(b64) = data_url.strip_prefix("data:image/png;base64,") else {
        return json!({ "success": false, "error": "仅支持 PNG 截图数据" });
    };
    let Ok(bytes) = BASE64_STD.decode(b64.trim().as_bytes()) else {
        return json!({ "success": false, "error": "截图数据解码失败" });
    };
    if bytes.len() < 8 || &bytes[0..8] != b"\x89PNG\r\n\x1a\n" {
        return json!({ "success": false, "error": "截图数据不是有效的 PNG 文件" });
    }
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from);
    let base_dir = home
        .map(|h| h.join("Pictures"))
        .filter(|p| p.exists())
        .unwrap_or_else(|| state.paths.downloads.clone());
    let dir = base_dir.join("红果短剧截图");
    if let Err(err) = fs::create_dir_all(&dir) {
        return json!({ "success": false, "error": err.to_string() });
    }
    let title_raw = obj
        .and_then(|o| o.get("seriesTitle"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let title_part = sanitize_filename_part(title_raw, "红果短剧");
    let vid_index = obj
        .and_then(|o| o.get("vidIndex"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let ep_part = if vid_index > 0 {
        format!("-第{}集", vid_index)
    } else {
        String::new()
    };
    let file_name = format!("{}{}-{}.png", title_part, ep_part, now_ms());
    let file_path = dir.join(&file_name);
    if let Err(err) = fs::write(&file_path, &bytes) {
        return json!({ "success": false, "error": err.to_string() });
    }
    json!({
        "success": true,
        "filePath": file_path.to_string_lossy(),
        "fileName": file_name,
    })
}

#[tauri::command]
pub fn hg_native_get_series_list(state: tauri::State<'_, NativeState>) -> Value {
    let path = state.paths.user_data.join("data.series.json");
    let raw = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let list = raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("series").and_then(Value::as_array)));
    let items: Vec<Value> = list
        .map(|arr| {
            arr.iter()
                .filter(|s| {
                    s.get("dismissed").and_then(Value::as_bool) != Some(true)
                        && s.get("forgotten").and_then(Value::as_bool) != Some(true)
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    json!(items)
}

fn series_total_episodes(series: &Value) -> u64 {
    let t = series
        .get("total")
        .and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| f as u64))
        })
        .unwrap_or(0);
    let len = series
        .get("episodes")
        .and_then(Value::as_array)
        .map(|a| a.len() as u64)
        .unwrap_or(0);
    t.max(len)
}

fn build_watch_history_rows(series_list: &[Value], playback_map: &Value) -> Vec<Value> {
    let Some(map_obj) = playback_map.as_object() else {
        return Vec::new();
    };
    let mut rows: Vec<(f64, Value)> = Vec::new();
    for item in series_list {
        let sid = match item.get("series_id") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Number(n)) => n.to_string(),
            _ => continue,
        };
        let Some(rec) = map_obj.get(&sid).and_then(Value::as_object) else {
            continue;
        };
        let watched = rec.get("watched").and_then(Value::as_bool) == Some(true)
            || rec.get("currentTime").and_then(Value::as_f64).unwrap_or(0.0) > 0.0;
        let updated_at = rec
            .get("updatedAt")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite());
        let vid_index = rec
            .get("vid_index")
            .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
            .filter(|&i| i > 0);
        if !watched {
            continue;
        }
        let (Some(updated_at), Some(vid_index)) = (updated_at, vid_index) else {
            continue;
        };
        let known_total = rec.get("knownTotal").and_then(Value::as_u64).unwrap_or(0);
        let total = series_total_episodes(item).max(known_total);
        let completed_ep = rec
            .get("completedEpisode")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let completed = total > 0 && completed_ep >= total;
        let unread_eps = rec
            .get("unreadEpisodes")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let sequels = rec
            .get("sequels")
            .filter(|v| v.is_array())
            .cloned()
            .unwrap_or_else(|| json!([]));
        let seen_ids: Vec<String> = rec
            .get("seenSequelIds")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let unread_sequel_ids: Vec<String> = sequels
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|c| c.get("series_id").and_then(Value::as_str))
                    .filter(|id| !seen_ids.iter().any(|s| s == id))
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let has_updates = unread_eps > 0 || !unread_sequel_ids.is_empty();
        let title = item
            .get("series_title")
            .and_then(Value::as_str)
            .unwrap_or("");
        let cover = item.get("cover").and_then(Value::as_str).unwrap_or("");
        let row = json!({
            "series_id": sid,
            "series_title": title,
            "cover": cover,
            "total": total,
            "completed": completed,
            "vid_index": vid_index,
            "currentTime": rec.get("currentTime").and_then(Value::as_f64).unwrap_or(0.0),
            "updatedAt": updated_at,
            "unreadEpisodes": unread_eps,
            "sequels": sequels,
            "unreadSequelIds": unread_sequel_ids,
            "similarSeries": [],
            "hasUpdates": has_updates,
            "family": "",
            "season": 1,
            "isLatestSeason": false,
            "hasHigherSeason": false,
            "lastCheckedAt": rec.get("lastCheckedAt").and_then(Value::as_f64).unwrap_or(0.0),
            "lastCheckError": rec.get("lastCheckError").and_then(Value::as_str).unwrap_or(""),
            "lastEpisodeCheckError": rec.get("lastEpisodeCheckError").and_then(Value::as_str).unwrap_or(""),
            "lastSequelCheckError": rec.get("lastSequelCheckError").and_then(Value::as_str).unwrap_or(""),
        });
        rows.push((updated_at, row));
    }
    rows.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    rows.into_iter().map(|(_, v)| v).collect()
}

#[tauri::command]
pub fn hg_native_get_series_progress(state: tauri::State<'_, NativeState>) -> Value {
    let series_path = state.paths.user_data.join("data.series.json");
    let raw = fs::read_to_string(&series_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let list = raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("series").and_then(Value::as_array)));
    let mut progress = serde_json::Map::new();
    let mut pending: Vec<Value> = Vec::new();
    if let Some(arr) = list {
        for item in arr {
            if item.get("dismissed").and_then(Value::as_bool) == Some(true)
                || item.get("forgotten").and_then(Value::as_bool) == Some(true)
            {
                continue;
            }
            let sid = match item.get("series_id") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(n)) => n.to_string(),
                _ => continue,
            };
            let total = series_total_episodes(item);
            progress.insert(sid.clone(), json!({ "completed": 0, "total": total }));
            pending.push(json!(sid));
        }
    }
    json!({
        "success": true,
        "progress": Value::Object(progress),
        "pending": pending,
    })
}

#[tauri::command]
pub fn hg_native_get_download_tasks(
    state: tauri::State<'_, NativeState>,
    options: Option<Value>,
) -> Value {
    let verify_files = options
        .as_ref()
        .and_then(|o| o.get("verifyFiles"))
        .and_then(Value::as_bool)
        != Some(false);
    let tasks_path = state.paths.user_data.join("data.tasks.json");
    let raw = fs::read_to_string(&tasks_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let tasks: Vec<Value> = raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("tasks").and_then(Value::as_array)))
        .cloned()
        .unwrap_or_default();

    // 路径冲突检测：同路径指向不同 vid 的任务视为冲突
    let mut vids_by_path: std::collections::HashMap<String, std::collections::HashSet<String>> =
        std::collections::HashMap::new();
    for task in &tasks {
        let Some(sp) = task.get("savePath").and_then(Value::as_str) else {
            continue;
        };
        if sp.is_empty() {
            continue;
        }
        let vid = task
            .get("hongguoInfo")
            .and_then(|i| i.get("vid"))
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        vids_by_path.entry(sp.to_string()).or_default().insert(vid);
    }

    let status_rank = |s: &str| -> u8 {
        match s {
            "downloading" => 0,
            "pending" => 1,
            "failed" => 2,
            "stopped" => 3,
            "completed" => 4,
            _ => 99,
        }
    };

    let mut sorted = tasks;
    sorted.sort_by(|a, b| {
        let wa = status_rank(a.get("status").and_then(Value::as_str).unwrap_or(""));
        let wb = status_rank(b.get("status").and_then(Value::as_str).unwrap_or(""));
        if wa != wb {
            return wa.cmp(&wb);
        }
        if wa <= 1 {
            let ia = a
                .get("hongguoInfo")
                .and_then(|i| i.get("vid_index"))
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let ib = b
                .get("hongguoInfo")
                .and_then(|i| i.get("vid_index"))
                .and_then(Value::as_i64)
                .unwrap_or(0);
            if ia != ib {
                return ia.cmp(&ib);
            }
            let ta = a.get("startTime").and_then(Value::as_f64).unwrap_or(0.0);
            let tb = b.get("startTime").and_then(Value::as_f64).unwrap_or(0.0);
            ta.partial_cmp(&tb).unwrap_or(std::cmp::Ordering::Equal)
        } else {
            let ta = a
                .get("endTime")
                .or_else(|| a.get("startTime"))
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let tb = b
                .get("endTime")
                .or_else(|| b.get("startTime"))
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            tb.partial_cmp(&ta).unwrap_or(std::cmp::Ordering::Equal)
        }
    });

    let out: Vec<Value> = sorted
        .into_iter()
        .map(|task| {
            let mut obj = task.as_object().cloned().unwrap_or_default();
            obj.remove("cancelSource");
            obj.remove("writer");
            let status = obj
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let sp = obj
                .get("savePath")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let has_conflict = !sp.is_empty()
                && vids_by_path
                    .get(&sp)
                    .map_or(false, |set| set.len() > 1);
            if status == "completed" {
                let ok = !has_conflict
                    && (!verify_files
                        || fs::metadata(&sp)
                            .map(|m| m.is_file() && m.len() > 100 * 1024)
                            .unwrap_or(false));
                if !ok {
                    obj.insert("status".to_string(), json!("failed"));
                    obj.insert("progress".to_string(), json!(0));
                    obj.insert("qualityNotice".to_string(), json!(""));
                    obj.insert(
                        "error".to_string(),
                        json!("本地文件已丢失或路径冲突，请重新下载"),
                    );
                    return Value::Object(obj);
                }
            }
            if status != "downloading" && status != "completed" {
                obj.insert("qualityNotice".to_string(), json!(""));
            }
            Value::Object(obj)
        })
        .collect();
    Value::Array(out)
}

#[tauri::command]
pub fn hg_native_get_watch_history(state: tauri::State<'_, NativeState>) -> Value {
    let series_path = state.paths.user_data.join("data.series.json");
    let series_raw = fs::read_to_string(&series_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let series_list: Vec<Value> = series_raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("series").and_then(Value::as_array)))
        .cloned()
        .unwrap_or_default();
    let playback_raw = fs::read_to_string(&state.paths.playback_file)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({}));
    let results = build_watch_history_rows(&series_list, &playback_raw);
    json!({ "success": true, "results": results })
}

#[tauri::command]
pub fn hg_native_dismissed_count(state: tauri::State<'_, NativeState>) -> u64 {
    let series_path = state.paths.user_data.join("data.series.json");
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

#[tauri::command]
pub fn hg_native_forget_series(
    state: tauri::State<'_, NativeState>,
    series_id: String,
    options: Option<Value>,
) -> Value {
    let sid = series_id.trim();
    let clear_cache = options
        .as_ref()
        .and_then(|o| o.get("clearCache"))
        .and_then(Value::as_bool)
        == Some(true);
    let path = state.paths.user_data.join("data.series.json");
    let Some(raw) = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    else {
        return json!({ "success": false, "error": "未找到该剧" });
    };
    let is_wrapped = raw.is_object();
    let mut list = if is_wrapped {
        raw.get("series").and_then(Value::as_array).cloned().unwrap_or_default()
    } else {
        raw.as_array().cloned().unwrap_or_default()
    };
    let mut found = false;
    for item in &mut list {
        let item_sid = item
            .get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if item_sid == sid {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("dismissed".to_string(), json!(true));
                obj.insert("forgotten".to_string(), json!(true));
                found = true;
            }
        }
    }
    if !found {
        return json!({ "success": false, "error": "未找到该剧" });
    }
    if clear_cache {
        for dir_name in ["online-cache", "compat-cache"] {
            let dir = state.paths.user_data.join(dir_name);
            if let Ok(entries) = fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let fname = entry.file_name().to_string_lossy().to_string();
                    if fname.contains(sid) {
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
        }
    }
    let next = if is_wrapped {
        let mut obj = raw;
        if let Some(m) = obj.as_object_mut() {
            m.insert("series".to_string(), json!(list));
        }
        obj
    } else {
        json!(list)
    };
    let tmp = path.with_extension("json.tmp");
    if let Ok(text) = serde_json::to_string_pretty(&next) {
        if fs::write(&tmp, text.as_bytes()).is_ok() && fs::rename(&tmp, &path).is_ok() {
            return json!({ "success": true });
        }
    }
    json!({ "success": false, "error": "无法保存剧集列表" })
}

#[tauri::command]
pub fn hg_native_remove_series(
    state: tauri::State<'_, NativeState>,
    series_id: String,
) -> Value {
    let sid = series_id.trim();
    let path = state.paths.user_data.join("data.series.json");
    let Some(raw) = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    else {
        return json!({ "success": false, "error": "未找到该剧" });
    };
    let is_wrapped = raw.is_object();
    let mut list = if is_wrapped {
        raw.get("series").and_then(Value::as_array).cloned().unwrap_or_default()
    } else {
        raw.as_array().cloned().unwrap_or_default()
    };
    let mut found = false;
    for item in &mut list {
        let item_sid = item
            .get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if item_sid == sid {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("dismissed".to_string(), json!(true));
                found = true;
            }
        }
    }
    if !found {
        return json!({ "success": false, "error": "未找到该剧" });
    }
    let next = if is_wrapped {
        let mut obj = raw;
        if let Some(m) = obj.as_object_mut() {
            m.insert("series".to_string(), json!(list));
        }
        obj
    } else {
        json!(list)
    };
    let tmp = path.with_extension("json.tmp");
    if let Ok(text) = serde_json::to_string_pretty(&next) {
        if fs::write(&tmp, text.as_bytes()).is_ok() && fs::rename(&tmp, &path).is_ok() {
            return json!({ "success": true });
        }
    }
    json!({ "success": false, "error": "无法保存剧集列表" })
}

#[tauri::command]
pub fn hg_native_remove_watch_history(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
) -> Value {
    use tauri::Emitter;
    let sid = series_id.trim();
    let path = &state.paths.playback_file;
    if path.exists() {
        let Some(mut raw) = fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        else {
            return json!({ "success": false, "error": "读取播放进度失败" });
        };
        if let Some(obj) = raw.as_object_mut() {
            obj.remove(sid);
            if let Some(pos) = obj.get_mut("positions").and_then(Value::as_object_mut) {
                pos.remove(sid);
            }
        }
        let tmp = path.with_extension("json.tmp");
        let Ok(text) = serde_json::to_string_pretty(&raw) else {
            return json!({ "success": false, "error": "保存播放进度失败" });
        };
        if fs::write(&tmp, text.as_bytes()).is_err() || fs::rename(&tmp, path).is_err() {
            return json!({ "success": false, "error": "保存播放进度失败" });
        }
    }
    let _ = app.emit("watch-history-updated", json!({ "removedSeriesId": sid }));
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_purge_empty_series(state: tauri::State<'_, NativeState>) -> Value {
    let series_path = state.paths.user_data.join("data.series.json");
    let Some(raw) = fs::read_to_string(&series_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    else {
        return json!({ "success": true, "count": 0 });
    };
    let tasks_path = state.paths.user_data.join("data.tasks.json");
    let tasks: Vec<Value> = fs::read_to_string(&tasks_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| {
            v.as_array()
                .cloned()
                .or_else(|| v.get("tasks").and_then(Value::as_array).cloned())
        })
        .unwrap_or_default();

    let has_disk_file = |sid: &str| -> bool {
        tasks.iter().any(|t| {
            let t_sid = t
                .get("hongguoInfo")
                .and_then(|i| i.get("series_id"))
                .and_then(|v| {
                    v.as_str()
                        .map(str::to_string)
                        .or_else(|| v.as_u64().map(|n| n.to_string()))
                })
                .unwrap_or_default();
            if t_sid != sid {
                return false;
            }
            let Some(sp) = t.get("savePath").and_then(Value::as_str) else {
                return false;
            };
            fs::metadata(sp)
                .map(|m| m.is_file() && m.len() > 100 * 1024)
                .unwrap_or(false)
        })
    };

    let is_wrapped = raw.is_object();
    let mut list = if is_wrapped {
        raw.get("series").and_then(Value::as_array).cloned().unwrap_or_default()
    } else {
        raw.as_array().cloned().unwrap_or_default()
    };
    let mut removed = 0u64;
    for item in &mut list {
        if item.get("dismissed").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let sid = item
            .get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if !sid.is_empty() && !has_disk_file(&sid) {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("dismissed".to_string(), json!(true));
                removed += 1;
            }
        }
    }
    if removed > 0 {
        let next = if is_wrapped {
            let mut obj = raw;
            if let Some(m) = obj.as_object_mut() {
                m.insert("series".to_string(), json!(list));
            }
            obj
        } else {
            json!(list)
        };
        let tmp = series_path.with_extension("json.tmp");
        if let Ok(text) = serde_json::to_string_pretty(&next) {
            if fs::write(&tmp, text.as_bytes()).is_ok() {
                let _ = fs::rename(&tmp, &series_path);
            }
        }
    }
    json!({ "success": true, "count": removed })
}

#[tauri::command]
pub fn hg_native_restore_dismissed_series(state: tauri::State<'_, NativeState>) -> Value {
    let path = state.paths.user_data.join("data.series.json");
    let Some(raw) = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    else {
        return json!({ "success": true, "count": 0 });
    };
    let is_wrapped = raw.is_object();
    let mut list = if is_wrapped {
        raw.get("series").and_then(Value::as_array).cloned().unwrap_or_default()
    } else {
        raw.as_array().cloned().unwrap_or_default()
    };
    let mut count = 0u64;
    for item in &mut list {
        if item.get("dismissed").and_then(Value::as_bool) == Some(true)
            && item.get("forgotten").and_then(Value::as_bool) != Some(true)
        {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("dismissed".to_string(), json!(false));
                count += 1;
            }
        }
    }
    if count > 0 {
        let next = if is_wrapped {
            let mut obj = raw;
            if let Some(m) = obj.as_object_mut() {
                m.insert("series".to_string(), json!(list));
            }
            obj
        } else {
            json!(list)
        };
        let tmp = path.with_extension("json.tmp");
        if let Ok(text) = serde_json::to_string_pretty(&next) {
            if fs::write(&tmp, text.as_bytes()).is_ok() {
                let _ = fs::rename(&tmp, &path);
            }
        }
    }
    json!({ "success": true, "count": count })
}

#[tauri::command]
pub fn hg_native_clear_all_local_data(
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Value {
    let confirmed = payload
        .as_ref()
        .and_then(|p| p.get("confirm"))
        .and_then(Value::as_bool)
        == Some(true);
    if !confirmed {
        return json!({ "success": false, "error": "需要明确确认后才能清除全部本地数据" });
    }
    let user_data = &state.paths.user_data;
    let names = [
        "data.json",
        "data.json.bak",
        "data.json.bak-pre-shard",
        "data.playback.json",
        "data.playback.json.bak",
        "data.series.json",
        "data.tasks.json",
        "data.mergeTasks.json",
        "account-session.bin",
        "account-device.bin",
        "danmaku-client.json",
        "recommend-state.json",
        "source-packs.json",
        "openhongguo",
        "compat-cache",
        "online-cache",
    ];
    let mut removed = Vec::new();
    for name in names {
        let target = user_data.join(name);
        if !target.exists() {
            continue;
        }
        let res = if target.is_dir() {
            fs::remove_dir_all(&target)
        } else {
            fs::remove_file(&target)
        };
        if res.is_ok() {
            removed.push(name);
        }
    }
    state.store.reload();
    json!({ "success": true, "removed": removed })
}

fn sanitize_folder_name_compat(name: &str) -> String {
    let invalid_chars = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let mut s = String::new();
    for c in name.chars() {
        if c.is_control() || invalid_chars.contains(&c) {
            s.push('_');
        } else {
            s.push(c);
        }
    }
    s.trim().to_string()
}

pub fn compat_series_stem(series_id: &str) -> String {
    let raw = series_id;
    let safe = sanitize_folder_name_compat(raw);
    if safe == raw && !safe.is_empty() {
        return safe;
    }
    let mut hasher = Sha256::new();
    hasher.update(raw.as_bytes());
    let digest = hasher.finalize();
    let hex_hash: String = digest.iter().take(6).map(|b| format!("{:02x}", b)).collect();
    let prefix = if safe.is_empty() { "series" } else { &safe };
    format!("{}-{}", prefix, hex_hash)
}

pub fn is_series_compat_file(name: &str, stem: &str) -> bool {
    let prefix = format!("{}_", stem);
    let Some(mut rest) = name.strip_prefix(&prefix) else {
        return false;
    };
    if let Some(s) = rest.strip_suffix(".part") {
        rest = s;
    }
    let Some(rest) = rest.strip_suffix(".mp4") else {
        return false;
    };
    let digits = if let Some(s) = rest.strip_suffix("_720p") {
        s
    } else if let Some(s) = rest.strip_suffix("_1080p") {
        s
    } else {
        rest
    };
    if digits.len() < 3 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(index) = digits.parse::<u64>() else {
        return false;
    };
    index > 0 && digits == format!("{:03}", index)
}

#[tauri::command]
pub fn hg_native_clear_series_playback_cache(
    state: tauri::State<'_, NativeState>,
    series_id: String,
) -> Value {
    let compat_dir = state.paths.user_data.join("compat-cache");
    if !compat_dir.exists() {
        return json!({ "success": true });
    }
    let stem = compat_series_stem(&series_id);
    if stem.is_empty() {
        return json!({ "success": false, "error": "兼容缓存文件名无效，已停止清理" });
    }
    let Ok(entries) = fs::read_dir(&compat_dir) else {
        return json!({ "success": true });
    };
    let mut has_error = false;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if is_series_compat_file(name_str, &stem) && entry.path().is_file() {
            if fs::remove_file(entry.path()).is_err() {
                has_error = true;
            }
        }
    }
    if has_error {
        json!({ "success": false, "error": "部分播放缓存未能清理，请停止播放后重试" })
    } else {
        json!({ "success": true })
    }
}

fn load_array_from_file(path: &PathBuf, field: &str) -> Vec<Value> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    val.as_array()
        .or_else(|| val.get(field).and_then(Value::as_array))
        .cloned()
        .unwrap_or_default()
}

#[tauri::command]
pub fn hg_native_get_storage_usage(state: tauri::State<'_, NativeState>) -> Value {
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let merge_tasks = load_array_from_file(&state.paths.user_data.join("data.mergeTasks.json"), "tasks");

    let merging_ids: HashSet<String> = merge_tasks
        .iter()
        .filter(|t| t.get("status").and_then(Value::as_str) == Some("running"))
        .filter_map(|t| t.get("seriesId").and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string()))))
        .collect();

    let mut titles: HashMap<String, String> = HashMap::new();
    let mut totals: HashMap<String, u64> = HashMap::new();
    let mut ordered_ids: Vec<String> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    for entry in &series_list {
        let Some(sid) = entry
            .get("series_id")
            .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
        else {
            continue;
        };
        if seen_ids.insert(sid.clone()) {
            ordered_ids.push(sid.clone());
        }
        let title = entry
            .get("series_title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        titles.insert(sid.clone(), title);
        totals.insert(sid, series_total_episodes(entry));
    }

    let mut paths_by_series: HashMap<String, HashSet<PathBuf>> = HashMap::new();
    let mut merged_by_series: HashMap<String, HashSet<PathBuf>> = HashMap::new();

    for task in &tasks {
        let sid = task
            .get("hongguoInfo")
            .and_then(|info| info.get("series_id"))
            .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())));
        let Some(sid) = sid else { continue };
        if seen_ids.insert(sid.clone()) {
            ordered_ids.push(sid.clone());
        }
        if let Some(save_path) = task.get("savePath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            paths_by_series.entry(sid).or_default().insert(PathBuf::from(save_path));
        }
    }

    for mt in &merge_tasks {
        let Some(sid) = mt
            .get("seriesId")
            .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
        else {
            continue;
        };
        if let Some(out) = mt.get("outputPath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            let p = PathBuf::from(out);
            merged_by_series.entry(sid.clone()).or_default().insert(p.clone());
            paths_by_series.entry(sid).or_default().insert(p);
        }
    }

    let mut total_bytes: u64 = 0;
    let mut total_files: u64 = 0;
    let mut series_rows: Vec<Value> = Vec::new();

    for sid in ordered_ids {
        let mut bytes: u64 = 0;
        let mut files: u64 = 0;
        let mut merged: u64 = 0;
        if !merging_ids.contains(&sid) {
            let merged_set = merged_by_series.get(&sid);
            if let Some(set) = paths_by_series.get(&sid) {
                for p in set {
                    if let Ok(meta) = fs::metadata(p) {
                        if meta.is_file() {
                            bytes = bytes.saturating_add(meta.len());
                            files += 1;
                            if merged_set.map_or(false, |m| m.contains(p)) {
                                merged += 1;
                            }
                        }
                    }
                }
            }
        }
        total_bytes = total_bytes.saturating_add(bytes);
        total_files += files;
        series_rows.push(json!({
            "series_id": sid,
            "series_title": titles.get(&sid).cloned().unwrap_or_default(),
            "total": totals.get(&sid).copied().unwrap_or(0),
            "files": files,
            "bytes": bytes,
            "merged": merged,
        }));
    }

    series_rows.sort_by(|a, b| {
        let ba = a.get("bytes").and_then(Value::as_u64).unwrap_or(0);
        let bb = b.get("bytes").and_then(Value::as_u64).unwrap_or(0);
        bb.cmp(&ba)
    });

    json!({
        "success": true,
        "totalBytes": total_bytes,
        "totalFiles": total_files,
        "series": series_rows,
        "unverifiedItems": 0,
        "unverifiedBytes": 0,
        "warning": "",
    })
}

#[tauri::command]
pub fn hg_native_play_series(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Value {
    let series_id = payload
        .as_ref()
        .and_then(|p| p.get("seriesId"))
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    let vid_index = payload
        .as_ref()
        .and_then(|p| p.get("vidIndex"))
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
        .unwrap_or(0);
    let resume = payload
        .as_ref()
        .and_then(|p| p.get("resume"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let start_time = payload
        .as_ref()
        .and_then(|p| p.get("startTime"))
        .and_then(Value::as_f64)
        .filter(|f| f.is_finite() && *f > 0.0)
        .unwrap_or(0.0);

    let path = state.paths.user_data.join("data.series.json");
    let raw = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let Some(mut root) = raw else {
        return json!({ "success": false, "code": "SERIES_NOT_FOUND", "error": "未找到短剧档案，请重新打开详情" });
    };
    let is_obj = root.is_object();
    let mut found = false;
    let mut modified = false;
    let arr_opt = if is_obj {
        root.get_mut("series").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    if let Some(arr) = arr_opt {
        for item in arr.iter_mut() {
            let sid = item
                .get("series_id")
                .and_then(|v| {
                    v.as_str()
                        .map(str::to_string)
                        .or_else(|| v.as_u64().map(|n| n.to_string()))
                })
                .unwrap_or_default();
            if sid == series_id {
                found = true;
                if item.get("dismissed").and_then(Value::as_bool) == Some(true) {
                    if let Some(obj) = item.as_object_mut() {
                        obj.insert("dismissed".to_string(), json!(false));
                        obj.insert("forgotten".to_string(), json!(false));
                    }
                    modified = true;
                }
                break;
            }
        }
    }
    if !found {
        return json!({ "success": false, "code": "SERIES_NOT_FOUND", "error": "未找到短剧档案，请重新打开详情" });
    }
    if modified {
        let tmp = path.with_extension("json.tmp");
        let Ok(text) = serde_json::to_string_pretty(&root) else {
            return json!({ "success": false, "error": "无法序列化剧集档案" });
        };
        if let Err(err) = fs::write(&tmp, text.as_bytes()).and_then(|_| fs::rename(&tmp, &path)) {
            return json!({ "success": false, "error": err.to_string() });
        }
    }
    let _ = app.emit(
        "navigate",
        json!({
            "page": "player",
            "payload": {
                "seriesId": series_id,
                "vidIndex": vid_index,
                "resume": resume,
                "startTime": start_time,
            }
        }),
    );
    json!({ "success": true })
}

fn parse_delete_files(options: Option<&Value>) -> bool {
    match options {
        Some(Value::Bool(b)) => *b,
        Some(Value::Object(map)) => map
            .get("deleteFiles")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        _ => false,
    }
}

fn load_tasks_doc(path: &PathBuf) -> (bool, Value) {
    let raw = fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    match raw {
        Some(val) if val.is_object() => (true, val),
        Some(val) if val.is_array() => (false, val),
        _ => (false, json!([])),
    }
}

fn save_tasks_doc(path: &PathBuf, root: &Value) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(root).map_err(|e| e.to_string())?;
    fs::write(&tmp, text.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn delete_tasks_by_ids(
    app: &tauri::AppHandle,
    state: &NativeState,
    ids: &HashSet<String>,
    delete_files: bool,
) -> Value {
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "任务列表无效" });
    };
    let mut removed_tasks: Vec<Value> = Vec::new();
    let mut remaining: Vec<Value> = Vec::with_capacity(arr.len());
    for task in arr.drain(..) {
        let tid = task
            .get("id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if ids.contains(&tid) {
            removed_tasks.push(task);
        } else {
            remaining.push(task);
        }
    }
    if removed_tasks.is_empty() {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "任务不存在" });
    }
    let count = removed_tasks.len() as u64;
    let mut file_count: u64 = 0;
    let mut freed: u64 = 0;
    let mut failed: u64 = 0;
    if delete_files {
        let still_used: HashSet<String> = remaining
            .iter()
            .filter_map(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
            .collect();
        for task in &removed_tasks {
            if let Some(sp) = task
                .get("savePath")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                if still_used.contains(sp) {
                    continue;
                }
                let p = std::path::Path::new(sp);
                if p.is_file() {
                    let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                    if fs::remove_file(p).is_ok() {
                        file_count += 1;
                        freed = freed.saturating_add(sz);
                    } else {
                        failed += 1;
                    }
                }
            }
        }
    }
    *arr = remaining;
    if let Err(err) = save_tasks_doc(&path, &root) {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": failed, "error": err });
    }
    let _ = app.emit("download-queue-changed", json!({ "action": "delete", "count": count }));
    json!({
        "success": true,
        "count": count,
        "fileCount": file_count,
        "freed": freed,
        "failed": failed,
        "warning": "",
    })
}

#[tauri::command]
pub fn hg_native_delete_task(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    task_id: String,
    options: Option<Value>,
) -> Value {
    let tid = task_id.trim();
    if tid.is_empty() {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "任务不存在" });
    }
    let mut ids = HashSet::new();
    ids.insert(tid.to_string());
    delete_tasks_by_ids(&app, &state, &ids, parse_delete_files(options.as_ref()))
}

#[tauri::command]
pub fn hg_native_delete_tasks(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    task_ids: Option<Vec<String>>,
    options: Option<Value>,
) -> Value {
    let Some(list) = task_ids.filter(|v| !v.is_empty()) else {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "没有要删除的任务" });
    };
    let ids: HashSet<String> = list
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if ids.is_empty() {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "没有要删除的任务" });
    }
    delete_tasks_by_ids(&app, &state, &ids, parse_delete_files(options.as_ref()))
}

#[tauri::command]
pub fn hg_native_stop_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    task_id: String,
) -> Value {
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": false, "error": "任务不存在" });
    };
    let mut matched_path = String::new();
    let mut found = false;
    for task in arr.iter_mut() {
        let tid = task
            .get("id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if tid == task_id.trim() {
            found = true;
            matched_path = task
                .get("savePath")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if let Some(obj) = task.as_object_mut() {
                obj.insert("cancelled".to_string(), json!(true));
                obj.insert("status".to_string(), json!("stopped"));
                obj.insert("endTime".to_string(), json!(now_ms()));
            }
            break;
        }
    }
    if !found {
        return json!({ "success": false, "error": "任务不存在" });
    }
    if let Err(err) = save_tasks_doc(&path, &root) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit(
        "download-stopped",
        json!({ "id": task_id, "path": matched_path }),
    );
    let _ = app.emit("download-queue-changed", json!({ "action": "stop" }));
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_pause_all(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let mut count: u64 = 0;
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    if let Some(arr) = arr_opt {
        for task in arr.iter_mut() {
            let status = task.get("status").and_then(Value::as_str).unwrap_or("");
            if matches!(status, "downloading" | "pending" | "queued" | "preparing") {
                if let Some(obj) = task.as_object_mut() {
                    obj.insert("status".to_string(), json!("stopped"));
                    obj.insert("cancelled".to_string(), json!(true));
                    obj.insert("endTime".to_string(), json!(now_ms()));
                }
                count += 1;
            }
        }
        if count > 0 {
            let _ = save_tasks_doc(&path, &root);
        }
    }
    let _ = app.emit("download-queue-changed", json!({ "action": "pause-all", "count": count }));
    json!({ "success": true, "count": count })
}

#[tauri::command]
pub fn hg_native_resume_all(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let mut count: u64 = 0;
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    if let Some(arr) = arr_opt {
        for task in arr.iter_mut() {
            let status = task.get("status").and_then(Value::as_str).unwrap_or("");
            if matches!(status, "stopped" | "failed" | "paused") {
                if let Some(obj) = task.as_object_mut() {
                    obj.insert("status".to_string(), json!("pending"));
                    obj.insert("cancelled".to_string(), json!(false));
                    obj.remove("error");
                }
                count += 1;
            }
        }
        if count > 0 {
            if let Err(err) = save_tasks_doc(&path, &root) {
                return json!({ "success": false, "count": 0, "error": err });
            }
        }
    }
    let _ = app.emit("download-queue-changed", json!({ "action": "resume-all", "count": count }));
    json!({ "success": true, "count": count })
}

fn task_series_id(task: &Value) -> String {
    task.get("hongguoInfo")
        .and_then(|info| info.get("series_id"))
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default()
}

fn task_vid_index(task: &Value) -> u64 {
    task.get("hongguoInfo")
        .and_then(|info| info.get("vid_index"))
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
        .unwrap_or(0)
}

fn task_id_str(task: &Value) -> String {
    task.get("id")
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default()
}

fn remove_file_safe(path_str: &str, still_used: &HashSet<String>) -> (u64, u64, u64) {
    if path_str.is_empty() || still_used.contains(path_str) {
        return (0, 0, 0);
    }
    let p = std::path::Path::new(path_str);
    if !p.is_file() {
        return (0, 0, 0);
    }
    let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    if fs::remove_file(p).is_ok() {
        (1, sz, 0)
    } else {
        (0, 0, 1)
    }
}

fn delete_series_files_impl(
    app: &tauri::AppHandle,
    state: &NativeState,
    series_id: &str,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "剧集 ID 无效" });
    }
    let merge_tasks = load_array_from_file(&state.paths.user_data.join("data.mergeTasks.json"), "tasks");
    let merging = merge_tasks.iter().any(|t| {
        t.get("status").and_then(Value::as_str) == Some("running")
            && t.get("seriesId")
                .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
                .as_deref()
                == Some(sid)
    });
    if merging {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "该剧正在合并中，请稍后再删除" });
    }
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": true, "count": 0, "freed": 0, "failed": 0, "warning": "" });
    };
    let mut removed: Vec<Value> = Vec::new();
    let mut remaining: Vec<Value> = Vec::with_capacity(arr.len());
    for task in arr.drain(..) {
        let status = task.get("status").and_then(Value::as_str).unwrap_or("");
        let is_running = matches!(status, "downloading" | "preparing");
        if task_series_id(&task) == sid && !is_running {
            removed.push(task);
        } else {
            remaining.push(task);
        }
    }
    let still_used: HashSet<String> = remaining
        .iter()
        .filter_map(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
        .collect();
    let (mut count, mut freed, mut failed) = (0u64, 0u64, 0u64);
    for task in &removed {
        if let Some(sp) = task.get("savePath").and_then(Value::as_str) {
            let (c, f, e) = remove_file_safe(sp, &still_used);
            count += c;
            freed = freed.saturating_add(f);
            failed += e;
        }
    }
    *arr = remaining;
    if !removed.is_empty() {
        if let Err(err) = save_tasks_doc(&path, &root) {
            return json!({ "success": false, "count": count, "freed": freed, "failed": failed, "warning": "", "error": err });
        }
        let _ = app.emit("download-queue-changed", json!({ "action": "delete-series", "seriesId": sid }));
    }
    json!({
        "success": failed == 0,
        "count": count,
        "freed": freed,
        "failed": failed,
        "warning": "",
    })
}

#[tauri::command]
pub fn hg_native_delete_series_files(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    _options: Option<Value>,
) -> Value {
    delete_series_files_impl(&app, &state, &series_id)
}

#[tauri::command]
pub fn hg_native_delete_episode_file(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    vid_index: u64,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "剧集或集数无效" });
    }
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": true, "count": 0, "freed": 0, "failed": 0, "warning": "" });
    };
    let mut removed: Vec<Value> = Vec::new();
    let mut remaining: Vec<Value> = Vec::with_capacity(arr.len());
    for task in arr.drain(..) {
        let status = task.get("status").and_then(Value::as_str).unwrap_or("");
        let is_running = matches!(status, "downloading" | "preparing");
        if task_series_id(&task) == sid && task_vid_index(&task) == vid_index && !is_running {
            removed.push(task);
        } else {
            remaining.push(task);
        }
    }
    let still_used: HashSet<String> = remaining
        .iter()
        .filter_map(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
        .collect();
    let (mut count, mut freed, mut failed) = (0u64, 0u64, 0u64);
    for task in &removed {
        if let Some(sp) = task.get("savePath").and_then(Value::as_str) {
            let (c, f, e) = remove_file_safe(sp, &still_used);
            count += c;
            freed = freed.saturating_add(f);
            failed += e;
        }
    }
    *arr = remaining;
    if !removed.is_empty() {
        if let Err(err) = save_tasks_doc(&path, &root) {
            return json!({ "success": false, "count": count, "freed": freed, "failed": failed, "warning": "", "error": err });
        }
        let _ = app.emit("download-queue-changed", json!({ "action": "delete-episode", "seriesId": sid, "vidIndex": vid_index }));
    }
    json!({
        "success": failed == 0,
        "count": count,
        "freed": freed,
        "failed": failed,
        "warning": "",
    })
}

#[tauri::command]
pub fn hg_native_delete_all_downloaded(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let mut series_ids: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for task in &tasks {
        let sid = task_series_id(task);
        if !sid.is_empty() && seen.insert(sid.clone()) {
            series_ids.push(sid);
        }
    }
    let (mut count, mut freed, mut failed, mut skipped) = (0u64, 0u64, 0u64, 0u64);
    for sid in series_ids {
        let res = delete_series_files_impl(&app, &state, &sid);
        if res.get("success").and_then(Value::as_bool) == Some(false)
            && res.get("error").and_then(Value::as_str).map_or(false, |e| e.contains("合并中"))
        {
            skipped += 1;
            continue;
        }
        count += res.get("count").and_then(Value::as_u64).unwrap_or(0);
        freed = freed.saturating_add(res.get("freed").and_then(Value::as_u64).unwrap_or(0));
        failed += res.get("failed").and_then(Value::as_u64).unwrap_or(0);
    }
    json!({
        "success": failed == 0,
        "count": count,
        "freed": freed,
        "failed": failed,
        "skipped": skipped,
        "warning": "",
    })
}

fn reset_task_for_retry(task: &mut Value) {
    if let Some(obj) = task.as_object_mut() {
        obj.insert("status".to_string(), json!("pending"));
        obj.insert("cancelled".to_string(), json!(false));
        obj.insert("progress".to_string(), json!(0));
        obj.insert("downloaded".to_string(), json!(0));
        obj.remove("error");
        obj.remove("endTime");
    }
}

#[tauri::command]
pub fn hg_native_retry_task(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    task_id: String,
) -> Value {
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": false, "error": "任务不存在" });
    };
    let mut found = false;
    for task in arr.iter_mut() {
        if task_id_str(task) == task_id.trim() {
            reset_task_for_retry(task);
            found = true;
            break;
        }
    }
    if !found {
        return json!({ "success": false, "error": "任务不存在" });
    }
    if let Err(err) = save_tasks_doc(&path, &root) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("download-queue-changed", json!({ "action": "retry", "count": 1 }));
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_retry_tasks(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    task_ids: Option<Vec<String>>,
) -> Value {
    let Some(list) = task_ids.filter(|v| !v.is_empty()) else {
        return json!({ "success": false, "count": 0, "error": "没有要重试的任务" });
    };
    let ids: HashSet<String> = list
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let mut count: u64 = 0;
    if let Some(arr) = arr_opt {
        for task in arr.iter_mut() {
            if ids.contains(&task_id_str(task)) {
                reset_task_for_retry(task);
                count += 1;
            }
        }
        if count > 0 {
            if let Err(err) = save_tasks_doc(&path, &root) {
                return json!({ "success": false, "count": 0, "error": err });
            }
        }
    }
    let _ = app.emit("download-queue-changed", json!({ "action": "retry", "count": count }));
    json!({ "success": true, "count": count })
}

#[tauri::command]
pub fn hg_native_get_series_episodes(
    state: tauri::State<'_, NativeState>,
    series_id: String,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let Some(entry) = series_list.iter().find(|s| {
        s.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid)
    }) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let mut done_by_ep: HashMap<u64, String> = HashMap::new();
    for task in &tasks {
        if task_series_id(task) == sid
            && task.get("status").and_then(Value::as_str) == Some("completed")
        {
            if let Some(sp) = task.get("savePath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                if std::path::Path::new(sp).is_file() {
                    let idx = task_vid_index(task);
                    if idx > 0 {
                        done_by_ep.insert(idx, sp.to_string());
                    }
                }
            }
        }
    }
    let raw_eps = entry
        .get("episodes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut episodes_out = Vec::with_capacity(raw_eps.len());
    for (i, ep) in raw_eps.iter().enumerate() {
        let mut ep_obj = ep.clone();
        let idx = ep
            .get("vid_index")
            .and_then(Value::as_u64)
            .unwrap_or((i + 1) as u64);
        if let Some(sp) = done_by_ep.get(&idx) {
            if let Some(m) = ep_obj.as_object_mut() {
                m.insert("downloaded".to_string(), json!(true));
                m.insert("savePath".to_string(), json!(sp));
            }
        } else if let Some(m) = ep_obj.as_object_mut() {
            m.insert("downloaded".to_string(), json!(false));
        }
        episodes_out.push(ep_obj);
    }
    let total = series_total_episodes(entry).max(episodes_out.len() as u64);
    let completed = done_by_ep.len() as u64;
    let mut data = entry.clone();
    if let Some(m) = data.as_object_mut() {
        m.insert("episodes".to_string(), json!(episodes_out));
        m.insert("total".to_string(), json!(total));
        m.insert("completed".to_string(), json!(completed));
    }
    json!({ "success": true, "data": data })
}

#[tauri::command]
pub fn hg_native_warm_series_progress(
    state: tauri::State<'_, NativeState>,
    series_id: String,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let total = series_list
        .iter()
        .find(|s| {
            s.get("series_id")
                .and_then(|v| {
                    v.as_str()
                        .map(str::to_string)
                        .or_else(|| v.as_u64().map(|n| n.to_string()))
                })
                .as_deref()
                == Some(sid)
        })
        .map(series_total_episodes)
        .unwrap_or(0);
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let mut completed_eps: HashSet<u64> = HashSet::new();
    for task in &tasks {
        if task_series_id(task) == sid
            && task.get("status").and_then(Value::as_str) == Some("completed")
        {
            if let Some(sp) = task.get("savePath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                if std::path::Path::new(sp).is_file() {
                    let idx = task_vid_index(task);
                    if idx > 0 {
                        completed_eps.insert(idx);
                    }
                }
            }
        }
    }
    json!({
        "success": true,
        "progress": {
            "completed": completed_eps.len() as u64,
            "total": total,
        }
    })
}

#[tauri::command]
pub fn hg_native_cleanup_watched_episode(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    vid_index: u64,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false, "count": 0, "freed": 0, "error": "剧集或集数无效" });
    }
    let del = hg_native_delete_episode_file(app, state.clone(), sid.to_string(), vid_index);
    let mut count = del.get("count").and_then(Value::as_u64).unwrap_or(0);
    let mut freed = del.get("freed").and_then(Value::as_u64).unwrap_or(0);
    let compat_dir = state.paths.user_data.join("compat-cache");
    let stem = compat_series_stem(sid);
    let ep_prefix = format!("{}_{:03}", stem, vid_index);
    if let Ok(entries) = fs::read_dir(&compat_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name_str) = name.to_str() else {
                continue;
            };
            if is_series_compat_file(name_str, &stem)
                && (name_str == format!("{}.mp4", ep_prefix)
                    || name_str == format!("{}.mp4.part", ep_prefix)
                    || name_str.starts_with(&format!("{}_", ep_prefix)))
            {
                let p = entry.path();
                if p.is_file() {
                    let sz = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                    if fs::remove_file(&p).is_ok() {
                        count += 1;
                        freed = freed.saturating_add(sz);
                    }
                }
            }
        }
    }
    json!({
        "success": true,
        "count": count,
        "freed": freed,
    })
}

#[tauri::command]
pub fn hg_native_rescan_downloads(state: tauri::State<'_, NativeState>) -> Value {
    let tasks_path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&tasks_path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": true, "count": 0 });
    };
    let mut existing_paths: HashSet<String> = HashSet::new();
    let mut scan_dirs: HashSet<PathBuf> = HashSet::new();
    let mut dir_to_sid: HashMap<PathBuf, String> = HashMap::new();
    for task in arr.iter() {
        if let Some(sp) = task.get("savePath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            existing_paths.insert(sp.to_string());
            if let Some(parent) = std::path::Path::new(sp).parent() {
                let sid = task_series_id(task);
                if !sid.is_empty() {
                    scan_dirs.insert(parent.to_path_buf());
                    dir_to_sid.entry(parent.to_path_buf()).or_insert(sid);
                }
            }
        }
    }
    let mut added: u64 = 0;
    for dir in scan_dirs {
        let Some(sid) = dir_to_sid.get(&dir) else { continue };
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
                continue;
            };
            if !ext.eq_ignore_ascii_case("mp4") {
                continue;
            }
            let path_str = p.to_string_lossy().to_string();
            if existing_paths.contains(&path_str) {
                continue;
            }
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let ep_num: u64 = stem
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .chars()
                .rev()
                .collect::<String>()
                .parse()
                .unwrap_or(0);
            if ep_num == 0 {
                continue;
            }
            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            arr.push(json!({
                "id": format!("rescan-{}-{}-{}", sid, ep_num, now_ms()),
                "status": "completed",
                "progress": 100,
                "downloaded": size,
                "total": size,
                "savePath": path_str,
                "hongguoInfo": {
                    "series_id": sid,
                    "vid_index": ep_num,
                },
                "rescanAdded": true,
            }));
            existing_paths.insert(path_str);
            added += 1;
        }
    }
    if added > 0 {
        if let Err(err) = save_tasks_doc(&tasks_path, &root) {
            return json!({ "success": false, "error": err });
        }
    }
    json!({ "success": true, "count": added })
}

#[tauri::command]
pub fn hg_native_promote_online_play(
    _payload: Option<Value>,
) -> Value {
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_release_online_play(
    _payload: Option<Value>,
) -> Value {
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_cancel_transcode_for_playback(
    _payload: Option<Value>,
) -> Value {
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_cancel_merge(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    id: String,
) -> Value {
    let tid = id.trim();
    if tid.is_empty() {
        return json!({ "success": false, "error": "合并任务不存在" });
    }
    let path = state.paths.user_data.join("data.mergeTasks.json");
    let raw = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let Some(mut root) = raw else {
        return json!({ "success": false, "error": "合并任务不存在" });
    };
    let is_obj = root.is_object();
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return json!({ "success": false, "error": "合并任务不存在" });
    };
    let mut found = false;
    for task in arr.iter_mut() {
        let cur = task
            .get("id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if cur == tid {
            found = true;
            if let Some(obj) = task.as_object_mut() {
                obj.insert("cancelled".to_string(), json!(true));
                if obj.get("status").and_then(Value::as_str) == Some("running") {
                    obj.insert("status".to_string(), json!("cancelled"));
                    obj.insert("endTime".to_string(), json!(now_ms()));
                }
            }
            break;
        }
    }
    if !found {
        return json!({ "success": false, "error": "合并任务不存在" });
    }
    if let Err(err) = save_tasks_doc(&path, &root) {
        return json!({ "success": false, "error": err });
    }
    let _ = app.emit("merge-failed", json!({ "id": tid, "cancelled": true }));
    json!({ "success": true })
}

#[tauri::command]
pub async fn hg_native_discover_cast_devices() -> Result<Value, String> {
    let devices = tokio::task::spawn_blocking(|| -> Vec<Value> {
        let mut found: Vec<Value> = Vec::new();
        let mut seen = HashSet::new();
        let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") else {
            return found;
        };
        let _ = sock.set_read_timeout(Some(std::time::Duration::from_millis(800)));
        let msg = concat!(
            "M-SEARCH * HTTP/1.1\r\n",
            "HOST: 239.255.255.250:1900\r\n",
            "MAN: \"ssdp:discover\"\r\n",
            "MX: 1\r\n",
            "ST: urn:schemas-upnp-org:service:AVTransport:1\r\n",
            "\r\n"
        );
        let _ = sock.send_to(msg.as_bytes(), "239.255.255.250:1900");
        let start = std::time::Instant::now();
        let mut buf = [0u8; 4096];
        while start.elapsed() < std::time::Duration::from_millis(1600) {
            match sock.recv_from(&mut buf) {
                Ok((n, addr)) => {
                    let text = String::from_utf8_lossy(&buf[..n]);
                    let mut location = String::new();
                    let mut usn = String::new();
                    for line in text.lines() {
                        let lower = line.to_ascii_lowercase();
                        if let Some(rest) = lower.strip_prefix("location:") {
                            let val = line[line.len() - rest.len()..].trim();
                            if val.starts_with("http://") || val.starts_with("https://") {
                                location = val.to_string();
                            }
                        } else if let Some(rest) = lower.strip_prefix("usn:") {
                            usn = line[line.len() - rest.len()..].trim().to_string();
                        }
                    }
                    if !location.is_empty() && seen.insert(location.clone()) {
                        let id = if usn.is_empty() { location.clone() } else { usn };
                        found.push(json!({
                            "id": id,
                            "name": format!("DLNA 设备 ({})", addr.ip()),
                            "location": location,
                            "host": addr.ip().to_string(),
                        }));
                    }
                }
                Err(_) => break,
            }
        }
        found
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(json!({
        "success": true,
        "devices": devices,
    }))
}

#[tauri::command]
pub fn hg_native_start_casting(payload: Option<Value>) -> Value {
    let device_id = payload
        .as_ref()
        .and_then(|p| p.get("deviceId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let source = payload
        .as_ref()
        .and_then(|p| p.get("source"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if device_id.is_empty() || source.is_empty() {
        return json!({ "success": false, "error": "请先选择投屏设备与有效视频源" });
    }
    json!({ "success": false, "error": "当前构建尚未接入局域网媒体转发投屏会话，请先下载后使用系统投屏" })
}

#[tauri::command]
pub fn hg_native_control_casting(action: Option<String>) -> Value {
    let act = action.unwrap_or_default();
    if act.eq_ignore_ascii_case("Stop") {
        return json!({ "success": true, "casting": false, "state": "stopped" });
    }
    json!({ "success": false, "error": "当前没有活跃的投屏会话" })
}

#[tauri::command]
pub async fn hg_native_check_watch_history_item(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    series_id: String,
) -> Result<Value, String> {
    let sid = series_id.trim().to_string();
    if sid.is_empty() {
        return Ok(json!({ "success": false, "checked": 0, "failed": 0, "status": "missing", "error": "剧集 ID 无效" }));
    }
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let exists = series_list.iter().any(|s| {
        s.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid.as_str())
    });
    if !exists {
        return Ok(json!({ "success": false, "checked": 0, "failed": 0, "status": "missing", "error": "未找到该剧观看记录" }));
    }
    let detail = hg_state.details.fetch(&sid, "", 1).await;
    let ok = detail.get("success").and_then(Value::as_bool) == Some(true);
    let _ = app.emit("watch-history-updated", json!({ "seriesId": sid, "checked": if ok { 1 } else { 0 } }));
    if ok {
        Ok(json!({
            "success": true,
            "checked": 1,
            "failed": 0,
            "status": "checked",
        }))
    } else {
        Ok(json!({
            "success": false,
            "checked": 0,
            "failed": 1,
            "status": "error",
            "error": detail.get("error").and_then(Value::as_str).unwrap_or("检查更新失败"),
        }))
    }
}

#[tauri::command]
pub async fn hg_native_refresh_watch_history(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    selected: Option<Value>,
) -> Result<Value, String> {
    let scope = selected
        .as_ref()
        .and_then(|s| s.get("scope"))
        .and_then(Value::as_str)
        .unwrap_or("all")
        .to_string();
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let total = series_list.len() as u64;
    let mut checked: u64 = 0;
    let mut failed: u64 = 0;
    let mut skipped: u64 = 0;
    let max_batch = 12usize;
    let mut processed = 0usize;
    for entry in &series_list {
        let sid = entry
            .get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if sid.is_empty() || !sid.bytes().all(|b| b.is_ascii_digit()) {
            skipped += 1;
            continue;
        }
        if processed >= max_batch {
            break;
        }
        processed += 1;
        let res = hg_state.details.fetch(&sid, "", 1).await;
        if res.get("success").and_then(Value::as_bool) == Some(true) {
            checked += 1;
        } else {
            failed += 1;
        }
        let _ = app.emit(
            "watch-history-progress",
            json!({
                "checked": checked,
                "failed": failed,
                "total": total,
                "scope": scope,
            }),
        );
    }
    let remaining = total.saturating_sub(checked + failed + skipped);
    let _ = app.emit("watch-history-updated", json!({ "checked": checked, "failed": failed }));
    Ok(json!({
        "success": true,
        "checked": checked,
        "failed": failed,
        "skipped": skipped,
        "remaining": remaining,
        "total": total,
        "scope": scope,
    }))
}

#[tauri::command]
pub fn hg_native_check_source_pack(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    let status = hg_native_get_source_pack_status(state);
    let _ = app.emit("source-pack-status", status.clone());
    json!({
        "success": false,
        "status": status,
        "error": "当前纯 Rust 构建尚未启用 Ed25519 动态策略验签，将继续使用内置默认取源顺序",
    })
}

#[tauri::command]
pub async fn hg_native_merge_series(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    output_name: Option<String>,
    options: Option<Value>,
) -> Result<Value, String> {
    let sid = series_id.trim().to_string();
    if sid.is_empty() {
        return Ok(json!({ "success": false, "error": "剧集 ID 无效" }));
    }
    let merge_path = state.paths.user_data.join("data.mergeTasks.json");
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let mut eps: Vec<(u64, String)> = tasks
        .iter()
        .filter(|t| {
            task_series_id(t) == sid
                && t.get("status").and_then(Value::as_str) == Some("completed")
        })
        .filter_map(|t| {
            let sp = t.get("savePath").and_then(Value::as_str)?.to_string();
            let idx = task_vid_index(t);
            if idx > 0 && std::path::Path::new(&sp).is_file() {
                Some((idx, sp))
            } else {
                None
            }
        })
        .collect();
    if eps.len() < 2 {
        return Ok(json!({ "success": false, "error": "至少需要 2 集已下载完成的本地文件才能合并" }));
    }
    eps.sort_by_key(|(idx, _)| *idx);
    let first_dir = std::path::Path::new(&eps[0].1)
        .parent()
        .map(std::path::Path::to_path_buf)
        .unwrap_or_else(|| state.paths.user_data.clone());
    let raw_name = output_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(sanitize_folder_name_compat)
        .unwrap_or_else(|| format!("{}_合并", compat_series_stem(&sid)));
    let file_name = if raw_name.to_ascii_lowercase().ends_with(".mp4") {
        raw_name
    } else {
        format!("{}.mp4", raw_name)
    };
    let out_path = first_dir.join(&file_name);
    let list_path = state.paths.user_data.join(format!("concat-{}-{}.txt", sid, now_ms()));
    let mut list_body = String::new();
    for (_, p) in &eps {
        let escaped = p.replace('\'', "'\\''");
        list_body.push_str(&format!("file '{}'\n", escaped));
    }
    if let Err(err) = fs::write(&list_path, list_body.as_bytes()) {
        return Ok(json!({ "success": false, "error": err.to_string() }));
    }
    let task_id = format!("merge-{}-{}", sid, now_ms());
    let delete_sources = options
        .as_ref()
        .and_then(|o| o.get("deleteSources"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let task_obj = json!({
        "id": task_id,
        "seriesId": sid,
        "outputPath": out_path.to_string_lossy(),
        "status": "running",
        "progress": 0,
        "count": eps.len(),
        "createdAt": now_ms(),
        "deleteSources": delete_sources,
    });
    let (is_obj, mut root) = load_tasks_doc(&merge_path);
    if is_obj {
        if let Some(arr) = root.get_mut("tasks").and_then(Value::as_array_mut) {
            arr.push(task_obj.clone());
        }
    } else if let Some(arr) = root.as_array_mut() {
        arr.push(task_obj.clone());
    }
    let _ = save_tasks_doc(&merge_path, &root);
    let _ = app.emit("merge-task-added", task_obj);

    let app_bg = app.clone();
    let list_bg = list_path.clone();
    let out_bg = out_path.clone();
    let merge_path_bg = merge_path.clone();
    let tid_bg = task_id.clone();
    tokio::task::spawn_blocking(move || {
        let status = std::process::Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                &list_bg.to_string_lossy(),
                "-c",
                "copy",
                &out_bg.to_string_lossy(),
            ])
            .status();
        let _ = fs::remove_file(&list_bg);
        let ok = status.map(|s| s.success()).unwrap_or(false);
        let (is_o, mut r) = load_tasks_doc(&merge_path_bg);
        let arr_opt = if is_o {
            r.get_mut("tasks").and_then(Value::as_array_mut)
        } else {
            r.as_array_mut()
        };
        if let Some(arr) = arr_opt {
            for t in arr.iter_mut() {
                if task_id_str(t) == tid_bg {
                    if let Some(m) = t.as_object_mut() {
                        m.insert("status".to_string(), json!(if ok { "completed" } else { "failed" }));
                        m.insert("progress".to_string(), json!(if ok { 100 } else { 0 }));
                        m.insert("endTime".to_string(), json!(now_ms()));
                    }
                    break;
                }
            }
            let _ = save_tasks_doc(&merge_path_bg, &r);
        }
        if ok {
            let _ = app_bg.emit(
                "merge-completed",
                json!({ "id": tid_bg, "outputPath": out_bg.to_string_lossy() }),
            );
        } else {
            let _ = app_bg.emit(
                "merge-failed",
                json!({ "id": tid_bg, "error": "FFmpeg 合并失败，请确认本机已安装 FFmpeg" }),
            );
        }
    });
    Ok(json!({ "success": true, "id": task_id, "outputPath": out_path.to_string_lossy() }))
}

fn enqueue_episodes_native(
    app: &tauri::AppHandle,
    state: &NativeState,
    series_id: &str,
    series_title: &str,
    episodes: &[Value],
    quality: &str,
) -> Result<u64, String> {
    let tasks_path = state.paths.user_data.join("data.tasks.json");
    let (is_obj, mut root) = load_tasks_doc(&tasks_path);
    let arr_opt = if is_obj {
        root.get_mut("tasks").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return Err("任务列表无效".to_string());
    };
    let mut existing_keys: HashSet<(String, u64)> = arr
        .iter()
        .filter(|t| {
            let st = t.get("status").and_then(Value::as_str).unwrap_or("");
            matches!(st, "pending" | "queued" | "downloading" | "preparing" | "completed")
        })
        .map(|t| (task_series_id(t), task_vid_index(t)))
        .collect();
    let q = if quality.trim().is_empty() { "auto" } else { quality.trim() };
    let mut added: u64 = 0;
    for ep in episodes {
        let vid_index = ep
            .get("vid_index")
            .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
            .unwrap_or(0);
        let vid = ep
            .get("vid")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if vid_index == 0 || !existing_keys.insert((series_id.to_string(), vid_index)) {
            continue;
        }
        let task_id = format!("dl-{}-{}-{}", series_id, vid_index, now_ms() + added);
        let task = json!({
            "id": task_id,
            "status": "pending",
            "progress": 0,
            "downloaded": 0,
            "total": 0,
            "quality": q,
            "createdAt": now_ms(),
            "hongguoInfo": {
                "series_id": series_id,
                "series_title": series_title,
                "vid_index": vid_index,
                "vid": vid,
            },
        });
        let _ = app.emit("download-task-added", task.clone());
        arr.push(task);
        added += 1;
    }
    if added > 0 {
        save_tasks_doc(&tasks_path, &root)?;
        let _ = app.emit("download-queue-changed", json!({ "action": "enqueue", "count": added }));
    }
    Ok(added)
}

#[tauri::command]
pub fn hg_native_download_single_episode(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    vid_index: u64,
    quality: Option<String>,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false, "error": "剧集或集数无效" });
    }
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let Some(entry) = series_list.iter().find(|s| {
        s.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid)
    }) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let title = entry
        .get("series_title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let Some(ep) = entry
        .get("episodes")
        .and_then(Value::as_array)
        .and_then(|eps| {
            eps.iter().find(|e| {
                e.get("vid_index")
                    .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
                    == Some(vid_index)
            })
        })
    else {
        return json!({ "success": false, "error": "未找到对应分集" });
    };
    match enqueue_episodes_native(
        &app,
        &state,
        sid,
        &title,
        &[ep.clone()],
        quality.as_deref().unwrap_or("auto"),
    ) {
        Ok(count) => json!({ "success": true, "count": count }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_download_following_episodes(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    vid_index: u64,
    quality: Option<String>,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let Some(entry) = series_list.iter().find(|s| {
        s.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid)
    }) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let title = entry
        .get("series_title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let following: Vec<Value> = entry
        .get("episodes")
        .and_then(Value::as_array)
        .map(|eps| {
            eps.iter()
                .filter(|e| {
                    let idx = e
                        .get("vid_index")
                        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
                        .unwrap_or(0);
                    idx > vid_index && e.get("locked").and_then(Value::as_bool) != Some(true)
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    if following.is_empty() {
        return json!({ "success": true, "count": 0 });
    }
    match enqueue_episodes_native(
        &app,
        &state,
        sid,
        &title,
        &following,
        quality.as_deref().unwrap_or("auto"),
    ) {
        Ok(count) => json!({ "success": true, "count": count }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_hongguo_download_batch(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Value {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return json!({ "success": false, "error": "下载请求参数无效" });
    };
    let sid = obj
        .get("seriesId")
        .or_else(|| obj.get("series_id"))
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    let title = obj
        .get("seriesTitle")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let quality = obj
        .get("quality")
        .and_then(Value::as_str)
        .unwrap_or("auto");
    let request_id = obj.get("requestId").cloned().unwrap_or(Value::Null);
    let export_requested = obj
        .get("export")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let episodes = obj
        .get("episodes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if sid.is_empty() || episodes.is_empty() {
        return json!({ "success": false, "error": "未选择要下载的分集" });
    }
    let requested = episodes.len() as u64;
    match enqueue_episodes_native(&app, &state, &sid, &title, &episodes, quality) {
        Ok(count) => json!({
            "success": true,
            "count": count,
            "requested": requested,
            "exportRequested": export_requested,
            "requestId": request_id,
        }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_download_series_to_nas(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    series_id: String,
    quality: Option<String>,
    options: Option<Value>,
) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let series_list = load_array_from_file(&state.paths.user_data.join("data.series.json"), "series");
    let Some(entry) = series_list.iter().find(|s| {
        s.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid)
    }) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let dir_raw = options
        .as_ref()
        .and_then(|o| o.get("directory").or_else(|| o.get("targetDir")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if dir_raw.is_empty() {
        return json!({ "success": false, "canceled": true, "error": "请先选择 NAS 导出目录" });
    }
    let title = entry
        .get("series_title")
        .and_then(Value::as_str)
        .unwrap_or("series");
    let create_folder = options
        .as_ref()
        .and_then(|o| o.get("createFolder"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let target_dir = if create_folder {
        std::path::PathBuf::from(dir_raw).join(sanitize_folder_name_compat(title))
    } else {
        std::path::PathBuf::from(dir_raw)
    };
    if let Err(err) = fs::create_dir_all(&target_dir) {
        return json!({ "success": false, "error": format!("无法创建导出目录：{}", err) });
    }
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let mut copied: u64 = 0;
    let mut warnings: Vec<String> = Vec::new();
    for task in &tasks {
        if task_series_id(task) == sid
            && task.get("status").and_then(Value::as_str) == Some("completed")
        {
            if let Some(sp) = task.get("savePath").and_then(Value::as_str) {
                let src = std::path::Path::new(sp);
                if src.is_file() {
                    if let Some(name) = src.file_name() {
                        let dst = target_dir.join(name);
                        if fs::copy(src, &dst).is_ok() {
                            copied += 1;
                        } else {
                            warnings.push(format!("复制失败：{}", name.to_string_lossy()));
                        }
                    }
                }
            }
        }
    }
    let episodes: Vec<Value> = entry
        .get("episodes")
        .and_then(Value::as_array)
        .map(|eps| {
            eps.iter()
                .filter(|e| e.get("locked").and_then(Value::as_bool) != Some(true))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let count = enqueue_episodes_native(
        &app,
        &state,
        sid,
        title,
        &episodes,
        quality.as_deref().unwrap_or("auto"),
    )
    .unwrap_or(0);
    let _ = app.emit(
        "nas-export-done",
        json!({ "seriesId": sid, "copied": copied, "count": count, "directory": target_dir.to_string_lossy() }),
    );
    json!({
        "success": true,
        "count": count,
        "copied": copied,
        "warnings": warnings,
        "directory": target_dir.to_string_lossy(),
    })
}

#[tauri::command]
pub async fn hg_native_transcode_for_playback(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "error": "转码参数无效" }));
    };
    let sid = obj
        .get("seriesId")
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    let vid_index = obj
        .get("vidIndex")
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
        .unwrap_or(0);
    let request_id = obj.get("requestId").cloned().unwrap_or(Value::Null);
    if sid.is_empty() || vid_index == 0 {
        return Ok(json!({ "success": false, "error": "剧集或集数无效", "requestId": request_id }));
    }
    let compat_dir = state.paths.user_data.join("compat-cache");
    let _ = fs::create_dir_all(&compat_dir);
    let stem = compat_series_stem(&sid);
    let out_name = format!("{}_{:03}.mp4", stem, vid_index);
    let out_path = compat_dir.join(&out_name);
    if out_path.is_file() {
        return Ok(json!({
            "success": true,
            "cached": true,
            "path": out_path.to_string_lossy(),
            "requestId": request_id,
        }));
    }
    let tasks = load_array_from_file(&state.paths.user_data.join("data.tasks.json"), "tasks");
    let Some(input_path) = tasks.iter().find_map(|t| {
        if task_series_id(t) == sid
            && task_vid_index(t) == vid_index
            && t.get("status").and_then(Value::as_str) == Some("completed")
        {
            let sp = t.get("savePath").and_then(Value::as_str)?;
            if std::path::Path::new(sp).is_file() {
                return Some(sp.to_string());
            }
        }
        None
    }) else {
        return Ok(json!({ "success": false, "error": "未找到可转码的本地文件", "requestId": request_id }));
    };
    let part_path = compat_dir.join(format!("{}.part", out_name));
    let app_bg = app.clone();
    let req_bg = request_id.clone();
    let out_bg = out_path.clone();
    let part_bg = part_path.clone();
    let sid_bg = sid.clone();
    tokio::task::spawn_blocking(move || {
        let _ = app_bg.emit(
            "transcode-progress",
            json!({ "seriesId": sid_bg, "vidIndex": vid_index, "requestId": req_bg, "percent": 10 }),
        );
        let status = std::process::Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                &input_path,
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
                &part_bg.to_string_lossy(),
            ])
            .status();
        let ok = status.map(|s| s.success()).unwrap_or(false)
            && fs::rename(&part_bg, &out_bg).is_ok();
        if !ok {
            let _ = fs::remove_file(&part_bg);
        }
        let _ = app_bg.emit(
            "transcode-progress",
            json!({
                "seriesId": sid_bg,
                "vidIndex": vid_index,
                "requestId": req_bg,
                "percent": if ok { 100 } else { 0 },
                "done": ok,
                "error": if ok { Value::Null } else { json!("FFmpeg 转码失败") },
            }),
        );
    });
    Ok(json!({
        "success": true,
        "requestId": request_id,
        "path": out_path.to_string_lossy(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compat_stem_matches_js_rules() {
        assert_eq!(compat_series_stem("123456"), "123456");
        let hashed = compat_series_stem("a/b:c");
        assert!(hashed.starts_with("a_b_c-"));
        assert_eq!(hashed.len(), "a_b_c-".len() + 12);
    }

    #[test]
    fn compat_file_matcher_validates_episode_index() {
        let stem = "test_series";
        assert!(is_series_compat_file("test_series_001.mp4", stem));
        assert!(is_series_compat_file("test_series_100_720p.mp4", stem));
        assert!(is_series_compat_file("test_series_1000_1080p.mp4.part", stem));
        assert!(is_series_compat_file("test_series_010.mp4.part", stem));
        assert!(!is_series_compat_file("test_series_000.mp4", stem));
        assert!(!is_series_compat_file("test_series_0001.mp4", stem));
        assert!(!is_series_compat_file("test_series_1.mp4", stem));
        assert!(!is_series_compat_file("other_001.mp4", stem));
        assert!(!is_series_compat_file("test_series_001_480p.mp4", stem));
    }
}

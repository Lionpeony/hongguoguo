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

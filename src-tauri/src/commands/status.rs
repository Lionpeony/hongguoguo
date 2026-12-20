//! 纯 Rust 应用更新状态、片源健康摘要、下载队列状态与已隐藏剧集计数命令。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::Emitter;

use crate::commands::core::NativeState;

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
pub async fn hg_native_get_account_login_regions(app: tauri::AppHandle) -> Value {
    use tauri::Manager;
    let shared = app
        .state::<crate::commands::account::AccountState>()
        .service
        .clone();
    let mut svc = shared.lock().await;
    svc.get_login_regions().await
}

#[tauri::command]
pub fn hg_native_get_queue_status(app: tauri::AppHandle) -> Value {
    crate::downloads::queue_status(&app)
}

#[tauri::command]
pub fn hg_native_get_source_pack_status(app: tauri::AppHandle) -> Value {
    crate::source_pack::status(&app)
}

#[tauri::command]
pub fn hg_native_set_source_pack_enabled(app: tauri::AppHandle, enabled: bool) -> Value {
    use tauri::Emitter;
    let res = crate::source_pack::set_enabled(&app, enabled);
    let _ = app.emit("source-pack-status", res.clone());
    res
}

#[tauri::command]
pub fn hg_native_rollback_source_pack(app: tauri::AppHandle) -> Value {
    use tauri::Emitter;
    let res = crate::source_pack::rollback(&app);
    if res.get("rolledBack").and_then(Value::as_bool) != Some(true) {
        let _ = app.emit("source-pack-status", res.clone());
    }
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
pub fn hg_native_get_merge_tasks(app: tauri::AppHandle) -> Value {
    let path = merge_tasks_file(&app);
    let items: Vec<Value> = read_merge_tasks_file(&path)
        .into_iter()
        .map(|mut item| {
            if let Some(obj) = item.as_object_mut() {
                obj.remove("child");
            }
            item
        })
        .collect();
    json!(items)
}

#[tauri::command]
pub fn hg_native_delete_merge_task(app: tauri::AppHandle, id: String) -> Value {
    let path = merge_tasks_file(&app);
    let mut tasks = read_merge_tasks_file(&path);
    if tasks.iter().any(|t| {
        t.get("id").and_then(Value::as_str) == Some(id.as_str())
            && t.get("status").and_then(Value::as_str) == Some("running")
    }) {
        return json!({ "success": false, "error": "请先取消合并，再移除记录" });
    }
    let before = tasks.len();
    tasks.retain(|t| t.get("id").and_then(Value::as_str) != Some(id.as_str()));
    if tasks.len() == before {
        return json!({ "success": true });
    }
    match write_merge_tasks_file(&path, &tasks) {
        Ok(()) => json!({ "success": true }),
        Err(_) => json!({ "success": false, "error": "无法保存任务记录" }),
    }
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
    app: tauri::AppHandle,
    options: Option<Value>,
) -> Value {
    let verify_files = options
        .as_ref()
        .and_then(|o| o.get("verifyFiles"))
        .and_then(Value::as_bool)
        != Some(false);
    let tasks: Vec<Value> = crate::downloads::tasks_snapshot(&app);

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

#[tauri::command]
pub fn hg_native_delete_task(
    app: tauri::AppHandle,
    task_id: String,
    options: Option<Value>,
) -> Value {
    let tid = task_id.trim();
    if tid.is_empty() {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "任务不存在" });
    }
    let mut ids = HashSet::new();
    ids.insert(tid.to_string());
    crate::downloads::delete_tasks_by_ids(&app, &ids, parse_delete_files(options.as_ref()))
}

#[tauri::command]
pub fn hg_native_delete_tasks(
    app: tauri::AppHandle,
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
    crate::downloads::delete_tasks_by_ids(&app, &ids, parse_delete_files(options.as_ref()))
}

#[tauri::command]
pub fn hg_native_stop_download(app: tauri::AppHandle, task_id: String) -> Value {
    crate::downloads::stop_task(&app, task_id.trim())
}

#[tauri::command]
pub fn hg_native_pause_all(app: tauri::AppHandle) -> Value {
    let count = crate::downloads::pause_all(&app);
    json!({ "success": true, "count": count })
}

#[tauri::command]
pub fn hg_native_resume_all(app: tauri::AppHandle) -> Value {
    let count = crate::downloads::resume_all(&app);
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

#[tauri::command]
pub fn hg_native_delete_series_files(
    app: tauri::AppHandle,
    series_id: String,
    options: Option<Value>,
) -> Value {
    let _ = &options;
    crate::downloads::delete_series_files(&app, &series_id)
}

#[tauri::command]
pub fn hg_native_delete_episode_file(
    app: tauri::AppHandle,
    series_id: String,
    vid_index: u64,
) -> Value {
    crate::downloads::delete_episode_file(&app, &series_id, vid_index)
}

#[tauri::command]
pub fn hg_native_delete_all_downloaded(app: tauri::AppHandle) -> Value {
    crate::downloads::delete_all_downloaded(&app)
}

#[tauri::command]
pub fn hg_native_retry_task(app: tauri::AppHandle, task_id: String) -> Value {
    crate::downloads::retry_task(&app, task_id.trim())
}

#[tauri::command]
pub fn hg_native_retry_tasks(app: tauri::AppHandle, task_ids: Option<Vec<String>>) -> Value {
    let Some(list) = task_ids.filter(|v| !v.is_empty()) else {
        return json!({ "success": false, "count": 0, "error": "没有要重试的任务" });
    };
    let ids: Vec<String> = list
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if ids.is_empty() {
        return json!({ "success": false, "count": 0, "error": "没有要重试的任务" });
    }
    crate::downloads::retry_tasks(&app, &ids)
}

fn find_series_entry(user_data: &std::path::Path, sid: &str) -> Option<Value> {
    let series_list = load_array_from_file(&user_data.join("data.series.json"), "series");
    series_list.into_iter().find(|s| {
        s.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid)
    })
}

async fn build_series_episodes_data(
    app: &tauri::AppHandle,
    sid: &str,
    with_urls: bool,
) -> Result<Value, String> {
    use tauri::Manager;
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let Some(entry) = find_series_entry(&user_data, sid) else {
        return Err("未找到剧集档案".to_string());
    };
    let tasks = crate::downloads::tasks_snapshot(app);
    let mut task_by_index: HashMap<u64, Value> = HashMap::new();
    for task in &tasks {
        if task_series_id(task) != sid {
            continue;
        }
        let idx = task_vid_index(task);
        if idx == 0 {
            continue;
        }
        let newer = match task_by_index.get(&idx) {
            Some(prev) => {
                task.get("startTime").and_then(Value::as_f64).unwrap_or(0.0)
                    > prev.get("startTime").and_then(Value::as_f64).unwrap_or(0.0)
            }
            None => true,
        };
        if newer {
            task_by_index.insert(idx, task.clone());
        }
    }
    let raw_eps = entry
        .get("episodes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut episodes_out = Vec::with_capacity(raw_eps.len());
    let mut completed_count = 0u64;
    let mut series_dir: Option<String> = None;
    for (i, ep) in raw_eps.iter().enumerate() {
        let idx = ep
            .get("vid_index")
            .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
            .unwrap_or((i + 1) as u64);
        let task = task_by_index.get(&idx);
        let mut status = "missing".to_string();
        let mut progress = 0.0f64;
        let mut file_url = Value::Null;
        let mut file_size = 0u64;
        let mut save_path = Value::Null;
        let task_id = task.and_then(|t| t.get("id").cloned()).unwrap_or(Value::Null);
        let error = task
            .and_then(|t| t.get("error").and_then(Value::as_str))
            .filter(|s| !s.is_empty())
            .map(|s| json!(s))
            .unwrap_or(Value::Null);
        let retry_at = task.and_then(|t| t.get("retryAt").cloned()).unwrap_or(Value::Null);
        let actual_quality = task
            .and_then(|t| t.get("actualQuality").cloned())
            .unwrap_or(Value::Null);
        if let Some(t) = task {
            if let Some(sp) = t
                .get("savePath")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                save_path = json!(sp);
                let p = std::path::Path::new(sp);
                let size = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                let t_status = t.get("status").and_then(Value::as_str).unwrap_or("");
                if t_status == "completed" && p.is_file() && size > 100 * 1024 {
                    status = "completed".to_string();
                    file_size = size;
                    if let Some(parent) = p.parent() {
                        series_dir = Some(parent.to_string_lossy().to_string());
                    }
                    if with_urls {
                        let media = app.state::<crate::commands::media::MediaState>();
                        let url = media
                            .proxy
                            .register(crate::media_proxy::MediaTarget::LocalFile {
                                path: p.to_path_buf(),
                                content_type: "video/mp4".to_string(),
                            })
                            .await;
                        file_url = json!(url);
                    }
                } else if t_status == "downloading" {
                    status = "downloading".to_string();
                    progress = t.get("progress").and_then(Value::as_f64).unwrap_or(0.0);
                } else if t_status == "pending" {
                    status = "pending".to_string();
                } else if !t_status.is_empty() {
                    status = t_status.to_string();
                }
            }
        }
        if status == "completed" {
            completed_count += 1;
        }
        let mut obj = ep.as_object().cloned().unwrap_or_default();
        obj.remove("downloaded");
        obj.insert("vid_index".into(), json!(idx));
        if !obj.contains_key("vid") {
            obj.insert("vid".into(), Value::Null);
        }
        obj.insert("status".into(), json!(status));
        obj.insert("progress".into(), json!(progress));
        obj.insert("fileSize".into(), json!(file_size));
        obj.insert("fileUrl".into(), file_url);
        obj.insert("savePath".into(), save_path);
        obj.insert("taskId".into(), task_id);
        obj.insert("error".into(), error);
        obj.insert("retryAt".into(), retry_at);
        obj.insert("actualQuality".into(), actual_quality);
        episodes_out.push(Value::Object(obj));
    }
    episodes_out.sort_by_key(|e| e.get("vid_index").and_then(Value::as_u64).unwrap_or(0));
    let total = episodes_out.len();
    Ok(json!({
        "series_id": sid,
        "series_title": entry.get("series_title").cloned().unwrap_or(json!("")),
        "cover": entry.get("cover").cloned().unwrap_or(json!("")),
        "seriesDir": series_dir,
        "web_accessible_episodes": entry.get("web_accessible_episodes").cloned().unwrap_or(Value::Null),
        "total": total,
        "completedCount": completed_count,
        "episodes": episodes_out,
    }))
}

#[tauri::command]
pub async fn hg_native_get_series_episodes(app: tauri::AppHandle, series_id: String) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    match build_series_episodes_data(&app, sid, true).await {
        Ok(data) => json!({ "success": true, "data": data }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub async fn hg_native_warm_series_progress(app: tauri::AppHandle, series_id: String) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    match build_series_episodes_data(&app, sid, false).await {
        Ok(data) => json!({
            "success": true,
            "progress": {
                "completed": data.get("completedCount").and_then(Value::as_u64).unwrap_or(0),
                "total": data.get("total").and_then(Value::as_u64).unwrap_or(0),
            }
        }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_cleanup_watched_episode(
    app: tauri::AppHandle,
    series_id: String,
    vid_index: u64,
) -> Value {
    use tauri::Manager;
    let sid = series_id.trim();
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false, "error": "剧集信息无效" });
    }
    let tasks = crate::downloads::tasks_snapshot(&app);
    let matching: Vec<&Value> = tasks
        .iter()
        .filter(|t| task_series_id(t) == sid && task_vid_index(t) == vid_index)
        .collect();
    if matching
        .iter()
        .any(|t| t.get("nasDestination").map_or(false, |v| !v.is_null()))
    {
        return json!({ "success": true, "count": 0, "freed": 0, "skipped": true });
    }
    if matching.iter().any(|t| {
        t.get("nasWarning")
            .and_then(Value::as_str)
            .map_or(false, |s| !s.is_empty())
    }) {
        return json!({ "success": false, "error": "本集尚未完成 NAS 整理，本地视频已保留；请再次点击「下载到 NAS」重试" });
    }
    let settings = app.state::<NativeState>().store.get_section("settings");
    if settings.get("auto_delete_watched").and_then(Value::as_bool) != Some(true) {
        return json!({ "success": true, "count": 0, "freed": 0, "skipped": true });
    }
    let del = crate::downloads::delete_episode_file(&app, sid, vid_index);
    let mut count = del.get("count").and_then(Value::as_u64).unwrap_or(0);
    let mut freed = del.get("freed").and_then(Value::as_u64).unwrap_or(0);
    let mut failed = del.get("failed").and_then(Value::as_u64).unwrap_or(0);
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let compat_dir = user_data.join("compat-cache");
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
                    } else {
                        failed += 1;
                    }
                }
            }
        }
    }
    let success = failed == 0;
    let mut out = json!({ "success": success, "count": count, "freed": freed });
    if !success {
        out["error"] = json!("部分缓存清理失败，请稍后重试");
    }
    out
}

#[tauri::command]
pub fn hg_native_rescan_downloads(app: tauri::AppHandle) -> Value {
    crate::downloads::rescan_downloads(&app)
}

#[tauri::command]
pub fn hg_native_promote_online_play(payload: Option<Value>) -> Value {
    let _ = &payload;
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_release_online_play(payload: Option<Value>) -> Value {
    let request_id = payload
        .as_ref()
        .and_then(|v| {
            v.get("requestId")
                .or_else(|| v.get("streamId"))
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| v.as_str().map(str::to_string))
        })
        .unwrap_or_default();
    if !request_id.is_empty() {
        crate::commands::hongguo::cancel_online_request(&request_id);
    }
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_cancel_transcode_for_playback(payload: Option<Value>) -> Value {
    let sid = payload
        .as_ref()
        .and_then(|p| p.get("seriesId"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let vid_index = payload
        .as_ref()
        .and_then(|p| p.get("vidIndex"))
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
        .unwrap_or(0);
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false });
    }
    cancel_transcode_job(sid, vid_index);
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_cancel_merge(app: tauri::AppHandle, id: String) -> Value {
    let tid = id.trim();
    if tid.is_empty() {
        return json!({ "success": false, "error": "任务不存在" });
    }
    let path = merge_tasks_file(&app);
    let tasks = read_merge_tasks_file(&path);
    let Some(task) = tasks.iter().find(|t| t.get("id").and_then(Value::as_str) == Some(tid)) else {
        return json!({ "success": false, "error": "任务不存在" });
    };
    if task.get("status").and_then(Value::as_str) != Some("running") {
        return json!({ "success": false, "error": "任务已结束" });
    }
    let job = merge_jobs()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(tid)
        .map(|j| RunningJob { cancelled: j.cancelled.clone(), child: j.child.clone() });
    if let Some(job) = job {
        stop_running_job(&job);
    } else {
        update_merge_task(&path, tid, |obj| {
            obj.insert("cancelled".into(), json!(true));
            obj.insert("status".into(), json!("stopped"));
            obj.insert("stage".into(), json!("stopped"));
            obj.insert("stageText".into(), json!("已取消"));
            obj.insert("error".into(), json!("已取消"));
            obj.insert("endTime".into(), json!(now_ms()));
        });
        let _ = app.emit("merge-failed", json!({ "id": tid, "cancelled": true, "error": "已取消" }));
    }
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
pub async fn hg_native_check_source_pack(app: tauri::AppHandle) -> Value {
    crate::source_pack::check(&app, true).await
}

// ===== 合并任务（FFmpeg concat / 兼容转码，可取消） =====

struct RunningJob {
    cancelled: Arc<AtomicBool>,
    child: Arc<Mutex<Option<std::process::Child>>>,
}

fn merge_jobs() -> &'static Mutex<HashMap<String, RunningJob>> {
    static JOBS: OnceLock<Mutex<HashMap<String, RunningJob>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn transcode_jobs() -> &'static Mutex<HashMap<String, RunningJob>> {
    static JOBS: OnceLock<Mutex<HashMap<String, RunningJob>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn stop_running_job(job: &RunningJob) {
    job.cancelled.store(true, Ordering::SeqCst);
    if let Some(child) = job.child.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let _ = child.kill();
    }
}

fn cancel_transcode_job(sid: &str, vid_index: u64) {
    let key = format!("{}:{}", sid, vid_index);
    let job = transcode_jobs()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&key);
    if let Some(job) = job {
        stop_running_job(&job);
    }
}

fn merge_tasks_file(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    app.state::<NativeState>()
        .paths
        .user_data
        .join("data.mergeTasks.json")
}

fn read_merge_tasks_file(path: &PathBuf) -> Vec<Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| {
            v.as_array()
                .cloned()
                .or_else(|| v.get("mergeTasks").and_then(Value::as_array).cloned())
                .or_else(|| v.get("tasks").and_then(Value::as_array).cloned())
        })
        .unwrap_or_default()
}

fn write_merge_tasks_file(path: &PathBuf, tasks: &[Value]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(&json!(tasks)).map_err(|e| e.to_string())?;
    fs::write(&tmp, text.as_bytes()).map_err(|e| e.to_string())?;
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(path);
        fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn update_merge_task<F: FnOnce(&mut serde_json::Map<String, Value>)>(
    path: &PathBuf,
    id: &str,
    f: F,
) -> bool {
    let mut tasks = read_merge_tasks_file(path);
    let mut found = false;
    for t in tasks.iter_mut() {
        if t.get("id").and_then(Value::as_str) == Some(id) {
            if let Some(obj) = t.as_object_mut() {
                f(obj);
                found = true;
            }
            break;
        }
    }
    if found {
        let _ = write_merge_tasks_file(path, &tasks);
    }
    found
}

fn command_available(name: &str) -> bool {
    let mut cmd = std::process::Command::new(name);
    cmd.arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

fn probe_file_duration(path: &std::path::Path) -> f64 {
    let mut cmd = std::process::Command::new("ffprobe");
    cmd.args([
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=nw=1:nk=1",
    ])
    .arg(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .trim()
                .parse::<f64>()
                .ok()
        })
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0)
}

fn probe_concat_duration(list_path: &std::path::Path) -> f64 {
    let mut cmd = std::process::Command::new("ffprobe");
    cmd.args([
        "-v",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-show_entries",
        "format=duration",
        "-of",
        "default=nw=1:nk=1",
    ])
    .arg(list_path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .next()
                .and_then(|s| s.trim().parse::<f64>().ok())
        })
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0)
}

fn probe_video_dimensions(path: &std::path::Path) -> Option<(u64, u64)> {
    let mut cmd = std::process::Command::new("ffprobe");
    cmd.args([
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0:s=x",
    ])
    .arg(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().next()?.trim();
    let mut parts = line.split(|c| c == 'x' || c == ',');
    let w: u64 = parts.next()?.trim().parse().ok()?;
    let h: u64 = parts.next()?.trim().parse().ok()?;
    if w > 0 && h > 0 {
        Some((w, h))
    } else {
        None
    }
}

#[tauri::command]
pub async fn hg_native_merge_series(
    app: tauri::AppHandle,
    series_id: String,
    output_name: Option<String>,
    options: Option<Value>,
) -> Result<Value, String> {
    use tauri::Manager;
    let sid = series_id.trim().to_string();
    if sid.is_empty() {
        return Ok(json!({ "success": false, "error": "剧集 ID 无效" }));
    }
    let native = app.state::<NativeState>();
    let user_data = native.paths.user_data.clone();
    let merge_path = user_data.join("data.mergeTasks.json");
    let _ = fs::create_dir_all(&user_data);
    let mut existing_tasks = read_merge_tasks_file(&merge_path);
    let has_in_memory_job = !merge_jobs()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_empty();
    if !has_in_memory_job
        && existing_tasks
            .iter()
            .any(|t| t.get("status").and_then(Value::as_str) == Some("running"))
    {
        for t in existing_tasks.iter_mut() {
            if t.get("status").and_then(Value::as_str) == Some("running") {
                if let Some(obj) = t.as_object_mut() {
                    obj.insert("status".into(), json!("stopped"));
                    obj.insert("stage".into(), json!("stopped"));
                    obj.insert("stageText".into(), json!("已中断"));
                    obj.insert("error".into(), json!("应用关闭时中断"));
                    obj.insert("endTime".into(), json!(now_ms()));
                }
            }
        }
        let _ = write_merge_tasks_file(&merge_path, &existing_tasks);
    }
    if existing_tasks
        .iter()
        .any(|t| t.get("status").and_then(Value::as_str) == Some("running"))
    {
        return Ok(json!({ "success": false, "error": "已有合并任务正在运行，请等待完成或先取消" }));
    }
    let tasks_snapshot = crate::downloads::tasks_snapshot(&app);
    let series_title = find_series_entry(&user_data, &sid)
        .and_then(|e| {
            e.get("series_title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .or_else(|| {
            tasks_snapshot
                .iter()
                .find(|t| task_series_id(t) == sid)
                .and_then(|t| {
                    t.get("hongguoInfo")
                        .and_then(|i| i.get("series_title"))
                        .and_then(Value::as_str)
                })
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "未命名短剧".to_string());
    let mut eps: Vec<(u64, PathBuf)> = tasks_snapshot
        .iter()
        .filter_map(|t| {
            if task_series_id(t) != sid
                || t.get("status").and_then(Value::as_str) != Some("completed")
            {
                return None;
            }
            let idx = task_vid_index(t);
            let sp = t.get("savePath").and_then(Value::as_str)?;
            let p = PathBuf::from(sp);
            let ok = idx > 0
                && fs::metadata(&p)
                    .map(|m| m.is_file() && m.len() > 100 * 1024)
                    .unwrap_or(false);
            if ok {
                Some((idx, p))
            } else {
                None
            }
        })
        .collect();
    if eps.is_empty() {
        return Ok(json!({ "success": false, "error": "该剧还没有已下载完成的分集" }));
    }
    eps.sort_by_key(|(idx, _)| *idx);
    eps.dedup_by_key(|(idx, _)| *idx);
    if !command_available("ffmpeg") || !command_available("ffprobe") {
        return Ok(json!({ "success": false, "error": "未找到完整 FFmpeg 工具，无法检查并合并分集" }));
    }
    let opts_obj = options
        .as_ref()
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let compatible = opts_obj.get("compatible").and_then(Value::as_bool) == Some(true);
    let require1080 = opts_obj.get("require1080").and_then(Value::as_bool) == Some(true);
    let delete_sources = opts_obj.get("deleteSources").and_then(Value::as_bool) == Some(true);
    if require1080 {
        for (idx, p) in &eps {
            let Some((w, h)) = probe_video_dimensions(p) else {
                return Ok(json!({
                    "success": false,
                    "code": "MERGE_1080_UNAVAILABLE",
                    "error": format!("第 {} 集视频信息读取失败，无法确认是否达到 1080P；请选择快速合并或兼容合并。", idx),
                }));
            };
            let q = w.min(h);
            if q < 1080 {
                return Ok(json!({
                    "success": false,
                    "code": "MERGE_1080_UNAVAILABLE",
                    "error": format!("第 {} 集实际为 {}P（{}×{}）；请选择快速合并或兼容合并。", idx, q, w, h),
                }));
            }
        }
    }
    let out_dir = eps[0]
        .1
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| user_data.clone());
    let raw_base = output_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| crate::downloads::sanitize_folder_name(s))
        .unwrap_or_else(|| {
            format!(
                "{}_合集",
                crate::downloads::sanitize_folder_name(&series_title)
            )
        });
    if raw_base.is_empty() || raw_base == "." || raw_base == ".." {
        return Ok(json!({ "success": false, "error": "请输入有效输出名称" }));
    }
    let mut out_path = out_dir.join(format!("{}.mp4", raw_base));
    let mut number = 2u32;
    while out_path.exists() && number < 1000 {
        out_path = out_dir.join(format!("{} ({}).mp4", raw_base, number));
        number += 1;
    }
    let output_file_name = out_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    let total_bytes: u64 = eps
        .iter()
        .filter_map(|(_, p)| fs::metadata(p).ok().map(|m| m.len()))
        .sum();
    let task_id = format!("merge_{}", crate::runtime::random_uuid_v4());
    let list_path = out_dir.join(format!(".hongguo-merge-{}.txt", task_id));
    let mut list_body = String::new();
    for (_, p) in &eps {
        let escaped = p.to_string_lossy().replace('\'', "'\\''");
        list_body.push_str(&format!("file '{}'\n", escaped));
    }
    if let Err(err) = fs::write(&list_path, list_body.as_bytes()) {
        return Ok(json!({ "success": false, "error": format!("无法创建合并列表：{}", err) }));
    }
    let total_duration = probe_concat_duration(&list_path);
    let task = json!({
        "id": task_id,
        "seriesId": sid,
        "seriesTitle": series_title,
        "output": out_path.to_string_lossy(),
        "outputName": output_file_name,
        "total": eps.len(),
        "deleteSourcesAfterMerge": delete_sources,
        "done": 0,
        "checked": eps.len(),
        "progress": 0,
        "status": "running",
        "stage": "merging",
        "stageText": "合并分集",
        "method": if compatible { "兼容转码" } else { "快速合并" },
        "totalBytes": total_bytes,
        "totalDuration": total_duration,
        "codecWarning": "",
        "error": "",
        "startTime": now_ms(),
        "elapsedSeconds": 0,
        "speed": 0,
        "etaSeconds": Value::Null,
    });
    existing_tasks.insert(0, task.clone());
    if let Err(err) = write_merge_tasks_file(&merge_path, &existing_tasks) {
        let _ = fs::remove_file(&list_path);
        return Ok(json!({
            "success": false,
            "error": format!("无法保存合并任务，请检查存储错误提示后重试（{}）", err),
        }));
    }
    let _ = app.emit("merge-task-added", task.clone());
    let _ = app.emit("merge-progress", task.clone());
    let source_ids: Vec<String> = if delete_sources {
        tasks_snapshot
            .iter()
            .filter(|t| {
                task_series_id(t) == sid
                    && t.get("status").and_then(Value::as_str) == Some("completed")
            })
            .filter_map(|t| {
                let sp = t.get("savePath").and_then(Value::as_str)?;
                if eps.iter().any(|(_, p)| p.to_string_lossy() == sp) {
                    t.get("id").and_then(Value::as_str).map(str::to_string)
                } else {
                    None
                }
            })
            .collect()
    } else {
        Vec::new()
    };
    let total_eps = eps.len() as u64;
    let cancelled = Arc::new(AtomicBool::new(false));
    let child_holder: Arc<Mutex<Option<std::process::Child>>> = Arc::new(Mutex::new(None));
    merge_jobs()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(
            task_id.clone(),
            RunningJob {
                cancelled: cancelled.clone(),
                child: child_holder.clone(),
            },
        );
    let app_bg = app.clone();
    let tid_bg = task_id.clone();
    let merge_path_bg = merge_path.clone();
    let list_bg = list_path;
    let out_bg = out_path.clone();
    let cancel_bg = cancelled.clone();
    let holder_bg = child_holder.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let start_instant = std::time::Instant::now();
        let mut cmd = std::process::Command::new("ffmpeg");
        cmd.arg("-y")
            .arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-f")
            .arg("concat")
            .arg("-safe")
            .arg("0")
            .arg("-i")
            .arg(&list_bg);
        if compatible {
            cmd.args([
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "23",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
            ]);
        } else {
            cmd.args(["-c", "copy"]);
        }
        cmd.args([
            "-movflags",
            "+faststart",
            "-progress",
            "pipe:1",
            "-nostats",
            "-f",
            "mp4",
        ])
        .arg(&out_bg);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = match cmd
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
        {
            Ok(c) => c,
            Err(_) => {
                let _ = fs::remove_file(&list_bg);
                merge_jobs()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&tid_bg);
                update_merge_task(&merge_path_bg, &tid_bg, |obj| {
                    obj.insert("status".into(), json!("failed"));
                    obj.insert("stage".into(), json!("failed"));
                    obj.insert("stageText".into(), json!("合并失败"));
                    obj.insert("error".into(), json!("无法启动 FFmpeg"));
                    obj.insert("endTime".into(), json!(now_ms()));
                });
                let _ = app_bg.emit(
                    "merge-failed",
                    json!({
                        "id": tid_bg,
                        "path": out_bg.to_string_lossy(),
                        "error": "无法启动 FFmpeg",
                        "cancelled": false,
                    }),
                );
                return;
            }
        };
        let stdout = child.stdout.take();
        *holder_bg.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
        let progress_handle = stdout.map(|out| {
            let app_p = app_bg.clone();
            let tid_p = tid_bg.clone();
            let cancel_p = cancel_bg.clone();
            std::thread::spawn(move || {
                use std::io::BufRead;
                let reader = std::io::BufReader::new(out);
                for line in reader.lines().map_while(Result::ok) {
                    if cancel_p.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Some(v) = line.strip_prefix("out_time_us=") {
                        let secs = v.trim().parse::<f64>().unwrap_or(0.0) / 1_000_000.0;
                        let elapsed = start_instant.elapsed().as_secs_f64().max(0.001);
                        let percent = if total_duration > 0.0 {
                            ((secs / total_duration) * 100.0).clamp(0.0, 99.0).floor()
                        } else {
                            0.0
                        };
                        let speed = if secs > 0.0 { secs / elapsed } else { 0.0 };
                        let eta = if speed > 0.0 && total_duration > secs {
                            (total_duration - secs) / speed
                        } else {
                            0.0
                        };
                        let done = (((percent / 100.0) * total_eps as f64).floor() as u64)
                            .min(total_eps);
                        let _ = app_p.emit(
                            "merge-progress",
                            json!({
                                "id": tid_p,
                                "progress": percent as i64,
                                "done": done,
                                "checked": total_eps,
                                "status": "running",
                                "stage": "merging",
                                "stageText": "合并分集",
                                "speed": speed,
                                "etaSeconds": eta,
                                "elapsedSeconds": elapsed as i64,
                            }),
                        );
                    }
                }
            })
        });
        let status = loop {
            let res = {
                let mut guard = holder_bg.lock().unwrap_or_else(|e| e.into_inner());
                match guard.as_mut() {
                    Some(c) => match c.try_wait() {
                        Ok(Some(st)) => Some(Some(st)),
                        Ok(None) => None,
                        Err(_) => Some(None),
                    },
                    None => Some(None),
                }
            };
            if let Some(st) = res {
                break st;
            }
            if cancel_bg.load(Ordering::SeqCst) {
                if let Some(c) = holder_bg
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .as_mut()
                {
                    let _ = c.kill();
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(120));
        };
        if let Some(h) = progress_handle {
            let _ = h.join();
        }
        let _ = fs::remove_file(&list_bg);
        let elapsed = start_instant.elapsed().as_secs_f64();
        if cancel_bg.load(Ordering::SeqCst) {
            update_merge_task(&merge_path_bg, &tid_bg, |obj| {
                obj.insert("status".into(), json!("stopped"));
                obj.insert("stage".into(), json!("stopped"));
                obj.insert("stageText".into(), json!("已取消"));
                obj.insert("error".into(), json!("已取消"));
                obj.insert("endTime".into(), json!(now_ms()));
                obj.insert("elapsedSeconds".into(), json!(elapsed as i64));
                obj.insert("speed".into(), json!(0));
                obj.insert("etaSeconds".into(), Value::Null);
            });
            let _ = app_bg.emit(
                "merge-failed",
                json!({
                    "id": tid_bg,
                    "path": out_bg.to_string_lossy(),
                    "error": "已取消",
                    "cancelled": true,
                }),
            );
        } else if status.map(|s| s.success()).unwrap_or(false)
            && out_bg.is_file()
            && fs::metadata(&out_bg).map(|m| m.len()).unwrap_or(0) > 0
        {
            let output_bytes = fs::metadata(&out_bg).map(|m| m.len()).unwrap_or(0);
            let (mut cleaned_count, mut cleaned_bytes, mut cleanup_warning) =
                (0u64, 0u64, String::new());
            if delete_sources && !source_ids.is_empty() {
                let ids: HashSet<String> = source_ids.into_iter().collect();
                let res = crate::downloads::delete_tasks_by_ids(&app_bg, &ids, true);
                cleaned_count = res.get("fileCount").and_then(Value::as_u64).unwrap_or(0);
                cleaned_bytes = res.get("freed").and_then(Value::as_u64).unwrap_or(0);
                if res.get("success").and_then(Value::as_bool) != Some(true) {
                    cleanup_warning = res
                        .get("error")
                        .or_else(|| res.get("warning"))
                        .and_then(Value::as_str)
                        .unwrap_or("分集删除未完全完成")
                        .to_string();
                }
            }
            update_merge_task(&merge_path_bg, &tid_bg, |obj| {
                obj.insert("status".into(), json!("completed"));
                obj.insert("stage".into(), json!("completed"));
                obj.insert("stageText".into(), json!("已完成"));
                obj.insert("progress".into(), json!(100));
                obj.insert("done".into(), json!(total_eps));
                obj.insert("outputBytes".into(), json!(output_bytes));
                obj.insert("elapsedSeconds".into(), json!(elapsed as i64));
                obj.insert("speed".into(), json!(0));
                obj.insert("etaSeconds".into(), Value::Null);
                obj.insert("endTime".into(), json!(now_ms()));
                obj.insert("verified".into(), json!("合并输出已生成"));
                if !cleanup_warning.is_empty() {
                    obj.insert("cleanupWarning".into(), json!(cleanup_warning));
                }
            });
            let _ = app_bg.emit(
                "merge-completed",
                json!({
                    "id": tid_bg,
                    "path": out_bg.to_string_lossy(),
                    "outputPath": out_bg.to_string_lossy(),
                    "elapsedSeconds": elapsed as i64,
                    "outputBytes": output_bytes,
                    "cleanedCount": cleaned_count,
                    "cleanedBytes": cleaned_bytes,
                    "cleanupWarning": cleanup_warning,
                }),
            );
        } else {
            let message = "FFmpeg 合并失败，请确认本机已安装 FFmpeg";
            update_merge_task(&merge_path_bg, &tid_bg, |obj| {
                obj.insert("status".into(), json!("failed"));
                obj.insert("stage".into(), json!("failed"));
                obj.insert("stageText".into(), json!("合并失败"));
                obj.insert("error".into(), json!(message));
                obj.insert("endTime".into(), json!(now_ms()));
                obj.insert("elapsedSeconds".into(), json!(elapsed as i64));
                obj.insert("speed".into(), json!(0));
                obj.insert("etaSeconds".into(), Value::Null);
            });
            let _ = app_bg.emit(
                "merge-failed",
                json!({
                    "id": tid_bg,
                    "path": out_bg.to_string_lossy(),
                    "error": message,
                    "cancelled": false,
                }),
            );
        }
        merge_jobs()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&tid_bg);
    });
    Ok(json!({
        "success": true,
        "id": task_id,
        "output": out_path.to_string_lossy(),
        "outputName": out_path.file_name().and_then(|s| s.to_str()).unwrap_or(""),
        "count": eps.len(),
        "totalBytes": total_bytes,
        "totalDuration": total_duration,
        "codecWarning": "",
    }))
}

#[tauri::command]
pub fn hg_native_download_single_episode(
    app: tauri::AppHandle,
    series_id: String,
    vid_index: u64,
    quality: Option<String>,
) -> Value {
    use tauri::Manager;
    let sid = series_id.trim();
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false, "error": "剧集或集数无效" });
    }
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let Some(entry) = find_series_entry(&user_data, sid) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let title = entry
        .get("series_title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let cover = entry
        .get("cover")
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
        .cloned()
    else {
        return json!({ "success": false, "error": "未找到对应分集" });
    };
    if ep.get("locked").and_then(Value::as_bool) == Some(true) {
        return json!({ "success": false, "error": "该分集暂不可下载" });
    }
    match crate::downloads::enqueue_episodes(
        &app,
        sid,
        &title,
        &[ep],
        &cover,
        quality.as_deref(),
        None,
    ) {
        Ok(count) => json!({ "success": true, "count": count }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_download_following_episodes(
    app: tauri::AppHandle,
    series_id: String,
    vid_index: u64,
    quality: Option<String>,
) -> Value {
    use tauri::Manager;
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let Some(entry) = find_series_entry(&user_data, sid) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let title = entry
        .get("series_title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let cover = entry
        .get("cover")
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
    match crate::downloads::enqueue_episodes(
        &app,
        sid,
        &title,
        &following,
        &cover,
        quality.as_deref(),
        None,
    ) {
        Ok(count) => json!({ "success": true, "count": count }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub async fn hg_native_hongguo_download_batch(app: tauri::AppHandle, payload: Option<Value>) -> Value {
    use tauri::Manager;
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
    let episodes = obj
        .get("episodes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if sid.is_empty() || episodes.is_empty() {
        return json!({ "success": false, "error": "未选择要下载的分集" });
    }
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let entry = find_series_entry(&user_data, &sid);
    let title = obj
        .get("seriesTitle")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            entry
                .as_ref()
                .and_then(|e| e.get("series_title").and_then(Value::as_str))
                .map(str::to_string)
        })
        .unwrap_or_default();
    let cover = obj
        .get("cover")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| {
            entry
                .as_ref()
                .and_then(|e| e.get("cover").and_then(Value::as_str))
                .map(str::to_string)
        })
        .unwrap_or_default();
    let quality = obj.get("quality").and_then(Value::as_str).unwrap_or("auto");
    let export_kinds = crate::text_export::normalize_kinds(obj.get("export"));
    let any_kind = ["danmaku", "comments", "reviews"]
        .iter()
        .any(|k| export_kinds.get(*k).and_then(Value::as_bool) == Some(true));
    let export_requested = crate::text_export::is_hongguo_id(&sid) && any_kind;
    let request_id = obj
        .get("requestId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(str::to_string)
        .unwrap_or_else(crate::runtime::random_uuid_v4);
    let requested = episodes.len() as u64;
    match crate::downloads::enqueue_episodes(
        &app,
        &sid,
        &title,
        &episodes,
        &cover,
        Some(quality),
        None,
    ) {
        Ok(count) => {
            if export_requested {
                let series_id = sid.clone();
                let raw_title = obj
                    .get("seriesTitle")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let app_bg = app.clone();
                let kinds_bg = export_kinds.clone();
                let request_bg = request_id.clone();
                let episodes_bg = episodes.clone();
                tauri::async_runtime::spawn(async move {
                    use crate::downloads::DownloadsState;
                    use crate::text_export::{ExportEpisode, TaskSnapshot};
                    let mut dests: Vec<ExportEpisode> = Vec::new();
                    let mut snapshots: Vec<TaskSnapshot> = Vec::new();
                    let mut review_dir: Option<PathBuf> = None;
                    let mut missing = false;
                    {
                        let st = app_bg.state::<DownloadsState>();
                        let tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
                        for ep in &episodes_bg {
                            let vid = match ep.get("vid") {
                                Some(Value::String(s)) => s.trim().to_string(),
                                Some(Value::Number(n)) => n.to_string(),
                                _ => String::new(),
                            };
                            let task = tasks.iter().find(|t| {
                                let info = t.get("hongguoInfo");
                                let sid_ok = info
                                    .and_then(|h| h.get("series_id"))
                                    .and_then(Value::as_str)
                                    == Some(series_id.as_str());
                                let vid_ok = info
                                    .and_then(|h| h.get("vid"))
                                    .map(|v| match v {
                                        Value::String(s) => s.trim().to_string(),
                                        Value::Number(n) => n.to_string(),
                                        _ => String::new(),
                                    })
                                    .map_or(false, |s| s == vid);
                                sid_ok && vid_ok
                            });
                            let Some(task) = task else {
                                missing = true;
                                break;
                            };
                            let save_path = task
                                .get("savePath")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            if save_path.is_empty() {
                                missing = true;
                                break;
                            }
                            let task_vid = task
                                .get("hongguoInfo")
                                .and_then(|h| h.get("vid"))
                                .and_then(Value::as_str)
                                .map(str::to_string)
                                .unwrap_or_else(|| vid.clone());
                            let vid_index = task
                                .get("hongguoInfo")
                                .and_then(|h| h.get("vid_index"))
                                .and_then(Value::as_u64);
                            if review_dir.is_none() {
                                review_dir = std::path::Path::new(&save_path).parent().map(|p| p.to_path_buf());
                            }
                            snapshots.push(TaskSnapshot {
                                id: task
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string(),
                                save_path: save_path.clone(),
                            });
                            dests.push(ExportEpisode {
                                vid: task_vid,
                                vid_index,
                                save_path: Some(save_path),
                            });
                        }
                    }
                    if missing || dests.is_empty() {
                        let _ = app_bg.emit(
                            "text-export-done",
                            json!({
                                "requestId": request_bg,
                                "seriesId": series_id,
                                "kinds": kinds_bg,
                                "failed": true,
                                "error": "找不到分集下载路径，请重新提交",
                            }),
                        );
                        return;
                    }
                    let clean_title = {
                        let s = crate::downloads::sanitize_folder_name(&raw_title);
                        if s.is_empty() {
                            "红果短剧".to_string()
                        } else {
                            s
                        }
                    };
                    let reviews_path = review_dir.map(|dir| dir.join(format!("{}.reviews.json", clean_title)));
                    match crate::text_export::export_series_text(
                        app_bg.clone(),
                        series_id.clone(),
                        raw_title,
                        dests,
                        kinds_bg.clone(),
                        reviews_path,
                        snapshots,
                    )
                    .await
                    {
                        Ok(mut out) => {
                            if let Some(map) = out.as_object_mut() {
                                map.insert("requestId".to_string(), json!(request_bg));
                                map.insert("seriesId".to_string(), json!(series_id));
                                map.insert("kinds".to_string(), kinds_bg);
                            }
                            let _ = app_bg.emit("text-export-done", out);
                        }
                        Err(err) => {
                            let _ = app_bg.emit(
                                "text-export-done",
                                json!({
                                    "requestId": request_bg,
                                    "seriesId": series_id,
                                    "kinds": kinds_bg,
                                    "failed": true,
                                    "error": err,
                                }),
                            );
                        }
                    }
                });
            }
            json!({
                "success": true,
                "count": count,
                "requested": requested,
                "exportRequested": export_requested,
                "requestId": request_id,
            })
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_download_series_to_nas(
    app: tauri::AppHandle,
    series_id: String,
    quality: Option<String>,
    options: Option<Value>,
) -> Value {
    use tauri::Manager;
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let Some(entry) = find_series_entry(&user_data, sid) else {
        return json!({ "success": false, "error": "未找到剧集档案" });
    };
    let dir_raw = options
        .as_ref()
        .and_then(|o| o.get("directory").or_else(|| o.get("targetDir")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if dir_raw.is_empty() {
        return json!({ "success": false, "canceled": true, "error": "请先选择 NAS 导出目录" });
    }
    let title = entry
        .get("series_title")
        .and_then(Value::as_str)
        .unwrap_or("series")
        .to_string();
    let cover = entry
        .get("cover")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let create_folder = options
        .as_ref()
        .and_then(|o| o.get("createFolder"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let target_dir = if create_folder {
        PathBuf::from(&dir_raw).join(crate::downloads::sanitize_folder_name(&title))
    } else {
        PathBuf::from(&dir_raw)
    };
    if let Err(err) = fs::create_dir_all(&target_dir) {
        return json!({ "success": false, "error": format!("无法创建导出目录：{}", err) });
    }
    let tasks = crate::downloads::tasks_snapshot(&app);
    let mut copied = 0u64;
    let mut warnings: Vec<String> = Vec::new();
    let mut completed_indices: HashSet<u64> = HashSet::new();
    for task in &tasks {
        if task_series_id(task) == sid
            && task.get("status").and_then(Value::as_str) == Some("completed")
        {
            if let Some(sp) = task.get("savePath").and_then(Value::as_str) {
                let src = std::path::Path::new(sp);
                if src.is_file() {
                    if let Some(name) = src.file_name() {
                        let dst = target_dir.join(name);
                        if dst != src {
                            match fs::copy(src, &dst) {
                                Ok(_) => {
                                    copied += 1;
                                    completed_indices.insert(task_vid_index(task));
                                }
                                Err(_) => {
                                    warnings.push(format!("复制失败：{}", name.to_string_lossy()))
                                }
                            }
                        } else {
                            completed_indices.insert(task_vid_index(task));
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
                .filter(|e| {
                    e.get("locked").and_then(Value::as_bool) != Some(true)
                        && !completed_indices.contains(
                            &e.get("vid_index")
                                .and_then(|v| {
                                    v.as_u64().or_else(|| v.as_f64().map(|f| f as u64))
                                })
                                .unwrap_or(0),
                        )
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let nas_dest = json!({
        "directory": target_dir.to_string_lossy(),
        "root": dir_raw,
    });
    let count = crate::downloads::enqueue_episodes(
        &app,
        sid,
        &title,
        &episodes,
        &cover,
        quality.as_deref(),
        Some(nas_dest),
    )
    .unwrap_or(0);
    let _ = app.emit(
        "nas-export-done",
        json!({
            "seriesId": sid,
            "copied": copied,
            "count": count,
            "directory": target_dir.to_string_lossy(),
        }),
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
    payload: Option<Value>,
) -> Result<Value, String> {
    use tauri::Manager;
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
    if !command_available("ffmpeg") {
        return Ok(json!({
            "success": false,
            "error": "未找到内置 FFmpeg，无法准备该片源的兼容格式",
            "requestId": request_id,
        }));
    }
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let compat_dir = user_data.join("compat-cache");
    let _ = fs::create_dir_all(&compat_dir);
    let stem = compat_series_stem(&sid);
    let out_name = format!("{}_{:03}.mp4", stem, vid_index);
    let out_path = compat_dir.join(&out_name);
    if out_path.is_file() && fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0) > 1024 {
        let size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
        return Ok(json!({
            "success": true,
            "cached": true,
            "path": out_path.to_string_lossy(),
            "size": size,
            "requestId": request_id,
        }));
    }
    let input_path = crate::downloads::tasks_snapshot(&app).iter().find_map(|t| {
        if task_series_id(t) == sid
            && task_vid_index(t) == vid_index
            && t.get("status").and_then(Value::as_str) == Some("completed")
        {
            let sp = t.get("savePath").and_then(Value::as_str)?;
            let p = PathBuf::from(sp);
            if p.is_file() {
                Some(p)
            } else {
                None
            }
        } else {
            None
        }
    });
    let Some(input_path) = input_path else {
        return Ok(json!({
            "success": false,
            "error": "未找到可转码的本地文件",
            "requestId": request_id,
        }));
    };
    let key = format!("{}:{}", sid, vid_index);
    {
        let jobs = transcode_jobs().lock().unwrap_or_else(|e| e.into_inner());
        if jobs.contains_key(&key) {
            return Ok(json!({
                "success": true,
                "requestId": request_id,
                "path": out_path.to_string_lossy(),
            }));
        }
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    let holder: Arc<Mutex<Option<std::process::Child>>> = Arc::new(Mutex::new(None));
    transcode_jobs()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(
            key.clone(),
            RunningJob {
                cancelled: cancelled.clone(),
                child: holder.clone(),
            },
        );
    let part_path = compat_dir.join(format!("{}.part", out_name));
    let app_bg = app.clone();
    let sid_bg = sid.clone();
    let req_bg = request_id.clone();
    let out_bg = out_path.clone();
    let part_bg = part_path.clone();
    let cancel_bg = cancelled.clone();
    let holder_bg = holder.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let duration = probe_file_duration(&input_path);
        let mut cmd = std::process::Command::new("ffmpeg");
        cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
            .arg(&input_path)
            .args([
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "23",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-movflags",
                "+faststart",
                "-progress",
                "pipe:1",
                "-nostats",
                "-f",
                "mp4",
            ])
            .arg(&part_bg);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = match cmd
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
        {
            Ok(c) => c,
            Err(_) => {
                transcode_jobs()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&key);
                let _ = app_bg.emit(
                    "transcode-progress",
                    json!({
                        "seriesId": sid_bg,
                        "vidIndex": vid_index,
                        "requestId": req_bg,
                        "percent": 0,
                        "done": false,
                        "error": "无法启动内置 FFmpeg",
                    }),
                );
                return;
            }
        };
        let stdout = child.stdout.take();
        *holder_bg.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
        let progress_handle = stdout.map(|out| {
            let app_p = app_bg.clone();
            let sid_p = sid_bg.clone();
            let req_p = req_bg.clone();
            let cancel_p = cancel_bg.clone();
            std::thread::spawn(move || {
                use std::io::BufRead;
                let reader = std::io::BufReader::new(out);
                let mut last_pct: i64 = -1;
                for line in reader.lines().map_while(Result::ok) {
                    if cancel_p.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Some(v) = line.strip_prefix("out_time_us=") {
                        let secs = v.trim().parse::<f64>().unwrap_or(0.0) / 1_000_000.0;
                        let pct = if duration > 0.0 {
                            ((secs / duration) * 100.0).clamp(0.0, 99.0).floor() as i64
                        } else {
                            0
                        };
                        if pct != last_pct {
                            last_pct = pct;
                            let _ = app_p.emit(
                                "transcode-progress",
                                json!({
                                    "seriesId": sid_p,
                                    "vidIndex": vid_index,
                                    "requestId": req_p,
                                    "percent": pct,
                                }),
                            );
                        }
                    }
                }
            })
        });
        let status = loop {
            let res = {
                let mut guard = holder_bg.lock().unwrap_or_else(|e| e.into_inner());
                match guard.as_mut() {
                    Some(c) => match c.try_wait() {
                        Ok(Some(st)) => Some(Some(st)),
                        Ok(None) => None,
                        Err(_) => Some(None),
                    },
                    None => Some(None),
                }
            };
            if let Some(st) = res {
                break st;
            }
            if cancel_bg.load(Ordering::SeqCst) {
                if let Some(c) = holder_bg
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .as_mut()
                {
                    let _ = c.kill();
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(120));
        };
        if let Some(h) = progress_handle {
            let _ = h.join();
        }
        let was_cancelled = cancel_bg.load(Ordering::SeqCst);
        let ok = !was_cancelled
            && status.map(|s| s.success()).unwrap_or(false)
            && part_bg.is_file()
            && fs::rename(&part_bg, &out_bg).is_ok();
        if !ok {
            let _ = fs::remove_file(&part_bg);
        }
        transcode_jobs()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
        let size = if ok {
            fs::metadata(&out_bg).map(|m| m.len()).unwrap_or(0)
        } else {
            0
        };
        let _ = app_bg.emit(
            "transcode-progress",
            json!({
                "seriesId": sid_bg,
                "vidIndex": vid_index,
                "requestId": req_bg,
                "percent": if ok { 100 } else { 0 },
                "done": ok,
                "cancelled": was_cancelled,
                "path": if ok { json!(out_bg.to_string_lossy()) } else { Value::Null },
                "size": size,
                "error": if ok {
                    Value::Null
                } else if was_cancelled {
                    json!("已取消转码")
                } else {
                    json!("FFmpeg 转码失败，请确认本机 FFmpeg 可用")
                },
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

/// 启动时初始化状态命令相关任务（下载与取源调度由 runtime::init 启动）。
pub fn on_startup(_app: &tauri::AppHandle) {}

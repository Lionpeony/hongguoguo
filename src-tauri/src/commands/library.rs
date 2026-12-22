//! 纯 Rust 本地播放进度与缓存目录统计命令（兼容 playback.json）。

use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::commands::core::NativeState;
use crate::store::JsonStore;

pub struct PlaybackState {
    pub store: JsonStore,
}

impl PlaybackState {
    pub fn open(path: std::path::PathBuf) -> Self {
        Self {
            store: JsonStore::open(path),
        }
    }
}

fn dir_stats(path: &Path) -> (u64, u64) {
    let Ok(entries) = fs::read_dir(path) else {
        return (0, 0);
    };
    let mut total = 0u64;
    let mut count = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
                count = count.saturating_add(1);
            } else if meta.is_dir() {
                let (sub_bytes, sub_count) = dir_stats(&p);
                total = total.saturating_add(sub_bytes);
                count = count.saturating_add(sub_count);
            }
        }
    }
    (total, count)
}

fn dir_size(path: &Path) -> u64 {
    dir_stats(path).0
}

fn clear_dir_contents(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let entries = fs::read_dir(path).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            fs::remove_dir_all(&p).map_err(|e| e.to_string())?;
        } else {
            fs::remove_file(&p).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn cache_usage_json(user_data: &Path) -> Value {
    let (media_bytes, media_count) = dir_stats(&user_data.join("online-cache"));
    let (compat_bytes, compat_count) = dir_stats(&user_data.join("compat-cache"));
    let (http_bytes, _) = dir_stats(&user_data.join("Cache"));
    json!({
        "success": true,
        "media": { "bytes": media_bytes, "count": media_count },
        "compat": { "bytes": compat_bytes, "count": compat_count },
        "http": { "bytes": http_bytes },
        "total": media_bytes.saturating_add(compat_bytes).saturating_add(http_bytes),
    })
}

const COMPAT_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[tauri::command]
pub async fn hg_native_get_cache_usage(state: tauri::State<'_, NativeState>) -> Result<Value, String> {
    let user_data = state.paths.user_data.clone();
    tauri::async_runtime::spawn_blocking(move || cache_usage_json(&user_data))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn hg_native_compat_cache_status(state: tauri::State<'_, NativeState>) -> Result<Value, String> {
    let dir = state.paths.user_data.join("compat-cache");
    let (bytes, files) = tauri::async_runtime::spawn_blocking(move || dir_stats(&dir))
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "success": true,
        "bytes": bytes,
        "files": files,
        "maxBytes": COMPAT_MAX_BYTES,
    }))
}

#[tauri::command]
pub async fn hg_native_online_cache_status(state: tauri::State<'_, NativeState>) -> Result<Value, String> {
    let dir = state.paths.user_data.join("online-cache");
    let (bytes, count) = tauri::async_runtime::spawn_blocking(move || dir_stats(&dir))
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "success": true,
        "count": count,
        "bytes": bytes,
        "items": [],
    }))
}

#[tauri::command]
pub async fn hg_native_clear_compat_cache(state: tauri::State<'_, NativeState>) -> Result<Value, String> {
    let dir = state.paths.user_data.join("compat-cache");
    let res = tauri::async_runtime::spawn_blocking(move || clear_dir_contents(&dir))
        .await
        .map_err(|e| e.to_string())?;
    Ok(match res {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    })
}

#[tauri::command]
pub async fn hg_native_clear_online_cache(state: tauri::State<'_, NativeState>) -> Result<Value, String> {
    let dir = state.paths.user_data.join("online-cache");
    let res = tauri::async_runtime::spawn_blocking(move || clear_dir_contents(&dir))
        .await
        .map_err(|e| e.to_string())?;
    Ok(match res {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    })
}

#[tauri::command]
pub async fn hg_native_clear_cache(
    state: tauri::State<'_, NativeState>,
    category: Option<String>,
) -> Result<Value, String> {
    let which = category.unwrap_or_default();
    if !matches!(which.as_str(), "media" | "compat" | "http" | "all") {
        return Ok(json!({ "success": false, "error": "不支持的缓存类型" }));
    }
    let user_data = state.paths.user_data.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let before = cache_usage_json(&user_data)["total"].as_u64().unwrap_or(0);
        let mut warning = String::new();
        if which == "media" || which == "all" {
            if let Err(err) = clear_dir_contents(&user_data.join("online-cache")) {
                warning = err;
            }
        }
        if which == "compat" || which == "all" {
            if let Err(err) = clear_dir_contents(&user_data.join("compat-cache")) {
                warning = err;
            }
        }
        if which == "http" || which == "all" {
            if let Err(err) = clear_dir_contents(&user_data.join("Cache")) {
                warning = err;
            }
        }
        let mut after = cache_usage_json(&user_data);
        let after_total = after["total"].as_u64().unwrap_or(0);
        if let Some(obj) = after.as_object_mut() {
            obj.insert("freed".to_string(), json!(before.saturating_sub(after_total)));
            obj.insert("success".to_string(), json!(warning.is_empty()));
            if !warning.is_empty() {
                obj.insert("error".to_string(), json!(warning));
            }
        }
        after
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn hg_native_decode_capability(state: tauri::State<'_, NativeState>) -> Value {
    json!({
        "ffmpegEncoder": Value::Null,
        "compatDir": state.paths.user_data.join("compat-cache").to_string_lossy(),
    })
}

#[tauri::command(async)]
pub fn hg_native_get_proxy_status(state: tauri::State<'_, NativeState>) -> Value {
    state.store.reload();
    let settings = state.store.get_section("settings");
    let enabled = settings
        .get("proxy_enabled")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mode = settings
        .get("proxy_mode")
        .and_then(Value::as_str)
        .unwrap_or("direct");
    let host = settings
        .get("proxy_host")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let port = settings
        .get("proxy_port")
        .and_then(|v| v.as_u64().map(|n| n.to_string()).or_else(|| v.as_str().map(|s| s.trim().to_string())))
        .unwrap_or_default();
    let url = if enabled && mode == "custom" && !host.is_empty() {
        let base = if host.contains("://") {
            host.to_string()
        } else {
            format!("http://{}", host)
        };
        if !port.is_empty() && !base.split("://").nth(1).unwrap_or("").contains(':') {
            format!("{}:{}", base.trim_end_matches('/'), port)
        } else {
            base
        }
    } else {
        String::new()
    };
    let effective = enabled && mode != "direct" && !url.is_empty();
    json!({
        "enabled": enabled,
        "mode": if enabled { mode } else { "direct" },
        "url": url,
        "effective": effective,
    })
}

#[tauri::command(async)]
pub fn hg_native_get_playback_position(
    app: tauri::AppHandle,
    state: tauri::State<'_, PlaybackState>,
    key: String,
) -> Value {
    use tauri::Manager;
    let sid = key.trim();
    if let Some(resume) = app
        .state::<crate::commands::account::AccountState>()
        .take_resume_position(sid)
    {
        return resume;
    }
    state.store.reload();
    if let Some(val) = state.store.get_section(sid).as_object() {
        return Value::Object(val.clone());
    }
    let positions = state.store.get_section("positions");
    positions.get(sid).cloned().unwrap_or(Value::Null)
}

fn record_playback_entry(
    previous: Option<&Value>,
    known_total: u64,
    vid_index: i64,
    current_time: f64,
    now_ms: u64,
    metadata: Option<&Value>,
) -> Result<Value, String> {
    if vid_index < 1 || !current_time.is_finite() || current_time < 0.0 {
        return Err("无效的播放进度".to_string());
    }
    let mut obj = previous
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let baseline = obj
        .get("knownTotal")
        .and_then(Value::as_u64)
        .unwrap_or(known_total);
    let max_total = known_total.max(baseline);
    let duration = metadata
        .and_then(|m| m.get("duration"))
        .and_then(Value::as_f64);
    let ended = metadata
        .and_then(|m| m.get("ended"))
        .and_then(Value::as_bool)
        == Some(true);
    let explicitly_completed = metadata
        .and_then(|m| m.get("completed"))
        .and_then(Value::as_bool)
        == Some(true);
    let reached_end = explicitly_completed
        || (ended
            && duration.map_or(false, |d| {
                d.is_finite()
                    && d > 0.0
                    && current_time >= d - (1.0_f64).min(d * 0.01)
                    && current_time <= d + 1.0
            }));
    let completed = reached_end && max_total > 0 && (vid_index as u64) == max_total;
    obj.insert("vid_index".to_string(), json!(vid_index));
    obj.insert("currentTime".to_string(), json!(current_time));
    obj.insert("updatedAt".to_string(), json!(now_ms));
    obj.insert("watched".to_string(), json!(true));
    if completed {
        let prev_done = obj
            .get("completedEpisode")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        obj.insert(
            "completedEpisode".to_string(),
            json!(prev_done.max(vid_index as u64)),
        );
    }
    obj.insert("knownTotal".to_string(), json!(baseline));
    if !obj.contains_key("acknowledgedTotal") {
        obj.insert("acknowledgedTotal".to_string(), json!(baseline));
    }
    Ok(Value::Object(obj))
}

#[tauri::command(async)]
pub fn hg_native_save_playback_position(
    app: tauri::AppHandle,
    native_state: tauri::State<'_, NativeState>,
    state: tauri::State<'_, PlaybackState>,
    series_id: Value,
    vid_index: Value,
    current_time: f64,
    metadata: Option<Value>,
) -> Value {
    let sid = match &series_id {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    };
    if sid.is_empty() {
        return json!({ "success": false, "error": "缺少剧集编号" });
    }
    let ep_index = vid_index
        .as_i64()
        .or_else(|| vid_index.as_f64().map(|f| f as i64))
        .unwrap_or(0);

    // 从缓存的剧集档案读取总集数（data.series.json 可达十几 MB，避免每次保存进度都重新解析）
    let series_path = native_state.paths.user_data.join("data.series.json");
    let series_entry = {
        let series_list = crate::store::load_series_items_cached(&series_path);
        series_list
            .iter()
            .find(|item| {
                item.get("series_id").map(|id| match id {
                    Value::String(s) => s == &sid,
                    Value::Number(n) => n.to_string() == sid,
                    _ => false,
                }) == Some(true)
            })
            .cloned()
    };
    let meta_series = metadata.as_ref().and_then(|m| m.get("series"));
    let target_series = series_entry.as_ref().or(meta_series);
    if target_series.is_none() {
        return json!({ "success": false, "error": "未找到短剧档案" });
    }
    let known_total = target_series
        .map(|s| {
            let t = s.get("total").and_then(Value::as_u64).unwrap_or(0);
            let len = s
                .get("episodes")
                .and_then(Value::as_array)
                .map(|a| a.len() as u64)
                .unwrap_or(0);
            t.max(len)
        })
        .unwrap_or(0);

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    state.store.reload();
    let prev = state.store.get_section(&sid);
    let prev_opt = if prev.is_object() { Some(&prev) } else { None };
    let next = match record_playback_entry(
        prev_opt,
        known_total,
        ep_index,
        current_time,
        now_ms,
        metadata.as_ref(),
    ) {
        Ok(v) => v,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    if let Err(err) = state.store.set_section(&sid, next) {
        return json!({ "success": false, "error": err });
    }
    use tauri::Emitter;
    let _ = app.emit("watch-history-updated", json!({ "seriesId": sid }));

    // 已登录且为官方数字剧号时，按 JS 节流规则后台上传云端进度（忽略失败）。
    let digits_1_30 = |s: &str| !s.is_empty() && s.len() <= 30 && s.bytes().all(|b| b.is_ascii_digit());
    if digits_1_30(&sid) {
        let vid = target_series
            .and_then(|s| s.get("episodes").and_then(Value::as_array))
            .and_then(|eps| {
                eps.iter().find(|e| {
                    e.get("vid_index")
                        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
                        == Some(ep_index)
                })
            })
            .and_then(|ep| ep.get("vid"))
            .map(|v| match v {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                _ => String::new(),
            })
            .unwrap_or_default();
        let ended = metadata
            .as_ref()
            .and_then(|m| m.get("ended"))
            .and_then(Value::as_bool)
            == Some(true);
        if digits_1_30(&vid) {
            use std::sync::{Mutex, OnceLock};
            static LAST_SYNC: OnceLock<Mutex<std::collections::HashMap<String, (String, u64)>>> = OnceLock::new();
            let map = LAST_SYNC.get_or_init(|| Mutex::new(std::collections::HashMap::new()));
            let should_sync = {
                let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
                let last = guard.get(&sid).cloned();
                let due = ended
                    || match &last {
                        None => true,
                        Some((last_vid, at)) => *last_vid != vid || now_ms.saturating_sub(*at) >= 15_000,
                    };
                if due {
                    guard.insert(sid.clone(), (vid.clone(), now_ms));
                }
                due
            };
            if should_sync {
                let episode_count = target_series
                    .and_then(|s| s.get("episodes").and_then(Value::as_array))
                    .map(|a| a.len() as u64)
                    .unwrap_or(0);
                let duration = metadata
                    .as_ref()
                    .and_then(|m| m.get("duration"))
                    .and_then(Value::as_f64)
                    .filter(|d| d.is_finite())
                    .unwrap_or(0.0);
                let upload_payload = json!({
                    "seriesId": sid,
                    "vid": vid,
                    "vidIndex": ep_index,
                    "currentTime": current_time,
                    "duration": duration,
                    "episodeCount": episode_count,
                });
                use tauri::Manager;
                let shared = app
                    .state::<crate::commands::account::AccountState>()
                    .service
                    .clone();
                let app_bg = app.clone();
                tauri::async_runtime::spawn(async move {
                    let mut svc = shared.lock().await;
                    let _ = svc.upload_progress(&app_bg, &upload_payload).await;
                });
            }
        }
    }
    json!({ "success": true })
}

#[tauri::command(async)]
pub fn hg_native_acknowledge_watch_updates(
    app: tauri::AppHandle,
    state: tauri::State<'_, PlaybackState>,
    series_id: Value,
    snapshot: Option<Value>,
) -> Value {
    let sid = match &series_id {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    };
    state.store.reload();
    let existing = state.store.get_section(&sid);
    if existing.is_object() {
        let updated = acknowledge_watch_record(&existing, snapshot.as_ref());
        if let Err(err) = state.store.set_section(&sid, updated) {
            return json!({ "success": false, "error": err });
        }
    }
    use tauri::Emitter;
    let _ = app.emit("watch-history-updated", json!({}));
    json!({ "success": true })
}

fn acknowledge_watch_record(record: &Value, snapshot: Option<&Value>) -> Value {
    let mut obj = record.as_object().cloned().unwrap_or_default();
    let known_total = obj
        .get("knownTotal")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let visible_total = match snapshot {
        Some(snap) => snap.get("total").and_then(Value::as_f64).unwrap_or(0.0),
        None => known_total,
    };
    let prev_ack = obj
        .get("acknowledgedTotal")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let ack_total = prev_ack.max(known_total.min(visible_total));
    let unread = (known_total - ack_total).max(0.0);

    let known_ids: Vec<String> = obj
        .get("sequels")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    item.get("series_id")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .collect()
        })
        .unwrap_or_default();

    let visible_ids: Vec<String> = match snapshot {
        Some(snap) => snap
            .get("sequelIds")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default(),
        None => known_ids.clone(),
    };

    let mut seen: Vec<String> = obj
        .get("seenSequelIds")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    for id in visible_ids {
        if known_ids.contains(&id) && !seen.contains(&id) {
            seen.push(id);
        }
    }

    obj.insert("acknowledgedTotal".to_string(), json!(ack_total));
    obj.insert("unreadEpisodes".to_string(), json!(unread));
    obj.insert("seenSequelIds".to_string(), json!(seen));
    Value::Object(obj)
}

#[tauri::command(async)]
pub fn hg_native_cache_disk_stats(state: tauri::State<'_, NativeState>) -> Value {
    let user_data = &state.paths.user_data;
    let online_cache = dir_size(&user_data.join("online-cache"));
    let compat_cache = dir_size(&user_data.join("compat-cache"));
    let app_cache = dir_size(&user_data.join("Cache"));
    let total = online_cache + compat_cache + app_cache;
    json!({
        "onlineCacheBytes": online_cache,
        "compatCacheBytes": compat_cache,
        "appCacheBytes": app_cache,
        "totalBytes": total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acknowledges_watch_updates_with_snapshot() {
        let rec = json!({
            "knownTotal": 20,
            "acknowledgedTotal": 10,
            "unreadEpisodes": 10,
            "sequels": [{ "series_id": "s2" }, { "series_id": "s3" }],
            "seenSequelIds": ["s2"]
        });
        let snap = json!({ "total": 15, "sequelIds": ["s3", "unknown"] });
        let out = acknowledge_watch_record(&rec, Some(&snap));
        assert_eq!(out["acknowledgedTotal"], json!(15.0));
        assert_eq!(out["unreadEpisodes"], json!(5.0));
        assert_eq!(out["seenSequelIds"], json!(["s2", "s3"]));
    }

    #[test]
    fn records_playback_and_marks_completed() {
        let meta = json!({ "ended": true, "duration": 100.0 });
        let out = record_playback_entry(None, 20, 20, 99.5, 12345, Some(&meta)).unwrap();
        assert_eq!(out["watched"], json!(true));
        assert_eq!(out["completedEpisode"], json!(20));
        assert_eq!(out["knownTotal"], json!(20));
        assert_eq!(out["acknowledgedTotal"], json!(20));
        assert!(record_playback_entry(None, 20, 0, 10.0, 1, None).is_err());
    }
}

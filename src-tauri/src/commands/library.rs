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
pub fn hg_native_get_cache_usage(state: tauri::State<'_, NativeState>) -> Value {
    cache_usage_json(&state.paths.user_data)
}

#[tauri::command]
pub fn hg_native_compat_cache_status(state: tauri::State<'_, NativeState>) -> Value {
    let (bytes, files) = dir_stats(&state.paths.user_data.join("compat-cache"));
    json!({
        "success": true,
        "bytes": bytes,
        "files": files,
        "maxBytes": COMPAT_MAX_BYTES,
    })
}

#[tauri::command]
pub fn hg_native_online_cache_status(state: tauri::State<'_, NativeState>) -> Value {
    let (bytes, count) = dir_stats(&state.paths.user_data.join("online-cache"));
    json!({
        "success": true,
        "count": count,
        "bytes": bytes,
        "items": [],
    })
}

#[tauri::command]
pub fn hg_native_clear_compat_cache(state: tauri::State<'_, NativeState>) -> Value {
    match clear_dir_contents(&state.paths.user_data.join("compat-cache")) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_clear_online_cache(state: tauri::State<'_, NativeState>) -> Value {
    match clear_dir_contents(&state.paths.user_data.join("online-cache")) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_clear_cache(
    state: tauri::State<'_, NativeState>,
    category: Option<String>,
) -> Value {
    let which = category.unwrap_or_default();
    if !matches!(which.as_str(), "media" | "compat" | "http" | "all") {
        return json!({ "success": false, "error": "不支持的缓存类型" });
    }
    let user_data = &state.paths.user_data;
    let before = cache_usage_json(user_data)["total"].as_u64().unwrap_or(0);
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
    let mut after = cache_usage_json(user_data);
    let after_total = after["total"].as_u64().unwrap_or(0);
    if let Some(obj) = after.as_object_mut() {
        obj.insert("freed".to_string(), json!(before.saturating_sub(after_total)));
        obj.insert("success".to_string(), json!(warning.is_empty()));
        if !warning.is_empty() {
            obj.insert("error".to_string(), json!(warning));
        }
    }
    after
}

#[tauri::command]
pub fn hg_native_decode_capability(state: tauri::State<'_, NativeState>) -> Value {
    json!({
        "ffmpegEncoder": Value::Null,
        "compatDir": state.paths.user_data.join("compat-cache").to_string_lossy(),
    })
}

#[tauri::command]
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

#[tauri::command]
pub fn hg_native_get_playback_position(
    state: tauri::State<'_, PlaybackState>,
    key: String,
) -> Value {
    state.store.reload();
    let sid = key.trim();
    if let Some(val) = state.store.get_section(sid).as_object() {
        return Value::Object(val.clone());
    }
    let positions = state.store.get_section("positions");
    positions.get(sid).cloned().unwrap_or(Value::Null)
}

#[tauri::command]
pub fn hg_native_save_playback_position(
    state: tauri::State<'_, PlaybackState>,
    key: String,
    time: f64,
    duration: Option<f64>,
    episode_id: Option<String>,
) -> Result<Value, String> {
    if key.trim().is_empty() {
        return Err("INVALID_KEY".to_string());
    }
    let mut positions = state.store.get_section("positions");
    if !positions.is_object() {
        positions = json!({});
    }
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if let Some(map) = positions.as_object_mut() {
        map.insert(
            key.clone(),
            json!({
                "time": if time.is_finite() && time >= 0.0 { time } else { 0.0 },
                "duration": duration.filter(|d| d.is_finite() && *d >= 0.0).unwrap_or(0.0),
                "episodeId": episode_id.unwrap_or_default(),
                "updatedAt": now_ms,
            }),
        );
    }
    state.store.set_section("positions", positions)?;
    Ok(json!({ "success": true, "key": key }))
}

#[tauri::command]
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

#[tauri::command]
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
}

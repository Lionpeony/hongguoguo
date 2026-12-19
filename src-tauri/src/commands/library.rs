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

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(dir_size(&p));
            }
        }
    }
    total
}

#[tauri::command]
pub fn hg_native_get_playback_position(
    state: tauri::State<'_, PlaybackState>,
    key: String,
) -> Value {
    let positions = state.store.get_section("positions");
    positions.get(&key).cloned().unwrap_or(Value::Null)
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

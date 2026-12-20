//! 纯 Rust 偏好设置、口味标签、不喜欢剧集与播放源顺序命令（兼容 data.json settings 字段）。

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::commands::core::NativeState;

const SOURCE_IDS: &[&str] = &["app_race", "app", "web", "openhongguo", "sdk"];
const LEGACY_DEFAULT_ORDER: &[&str] = &["openhongguo", "sdk", "app", "web"];

fn normalize_source_order(input: Option<&Value>) -> Vec<String> {
    let mut order: Vec<String> = Vec::new();
    if let Some(arr) = input.and_then(Value::as_array) {
        let requested: Vec<String> = arr
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();
        let is_legacy = requested.len() == LEGACY_DEFAULT_ORDER.len()
            && requested
                .iter()
                .zip(LEGACY_DEFAULT_ORDER.iter())
                .all(|(a, b)| a == b);
        if !is_legacy {
            for id in requested {
                if SOURCE_IDS.contains(&id.as_str()) && !order.contains(&id) {
                    order.push(id);
                }
            }
        }
    }
    for &id in SOURCE_IDS {
        if !order.iter().any(|existing| existing == id) {
            order.push(id.to_string());
        }
    }
    order
}

fn normalize_taste_tag_list(input: Option<&Value>) -> Vec<String> {
    let raw_items: Vec<String> = match input {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect(),
        Some(Value::String(s)) => s
            .split(|c: char| matches!(c, ',' | '，' | '、' | '\n' | '\r'))
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in raw_items {
        let tag = raw.trim();
        if tag.is_empty() || tag.chars().count() > 24 {
            continue;
        }
        let key = tag.to_ascii_lowercase();
        if !seen.insert(key) {
            continue;
        }
        out.push(tag.to_string());
        if out.len() >= 30 {
            break;
        }
    }
    out
}

fn current_settings_obj(state: &NativeState) -> Value {
    state.store.reload();
    let s = state.store.get_section("settings");
    if s.is_object() {
        s
    } else {
        json!({})
    }
}

#[tauri::command]
pub fn hg_native_get_settings(state: tauri::State<'_, NativeState>) -> Value {
    let mut settings = current_settings_obj(&state);
    if let Some(obj) = settings.as_object_mut() {
        let has_cipher = obj
            .get("proxy_password_ciphertext")
            .and_then(Value::as_str)
            .map_or(false, |s| !s.is_empty());
        let has_plain = obj
            .get("proxy_password")
            .and_then(Value::as_str)
            .map_or(false, |s| !s.is_empty());
        let prev_set = obj
            .get("proxy_password_set")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        obj.insert("proxy_password_set".to_string(), json!(prev_set || has_plain || has_cipher));
        obj.remove("proxy_password");
        obj.remove("proxy_password_ciphertext");
    }
    settings
}

#[tauri::command]
pub fn hg_native_get_playback_source_order(state: tauri::State<'_, NativeState>) -> Value {
    let settings = current_settings_obj(&state);
    let order = normalize_source_order(settings.get("playback_source_order"));
    json!({
        "success": true,
        "order": order,
        "availability": { "sdk": false },
    })
}

#[tauri::command]
pub fn hg_native_set_playback_source_order(
    state: tauri::State<'_, NativeState>,
    value: Option<Value>,
) -> Value {
    let order = normalize_source_order(value.as_ref());
    let mut settings = current_settings_obj(&state);
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("playback_source_order".to_string(), json!(order));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({
            "success": true,
            "order": order,
            "availability": { "sdk": false },
        }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_dislike_series(
    state: tauri::State<'_, NativeState>,
    series_id: String,
    disliked: Option<bool>,
) -> Value {
    let sid = series_id.trim();
    if !(4..=30).contains(&sid.len()) || !sid.bytes().all(|b| b.is_ascii_digit()) {
        return json!({ "success": false, "error": "剧集编号无效" });
    }
    let want_dislike = disliked.unwrap_or(true);
    let mut settings = current_settings_obj(&state);
    let existing: Vec<String> = settings
        .get("disliked_series_ids")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    v.as_str()
                        .map(str::to_string)
                        .or_else(|| v.as_u64().map(|n| n.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut next: Vec<String> = Vec::new();
    if want_dislike {
        next.push(sid.to_string());
        for item in existing {
            if item != sid && !next.contains(&item) {
                next.push(item);
                if next.len() >= 300 {
                    break;
                }
            }
        }
    } else {
        for item in existing {
            if item != sid {
                next.push(item);
            }
        }
    }
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("disliked_series_ids".to_string(), json!(next));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({ "success": true, "disliked_series_ids": next }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_save_taste_preferences(
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Value {
    let obj_in = payload.as_ref().and_then(Value::as_object);
    let next_prefer = normalize_taste_tag_list(obj_in.and_then(|o| o.get("preferTags")));
    let next_block = normalize_taste_tag_list(obj_in.and_then(|o| o.get("blockTags")));
    let mut settings = current_settings_obj(&state);
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("taste_prefer_tags".to_string(), json!(next_prefer));
        obj.insert("taste_block_tags".to_string(), json!(next_block));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({
            "success": true,
            "taste_prefer_tags": next_prefer,
            "taste_block_tags": next_block,
        }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_get_custom_sources(state: tauri::State<'_, NativeState>) -> Value {
    let settings = current_settings_obj(&state);
    let sources = settings
        .get("custom_sources")
        .filter(|v| v.is_array())
        .cloned()
        .unwrap_or_else(|| json!([]));
    json!({
        "success": true,
        "sources": sources,
    })
}

#[tauri::command]
pub fn hg_native_get_boss_key_state(state: tauri::State<'_, NativeState>) -> Value {
    let settings = current_settings_obj(&state);
    let bk = settings.get("boss_key");
    let enabled = bk
        .and_then(|b| b.get("enabled"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let accelerator = bk
        .and_then(|b| b.get("accelerator"))
        .and_then(Value::as_str)
        .unwrap_or("CommandOrControl+Shift+H");
    json!({
        "enabled": enabled,
        "accelerator": accelerator,
        "registered": false,
        "error": "",
        "hidden": false,
    })
}

#[tauri::command]
pub fn hg_native_set_mouse_passthrough_key(
    state: tauri::State<'_, NativeState>,
    key: Option<String>,
) -> Value {
    let trimmed = key.unwrap_or_default().trim().to_string();
    let mut settings = current_settings_obj(&state);
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("mouse_passthrough_key".to_string(), json!(trimmed));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({
            "success": true,
            "key": trimmed,
            "shortcutRegistered": false,
        }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

const BUILTIN_SOURCES: &[(&str, &str)] = &[
    ("hongguo", "红果"),
    ("xifan", "西饭"),
    ("hema", "河马"),
    ("reelshort", "ReelShort（海外）"),
    ("dramabox", "DramaBox（海外）"),
];

#[tauri::command]
pub fn hg_native_get_media_sources(state: tauri::State<'_, NativeState>) -> Value {
    let settings = current_settings_obj(&state);
    let builtin = settings.get("builtin_sources");
    let mut out: Vec<Value> = Vec::new();
    for &(id, label) in BUILTIN_SOURCES {
        let enabled = id == "hongguo"
            || builtin
                .and_then(|b| b.get(id))
                .and_then(Value::as_bool)
                == Some(true);
        if enabled {
            out.push(json!({ "id": id, "label": label }));
        }
    }
    if let Some(arr) = settings.get("custom_sources").and_then(Value::as_array) {
        for source in arr {
            if source.get("enabled").and_then(Value::as_bool) == Some(true) {
                if let (Some(id), Some(name)) = (
                    source.get("id").and_then(Value::as_str),
                    source.get("name").and_then(Value::as_str),
                ) {
                    out.push(json!({
                        "id": format!("custom:{}", id),
                        "label": name,
                        "custom": true,
                    }));
                }
            }
        }
    }
    json!({ "success": true, "sources": out })
}

#[tauri::command]
pub fn hg_native_set_builtin_source_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    id: String,
    enabled: bool,
) -> Value {
    if id == "hongguo" {
        return json!({ "success": false, "error": "红果来源固定开启，不能关闭" });
    }
    if !matches!(id.as_str(), "xifan" | "hema" | "reelshort" | "dramabox") {
        return json!({ "success": false, "error": "来源开关无效" });
    }
    let mut settings = current_settings_obj(&state);
    if let Some(obj) = settings.as_object_mut() {
        let entry = obj
            .entry("builtin_sources".to_string())
            .or_insert_with(|| json!({}));
        if !entry.is_object() {
            *entry = json!({});
        }
        if let Some(b_obj) = entry.as_object_mut() {
            b_obj.insert(id, json!(enabled));
        }
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => {
            use tauri::Emitter;
            let _ = app.emit("media-sources-changed", json!({}));
            json!({ "success": true })
        }
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_delete_custom_source(
    state: tauri::State<'_, NativeState>,
    id: String,
) -> Value {
    let mut settings = current_settings_obj(&state);
    let existing = settings
        .get("custom_sources")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if !existing
        .iter()
        .any(|s| s.get("id").and_then(Value::as_str) == Some(id.as_str()))
    {
        return json!({ "success": false, "error": "播放源不存在" });
    }
    let filtered: Vec<Value> = existing
        .into_iter()
        .filter(|s| s.get("id").and_then(Value::as_str) != Some(id.as_str()))
        .collect();
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("custom_sources".to_string(), json!(filtered));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub fn hg_native_set_interface_language(
    state: tauri::State<'_, NativeState>,
    language: String,
) -> Value {
    if language != "zh-CN" && language != "en" {
        return json!({ "success": false, "error": "Unsupported interface language" });
    }
    let mut settings = current_settings_obj(&state);
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("ui_language".to_string(), json!(language));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_source_order_and_legacy_default() {
        let legacy = json!(["openhongguo", "sdk", "app", "web"]);
        assert_eq!(
            normalize_source_order(Some(&legacy)),
            vec!["app_race", "app", "web", "openhongguo", "sdk"]
        );
        let custom = json!(["sdk", "invalid", "sdk", "app"]);
        assert_eq!(
            normalize_source_order(Some(&custom)),
            vec!["sdk", "app", "app_race", "web", "openhongguo"]
        );
    }

    #[test]
    fn normalizes_taste_tags_dedup_and_trim() {
        let input = json!("甜宠，逆袭, 甜宠\n战神");
        assert_eq!(
            normalize_taste_tag_list(Some(&input)),
            vec!["甜宠", "逆袭", "战神"]
        );
    }
}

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

const EDITABLE_SETTINGS_KEYS: &[&str] = &[
    "root",
    "name_format",
    "max_concurrent",
    "download_quality",
    "download_metadata",
    "export_text",
    "auto_delete_watched",
    "compat_mode",
    "background_compat_transcode",
    "lights_off_mode",
    "tray_enabled",
    "mouse_passthrough_key",
    "taste_prefer_tags",
    "taste_block_tags",
    "disliked_series_ids",
    "fast_conversion",
    "cache_next_episode",
    "playback_source_order",
    "picture_in_picture_mode",
    "stealth_wake_region",
    "show_danmaku_controls",
    "app_updates_enabled",
    "watch_updates_enabled",
    "watch_sequels_enabled",
    "watch_notifications_enabled",
    "search_app_enabled",
    "proxy_enabled",
    "proxy_mode",
    "proxy_host",
    "proxy_port",
    "proxy_username",
];

fn normalize_download_quality(value: Option<&Value>) -> &'static str {
    match value.and_then(Value::as_str).map(str::trim) {
        Some("1080p") | Some("1080P") => "1080p",
        Some("720p") | Some("720P") => "720p",
        Some("540p") | Some("540P") => "540p",
        Some("360p") | Some("360P") => "360p",
        _ => "best",
    }
}

fn apply_editable_settings(current: &Value, incoming: Option<&Value>) -> Result<Value, String> {
    let mut merged = current.as_object().cloned().unwrap_or_default();
    let src = incoming.and_then(Value::as_object);
    if let Some(source) = src {
        if let Some(fc) = source.get("fast_conversion") {
            if !fc.is_boolean() {
                return Err("显卡加速设置必须为开关值".to_string());
            }
        }
        if let Some(pip) = source.get("picture_in_picture_mode") {
            if !matches!(pip.as_str(), Some("native") | Some("custom")) {
                return Err("不支持的画中画小窗模式".to_string());
            }
        }
        for &key in EDITABLE_SETTINGS_KEYS {
            if let Some(val) = source.get(key) {
                merged.insert(key.to_string(), val.clone());
            }
        }
        if let Some(exp) = source.get("export_text") {
            merged.insert(
                "export_text".to_string(),
                json!({
                    "danmaku": exp.get("danmaku").and_then(Value::as_bool) == Some(true),
                    "comments": exp.get("comments").and_then(Value::as_bool) == Some(true),
                    "reviews": exp.get("reviews").and_then(Value::as_bool) == Some(true),
                }),
            );
        }
        if let Some(order) = source.get("playback_source_order") {
            merged.insert(
                "playback_source_order".to_string(),
                json!(normalize_source_order(Some(order))),
            );
        }
        if source.get("clear_proxy_password").and_then(Value::as_bool) == Some(true) {
            merged.insert("proxy_password".to_string(), json!(""));
            merged.insert("proxy_password_set".to_string(), json!(false));
            merged.remove("proxy_password_ciphertext");
        } else if let Some(pw) = source.get("proxy_password").and_then(Value::as_str) {
            if !pw.is_empty() {
                merged.insert("proxy_password".to_string(), json!(pw));
                merged.insert("proxy_password_set".to_string(), json!(true));
            }
        }
    }
    let dq = normalize_download_quality(merged.get("download_quality"));
    merged.insert("download_quality".to_string(), json!(dq));
    Ok(Value::Object(merged))
}

#[tauri::command]
pub fn hg_native_save_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    settings: Option<Value>,
) -> Value {
    let current = current_settings_obj(&state);
    let was_checking = current.get("app_updates_enabled").and_then(Value::as_bool) != Some(false);
    let next = match apply_editable_settings(&current, settings.as_ref()) {
        Ok(v) => v,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let now_checking = next.get("app_updates_enabled").and_then(Value::as_bool) != Some(false);
    match state.store.set_section("settings", next) {
        Ok(()) => {
            if was_checking != now_checking {
                use tauri::Emitter;
                let _ = app.emit("app-update-preference", json!(now_checking));
            }
            json!({ "success": true })
        }
        Err(err) => json!({ "success": false, "error": err }),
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

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        if ch == '<' {
            in_tag = true;
            continue;
        }
        if ch == '>' {
            in_tag = false;
            continue;
        }
        if !in_tag {
            out.push(ch);
        }
    }
    out.trim().to_string()
}

fn is_uuid(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    for (i, &b) in bytes.iter().enumerate() {
        if i == 8 || i == 13 || i == 18 || i == 23 {
            if b != b'-' {
                return false;
            }
        } else if !b.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

fn generate_uuid_v4() -> String {
    use sha2::{Digest, Sha256};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let mut hasher = Sha256::new();
    hasher.update(nanos.to_le_bytes());
    hasher.update(seq.to_le_bytes());
    hasher.update(pid.to_le_bytes());
    let hash = hasher.finalize();
    let mut b = [0u8; 16];
    b.copy_from_slice(&hash[..16]);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

fn is_public_host(host: &str) -> bool {
    let h = host.trim().trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    if h.is_empty() || h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local") {
        return false;
    }
    if let Ok(ip) = h.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                !(v4.is_private()
                    || v4.is_loopback()
                    || v4.is_link_local()
                    || v4.is_broadcast()
                    || v4.is_unspecified()
                    || v4.is_multicast()
                    || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1])))
            }
            std::net::IpAddr::V6(v6) => {
                !(v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || v6.is_unique_local() || v6.is_unicast_link_local())
            }
        };
    }
    true
}

fn validate_custom_source(draft: Option<&Value>) -> Result<Value, String> {
    let obj = draft
        .and_then(Value::as_object)
        .ok_or_else(|| "自定义源配置无效".to_string())?;
    let name = strip_html_tags(obj.get("name").and_then(Value::as_str).unwrap_or(""));
    if name.is_empty() || name.chars().count() > 80 {
        return Err("来源名称需为 1 至 80 个字符".to_string());
    }
    let id_opt = match obj.get("id") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let s = v.as_str().unwrap_or("");
            if !is_uuid(s) {
                return Err("自定义源编号无效".to_string());
            }
            Some(s.to_ascii_lowercase())
        }
    };
    let raw_url = obj
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| "接口需为不含账号密码的公网 HTTP 或 HTTPS 地址".to_string())?;
    if raw_url.len() > 4096 {
        return Err("接口需为不含账号密码的公网 HTTP 或 HTTPS 地址".to_string());
    }
    let mut parsed = tauri::Url::parse(raw_url)
        .map_err(|_| "接口需为不含账号密码的公网 HTTP 或 HTTPS 地址".to_string())?;
    let scheme = parsed.scheme();
    if (scheme != "http" && scheme != "https")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || !parsed.host_str().map_or(false, is_public_host)
    {
        return Err("接口需为不含账号密码的公网 HTTP 或 HTTPS 地址".to_string());
    }
    if parsed.path() == "/" {
        parsed.set_path("/api.php/provide/vod/");
    }
    parsed.set_fragment(None);
    let enabled = obj.get("enabled").and_then(Value::as_bool) != Some(false);
    let mut out = json!({
        "name": name,
        "url": parsed.as_str(),
        "enabled": enabled,
    });
    if let Some(id) = id_opt {
        out["id"] = json!(id);
    }
    Ok(out)
}

#[tauri::command]
pub fn hg_native_save_custom_source(
    state: tauri::State<'_, NativeState>,
    draft: Option<Value>,
) -> Value {
    let mut source = match validate_custom_source(draft.as_ref()) {
        Ok(s) => s,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let mut settings = current_settings_obj(&state);
    let existing = settings
        .get("custom_sources")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if let Some(id) = source.get("id").and_then(Value::as_str) {
        if !existing
            .iter()
            .any(|item| item.get("id").and_then(Value::as_str) == Some(id))
        {
            return json!({ "success": false, "error": "播放源不存在" });
        }
    } else {
        source["id"] = json!(generate_uuid_v4());
    }
    let sid = source
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let exists = existing
        .iter()
        .any(|item| item.get("id").and_then(Value::as_str) == Some(sid.as_str()));
    let next: Vec<Value> = if exists {
        existing
            .into_iter()
            .map(|item| {
                if item.get("id").and_then(Value::as_str) == Some(sid.as_str()) {
                    source.clone()
                } else {
                    item
                }
            })
            .collect()
    } else {
        let mut arr = existing;
        arr.push(source.clone());
        arr
    };
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("custom_sources".to_string(), json!(next));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({ "success": true, "source": source }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

#[tauri::command]
pub async fn hg_native_test_custom_source(draft: Option<Value>) -> Value {
    let source = match validate_custom_source(draft.as_ref()) {
        Ok(s) => s,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let raw_url = source.get("url").and_then(Value::as_str).unwrap_or("");
    let Ok(mut url) = tauri::Url::parse(raw_url) else {
        return json!({ "success": false, "error": "自定义源配置无效" });
    };
    // 清理并附加苹果 CMS 标准探测参数
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| !matches!(k.as_ref(), "ac" | "pg" | "t" | "wd" | "ids" | "at"))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    {
        let mut qp = url.query_pairs_mut();
        qp.clear();
        for (k, v) in kept {
            qp.append_pair(&k, &v);
        }
        qp.append_pair("ac", "detail");
        qp.append_pair("at", "json");
        qp.append_pair("pg", "1");
    }
    let client = match reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Mozilla/5.0")
        .build()
    {
        Ok(c) => c,
        Err(_) => return json!({ "success": false, "error": "自定义源请求失败，请检查公网接口与网络" }),
    };
    let resp = match client.get(url.as_str()).header("Accept", "application/json").send().await {
        Ok(r) => r,
        Err(e) => {
            let msg = if e.is_timeout() {
                "自定义源请求已取消或超时，请重试"
            } else {
                "自定义源请求失败，请检查公网接口与网络"
            };
            return json!({ "success": false, "error": msg });
        }
    };
    let bytes = match resp.bytes().await {
        Ok(b) if b.len() <= 8 * 1024 * 1024 => b,
        _ => return json!({ "success": false, "error": "自定义源未返回有效 JSON" }),
    };
    let Ok(data) = serde_json::from_slice::<Value>(&bytes) else {
        return json!({ "success": false, "error": "自定义源未返回有效 JSON" });
    };
    let code_ok = data
        .get("code")
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
        == Some(1);
    let Some(list) = data.get("list").and_then(Value::as_array) else {
        return json!({ "success": false, "error": "自定义源返回的苹果 CMS 数据无效" });
    };
    if !code_ok || list.len() > 500 {
        return json!({ "success": false, "error": "自定义源返回的苹果 CMS 数据无效" });
    }
    let genres: Vec<Value> = data
        .get("class")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(500)
                .filter_map(|item| {
                    let tid = item
                        .get("type_id")
                        .and_then(|v| {
                            v.as_str()
                                .map(str::to_string)
                                .or_else(|| v.as_u64().map(|n| n.to_string()))
                        })
                        .unwrap_or_default();
                    let label = strip_html_tags(
                        item.get("type_name").and_then(Value::as_str).unwrap_or(""),
                    );
                    if tid.is_empty()
                        || tid.len() > 30
                        || !tid.bytes().all(|b| b.is_ascii_digit())
                        || label.is_empty()
                    {
                        return None;
                    }
                    Some(json!({ "slug": tid, "label": label }))
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "success": true,
        "count": list.len(),
        "genres": genres,
    })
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

fn normalize_boss_key(value: Option<&Value>) -> Result<(bool, String), String> {
    let obj = value
        .and_then(Value::as_object)
        .ok_or_else(|| "老板键设置无效".to_string())?;
    let enabled = obj
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| "老板键设置无效".to_string())?;
    let acc = obj
        .get("accelerator")
        .and_then(Value::as_str)
        .ok_or_else(|| "老板键设置无效".to_string())?;
    if acc.len() > 80 {
        return Err("老板键设置无效".to_string());
    }
    let mut parts: Vec<String> = acc.split('+').map(|p| p.trim().to_string()).collect();
    let raw_key = parts.pop().unwrap_or_default().to_ascii_uppercase();
    let is_single_alnum = raw_key.len() == 1
        && raw_key
            .bytes()
            .next()
            .map_or(false, |b| b.is_ascii_uppercase() || b.is_ascii_digit());
    let is_fn_key = raw_key
        .strip_prefix('F')
        .and_then(|s| s.parse::<u32>().ok())
        .map_or(false, |n| (1..=12).contains(&n) && raw_key == format!("F{}", n));
    let is_space = raw_key == "SPACE";
    if !(is_single_alnum || is_fn_key || is_space) {
        return Err("请使用 Ctrl、Cmd 或 Alt 组合键，或 F1–F12；不能使用普通单键".to_string());
    }
    let mut modifiers: Vec<&'static str> = Vec::new();
    for part in parts {
        let mapped = match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => "Control",
            "cmd" | "command" | "meta" => "Command",
            "commandorcontrol" | "cmdorctrl" => {
                if cfg!(target_os = "macos") {
                    "Command"
                } else {
                    "Control"
                }
            }
            "alt" | "option" => "Alt",
            "shift" => "Shift",
            _ => {
                return Err(
                    "请使用 Ctrl、Cmd 或 Alt 组合键，或 F1–F12；不能使用普通单键".to_string(),
                )
            }
        };
        if modifiers.contains(&mapped) {
            return Err("请使用 Ctrl、Cmd 或 Alt 组合键，或 F1–F12；不能使用普通单键".to_string());
        }
        modifiers.push(mapped);
    }
    let has_non_shift = modifiers.iter().any(|m| *m != "Shift");
    if !is_fn_key && !has_non_shift {
        return Err("请使用 Ctrl、Cmd 或 Alt 组合键，或 F1–F12；不能使用普通单键".to_string());
    }
    let rank = |m: &str| match m {
        "Control" => 0,
        "Command" => 1,
        "Alt" => 2,
        "Shift" => 3,
        _ => 9,
    };
    modifiers.sort_by_key(|m| rank(m));
    let final_key = if is_space {
        "Space".to_string()
    } else {
        raw_key
    };
    let mut joined: Vec<String> = modifiers.into_iter().map(str::to_string).collect();
    joined.push(final_key);
    Ok((enabled, joined.join("+")))
}

#[tauri::command]
pub fn hg_native_set_boss_key(
    state: tauri::State<'_, NativeState>,
    value: Option<Value>,
) -> Value {
    let (enabled, accelerator) = match normalize_boss_key(value.as_ref()) {
        Ok(v) => v,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    let mut settings = current_settings_obj(&state);
    if enabled {
        let pt_key = settings
            .get("mouse_passthrough_key")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if !pt_key.is_empty() {
            let draft = json!({ "enabled": true, "accelerator": pt_key });
            if let Ok((_, norm_pt)) = normalize_boss_key(Some(&draft)) {
                if norm_pt == accelerator {
                    return json!({
                        "success": false,
                        "error": "该快捷键与鼠标穿透快捷键冲突，请换一组按键",
                    });
                }
            }
        }
    }
    if let Some(obj) = settings.as_object_mut() {
        obj.insert(
            "boss_key".to_string(),
            json!({ "enabled": enabled, "accelerator": accelerator }),
        );
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => json!({
            "success": true,
            "enabled": enabled,
            "accelerator": accelerator,
            "registered": false,
            "error": "",
            "hidden": false,
        }),
        Err(err) => json!({ "success": false, "error": err }),
    }
}

fn get_window_scale(value: Option<&Value>) -> f64 {
    match value.and_then(Value::as_f64) {
        Some(v) if v.is_finite() => v.clamp(0.5, 2.0),
        _ => 1.0,
    }
}

fn next_window_zoom(current: f64, direction: &str) -> Result<f64, String> {
    match direction {
        "reset" => Ok(1.0),
        "in" => Ok((((current + 0.1) * 10.0).round() / 10.0).clamp(0.5, 2.0)),
        "out" => Ok((((current - 0.1) * 10.0).round() / 10.0).clamp(0.5, 2.0)),
        _ => Err("Invalid zoom direction".to_string()),
    }
}

#[tauri::command]
pub fn hg_native_change_window_zoom(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    direction: String,
) -> Value {
    let mut settings = current_settings_obj(&state);
    let current = get_window_scale(settings.get("ui_zoom"));
    let next = match next_window_zoom(current, direction.trim()) {
        Ok(v) => v,
        Err(err) => return json!({ "success": false, "error": err }),
    };
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("ui_zoom".to_string(), json!(next));
    }
    match state.store.set_section("settings", settings) {
        Ok(()) => {
            use tauri::Emitter;
            let _ = app.emit("interface-zoom-changed", json!(next));
            json!({ "success": true, "zoom": next })
        }
        Err(_) => {
            let error = "界面大小保存失败，请检查磁盘空间或目录权限后重试。";
            use tauri::Emitter;
            let _ = app.emit("storage-error", json!({ "error": error }));
            json!({ "success": false, "error": error })
        }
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

    #[test]
    fn normalizes_boss_key_and_rejects_invalid() {
        let ok = json!({ "enabled": true, "accelerator": "shift+ctrl+h" });
        assert_eq!(
            normalize_boss_key(Some(&ok)).unwrap(),
            (true, "Control+Shift+H".to_string())
        );
        let fn_key = json!({ "enabled": false, "accelerator": "f9" });
        assert_eq!(
            normalize_boss_key(Some(&fn_key)).unwrap(),
            (false, "F9".to_string())
        );
        let bad = json!({ "enabled": true, "accelerator": "Shift+H" });
        assert!(normalize_boss_key(Some(&bad)).is_err());
    }

    #[test]
    fn computes_window_zoom_steps() {
        assert_eq!(next_window_zoom(1.0, "in").unwrap(), 1.1);
        assert_eq!(next_window_zoom(1.0, "out").unwrap(), 0.9);
        assert_eq!(next_window_zoom(1.8, "reset").unwrap(), 1.0);
        assert_eq!(next_window_zoom(2.0, "in").unwrap(), 2.0);
        assert!(next_window_zoom(1.0, "huge").is_err());
    }

    #[test]
    fn validates_custom_source_and_blocks_private_urls() {
        let ok = json!({ "name": "<b>测试源</b>", "url": "https://example.com/#frag" });
        let out = validate_custom_source(Some(&ok)).unwrap();
        assert_eq!(out["name"], json!("测试源"));
        assert_eq!(out["url"], json!("https://example.com/api.php/provide/vod/"));
        let local = json!({ "name": "内网", "url": "http://127.0.0.1:8080/" });
        assert!(validate_custom_source(Some(&local)).is_err());
        let uuid = generate_uuid_v4();
        assert!(is_uuid(&uuid));
    }

    #[test]
    fn merges_editable_settings_and_validates_fields() {
        let current = json!({ "download_quality": "720p", "custom_sources": [{ "id": "a" }], "proxy_password": "secret" });
        let incoming = json!({ "download_quality": "1080P", "export_text": { "danmaku": true }, "playback_source_order": ["sdk", "app"] });
        let merged = apply_editable_settings(&current, Some(&incoming)).unwrap();
        assert_eq!(merged["download_quality"], json!("1080p"));
        assert_eq!(merged["export_text"], json!({ "danmaku": true, "comments": false, "reviews": false }));
        assert_eq!(merged["custom_sources"], json!([{ "id": "a" }]));
        assert_eq!(merged["proxy_password"], json!("secret"));
        assert!(apply_editable_settings(&current, Some(&json!({ "fast_conversion": "yes" }))).is_err());
        assert!(apply_editable_settings(&current, Some(&json!({ "picture_in_picture_mode": "invalid" }))).is_err());
    }
}

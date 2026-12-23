//! 红果 App 端播放地址解析服务（纯 Rust，串联 app_request + playback + spade）。
#![allow(dead_code)]

use std::collections::HashSet;
use std::io::Write;
use std::sync::OnceLock;
use std::time::Duration;

use flate2::write::GzEncoder;
use flate2::Compression;
use reqwest::Client;
use serde_json::{json, Map, Value};

use super::account_client::{fallback_identity, now_ms, registered_playback_device, Identity};
use super::playback::{
    meets_quality, normalize_quality, parse_app_play_model, parse_app_play_model_with,
    PlayModelOptions,
};
use super::playback_signature::sign_player;
use super::playback_v5::{encode as query_encode, sign_playback_v5, DEFAULT_FIELD21};

const VIDEO_API: &str = "https://api5-normal-sinfonlineb.fqnovel.com/novel/player/multi_video_model/v1/";
const VIDEO_DETAIL_API: &str =
    "https://api5-normal-sinfonlineb.fqnovel.com/novel/player/video_detail/v1/";
const PRELOAD_API: &str = "https://reading.snssdk.com/novel/player/multi_video_model/preload/v1";
const VIDEO_TAB_API: &str =
    "https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/video_tab/multi_video_model/v1/";
const PLAYER_API: &str =
    "https://api5-normal-sinfonlineb.fqnovel.com/novel/player/multi_video_model/player/v1";
const PLAYER_API_A: &str =
    "https://api5-normal-sinfonlinea.fqnovel.com/novel/player/multi_video_model/player/v1";
const MODEL_APIS: [&str; 2] = [
    "https://api5-normal-sinfonlinea.fqnovel.com/novel/player/video_model/v1/",
    "https://api5-normal-sinfonlinec.fqnovel.com/novel/player/video_model/v1/",
];
const VIDEO_UA: &str = "com.phoenix.read/71332 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)";
const VIDEO_TAB_UA: &str = "com.phoenix.read/73932 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)";
const FALLBACK_HOSTS: [&str; 2] = ["fqnovel.com", "snssdk.com"];
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const MAX_DETAIL_BYTES: usize = 8 * 1024 * 1024;

fn pair(k: &str, v: &str) -> (String, String) {
    (k.to_string(), v.to_string())
}

/// 74532/74732 设备档案字段（顺序与 JS `deviceProfile` 一致）。
fn device_profile(identity: &Identity, version_code: &str, version_name: &str) -> Vec<(String, String)> {
    vec![
        pair("aid", "8662"),
        pair("app_name", "novelread"),
        pair("version_code", version_code),
        pair("version_name", version_name),
        pair("update_version_code", version_code),
        pair("manifest_version_code", version_code),
        pair("os", "android"),
        pair("ssmix", "a"),
        pair("channel", "update_64"),
        pair("device_platform", "android"),
        pair("device_type", "25053RT47C"),
        pair("device_brand", "Redmi"),
        pair("os_version", "16"),
        pair("os_api", "36"),
        pair("ac", "wifi"),
        pair("language", "zh"),
        pair("host_abi", "arm64-v8a"),
        pair("iid", &identity.iid),
        pair("cdid", &identity.cdid),
        pair("device_id", &identity.device_id),
    ]
}

/// legacy 路由查询串：JS `{...PLAYBACK_DEVICE, ...identity}`（74332 档案 + 身份）。
fn playback_device_values(identity: &Identity) -> Vec<(String, String)> {
    vec![
        pair("ac", "wifi"),
        pair("channel", "update_64"),
        pair("aid", "8662"),
        pair("app_name", "novelread"),
        pair("version_code", "74332"),
        pair("version_name", "7.4.3.32"),
        pair("device_platform", "android"),
        pair("os", "android"),
        pair("ssmix", "a"),
        pair("device_type", "25053RT47C"),
        pair("device_brand", "Redmi"),
        pair("language", "zh"),
        pair("os_api", "36"),
        pair("os_version", "16"),
        pair("manifest_version_code", "74332"),
        pair("resolution", "1280*2772"),
        pair("dpi", "520"),
        pair("update_version_code", "74332"),
        pair("host_abi", "arm64-v8a"),
        pair("dragon_device_type", "phone"),
        pair("pv_player", "74332"),
        pair("compliance_status", "0"),
        pair("need_personal_recommend", "1"),
        pair("player_so_load", "1"),
        pair("is_android_pad_screen", "0"),
        pair("iid", &identity.iid),
        pair("cdid", &identity.cdid),
        pair("device_id", &identity.device_id),
    ]
}

fn gzip_json(value: &Value) -> Result<Vec<u8>, String> {
    let payload = serde_json::to_vec(value).map_err(|e| format!("播放取址请求序列化失败：{}", e))?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(&payload)
        .map_err(|e| format!("播放取址请求压缩失败：{}", e))?;
    encoder
        .finish()
        .map_err(|e| format!("播放取址请求压缩失败：{}", e))
}

struct RouteCandidate {
    id: &'static str,
    order: i64,
    auth: String,
    base: String,
    values: Vec<(String, String)>,
    payload: Option<Value>,
    body: Option<Vec<u8>>,
    apply_body_overrides: bool,
    user_agent: Option<String>,
    accept: Option<String>,
    field21: u16,
    connection_close: bool,
}

fn build_route_candidates(identity: &Identity, vid: &str, ct: &str) -> Vec<RouteCandidate> {
    let mut mixed = Map::new();
    mixed.insert(ct.to_string(), json!([vid]));
    let mixed = Value::Object(mixed);
    let player_payload = json!({
        "biz_param": {
            "detail_page_version": 0, "device_level": 1, "disable_digg_stat": false,
            "disable_video_relate_book": false, "need_all_video_definition": true,
            "need_mp4_align": false, "use_os_player": false, "use_server_dns": false,
            "video_platform": 1024,
        },
        "mixed_video_id_map": mixed.clone(),
        "dr_scene": "player",
    });
    let preload_payload = json!({
        "biz_param": {
            "detail_page_version": 0, "device_level": 2, "disable_digg_stat": false,
            "disable_video_relate_book": false, "need_all_video_definition": true,
            "need_mp4_align": false, "use_os_player": false, "use_server_dns": false,
            "video_platform": 1024,
        },
        "mixed_video_id_map": mixed,
        "dr_scene": "preload",
    });
    let model_payload = json!({
        "biz_param": {
            "detail_page_version": 0, "device_level": 3, "disable_digg_stat": false,
            "from_video_id": "", "need_all_video_definition": true, "need_mp4_align": false,
            "source": 9, "use_os_player": false, "use_server_dns": false, "video_platform": 3,
        },
        "content_type": ct.parse::<u32>().unwrap_or(1004),
        "video_id": vid,
    });

    let profile = device_profile(identity, "74532", "7.4.5.32");
    let mut tab_values = device_profile(identity, "74732", "7.4.7.32");
    tab_values.extend(
        [
            ("video_id", vid),
            ("video_id_type", "0"),
            ("device_level", "1"),
            ("need_all_video_definition", "1"),
            ("need_mp4_align", "0"),
            ("use_os_player", "0"),
            ("video_platform", "1024"),
            ("source", "0"),
            ("from_video_id", ""),
        ]
        .iter()
        .map(|(k, v)| pair(k, v)),
    );

    let route = |id: &'static str,
                 order: i64,
                 auth: &str,
                 base: &str,
                 values: Vec<(String, String)>,
                 payload: Option<Value>,
                 apply_body_overrides: bool,
                 user_agent: Option<&str>,
                 connection_close: bool| RouteCandidate {
        id,
        order,
        auth: auth.to_string(),
        base: base.to_string(),
        values,
        payload,
        body: None,
        apply_body_overrides,
        user_agent: user_agent.map(str::to_string),
        accept: None,
        field21: DEFAULT_FIELD21,
        connection_close,
    };

    vec![
        route("preload_current", 10, "v5", PRELOAD_API, profile.clone(), Some(preload_payload), true, None, false),
        route("video_tab", 20, "v5", VIDEO_TAB_API, tab_values, None, false, Some(VIDEO_TAB_UA), false),
        route("player_b", 30, "v5", PLAYER_API, profile.clone(), Some(player_payload.clone()), false, None, false),
        route("player_a", 40, "v5", PLAYER_API_A, profile.clone(), Some(player_payload.clone()), false, None, false),
        route("model_0", 50, "v5", MODEL_APIS[0], profile.clone(), Some(model_payload.clone()), true, None, false),
        route("model_1", 60, "v5", MODEL_APIS[1], profile.clone(), Some(model_payload.clone()), true, None, false),
        route("legacy", 70, "player", VIDEO_API, playback_device_values(identity), Some(player_payload), false, None, true),
    ]
}

fn value_to_query_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// 对应 JS `applyBodyOverrides`：点分路径覆盖，中间非对象/数组替换为 `{}`。
fn apply_body_overrides(base: &mut Value, extra: &Map<String, Value>) {
    if !base.is_object() {
        *base = Value::Object(Map::new());
    }
    for (path, value) in extra {
        let parts: Vec<&str> = path.split('.').collect();
        let mut target: &mut Value = &mut *base;
        for part in &parts[..parts.len().saturating_sub(1)] {
            let needs_object = !target.get(*part).is_some_and(Value::is_object);
            if needs_object {
                if let Some(map) = target.as_object_mut() {
                    map.insert((*part).to_string(), Value::Object(Map::new()));
                }
            }
            let Some(next) = target.get_mut(*part) else { return };
            target = next;
        }
        if let (Some(last), Some(map)) = (parts.last(), target.as_object_mut()) {
            map.insert((*last).to_string(), value.clone());
        }
    }
}

/// 应用 `source_pack` 动态策略：禁用、排序、auth、url、查询字段、请求体、请求头、field21。
fn apply_source_policy(routes: &mut Vec<RouteCandidate>, policy: &Value) {
    let Some(entries) = policy.get("routes").and_then(Value::as_array) else {
        return;
    };
    let mut disabled: Vec<&'static str> = Vec::new();
    for route in routes.iter_mut() {
        let Some(entry) = entries
            .iter()
            .find(|e| e.get("id").and_then(Value::as_str) == Some(route.id))
        else {
            continue;
        };
        if entry.get("enabled").and_then(Value::as_bool) == Some(false) {
            disabled.push(route.id);
            continue;
        }
        if let Some(order) = entry.get("order").and_then(Value::as_i64) {
            route.order = order;
        }
        if let Some(auth) = entry.get("auth").and_then(Value::as_str) {
            if matches!(auth, "v5" | "player" | "none") {
                route.auth = auth.to_string();
            }
        }
        if let Some(url) = entry.get("url").and_then(Value::as_str) {
            if checked_url(url, &FALLBACK_HOSTS).is_ok() {
                route.base = url.to_string();
            }
        }
        if let Some(values) = entry.get("values").and_then(Value::as_object) {
            for (key, value) in values {
                let text = value_to_query_text(value);
                if let Some(slot) = route.values.iter_mut().find(|(name, _)| name == key) {
                    slot.1 = text;
                } else {
                    route.values.push((key.clone(), text));
                }
            }
        }
        if route.apply_body_overrides {
            if let (Some(payload), Some(overrides)) = (
                route.payload.as_mut(),
                entry.get("body").and_then(Value::as_object),
            ) {
                apply_body_overrides(payload, overrides);
            }
        }
        if let Some(headers) = entry.get("headers").and_then(Value::as_object) {
            for (name, value) in headers {
                let text = value_to_query_text(value);
                match name.as_str() {
                    "user-agent" => route.user_agent = Some(text),
                    "accept" => route.accept = Some(text),
                    _ => {}
                }
            }
        }
        if let Some(f21) = entry.get("field21").and_then(Value::as_f64) {
            route.field21 = f21.round().clamp(0.0, u16::MAX as f64) as u16;
        }
    }
    routes.retain(|r| !disabled.contains(&r.id));
    routes.sort_by_key(|r| r.order);
}

fn prepare_routes_with_policy(
    identity: &Identity,
    vid: &str,
    ct: &str,
    policy: &Value,
) -> Result<Vec<RouteCandidate>, String> {
    let mut routes = build_route_candidates(identity, vid, ct);
    apply_source_policy(&mut routes, policy);
    for route in routes.iter_mut() {
        if let Some(payload) = &route.payload {
            route.body = Some(gzip_json(payload)?);
        }
    }
    Ok(routes)
}

fn prepare_routes(identity: &Identity, vid: &str, ct: &str) -> Result<Vec<RouteCandidate>, String> {
    prepare_routes_with_policy(identity, vid, ct, &crate::source_pack::current_policy())
}

struct BuiltRequest {
    url: String,
    headers: Vec<(String, String)>,
    body: Option<Vec<u8>>,
}

fn build_route_request(route: &RouteCandidate) -> Result<BuiltRequest, String> {
    let base = checked_url(&route.base, &FALLBACK_HOSTS)?;
    let body = route.body.clone();
    let has_body = body.is_some();
    let connection_close = route.connection_close;
    let (url, mut headers) = match route.auth.as_str() {
        "player" | "none" => {
            let ticket = now_ms();
            let khronos = ticket / 1000;
            let mut pairs = route.values.clone();
            pairs.push(("ts".to_string(), khronos.to_string()));
            pairs.push(("_rticket".to_string(), ticket.to_string()));
            let query = pairs
                .iter()
                .map(|(k, v)| format!("{}={}", query_encode(k), query_encode(v)))
                .collect::<Vec<_>>()
                .join("&");
            let mut headers: Vec<(String, String)> = Vec::new();
            if route.auth == "player" {
                let signature = sign_player(&query, body.as_deref(), khronos, None, None)?;
                let aid = route
                    .values
                    .iter()
                    .find(|(k, _)| k == "aid")
                    .map(|(_, v)| v.as_str())
                    .filter(|v| !v.is_empty())
                    .unwrap_or("8662");
                headers.push(("User-Agent".to_string(), route.user_agent.clone().unwrap_or_else(|| VIDEO_UA.to_string())));
                headers.push(("Accept".to_string(), route.accept.clone().unwrap_or_else(|| "application/json; charset=utf-8,application/x-protobuf".to_string())));
                headers.extend(signature.into_iter().map(|(k, v)| (k.to_string(), v)));
                headers.push(("sdk-version".to_string(), "2".to_string()));
                headers.push(("x-xs-from-web".to_string(), "0".to_string()));
                headers.push(("passport-sdk-version".to_string(), "5051452".to_string()));
                headers.push(("x-ss-dp".to_string(), aid.to_string()));
                headers.push(("Content-Type".to_string(), "application/json; charset=UTF-8".to_string()));
                if has_body {
                    headers.push(("Content-Encoding".to_string(), "gzip".to_string()));
                }
                if connection_close {
                    headers.push(("Connection".to_string(), "close".to_string()));
                }
                (format!("{}?{}", base, query), headers)
            } else {
                headers.push(("User-Agent".to_string(), route.user_agent.clone().unwrap_or_else(|| VIDEO_UA.to_string())));
                headers.push(("Accept".to_string(), route.accept.clone().unwrap_or_else(|| "application/json".to_string())));
                if has_body {
                    headers.push(("Content-Type".to_string(), "application/json; charset=UTF-8".to_string()));
                    headers.push(("Content-Encoding".to_string(), "gzip".to_string()));
                }
                if connection_close {
                    headers.push(("Connection".to_string(), "close".to_string()));
                }
                let url = if query.is_empty() {
                    base.clone()
                } else {
                    format!("{}?{}", base, query)
                };
                (url, headers)
            }
        }
        _ => {
            let signed = sign_playback_v5(&base, &route.values, body.as_deref(), now_ms(), route.field21)?;
            let mut headers: Vec<(String, String)> = signed
                .headers
                .into_iter()
                .map(|(k, v)| (k.to_string(), v))
                .collect();
            headers.push(("User-Agent".to_string(), route.user_agent.clone().unwrap_or_else(|| "okhttp/4.12.0".to_string())));
            headers.push(("Accept".to_string(), route.accept.clone().unwrap_or_else(|| "application/json".to_string())));
            if has_body {
                headers.push(("Content-Type".to_string(), "application/json; charset=utf-8".to_string()));
                headers.push(("Content-Encoding".to_string(), "gzip".to_string()));
            }
            if connection_close {
                headers.push(("Connection".to_string(), "close".to_string()));
            }
            (signed.url, headers)
        }
    };
    headers.shrink_to_fit();
    Ok(BuiltRequest { url, headers, body })
}

/// 异步预热 HostPicker 排名前 2 的边缘节点 TLS/TCP 连接（忽略非网络错误，不阻塞首帧）。
pub async fn preconnect_hot_hosts() {
    let Ok(client) = signed_client() else {
        return;
    };
    let picker = super::host_picker::global_host_picker();
    let hosts = picker.ordered_hosts(2);
    let mut set = tokio::task::JoinSet::new();
    for host in hosts {
        let client = client.clone();
        set.spawn(async move {
            let url = format!("https://{}/", host);
            let start = std::time::Instant::now();
            let res = client
                .head(&url)
                .timeout(Duration::from_secs(3))
                .send()
                .await;
            (host, start.elapsed().as_millis() as u64, res.is_ok())
        });
    }
    while let Some(Ok((host, ms, ok))) = set.join_next().await {
        if ok {
            picker.mark_good(host, ms);
        } else {
            picker.mark_bad(host);
        }
    }
}

/// 签名请求专用客户端：不跟随重定向，与 JS 侧 maxRedirects=0 语义一致。
fn signed_client() -> Result<Client, String> {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = Client::builder()
        .no_proxy()
        .tcp_nodelay(true)
        .pool_max_idle_per_host(8)
        .pool_idle_timeout(Duration::from_secs(90))
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("播放取址客户端初始化失败：{}", e))?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

fn extract_url_host(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = rest[..host_end].split(':').next()?.trim();
    if host.is_empty() {
        None
    } else {
        Some(host.to_ascii_lowercase())
    }
}

fn replace_url_host(url: &str, new_host: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    Some(format!("https://{}{}", new_host, &rest[host_end..]))
}

fn should_failover_playback_error(err: &str) -> bool {
    err == "EMPTY_RESPONSE"
        || err.contains("网络失败")
        || matches!(http_status(err), Some(429) | Some(500..=599))
}

async fn execute_route_once(route: &RouteCandidate) -> Result<Value, String> {
    let built = build_route_request(route)?;
    let client = signed_client()?;
    let mut req = match &built.body {
        Some(bytes) => client.post(&built.url).body(bytes.clone()),
        None => client.get(&built.url),
    };
    for (name, value) in &built.headers {
        req = req.header(name.as_str(), value.as_str());
    }
    let host = extract_url_host(&route.base);
    let start = std::time::Instant::now();
    let res = read_json_response(req).await;
    if let Some(h) = host {
        let picker = super::host_picker::global_host_picker();
        match &res {
            Ok(_) => picker.mark_good(&h, start.elapsed().as_millis() as u64),
            Err(err) if should_failover_playback_error(err) => picker.mark_bad(&h),
            _ => {}
        }
    }
    res
}

async fn execute_route_with_retry(route: &RouteCandidate) -> Result<Value, String> {
    let mut last_err = String::new();
    for attempt in 0..2 {
        match execute_route(route).await {
            Ok(value) => return Ok(value),
            Err(err) if err == "EMPTY_RESPONSE" && attempt == 0 => {
                tokio::time::sleep(Duration::from_millis(250)).await;
                last_err = err;
            }
            Err(err) => return Err(err),
        }
    }
    Err(last_err)
}

async fn execute_route(route: &RouteCandidate) -> Result<Value, String> {
    match execute_route_once(route).await {
        Ok(value) => Ok(value),
        Err(err) if should_failover_playback_error(&err) => {
            let current_host = extract_url_host(&route.base).unwrap_or_default();
            if !current_host.ends_with("fqnovel.com") {
                return Err(err);
            }
            let alt_host = super::host_picker::global_host_picker()
                .ordered_hosts(2)
                .into_iter()
                .find(|h| *h != current_host.as_str());
            let Some(alt_host) = alt_host else {
                return Err(err);
            };
            let Some(alt_base) = replace_url_host(&route.base, &alt_host) else {
                return Err(err);
            };
            let alt_route = RouteCandidate {
                id: route.id,
                order: route.order,
                auth: route.auth.clone(),
                base: alt_base,
                values: route.values.clone(),
                payload: None,
                body: route.body.clone(),
                apply_body_overrides: route.apply_body_overrides,
                user_agent: route.user_agent.clone(),
                accept: route.accept.clone(),
                field21: route.field21,
                connection_close: route.connection_close,
            };
            execute_route_once(&alt_route).await
        }
        Err(err) => Err(err),
    }
}

fn numeric_code(value: &Value) -> f64 {
    match value {
        Value::Number(n) => n.as_f64().unwrap_or(0.0),
        Value::String(s) => s.trim().parse::<f64>().unwrap_or(0.0),
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        _ => 0.0,
    }
}

/// 对应 JS `Number(response.Code || response.code || 0)`。
fn business_code(value: &Value) -> f64 {
    let pick = |key: &str| value.get(key).map(numeric_code).filter(|n| *n != 0.0);
    pick("Code").or_else(|| pick("code")).unwrap_or(0.0)
}

/// 对应 JS `Number(value)`（含 undefined→NaN、null→0、空串→0、真值→1）。
fn js_number(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|v| v != 0.0 && !v.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => true,
    }
}

fn js_num_value(n: f64) -> Value {
    if !n.is_finite() {
        Value::Null
    } else if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_992.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

fn first_present<'a>(obj: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter()
        .find_map(|k| obj.get(*k).filter(|v| !v.is_null()))
}

fn first_truthy<'a>(obj: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter()
        .find_map(|k| obj.get(*k).filter(|v| js_truthy(Some(v))))
}

fn value_to_string_js(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        other => other.to_string(),
    }
}

fn is_numeric_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 30 && value.bytes().all(|b| b.is_ascii_digit())
}

fn safe_detail_cover(value: Option<&Value>) -> String {
    let raw = match value {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    };
    let lower = raw.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        raw
    } else {
        String::new()
    }
}

fn detail_content_type_str(value: Option<&str>, fallback: &str) -> String {
    match value {
        Some("1001") => "1001".to_string(),
        Some("1004") => "1004".to_string(),
        _ => fallback.to_string(),
    }
}

fn detail_content_type(value: Option<&Value>, fallback: &str) -> String {
    let normalized = match value {
        Some(Value::String(s)) => s.as_str(),
        Some(Value::Number(n)) => {
            return match n.as_u64() {
                Some(1001) => "1001".to_string(),
                Some(1004) => "1004".to_string(),
                _ => fallback.to_string(),
            }
        }
        _ => "",
    };
    detail_content_type_str(Some(normalized), fallback)
}

fn parse_social_count(value: Option<&Value>) -> f64 {
    match value {
        None | Some(Value::Null) => 0.0,
        Some(Value::String(s)) if s.is_empty() => 0.0,
        other => {
            let n = js_number(other);
            if n.is_finite() && n > 0.0 {
                n
            } else {
                0.0
            }
        }
    }
}

/// 从 multi_video_model 响应中取出 `video_model`；失败码与 JS 一致（BUSINESS_REJECTED / MISSING_MODEL / INVALID_RESPONSE）。
fn model_from_response(response: &Value, ct: &str, vid: &str) -> Result<Value, String> {
    if business_code(response) != 0.0 {
        return Err("BUSINESS_REJECTED".to_string());
    }
    let data = response.get("data").cloned().unwrap_or(Value::Null);
    let entries = data
        .get(ct)
        .filter(|v| !v.is_null())
        .or_else(|| data.get("video_model_data").filter(|v| !v.is_null()))
        .unwrap_or(&data);
    match entries.get(vid).and_then(|entry| entry.get("video_model")) {
        None | Some(Value::Null) => Err("MISSING_MODEL".to_string()),
        Some(Value::String(raw)) if raw.is_empty() => Err("MISSING_MODEL".to_string()),
        Some(Value::String(raw)) => {
            let parsed: Value =
                serde_json::from_str(raw).map_err(|_| "INVALID_RESPONSE".to_string())?;
            if parsed.is_object() {
                Ok(parsed)
            } else {
                Err("INVALID_RESPONSE".to_string())
            }
        }
        Some(value) if value.is_object() => Ok(value.clone()),
        Some(_) => Err("INVALID_RESPONSE".to_string()),
    }
}

fn inline_video_list(model: &Value) -> bool {
    match model.get("video_list") {
        Some(Value::Object(map)) => !map.is_empty(),
        Some(Value::Array(items)) => !items.is_empty(),
        _ => false,
    }
}

/// 从 video_detail 响应里按 vid_index 取出数字分集 vid（Web 分集 id 为 `v1_...`，App 取源只认数字 vid）。
fn vid_from_detail_response(response: &Value, series_id: &str, vid_index: u64) -> Result<String, String> {
    match response.get("code").map(numeric_code) {
        Some(code) if code == 0.0 => {}
        _ => return Err("BUSINESS_REJECTED".to_string()),
    }
    let vd = response
        .get("data")
        .and_then(|d| d.get("video_data"))
        .filter(|v| v.is_object())
        .ok_or_else(|| "INVALID_RESPONSE".to_string())?;
    if let Some(sid) = vd.get("series_id") {
        let sid = match sid {
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => n.to_string(),
            _ => String::new(),
        };
        if !sid.is_empty() && sid != series_id {
            return Err("INVALID_RESPONSE".to_string());
        }
    }
    let rows = vd
        .get("video_list")
        .and_then(Value::as_array)
        .ok_or_else(|| "INVALID_RESPONSE".to_string())?;
    for (i, item) in rows.iter().enumerate() {
        let idx = item
            .get("vid_index")
            .and_then(|v| {
                v.as_u64()
                    .or_else(|| v.as_f64().map(|f| f as u64))
                    .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
            })
            .filter(|n| *n > 0)
            .unwrap_or((i + 1) as u64);
        if idx != vid_index {
            continue;
        }
        let vid = match item.get("vid") {
            Some(Value::String(s)) => s.trim().to_string(),
            Some(Value::Number(n)) => n.to_string(),
            _ => String::new(),
        };
        return if crate::text_export::is_hongguo_id(&vid) {
            Ok(vid)
        } else {
            Err("INVALID_RESPONSE".to_string())
        };
    }
    Err("MISSING_MODEL".to_string())
}

/// 对应 JS `fetchAppEpisodeList` 的响应解析：校验 series_id、稳定排序分集并按 vid 去重。
pub fn episode_list_from_detail_response(
    response: &Value,
    series_id: &str,
    requested_content_type: Option<&str>,
) -> Result<Value, String> {
    if !is_numeric_id(series_id) {
        return Err("INVALID_OPTIONS".to_string());
    }
    let code = response.get("code");
    if !(code.is_some() && js_number(code) == 0.0) {
        return Err("BUSINESS_REJECTED".to_string());
    }
    let vd = response
        .get("data")
        .and_then(|d| d.get("video_data"))
        .filter(|v| v.is_object())
        .ok_or_else(|| "INVALID_RESPONSE".to_string())?;
    let sid_value = match vd.get("series_id") {
        Some(v) if js_truthy(Some(v)) => value_to_string_js(v),
        _ => String::new(),
    };
    if sid_value != series_id {
        return Err("INVALID_RESPONSE".to_string());
    }
    let rows = vd
        .get("video_list")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .ok_or_else(|| "INVALID_RESPONSE".to_string())?;
    let requested_type = detail_content_type_str(
        requested_content_type.filter(|s| !s.is_empty()),
        "",
    );
    let series_type = detail_content_type(vd.get("content_type"), "");
    let series_title = match vd.get("series_title") {
        Some(Value::String(s)) if !s.is_empty() => s.clone(),
        _ => "未命名短剧".to_string(),
    };
    let series_cover = safe_detail_cover(first_truthy(vd, &["series_cover", "cover_url"]));

    let mut episodes: Vec<Value> = Vec::with_capacity(rows.len());
    for (index, item) in rows.iter().enumerate() {
        let vid = value_to_string_js(
            item.get("vid").filter(|v| js_truthy(Some(v))).unwrap_or(&Value::Null),
        );
        if !is_numeric_id(&vid) {
            return Err("INVALID_RESPONSE".to_string());
        }
        if let Some(sid_value) = item.get("series_id").filter(|v| !v.is_null()) {
            if value_to_string_js(sid_value) != series_id {
                return Err("INVALID_RESPONSE".to_string());
            }
        }
        let content_type = if !requested_type.is_empty() {
            requested_type.clone()
        } else {
            detail_content_type(
                item.get("content_type"),
                if series_type.is_empty() { "1004" } else { &series_type },
            )
        };
        let idx_num = js_number(item.get("vid_index"));
        let vid_index = if idx_num > 0.0 {
            idx_num
        } else {
            (index + 1) as f64
        };
        let title = match item.get("title") {
            Some(Value::String(s)) => s.clone(),
            _ => String::new(),
        };
        let item_cover = safe_detail_cover(first_truthy(item, &["cover_url", "series_cover"]));
        let cover = if item_cover.is_empty() {
            series_cover.clone()
        } else {
            item_cover
        };
        let ep_like_raw = js_number(first_present(item, &["digged_count", "digg_count", "like_count"]));
        let mut ep = Map::new();
        ep.insert("vid".to_string(), json!(vid));
        ep.insert("vid_index".to_string(), js_num_value(vid_index));
        ep.insert("title".to_string(), json!(title));
        ep.insert("series_id".to_string(), json!(series_id));
        ep.insert("series_title".to_string(), json!(series_title));
        ep.insert("cover".to_string(), json!(cover));
        ep.insert("content_type".to_string(), json!(content_type));
        ep.insert("web_available".to_string(), Value::Null);
        ep.insert(
            "locked".to_string(),
            json!(item.get("disable_play").and_then(Value::as_bool) == Some(true)),
        );
        if ep_like_raw.is_finite() && ep_like_raw >= 0.0 {
            ep.insert("like_count".to_string(), js_num_value(ep_like_raw));
        }
        episodes.push(Value::Object(ep));
    }
    episodes.sort_by(|a, b| {
        let av = js_number(a.get("vid_index"));
        let bv = js_number(b.get("vid_index"));
        av.partial_cmp(&bv).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut seen: HashSet<String> = HashSet::new();
    let mut unique: Vec<Value> = Vec::with_capacity(episodes.len());
    for ep in episodes {
        let vid = ep.get("vid").and_then(Value::as_str).unwrap_or("").to_string();
        if seen.insert(vid) {
            unique.push(ep);
        }
    }
    if unique.is_empty() {
        return Err("INVALID_RESPONSE".to_string());
    }
    let first_ep = &unique[0];
    let series_like = parse_social_count(first_present(
        vd,
        &["digg_cnt", "series_like_count", "like_count", "digg_count"],
    ));
    let first_like = parse_social_count(first_ep.get("like_count"));
    let like_count = if series_like > 0.0 { series_like } else { first_like };
    let favorite_count = parse_social_count(first_present(
        vd,
        &["followed_cnt", "series_favorite_count", "favorite_count", "collect_count"],
    ));
    let cover = if !series_cover.is_empty() {
        series_cover
    } else {
        first_ep.get("cover").and_then(Value::as_str).unwrap_or("").to_string()
    };
    let content_type = if !requested_type.is_empty() {
        requested_type
    } else if !series_type.is_empty() {
        series_type
    } else {
        first_ep
            .get("content_type")
            .and_then(Value::as_str)
            .unwrap_or("1004")
            .to_string()
    };
    let description = match vd.get("series_intro") {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    };
    Ok(json!({
        "series_id": series_id,
        "series_title": series_title,
        "cover": cover,
        "description": description,
        "content_type": content_type,
        "total": unique.len(),
        "like_count": js_num_value(like_count),
        "favorite_count": js_num_value(favorite_count),
        "web_accessible_episodes": Value::Null,
        "episodes": unique,
        "source": "app",
    }))
}

/// 用 V5 签名 POST 一份 gzip JSON 并解析响应对象。
async fn v5_signed_post_once(
    base: &str,
    values: &[(String, String)],
    body: &[u8],
    user_agent: &str,
) -> Result<Value, String> {
    let now = now_ms();
    let signed = sign_playback_v5(base, values, Some(body), now, DEFAULT_FIELD21)?;
    let mut req = signed_client()?.post(&signed.url);
    for (name, value) in &signed.headers {
        req = req.header(*name, value.as_str());
    }
    let req = req
        .header("User-Agent", user_agent)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Content-Encoding", "gzip")
        .body(body.to_vec());
    let host = extract_url_host(base);
    let start = std::time::Instant::now();
    let res = read_json_response_with(req, MAX_DETAIL_BYTES).await;
    if let Some(h) = host {
        let picker = super::host_picker::global_host_picker();
        match &res {
            Ok(_) => picker.mark_good(&h, start.elapsed().as_millis() as u64),
            Err(err) if should_failover_playback_error(err) => picker.mark_bad(&h),
            _ => {}
        }
    }
    res
}

async fn v5_signed_post(
    base: &str,
    values: &[(String, String)],
    body: &[u8],
    user_agent: &str,
) -> Result<Value, String> {
    match v5_signed_post_once(base, values, body, user_agent).await {
        Ok(value) => Ok(value),
        Err(err) if should_failover_playback_error(&err) => {
            let current_host = extract_url_host(base).unwrap_or_default();
            if !current_host.ends_with("fqnovel.com") {
                return Err(err);
            }
            let alt_host = super::host_picker::global_host_picker()
                .ordered_hosts(2)
                .into_iter()
                .find(|h| *h != current_host.as_str());
            let Some(alt_host) = alt_host else {
                return Err(err);
            };
            let Some(alt_base) = replace_url_host(base, &alt_host) else {
                return Err(err);
            };
            v5_signed_post_once(&alt_base, values, body, user_agent).await
        }
        Err(err) => Err(err),
    }
}

fn parse_fallback(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(raw)) => {
            let trimmed = raw.trim();
            if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
                if let Some(inner) = parsed
                    .get("fallback_api")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                {
                    return inner.to_string();
                }
            }
            trimmed.to_string()
        }
        Some(Value::Array(items)) => items
            .first()
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string(),
        Some(Value::Object(map)) => map
            .get("fallback_api")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    }
}

/// 校验上游返回的片源地址：仅 HTTPS、无凭据、端口为空或 443、主机命中白名单。
// shortcut: 简化 authority 解析不做完整 URL 归一化；白名单域名或动态 base 变化时改用 url crate
fn checked_url(value: &str, domains: &[&str]) -> Result<String, String> {
    let rest = value
        .strip_prefix("https://")
        .ok_or_else(|| "SECURITY_BLOCKED".to_string())?;
    if rest.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("SECURITY_BLOCKED".to_string());
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains('[') || authority.contains(']') {
        return Err("SECURITY_BLOCKED".to_string());
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if matches!(port, Some(p) if !p.is_empty() && p != "443") {
        return Err("SECURITY_BLOCKED".to_string());
    }
    let host = host.to_ascii_lowercase();
    if host.is_empty()
        || !domains
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{}", d)))
    {
        return Err("SECURITY_BLOCKED".to_string());
    }
    Ok(value.to_string())
}

/// 对应 JS `URLSearchParams.set`：替换同名参数（编码名匹配）或追加，保留其余参数与片段。
fn set_query_param(url: &str, key: &str, value: &str) -> String {
    let (base, fragment) = match url.find('#') {
        Some(i) => (&url[..i], &url[i..]),
        None => (url, ""),
    };
    let (path, query) = match base.find('?') {
        Some(i) => (&base[..i], &base[i + 1..]),
        None => (base, ""),
    };
    let encoded_key = query_encode(key);
    let encoded_value = query_encode(value);
    let mut parts: Vec<String> = Vec::new();
    let mut replaced = false;
    if !query.is_empty() {
        for part in query.split('&') {
            if part.is_empty() {
                continue;
            }
            let name = part.split('=').next().unwrap_or("");
            if name == key || name == encoded_key {
                if !replaced {
                    parts.push(format!("{}={}", encoded_key, encoded_value));
                    replaced = true;
                }
                continue;
            }
            parts.push(part.to_string());
        }
    }
    if !replaced {
        parts.push(format!("{}={}", encoded_key, encoded_value));
    }
    format!("{}?{}{}", path, parts.join("&"), fragment)
}

async fn read_body_json(resp: reqwest::Response, max_bytes: usize) -> Result<Value, String> {
    if resp.content_length().is_some_and(|len| len > max_bytes as u64) {
        return Err("App 接口响应过大".to_string());
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("播放响应读取失败：{}", e.without_url()))?;
    if bytes.len() > max_bytes {
        return Err("App 接口响应过大".to_string());
    }
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() {
        return Err("EMPTY_RESPONSE".to_string());
    }
    let value: Value = serde_json::from_str(&text).map_err(|_| "INVALID_RESPONSE".to_string())?;
    if !value.is_object() {
        return Err("INVALID_RESPONSE".to_string());
    }
    Ok(value)
}

async fn read_json_response_with(req: reqwest::RequestBuilder, max_bytes: usize) -> Result<Value, String> {
    let resp = req
        .send()
        .await
        .map_err(|e| format!("播放请求网络失败：{}", e.without_url()))?;
    let status = resp.status();
    if status.is_redirection() {
        return Err("App 接口发生不支持的跳转".to_string());
    }
    if status.as_u16() != 200 {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    read_body_json(resp, max_bytes).await
}

async fn read_json_response(req: reqwest::RequestBuilder) -> Result<Value, String> {
    read_json_response_with(req, MAX_RESPONSE_BYTES).await
}

/// 从 `multi_video_model/v1/` 响应中提取并解析 `video_model` 对象。
pub fn extract_video_model(
    response: &Value,
    content_type: &str,
    vid: &str,
) -> Result<Value, String> {
    if response.is_null() {
        return Err("EMPTY_RESPONSE".to_string());
    }
    if let Some(code) = response.get("code").and_then(Value::as_i64) {
        if code != 0 {
            return Err("BUSINESS_REJECTED".to_string());
        }
    }
    let Some(data) = response.get("data") else {
        return Err("INVALID_RESPONSE".to_string());
    };
    let entries = data
        .get(content_type)
        .or_else(|| data.get("video_model_data"))
        .unwrap_or(data);
    let entry = entries
        .get(vid)
        .or_else(|| entries.as_object().and_then(|m| m.values().next()))
        .ok_or_else(|| "MISSING_MODEL".to_string())?;
    let Some(raw_model) = entry.get("video_model") else {
        return Err("MISSING_MODEL".to_string());
    };
    if let Some(s) = raw_model.as_str() {
        serde_json::from_str::<Value>(s).map_err(|_| "INVALID_RESPONSE".to_string())
    } else if raw_model.is_object() {
        Ok(raw_model.clone())
    } else {
        Err("INVALID_RESPONSE".to_string())
    }
}

fn build_play_model_options(
    prefer_h264: bool,
    quality: Option<&str>,
    allow_lower_quality: bool,
) -> PlayModelOptions {
    let requested = quality
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .unwrap_or("auto");
    let normalized = if requested.eq_ignore_ascii_case("compat") {
        "auto"
    } else {
        requested
    };
    PlayModelOptions {
        quality: Some(normalized.to_string()),
        allow_lower_quality: allow_lower_quality && normalized != "auto",
        prefer_h264,
        hevc_supported: Some(true),
        source_provider: Some("hongguo_app".to_string()),
    }
}

fn playable_streams_from_parsed(parsed: &Value) -> Result<Value, String> {
    let url = parsed
        .get("url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "INVALID_RESPONSE".to_string())?
        .to_string();
    let variants = parsed.get("variants").cloned().unwrap_or_else(|| json!([]));
    let mut urls: Vec<String> = variants
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.get("url").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    if urls.is_empty() {
        urls.push(url.clone());
    }
    let content_key = parsed.get("contentKey").cloned().unwrap_or(Value::Null);
    let has_valid_key = content_key.as_str().is_some_and(|s| !s.is_empty());
    Ok(json!({
        "url": url,
        "urls": urls,
        "codec": parsed.get("codec").cloned().unwrap_or(json!("")),
        "quality": parsed.get("quality").cloned().unwrap_or(json!("")),
        "width": parsed.get("width").cloned().unwrap_or(json!(0)),
        "height": parsed.get("height").cloned().unwrap_or(json!(0)),
        "contentKey": content_key,
        "encrypted": parsed.get("encrypted").and_then(Value::as_bool).unwrap_or(false),
        "hasValidKey": has_valid_key,
        "variants": variants,
    }))
}

/// 从 `video_model` 提取候选视频流并优选最佳画质，同时校验域名白名单与加密密钥 metadata。
pub fn resolve_playable_streams(
    model: &Value,
    vid: &str,
    prefer_h264: bool,
    quality: Option<&str>,
    allow_lower_quality: bool,
) -> Result<Value, String> {
    let opts = build_play_model_options(prefer_h264, quality, allow_lower_quality);
    let parsed = parse_app_play_model(model, vid, &opts)?;
    playable_streams_from_parsed(&parsed)
}

fn validate_fallback(info: &Value, model_video_id: &str, duration: f64) -> Result<(), String> {
    let fallback_duration = js_number(info.get("video_duration"));
    let id_matches = info.get("video_id").and_then(Value::as_str) == Some(model_video_id);
    if !id_matches
        || !fallback_duration.is_finite()
        || fallback_duration <= 0.0
        || (fallback_duration - duration).abs() > 0.5
    {
        return Err("INVALID_RESPONSE".to_string());
    }
    Ok(())
}

fn parsed_dimensions(parsed: &Value) -> (u64, u64) {
    (
        parsed.get("width").and_then(Value::as_u64).unwrap_or(0),
        parsed.get("height").and_then(Value::as_u64).unwrap_or(0),
    )
}

fn is_bytevc2(parsed: &Value) -> bool {
    parsed.get("codec").and_then(Value::as_str) == Some("bytevc2")
}

fn http_status(err: &str) -> Option<u16> {
    err.strip_prefix("HTTP ")
        .and_then(|s| s.trim().parse::<u16>().ok())
}

pub struct AppPlaybackService {
    client: Client,
}

impl AppPlaybackService {
    pub fn new(client: Client) -> Self {
        Self { client }
    }

    pub async fn fetch_multi_video_model(
        &self,
        vid: &str,
        content_type: &str,
    ) -> Result<Value, String> {
        let identity = match registered_playback_device(&self.client).await {
            Ok(identity) => identity,
            Err(_) => fallback_identity(),
        };
        let ct = if content_type == "1001" { "1001" } else { "1004" };
        let routes = prepare_routes(&identity, vid, ct)?;
        let wrap_model = |model: Value| {
            let mut by_vid = Map::new();
            by_vid.insert(vid.to_string(), json!({ "video_model": model }));
            let mut by_ct = Map::new();
            by_ct.insert(content_type.to_string(), Value::Object(by_vid));
            json!({ "code": 0, "data": Value::Object(by_ct) })
        };
        let mut last_err = String::new();
        let mut remaining_start = 0usize;
        // 前 2 条高优先级路由并发竞速：谁先返回有效 video_model 立即取消另一条，避免慢节点拖累首帧。
        if routes.len() >= 2 {
            let f0 = execute_route_with_retry(&routes[0]);
            let f1 = execute_route_with_retry(&routes[1]);
            tokio::pin!(f0);
            tokio::pin!(f1);
            let mut f0_done = false;
            let mut f1_done = false;
            while !(f0_done && f1_done) {
                let res = tokio::select! {
                    r = &mut f0, if !f0_done => { f0_done = true; r }
                    r = &mut f1, if !f1_done => { f1_done = true; r }
                };
                match res {
                    Ok(response) => {
                        if let Ok(model) = model_from_response(&response, ct, vid) {
                            return Ok(wrap_model(model));
                        }
                    }
                    Err(err) => last_err = err,
                }
            }
            remaining_start = 2;
        }
        for route in &routes[remaining_start..] {
            match execute_route_with_retry(route).await {
                Ok(response) => {
                    let model = model_from_response(&response, ct, vid)?;
                    return Ok(wrap_model(model));
                }
                Err(err) => last_err = err,
            }
        }
        Err(format!(
            "播放取址失败：{}",
            if last_err.is_empty() {
                "上游未返回可用播放模型".to_string()
            } else {
                last_err
            }
        ))
    }

    async fn fetch_video_detail(&self, identity: &Identity, series_id: &str) -> Result<Value, String> {
        let payload = json!({
            "series_id": series_id,
            "biz_param": {
                "caller_scene": "single_col",
                "detail_page_version": 0,
                "from_video_id": "",
                "need_all_video_definition": false,
                "need_mp4_align": false,
                "source": 4,
                "video_id_type": 1,
            },
        });
        let body = gzip_json(&payload)?;
        let values = device_profile(identity, "74532", "7.4.5.32");
        v5_signed_post(VIDEO_DETAIL_API, &values, &body, "okhttp/4.12.0").await
    }

    /// 按剧集 id + 集序号解析 App 数字分集 vid（公开详情分集是 Web 的 `v1_...`，App 取源只认数字 vid）。
    pub async fn resolve_app_vid_by_index(&self, series_id: &str, vid_index: u64) -> Result<String, String> {
        if !crate::text_export::is_hongguo_id(series_id) || vid_index == 0 {
            return Err("INVALID_OPTIONS".to_string());
        }
        let identity = match registered_playback_device(&self.client).await {
            Ok(identity) => identity,
            Err(_) => fallback_identity(),
        };
        let response = self.fetch_video_detail(&identity, series_id).await?;
        vid_from_detail_response(&response, series_id, vid_index)
    }

    /// App 详情分集列表（对应 JS `fetchAppEpisodeList`），失败重试最多 3 次。
    pub async fn fetch_app_episode_list(
        &self,
        series_id: &str,
        content_type: Option<&str>,
    ) -> Result<Value, String> {
        if !is_numeric_id(series_id) {
            return Err("INVALID_OPTIONS".to_string());
        }
        let deadline = now_ms() + 9000;
        const MAX_ATTEMPTS: usize = 3;
        let mut last_err = String::new();
        let mut response: Option<Value> = None;
        for attempt in 0..MAX_ATTEMPTS {
            if now_ms() >= deadline {
                break;
            }
            let identity = match registered_playback_device(&self.client).await {
                Ok(identity) => identity,
                Err(_) => fallback_identity(),
            };
            match self.fetch_video_detail(&identity, series_id).await {
                Ok(value) => {
                    let code = value.get("code");
                    if code.is_some() && js_number(code) == 0.0 {
                        response = Some(value);
                        last_err.clear();
                        break;
                    }
                    let business = match value.get("code") {
                        Some(v) if !v.is_null() => js_number(Some(v)),
                        _ => match value.get("Code") {
                            Some(v) if !v.is_null() => js_number(Some(v)),
                            _ => match value.get("BaseResp").and_then(|b| b.get("StatusCode")) {
                                Some(v) if !v.is_null() => js_number(Some(v)),
                                _ => -1.0,
                            },
                        },
                    };
                    if business == 110001.0 && attempt + 1 < MAX_ATTEMPTS && now_ms() < deadline {
                        last_err = "BUSINESS_REJECTED".to_string();
                        continue;
                    }
                    return Err("BUSINESS_REJECTED".to_string());
                }
                Err(err) => {
                    let host_failed = err == "EMPTY_RESPONSE"
                        || err.starts_with("播放请求网络失败")
                        || http_status(&err).is_some_and(|s| s >= 500);
                    if attempt + 1 < MAX_ATTEMPTS
                        && (err == "EMPTY_RESPONSE" || host_failed)
                        && now_ms() < deadline
                    {
                        last_err = err;
                        continue;
                    }
                    return Err(err);
                }
            }
        }
        let Some(response) = response else {
            return Err(if last_err.is_empty() {
                "ETIMEDOUT".to_string()
            } else {
                last_err
            });
        };
        episode_list_from_detail_response(&response, series_id, content_type)
    }

    /// 读取 `fallback_api`：GET 请求，跟随最多 4 次 HTTPS 白名单内跳转，校验业务码后返回 `video_info.data`。
    async fn read_fallback_model(
        &self,
        model: &Value,
        codec: &str,
        force_codec: &str,
    ) -> Result<Value, String> {
        let mut raw = parse_fallback(model.get("fallback_api"));
        if raw.is_empty() {
            return Err("MISSING_MODEL".to_string());
        }
        if !codec.is_empty() {
            raw = set_query_param(&raw, "codec_type", codec);
            if !force_codec.is_empty() {
                raw = set_query_param(&raw, "force_codec", force_codec);
            }
        }
        let client = signed_client()?;
        let mut current = checked_url(&raw, &FALLBACK_HOSTS)?;
        let outer = 'redirects: {
            for _ in 0..4 {
                let req = client.get(&current).header("User-Agent", VIDEO_UA);
                let resp = req
                    .send()
                    .await
                    .map_err(|e| format!("播放请求网络失败：{}", e.without_url()))?;
                let status = resp.status();
                if status.is_redirection() {
                    let location = resp
                        .headers()
                        .get(reqwest::header::LOCATION)
                        .and_then(|v| v.to_str().ok())
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let Some(location) = location else {
                        return Err("App 接口发生不支持的跳转".to_string());
                    };
                    let base = tauri::Url::parse(&current).map_err(|_| "SECURITY_BLOCKED".to_string())?;
                    let joined = base.join(location).map_err(|_| "SECURITY_BLOCKED".to_string())?;
                    current = checked_url(joined.as_str(), &FALLBACK_HOSTS)?;
                    continue;
                }
                if status.as_u16() != 200 {
                    return Err(format!("App 片源请求失败（HTTP {}）", status.as_u16()));
                }
                break 'redirects read_body_json(resp, MAX_RESPONSE_BYTES).await?;
            }
            return Err("App 片源跳转次数过多".to_string());
        };
        if business_code(&outer) != 0.0 {
            return Err("BUSINESS_REJECTED".to_string());
        }
        let video_info = outer.get("video_info").cloned().unwrap_or(Value::Null);
        if business_code(&video_info) != 0.0 {
            return Err("BUSINESS_REJECTED".to_string());
        }
        Ok(video_info.get("data").cloned().unwrap_or(Value::Null))
    }

    async fn fallback_parsed(
        &self,
        model: &Value,
        vid: &str,
        codec: &str,
        force_codec: &str,
        model_video_id: &str,
        duration: f64,
        opts: &PlayModelOptions,
    ) -> Result<Value, String> {
        let info = self.read_fallback_model(model, codec, force_codec).await?;
        validate_fallback(&info, model_video_id, duration)?;
        parse_app_play_model(&info, vid, opts)
    }

    /// 对应 JS `resolveAppPlayModel`：inline 模型直接解析，必要时经 `fallback_api` 升级画质或回退编码。
    async fn resolve_app_play_model(
        &self,
        model: &Value,
        vid: &str,
        opts: &PlayModelOptions,
    ) -> Result<Value, String> {
        if !inline_video_list(model) {
            let info = self.read_fallback_model(model, "", "").await?;
            return parse_app_play_model(&info, vid, opts);
        }
        let duration = js_number(model.get("video_duration"));
        let model_video_id = model.get("video_id").and_then(Value::as_str).unwrap_or("");
        let can_use_fallback = !model_video_id.trim().is_empty()
            && model.get("video_id").and_then(Value::as_str).is_some()
            && duration.is_finite()
            && duration > 0.0
            && js_truthy(model.get("fallback_api"));

        match parse_app_play_model_with(model, vid, opts, true, 0) {
            Ok(parsed) => {
                let requested_quality = normalize_quality(opts.quality.as_deref());
                let target_quality = if requested_quality == "auto" {
                    if opts.prefer_h264 {
                        String::new()
                    } else {
                        "1080p".to_string()
                    }
                } else if opts.allow_lower_quality {
                    requested_quality.clone()
                } else {
                    String::new()
                };
                if target_quality.is_empty() || !can_use_fallback {
                    return Ok(parsed);
                }
                let (width, height) = parsed_dimensions(&parsed);
                if meets_quality(width, height, &target_quality) {
                    return Ok(parsed);
                }
                let mut upgrade_opts = opts.clone();
                upgrade_opts.quality = Some(target_quality.clone());
                upgrade_opts.allow_lower_quality = true;
                let mut best_upgraded: Option<Value> = None;
                let mut best_pixels = width.min(height);
                let mut best_is_bytevc2 = is_bytevc2(&parsed);
                for (codec, force_codec) in [("1", ""), ("0", "h264")] {
                    let attempt = self
                        .fallback_parsed(
                            model,
                            vid,
                            codec,
                            force_codec,
                            model_video_id,
                            duration,
                            &upgrade_opts,
                        )
                        .await;
                    if let Ok(upgraded) = attempt {
                        let (up_width, up_height) = parsed_dimensions(&upgraded);
                        if meets_quality(up_width, up_height, &target_quality) {
                            return Ok(upgraded);
                        }
                        let up_pixels = up_width.min(up_height);
                        let up_is_bytevc2 = is_bytevc2(&upgraded);
                        if up_pixels > best_pixels
                            || (up_pixels == best_pixels && best_is_bytevc2 && !up_is_bytevc2)
                        {
                            best_upgraded = Some(upgraded);
                            best_pixels = up_pixels;
                            best_is_bytevc2 = up_is_bytevc2;
                        }
                    }
                }
                Ok(best_upgraded.unwrap_or(parsed))
            }
            Err(err) => {
                let incomplete = err
                    .strip_prefix("INCOMPLETE_ENCRYPTION_METADATA:")
                    .and_then(|s| s.parse::<u64>().ok());
                let codec_fallback = err == "NO_COMPATIBLE_SOURCE"
                    || err.starts_with("NO_COMPATIBLE_SOURCE:")
                    || err.starts_with("QUALITY_UNAVAILABLE");
                let should_fallback = match incomplete {
                    Some(min) => min > 0,
                    None => codec_fallback,
                };
                if !should_fallback || !can_use_fallback {
                    return Err(err);
                }
                if let Some(min_pixels) = incomplete {
                    let info = self.read_fallback_model(model, "", "").await?;
                    return parse_app_play_model_with(&info, vid, opts, true, min_pixels);
                }
                let mut last_err = err;
                for (codec, force_codec) in [("1", ""), ("0", "h264")] {
                    match self
                        .fallback_parsed(model, vid, codec, force_codec, model_video_id, duration, opts)
                        .await
                    {
                        Ok(parsed) => return Ok(parsed),
                        Err(e) => last_err = e,
                    }
                }
                Err(last_err)
            }
        }
    }

    /// 解析已取回的 `video_model`（含 `fallback_api` 升级/回退），输出可播放流包装。
    pub async fn resolve_model_streams(
        &self,
        model: &Value,
        vid: &str,
        prefer_h264: bool,
        quality: Option<&str>,
        allow_lower_quality: bool,
    ) -> Result<Value, String> {
        let opts = build_play_model_options(prefer_h264, quality, allow_lower_quality);
        let parsed = self.resolve_app_play_model(model, vid, &opts).await?;
        playable_streams_from_parsed(&parsed)
    }

    /// 取源 + 解析一步到位（线上播放与下载共同入口）。
    pub async fn resolve_play_streams(
        &self,
        vid: &str,
        content_type: &str,
        prefer_h264: bool,
        quality: Option<&str>,
        allow_lower_quality: bool,
    ) -> Result<Value, String> {
        let raw = self.fetch_multi_video_model(vid, content_type).await?;
        let model = extract_video_model(&raw, content_type, vid)?;
        self.resolve_model_streams(&model, vid, prefer_h264, quality, allow_lower_quality)
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use std::io::Read;

    fn test_identity() -> Identity {
        Identity {
            device_id: "7000000000000000001".into(),
            iid: "8000000000000000001".into(),
            cdid: "2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d".into(),
        }
    }

    #[test]
    fn extracts_video_model_from_string_and_object() {
        let resp_str = json!({
            "code": 0,
            "data": {
                "short_drama": {
                    "777": {
                        "video_model": "{\"video_list\":{}}"
                    }
                }
            }
        });
        let m1 = extract_video_model(&resp_str, "short_drama", "777").unwrap();
        assert!(m1.get("video_list").is_some());

        let resp_obj = json!({
            "code": 0,
            "data": {
                "video_model_data": {
                    "888": {
                        "video_model": { "video_list": {} }
                    }
                }
            }
        });
        let m2 = extract_video_model(&resp_obj, "short_drama", "888").unwrap();
        assert!(m2.get("video_list").is_some());
    }

    #[test]
    fn extracts_missing_model_and_rejects_business_error() {
        let err_resp = json!({ "code": 1001, "data": {} });
        assert_eq!(
            extract_video_model(&err_resp, "short_drama", "777").unwrap_err(),
            "BUSINESS_REJECTED"
        );
        let missing = json!({ "code": 0, "data": { "short_drama": { "777": {} } } });
        assert_eq!(
            extract_video_model(&missing, "short_drama", "777").unwrap_err(),
            "MISSING_MODEL"
        );
    }

    #[test]
    fn model_from_response_handles_all_shapes() {
        let ok = json!({
            "code": 0,
            "data": { "1004": { "777": { "video_model": "{\"video_list\":{}}" } } }
        });
        assert!(model_from_response(&ok, "1004", "777").unwrap().is_object());
        let fallback_key = json!({
            "Code": 0,
            "data": { "video_model_data": { "777": { "video_model": { "video_list": [] } } } }
        });
        assert!(model_from_response(&fallback_key, "1004", "777").unwrap().is_object());
        let direct = json!({ "code": 0, "data": { "777": { "video_model": { "video_list": {} } } } });
        assert!(model_from_response(&direct, "1004", "777").unwrap().is_object());

        let rejected = json!({ "Code": "1001" });
        assert_eq!(model_from_response(&rejected, "1004", "777").unwrap_err(), "BUSINESS_REJECTED");
        let missing = json!({ "code": 0, "data": { "1004": {} } });
        assert_eq!(model_from_response(&missing, "1004", "777").unwrap_err(), "MISSING_MODEL");
        let bad_json = json!({ "code": 0, "data": { "1004": { "777": { "video_model": "{oops" } } } });
        assert_eq!(model_from_response(&bad_json, "1004", "777").unwrap_err(), "INVALID_RESPONSE");
        let array_model = json!({ "code": 0, "data": { "1004": { "777": { "video_model": "[]" } } } });
        assert_eq!(model_from_response(&array_model, "1004", "777").unwrap_err(), "INVALID_RESPONSE");
    }

    #[test]
    fn parse_fallback_accepts_string_array_and_object() {
        assert_eq!(
            parse_fallback(Some(&json!("https://vod.snssdk.com/info"))),
            "https://vod.snssdk.com/info"
        );
        assert_eq!(
            parse_fallback(Some(&json!("{\"fallback_api\":\"https://vod.snssdk.com/a\"}"))),
            "https://vod.snssdk.com/a"
        );
        assert_eq!(
            parse_fallback(Some(&json!(["https://vod.snssdk.com/b", "x"]))),
            "https://vod.snssdk.com/b"
        );
        assert_eq!(
            parse_fallback(Some(&json!({ "fallback_api": " https://vod.snssdk.com/c " }))),
            "https://vod.snssdk.com/c"
        );
        assert_eq!(parse_fallback(None), "");
    }

    #[test]
    fn checked_url_blocks_non_whitelisted_targets() {
        assert!(checked_url("https://vod.snssdk.com/info?a=1", &FALLBACK_HOSTS).is_ok());
        assert!(checked_url("https://a.b.fqnovel.com:443/x", &FALLBACK_HOSTS).is_ok());
        for bad in [
            "http://vod.snssdk.com/info",
            "https://user@vod.snssdk.com/info",
            "https://vod.snssdk.com:8443/info",
            "https://evilfqnovel.com/info",
            "https://snssdk.com.evil.com/info",
            "https://[::1]/info",
        ] {
            assert_eq!(checked_url(bad, &FALLBACK_HOSTS).unwrap_err(), "SECURITY_BLOCKED", "{}", bad);
        }
    }

    #[test]
    fn inline_video_list_detects_non_empty_containers() {
        assert!(inline_video_list(&json!({ "video_list": { "1": {} } })));
        assert!(inline_video_list(&json!({ "video_list": [{ "a": 1 }] })));
        assert!(!inline_video_list(&json!({ "video_list": {} })));
        assert!(!inline_video_list(&json!({ "video_list": [] })));
        assert!(!inline_video_list(&json!({})));
    }

    #[test]
    fn vid_from_detail_response_picks_numeric_vid_by_index() {
        let resp = json!({
            "code": 0,
            "data": { "video_data": { "series_id": "7716027118269778969", "video_list": [
                { "vid": "7716029213534325784", "vid_index": 1 },
                { "vid": "7716029213534325785", "vid_index": 2 }
            ] } }
        });
        assert_eq!(
            vid_from_detail_response(&resp, "7716027118269778969", 2).unwrap(),
            "7716029213534325785"
        );
        assert_eq!(
            vid_from_detail_response(&resp, "7716027118269778969", 3).unwrap_err(),
            "MISSING_MODEL"
        );
        assert_eq!(
            vid_from_detail_response(&json!({ "code": 1 }), "7716027118269778969", 1).unwrap_err(),
            "BUSINESS_REJECTED"
        );
    }

    #[test]
    fn js_number_matches_js_coercion() {
        assert!(js_number(None).is_nan());
        assert_eq!(js_number(Some(&Value::Null)), 0.0);
        assert_eq!(js_number(Some(&json!(" 12.5 "))), 12.5);
        assert_eq!(js_number(Some(&json!(" "))), 0.0);
        assert!(js_number(Some(&json!("1abc"))).is_nan());
        assert_eq!(js_number(Some(&json!(true))), 1.0);
        assert_eq!(js_number(Some(&json!(false))), 0.0);
    }

    #[test]
    fn set_query_param_replaces_existing_and_keeps_others() {
        assert_eq!(
            set_query_param("https://vod.snssdk.com/info?a=1", "codec_type", "1"),
            "https://vod.snssdk.com/info?a=1&codec_type=1"
        );
        assert_eq!(
            set_query_param("https://vod.snssdk.com/info?codec_type=0&a=1#frag", "codec_type", "1"),
            "https://vod.snssdk.com/info?codec_type=1&a=1#frag"
        );
        assert_eq!(
            set_query_param("https://vod.snssdk.com/info", "force_codec", "h264"),
            "https://vod.snssdk.com/info?force_codec=h264"
        );
    }

    #[test]
    fn apply_body_overrides_supports_dotted_paths() {
        let mut base = json!({
            "biz_param": { "device_level": 1, "flag": 1 },
            "arr": [1],
            "scalar": "x",
        });
        let mut extra = Map::new();
        extra.insert("biz_param.device_level".to_string(), json!(3));
        extra.insert("biz_param.new_field".to_string(), json!("v"));
        extra.insert("scalar.child".to_string(), json!(true));
        extra.insert("arr.child".to_string(), json!(2));
        apply_body_overrides(&mut base, &extra);
        assert_eq!(base["biz_param"]["device_level"], 3);
        assert_eq!(base["biz_param"]["new_field"], "v");
        assert_eq!(base["biz_param"]["flag"], 1);
        assert!(base["scalar"].is_object());
        assert!(base["arr"].is_object());
        assert_eq!(base["arr"]["child"], 2);
    }

    #[test]
    fn validate_fallback_checks_video_id_and_duration() {
        let ok = json!({ "video_id": "123456", "video_duration": 100.4 });
        assert!(validate_fallback(&ok, "123456", 100.0).is_ok());
        assert_eq!(
            validate_fallback(&json!({ "video_id": "654321", "video_duration": 100 }), "123456", 100.0).unwrap_err(),
            "INVALID_RESPONSE"
        );
        assert_eq!(
            validate_fallback(&json!({ "video_id": 123456, "video_duration": 100 }), "123456", 100.0).unwrap_err(),
            "INVALID_RESPONSE"
        );
        assert_eq!(
            validate_fallback(&json!({ "video_id": "123456", "video_duration": 101 }), "123456", 100.0).unwrap_err(),
            "INVALID_RESPONSE"
        );
        assert_eq!(
            validate_fallback(&json!({ "video_id": "123456", "video_duration": 0 }), "123456", 100.0).unwrap_err(),
            "INVALID_RESPONSE"
        );
    }

    #[test]
    fn episode_list_from_detail_response_sorts_dedups_and_normalizes() {
        let resp = json!({
            "code": 0,
            "data": { "video_data": {
                "series_id": 7716027118269778969i64,
                "series_title": "测试短剧",
                "content_type": "1001",
                "series_cover": "https://img.example.com/c.jpg",
                "series_intro": "简介",
                "digg_cnt": 12,
                "video_list": [
                    { "vid": 7716029213534325785i64, "vid_index": 2, "title": "第2集", "disable_play": false, "like_count": 9 },
                    { "vid": "7716029213534325784", "vid_index": 1, "disable_play": true },
                    { "vid": "7716029213534325785", "vid_index": 3 },
                    { "vid": "7716029213534325786" }
                ]
            } }
        });
        let list = episode_list_from_detail_response(&resp, "7716027118269778969", Some("1004")).unwrap();
        assert_eq!(list["total"], 3);
        assert_eq!(list["content_type"], "1004");
        assert_eq!(list["like_count"], 12);
        assert_eq!(list["cover"], "https://img.example.com/c.jpg");
        assert_eq!(list["source"], "app");
        assert!(list["web_accessible_episodes"].is_null());
        let eps = list["episodes"].as_array().unwrap();
        assert_eq!(eps.len(), 3);
        assert_eq!(eps[0]["vid"], "7716029213534325784");
        assert_eq!(eps[0]["vid_index"], 1);
        assert_eq!(eps[0]["locked"], true);
        assert_eq!(eps[0]["content_type"], "1004");
        assert_eq!(eps[0]["cover"], "https://img.example.com/c.jpg");
        assert!(eps[0].get("like_count").is_none());
        assert_eq!(eps[1]["vid"], "7716029213534325785");
        assert_eq!(eps[1]["vid_index"], 2);
        assert_eq!(eps[1]["like_count"], 9);
        assert_eq!(eps[2]["vid"], "7716029213534325786");
        assert_eq!(eps[2]["vid_index"], 4);
        assert_eq!(eps[2]["series_title"], "测试短剧");

        let bad_sid = json!({"code":0,"data":{"video_data":{"series_id":"1","video_list":[{"vid":"7716029213534325784"}]}}});
        assert_eq!(
            episode_list_from_detail_response(&bad_sid, "7716027118269778969", None).unwrap_err(),
            "INVALID_RESPONSE"
        );
        let bad_vid = json!({"code":0,"data":{"video_data":{"series_id":"7716027118269778969","video_list":[{"vid":"v1_abc"}]}}});
        assert_eq!(
            episode_list_from_detail_response(&bad_vid, "7716027118269778969", None).unwrap_err(),
            "INVALID_RESPONSE"
        );
        let empty = json!({"code":0,"data":{"video_data":{"series_id":"7716027118269778969","video_list":[]}}});
        assert_eq!(
            episode_list_from_detail_response(&empty, "7716027118269778969", None).unwrap_err(),
            "INVALID_RESPONSE"
        );
        assert_eq!(
            episode_list_from_detail_response(&resp, "abc", None).unwrap_err(),
            "INVALID_OPTIONS"
        );
    }

    #[test]
    fn source_policy_overrides_and_reorders_routes() {
        let policy = json!({ "revision": 7, "routes": [
            { "id": "legacy", "enabled": false },
            { "id": "model_0", "order": 1, "auth": "v5",
              "url": "https://api5-normal-sinfonlinec.fqnovel.com/novel/player/video_model/v1/",
              "values": { "device_level": "9", "extra_flag": "on" },
              "body": { "biz_param.source": 42 },
              "headers": { "user-agent": "custom-ua", "accept": "application/custom" },
              "field21": 1234 }
        ]});
        let routes =
            prepare_routes_with_policy(&test_identity(), "7716029213534325784", "1004", &policy).unwrap();
        assert!(routes.iter().all(|r| r.id != "legacy"));
        assert_eq!(routes[0].id, "model_0");
        assert_eq!(routes[0].base, "https://api5-normal-sinfonlinec.fqnovel.com/novel/player/video_model/v1/");
        let value_of = |route: &RouteCandidate, key: &str| {
            route.values.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone())
        };
        assert_eq!(value_of(&routes[0], "device_level").as_deref(), Some("9"));
        assert_eq!(value_of(&routes[0], "extra_flag").as_deref(), Some("on"));
        assert_eq!(routes[0].user_agent.as_deref(), Some("custom-ua"));
        assert_eq!(routes[0].accept.as_deref(), Some("application/custom"));
        assert_eq!(routes[0].field21, 1234);
        let body = routes[0].body.as_ref().unwrap();
        let mut decoder = GzDecoder::new(&body[..]);
        let mut text = String::new();
        decoder.read_to_string(&mut text).unwrap();
        let payload: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(payload["biz_param"]["source"], 42);
        assert_eq!(payload["biz_param"]["device_level"], 3);
        let ids: Vec<&str> = routes.iter().map(|r| r.id).collect();
        assert_eq!(
            ids,
            vec!["model_0", "preload_current", "video_tab", "player_b", "player_a", "model_1"]
        );
    }

    #[test]
    fn legacy_route_uses_player_signature_headers() {
        let routes = prepare_routes_with_policy(
            &test_identity(),
            "7716029213534325784",
            "1004",
            &json!({ "revision": 0, "routes": [] }),
        )
        .unwrap();
        let legacy = routes.iter().find(|r| r.id == "legacy").unwrap();
        let built = build_route_request(legacy).unwrap();
        assert!(built.url.starts_with(
            "https://api5-normal-sinfonlineb.fqnovel.com/novel/player/multi_video_model/v1/?ac=wifi&channel=update_64&aid=8662"
        ));
        assert!(built.url.contains("&ts=") && built.url.contains("&_rticket="));
        let header = |built: &BuiltRequest, name: &str| {
            built
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| v.clone())
        };
        assert_eq!(header(&built, "x-ss-dp").as_deref(), Some("8662"));
        assert!(header(&built, "x-argus").is_some_and(|v| v.len() > 20));
        assert!(header(&built, "x-ladon").is_some_and(|v| v.len() > 8));
        assert!(header(&built, "x-khronos").is_some());
        assert!(header(&built, "x-ss-req-ticket").is_some());
        assert!(header(&built, "x-ss-stub").is_some());
        assert_eq!(header(&built, "Connection").as_deref(), Some("close"));
        assert_eq!(header(&built, "sdk-version").as_deref(), Some("2"));
        assert_eq!(header(&built, "Content-Encoding").as_deref(), Some("gzip"));
        assert!(header(&built, "User-Agent").is_some_and(|v| v.starts_with("com.phoenix.read/71332")));
        assert!(built.body.is_some());

        let preload = routes.iter().find(|r| r.id == "preload_current").unwrap();
        let v5 = build_route_request(preload).unwrap();
        assert_eq!(header(&v5, "User-Agent").as_deref(), Some("okhttp/4.12.0"));
        assert!(header(&v5, "x-khronos").is_some());
        assert!(header(&v5, "x-medusa").is_some());
        assert!(v5.url.starts_with(PRELOAD_API));

        let tab = routes.iter().find(|r| r.id == "video_tab").unwrap();
        let tab_req = build_route_request(tab).unwrap();
        assert!(tab_req.body.is_none());
        assert!(header(&tab_req, "User-Agent").is_some_and(|v| v.contains("/73932")));
    }
}

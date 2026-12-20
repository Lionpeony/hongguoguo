//! 动态取源策略（Ed25519 验签，对齐 `src/native/source-pack.js` 与 `source-policy.js`）。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::core::NativeState;
use crate::downloads::write_json_atomic;

const DEFAULT_URL: &str =
    "https://raw.githubusercontent.com/jackotom/hongguo-drama/main/source-packs/hongguo-playback.pack.json";
const CDN_URL: &str =
    "https://cdn.jsdelivr.net/gh/jackotom/hongguo-drama@main/source-packs/hongguo-playback.pack.json";
const FASTLY_URL: &str =
    "https://fastly.jsdelivr.net/gh/jackotom/hongguo-drama@main/source-packs/hongguo-playback.pack.json";
const MIRRORS: [&str; 3] = [DEFAULT_URL, CDN_URL, FASTLY_URL];
const CHECK_INTERVAL_MS: u64 = 6 * 60 * 60 * 1000;
const MAX_PACK_BYTES: usize = 256 * 1024;
const PACK_FORMAT: u64 = 2;
const ACTIVE_KEY_ID: &str = "primary-2026-11";
const STANDBY_KEY_ID: &str = "standby-2026-11";
const ACTIVE_KEY_DER_B64: &str = "MCowBQYDK2VwAyEAjuRI96E/T54X9FP806UEfoS1cwnWPsvPAnePBFSWA6M=";
const STANDBY_KEY_DER_B64: &str = "MCowBQYDK2VwAyEA+WpDTdstYLrCl9EdDwtSV1PrwojElbPnOZk1LoXwnEU=";
const ROUTE_IDS: [&str; 7] = [
    "preload_current",
    "video_tab",
    "player_b",
    "player_a",
    "model_0",
    "model_1",
    "legacy",
];
const SAFE_HOSTS: [&str; 2] = ["fqnovel.com", "snssdk.com"];
const PROTECTED_QUERY_FIELDS: [&str; 5] = ["iid", "cdid", "device_id", "ts", "_rticket"];

static ACTIVE_POLICY: Mutex<Option<Value>> = Mutex::new(None);
static OPERATION_LOCK: Mutex<()> = Mutex::new(());

fn bunded_envelope() -> Option<Value> {
    let raw = include_str!("../../source-packs/hongguo-playback.pack.json");
    serde_json::from_str::<Value>(raw).ok()
}

// ===== 时间解析 =====

fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 解析 ISO 8601 日期时间为 Unix 毫秒（支持 Z 与 ±HH:MM 偏移）。
fn parse_iso_ms(input: &str) -> Option<i64> {
    let s = input.trim();
    if s.len() < 10 {
        return None;
    }
    let bytes = s.as_bytes();
    let year: i64 = s.get(0..4)?.parse().ok()?;
    if bytes[4] != b'-' {
        return None;
    }
    let month: i64 = s.get(5..7)?.parse().ok()?;
    if bytes[7] != b'-' {
        return None;
    }
    let day: i64 = s.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let max_day = match month {
        2 => if is_leap(year) { 29 } else { 28 },
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if day > max_day {
        return None;
    }
    let mut rest = &s[10..];
    let mut hour = 0i64;
    let mut minute = 0i64;
    let mut second = 0i64;
    let mut millis = 0i64;
    let mut tz_offset_min = 0i64;
    if !rest.is_empty() {
        if !(rest.starts_with('T') || rest.starts_with('t') || rest.starts_with(' ')) {
            return None;
        }
        rest = &rest[1..];
        if rest.len() < 5 {
            return None;
        }
        hour = rest.get(0..2)?.parse().ok()?;
        if rest.as_bytes()[2] != b':' {
            return None;
        }
        minute = rest.get(3..5)?.parse().ok()?;
        rest = &rest[5..];
        if hour > 24 || minute > 59 || (hour == 24 && minute > 0) {
            return None;
        }
        if rest.starts_with(':') {
            second = rest.get(1..3)?.parse().ok()?;
            if second > 59 {
                return None;
            }
            rest = &rest[3..];
            if rest.starts_with('.') {
                let frac_digits: String = rest[1..].chars().take_while(|c| c.is_ascii_digit()).collect();
                if frac_digits.is_empty() {
                    return None;
                }
                let mut frac = frac_digits.clone();
                while frac.len() < 3 {
                    frac.push('0');
                }
                millis = frac[..3].parse().ok()?;
                rest = &rest[1 + frac_digits.len()..];
            }
        }
        if rest.is_empty() || rest == "Z" || rest == "z" {
            // UTC
        } else if rest.starts_with('+') || rest.starts_with('-') {
            let sign = if rest.starts_with('-') { -1 } else { 1 };
            let tz = &rest[1..];
            let tz_h: i64 = tz.get(0..2)?.parse().ok()?;
            let tz_m: i64 = match tz.as_bytes().get(2) {
                Some(b':') => tz.get(3..5)?.parse().ok()?,
                None if tz.len() == 4 => tz.get(2..4)?.parse().ok()?,
                _ => return None,
            };
            if tz_h > 23 || tz_m > 59 {
                return None;
            }
            tz_offset_min = sign * (tz_h * 60 + tz_m);
        } else {
            return None;
        }
    }
    let days = days_from_civil(year, month, day);
    let secs = days * 86400 + hour * 3600 + minute * 60 + second;
    let utc = secs - tz_offset_min * 60;
    Some(utc * 1000 + millis)
}

fn format_iso_ms(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        y,
        m,
        d,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60,
        millis
    )
}

fn now_ms() -> i64 {
    crate::runtime::current_timestamp_ms() as i64
}

// ===== 规范化策略 =====

fn err(msg: &str) -> String {
    msg.to_string()
}

fn is_safe_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    SAFE_HOSTS
        .iter()
        .any(|safe| host == *safe || host.ends_with(&format!(".{}", safe)))
}

fn safe_url(value: &str) -> Result<String, String> {
    let url = tauri::Url::parse(value)
        .map_err(|_| err("动态取源地址不是受支持的红果官方 HTTPS 域名"))?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.query().map_or(true, |q| q.is_empty())
        || !url.fragment().map_or(true, |f| f.is_empty())
        || url.port().map_or(false, |p| p != 443)
        || url.host_str().map_or(true, |h| !is_safe_host(h))
    {
        return Err(err("动态取源地址不是受支持的红果官方 HTTPS 域名"));
    }
    Ok(url.as_str().to_string())
}

fn safe_map(value: Option<&Value>, label: &str) -> Result<Map<String, Value>, String> {
    let mut out = Map::new();
    let Some(v) = value else {
        return Ok(out);
    };
    if v.is_null() {
        return Ok(out);
    }
    let obj = v
        .as_object()
        .ok_or_else(|| format!("{}必须为对象", label))?;
    if obj.len() > 40 {
        return Err(format!("{}字段过多", label));
    }
    for (key, raw) in obj {
        let valid_key = !key.is_empty()
            && key.len() <= 80
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'));
        if !valid_key
            || key
                .split('.')
                .any(|part| matches!(part, "__proto__" | "prototype" | "constructor"))
        {
            return Err(format!("{}字段名无效", label));
        }
        if label == "查询字段" && PROTECTED_QUERY_FIELDS.contains(&key.as_str()) {
            return Err(format!("不允许动态覆盖身份或时间字段 {}", key));
        }
        let text = match raw {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            Value::Bool(b) => b.to_string(),
            _ => return Err(format!("{}字段值类型无效", label)),
        };
        if text.chars().count() > 256 || text.contains('\r') || text.contains('\n') || text.contains('\0') {
            return Err(format!("{}字段值无效", label));
        }
        out.insert(key.clone(), raw.clone());
    }
    Ok(out)
}

fn safe_headers(value: Option<&Value>) -> Result<Map<String, Value>, String> {
    let map = safe_map(value, "请求头")?;
    let mut out = Map::new();
    for (key, raw) in map {
        let name = key.to_ascii_lowercase();
        if name != "user-agent" && name != "accept" {
            return Err(format!("不允许动态修改请求头 {}", key));
        }
        let text = match &raw {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            Value::Bool(b) => b.to_string(),
            _ => String::new(),
        };
        out.insert(name, Value::String(text));
    }
    Ok(out)
}

fn number_as_js_string(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                Some(0.0)
            } else {
                t.parse::<f64>().ok()
            }
        }
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        Value::Null => Some(0.0),
        _ => None,
    }
}

fn normalize_policy(input: &Value) -> Result<Value, String> {
    let obj = input
        .as_object()
        .ok_or_else(|| err("动态取源策略格式无效"))?;
    let revision = obj.get("revision").and_then(number_as_js_string).unwrap_or(0.0);
    if !revision.is_finite() || revision.fract() != 0.0 || revision < 1.0 || revision > 1_000_000_000.0 {
        return Err(err("动态取源策略版本无效"));
    }
    let routes_raw = match obj.get("routes") {
        Some(Value::Array(arr)) => arr.clone(),
        _ => Vec::new(),
    };
    if routes_raw.len() > ROUTE_IDS.len() {
        return Err(err("动态取源入口数量过多"));
    }
    let mut seen: Vec<String> = Vec::new();
    let mut routes: Vec<Value> = Vec::new();
    for route in &routes_raw {
        let robj = route
            .as_object()
            .ok_or_else(|| err("动态取源入口不支持"))?;
        let id = robj
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| ROUTE_IDS.contains(id))
            .ok_or_else(|| err("动态取源入口不支持"))?;
        if seen.iter().any(|s| s == id) {
            return Err(err("动态取源入口重复"));
        }
        seen.push(id.to_string());
        let order = match robj.get("order") {
            None | Some(Value::Null) => 100.0,
            Some(v) => number_as_js_string(v).ok_or_else(|| err("动态取源入口顺序无效"))?,
        };
        if !order.is_finite() || order.fract() != 0.0 || order < 0.0 || order > 1000.0 {
            return Err(err("动态取源入口顺序无效"));
        }
        let auth = match robj.get("auth") {
            None | Some(Value::Null) => "v5".to_string(),
            Some(v) => {
                let s = match v {
                    Value::String(s) => s.clone(),
                    Value::Number(n) => n.to_string(),
                    Value::Bool(b) => b.to_string(),
                    _ => String::new(),
                };
                if s.is_empty() { "v5".to_string() } else { s }
            }
        };
        if !matches!(auth.as_str(), "v5" | "player" | "none") {
            return Err(err("动态取源签名方式不支持"));
        }
        let mut out = Map::new();
        out.insert("id".to_string(), json!(id));
        out.insert("enabled".to_string(), json!(robj.get("enabled").and_then(Value::as_bool) != Some(false)));
        out.insert("order".to_string(), json!(order as i64));
        out.insert("auth".to_string(), json!(auth));
        if let Some(url) = robj.get("url").filter(|v| !v.is_null()) {
            let url_str = match url {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            if !url_str.is_empty() {
                out.insert("url".to_string(), json!(safe_url(&url_str)?));
            }
        }
        if let Some(values) = robj.get("values").filter(|v| !v.is_null()) {
            out.insert("values".to_string(), Value::Object(safe_map(Some(values), "查询字段")?));
        }
        if let Some(body) = robj.get("body").filter(|v| !v.is_null()) {
            out.insert("body".to_string(), Value::Object(safe_map(Some(body), "请求正文字段")?));
        }
        if let Some(headers) = robj.get("headers").filter(|v| !v.is_null()) {
            out.insert("headers".to_string(), Value::Object(safe_headers(Some(headers))?));
        }
        if let Some(f21) = robj.get("field21").filter(|v| !v.is_null()) {
            let n = number_as_js_string(f21).unwrap_or(0.0);
            let n = if n.is_finite() { n } else { 0.0 };
            out.insert("field21".to_string(), json!(n.max(0.0).min(1_000_000.0)));
        }
        routes.push(Value::Object(out));
    }
    Ok(json!({ "revision": revision as i64, "routes": routes }))
}

fn set_active_policy(policy: Option<Value>) {
    let normalized = match policy {
        Some(p) => normalize_policy(&p).unwrap_or_else(|_| json!({ "revision": 0, "routes": [] })),
        None => json!({ "revision": 0, "routes": [] }),
    };
    *ACTIVE_POLICY.lock().unwrap_or_else(|e| e.into_inner()) = Some(normalized);
}

#[allow(dead_code)]
pub fn current_policy() -> Value {
    ACTIVE_POLICY
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .unwrap_or_else(|| json!({ "revision": 0, "routes": [] }))
}

// ===== 验签与校验 =====

fn public_key_bytes(b64: &str) -> Result<[u8; 32], String> {
    let der = BASE64_STD.decode(b64).map_err(|_| err("取源更新包密钥无效"))?;
    if der.len() < 32 {
        return Err(err("取源更新包密钥无效"));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&der[der.len() - 32..]);
    Ok(out)
}

fn canonicalize(value: &Value) -> String {
    match value {
        Value::Array(arr) => {
            let parts: Vec<String> = arr.iter().map(canonicalize).collect();
            format!("[{}]", parts.join(","))
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys
                .iter()
                .map(|k| {
                    let key_json = serde_json::to_string(k.as_str()).unwrap_or_else(|_| "\"\"".to_string());
                    format!("{}:{}", key_json, canonicalize(&map[*k]))
                })
                .collect();
            format!("{{{}}}", parts.join(","))
        }
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                let f = n.as_f64().unwrap_or(0.0);
                if f == 0.0 {
                    "0".to_string()
                } else {
                    let s = format!("{}", f);
                    s
                }
            }
        }
        other => serde_json::to_string(other).unwrap_or_else(|_| "null".to_string()),
    }
}

fn key_for_id(key_id: &str) -> Option<&'static str> {
    match key_id {
        ACTIVE_KEY_ID => Some(ACTIVE_KEY_DER_B64),
        STANDBY_KEY_ID => Some(STANDBY_KEY_DER_B64),
        _ => None,
    }
}

fn decode_envelope(envelope: &Value) -> Result<Value, String> {
    let obj = envelope
        .as_object()
        .ok_or_else(|| err("取源更新包格式无效"))?;
    if obj.get("format").and_then(Value::as_u64) != Some(PACK_FORMAT) {
        return Err(err("取源更新包格式无效"));
    }
    let payload_b64 = obj
        .get("payload")
        .and_then(Value::as_str)
        .ok_or_else(|| err("取源更新包缺少签名"))?;
    let signature_b64 = obj
        .get("signature")
        .and_then(Value::as_str)
        .ok_or_else(|| err("取源更新包缺少签名"))?;
    let key_id = obj
        .get("keyId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| err("取源更新包缺少签名"))?;
    let key_der = key_for_id(key_id).ok_or_else(|| err("取源更新包使用了未知签名密钥"))?;
    if payload_b64.len() > MAX_PACK_BYTES * 2 || signature_b64.len() > 256 {
        return Err(err("取源更新包过大"));
    }
    let raw = BASE64_STD
        .decode(payload_b64)
        .map_err(|_| err("取源更新包格式无效"))?;
    if raw.is_empty() || raw.len() > MAX_PACK_BYTES {
        return Err(err("取源更新包过大"));
    }
    let sig = BASE64_STD
        .decode(signature_b64)
        .map_err(|_| err("取源更新包签名校验失败"))?;
    let key = public_key_bytes(key_der)?;
    UnparsedPublicKey::new(&ED25519, key.as_slice())
        .verify(&raw, &sig)
        .map_err(|_| err("取源更新包签名校验失败"))?;
    let raw_text = String::from_utf8(raw).map_err(|_| err("取源更新包内容不是有效 JSON"))?;
    let payload: Value =
        serde_json::from_str(&raw_text).map_err(|_| err("取源更新包内容不是有效 JSON"))?;
    if canonicalize(&payload) != raw_text {
        return Err(err("取源更新包不是规范 JSON"));
    }
    if payload.get("keyId").and_then(Value::as_str) != Some(key_id) {
        return Err(err("取源更新包签名密钥标识不一致"));
    }
    Ok(payload)
}

fn validate_pack(payload: &Value, now: i64) -> Result<Value, String> {
    let obj = payload
        .as_object()
        .ok_or_else(|| err("取源更新包类型无效"))?;
    if obj.get("format").and_then(Value::as_u64) != Some(PACK_FORMAT)
        || obj.get("id").and_then(Value::as_str) != Some("hongguo-playback")
    {
        return Err(err("取源更新包类型无效"));
    }
    let key_id = obj
        .get("keyId")
        .and_then(Value::as_str)
        .filter(|k| key_for_id(k).is_some())
        .ok_or_else(|| err("取源更新包密钥标识无效"))?;
    let revision_f = obj
        .get("revision")
        .and_then(number_as_js_string)
        .ok_or_else(|| err("取源更新包版本无效"))?;
    if !revision_f.is_finite()
        || revision_f.fract() != 0.0
        || revision_f < 1.0
        || revision_f > 9_007_199_254_740_991.0
    {
        return Err(err("取源更新包版本无效"));
    }
    let revision = revision_f as i64;
    let issued_raw = obj
        .get("issuedAt")
        .and_then(Value::as_str)
        .ok_or_else(|| err("取源更新包发布时间无效"))?;
    let issued_ms = parse_iso_ms(issued_raw).ok_or_else(|| err("取源更新包发布时间无效"))?;
    let mut expires_out: Option<String> = None;
    if let Some(exp) = obj.get("expiresAt").filter(|v| !v.is_null()) {
        let exp_str = exp.as_str().ok_or_else(|| err("取源更新包已过期"))?;
        let exp_ms = parse_iso_ms(exp_str).ok_or_else(|| err("取源更新包已过期"))?;
        if exp_ms <= now {
            return Err(err("取源更新包已过期"));
        }
        expires_out = Some(format_iso_ms(exp_ms));
    }
    let routes = obj
        .get("policy")
        .and_then(|p| p.get("routes"))
        .cloned()
        .unwrap_or(Value::Null);
    let policy = normalize_policy(&json!({ "revision": revision, "routes": routes }))?;
    let mut out = Map::new();
    out.insert("format".to_string(), json!(PACK_FORMAT));
    out.insert("id".to_string(), json!("hongguo-playback"));
    out.insert("keyId".to_string(), json!(key_id));
    out.insert("revision".to_string(), json!(revision));
    out.insert("issuedAt".to_string(), json!(format_iso_ms(issued_ms)));
    if let Some(exp) = expires_out {
        out.insert("expiresAt".to_string(), json!(exp));
    }
    out.insert("policy".to_string(), policy);
    Ok(Value::Object(out))
}

fn parse_pack(envelope: &Value, source: &str, now: i64) -> Result<Value, String> {
    let payload = decode_envelope(envelope)?;
    let validated = validate_pack(&payload, now)?;
    let mut out = validated.as_object().cloned().unwrap_or_default();
    out.insert("source".to_string(), json!(source));
    out.insert("envelope".to_string(), envelope.clone());
    Ok(Value::Object(out))
}

// ===== 记录文件 =====

fn record_path(user_data: &Path) -> PathBuf {
    user_data.join("source-packs.json")
}

fn default_record() -> Value {
    json!({
        "enabled": true,
        "activeEnvelope": null,
        "activeSource": "embedded",
        "previousEnvelope": null,
        "previousSource": "",
        "lastCheckAt": 0,
        "suppressAutoThroughRevision": 0,
        "error": "",
    })
}

fn read_record(user_data: &Path) -> Value {
    let mut record = default_record();
    if let Ok(text) = fs::read_to_string(record_path(user_data)) {
        if let Ok(Value::Object(saved)) = serde_json::from_str::<Value>(&text) {
            if let Some(obj) = record.as_object_mut() {
                for (k, v) in saved {
                    obj.insert(k, v);
                }
            }
        }
    }
    record
}

fn write_record(user_data: &Path, record: &Value) -> Result<(), String> {
    write_json_atomic(&record_path(user_data), record)
}

/// 由记录和内置包解析当前生效的 pack。
fn resolve_active(record: &Value, now: i64) -> Option<Value> {
    let saved = record
        .get("activeEnvelope")
        .filter(|v| !v.is_null())
        .and_then(|e| parse_pack(e, record.get("activeSource").and_then(Value::as_str).unwrap_or("saved"), now).ok());
    let bundled = bunded_envelope().and_then(|e| parse_pack(&e, "embedded", now).ok());
    match (saved, bundled) {
        (Some(s), Some(b)) => {
            let sr = s.get("revision").and_then(Value::as_i64).unwrap_or(0);
            let br = b.get("revision").and_then(Value::as_i64).unwrap_or(0);
            if br >= sr {
                Some(b)
            } else {
                Some(s)
            }
        }
        (Some(s), None) => Some(s),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    }
}

fn public_status(record: &Value, active: Option<&Value>, extra: Value) -> Value {
    let mut out = Map::new();
    let enabled = record.get("enabled").and_then(Value::as_bool) != Some(false);
    out.insert("success".to_string(), json!(true));
    out.insert("enabled".to_string(), json!(enabled));
    out.insert(
        "revision".to_string(),
        json!(active.and_then(|a| a.get("revision")).and_then(Value::as_i64).unwrap_or(0)),
    );
    out.insert(
        "issuedAt".to_string(),
        json!(active.and_then(|a| a.get("issuedAt")).and_then(Value::as_str).unwrap_or("")),
    );
    out.insert(
        "source".to_string(),
        json!(active.and_then(|a| a.get("source")).and_then(Value::as_str).unwrap_or("embedded")),
    );
    out.insert(
        "keyId".to_string(),
        json!(active.and_then(|a| a.get("keyId")).and_then(Value::as_str).unwrap_or("")),
    );
    out.insert(
        "lastCheckAt".to_string(),
        json!(record.get("lastCheckAt").and_then(Value::as_u64).unwrap_or(0)),
    );
    out.insert(
        "canRollback".to_string(),
        json!(record.get("previousEnvelope").map_or(false, |v| !v.is_null())),
    );
    out.insert(
        "suppressedRevision".to_string(),
        json!(record.get("suppressAutoThroughRevision").and_then(Value::as_u64).unwrap_or(0)),
    );
    out.insert(
        "error".to_string(),
        json!(record.get("error").and_then(Value::as_str).unwrap_or("")),
    );
    if let Some(extra_obj) = extra.as_object() {
        for (k, v) in extra_obj {
            out.insert(k.clone(), v.clone());
        }
    }
    Value::Object(out)
}

fn ensure_initialized(app: &AppHandle) {
    let user_data = app.state::<NativeState>().paths.user_data.clone();
    let mut record = read_record(&user_data);
    let now = now_ms();
    let active = resolve_active(&record, now);
    let had_saved = record.get("activeEnvelope").map_or(false, |v| !v.is_null());
    let saved_pack = record
        .get("activeEnvelope")
        .filter(|v| !v.is_null())
        .and_then(|e| parse_pack(e, record.get("activeSource").and_then(Value::as_str).unwrap_or("saved"), now).ok());
    let bundled_pack = bunded_envelope().and_then(|e| parse_pack(&e, "embedded", now).ok());
    if let (Some(b), Some(a)) = (&bundled_pack, &active) {
        let upgraded = !had_saved || saved_pack.is_none()
            || a.get("source").and_then(Value::as_str) == Some("embedded")
                && b.get("revision").and_then(Value::as_i64).unwrap_or(0)
                    > saved_pack.as_ref().and_then(|s| s.get("revision")).and_then(Value::as_i64).unwrap_or(0);
        if upgraded {
            if let (Some(obj), Some(env)) = (record.as_object_mut(), b.get("envelope")) {
                obj.insert("activeEnvelope".to_string(), env.clone());
                obj.insert("activeSource".to_string(), json!("embedded"));
            }
            if had_saved && saved_pack.as_ref().and_then(|s| s.get("revision")).and_then(Value::as_i64).unwrap_or(0)
                < b.get("revision").and_then(Value::as_i64).unwrap_or(0)
            {
                let _ = write_record(&user_data, &record);
            }
        }
    }
    set_active_policy(active.as_ref().and_then(|a| a.get("policy")).cloned());
    // 缓存到全局方便只读访问（记录随文件重读）
    if let Ok(mut slot) = INIT_LOCK.lock() {
        *slot = true;
    }
}

static INIT_LOCK: Mutex<bool> = Mutex::new(false);

fn user_data(app: &AppHandle) -> PathBuf {
    app.state::<NativeState>().paths.user_data.clone()
}

pub fn status(app: &AppHandle) -> Value {
    if !*INIT_LOCK.lock().unwrap_or_else(|e| e.into_inner()) {
        ensure_initialized(app);
    }
    app.state::<NativeState>().store.reload();
    let record = read_record(&user_data(app));
    let active = resolve_active(&record, now_ms());
    public_status(&record, active.as_ref(), json!({}))
}

pub fn set_enabled(app: &AppHandle, enabled: bool) -> Value {
    let _guard = OPERATION_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let user_data = user_data(app);
    let mut record = read_record(&user_data);
    if let Some(obj) = record.as_object_mut() {
        obj.insert("enabled".to_string(), json!(enabled));
        obj.insert("error".to_string(), json!(""));
    }
    if let Err(err) = write_record(&user_data, &record) {
        return json!({ "success": false, "error": err });
    }
    let active = resolve_active(&record, now_ms());
    public_status(&record, active.as_ref(), json!({}))
}

fn sanitize_fetch_error(message: &str) -> String {
    // 移除 URL，避免错误信息泄漏带签名地址
    let mut out = String::new();
    let mut rest = message;
    while let Some(idx) = rest.find("http://").or_else(|| rest.find("https://")) {
        out.push_str(&rest[..idx]);
        out.push_str("[url]");
        let tail = &rest[idx..];
        let end = tail.find(char::is_whitespace).unwrap_or(tail.len());
        rest = &tail[end..];
    }
    out.push_str(rest);
    out.chars().take(200).collect()
}

struct FetchFailure {
    status: Option<u16>,
    timed_out: bool,
    message: String,
}

async fn fetch_pack() -> Result<Value, Vec<FetchFailure>> {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(8000))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return Err(vec![FetchFailure {
                status: None,
                timed_out: false,
                message: e.to_string(),
            }])
        }
    };
    let mut failures = Vec::new();
    for url in MIRRORS {
        let resp = client
            .get(url)
            .header("Accept", "application/json")
            .header("Accept-Encoding", "identity")
            .header("User-Agent", "hongguo-drama-source-pack/2")
            .send()
            .await;
        match resp {
            Ok(r) => {
                let status = r.status();
                if !status.is_success() {
                    failures.push(FetchFailure {
                        status: Some(status.as_u16()),
                        timed_out: false,
                        message: format!("HTTP {}", status.as_u16()),
                    });
                    continue;
                }
                match r.bytes().await {
                    Ok(bytes) => {
                        if bytes.len() > MAX_PACK_BYTES {
                            failures.push(FetchFailure {
                                status: None,
                                timed_out: false,
                                message: "取源更新包过大".to_string(),
                            });
                            continue;
                        }
                        let data: Value = match serde_json::from_slice(&bytes) {
                            Ok(v) => v,
                            Err(_) => {
                                failures.push(FetchFailure {
                                    status: None,
                                    timed_out: false,
                                    message: "取源更新包内容不是有效 JSON".to_string(),
                                });
                                continue;
                            }
                        };
                        match parse_pack(&data, "remote", now_ms()) {
                            Ok(pack) => return Ok(pack),
                            Err(err) => {
                                failures.push(FetchFailure {
                                    status: None,
                                    timed_out: false,
                                    message: err,
                                });
                                continue;
                            }
                        }
                    }
                    Err(err) => {
                        failures.push(FetchFailure {
                            status: None,
                            timed_out: err.is_timeout(),
                            message: err.to_string(),
                        });
                    }
                }
            }
            Err(err) => {
                failures.push(FetchFailure {
                    status: err
                        .status()
                        .map(|s| s.as_u16()),
                    timed_out: err.is_timeout(),
                    message: err.to_string(),
                });
            }
        }
    }
    Err(failures)
}

fn commit(app: &AppHandle, record: Value, active: Option<&Value>) -> Result<Value, String> {
    write_record(&user_data(app), &record)?;
    set_active_policy(active.and_then(|a| a.get("policy")).cloned());
    Ok(record)
}

pub async fn check(app: &AppHandle, force: bool) -> Value {
    let (active, now);
    {
        let _guard = OPERATION_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        if !*INIT_LOCK.lock().unwrap_or_else(|e| e.into_inner()) {
            ensure_initialized(app);
        }
        let user_data = user_data(app);
        let record = read_record(&user_data);
        active = resolve_active(&record, now_ms());
        if record.get("enabled").and_then(Value::as_bool) == Some(false) {
            return public_status(&record, active.as_ref(), json!({ "error": "自动获取播放源已关闭" }));
        }
        now = now_ms();
        if !force {
            let last = record.get("lastCheckAt").and_then(Value::as_i64).unwrap_or(0);
            if now - last < CHECK_INTERVAL_MS as i64 {
                return public_status(&record, active.as_ref(), json!({}));
            }
        }
    }
    let fetched = fetch_pack().await;
    let _guard = OPERATION_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let user_data = user_data(app);
    let _ = now;
    match fetched {
        Ok(next) => {
            // 重新读取记录，避免覆盖期间的用户开关变更
            let mut latest = read_record(&user_data);
            if latest.get("enabled").and_then(Value::as_bool) == Some(false) {
                return public_status(&latest, active.as_ref(), json!({ "error": "自动获取播放源已关闭" }));
            }
            let current_revision = active
                .as_ref()
                .and_then(|a| a.get("revision"))
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let suppressed = latest
                .get("suppressAutoThroughRevision")
                .and_then(Value::as_i64)
                .unwrap_or(0);
            let next_revision = next.get("revision").and_then(Value::as_i64).unwrap_or(0);
            if !force && next_revision <= suppressed {
                if let Some(obj) = latest.as_object_mut() {
                    obj.insert("lastCheckAt".to_string(), json!(now_ms()));
                    obj.insert("error".to_string(), json!(""));
                }
                let _ = write_record(&user_data, &latest);
                return public_status(&latest, active.as_ref(), json!({ "suppressed": true }));
            }
            if next_revision <= current_revision {
                if let Some(obj) = latest.as_object_mut() {
                    obj.insert("lastCheckAt".to_string(), json!(now_ms()));
                    obj.insert("error".to_string(), json!(""));
                }
                let _ = write_record(&user_data, &latest);
                return public_status(&latest, active.as_ref(), json!({ "upToDate": true }));
            }
            let prev_env = active
                .as_ref()
                .and_then(|a| a.get("envelope"))
                .cloned()
                .unwrap_or(Value::Null);
            let prev_source = active
                .as_ref()
                .and_then(|a| a.get("source"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if let Some(obj) = latest.as_object_mut() {
                obj.insert("activeEnvelope".to_string(), next.get("envelope").cloned().unwrap_or(Value::Null));
                obj.insert("activeSource".to_string(), json!("remote"));
                obj.insert("previousEnvelope".to_string(), prev_env);
                obj.insert("previousSource".to_string(), json!(prev_source));
                obj.insert("lastCheckAt".to_string(), json!(now_ms()));
                obj.insert(
                    "suppressAutoThroughRevision".to_string(),
                    if force || next_revision > suppressed { json!(0) } else { json!(suppressed) },
                );
                obj.insert("error".to_string(), json!(""));
            }
            if let Err(err) = commit(app, latest.clone(), Some(&next)) {
                return json!({ "success": false, "error": err });
            }
            let _ = app.emit("source-pack-status", public_status(&latest, Some(&next), json!({ "updated": true })));
            public_status(&latest, Some(&next), json!({ "updated": true }))
        }
        Err(failures) => {
            let all_missing = !failures.is_empty()
                && failures.iter().all(|f| f.status == Some(404));
            let timed_out = failures.iter().any(|f| f.timed_out);
            let message = if all_missing {
                "在线取源策略尚未发布，继续使用当前策略".to_string()
            } else if timed_out {
                "取源更新检查超时，继续使用当前策略".to_string()
            } else {
                let first = failures
                    .first()
                    .map(|f| f.message.clone())
                    .unwrap_or_else(|| "所有取源更新镜像均不可用".to_string());
                if failures.len() >= MIRRORS.len() && first.starts_with("HTTP ") {
                    "所有取源更新镜像均不可用".to_string()
                } else {
                    sanitize_fetch_error(&first)
                }
            };
            let mut latest = read_record(&user_data);
            if let Some(obj) = latest.as_object_mut() {
                obj.insert("lastCheckAt".to_string(), json!(now_ms()));
                obj.insert("error".to_string(), json!(message));
            }
            if current_record_same_start(&latest) {
                // 保留原 active 记录
            }
            let _ = write_record(&user_data, &latest);
            public_status(&latest, active.as_ref(), json!({}))
        }
    }
}

fn current_record_same_start(_record: &Value) -> bool {
    true
}

pub fn rollback(app: &AppHandle) -> Value {
    if !*INIT_LOCK.lock().unwrap_or_else(|e| e.into_inner()) {
        ensure_initialized(app);
    }
    let _guard = OPERATION_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let user_data = user_data(app);
    let mut record = read_record(&user_data);
    let active = resolve_active(&record, now_ms());
    let previous = record
        .get("previousEnvelope")
        .filter(|v| !v.is_null())
        .and_then(|e| {
            parse_pack(
                e,
                record.get("previousSource").and_then(Value::as_str).unwrap_or("saved"),
                now_ms(),
            )
            .ok()
        });
    let Some(previous) = previous else {
        return public_status(&record, active.as_ref(), json!({ "success": false, "error": "没有可回滚的取源策略" }));
    };
    let rolled_back_from = active
        .as_ref()
        .and_then(|a| a.get("revision"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let suppressed = record
        .get("suppressAutoThroughRevision")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(rolled_back_from);
    if let Some(obj) = record.as_object_mut() {
        obj.insert("activeEnvelope".to_string(), previous.get("envelope").cloned().unwrap_or(Value::Null));
        obj.insert(
            "activeSource".to_string(),
            previous.get("source").cloned().unwrap_or(json!("saved")),
        );
        obj.insert("previousEnvelope".to_string(), Value::Null);
        obj.insert("previousSource".to_string(), json!(""));
        obj.insert("suppressAutoThroughRevision".to_string(), json!(suppressed));
        obj.insert("error".to_string(), json!(""));
    }
    if let Err(err) = commit(app, record.clone(), Some(&previous)) {
        return json!({ "success": false, "error": err });
    }
    let res = public_status(&record, Some(&previous), json!({ "rolledBack": true }));
    let _ = app.emit("source-pack-status", res.clone());
    res
}

pub fn start_scheduler(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = source_pack_init(&handle);
        tokio::time::sleep(Duration::from_secs(12)).await;
        loop {
            let _ = check(&handle, false).await;
            tokio::time::sleep(Duration::from_millis(CHECK_INTERVAL_MS)).await;
        }
    });
}

fn source_pack_init(app: &AppHandle) -> bool {
    if !*INIT_LOCK.lock().unwrap_or_else(|e| e.into_inner()) {
        ensure_initialized(app);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_formats_iso_dates() {
        assert_eq!(parse_iso_ms("2026-11-25T12:00:00.000Z"), Some(1795608000000));
        assert_eq!(parse_iso_ms("2026-11-25T12:00:00Z"), Some(1795608000000));
        assert_eq!(parse_iso_ms("2026-11-25T20:00:00+08:00"), Some(1795608000000));
        assert_eq!(format_iso_ms(1795608000000), "2026-11-25T12:00:00.000Z");
        assert_eq!(parse_iso_ms("not-a-date"), None);
    }

    #[test]
    fn canonicalize_sorts_keys() {
        let v = json!({ "b": 1, "a": [true, null, "x"] });
        assert_eq!(canonicalize(&v), "{\"a\":[true,null,\"x\"],\"b\":1}");
    }
}

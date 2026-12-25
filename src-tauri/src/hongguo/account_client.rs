//! 红果账号协议层（纯 Rust 移植自 src/native/account-session.js、account-extras.js、
//! phone-login.js 与 app-source.js 的签名逻辑）。
//!
//! 覆盖：CookieJar、设备/Passport 请求签名、匿名播放设备注册、JSON 响应解析、
//! 官方收藏/收藏夹/观看记录/点赞/预约/消息/创作者解析与写入负载构造。
#![allow(dead_code)]

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aes::cipher::block_padding::NoPadding;
use aes::cipher::{BlockEncryptMut, KeyIvInit};
use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine as _;
use flate2::write::GzEncoder;
use flate2::Compression;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::{Client, Method};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha512};

use super::app_request::{build_medusa, MedusaParams};
use super::app_sign::{branch_of, helios_with_random, x_gorgon_8404};
use super::device::generate_device_id;
use super::http::clean_url;
use super::sign::md5_hex;

pub const WEB_BASE: &str = "https://hongguoduanju.com";
pub const LQ_HOST: &str = "api5-normal-lq.fqnovel.com";
pub const ACCOUNT_READ_HOSTS: [&str; 3] = [
    "api5-normal-sinfonlinea.fqnovel.com",
    "api5-normal-sinfonlineb.fqnovel.com",
    "api5-normal-sinfonlinec.fqnovel.com",
];
pub const PASSPORT_HOSTS: [&str; 3] = [
    "api5-normal-sinfonlineb.fqnovel.com",
    "api5-normal-lq.fqnovel.com",
    "api5-normal-sinfonlinea.fqnovel.com",
];

pub const SEND_CODE_PATH: &str = "/passport/mobile/send_code/v1/";
pub const SMS_LOGIN_PATH: &str = "/passport/mobile/sms_login/";
pub const UPSMS_VERIFY_PATH: &str = "/passport/upsms/verify/";
pub const ACCOUNT_INFO_PATH: &str = "/passport/account/info/v2/";
pub const REGIONS_SETTINGS_URL: &str = "https://is.snssdk.com/service/settings/v3/?app=1&device_platform=android&aid=8662&update_version_code=73932&version_code=73932&app_name=novelread&version_name=7.3.9.32&os=android&ssmix=a&language=zh&manifest_version_code=73932&resolution=1080*2190&host_abi=arm64-v8a";

const SEARCH_UA: &str =
    "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)";
const WEB_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

const ACCOUNT_API_ALLOWLIST: [&str; 18] = [
    "/reading/bookapi/read_history/list/v1/",
    "/reading/bookapi/bookshelf/video/list/v1/",
    "/reading/bookapi/bookshelf/video/info/v1/",
    "/reading/bookapi/bookshelf/video/update/v1/",
    "/reading/bookapi/read_progress/upload/v1/",
    "/reading/distribution/bookshelf_folder/list/v1/",
    "/reading/distribution/bookshelf_folder/detail/v1/",
    "/reading/distribution/bookshelf_folder/update/v1/",
    "/reading/distribution/bookshelf_folder/item/update/v1/",
    "/reading/ugc/action/mget/v",
    "/reading/user/subscribe/list/v0/",
    "/reading/user/subscribe/list/v1/",
    "/reading/user/subscribe/delete/v",
    "/reading/bookapi/search/uncover_subscribe/v",
    "/reading/msgapi/getnewmsggroupcount/v",
    "/reading/msgapi/get_ugc_message/v",
    "/reading/user/profile/get/v",
    "/novel/commentapi/user/profile/v1/",
];
const ACCOUNT_API_EXTRA_ALLOWLIST: [&str; 6] = [
    "/novel/articleapi/do_action/v1/",
    "/novel/commentapi/comment/add/v1/",
    "/novel/commentapi/reply/add/v1/",
    "/novel/commentapi/comment/do_action/v1/",
    "/novel/commentapi/comment/del/v1/",
    "/reading/ugc/action/mget/v",
];

const DEVICE_FIELDS: [(&str, &str); 28] = [
    ("ac", "wifi"),
    ("channel", "update_64"),
    ("aid", "8662"),
    ("app_name", "novelread"),
    ("version_code", "71332"),
    ("version_name", "7.1.3.32"),
    ("device_platform", "android"),
    ("os", "android"),
    ("ssmix", "a"),
    ("device_type", "25053RT47C"),
    ("device_brand", "Redmi"),
    ("language", "zh"),
    ("os_api", "36"),
    ("os_version", "16"),
    ("manifest_version_code", "71332"),
    ("resolution", "1280*2772"),
    ("dpi", "520"),
    ("update_version_code", "71332"),
    ("host_abi", "arm64-v8a"),
    ("dragon_device_type", "phone"),
    ("pv_player", "71332"),
    ("compliance_status", "0"),
    ("need_personal_recommend", "1"),
    ("player_so_load", "1"),
    ("is_android_pad_screen", "0"),
    ("iid", ""),
    ("device_id", ""),
    ("cdid", ""),
];

const PASSPORT_SDK_QUERY: [(&str, &str); 5] = [
    ("cronet_version", "8d40f833_2026-03-03"),
    ("passport-sdk-version", "5051452"),
    ("ttnet_version", "4.2.243.31-douyin"),
    ("use_new_store_region_rule", ""),
    ("use_store_region_cookie", "1"),
];

fn build_passport_sdk_query() -> Vec<(String, String)> {
    vec![
        ("cronet_version".into(), "8d40f833_2026-03-03".into()),
        ("passport-sdk-version".into(), "5051452".into()),
        ("ttnet_version".into(), "4.2.243.31-douyin".into()),
        ("use_new_token_expire_rule".into(), "true".into()),
        ("use_store_region_cookie".into(), "1".into()),
    ]
}

#[derive(Clone, Debug, Default)]
pub struct Identity {
    pub device_id: String,
    pub iid: String,
    pub cdid: String,
}

impl Identity {
    pub fn is_complete(&self) -> bool {
        valid_digits_nonzero(&self.device_id, 1, 30)
            && valid_digits_nonzero(&self.iid, 1, 30)
            && valid_cdid(&self.cdid)
    }
}

#[derive(Clone, Debug)]
pub struct Profile {
    pub id: String,
    pub nickname: String,
}

#[derive(Clone, Debug, Default)]
pub struct Credentials {
    pub cookie: String,
    pub token: String,
    pub device_id: String,
    pub install_id: String,
    pub cdid: String,
    pub auth_source: String,
    pub profile: Option<Profile>,
}

impl Credentials {
    pub fn identity_if_complete(&self) -> Option<Identity> {
        if self.device_id.is_empty() || self.install_id.is_empty() || self.cdid.is_empty() {
            return None;
        }
        let id = Identity {
            device_id: self.device_id.clone(),
            iid: self.install_id.clone(),
            cdid: self.cdid.clone(),
        };
        if id.is_complete() {
            Some(id)
        } else {
            None
        }
    }

    pub fn from_json(value: &Value) -> Option<Credentials> {
        let cookie = value.get("cookie").and_then(Value::as_str)?.trim();
        if cookie.is_empty() {
            return None;
        }
        let text = |key: &str| {
            value
                .get(key)
                .and_then(|v| match v {
                    Value::String(s) => Some(s.clone()),
                    Value::Number(n) => Some(n.to_string()),
                    _ => None,
                })
                .unwrap_or_default()
        };
        Some(Credentials {
            cookie: cookie.to_string(),
            token: text("token"),
            device_id: text("deviceId"),
            install_id: text("installId"),
            cdid: text("cdid"),
            auth_source: text("authSource"),
            profile: value.get("profile").and_then(parse_stored_profile),
        })
    }

    pub fn to_json(&self) -> Value {
        let mut obj = Map::new();
        obj.insert("cookie".into(), json!(self.cookie));
        if !self.token.is_empty() {
            obj.insert("token".into(), json!(self.token));
        }
        if !self.device_id.is_empty() {
            obj.insert("deviceId".into(), json!(self.device_id));
        }
        if !self.install_id.is_empty() {
            obj.insert("installId".into(), json!(self.install_id));
        }
        if !self.cdid.is_empty() {
            obj.insert("cdid".into(), json!(self.cdid));
        }
        if !self.auth_source.is_empty() {
            obj.insert("authSource".into(), json!(self.auth_source));
        }
        if let Some(profile) = &self.profile {
            obj.insert(
                "profile".into(),
                json!({ "id": profile.id, "nickname": profile.nickname }),
            );
        }
        Value::Object(obj)
    }
}

#[derive(Clone, Debug, Default)]
pub struct AccountError {
    pub message: String,
    pub code: String,
    pub status: Option<u16>,
    pub business_code: Option<String>,
    pub captcha_required: bool,
    pub suggest_app_code: bool,
    pub retry_after: Option<u64>,
}

impl AccountError {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            ..Default::default()
        }
    }
    pub fn with_code(message: impl Into<String>, code: &str) -> Self {
        Self {
            message: message.into(),
            code: code.to_string(),
            ..Default::default()
        }
    }
    pub fn with_status(message: impl Into<String>, status: Option<u16>) -> Self {
        Self {
            message: message.into(),
            status,
            ..Default::default()
        }
    }
    pub fn to_failure(&self) -> Value {
        json!({ "success": false, "error": safe_message_str(&self.message, "账号操作失败，请稍后重试") })
    }
}

impl std::fmt::Display for AccountError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

pub type AResult<T> = Result<T, AccountError>;

// ===== 通用辅助 =====

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn next_seed() -> u64 {
    static COUNTER: AtomicU64 = AtomicU64::new(0x9e37_79b9_7f4a_7c15);
    let c = COUNTER.fetch_add(0xbf58_476d_1ce4_e5b9, Ordering::Relaxed);
    let t = now_ms();
    c ^ t.rotate_left(23) ^ ((std::process::id() as u64) << 32)
}

fn random_bytes(len: usize) -> Vec<u8> {
    let mut state = next_seed() ^ 0x2545_f491_4f6c_dd1d;
    let mut out = Vec::with_capacity(len);
    while out.len() < len {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        for b in state.to_le_bytes() {
            if out.len() < len {
                out.push(b);
            }
        }
    }
    out
}

pub fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

pub fn random_hex(len_bytes: usize) -> String {
    hex_encode(&random_bytes(len_bytes))
}

pub fn random_uuid_v4() -> String {
    let mut b = random_bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex_encode(&b);
    format!(
        "{}-{}-{}-{}-{}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

pub fn valid_digits_nonzero(value: &str, min_len: usize, max_len: usize) -> bool {
    let t = value.trim();
    let len = t.chars().count();
    len >= min_len && len <= max_len && t.bytes().all(|b| b.is_ascii_digit()) && t.bytes().any(|b| b != b'0')
}

pub fn valid_digits(value: &str, min_len: usize, max_len: usize) -> bool {
    let t = value.trim();
    let len = t.chars().count();
    len >= min_len && len <= max_len && t.bytes().all(|b| b.is_ascii_digit())
}

pub fn valid_cdid(value: &str) -> bool {
    let t = value.trim();
    t.len() == 36 && t.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

/// 对应 account-extras.js 的 validNumericId（首位非零）。
pub fn valid_numeric_id(value: &str, min_len: usize, max_len: usize) -> String {
    let t = value.trim();
    let len = t.chars().count();
    if len < min_len || len > max_len {
        return String::new();
    }
    let bytes = t.as_bytes();
    if bytes[0] == b'0' || !bytes.iter().all(|b| b.is_ascii_digit()) {
        return String::new();
    }
    t.to_string()
}

pub fn value_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

/// JS `Number(v)` 的近似。null/bool/string 走 JS 规则，对象/数组为 NaN。
pub fn js_number(value: Option<&Value>) -> f64 {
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
        Some(Value::Array(a)) if a.is_empty() => 0.0,
        _ => f64::NAN,
    }
}

fn js_number_is_zero(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::Number(n) => n.as_f64().map_or(false, |v| v == 0.0),
        Value::Bool(b) => !*b,
        Value::String(s) => {
            let t = s.trim();
            t.is_empty() || t.parse::<f64>().map_or(false, |v| v == 0.0)
        }
        Value::Array(a) => a.is_empty(),
        _ => false,
    }
}

pub fn value_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map_or(false, |v| v != 0.0 && !v.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

pub fn slice_chars(input: &str, limit: usize) -> String {
    input.chars().take(limit).collect()
}

pub fn clean_text(value: &str, limit: usize) -> String {
    let mut stripped = String::with_capacity(value.len());
    let mut in_tag = false;
    for ch in value.chars() {
        if in_tag {
            if ch == '>' {
                in_tag = false;
            }
        } else if ch == '<' {
            in_tag = true;
        } else {
            stripped.push(ch);
        }
    }
    let unescaped = stripped
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let collapsed = unescaped.split_whitespace().collect::<Vec<_>>().join(" ");
    slice_chars(&collapsed, limit)
}

fn is_public_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let o = v4.octets();
            let blocked = o[0] == 0
                || o[0] == 10
                || (o[0] == 100 && (o[1] & 0xc0) == 64)
                || o[0] == 127
                || (o[0] == 169 && o[1] == 254)
                || (o[0] == 172 && (o[1] & 0xf0) == 16)
                || (o[0] == 192 && o[1] == 0 && (o[2] == 0 || o[2] == 2))
                || (o[0] == 192 && o[1] == 168)
                || (o[0] == 198 && (o[1] & 0xfe) == 18)
                || (o[0] == 198 && o[1] == 51 && o[2] == 100)
                || (o[0] == 203 && o[1] == 0 && o[2] == 113)
                || o[0] >= 224;
            !blocked
        }
        std::net::IpAddr::V6(v6) => {
            let s = v6.segments();
            // 2000::/3 公网段；排除文档/特殊段
            let first = s[0];
            let global = (first & 0xe000) == 0x2000;
            let blocked = (first == 0x2001 && (s[1] == 0x0db8 || s[1] == 0x0002 || s[1] == 0x0000))
                || (first == 0x2002)
                || (first == 0x3fff && s[1] < 0x1000);
            global && !blocked
        }
    }
}

pub fn is_public_media_url(value: &str) -> bool {
    let Ok(parsed) = tauri::Url::parse(value) else {
        return false;
    };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let host = parsed.host_str().unwrap_or("").trim_end_matches('.').to_ascii_lowercase();
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return is_public_ip(ip);
    }
    if !host.contains('.') {
        return false;
    }
    let blocked = ["localhost", "local", "internal", "lan", "home"]
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{}", suffix)));
    !blocked
}

pub fn clean_cover(value: &str) -> String {
    let text = value.trim();
    if text.is_empty() {
        return String::new();
    }
    let url = if text.starts_with("//") {
        format!("https:{}", text)
    } else {
        text.to_string()
    };
    if !is_public_media_url(&url) {
        return String::new();
    }
    let Ok(parsed) = tauri::Url::parse(&url) else {
        return String::new();
    };
    let path = parsed.path().to_string();
    let is_heic = path.to_ascii_lowercase().ends_with(".heic");
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if is_heic && host.ends_with("-reading-sign.fqnovelpic.com") {
        let source = path.split("~tplv-").next().unwrap_or(&path).to_string();
        return format!("https://p3-novel.byteimg.com{}~tplv-shrink:320:0.webp", source);
    }
    if is_heic {
        return String::new();
    }
    url
}

fn contains_ci(haystack: &str, needle: &str) -> Option<usize> {
    haystack.to_ascii_lowercase().find(&needle.to_ascii_lowercase())
}

fn strip_urls(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let rest = &text[i..];
        if rest.len() >= 7 && rest.as_bytes()[..7].eq_ignore_ascii_case(b"http://") {
            i += 7;
            while i < bytes.len() {
                let Some(c) = text[i..].chars().next() else {
                    break;
                };
                if c.is_whitespace() {
                    break;
                }
                i += c.len_utf8();
            }
            out.push_str("[地址]");
            continue;
        }
        if rest.len() >= 8 && rest.as_bytes()[..8].eq_ignore_ascii_case(b"https://") {
            i += 8;
            while i < bytes.len() {
                let Some(c) = text[i..].chars().next() else {
                    break;
                };
                if c.is_whitespace() {
                    break;
                }
                i += c.len_utf8();
            }
            out.push_str("[地址]");
            continue;
        }
        let Some(ch) = rest.chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

const SENSITIVE_COOKIE_NAMES: [&str; 8] = [
    "sessionid_ss",
    "sessionid",
    "sid_tt",
    "sid_guard",
    "uid_tt_ss",
    "uid_tt",
    "odin_tt",
    "passport_csrf_token",
];

fn redact_cookie_assignments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let rest = &text[i..];
        let mut matched = None;
        for name in SENSITIVE_COOKIE_NAMES {
            if rest.len() > name.len()
                && rest.as_bytes()[..name.len()].eq_ignore_ascii_case(name.as_bytes())
                && rest.as_bytes()[name.len()] == b'='
            {
                let boundary_ok = i == 0 || {
                    let prev = text[..i].chars().next_back().unwrap_or(' ');
                    prev == ';' || prev.is_whitespace()
                };
                if boundary_ok {
                    matched = Some(name);
                    break;
                }
            }
        }
        if let Some(name) = matched {
            out.push_str(name);
            out.push_str("=[已隐藏]");
            i += name.len() + 1;
            while i < bytes.len() {
                let Some(c) = text[i..].chars().next() else {
                    break;
                };
                if c == ';' || c.is_whitespace() {
                    break;
                }
                i += c.len_utf8();
            }
            continue;
        }
        let Some(ch) = rest.chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redact_auth_headers(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        let rest = &text[i..];
        let lower = rest.to_ascii_lowercase();
        let mut matched = None;
        for key in ["cookie", "authorization"] {
            if lower.starts_with(key) {
                let boundary_ok = i == 0 || {
                    let prev = text[..i].chars().next_back().unwrap_or(' ');
                    prev.is_whitespace() || prev == ';' || prev == '('
                };
                if boundary_ok {
                    let mut j = key.len();
                    // \s*:\s*
                    let mut k = j;
                    while k < rest.len() {
                        let Some(c) = rest[k..].chars().next() else {
                            break;
                        };
                        if !c.is_whitespace() {
                            break;
                        }
                        k += c.len_utf8();
                    }
                    if k < rest.len() && rest[k..].starts_with(':') {
                        k += 1;
                        while k < rest.len() {
                            let Some(c) = rest[k..].chars().next() else {
                                break;
                            };
                            if !c.is_whitespace() {
                                break;
                            }
                            k += c.len_utf8();
                        }
                        j = k;
                        matched = Some(j);
                    }
                }
            }
        }
        if let Some(mut j) = matched {
            while j < rest.len() {
                let Some(c) = rest[j..].chars().next() else {
                    break;
                };
                if c == '\r' || c == '\n' {
                    break;
                }
                j += c.len_utf8();
            }
            out.push_str("[已隐藏]");
            i += j;
            continue;
        }
        let Some(ch) = rest.chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn safe_message_str(message: &str, fallback: &str) -> String {
    let base = if message.trim().is_empty() {
        fallback
    } else {
        message
    };
    let step1 = strip_urls(base);
    let step2 = redact_cookie_assignments(&step1);
    let step3 = redact_auth_headers(&step2);
    slice_chars(&step3, 160)
}

pub fn safe_message(error: &AccountError, fallback: &str) -> String {
    safe_message_str(&error.message, fallback)
}

pub fn is_retryable_account_error(err: &AccountError) -> bool {
    if let Some(status) = err.status {
        if [429u16, 502, 503, 504].contains(&status) {
            return true;
        }
    }
    if err.code == "ETIMEDOUT" || err.code == "ECONNABORTED" {
        return true;
    }
    let lower = err.message.to_ascii_lowercase();
    let mut idx = 0;
    while let Some(pos) = lower[idx..].find("http") {
        let mut k = idx + pos + 4;
        while k < lower.len() && lower.as_bytes()[k].is_ascii_whitespace() {
            k += 1;
        }
        for code in ["429", "502", "503", "504"] {
            if lower[k..].starts_with(code) {
                let next = lower[k + 3..].chars().next();
                if next.map_or(true, |c| !c.is_ascii_alphanumeric() && c != '_') {
                    return true;
                }
            }
        }
        idx = k.max(idx + pos + 4);
    }
    false
}

// ===== 编码 =====

pub fn python_url_encode(pairs: &[(String, String)]) -> String {
    fn enc(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for &b in s.as_bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{:02X}", b));
            }
        }
        out
    }
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", enc(k), enc(v)))
        .collect::<Vec<_>>()
        .join("&")
}

pub fn sorted_entries(pairs: Vec<(String, String)>) -> Vec<(String, String)> {
    let mut map: Vec<(String, String)> = Vec::new();
    for (k, v) in pairs {
        if let Some(existing) = map.iter_mut().find(|(key, _)| *key == k) {
            existing.1 = v;
        } else {
            map.push((k, v));
        }
    }
    map.sort_by(|a, b| a.0.cmp(&b.0));
    map
}

pub fn xor_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 2);
    for b in value.as_bytes() {
        out.push_str(&format!("{:02x}", b ^ 0x05));
    }
    out
}

// ===== CookieJar =====

#[derive(Clone, Debug, Default)]
pub struct CookieJar {
    values: Vec<(String, String)>,
}

impl CookieJar {
    pub fn new(header: &str) -> Self {
        let mut jar = CookieJar::default();
        for pair in header.split(';') {
            if let Some(at) = pair.find('=') {
                if at > 0 {
                    jar.set(pair[..at].trim(), pair[at + 1..].trim());
                }
            }
        }
        jar
    }
    pub fn set(&mut self, key: &str, value: &str) {
        if let Some(existing) = self.values.iter_mut().find(|(k, _)| k == key) {
            existing.1 = value.to_string();
        } else {
            self.values.push((key.to_string(), value.to_string()));
        }
    }
    pub fn get(&self, key: &str) -> Option<&str> {
        self.values.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
    pub fn has(&self, key: &str) -> bool {
        self.values.iter().any(|(k, _)| k == key)
    }
    pub fn absorb(&mut self, headers: &HeaderMap) {
        for value in headers.get_all(reqwest::header::SET_COOKIE).iter() {
            if let Ok(line) = value.to_str() {
                let pair = line.split(';').next().unwrap_or("");
                if let Some(at) = pair.find('=') {
                    if at > 0 {
                        self.set(pair[..at].trim(), pair[at + 1..].trim());
                    }
                }
            }
        }
    }
    pub fn header(&self) -> String {
        self.values
            .iter()
            .filter(|(k, v)| !k.is_empty() && !v.is_empty())
            .map(|(k, v)| format!("{}={}", k, v))
            .collect::<Vec<_>>()
            .join("; ")
    }
    pub fn has_session(&self) -> bool {
        self.has("sessionid") || self.has("sessionid_ss")
    }
}

// ===== 手机号 / 区号 =====

#[derive(Clone, Debug)]
pub struct RegionRow {
    pub code: String,
    pub name: String,
    pub iso: String,
    pub min: u32,
    pub max: u32,
}

impl RegionRow {
    pub fn to_json(&self) -> Value {
        json!({ "code": self.code, "name": self.name, "iso": self.iso, "min": self.min, "max": self.max })
    }
}

pub fn default_login_regions() -> Vec<RegionRow> {
    let raw: [(&str, &str, &str, u32, u32); 14] = [
        ("86", "中国大陆", "cn", 11, 11),
        ("852", "中国香港", "cn-hk", 8, 8),
        ("853", "中国澳门", "cn-mo", 8, 8),
        ("886", "中国台湾", "cn-tw", 9, 10),
        ("60", "马来西亚", "my", 9, 10),
        ("65", "新加坡", "sg", 8, 8),
        ("62", "印度尼西亚", "id", 10, 13),
        ("95", "缅甸", "mm", 9, 10),
        ("63", "菲律宾", "ph", 7, 10),
        ("84", "越南", "vn", 9, 10),
        ("855", "柬埔寨", "kh", 8, 9),
        ("81", "日本", "jp", 9, 11),
        ("82", "韩国", "kr", 8, 11),
        ("971", "阿拉伯联合酋长国", "ae", 9, 9),
    ];
    raw.iter()
        .map(|(code, name, iso, min, max)| RegionRow {
            code: (*code).into(),
            name: (*name).into(),
            iso: (*iso).into(),
            min: *min,
            max: *max,
        })
        .collect()
}

pub fn normalize_dial_code(value: &str) -> String {
    let digits: String = value.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() || digits.len() > 4 {
        "86".to_string()
    } else {
        digits
    }
}

pub fn normalize_phone_digits(value: &str) -> String {
    value
        .chars()
        .filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{00a0}' | '-' | '(' | ')' | '.'))
        .collect()
}

fn group_sizes_for_max(max_length: u32) -> Vec<usize> {
    match max_length {
        10 => vec![3, 4, 3],
        11 => vec![3, 4, 4],
        m if m > 0 && m % 4 == 0 => vec![4; (m / 4) as usize],
        m => {
            let mut remaining = m.max(3);
            let mut groups = Vec::new();
            while remaining > 0 {
                groups.push(remaining.min(3) as usize);
                remaining -= 3;
            }
            groups
        }
    }
}

pub fn format_local_number(digits: &str, max_length: u32) -> String {
    let groups = group_sizes_for_max(max_length);
    let chars: Vec<char> = digits.chars().collect();
    let mut parts = Vec::new();
    let mut offset = 0usize;
    for size in groups {
        if offset >= chars.len() {
            break;
        }
        let end = (offset + size).min(chars.len());
        parts.push(chars[offset..end].iter().collect::<String>());
        offset = end;
    }
    if offset < chars.len() {
        parts.push(chars[offset..].iter().collect());
    }
    parts.join(" ")
}

pub fn find_region(regions: &[RegionRow], region_code: &str) -> RegionRow {
    let code = normalize_dial_code(region_code);
    let list: Vec<RegionRow> = if regions.is_empty() {
        default_login_regions()
    } else {
        regions.to_vec()
    };
    if let Some(found) = list.into_iter().find(|r| r.code == code) {
        return found;
    }
    RegionRow {
        name: format!("+{}", code),
        code,
        iso: String::new(),
        min: 5,
        max: 15,
    }
}

pub struct NormalizedMobile {
    pub region: RegionRow,
    pub digits: String,
    pub formatted: String,
}

pub fn normalize_passport_mobile(
    region_code: &str,
    raw_phone: &str,
    regions: &[RegionRow],
) -> AResult<NormalizedMobile> {
    let region = find_region(regions, region_code);
    let mut digits = normalize_phone_digits(raw_phone);
    let prefix = format!("+{}", region.code);
    if digits.starts_with(&prefix) {
        digits = digits[prefix.len()..].to_string();
    } else if digits.starts_with('+') {
        digits = digits[1..].to_string();
    }
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(AccountError::new("请输入纯数字手机号"));
    }
    if region.code == "86" {
        if digits.len() != 11 || !digits.starts_with('1') {
            return Err(AccountError::new("请输入中国大陆 11 位手机号"));
        }
        return Ok(NormalizedMobile {
            formatted: format!("+86{}", digits),
            digits,
            region,
        });
    }
    let len = digits.len() as u32;
    if len < region.min || len > region.max {
        let range = if region.min == region.max {
            format!("{}", region.max)
        } else {
            format!("{}~{}", region.min, region.max)
        };
        return Err(AccountError::new(format!("请输入 {} 位手机号", range)));
    }
    Ok(NormalizedMobile {
        formatted: format!("+{}{}", region.code, format_local_number(&digits, region.max)),
        digits,
        region,
    })
}

fn sanitize_region_row(item: &Value) -> Option<RegionRow> {
    let obj = item.as_object()?;
    let code: String = obj
        .get("phone_code")
        .or_else(|| obj.get("code"))
        .map(|v| value_text(Some(v)))
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    let name: String = obj
        .get("country_name")
        .or_else(|| obj.get("name"))
        .map(|v| value_text(Some(v)))
        .unwrap_or_default()
        .trim()
        .chars()
        .take(40)
        .collect::<String>()
        .trim()
        .to_string();
    if code.is_empty() || code.len() > 4 || name.is_empty() {
        return None;
    }
    let iso: String = obj
        .get("country_code_iso3")
        .or_else(|| obj.get("iso"))
        .map(|v| value_text(Some(v)))
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
        .chars()
        .take(12)
        .collect();
    let min_raw = js_number(obj.get("min_phone_number_count").or_else(|| obj.get("min")));
    let max_raw = js_number(obj.get("max_phone_number_count").or_else(|| obj.get("max")));
    let min = if min_raw.fract() == 0.0 && min_raw >= 4.0 && min_raw <= 15.0 {
        min_raw as u32
    } else if code == "86" {
        11
    } else {
        6
    };
    let max = if max_raw.fract() == 0.0 && max_raw >= min as f64 && max_raw <= 15.0 {
        max_raw as u32
    } else {
        min.max(if code == "86" { 11 } else { 12 })
    };
    Some(RegionRow {
        code,
        name,
        iso,
        min,
        max,
    })
}

fn find_region_array(node: &Value, depth: usize) -> Option<Vec<RegionRow>> {
    if depth > 6 {
        return None;
    }
    match node {
        Value::Array(items) => {
            let parsed: Vec<RegionRow> = items.iter().filter_map(sanitize_region_row).collect();
            if parsed.len() >= 3 {
                Some(parsed)
            } else {
                None
            }
        }
        Value::Object(map) => {
            for value in map.values() {
                if value.is_object() || value.is_array() {
                    if let Some(found) = find_region_array(value, depth + 1) {
                        return Some(found);
                    }
                }
            }
            None
        }
        _ => None,
    }
}

pub fn parse_login_regions(payload: &Value) -> Vec<RegionRow> {
    let candidates = payload
        .get("data")
        .and_then(|d| d.get("settings"))
        .or_else(|| payload.get("settings"))
        .or_else(|| payload.get("data"))
        .unwrap_or(payload);
    let found = find_region_array(candidates, 0);
    let defaults = default_login_regions();
    let Some(candidates) = found else {
        return defaults;
    };
    if candidates.is_empty() {
        return defaults;
    }
    let mut merged: Vec<RegionRow> = Vec::new();
    let push = |row: &RegionRow, merged: &mut Vec<RegionRow>| {
        if !merged.iter().any(|r| r.code == row.code) {
            merged.push(row.clone());
        }
    };
    let cn = candidates
        .iter()
        .find(|r| r.code == "86")
        .cloned()
        .unwrap_or_else(|| defaults[0].clone());
    push(&cn, &mut merged);
    for row in &candidates {
        push(row, &mut merged);
    }
    for row in &defaults {
        push(row, &mut merged);
    }
    merged
}

pub fn extract_region_headers(jar: &CookieJar) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Some(region) = jar.get("store-region") {
        let lower = region.to_ascii_lowercase();
        let valid = if let Some((a, b)) = lower.split_once('-') {
            a.len() == 2
                && a.bytes().all(|c| c.is_ascii_lowercase())
                && !b.is_empty()
                && b.len() <= 10
                && b.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        } else {
            lower.len() == 2 && lower.bytes().all(|c| c.is_ascii_lowercase())
        };
        if valid {
            out.push(("x-tt-store-region".into(), region.to_string()));
            if let Some(src) = jar.get("store-region-src") {
                if src == "did" || src == "uid" {
                    out.push(("x-tt-store-region-src".into(), src.to_string()));
                }
            }
        }
    }
    out
}

// ===== 签名请求构造 =====

pub struct SignedRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub method: &'static str,
}

fn device_pairs_for_account(identity: &Identity, version_code: &str, version_name: &str) -> Vec<(String, String)> {
    DEVICE_FIELDS
        .iter()
        .map(|(k, v)| {
            let val = match *k {
                "version_code" | "manifest_version_code" | "update_version_code" | "pv_player" => version_code,
                "version_name" => version_name,
                "iid" => identity.iid.as_str(),
                "device_id" => identity.device_id.as_str(),
                "cdid" => identity.cdid.as_str(),
                _ => *v,
            };
            ((*k).to_string(), val.to_string())
        })
        .collect()
}

fn device_pairs_for_passport(identity: &Identity) -> Vec<(String, String)> {
    let mut pairs = device_pairs_for_account(identity, "73932", "7.3.9.32");
    pairs.push(("rom_version".into(), "W528JS release-keys".into()));
    pairs
}

/// 生成 x-ladon/x-argus/x-gorgon/x-helios/x-medusa 与 x-khronos。
fn security_headers(
    query: &str,
    body: Option<&[u8]>,
    khronos: u32,
    ticket: u64,
    device_id: &str,
    version_name: &str,
    seed: u64,
) -> Vec<(String, String)> {
    let rand32 = |salt: u64| -> u32 {
        let x = seed
            .wrapping_mul(0x9e37_79b9_7f4a_7c15)
            ^ salt.wrapping_mul(0xbf58_476d_1ce4_e5b9)
            ^ khronos as u64;
        ((x ^ (x >> 30)) & 0xffff_ffff) as u32
    };
    let gorgon = x_gorgon_8404(query, body, khronos, (rand32(1) & 0xffff) as u16);
    let helios = helios_with_random(khronos, rand32(2));
    let nonce = format!("{:016x}", seed ^ (khronos as u64));
    let medusa = build_medusa(&MedusaParams {
        query,
        body,
        khronos,
        device_id,
        version_name,
        process_nonce: &nonce,
        process_started: khronos as i64,
        message_rand: rand32(3),
        env_launch: 100 + (rand32(4) % 21) as i64,
        env_pid: 10001 + (rand32(5) % 2000) as i64,
        random: rand32(6),
        xm_rand: rand32(7),
    });
    vec![
        ("x-ss-req-ticket".into(), ticket.to_string()),
        ("x-khronos".into(), khronos.to_string()),
        ("x-ladon".into(), BASE64_STD.encode(khronos.to_be_bytes())),
        ("x-argus".into(), BASE64_STD.encode(khronos.to_le_bytes())),
        ("x-gorgon".into(), gorgon),
        ("x-helios".into(), helios),
        ("x-medusa".into(), medusa),
        ("x-tt-dt".into(), String::new()),
    ]
}

fn gzip_bytes(data: &[u8]) -> AResult<Vec<u8>> {
    use std::io::Write;
    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(data)
        .and_then(|_| enc.finish())
        .map_err(|e| AccountError::new(format!("压缩请求失败：{}", e)))
}

fn md5_upper(data: &[u8]) -> String {
    md5_hex(data).to_ascii_uppercase()
}

fn is_allowed_account_api(api_path: &str) -> bool {
    ACCOUNT_API_ALLOWLIST.contains(&api_path) || ACCOUNT_API_EXTRA_ALLOWLIST.contains(&api_path)
}

pub fn account_api_allowlist_contains(api_path: &str) -> bool {
    is_allowed_account_api(api_path)
}

pub struct AccountSignOptions<'a> {
    pub payload: Option<&'a str>,
    pub gzip: bool,
    pub host: &'a str,
    pub extra_headers: &'a [(String, String)],
}

pub fn signed_account_request(
    api_path: &str,
    params: &[(String, String)],
    identity: &Identity,
    opts: &AccountSignOptions<'_>,
) -> AResult<SignedRequest> {
    if !is_allowed_account_api(api_path) {
        return Err(AccountError::new("不支持的账号接口"));
    }
    if !identity.is_complete() {
        return Err(AccountError::new("账号设备身份无效"));
    }
    let write = opts.payload.is_some();
    let version_code = if write { "73932" } else { "72232" };
    let version_name = if write { "7.3.9.32" } else { "7.2.2.32" };
    let raw_body: Option<Vec<u8>> = opts.payload.map(|p| p.as_bytes().to_vec());
    let body: Option<Vec<u8>> = match raw_body {
        Some(raw) if opts.gzip => Some(gzip_bytes(&raw)?),
        other => other,
    };
    let now = now_ms();
    let khronos = (now / 1000) as u32;
    let ticket_base = now;
    let device = device_pairs_for_account(identity, version_code, version_name);
    let mut query = String::new();
    let mut request_ticket = ticket_base;
    let mut signed_ok = false;
    for n in 0..128u64 {
        request_ticket = ticket_base + n;
        let mut pairs: Vec<(String, String)> = params.to_vec();
        pairs.extend(device.iter().cloned());
        pairs.push(("ts".into(), khronos.to_string()));
        pairs.push(("_rticket".into(), request_ticket.to_string()));
        let q = python_url_encode(&pairs);
        if branch_of(&q, body.as_deref(), khronos) == 0 {
            query = q;
            signed_ok = true;
            break;
        }
    }
    if !signed_ok {
        return Err(AccountError::new("无法生成账号请求签名"));
    }
    let seed = next_seed();
    let sec = security_headers(
        &query,
        body.as_deref(),
        khronos,
        request_ticket,
        &identity.device_id,
        version_name,
        seed,
    );
    let mut headers: Vec<(String, String)> = Vec::new();
    headers.push(("User-Agent".into(), SEARCH_UA.replace("72232", version_code)));
    headers.push((
        "Accept".into(),
        "application/json; charset=utf-8,application/x-protobuf".into(),
    ));
    headers.push(("x-ss-req-ticket".into(), request_ticket.to_string()));
    headers.push(("x-tt-request-tag".into(), "t=0;n=0".into()));
    headers.push(("sdk-version".into(), "2".into()));
    headers.push(("passport-sdk-version".into(), "50561".into()));
    headers.push(("x-xs-from-web".into(), "0".into()));
    for (k, v) in &sec {
        if k == "x-ss-req-ticket" {
            continue;
        }
        headers.push((k.clone(), v.clone()));
    }
    if let Some(body_bytes) = body.as_ref() {
        headers.push(("Content-Type".into(), "application/json; charset=utf-8".into()));
        headers.push(("x-ss-stub".into(), md5_upper(body_bytes)));
        if opts.gzip {
            headers.push(("Content-Encoding".into(), "gzip".into()));
        }
    }
    for (k, v) in opts.extra_headers {
        if v.is_empty() {
            continue;
        }
        if let Some(existing) = headers.iter_mut().find(|(name, _)| name.eq_ignore_ascii_case(k)) {
            existing.1 = v.clone();
        } else {
            headers.push((k.clone(), v.clone()));
        }
    }
    let method = if body.is_some() { "POST" } else { "GET" };
    let url = format!("https://{}{}?{}", opts.host, api_path, query);
    Ok(SignedRequest { url, headers, body, method })
}

pub struct PassportSignOptions<'a> {
    pub form: Option<&'a [(String, String)]>,
    pub session: Option<&'a [(String, String)]>,
    pub identity: &'a Identity,
    pub host: &'a str,
    pub region_headers: &'a [(String, String)],
    pub csrf_token: &'a str,
    pub token: &'a str,
    pub cookie: &'a str,
    pub now_ms: u64,
}

pub fn signed_passport_request(api_path: &str, opts: &PassportSignOptions<'_>) -> AResult<SignedRequest> {
    const ALLOW: [&str; 4] = [SEND_CODE_PATH, SMS_LOGIN_PATH, UPSMS_VERIFY_PATH, ACCOUNT_INFO_PATH];
    if !ALLOW.contains(&api_path) {
        return Err(AccountError::new("不支持的红果账号登录接口"));
    }
    let is_post = api_path != ACCOUNT_INFO_PATH;
    if is_post != opts.form.is_some() {
        return Err(AccountError::new("红果账号登录请求方式无效"));
    }
    if !opts.identity.is_complete() {
        return Err(AccountError::new("账号设备身份无效"));
    }
    let version_code = "73932";
    let version_name = "7.3.9.32";
    let app_device_base = device_pairs_for_passport(opts.identity);
    let khronos = (opts.now_ms / 1000) as u32;
    let include_app_in_form = api_path == SEND_CODE_PATH || api_path == SMS_LOGIN_PATH;
    let sdk_query = build_passport_sdk_query();
    let mut query = String::new();
    let mut url = String::new();
    let mut body: Option<Vec<u8>> = None;
    let mut request_ticket = opts.now_ms;
    let mut signed_ok = false;
    for n in 0..256u64 {
        request_ticket = opts.now_ms + n;
        let mut app_with_ticket = app_device_base.clone();
        app_with_ticket.push(("_rticket".into(), request_ticket.to_string()));
        app_with_ticket.push(("ts".into(), khronos.to_string()));
        let mut q_pairs = app_with_ticket.clone();
        q_pairs.extend(sdk_query.iter().cloned());
        let q_sorted = sorted_entries(q_pairs);
        query = python_url_encode(&q_sorted);
        url = format!("https://{}{}?{}", opts.host, api_path, query);
        if is_post {
            let mut form_pairs: Vec<(String, String)> = Vec::new();
            if include_app_in_form {
                form_pairs.extend(app_with_ticket.iter().cloned());
                if let Some(session) = opts.session {
                    form_pairs.extend(session.iter().cloned());
                }
            }
            if let Some(form) = opts.form {
                form_pairs.extend(form.iter().cloned());
            }
            let form_sorted = sorted_entries(form_pairs);
            body = Some(python_url_encode(&form_sorted).into_bytes());
        } else {
            body = None;
        }
        if branch_of(&query, body.as_deref(), khronos) == 0 {
            signed_ok = true;
            break;
        }
    }
    if !signed_ok {
        return Err(AccountError::new("无法生成账号登录签名"));
    }
    let seed = next_seed();
    let sec = security_headers(
        &query,
        body.as_deref(),
        khronos,
        request_ticket,
        &opts.identity.device_id,
        version_name,
        seed,
    );
    let mut region = "cn".to_string();
    let mut region_src = "did".to_string();
    for (k, v) in opts.region_headers {
        if k == "x-tt-store-region" {
            region = v.clone();
        } else if k == "x-tt-store-region-src" {
            region_src = v.clone();
        }
    }
    let mut headers: Vec<(String, String)> = vec![
        ("User-Agent".into(), SEARCH_UA.replace("72232", version_code)),
        (
            "Accept".into(),
            "application/json; charset=utf-8,application/x-protobuf".into(),
        ),
        ("x-ss-dp".into(), "8662".into()),
        ("x-ss-req-ticket".into(), request_ticket.to_string()),
        ("x-tt-request-tag".into(), "t=0;n=1".into()),
        (
            "x-tt-trace-id".into(),
            format!("00-{}-{}-01", random_hex(16), random_hex(8)),
        ),
        ("passport-sdk-version".into(), "5051452".into()),
        ("sdk-version".into(), "2".into()),
        ("x-xs-from-web".into(), "0".into()),
        ("x-vc-bdturing-sdk-version".into(), "4.0.3.cn".into()),
        ("lc".into(), "101".into()),
        ("x-tt-store-region".into(), region),
        ("x-tt-store-region-src".into(), region_src),
    ];
    for (k, v) in &sec {
        if k == "x-ss-req-ticket" || k == "x-tt-dt" {
            headers.push((k.clone(), v.clone()));
            continue;
        }
        headers.push((k.clone(), v.clone()));
    }
    if let Some(b) = body.as_ref() {
        headers.push((
            "Content-Type".into(),
            "application/x-www-form-urlencoded; charset=UTF-8".into(),
        ));
        headers.push(("x-ss-stub".into(), md5_upper(b)));
    }
    if !opts.csrf_token.is_empty() {
        headers.push(("x-tt-passport-csrf-token".into(), opts.csrf_token.to_string()));
    }
    if !opts.token.is_empty() {
        headers.push(("x-tt-token".into(), opts.token.to_string()));
    }
    if !opts.cookie.is_empty() {
        headers.push(("Cookie".into(), opts.cookie.to_string()));
    }
    let _ = version_code;
    Ok(SignedRequest {
        url,
        headers,
        body,
        method: if is_post { "POST" } else { "GET" },
    })
}

pub fn build_passport_request_envelope(
    api_path: &str,
    form: Option<&[(String, String)]>,
    session: Option<&[(String, String)]>,
    identity: &Identity,
    host: &str,
    jar: &mut CookieJar,
    token: &str,
    now: u64,
) -> AResult<SignedRequest> {
    let mut csrf = jar.get("passport_csrf_token").unwrap_or("").to_string();
    if csrf.is_empty() {
        csrf = random_hex(16);
        jar.set("passport_csrf_token", &csrf);
        jar.set("passport_csrf_token_default", &csrf);
    }
    let region_headers = extract_region_headers(jar);
    let cookie = jar.header();
    signed_passport_request(
        api_path,
        &PassportSignOptions {
            form,
            session,
            identity,
            host,
            region_headers: &region_headers,
            csrf_token: &csrf,
            token,
            cookie: &cookie,
            now_ms: now,
        },
    )
}

// ===== HTTP 底层 =====

pub struct HttpOutcome {
    pub status: u16,
    pub headers: HeaderMap,
    pub data: String,
}

fn build_header_map(pairs: &[(String, String)]) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (k, v) in pairs {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            map.insert(name, val);
        }
    }
    map
}

pub fn header_value(headers: &HeaderMap, name: &str) -> String {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string()
}

pub async fn http_request(
    client: &Client,
    method: &str,
    url: &str,
    headers: &[(String, String)],
    body: Option<Vec<u8>>,
    timeout_ms: u64,
) -> AResult<HttpOutcome> {
    let verb = match method.to_ascii_uppercase().as_str() {
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        _ => Method::GET,
    };
    let mut req = client
        .request(verb, url)
        .timeout(Duration::from_millis(timeout_ms.max(100)))
        .headers(build_header_map(headers));
    if let Some(bytes) = body {
        req = req.body(bytes);
    }
    match req.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let headers = resp.headers().clone();
            let data = resp.text().await.map_err(|e| {
                if e.is_timeout() {
                    AccountError::with_code("请求超时，请稍后重试", "ETIMEDOUT")
                } else {
                    AccountError::with_code("网络请求失败，请稍后重试", "ERR_NETWORK")
                }
            })?;
            Ok(HttpOutcome {
                status,
                headers,
                data,
            })
        }
        Err(e) => {
            if e.is_timeout() {
                Err(AccountError::with_code("请求超时，请稍后重试", "ETIMEDOUT"))
            } else {
                Err(AccountError::with_code(
                    "网络请求失败，请稍后重试",
                    "ERR_NETWORK",
                ))
            }
        }
    }
}

fn host_allowed_for_app(url: &str) -> bool {
    tauri::Url::parse(url).map_or(false, |parsed| {
        let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
        ["fqnovel.com", "snssdk.com"]
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{}", d)))
    })
}

/// 移植 preserveLargeJsonIntegers：将指定字段的 16 位以上整数改写为字符串。
pub fn preserve_large_json_integers(raw: &str, fields: &[&str]) -> String {
    if fields.is_empty() {
        return raw.to_string();
    }
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(raw.len() + 64);
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] != b'"' {
            let Some(ch) = raw[i..].chars().next() else {
                break;
            };
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        // 读取 JSON 字符串
        let start = i;
        let mut j = i + 1;
        let mut escaped = false;
        while j < bytes.len() {
            let b = bytes[j];
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                j += 1;
                break;
            }
            j += 1;
        }
        if j > bytes.len() {
            break;
        }
        let key_text = &raw[start + 1..j - 1];
        let is_target = fields.iter().any(|f| *f == key_text);
        out.push_str(&raw[start..j]);
        i = j;
        if !is_target {
            continue;
        }
        // 匹配 \s*:\s*(-?\d{16,})(?=\s*[,}\]])
        let mut k = i;
        while k < bytes.len() && (bytes[k] as char).is_ascii_whitespace() {
            k += 1;
        }
        if k >= bytes.len() || bytes[k] != b':' {
            continue;
        }
        k += 1;
        while k < bytes.len() && (bytes[k] as char).is_ascii_whitespace() {
            k += 1;
        }
        let num_start = k;
        if k < bytes.len() && bytes[k] == b'-' {
            k += 1;
        }
        let digits_start = k;
        while k < bytes.len() && bytes[k].is_ascii_digit() {
            k += 1;
        }
        let digit_len = k - digits_start;
        if digit_len < 16 {
            continue;
        }
        let mut m = k;
        while m < bytes.len() && (bytes[m] as char).is_ascii_whitespace() {
            m += 1;
        }
        if m < bytes.len() && matches!(bytes[m], b',' | b'}' | b']') {
            out.push_str(&raw[i..num_start]);
            out.push('"');
            out.push_str(&raw[num_start..k]);
            out.push('"');
            i = k;
        }
    }
    out
}

/// 账号接口 JSON 请求（/reading、/novel/commentapi 等），与 accountJson 对齐：
/// 自动选择 host、重试可重试错误、注入 Cookie / token / csrf。
pub struct AccountJsonOptions<'a> {
    pub body: Option<&'a str>,
    pub gzip: bool,
    pub host: Option<&'a str>,
    pub hosts: Option<&'a [&'a str]>,
    pub retryable: bool,
    pub extra_headers: Vec<(String, String)>,
    pub deadline_ms: Option<u64>,
    pub preserve_fields: Option<Vec<String>>,
}

impl Default for AccountJsonOptions<'_> {
    fn default() -> Self {
        Self {
            body: None,
            gzip: false,
            host: None,
            hosts: None,
            retryable: false,
            extra_headers: Vec::new(),
            deadline_ms: None,
            preserve_fields: None,
        }
    }
}

pub fn csrf_from_cookie(cookie: &str) -> String {
    for part in cookie.split(';') {
        let part = part.trim();
        if let Some(rest) = part.strip_prefix("passport_csrf_token=") {
            if !rest.is_empty() {
                return rest.to_string();
            }
        }
    }
    String::new()
}

fn parse_app_response(outcome: HttpOutcome, preserve_fields: &[String]) -> AResult<Value> {
    let status = outcome.status;
    if (301..=308).contains(&status) && status != 304 && status != 305 {
        return Err(AccountError::with_code(
            "App 接口发生不支持的跳转",
            "SECURITY_BLOCKED",
        ));
    }
    if status != 200 {
        return Err(AccountError::with_status(
            format!("App 片源请求失败（HTTP {}）", status),
            Some(status),
        ));
    }
    let raw = outcome.data;
    if raw.trim().is_empty() {
        return Err(AccountError {
            message: "App 接口返回空响应（HTTP 200），原因尚未确认".into(),
            code: "EMPTY_RESPONSE".into(),
            status: Some(200),
            ..Default::default()
        });
    }
    let fields: Vec<&str> = preserve_fields.iter().map(|s| s.as_str()).collect();
    let normalized = if fields.is_empty() {
        raw
    } else {
        preserve_large_json_integers(&raw, &fields)
    };
    match serde_json::from_str::<Value>(&normalized) {
        Ok(v) if v.is_object() => Ok(v),
        Ok(_) => Err(AccountError::with_code(
            "App 接口未返回有效数据",
            "INVALID_RESPONSE",
        )),
        Err(_) => Err(AccountError::with_code(
            "App 接口未返回有效数据",
            "INVALID_RESPONSE",
        )),
    }
}

pub async fn account_json(
    client: &Client,
    credentials: &Credentials,
    identity: &Identity,
    api_path: &str,
    params: &[(String, String)],
    opts: &AccountJsonOptions<'_>,
) -> AResult<Value> {
    if !is_allowed_account_api(api_path) {
        return Err(AccountError::new("不支持的账号接口"));
    }
    let has_payload = opts.body.is_some();
    let retryable = opts.retryable || !has_payload;
    let hosts: Vec<String> = if let Some(list) = opts.hosts {
        if !list.is_empty() {
            list.iter().map(|s| s.to_string()).collect()
        } else {
            fallback_hosts(opts, retryable)
        }
    } else {
        fallback_hosts(opts, retryable)
    };
    let preserve_fields: Vec<String> = match &opts.preserve_fields {
        Some(fields) => fields.clone(),
        None => {
            if api_path.contains("/bookshelf_folder/") {
                [
                    "vid",
                    "video_id",
                    "item_id",
                    "series_id",
                    "book_id",
                    "series_id_str",
                    "book_id_str",
                    "folder_id",
                    "folder_id_str",
                    "origin_folder_id",
                ]
                .iter()
                .map(|s| s.to_string())
                .collect()
            } else {
                vec!["vid".into(), "video_id".into(), "item_id".into()]
            }
        }
    };
    let csrf = csrf_from_cookie(&credentials.cookie);
    let mut last_error: Option<AccountError> = None;
    for (index, host) in hosts.iter().enumerate() {
        let now = now_ms();
        if let Some(deadline) = opts.deadline_ms {
            if now >= deadline {
                return Err(last_error.unwrap_or_else(|| AccountError {
                    message: "红果账号请求超时，请稍后重试".into(),
                    code: "ETIMEDOUT".into(),
                    ..Default::default()
                }));
            }
        }
        let signed = signed_account_request(
            api_path,
            params,
            identity,
            &AccountSignOptions {
                payload: opts.body,
                gzip: opts.gzip,
                host,
                extra_headers: &opts.extra_headers,
            },
        )?;
        if !host_allowed_for_app(&signed.url) {
            return Err(AccountError::with_code(
                "App 接口地址不受支持",
                "SECURITY_BLOCKED",
            ));
        }
        let remaining = opts
            .deadline_ms
            .map(|d| d.saturating_sub(now).clamp(1000, 12000))
            .unwrap_or(12000);
        let mut headers = signed.headers.clone();
        headers.push(("Cookie".into(), credentials.cookie.clone()));
        if !credentials.token.is_empty() {
            headers.push(("x-tt-token".into(), credentials.token.clone()));
        }
        if !csrf.is_empty() {
            headers.push(("x-tt-passport-csrf-token".into(), csrf.clone()));
        }
        let outcome = match http_request(
            client,
            signed.method,
            &signed.url,
            &headers,
            signed.body,
            remaining,
        )
        .await
        {
            Ok(o) => o,
            Err(err) => {
                let last = index + 1 >= hosts.len();
                if !retryable || last || !is_retryable_account_error(&err) {
                    return Err(err);
                }
                last_error = Some(err);
                continue;
            }
        };
        if (301..=308).contains(&outcome.status) && outcome.status != 304 && outcome.status != 305 {
            return Err(AccountError::with_code(
                "App 接口发生不支持的跳转",
                "SECURITY_BLOCKED",
            ));
        }
        match parse_app_response(outcome, &preserve_fields) {
            Ok(value) => return Ok(value),
            Err(err) => {
                let retry = retryable
                    && index + 1 < hosts.len()
                    && is_retryable_account_error(&err);
                if !retry {
                    return Err(err);
                }
                last_error = Some(err);
            }
        }
    }
    Err(last_error.unwrap_or_else(|| AccountError::new("红果账号请求失败，请稍后重试")))
}

fn fallback_hosts(opts: &AccountJsonOptions<'_>, retryable: bool) -> Vec<String> {
    if let Some(host) = opts.host {
        if retryable {
            let mut list = vec![host.to_string()];
            for h in ACCOUNT_READ_HOSTS {
                if h != host {
                    list.push(h.to_string());
                }
            }
            list
        } else {
            vec![host.to_string()]
        }
    } else if retryable {
        ACCOUNT_READ_HOSTS.iter().map(|s| s.to_string()).collect()
    } else {
        vec![ACCOUNT_READ_HOSTS[0].to_string()]
    }
}

// ===== 网页接口（官网扫码登录） =====

pub async fn web_request(
    client: &Client,
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: Option<Vec<u8>>,
    timeout_ms: u64,
) -> AResult<HttpOutcome> {
    http_request(client, method, url, headers, body, timeout_ms).await
}

pub fn checked_web_response(outcome: &HttpOutcome) -> AResult<Value> {
    if outcome.status != 200 {
        let status_text = if outcome.status == 0 {
            "未知".to_string()
        } else {
            outcome.status.to_string()
        };
        return Err(AccountError::new(format!(
            "红果网页登录请求失败（HTTP {}）",
            status_text
        )));
    }
    let raw = &outcome.data;
    if raw.trim().is_empty() || raw.len() > 2 * 1024 * 1024 {
        return Err(AccountError::new("红果网页登录响应异常"));
    }
    serde_json::from_str::<Value>(raw).map_err(|_| AccountError::new("红果网页登录响应格式异常"))
}

fn web_query_pairs(extra: &[(String, String)]) -> Vec<(String, String)> {
    let base = [
        ("aid", "513755"),
        ("passport_jssdk_version", "3.4.10"),
        ("passport_jssdk_type", "normal"),
        ("account_sdk_source", "web"),
        ("is_from_ttaccountsdk", "1"),
        ("language", "zh"),
    ];
    let mut pairs: Vec<(String, String)> = base
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect();
    for (k, v) in extra {
        if let Some(existing) = pairs.iter_mut().find(|(key, _)| key == k) {
            existing.1 = v.clone();
        } else {
            pairs.push((k.clone(), v.clone()));
        }
    }
    pairs
}

pub async fn web_json(
    client: &Client,
    pathname: &str,
    params: &[(String, String)],
    jar: &mut CookieJar,
    referer: &str,
) -> AResult<Value> {
    let base = tauri::Url::parse(WEB_BASE).map_err(|e| AccountError::new(e.to_string()))?;
    let mut url = base
        .join(pathname)
        .map_err(|e| AccountError::new(format!("红果网页地址无效：{}", e)))?;
    {
        let pairs = web_query_pairs(params);
        let mut serializer = url.query_pairs_mut();
        for (k, v) in pairs {
            serializer.append_pair(&k, &v);
        }
    }
    let cookie = jar.header();
    let mut headers: Vec<(String, String)> = vec![
        ("User-Agent".into(), WEB_UA.into()),
        ("Referer".into(), referer.to_string()),
        ("Origin".into(), WEB_BASE.into()),
        ("Accept".into(), "application/json, text/javascript".into()),
    ];
    if !cookie.is_empty() {
        headers.push(("Cookie".into(), cookie));
    }
    let outcome = web_request(client, url.as_str(), "GET", &headers, None, 12000).await?;
    jar.absorb(&outcome.headers);
    checked_web_response(&outcome)
}

pub async fn finish_web_redirect(
    client: &Client,
    value: &str,
    jar: &mut CookieJar,
) -> AResult<()> {
    let base = tauri::Url::parse(WEB_BASE).map_err(|e| AccountError::new(e.to_string()))?;
    let mut url = base
        .join(value)
        .map_err(|_| AccountError::new("登录确认跳转到了不支持的站点"))?;
    for _ in 0..5 {
        let host = url.host_str().unwrap_or("").to_ascii_lowercase();
        if url.scheme() != "https" || !(host == "hongguoduanju.com" || host.ends_with(".hongguoduanju.com")) {
            return Err(AccountError::new("登录确认跳转到了不支持的站点"));
        }
        let headers = vec![
            ("User-Agent".into(), WEB_UA.into()),
            ("Referer".into(), format!("{}/", WEB_BASE)),
            ("Cookie".into(), jar.header()),
        ];
        let outcome = web_request(client, url.as_str(), "GET", &headers, None, 12000).await?;
        jar.absorb(&outcome.headers);
        if [301u16, 302, 303, 307, 308].contains(&outcome.status) {
            let location = header_value(&outcome.headers, "location");
            if !location.is_empty() {
                url = url
                    .join(&location)
                    .map_err(|_| AccountError::new("登录确认跳转地址无效"))?;
                continue;
            }
        }
        if outcome.status != 200 {
            return Err(AccountError::new(format!(
                "登录确认失败（HTTP {}）",
                outcome.status
            )));
        }
        return Ok(());
    }
    Err(AccountError::new("登录确认跳转次数过多"))
}

// ===== 公共 JSON 解析 =====

pub fn response_data(payload: &Value) -> AResult<Value> {
    let Some(root) = payload.as_object() else {
        return Err(AccountError::new("红果账号接口返回格式异常"));
    };
    if let Some(message) = root.get("message").and_then(Value::as_str) {
        if !message.is_empty() && message.trim().to_ascii_lowercase() != "success" {
            let description = root
                .get("data")
                .and_then(|d| d.get("description"))
                .filter(|v| value_truthy(Some(v)))
                .map(|v| value_text(Some(v)))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| message.to_string());
            let cleaned = clean_text(&description, 500);
            return Err(AccountError::new(if cleaned.is_empty() {
                "红果账号操作未完成".to_string()
            } else {
                cleaned
            }));
        }
    }
    if let Some(code) = root.get("code") {
        if !js_number_is_zero(code) {
            let msg = root
                .get("message")
                .or_else(|| root.get("msg"))
                .map(|v| value_text(Some(v)))
                .unwrap_or_default();
            let cleaned = clean_text(&msg, 500);
            return Err(AccountError::new(if cleaned.is_empty() {
                format!("红果账号接口返回错误（{}）", value_text(Some(code)))
            } else {
                cleaned
            }));
        }
    }
    match root.get("data") {
        Some(v) if v.is_object() => Ok(v.clone()),
        _ => Err(AccountError::new("红果账号接口返回内容为空")),
    }
}

pub fn response_data_allowing_empty(payload: &Value) -> AResult<Option<Value>> {
    let Some(root) = payload.as_object() else {
        return Err(AccountError::new("红果账号接口返回格式异常"));
    };
    if let Some(message) = root.get("message").and_then(Value::as_str) {
        if !message.is_empty() && message.trim().to_ascii_lowercase() != "success" {
            let description = root
                .get("data")
                .and_then(|d| d.get("description"))
                .filter(|v| value_truthy(Some(v)))
                .map(|v| value_text(Some(v)))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| message.to_string());
            let cleaned = clean_text(&description, 500);
            return Err(AccountError::new(if cleaned.is_empty() {
                "红果账号操作未完成".to_string()
            } else {
                cleaned
            }));
        }
    }
    if let Some(code) = root.get("code") {
        if !js_number_is_zero(code) {
            let msg = root
                .get("message")
                .or_else(|| root.get("msg"))
                .map(|v| value_text(Some(v)))
                .unwrap_or_default();
            let cleaned = clean_text(&msg, 500);
            return Err(AccountError::new(if cleaned.is_empty() {
                format!("红果账号接口返回错误（{}）", value_text(Some(code)))
            } else {
                cleaned
            }));
        }
    }
    match root.get("data") {
        None | Some(Value::Null) => Ok(None),
        Some(v) if v.is_object() => Ok(Some(v.clone())),
        _ => Err(AccountError::new("红果账号接口返回格式异常")),
    }
}

pub fn pick_field(source: &Value, keys: &[&str]) -> String {
    for key in keys {
        let Some(value) = source.get(*key) else {
            continue;
        };
        if let Some(s) = value.as_str() {
            let t = s.trim();
            if !t.is_empty() {
                return t.to_string();
            }
        } else if let Some(n) = value.as_f64() {
            if n.is_finite() {
                if let Some(i) = value.as_i64() {
                    return i.to_string();
                }
                if let Some(u) = value.as_u64() {
                    return u.to_string();
                }
                return value_text(Some(value));
            }
        }
    }
    String::new()
}

pub fn pick_number(source: &Value, keys: &[&str]) -> f64 {
    for key in keys {
        let n = js_number(source.get(*key));
        if n.is_finite() && n > 0.0 {
            return n;
        }
    }
    0.0
}

// ===== 官方收藏 / 收藏夹 =====

pub fn parse_favorites(payload: &Value) -> AResult<Vec<Value>> {
    let data = match response_data_allowing_empty(payload)? {
        Some(d) => d,
        None => return Ok(Vec::new()),
    };
    let Some(obj) = data.as_object() else {
        return Err(AccountError::new("官方收藏数据格式已变化"));
    };
    if !obj.contains_key("video_shelf_info") {
        return Err(AccountError::new("官方收藏数据格式已变化"));
    }
    let rows: Vec<Value> = match obj.get("video_shelf_info") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a.clone(),
        _ => return Err(AccountError::new("官方收藏数据格式已变化")),
    };
    let mut parsed: Vec<Value> = Vec::new();
    for row in &rows {
        let video = row
            .get("video_data")
            .filter(|v| v.is_object())
            .unwrap_or(row);
        let mut series_id = pick_field(video, &["series_id"]);
        if series_id.is_empty() {
            series_id = pick_field(row, &["series_id", "book_id"]);
        }
        let mut title = pick_field(row, &["series_title"]);
        if title.is_empty() {
            title = pick_field(video, &["title"]);
        }
        if title.is_empty() {
            title = pick_field(row, &["book_name"]);
        }
        if !valid_digits(&series_id, 1, 30) || title.is_empty() {
            continue;
        }
        let mut cover_src = pick_field(row, &["series_cover_url"]);
        if cover_src.is_empty() {
            cover_src = pick_field(video, &["cover", "cover_url", "thumb_url"]);
        }
        if cover_src.is_empty() {
            cover_src = pick_field(row, &["thumb_url"]);
        }
        let cover = clean_cover(&cover_src);
        let raw_count = js_number(
            video
                .get("episode_cnt")
                .or_else(|| video.get("episode_count"))
                .or_else(|| row.get("episode_cnt")),
        );
        let raw_count = if raw_count.is_nan() { 0.0 } else { raw_count };
        let mut intro_src = pick_field(row, &["series_intro"]);
        if intro_src.is_empty() {
            intro_src = pick_field(video, &["video_desc"]);
        }
        if intro_src.is_empty() {
            intro_src = pick_field(row, &["abstract"]);
        }
        let intro = clean_text(&intro_src, 500);
        let stamp = js_number(row.get("collect_time").or_else(|| row.get("modify_time")));
        let stamp = if stamp.is_nan() || stamp <= 0.0 { 0.0 } else { stamp };
        let collected_at = if stamp > 0.0 && stamp < 10_000_000_000.0 {
            stamp * 1000.0
        } else {
            stamp
        };
        let mut item_id = pick_field(row, &["book_id_str", "book_id", "series_id_str", "series_id"]);
        if item_id.is_empty() {
            item_id = series_id.clone();
        }
        let book_type_raw = row
            .get("book_type")
            .or_else(|| video.get("book_type"))
            .map(|v| js_number(Some(v)))
            .filter(|n| !n.is_nan())
            .unwrap_or(2.0);
        let content_type_raw = row
            .get("content_type")
            .or_else(|| video.get("content_type"))
            .map(|v| js_number(Some(v)))
            .filter(|n| !n.is_nan())
            .unwrap_or(1.0);
        parsed.push(json!({
            "series_id": series_id,
            "itemId": item_id,
            "series_title": title,
            "cover": cover,
            "intro": intro,
            "total": if raw_count > 0.0 { raw_count.floor() as i64 } else { 0 },
            "collectedAt": collected_at as i64,
            "account": true,
            "onShelf": true,
            "bookType": book_type_raw.floor().max(1.0) as i64,
            "contentType": content_type_raw.floor().max(1.0) as i64,
            "folderMemberships": [],
            "folderIds": [],
            "folderNames": [],
            "folderId": "",
            "folderName": "",
        }));
    }
    parsed.sort_by(|a, b| {
        let av = a.get("collectedAt").and_then(Value::as_i64).unwrap_or(0);
        let bv = b.get("collectedAt").and_then(Value::as_i64).unwrap_or(0);
        bv.cmp(&av)
    });
    let mut seen = std::collections::HashSet::new();
    parsed.retain(|row| seen.insert(row.get("series_id").and_then(Value::as_str).unwrap_or("").to_string()));
    if !rows.is_empty() && parsed.is_empty() {
        return Err(AccountError::new("官方收藏条目格式已变化"));
    }
    Ok(parsed)
}

pub fn parse_bookshelf_folders(payload: &Value) -> AResult<Vec<Value>> {
    let data = match response_data_allowing_empty(payload)? {
        Some(d) => d,
        None => return Ok(Vec::new()),
    };
    let rows = data
        .get("folders")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for row in &rows {
        let id = pick_number(row, &["folder_id"]);
        let name = pick_field(row, &["folder_name", "name"]);
        if id <= 0.0 || name.is_empty() {
            continue;
        }
        let mut covers: Vec<String> = Vec::new();
        if let Some(items) = row.get("items").and_then(Value::as_array) {
            for item in items.iter().take(4) {
                let mut src = pick_field(item, &["series_cover_url", "thumb_url", "cover_url", "cover"]);
                if src.is_empty() {
                    if let Some(detail) = item.get("video_detail") {
                        src = pick_field(detail, &["series_cover_url", "thumb_url", "cover_url", "cover"]);
                    }
                }
                if src.is_empty() {
                    if let Some(data) = item.get("video_detail").and_then(|d| d.get("video_data")) {
                        src = pick_field(data, &["cover", "cover_url", "thumb_url"]);
                    }
                }
                let cover = clean_cover(&src);
                if !cover.is_empty() {
                    covers.push(cover);
                }
            }
        }
        let own = clean_cover(&pick_field(row, &["folder_cover", "cover", "cover_url"]));
        if covers.is_empty() && !own.is_empty() {
            covers.push(own);
        }
        out.push(json!({
            "folder_id": (id.floor() as i64).to_string(),
            "folder_name": name,
            "item_count": pick_number(row, &["item_count", "count"]).floor() as i64,
            "covers": covers,
        }));
    }
    Ok(out)
}

pub fn parse_bookshelf_folder_item(row: &Value, folder: Option<&Value>) -> Option<Value> {
    let video = row.get("video_detail").filter(|v| v.is_object());
    let video_data = video.and_then(|v| v.get("video_data")).filter(|v| v.is_object());
    let mut series_id = video_data
        .map(|v| pick_field(v, &["series_id_str", "series_id", "book_id_str", "book_id"]))
        .unwrap_or_default();
    if series_id.is_empty() {
        series_id = video
            .map(|v| pick_field(v, &["series_id_str", "series_id", "book_id_str", "book_id"]))
            .unwrap_or_default();
    }
    if series_id.is_empty() {
        series_id = pick_field(row, &["series_id_str", "series_id", "book_id_str", "book_id"]);
    }
    if !valid_digits(&series_id, 1, 30) {
        return None;
    }
    let mut title = pick_field(row, &["series_title", "book_name", "title"]);
    if title.is_empty() {
        title = video
            .map(|v| pick_field(v, &["series_title", "book_name", "title"]))
            .unwrap_or_default();
    }
    if title.is_empty() {
        title = video_data
            .map(|v| pick_field(v, &["title", "book_name", "series_title"]))
            .unwrap_or_default();
    }
    let mut cover_src = pick_field(row, &["series_cover_url", "thumb_url", "cover_url", "cover"]);
    if cover_src.is_empty() {
        cover_src = video
            .map(|v| pick_field(v, &["series_cover_url", "thumb_url", "cover_url", "cover"]))
            .unwrap_or_default();
    }
    if cover_src.is_empty() {
        cover_src = video_data
            .map(|v| pick_field(v, &["cover", "cover_url", "thumb_url"]))
            .unwrap_or_default();
    }
    let cover = clean_cover(&cover_src);
    let raw_count = pick_number(row, &["episode_cnt", "episode_count"])
        .max(
            video
                .map(|v| pick_number(v, &["episode_cnt", "episode_count"]))
                .unwrap_or(0.0),
        )
        .max(
            video_data
                .map(|v| pick_number(v, &["episode_cnt", "episode_count"]))
                .unwrap_or(0.0),
        );
    let item_id_raw = pick_field(row, &["item_id_str", "item_id", "book_id_str", "book_id"]);
    let item_id = if item_id_raw.is_empty() {
        series_id.clone()
    } else {
        item_id_raw
    };
    let book_type = row
        .get("book_type")
        .or_else(|| video.and_then(|v| v.get("book_type")))
        .map(|v| js_number(Some(v)))
        .filter(|n| !n.is_nan())
        .unwrap_or(2.0);
    let content_type = row
        .get("content_type")
        .or_else(|| video.and_then(|v| v.get("content_type")))
        .map(|v| js_number(Some(v)))
        .filter(|n| !n.is_nan())
        .unwrap_or(1.0);
    let folder_id = folder.map(|f| pick_field(f, &["folder_id"])).unwrap_or_default();
    let folder_name = folder.map(|f| pick_field(f, &["folder_name"])).unwrap_or_default();
    let has_folder = folder.is_some() && !folder_id.is_empty();
    let (folder_memberships, folder_ids, folder_names) = if has_folder {
        (
            json!([{
                "folderId": folder_id,
                "folderName": folder_name,
                "itemId": item_id,
                "contentType": content_type.floor().max(1.0) as i64,
                "bookType": book_type.floor().max(1.0) as i64,
            }]),
            json!([folder_id]),
            json!([folder_name]),
        )
    } else {
        (json!([]), json!([]), json!([]))
    };
    Some(json!({
        "series_id": series_id,
        "itemId": item_id,
        "series_title": if title.is_empty() { format!("剧集 {}", series_id) } else { title },
        "cover": cover,
        "intro": "",
        "total": if raw_count > 0.0 { raw_count.floor() as i64 } else { 0 },
        "collectedAt": 0,
        "account": true,
        "onShelf": false,
        "bookType": book_type.floor().max(1.0) as i64,
        "contentType": content_type.floor().max(1.0) as i64,
        "folderMemberships": folder_memberships,
        "folderIds": folder_ids,
        "folderNames": folder_names,
        "folderId": if has_folder { folder_id } else { String::new() },
        "folderName": if has_folder { folder_name } else { String::new() },
    }))
}

pub fn merge_favorites(shelf_rows: Vec<Value>, folder_rows: Vec<Value>) -> Vec<Value> {
    let mut merged: Vec<Value> = Vec::new();
    let mut index_by_id: HashMap<String, usize> = HashMap::new();
    let put = |row: Value, merged: &mut Vec<Value>, index_by_id: &mut HashMap<String, usize>| {
        let sid = row.get("series_id").and_then(Value::as_str).unwrap_or("").to_string();
        if let Some(&idx) = index_by_id.get(&sid) {
            // 远端行可能不是对象：跳过该行而不是在 panic=abort 下退出进程。
            let (Some(existing_obj), Some(row_obj)) = (merged[idx].as_object_mut(), row.as_object()) else {
                return;
            };
            let is_empty_str = |obj: &Map<String, Value>, key: &str| {
                obj.get(key).and_then(Value::as_str).map_or(true, |s| s.is_empty())
            };
            if is_empty_str(existing_obj, "folderName") {
                if let Some(name) = row_obj.get("folderName").and_then(Value::as_str) {
                    if !name.is_empty() {
                        existing_obj.insert("folderName".into(), json!(name));
                        existing_obj.insert(
                            "folderId".into(),
                            row_obj.get("folderId").cloned().unwrap_or(json!("")),
                        );
                    }
                }
            }
            for (target_key, source_key) in [("folderIds", "folderIds"), ("folderNames", "folderNames")] {
                let incoming = row_obj.get(source_key).and_then(Value::as_array).cloned().unwrap_or_default();
                let arr = existing_obj
                    .entry(target_key.to_string())
                    .or_insert_with(|| json!([]))
                    .as_array_mut();
                if let Some(arr) = arr {
                    for v in incoming {
                        if !arr.iter().any(|x| x == &v) {
                            arr.push(v);
                        }
                    }
                }
            }
            let incoming_members = row_obj
                .get("folderMemberships")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let arr = existing_obj
                .entry("folderMemberships".to_string())
                .or_insert_with(|| json!([]))
                .as_array_mut();
            if let Some(arr) = arr {
                for m in incoming_members {
                    let m_folder = m.get("folderId").map(|v| value_text(Some(v))).unwrap_or_default();
                    let m_item = m.get("itemId").map(|v| value_text(Some(v))).unwrap_or_default();
                    let duplicate = arr.iter().any(|item| {
                        value_text(item.get("folderId")) == m_folder
                            && value_text(item.get("itemId")) == m_item
                    });
                    if !duplicate {
                        arr.push(m);
                    }
                }
            }
            let existing_empty = |obj: &Map<String, Value>, key: &str| {
                match obj.get(key) {
                    None | Some(Value::Null) => true,
                    Some(Value::String(s)) => s.is_empty(),
                    Some(Value::Number(n)) => n.as_f64().map_or(true, |v| v == 0.0),
                    Some(Value::Bool(b)) => !*b,
                    _ => false,
                }
            };
            if is_empty_str(existing_obj, "itemId") {
                if let Some(v) = row_obj.get("itemId").and_then(Value::as_str) {
                    if !v.is_empty() {
                        existing_obj.insert("itemId".into(), json!(v));
                    }
                }
            }
            if row_obj.get("onShelf").and_then(Value::as_bool) == Some(true) {
                existing_obj.insert("onShelf".into(), json!(true));
            }
            for key in ["bookType", "contentType"] {
                if existing_obj.get(key).and_then(Value::as_i64).unwrap_or(0) == 0 {
                    if let Some(v) = row_obj.get(key).cloned() {
                        existing_obj.insert(key.into(), v);
                    }
                }
            }
            for key in ["cover", "total", "intro"] {
                if existing_empty(existing_obj, key) {
                    if let Some(v) = row_obj.get(key) {
                        let truthy = match v {
                            Value::String(s) => !s.is_empty(),
                            Value::Number(n) => n.as_f64().map_or(false, |x| x != 0.0),
                            _ => false,
                        };
                        if truthy {
                            existing_obj.insert(key.into(), v.clone());
                        }
                    }
                }
            }
            let a = existing_obj.get("collectedAt").and_then(Value::as_i64).unwrap_or(0);
            let b = row_obj.get("collectedAt").and_then(Value::as_i64).unwrap_or(0);
            existing_obj.insert("collectedAt".into(), json!(a.max(b)));
            return;
        }
        let mut copy = row.clone();
        if let Some(obj) = copy.as_object_mut() {
            for key in ["folderMemberships", "folderIds", "folderNames"] {
                if obj.get(key).and_then(Value::as_array).is_none() {
                    obj.insert(key.into(), json!([]));
                }
            }
        }
        index_by_id.insert(sid, merged.len());
        merged.push(copy);
    };
    for row in shelf_rows {
        put(row, &mut merged, &mut index_by_id);
    }
    for row in folder_rows {
        put(row, &mut merged, &mut index_by_id);
    }
    merged.sort_by(|a, b| {
        let av = a.get("collectedAt").and_then(Value::as_i64).unwrap_or(0);
        let bv = b.get("collectedAt").and_then(Value::as_i64).unwrap_or(0);
        bv.cmp(&av)
    });
    merged
}

pub fn favorite_update_payload(series_id: &str, favorite: bool, modify_time: u64) -> AResult<Value> {
    let id = series_id.trim();
    if !valid_digits_nonzero(id, 1, 30) {
        return Err(AccountError::new("红果收藏剧集编号无效"));
    }
    let mut entry = Map::new();
    entry.insert("book_id".into(), json!(id));
    entry.insert("book_type".into(), json!(2));
    entry.insert("modify_time".into(), json!(modify_time.max(1)));
    entry.insert("video_shelf_operate_type".into(), json!(if favorite { 0 } else { 1 }));
    if !favorite {
        entry.insert("group_name".into(), json!(""));
    }
    let mut root = Map::new();
    root.insert("is_cancelled".into(), json!(false));
    if favorite {
        root.insert(
            "shark_extra".into(),
            json!({
                "enter_from": "MainFragmentActivity",
                "previous_page": "",
                "page_list": "MainFragmentActivity",
                "is_active_behavior": "true",
                "inactive_type": "0",
            }),
        );
    }
    root.insert("update_bookshelf_video_list".into(), json!([Value::Object(entry)]));
    Ok(Value::Object(root))
}

pub fn folder_move_payload(
    item_id: &str,
    source_folder_id: &str,
    target_folder_id: &str,
    content_type: Option<f64>,
    book_type: Option<f64>,
    modify_time: u64,
) -> AResult<Value> {
    let item = item_id.trim();
    if !valid_digits_nonzero(item, 1, 30) {
        return Err(AccountError::new("收藏条目编号无效"));
    }
    let source = js_parse_number(source_folder_id);
    let target = js_parse_number(target_folder_id);
    let valid_positive_int = |v: f64| v.is_finite() && v.fract() == 0.0 && v > 0.0 && v <= 9_007_199_254_740_991.0;
    if !valid_positive_int(source) || !valid_positive_int(target) || source == target {
        return Err(AccountError::new("请选择不同的来源和目标收藏夹"));
    }
    Ok(json!({
        "operators": [{
            "operate_type": 3,
            "item_id": item,
            "folder_id": target as i64,
            "book_type": book_type.unwrap_or(2.0).max(1.0).floor() as i64,
            "content_type": content_type.unwrap_or(1.0).max(1.0).floor() as i64,
            "origin_folder_id": source as i64,
            "modify_time": modify_time.max(1),
        }]
    }))
}

fn js_parse_number(text: &str) -> f64 {
    let t = text.trim();
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

pub fn folder_remove_payload(
    item_id: &str,
    folder_ids: &[Value],
    content_type: Option<f64>,
    book_type: Option<f64>,
) -> AResult<Value> {
    let item = item_id.trim();
    if !valid_digits_nonzero(item, 1, 30) {
        return Err(AccountError::new("收藏条目编号无效"));
    }
    let mut ids: Vec<i64> = Vec::new();
    for v in folder_ids {
        let n = js_number(Some(v));
        if n.is_finite() && n.fract() == 0.0 && n > 0.0 && n <= 9_007_199_254_740_991.0 {
            let id = n as i64;
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    if ids.is_empty() {
        return Err(AccountError::new("未找到收藏夹成员关系"));
    }
    let book_type = book_type.unwrap_or(2.0).max(1.0).floor() as i64;
    let content_type = content_type.unwrap_or(1.0).max(1.0).floor() as i64;
    let operators: Vec<Value> = ids
        .into_iter()
        .map(|folder_id| {
            json!({
                "operate_type": 2,
                "item_id": item,
                "folder_id": folder_id,
                "book_type": book_type,
                "content_type": content_type,
            })
        })
        .collect();
    Ok(json!({ "operators": operators }))
}

pub fn folder_detail_payload(folder_id: &str, offset: i64, limit: i64) -> AResult<String> {
    let id = folder_id.trim();
    if !valid_digits_nonzero(id, 1, 30) {
        return Err(AccountError::new("收藏夹编号无效"));
    }
    let offset = offset.max(0);
    let limit = limit.max(1);
    let numeric = id.parse::<i64>().ok();
    if let Some(n) = numeric {
        if n > 0 && n.to_string() == id {
            // has_detail + folder_id 为数字或字符串均可，保持与 JS 一致：可安全整数时用数字
            return Ok(format!(
                "{{\"folder_id\":{},\"offset\":{},\"limit\":{},\"has_detail\":true}}",
                n, offset, limit
            ));
        }
    }
    Ok(format!(
        "{{\"folder_id\":{},\"offset\":{},\"limit\":{},\"has_detail\":true}}",
        id, offset, limit
    ))
}

// ===== 扫码 / Passport =====

pub fn parse_qr(payload: &Value) -> AResult<Value> {
    let data = response_data(payload)?;
    let token = pick_field(&data, &["token"]);
    let source = pick_field(&data, &["qrcode"]);
    if token.is_empty() || source.is_empty() {
        return Err(AccountError::new("红果登录二维码格式已变化"));
    }
    let image = if source.to_ascii_lowercase().starts_with("data:image/") {
        source.clone()
    } else {
        let part = source.rsplit("base64,").next().unwrap_or(&source);
        format!("data:image/png;base64,{}", part)
    };
    let raw_expiry = js_number(data.get("expire_time"));
    let now_secs = (now_ms() / 1000) as f64;
    let expires_in = if raw_expiry.is_finite() && raw_expiry > 1_000_000_000.0 {
        (raw_expiry - now_secs).clamp(0.0, 600.0)
    } else {
        let v = if raw_expiry.is_nan() { 0.0 } else { raw_expiry };
        v.clamp(0.0, 600.0)
    };
    Ok(json!({
        "token": token,
        "image": image,
        "expiresIn": expires_in.round() as i64,
    }))
}

pub fn parse_passport_profile(payload: &Value) -> AResult<Profile> {
    let data = response_data(payload)?;
    let id = pick_field(&data, &["user_id_str", "user_id"]);
    if id.is_empty() {
        return Err(AccountError::new("登录态未通过红果账号验证，请重新扫码"));
    }
    if !valid_digits_nonzero(&id, 1, 30) {
        return Err(AccountError::new("红果账号编号无效，请重新扫码"));
    }
    let mut nickname = clean_text(&pick_field(&data, &["name", "screen_name", "username"]), 100);
    if nickname.is_empty() {
        nickname = "红果用户".into();
    }
    Ok(Profile { id, nickname })
}

pub fn parse_stored_profile(value: &Value) -> Option<Profile> {
    let id = pick_field(value, &["id"]);
    if !valid_digits_nonzero(&id, 1, 30) {
        return None;
    }
    let mut nickname = clean_text(&pick_field(value, &["nickname"]), 100);
    if nickname.is_empty() {
        nickname = "红果用户".into();
    }
    Some(Profile { id, nickname })
}

fn epoch_seconds_to_ms(v: f64) -> f64 {
    if v > 0.0 && v < 10_000_000_000.0 {
        v * 1000.0
    } else {
        v
    }
}

fn parse_history_row(row: &Value) -> Option<Value> {
    if value_truthy(row.get("is_delete")) {
        return None;
    }
    let mut series_id = pick_field(row, &["book_id_str", "book_id", "series_id"]);
    if series_id.is_empty() {
        series_id = pick_field(row, &["series_id"]);
    }
    let mut episode_id = pick_field(row, &["vid", "item_id"]);
    if episode_id.is_empty() {
        episode_id = pick_field(row, &["item_id"]);
    }
    if !valid_digits(&series_id, 1, 30) || !valid_digits(&episode_id, 1, 30) {
        return None;
    }
    let index = js_number(row.get("vid_index"));
    let secs = |v: f64| -> f64 {
        let n = if v.is_nan() { 0.0 } else { v };
        (n / 1000.0).max(0.0)
    };
    let cur_raw = js_number(row.get("current_play_position").or_else(|| row.get("current_play_time")));
    let dur_raw = js_number(row.get("duration").or_else(|| row.get("current_total_time")));
    let raw_time = js_number(row.get("read_timestamp_ms").or_else(|| row.get("last_watch_time")));
    let raw_time = if raw_time.is_nan() { 0.0 } else { raw_time };
    let total = js_number(row.get("episode_cnt").or_else(|| row.get("episode_count")));
    Some(json!({
        "series_id": series_id,
        "series_title": clean_text(&pick_field(row, &["series_title", "book_name"]), 120),
        "cover": clean_cover(&pick_field(row, &["series_cover_url", "thumb_url", "cover"])),
        "episode_id": episode_id,
        "vid_index": if index.is_finite() && index.fract() == 0.0 && index > 0.0 { index as i64 } else { 0 },
        "currentTime": secs(cur_raw),
        "duration": secs(dur_raw),
        "updatedAt": epoch_seconds_to_ms(raw_time) as i64,
        "total": if total.is_finite() { total.max(0.0) as i64 } else { 0 },
        "account": true,
    }))
}

pub fn parse_history(payload: &Value) -> AResult<Vec<Value>> {
    let data = response_data(payload)?;
    let Some(rows) = data.get("data_list").and_then(Value::as_array) else {
        return Err(AccountError::new("APP 观看记录格式已变化"));
    };
    let mut items: Vec<Value> = rows.iter().filter_map(parse_history_row).collect();
    items.sort_by(|a, b| {
        let av = a.get("updatedAt").and_then(Value::as_i64).unwrap_or(0);
        let bv = b.get("updatedAt").and_then(Value::as_i64).unwrap_or(0);
        bv.cmp(&av)
    });
    let mut seen = std::collections::HashSet::new();
    items.retain(|row| seen.insert(row.get("series_id").and_then(Value::as_str).unwrap_or("").to_string()));
    items.truncate(50);
    Ok(items)
}

// ===== Passport 响应与短信二次验证 =====

#[derive(Clone, Debug)]
pub struct UpsmsChallenge {
    pub encrypt_uid: String,
    pub sms_code_key: String,
    pub mobile_ticket: String,
    pub log_id: String,
    pub destination: String,
    pub content: String,
    pub expires_at: u64,
}

fn short_text(value: Option<&Value>, max_len: usize) -> String {
    match value {
        Some(Value::String(s)) if !s.is_empty() && s.chars().count() <= max_len => s.clone(),
        _ => String::new(),
    }
}

fn extract_business_code(root: &Value) -> Option<String> {
    let data = root.get("data");
    let mut candidates: Vec<Value> = Vec::new();
    if let Some(data) = data.filter(|d| d.is_object()) {
        if let Some(v) = data.get("error_code") {
            if !v.is_null() {
                candidates.push(v.clone());
            }
        }
    }
    for key in ["error_code", "code"] {
        if let Some(v) = root.get(key) {
            if !v.is_null() {
                candidates.push(v.clone());
            }
        }
    }
    if candidates.is_empty() {
        return None;
    }
    let non_zero = candidates.iter().find(|v| value_text(Some(v)) != "0");
    let picked = non_zero.unwrap_or(&candidates[0]);
    let text = value_text(Some(picked));
    let t = text.trim();
    if t.is_empty() || t.len() > 6 {
        return None;
    }
    let body = t.strip_prefix('-').unwrap_or(t);
    if body.is_empty() || !body.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(t.to_string())
}

pub fn parse_upsms_challenge(root: &Value, now: u64) -> AResult<Option<UpsmsChallenge>> {
    let Some(data) = root.get("data").filter(|d| d.is_object()) else {
        return Ok(None);
    };
    let encrypt_uid = short_text(data.get("encrypt_uid"), 4096);
    let sms_code_key = short_text(data.get("sms_code_key"), 4096);
    if encrypt_uid.is_empty() || sms_code_key.is_empty() {
        return Ok(None);
    }
    let ways = data.get("verify_ways").and_then(Value::as_array);
    let Some(ways) = ways else {
        return Err(AccountError::with_code(
            "红果要求额外验证，但未提供可用的验证方式",
            "MFA_UNSUPPORTED",
        ));
    };
    if ways.is_empty() || ways.len() > 10 {
        return Err(AccountError::with_code(
            "红果要求额外验证，但未提供可用的验证方式",
            "MFA_UNSUPPORTED",
        ));
    }
    for way in ways {
        if !way.is_object() {
            continue;
        }
        let mut destination = way.get("channel_mobile").cloned();
        if let Some(Value::Array(arr)) = &destination {
            destination = arr.first().cloned();
        }
        let content = short_text(way.get("sms_content"), 500);
        let dest_text = destination
            .as_ref()
            .and_then(Value::as_str)
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let dest_body = dest_text.strip_prefix('+').unwrap_or(&dest_text);
        let dest_valid = !dest_text.is_empty()
            && dest_body.len() >= 3
            && dest_body.len() <= 20
            && dest_body.bytes().all(|b| b.is_ascii_digit());
        if dest_valid && !content.is_empty() {
            let event_params: Option<Value> = match data.get("event_params") {
                Some(Value::String(s)) if s.chars().count() <= 8192 => serde_json::from_str(s).ok(),
                Some(v @ Value::Object(_)) => Some(v.clone()),
                _ => None,
            };
            let log_id = event_params
                .as_ref()
                .and_then(|p| p.get("log_id"))
                .map(|v| short_text(Some(v), 4096))
                .unwrap_or_default();
            return Ok(Some(UpsmsChallenge {
                encrypt_uid,
                sms_code_key,
                mobile_ticket: short_text(data.get("mobile_ticket"), 4096),
                log_id,
                destination: dest_text,
                content,
                expires_at: now + 300_000,
            }));
        }
    }
    Err(AccountError::with_code(
        "红果要求的其他二次验证方式暂不支持，请在手机红果 App 检查账号状态",
        "MFA_UNSUPPORTED",
    ))
}

pub fn checked_passport_response(root: &Value, stage: &str) -> AResult<Value> {
    if !root.is_object() {
        return Err(AccountError::new("红果账号响应格式异常"));
    }
    let data = root.get("data");
    let code = extract_business_code(root);
    let message = root
        .get("message")
        .map(|v| value_text(Some(v)))
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let has_error = message == "error"
        || (code.is_some()
            && code.as_deref() != Some("0")
            && !(code.is_none() && message == "success"));
    if has_error {
        let code_str = code.as_deref().unwrap_or("");
        let has_captcha = data.map_or(false, |d| {
            d.is_object()
                && ([
                    "verify_center_decision_conf",
                    "captcha",
                ]
                .iter()
                .any(|k| value_truthy(d.get(*k)))
                    || code_str == "1105"
                    || code_str == "1104")
        });
        let fixed = match code_str {
            "7" => "红果暂时拒绝此次请求，请稍后再试",
            "14" => "客户端参数未被红果接受，请稍后重试",
            "1009" => "账号会话已过期，请重新登录",
            "1045" => "红果尚未确认上行短信，如已发送请稍等片刻再重试",
            "1104" | "1105" => "本次发码触发了红果人机校验，请在手机红果 App 获取验证码后填回此处登录",
            "2003" => "验证码无效或已过期，请核对后重试",
            "2004" => "验证码已过期，请重新获取",
            "2006" => "短信发送过于频繁，请稍后再试",
            _ => "",
        };
        let stage_label = match stage {
            "send" => "获取验证码",
            "login" => "短信登录",
            "verify" => "上行短信验证",
            "resume" => "验证后登录",
            "profile" => "核对登录账号",
            _ => "账号操作",
        };
        let base = if has_captcha {
            "本次发码触发了红果安全验证，请在手机红果 App 获取验证码后直接填回此处登录".to_string()
        } else if !fixed.is_empty() {
            fixed.to_string()
        } else {
            "红果未接受此次账号操作".to_string()
        };
        let detail = if code.is_some() {
            format!("{}；错误码 {}", stage_label, code_str)
        } else {
            stage_label.to_string()
        };
        return Err(AccountError {
            message: format!("{}（{}）", base, detail),
            code: String::new(),
            status: None,
            business_code: code.clone(),
            captcha_required: has_captcha,
            suggest_app_code: stage == "send",
            retry_after: None,
        });
    }
    match data {
        Some(d) if d.is_object() => Ok(d.clone()),
        _ => Err(AccountError::new("红果账号响应缺少资料")),
    }
}

pub fn normalize_passport_user_id(data: &Value) -> String {
    let raw = if data.get("user_id_str").map_or(false, |v| !v.is_null()) {
        data.get("user_id_str")
    } else {
        data.get("user_id")
    };
    let text = raw
        .map(|v| match v {
            Value::Number(n) => n.to_string(),
            Value::String(s) => s.clone(),
            _ => String::new(),
        })
        .unwrap_or_default();
    let t = text.trim();
    if valid_digits_nonzero(t, 1, 30) {
        t.to_string()
    } else {
        String::new()
    }
}

pub fn parse_json_response(outcome: &HttpOutcome, fallback_error: &str) -> AResult<Value> {
    if outcome.status != 200 {
        let status_text = if outcome.status == 0 {
            "未知".to_string()
        } else {
            outcome.status.to_string()
        };
        return Err(AccountError {
            message: format!("{}（HTTP {}）", fallback_error, status_text),
            status: Some(outcome.status),
            ..Default::default()
        });
    }
    let raw = &outcome.data;
    if raw.trim().is_empty() || raw.len() > 2 * 1024 * 1024 {
        return Err(AccountError::new("红果账号响应异常"));
    }
    let normalized = preserve_large_json_integers(raw, &["user_id"]);
    serde_json::from_str::<Value>(&normalized).map_err(|_| AccountError::new("红果账号响应格式异常"))
}

// ===== 扩展能力负载与解析（account-extras.js） =====

pub fn check_no_control_chars(text: &str) -> AResult<()> {
    for ch in text.chars() {
        let code = ch as u32;
        if (code < 32 && code != 10) || (127..160).contains(&code) {
            return Err(AccountError::new("内容包含不支持的控制字符"));
        }
    }
    Ok(())
}

pub fn assert_ok_code(payload: &Value, fallback: &str) -> AResult<Option<Value>> {
    let Some(root) = payload.as_object() else {
        return Err(AccountError::new(format!("{}：响应格式异常", fallback)));
    };
    let data = root.get("data");
    let code_value: Option<&Value> = match data {
        Some(d) if d.is_object() => {
            let err = d.get("error_code").filter(|v| !v.is_null() && value_text(Some(v)) != "0");
            if err.is_some() {
                err
            } else {
                root.get("code").filter(|v| !v.is_null()).or_else(|| {
                    root.get("error_code").filter(|v| !v.is_null())
                })
            }
        }
        _ => root
            .get("code")
            .filter(|v| !v.is_null())
            .or_else(|| root.get("error_code").filter(|v| !v.is_null())),
    };
    if let Some(code) = code_value {
        let text = value_text(Some(code));
        if text != "0" {
            let trimmed = text.trim();
            let numeric = trimmed.strip_prefix('-').unwrap_or(trimmed);
            let safe_code = if !trimmed.is_empty() && trimmed.len() <= 6 && numeric.bytes().all(|b| b.is_ascii_digit()) {
                trimmed.to_string()
            } else {
                String::new()
            };
            return Err(AccountError::new(format!(
                "{}{}",
                fallback,
                if safe_code.is_empty() {
                    String::new()
                } else {
                    format!("（错误码 {}）", safe_code)
                }
            )));
        }
    }
    Ok(data.filter(|d| d.is_object()).cloned())
}

pub fn build_create_folder_payload(name: &str) -> AResult<Value> {
    let trimmed = clean_text(name, 20);
    if trimmed.is_empty() {
        return Err(AccountError::new("收藏夹名称不能为空"));
    }
    Ok(json!({ "operate_type": 1, "operate_data": { "folder_name": trimmed } }))
}

pub fn build_rename_folder_payload(folder_id: &str, name: &str) -> AResult<String> {
    let fid = valid_numeric_id(folder_id, 1, 30);
    let trimmed = clean_text(name, 20);
    if fid.is_empty() {
        return Err(AccountError::new("收藏夹编号无效"));
    }
    if trimmed.is_empty() {
        return Err(AccountError::new("收藏夹名称不能为空"));
    }
    let quoted = serde_json::to_string(&trimmed).unwrap_or_else(|_| "\"\"".into());
    Ok(format!(
        "{{\"operate_type\":3,\"operate_data\":{{\"folder_id\":{},\"folder_name\":{}}}}}",
        fid, quoted
    ))
}

pub fn build_delete_folders_payload(folder_ids: &[Value]) -> AResult<String> {
    let mut ids: Vec<String> = Vec::new();
    for v in folder_ids {
        let id = valid_numeric_id(&value_text(Some(v)), 1, 30);
        if !id.is_empty() && !ids.contains(&id) {
            ids.push(id);
        }
    }
    if ids.is_empty() || ids.len() > 20 {
        return Err(AccountError::new("请选择要删除的收藏夹"));
    }
    Ok(format!(
        "{{\"operate_type\":2,\"operate_data\":{{\"folder_ids\":[{}]}}}}",
        ids.join(",")
    ))
}

pub fn build_series_like_payload(series_id: &str, video_id: &str, liked: bool) -> AResult<Value> {
    let sid = valid_numeric_id(series_id, 6, 30);
    if sid.is_empty() {
        return Err(AccountError::new("剧集编号无效"));
    }
    let vid = if video_id.is_empty() {
        String::new()
    } else {
        valid_numeric_id(video_id, 6, 30)
    };
    Ok(json!({
        "action_type": if liked { 3 } else { 4 },
        "object_type": 6,
        "object_id": if vid.is_empty() { sid.clone() } else { vid.clone() },
        "book_id": sid,
        "video_id": if vid.is_empty() { sid } else { vid },
        "action_category": 0,
        "action_reason_remark": "",
        "has_aigc_content": false,
        "modify_count": 1,
        "business_param": {
            "shark_param": {
                "enter_from": "ShortSeriesDetailActivity",
                "previous_page": "MainFragmentActivity",
                "page_list": "MainFragmentActivity,ShortSeriesDetailActivity",
            }
        }
    }))
}

pub fn build_reservation_payload(item_id: &str, reserved: bool) -> AResult<Value> {
    let id = valid_numeric_id(item_id, 6, 30);
    if id.is_empty() {
        return Err(AccountError::new("预约剧集编号无效"));
    }
    Ok(json!({
        "item_id": id,
        "item_type": 1,
        "op_type": if reserved { 1 } else { 2 },
        "wish_list_all_del": 0,
        "shark_param": {
            "enter_from": "BulletActivity",
            "previous_page": "MainFragmentActivity",
            "page_list": "MainFragmentActivity,BulletActivity",
        }
    }))
}

pub struct PublishBuilt {
    pub path: String,
    pub body: Value,
}

fn opt_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::Null) | None => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => value_text(Some(v)),
    }
}

pub fn build_publish_payload(options: &Value) -> AResult<PublishBuilt> {
    let obj = options.as_object().cloned().unwrap_or_default();
    let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("comments").to_string();
    if ![
        "comments",
        "danmaku",
        "replies",
        "danmaku-replies",
        "reviews",
        "review-replies",
    ]
    .contains(&kind.as_str())
    {
        return Err(AccountError::new("不支持的发送类型"));
    }
    let sid = valid_numeric_id(&opt_text(obj.get("seriesId")), 6, 30);
    let vid = valid_numeric_id(&opt_text(obj.get("videoId")), 6, 30);
    if sid.is_empty() || vid.is_empty() {
        return Err(AccountError::new("剧集或分集编号无效，请重新打开播放器"));
    }
    let raw = opt_text(obj.get("text"));
    check_no_control_chars(&raw)?;
    let trimmed = raw.trim().to_string();
    let is_dm = kind == "danmaku" || kind == "danmaku-replies";
    let max_len = if is_dm { 50 } else { 500 };
    if trimmed.is_empty() || trimmed.chars().count() > max_len {
        return Err(AccountError::new(if max_len == 50 {
            "弹幕需为 1–50 字"
        } else {
            "评论需为 1–500 字"
        }));
    }
    let raw_offset = obj
        .get("offsetMs")
        .map(|v| js_number(Some(v)))
        .filter(|n| n.is_finite())
        .unwrap_or(0.0)
        .max(0.0)
        .floor() as i64;
    let duration = obj
        .get("durationMs")
        .map(|v| js_number(Some(v)))
        .filter(|n| n.is_finite())
        .unwrap_or(0.0)
        .max(0.0)
        .floor() as i64;
    if is_dm && duration > 0 && raw_offset > duration + 5000 {
        return Err(AccountError::new("弹幕时间位置超出本集时长"));
    }
    let offset = if is_dm && duration > 0 && raw_offset >= duration {
        (duration - 1).max(0)
    } else {
        raw_offset
    };
    if kind == "reviews" || kind == "review-replies" {
        let reply = kind == "review-replies";
        if raw_offset != 0 {
            return Err(AccountError::new("剧评不绑定播放时间，内容尚未发送"));
        }
        let mut business = Map::new();
        business.insert("book_id".into(), json!(sid));
        business.insert("ignore_urge_rule".into(), json!(false));
        business.insert("has_aigc_content".into(), json!(false));
        business.insert("is_confirm_request".into(), json!(false));
        business.insert("offset".into(), json!(0));
        business.insert("read_item_cnt".into(), json!(0));
        business.insert("support_para_audio_play".into(), json!(false));
        business.insert("text_feature".into(), json!({}));
        business.insert("video_is_muted".into(), json!(0));
        business.insert("from_famous_comment_id".into(), json!(0));
        let mut body = Map::new();
        body.insert("aid".into(), json!(8662));
        body.insert("group_id".into(), json!(sid));
        body.insert("group_type".into(), json!(1));
        body.insert("data_type".into(), json!(2));
        body.insert("commit_source".into(), json!(if reply { 13 } else { 12 }));
        body.insert("text".into(), json!(trimmed));
        if reply {
            let reply_target = obj.get("replyTarget").filter(|v| v.is_object());
            let comment_id = valid_numeric_id(
                &reply_target
                    .map(|t| opt_text(t.get("commentId")))
                    .unwrap_or_default(),
                5,
                30,
            );
            if comment_id.is_empty() {
                return Err(AccountError::new("回复对象无效"));
            }
            body.insert("reply_to_comment_id".into(), json!(comment_id));
            business.insert("log_extra".into(), json!({}));
            let reply_id = reply_target
                .map(|t| valid_numeric_id(&opt_text(t.get("replyId")), 5, 30))
                .unwrap_or_default();
            if !reply_id.is_empty() {
                body.insert("reply_to_reply_id".into(), json!(reply_id));
            }
        } else {
            body.insert("comment_type".into(), json!(0));
            body.insert("image_data".into(), json!([]));
            body.insert("rich_text".into(), json!([]));
            business.insert("aigc_template_id".into(), json!(0));
            business.insert("aigc_template_text".into(), json!(""));
            business.insert("comment_tag_list".into(), json!([]));
        }
        body.insert("business_param".into(), Value::Object(business));
        return Ok(PublishBuilt {
            path: if reply {
                "/novel/commentapi/reply/add/v1/".into()
            } else {
                "/novel/commentapi/comment/add/v1/".into()
            },
            body: Value::Object(body),
        });
    }
    if kind == "replies" || kind == "danmaku-replies" {
        let reply_target = obj.get("replyTarget").filter(|v| v.is_object());
        let comment_id = valid_numeric_id(
            &reply_target.map(|t| opt_text(t.get("commentId"))).unwrap_or_default(),
            5,
            30,
        );
        if comment_id.is_empty() {
            return Err(AccountError::new("回复对象无效"));
        }
        let dm_reply = kind == "danmaku-replies";
        let mut body = Map::new();
        body.insert("aid".into(), json!(8662));
        body.insert("group_id".into(), json!(vid));
        body.insert("group_type".into(), json!(30));
        body.insert("data_type".into(), json!(if dm_reply { 20 } else { 4 }));
        body.insert("commit_source".into(), json!(if dm_reply { 1501 } else { 9 }));
        body.insert("text".into(), json!(trimmed));
        body.insert("reply_to_comment_id".into(), json!(comment_id));
        let mut business = Map::new();
        business.insert("book_id".into(), json!(sid));
        business.insert("ignore_urge_rule".into(), json!(false));
        business.insert("text_feature".into(), json!({}));
        business.insert("has_aigc_content".into(), json!(false));
        business.insert("offset".into(), json!(if dm_reply { offset } else { 0 }));
        business.insert("log_extra".into(), json!({}));
        if dm_reply {
            business.insert(
                "shark_param".into(),
                json!({
                    "enter_from": "MainFragmentActivity",
                    "previous_page": "",
                    "page_list": "MainFragmentActivity",
                }),
            );
        }
        body.insert("business_param".into(), Value::Object(business));
        let reply_id = reply_target
            .map(|t| valid_numeric_id(&opt_text(t.get("replyId")), 5, 30))
            .unwrap_or_default();
        let user_id = reply_target
            .map(|t| valid_numeric_id(&opt_text(t.get("userId")), 5, 30))
            .unwrap_or_default();
        if !dm_reply && !reply_id.is_empty() {
            body.insert("reply_to_reply_id".into(), json!(reply_id));
        }
        if !user_id.is_empty() {
            body.insert("reply_to_userid".into(), json!(user_id));
        }
        return Ok(PublishBuilt {
            path: "/novel/commentapi/reply/add/v1/".into(),
            body: Value::Object(body),
        });
    }
    let mut business = Map::new();
    business.insert("book_id".into(), json!(sid));
    business.insert("ignore_urge_rule".into(), json!(false));
    business.insert("offset".into(), json!(if is_dm { offset } else { 0 }));
    if !is_dm {
        business.insert("text_feature".into(), json!({}));
        business.insert("has_aigc_content".into(), json!(false));
        business.insert("preset_text_id".into(), json!(""));
        business.insert("log_extra".into(), json!({}));
    }
    Ok(PublishBuilt {
        path: "/novel/commentapi/comment/add/v1/".into(),
        body: json!({
            "aid": 8662,
            "group_id": vid,
            "group_type": 30,
            "data_type": if is_dm { 20 } else { 4 },
            "commit_source": if is_dm { 1500 } else { 3 },
            "text": trimmed,
            "business_param": Value::Object(business),
        }),
    })
}

pub fn build_comment_like_payload(kind: &str, comment_id: &str, video_id: &str, liked: bool) -> AResult<Value> {
    let cid = valid_numeric_id(comment_id, 5, 30);
    if cid.is_empty() {
        return Err(AccountError::new("评论或弹幕编号无效"));
    }
    if kind == "danmaku" {
        let vid = valid_numeric_id(video_id, 6, 30);
        if vid.is_empty() {
            return Err(AccountError::new("缺少本集标识，无法点赞弹幕"));
        }
        return Ok(json!({
            "object_id": cid,
            "object_type": 2,
            "action_type": if liked { 8 } else { 9 },
            "comment_type": 20,
            "aid": 8662,
            "business_param": {
                "shark_param": {
                    "enter_from": "MainFragmentActivity",
                    "previous_page": "",
                    "page_list": "MainFragmentActivity",
                    "target": cid,
                    "section_id": vid,
                    "action_source": "default_digg_source",
                }
            }
        }));
    }
    Ok(json!({
        "object_id": cid,
        "object_type": 8,
        "action_type": if liked { 8 } else { 9 },
        "comment_type": 4,
        "business_param": {
            "shark_param": {
                "enter_from": "MainFragmentActivity",
                "previous_page": "",
                "page_list": "MainFragmentActivity",
            }
        }
    }))
}

pub fn build_delete_comment_payload(kind: &str, comment_id: &str) -> AResult<Value> {
    let cid = valid_numeric_id(comment_id, 5, 30);
    if cid.is_empty() {
        return Err(AccountError::new("评论编号无效"));
    }
    let pair = match kind {
        "comments" => (4, 4),
        "replies" => (4, 9),
        "danmaku" => (20, 4),
        "reviews" => (2, 4),
        "review-replies" => (2, 9),
        _ => return Err(AccountError::new("不支持的删除类型")),
    };
    let mut obj = Map::new();
    obj.insert("comment_id".into(), json!(cid));
    obj.insert("service_id".into(), json!(pair.0));
    obj.insert("data_type".into(), json!(pair.1));
    if kind == "danmaku" {
        obj.insert("aid".into(), json!(8662));
    }
    Ok(Value::Object(obj))
}

fn receipt_code_short(code: &str) -> bool {
    let trimmed = code.trim();
    if trimmed.is_empty() || trimmed.len() > 6 {
        return false;
    }
    trimmed
        .strip_prefix('-')
        .unwrap_or(trimmed)
        .bytes()
        .all(|b| b.is_ascii_digit())
}

/// 按旧版发布回执语义解析发送响应：accepted / rejected / unknown。
pub fn publish_receipt_from_response(root: Option<&Value>, kind: &str) -> Value {
    let unknown = json!({
        "state": "unknown",
        "message": "发送结果尚未确认，请先在手机红果检查，勿重复发送。",
        "commentId": "",
    });
    let Some(root_obj) = root.and_then(Value::as_object) else {
        return unknown;
    };
    let data = root_obj.get("data");
    let mut code_value = root_obj.get("code").cloned();
    if let Some(data_obj) = data.and_then(Value::as_object) {
        if let Some(err) = data_obj
            .get("error_code")
            .filter(|v| !v.is_null() && value_text(Some(v)) != "0")
        {
            code_value = Some(err.clone());
        }
    }
    let code_text = code_value
        .as_ref()
        .map(|v| value_text(Some(v)))
        .unwrap_or_default();
    let trimmed = code_text.trim().to_string();
    if receipt_code_short(&trimmed) && trimmed != "0" {
        return json!({
            "state": "rejected",
            "message": format!("红果未接受此次发送（错误码 {}）。草稿已保留。", trimmed),
            "commentId": "",
        });
    }
    if trimmed != "0" {
        return unknown;
    }
    let Some(data_obj) = data.and_then(Value::as_object) else {
        return unknown;
    };
    let is_reply = matches!(kind, "replies" | "review-replies" | "danmaku-replies");
    let is_review = matches!(kind, "reviews" | "review-replies");
    let name = if is_reply {
        "reply"
    } else if is_review {
        "review"
    } else {
        "comment"
    };
    let comment_obj = match data_obj.get(name) {
        Some(Value::Object(m)) => m.clone(),
        _ => data_obj.clone(),
    };
    let mut cid = String::new();
    let primary_keys: &[&str] = if is_reply {
        &["reply_id"]
    } else if is_review {
        &["review_id", "comment_id"]
    } else {
        &["comment_id"]
    };
    for key in primary_keys {
        let v = opt_text(comment_obj.get(*key));
        if !v.is_empty() {
            cid = v;
            break;
        }
    }
    if cid.is_empty() {
        for key in ["reply_id", "review_id", "comment_id"] {
            let v = opt_text(data_obj.get(key));
            if !v.is_empty() {
                cid = v;
                break;
            }
        }
    }
    if !valid_numeric_id(&cid, 5, 30).is_empty() {
        return json!({
            "state": "accepted",
            "message": "已提交给红果，公开展示可能稍有延迟。",
            "commentId": cid,
        });
    }
    unknown
}

/// 按旧版删除回执语义解析删除响应。
pub fn delete_receipt_from_response(root: &Value, comment_id: &str) -> &'static str {
    let Some(root_obj) = root.as_object() else {
        return "unknown";
    };
    let data = root_obj.get("data");
    let mut code_value = root_obj.get("code").cloned();
    if let Some(data_obj) = data.and_then(Value::as_object) {
        if let Some(cid) = data_obj.get("comment_id").filter(|v| !v.is_null()) {
            if value_text(Some(cid)) != comment_id {
                return "unknown";
            }
        }
        if let Some(err) = data_obj
            .get("error_code")
            .filter(|v| !v.is_null() && value_text(Some(v)) != "0")
        {
            code_value = Some(err.clone());
        }
    }
    let Some(code_value) = code_value else {
        return "unknown";
    };
    let text = value_text(Some(&code_value));
    let trimmed = text.trim();
    if !receipt_code_short(trimmed) {
        return "unknown";
    }
    if trimmed == "0" {
        "accepted"
    } else {
        "rejected"
    }
}

pub fn build_follow_user_payload(user_id: &str, following: bool) -> AResult<Value> {
    let uid = valid_numeric_id(user_id, 5, 30);
    if uid.is_empty() {
        return Err(AccountError::new("创作者编号无效"));
    }
    Ok(json!({
        "object_id": uid,
        "object_type": 1,
        "action_type": if following { 25 } else { 26 },
        "aid": 8662,
        "business_param": {
            "shark_param": {
                "enter_from": "ShortSeriesDetailActivity",
                "previous_page": "MainFragmentActivity",
                "page_list": "MainFragmentActivity,ShortSeriesDetailActivity",
            }
        }
    }))
}

pub fn parse_likes_page(payload: &Value) -> AResult<Value> {
    let data = assert_ok_code(payload, "读取我的点赞失败")?.unwrap_or_else(|| json!({}));
    let rows = data
        .get("mixed_data_list")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut items: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in &rows {
        let Some(video) = row.get("video_data").filter(|v| v.is_object()) else {
            continue;
        };
        let detail = video
            .get("video_detail")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({}));
        let sid = valid_numeric_id(
            &pick_field(&detail, &["series_id_str"])
                .or_else_nonempty(|| pick_field(video, &["series_id"]))
                .or_else_nonempty(|| pick_field(&detail, &["series_id"])),
            6,
            30,
        );
        if sid.is_empty() || !seen.insert(sid.clone()) {
            continue;
        }
        let title_src = pick_field(&detail, &["series_title"]);
        let title_src = if title_src.is_empty() {
            pick_field(video, &["title"])
        } else {
            title_src
        };
        let cover_src = pick_field(&detail, &["series_cover"]);
        let cover_src = if cover_src.is_empty() {
            pick_field(video, &["cover"])
        } else {
            cover_src
        };
        let intro_src = pick_field(&detail, &["series_intro"]);
        let intro_src = if intro_src.is_empty() {
            pick_field(video, &["video_desc"])
        } else {
            intro_src
        };
        let total = js_number(
            detail
                .get("episode_cnt")
                .or_else(|| video.get("episode_cnt")),
        );
        let display_title = if title_src.is_empty() { format!("剧集 {}", sid) } else { title_src.clone() };
        items.push(json!({
            "series_id": sid,
            "series_title": clean_text(&display_title, 120),
            "cover": clean_cover(&cover_src),
            "intro": clean_text(&intro_src, 300),
            "total": if total.is_finite() { total.max(0.0) as i64 } else { 0 },
        }));
    }
    Ok(json!({
        "items": items,
        "hasMore": data.get("has_more").and_then(Value::as_bool) == Some(true),
        "nextOffset": js_number(data.get("next_offset")).let_or(0.0) as i64,
    }))
}

trait StrExt {
    fn or_else_nonempty<F: FnOnce() -> String>(self, f: F) -> String;
}
impl StrExt for String {
    fn or_else_nonempty<F: FnOnce() -> String>(self, f: F) -> String {
        if self.is_empty() {
            f()
        } else {
            self
        }
    }
}

trait NumExt {
    fn let_or(self, default: f64) -> f64;
}
impl NumExt for f64 {
    fn let_or(self, default: f64) -> f64 {
        if self.is_finite() {
            self
        } else {
            default
        }
    }
}

pub fn parse_reservations_page(payload: &Value, online: bool) -> AResult<Value> {
    let data = assert_ok_code(payload, "读取我的预约失败")?.unwrap_or_else(|| json!({}));
    let rows = data
        .get("subscribe_items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut items: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in &rows {
        if !row.is_object() || row.get("has_subscribed").and_then(Value::as_bool) == Some(false) {
            continue;
        }
        let detail = row
            .get("subscribe_data")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({}));
        let video_detail = detail
            .get("video_detail")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({}));
        let sid = valid_numeric_id(
            &pick_field(&detail, &["series_id"])
                .or_else_nonempty(|| pick_field(row, &["item_id"])),
            6,
            30,
        );
        let reservation_id = valid_numeric_id(
            &pick_field(row, &["item_id"])
                .or_else_nonempty(|| pick_field(&detail, &["series_id"])),
            6,
            30,
        );
        if sid.is_empty() || !seen.insert(sid.clone()) {
            continue;
        }
        let publish_at = js_number(
            row.get("schedule_publish_time")
                .or_else(|| row.get("expected_publish_time")),
        );
        let publish_at_ms = if publish_at.is_finite() {
            epoch_seconds_to_ms(publish_at) as i64
        } else {
            0
        };
        let mut title_src = pick_field(&video_detail, &["series_title"]);
        if title_src.is_empty() {
            title_src = pick_field(&detail, &["title"]);
        }
        if title_src.is_empty() {
            title_src = pick_field(row, &["name"]);
        }
        let mut cover_src = pick_field(&video_detail, &["series_cover"]);
        if cover_src.is_empty() {
            cover_src = pick_field(&detail, &["cover"]);
        }
        if cover_src.is_empty() {
            cover_src = pick_field(row, &["cover"]);
        }
        let mut intro_src = pick_field(&video_detail, &["series_intro"]);
        if intro_src.is_empty() {
            intro_src = pick_field(&detail, &["video_desc"]);
        }
        if intro_src.is_empty() {
            intro_src = pick_field(row, &["item_desc"]);
        }
        let total = js_number(
            video_detail
                .get("episode_cnt")
                .or_else(|| detail.get("episode_cnt")),
        );
        let is_online = row
            .get("is_online")
            .and_then(Value::as_bool)
            .unwrap_or(online);
        let display_title_owned = if title_src.is_empty() { format!("剧集 {}", sid) } else { title_src.clone() };
        items.push(json!({
            "series_id": sid,
            "reservationId": if reservation_id.is_empty() { sid.clone() } else { reservation_id },
            "series_title": clean_text(&display_title_owned, 120),
            "cover": clean_cover(&cover_src),
            "intro": clean_text(&intro_src, 300),
            "total": if total.is_finite() { total.max(0.0) as i64 } else { 0 },
            "online": is_online,
            "note": clean_text(&pick_field(row, &["expected_rec_text"]), 120),
            "publishAt": publish_at_ms,
        }));
    }
    Ok(json!({
        "items": items,
        "hasMore": data.get("has_more").and_then(Value::as_bool) == Some(true),
        "nextOffset": js_number(data.get("next_offset")).let_or(0.0) as i64,
        "onlineTotal": js_number(data.get("online_total_count")).let_or(0.0) as i64,
        "offlineTotal": js_number(data.get("offline_total_count")).let_or(0.0) as i64,
    }))
}

pub fn parse_message_unread(payload: &Value) -> AResult<Value> {
    let data = assert_ok_code(payload, "读取未读消息数失败")?.unwrap_or_else(|| json!({}));
    let groups = data
        .get("msg_group_list")
        .and_then(Value::as_array)
        .or_else(|| data.get("group_list").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default();
    let mut mention = 0i64;
    let mut comment = 0i64;
    let mut like = 0i64;
    let mut fan = 0i64;
    let mut system = 0i64;
    for item in &groups {
        let kind = js_number(item.get("msg_group_type").or_else(|| item.get("type")));
        let num = js_number(item.get("unread_count").or_else(|| item.get("count")));
        let num = if num.is_finite() { num.max(0.0) as i64 } else { 0 };
        match kind as i64 {
            1 => mention += num,
            2 => comment += num,
            3 => like += num,
            4 => fan += num,
            5 => system += num,
            _ => {}
        }
    }
    Ok(json!({
        "total": mention + comment + like + fan + system,
        "mention": mention,
        "comment": comment,
        "like": like,
        "fan": fan,
        "system": system,
    }))
}

pub fn parse_messages_page(payload: &Value) -> AResult<Value> {
    let data = assert_ok_code(payload, "读取我的消息失败")?.unwrap_or_else(|| json!({}));
    let rows = data
        .get("msg_list")
        .and_then(Value::as_array)
        .or_else(|| data.get("message_list").and_then(Value::as_array))
        .or_else(|| data.get("list").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default();
    let mut items = Vec::new();
    for row in &rows {
        if !row.is_object() {
            continue;
        }
        let mut id = pick_field(row, &["msg_id_str", "msg_id", "id"]);
        let raw_time = js_number(row.get("create_time").or_else(|| row.get("timestamp")));
        let raw_time = if raw_time.is_nan() { 0.0 } else { raw_time };
        if id.is_empty() {
            id = format!("{}-{}", raw_time as i64, &random_hex(4)[..8]);
        }
        let sender = row
            .get("from_user")
            .or_else(|| row.get("user_info"))
            .cloned()
            .unwrap_or_else(|| json!({}));
        let msg_type = js_number(row.get("msg_group_type").or_else(|| row.get("msg_type")));
        let mut sender_name = pick_field(&sender, &["name", "screen_name"]);
        if sender_name.is_empty() {
            sender_name = pick_field(row, &["from_user_name"]);
        }
        let sender_id = valid_numeric_id(
            &pick_field(&sender, &["user_id_str"])
                .or_else_nonempty(|| pick_field(&sender, &["user_id"]))
                .or_else_nonempty(|| pick_field(row, &["from_user_id"])),
            5,
            30,
        );
        let mut content_src = pick_field(row, &["content"]);
        if content_src.is_empty() {
            content_src = pick_field(row, &["text"]);
        }
        if content_src.is_empty() {
            content_src = pick_field(row, &["desc"]);
        }
        if content_src.is_empty() {
            content_src = pick_field(row, &["title"]);
        }
        let mut quote_src = pick_field(row, &["quote_content"]);
        if quote_src.is_empty() {
            quote_src = pick_field(row, &["origin_content"]);
        }
        if quote_src.is_empty() {
            quote_src = pick_field(row, &["series_title"]);
        }
        let series_id = valid_numeric_id(
            &pick_field(row, &["book_id_str"])
                .or_else_nonempty(|| pick_field(row, &["book_id"]))
                .or_else_nonempty(|| pick_field(row, &["series_id"])),
            6,
            30,
        );
        items.push(json!({
            "id": id,
            "type": if msg_type.is_finite() { msg_type as i64 } else { 0 },
            "senderName": clean_text(if sender_name.is_empty() { "红果用户" } else { &sender_name }, 60),
            "senderId": sender_id,
            "senderAvatar": clean_cover(&pick_field(&sender, &["avatar_url"])),
            "content": clean_text(&content_src, 240),
            "quote": clean_text(&quote_src, 120),
            "seriesId": series_id,
            "createdAt": epoch_seconds_to_ms(raw_time) as i64,
        }));
    }
    let mut next_cursor = pick_field(&data, &["next_max_msg_id"]);
    if next_cursor.is_empty() {
        next_cursor = pick_field(&data, &["cursor"]);
    }
    Ok(json!({
        "items": items,
        "hasMore": data.get("has_more").and_then(Value::as_bool) == Some(true),
        "nextCursor": next_cursor,
    }))
}

pub fn parse_creator_profile(payload: &Value) -> AResult<Value> {
    let data = assert_ok_code(payload, "读取创作者主页失败")?.unwrap_or_else(|| json!({}));
    let user = data
        .get("user_info")
        .or_else(|| data.get("profile"))
        .unwrap_or(&data);
    let uid = valid_numeric_id(
        &pick_field(user, &["user_id_str"])
            .or_else_nonempty(|| pick_field(user, &["user_id"]))
            .or_else_nonempty(|| pick_field(&data, &["user_id"])),
        5,
        30,
    );
    if uid.is_empty() {
        return Err(AccountError::new("未找到该创作者主页"));
    }
    let mut name = pick_field(user, &["name"]);
    if name.is_empty() {
        name = pick_field(user, &["screen_name"]);
    }
    if name.is_empty() {
        name = pick_field(user, &["nickname"]);
    }
    let mut avatar_src = pick_field(user, &["avatar_url"]);
    if avatar_src.is_empty() {
        avatar_src = pick_field(user, &["avatar"]);
    }
    let mut bio_src = pick_field(user, &["description"]);
    if bio_src.is_empty() {
        bio_src = pick_field(user, &["intro"]);
    }
    if bio_src.is_empty() {
        bio_src = pick_field(user, &["signature"]);
    }
    let follow_status = js_number(user.get("follow_status"));
    let following = user.get("is_following").and_then(Value::as_bool) == Some(true)
        || follow_status == 1.0
        || follow_status == 2.0;
    let followers = js_number(user.get("followers_count").or_else(|| user.get("fans_count")));
    let following_count = js_number(user.get("followings_count").or_else(|| user.get("follow_count")));
    let likes = js_number(user.get("digg_count").or_else(|| user.get("likes_count")));
    Ok(json!({
        "userId": uid,
        "name": clean_text(if name.is_empty() { "红果创作者" } else { &name }, 80),
        "avatar": clean_cover(&avatar_src),
        "bio": clean_text(&bio_src, 300),
        "following": following,
        "followersCount": if followers.is_finite() { followers.max(0.0) as i64 } else { 0 },
        "followingCount": if following_count.is_finite() { following_count.max(0.0) as i64 } else { 0 },
        "likesCount": if likes.is_finite() { likes.max(0.0) as i64 } else { 0 },
    }))
}

pub fn parse_creator_works(payload: &Value) -> AResult<Value> {
    let data = assert_ok_code(payload, "读取创作者作品失败")?.unwrap_or_else(|| json!({}));
    let rows = data
        .get("data_list")
        .and_then(Value::as_array)
        .or_else(|| data.get("book_list").and_then(Value::as_array))
        .or_else(|| data.get("series_list").and_then(Value::as_array))
        .or_else(|| data.get("items").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default();
    let mut items = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in &rows {
        if !row.is_object() {
            continue;
        }
        let book = row
            .get("video_data")
            .or_else(|| row.get("book_info"))
            .or_else(|| row.get("series_info"))
            .filter(|v| v.is_object())
            .unwrap_or(row);
        let detail = book
            .get("video_detail")
            .filter(|v| v.is_object())
            .unwrap_or(book);
        let sid = valid_numeric_id(
            &pick_field(detail, &["series_id_str"])
                .or_else_nonempty(|| pick_field(detail, &["series_id"]))
                .or_else_nonempty(|| pick_field(detail, &["book_id_str"]))
                .or_else_nonempty(|| pick_field(detail, &["book_id"]))
                .or_else_nonempty(|| pick_field(row, &["series_id"]))
                .or_else_nonempty(|| pick_field(row, &["book_id"])),
            6,
            30,
        );
        if sid.is_empty() || !seen.insert(sid.clone()) {
            continue;
        }
        let mut title_src = pick_field(detail, &["series_title"]);
        if title_src.is_empty() {
            title_src = pick_field(detail, &["book_name"]);
        }
        if title_src.is_empty() {
            title_src = pick_field(detail, &["title"]);
        }
        let mut cover_src = pick_field(detail, &["series_cover"]);
        if cover_src.is_empty() {
            cover_src = pick_field(detail, &["thumb_url"]);
        }
        if cover_src.is_empty() {
            cover_src = pick_field(detail, &["cover"]);
        }
        let mut intro_src = pick_field(detail, &["series_intro"]);
        if intro_src.is_empty() {
            intro_src = pick_field(detail, &["abstract"]);
        }
        if intro_src.is_empty() {
            intro_src = pick_field(detail, &["video_desc"]);
        }
        let total = js_number(
            detail
                .get("episode_cnt")
                .or_else(|| detail.get("episode_count"))
                .or_else(|| detail.get("total")),
        );
        let display_title = if title_src.is_empty() { format!("剧集 {}", sid) } else { title_src.clone() };
        items.push(json!({
            "series_id": sid,
            "series_title": clean_text(&display_title, 120),
            "cover": clean_cover(&cover_src),
            "intro": clean_text(&intro_src, 240),
            "total": if total.is_finite() { total.max(0.0) as i64 } else { 0 },
        }));
    }
    let mut next_cursor = pick_field(&data, &["cursor"]);
    if next_cursor.is_empty() {
        next_cursor = pick_field(&data, &["next_cursor"]);
    }
    Ok(json!({
        "items": items,
        "hasMore": data.get("has_more").and_then(Value::as_bool) == Some(true),
        "nextCursor": next_cursor,
    }))
}

// ===== 匿名播放设备注册（playback-device.js） =====

const REGISTER_URL: &str = "https://log5-applog-lf.fqnovel.com/service/2/device_register/?tt_data=a&cronet_version=8d40f833_2026-03-03&ttnet_version=4.2.243.31-douyin&use_store_region_cookie=1";
const KDF_SALT: [u8; 64] = [
    0x4d, 0xd4, 0xc2, 0xe6, 0xb8, 0x31, 0x62, 0x09, 0x0e, 0x52, 0xb3, 0xc7, 0xa6, 0x73, 0x3b, 0xa4,
    0x1c, 0xb2, 0x46, 0x2b, 0x82, 0x9a, 0xb5, 0x8a, 0x19, 0x6b, 0x39, 0xdb, 0x57, 0x17, 0x75, 0x24,
    0xf4, 0x9b, 0xaf, 0x7f, 0x08, 0xe8, 0xd6, 0x8d, 0x26, 0xa7, 0x2e, 0x37, 0xc1, 0xa9, 0x5a, 0x2f,
    0x1f, 0x05, 0xa5, 0x18, 0x92, 0xae, 0xf2, 0x94, 0x97, 0x32, 0xb6, 0x2a, 0x38, 0xaa, 0xdd, 0x58,
];

fn response_id(response: &Value, name: &str) -> String {
    let str_key = format!("{}_str", name);
    let preferred = response.get(&str_key);
    let value = match preferred {
        Some(Value::String(s)) if !s.is_empty() => Some(Value::String(s.clone())),
        _ => response.get(name).cloned(),
    };
    match value {
        Some(Value::Number(n)) => {
            if let Some(i) = n.as_i64() {
                if i > 0 && i <= 9_007_199_254_740_991 {
                    return i.to_string();
                }
            }
            String::new()
        }
        Some(Value::String(s)) => {
            if valid_digits_nonzero(s.trim(), 1, 30) {
                s.trim().to_string()
            } else {
                String::new()
            }
        }
        _ => String::new(),
    }
}

struct DeviceRegistrationCache {
    identity: Option<Identity>,
    retry_after: u64,
}

fn device_cache() -> &'static tokio::sync::Mutex<DeviceRegistrationCache> {
    static CACHE: OnceLock<tokio::sync::Mutex<DeviceRegistrationCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        tokio::sync::Mutex::new(DeviceRegistrationCache {
            identity: None,
            retry_after: 0,
        })
    })
}

const PLAYBACK_DEVICE_TTL_MS: u64 = 7 * 24 * 60 * 60 * 1000;

fn playback_device_cache_path() -> std::path::PathBuf {
    crate::paths::AppPaths::resolve()
        .user_data
        .join("playback_device.json")
}

fn load_persisted_playback_device(now: u64) -> Option<Identity> {
    let path = playback_device_cache_path();
    let text = std::fs::read_to_string(&path).ok()?;
    let val: Value = serde_json::from_str(&text).ok()?;
    let expires_at = val.get("expires_at").and_then(Value::as_u64).unwrap_or(0);
    if expires_at <= now {
        return None;
    }
    let device_id = val.get("device_id").and_then(Value::as_str)?.trim().to_string();
    let iid = val.get("iid").and_then(Value::as_str)?.trim().to_string();
    let cdid = val.get("cdid").and_then(Value::as_str)?.trim().to_string();
    if !valid_digits_nonzero(&device_id, 1, 30)
        || !valid_digits_nonzero(&iid, 1, 30)
        || cdid.is_empty()
    {
        return None;
    }
    Some(Identity {
        device_id,
        iid,
        cdid,
    })
}

fn save_persisted_playback_device(identity: &Identity, now: u64) {
    let path = playback_device_cache_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let payload = json!({
        "device_id": identity.device_id,
        "iid": identity.iid,
        "cdid": identity.cdid,
        "saved_at": now,
        "expires_at": now.saturating_add(PLAYBACK_DEVICE_TTL_MS),
    });
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, payload.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

fn remove_persisted_playback_device() {
    let _ = std::fs::remove_file(playback_device_cache_path());
}

/// 清空已缓存的匿名播放/搜索设备身份（遇到 200 空体等风控拦截时触发重新注册）。
pub async fn reset_registered_playback_device() {
    let mut cache = device_cache().lock().await;
    cache.identity = None;
    cache.retry_after = 0;
    remove_persisted_playback_device();
}

pub async fn registered_playback_device(client: &Client) -> AResult<Identity> {
    let mut cache = device_cache().lock().await;
    if let Some(identity) = &cache.identity {
        return Ok(identity.clone());
    }
    let now = now_ms();
    if let Some(persisted) = load_persisted_playback_device(now) {
        cache.identity = Some(persisted.clone());
        return Ok(persisted);
    }
    if now < cache.retry_after {
        return Err(AccountError::with_code(
            "匿名播放设备注册失败，请检查网络，10 秒后重试",
            "DEVICE_REGISTRATION_FAILED",
        ));
    }
    let random = random_bytes(32);
    let rng_hex = |n: usize| -> String {
        let mut b = random_bytes(n);
        if n == 8 {
            for x in b.iter_mut() {
                *x &= 0x7f;
            }
        }
        hex_encode(&b)
    };
    let cdid = random_uuid_v4();
    let now_u = now;
    let header = json!({
        "display_name": "红果免费短剧",
        "update_version_code": 73932,
        "manifest_version_code": 73932,
        "app_version_minor": "7.3.9.32",
        "aid": 8662,
        "channel": "update_64",
        "package": "com.phoenix.read",
        "app_version": "7.3.9.32",
        "version_code": 73932,
        "sdk_version": "3.7.0-rc.34-fanqie-xiaoshuo",
        "sdk_target_version": 29,
        "git_hash": "3a88f4e",
        "os": "Android",
        "os_version": "16",
        "os_api": 36,
        "device_model": "25053RT47C",
        "device_brand": "Redmi",
        "device_manufacturer": "Redmi",
        "cpu_abi": "arm64-v8a",
        "release_build": "b5e187f",
        "density_dpi": 520,
        "display_density": "mdpi",
        "resolution": "1280x2772",
        "language": "zh",
        "timezone": 8,
        "access": "wifi",
        "not_request_sender": 0,
        "carrier": "CHINA MOBILE",
        "mcc_mnc": "46000",
        "rom": "eng.root.20231116.160340",
        "rom_version": "W528JS release-keys",
        "cdid": cdid,
        "sig_hash": "56a962410c494bbaf0b58dba20cae56f",
        "openudid": rng_hex(8),
        "clientudid": random_uuid_v4(),
        "ipv6_list": [],
        "region": "CN",
        "tz_name": "Asia/Shanghai",
        "tz_offset": 28800,
        "sim_region": "cn",
        "sim_serial_number": [],
        "oaid_may_support": false,
        "req_id": random_uuid_v4(),
        "device_platform": "android",
        "custom": {
            "account_region_src": "fallback",
            "account_region": "cn",
            "host_bit": 64,
            "dragon_device_type": "phone",
        },
        "pre_installed_channel": "",
        "apk_first_install_time": now_u,
        "is_system_app": 0,
        "sdk_flavor": "china",
        "guest_mode": 0,
    });
    let body_json = json!({
        "magic_tag": "ss_app_log",
        "header": header,
        "_gen_time": now_u,
    });
    let raw = body_json.to_string();
    let compressed = gzip_bytes(raw.as_bytes()).map_err(|e| AccountError {
        message: e.message,
        code: "DEVICE_REGISTRATION_FAILED".into(),
        ..Default::default()
    })?;
    let h1 = Sha512::digest(&random);
    let mut h2 = Sha512::new();
    h2.update(&h1);
    h2.update(KDF_SALT);
    let derived = h2.finalize();
    let mut key = [0u8; 16];
    key.copy_from_slice(&derived[0..16]);
    let mut iv = [0u8; 16];
    iv.copy_from_slice(&derived[16..32]);
    let compressed_hash = Sha512::digest(&compressed);
    let mut plaintext = Vec::with_capacity(64 + compressed.len());
    plaintext.extend_from_slice(&compressed_hash);
    plaintext.extend_from_slice(&compressed);
    let pad_len = 16 - (plaintext.len() % 16);
    plaintext.resize(plaintext.len() + pad_len, pad_len as u8);
    type Aes128CbcEnc = cbc::Encryptor<aes::Aes128>;
    let msg_len = plaintext.len();
    let encrypted = Aes128CbcEnc::new(&key.into(), &iv.into())
        .encrypt_padded_mut::<NoPadding>(&mut plaintext, msg_len)
        .map_err(|_| AccountError::with_code("设备注册加密失败", "DEVICE_REGISTRATION_FAILED"))?
        .to_vec();
    let mut data = vec![0x74, 0x63, 0x05, 0x10, 0x00, 0x00];
    data.extend_from_slice(&random);
    data.extend_from_slice(&encrypted);
    let headers = vec![
        ("User-Agent".into(), SEARCH_UA.into()),
        ("Accept".into(), "application/json".into()),
        ("Content-Type".into(), "application/octet-stream;tt-data=a".into()),
        ("log-encode-type".into(), "gzip".into()),
        ("x-ss-dp".into(), "8662".into()),
        ("x-ss-req-ticket".into(), now_u.to_string()),
        ("x-vc-bdturing-sdk-version".into(), "4.0.3.cn".into()),
        ("lc".into(), "101".into()),
        ("sdk-version".into(), "2".into()),
        ("passport-sdk-version".into(), "5051452".into()),
        ("x-neptune".into(), "-8|50:51:59:30:40:47:49:39".into()),
        ("x-ss-stub".into(), md5_upper(&data)),
    ];
    let outcome = http_request(client, "POST", REGISTER_URL, &headers, Some(data), 8000)
        .await
        .map_err(|e| AccountError {
            message: "匿名播放设备注册失败，请检查网络，10 秒后重试".into(),
            code: "DEVICE_REGISTRATION_FAILED".into(),
            status: e.status,
            ..Default::default()
        });
    let result = match outcome {
        Ok(o) if o.status == 200 => {
            match serde_json::from_str::<Value>(&o.data) {
                Ok(response) => {
                    let device_id = response_id(&response, "device_id");
                    let iid = response_id(&response, "install_id");
                    let code_num = js_number(response.get("code").or_else(|| response.get("Code")));
                    let code_ok = code_num.is_nan() || code_num == 0.0;
                    if !code_ok || device_id.is_empty() || iid.is_empty() {
                        Err(AccountError::with_code(
                            "匿名播放设备注册失败，请检查网络，10 秒后重试",
                            "DEVICE_REGISTRATION_FAILED",
                        ))
                    } else {
                        Ok(Identity {
                            device_id,
                            iid,
                            cdid: cdid.clone(),
                        })
                    }
                }
                Err(_) => Err(AccountError::with_code(
                    "匿名播放设备注册失败，请检查网络，10 秒后重试",
                    "DEVICE_REGISTRATION_FAILED",
                )),
            }
        }
        Ok(_) => Err(AccountError::with_code(
            "匿名播放设备注册失败，请检查网络，10 秒后重试",
            "DEVICE_REGISTRATION_FAILED",
        )),
        Err(_) => Err(AccountError::with_code(
            "匿名播放设备注册失败，请检查网络，10 秒后重试",
            "DEVICE_REGISTRATION_FAILED",
        )),
    };
    match result {
        Ok(identity) => {
            cache.identity = Some(identity.clone());
            cache.retry_after = 0;
            save_persisted_playback_device(&identity, now_ms());
            Ok(identity)
        }
        Err(err) => {
            cache.retry_after = now_ms() + 10_000;
            Err(err)
        }
    }
}

pub fn fallback_identity() -> Identity {
    // 无法注册网络时的兜底随机身份，不持久化
    Identity {
        device_id: generate_device_id(707),
        iid: generate_device_id(808),
        cdid: "2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d".to_string(),
    }
}

// ===== 旧版兼容导出（HongguoState 使用） =====

pub struct AccountHttpClient {
    client: Client,
}

impl AccountHttpClient {
    pub fn new(client: Client) -> Self {
        Self { client }
    }
    pub fn client(&self) -> &Client {
        &self.client
    }
}

pub fn not_signed_in_response() -> Value {
    json!({
        "success": false,
        "code": "ACCOUNT_REQUIRED",
        "error": "请先在「红果账号」页登录后再操作",
    })
}

pub fn fallback_identity_for_tests() -> Identity {
    Identity {
        device_id: "7000000000000000001".into(),
        iid: "8000000000000000001".into(),
        cdid: "2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d".into(),
    }
}

pub fn build_account_query_with(
    params: &[(String, String)],
    identity: &Identity,
    version_code: &str,
    version_name: &str,
    khronos: u32,
    ticket: u64,
) -> String {
    let mut pairs = params.to_vec();
    pairs.extend(device_pairs_for_account(identity, version_code, version_name));
    pairs.push(("ts".to_string(), khronos.to_string()));
    pairs.push(("_rticket".to_string(), ticket.to_string()));
    python_url_encode(&pairs)
}

pub fn clean_url_clone(raw: &str) -> String {
    clean_url(raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn python_encode_matches_urllib_quote() {
        let pairs = vec![
            ("a".to_string(), "hello world!".to_string()),
            ("k".to_string(), "中文&/=?".to_string()),
        ];
        assert_eq!(
            python_url_encode(&pairs),
            "a=hello%20world%21&k=%E4%B8%AD%E6%96%87%26%2F%3D%3F"
        );
    }

    #[test]
    fn sanitizes_phone_and_regions() {
        let regions = default_login_regions();
        let cn = normalize_passport_mobile("86", "138 0013 8000", &regions).unwrap();
        assert_eq!(cn.formatted, "+8613800138000");
        let hk = normalize_passport_mobile("852", "+852 1234 5678", &regions).unwrap();
        assert_eq!(hk.formatted, "+8521234 5678");
        assert!(normalize_passport_mobile("86", "23800138000", &regions).is_err());
        let parsed = parse_login_regions(&json!({
            "data": { "settings": { "x": { "list": [
                {"phone_code": "86", "country_name": "中国大陆", "min_phone_number_count": 11, "max_phone_number_count": 11},
                {"phone_code": "852", "country_name": "中国香港"},
                {"phone_code": "1", "country_name": "美国"}
            ] } } }
        }));
        assert_eq!(parsed[0].code, "86");
        assert!(parsed.iter().any(|r| r.code == "1"));
        assert!(parsed.iter().any(|r| r.code == "971"));
    }

    #[test]
    fn validates_numeric_ids_and_truncates_messages() {
        assert_eq!(valid_numeric_id("123456", 6, 30), "123456");
        assert_eq!(valid_numeric_id("0123456", 6, 30), "");
        assert_eq!(valid_numeric_id("12345", 6, 30), "");
        let long = format!("失败 https://example.com/secret?token={} cookie: abc", "x".repeat(200));
        let safe = safe_message_str(&long, "fallback");
        assert!(!safe.contains("example.com"));
        assert!(safe.chars().count() <= 160);
    }

    #[test]
    fn cookie_jar_roundtrip() {
        let mut jar = CookieJar::new("sessionid=abc; lang=zh");
        assert!(jar.has_session());
        assert_eq!(jar.header(), "sessionid=abc; lang=zh");
        jar.set("sessionid", "def");
        assert_eq!(jar.get("sessionid"), Some("def"));
    }

    #[test]
    fn parses_favorites_and_merges_folders() {
        let payload = json!({
            "code": 0,
            "data": {
                "video_shelf_info": [
                    { "series_id": "123456", "series_title": "测试剧", "collect_time": 1700000000,
                      "series_cover_url": "https://p3.com/a.jpg" }
                ]
            }
        });
        let rows = parse_favorites(&payload).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["collectedAt"], 1_700_000_000_000i64);
        let folder_item = parse_bookshelf_folder_item(
            &json!({ "series_id_str": "123456", "series_title": "测试剧" }),
            Some(&json!({ "folder_id": "9", "folder_name": "我的夹" })),
        )
        .unwrap();
        let merged = merge_favorites(rows, vec![folder_item]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0]["folderIds"], json!(["9"]));
    }

    #[test]
    fn merge_favorites_skips_non_object_rows() {
        let rows = vec![
            json!({ "series_id": "123456", "series_title": "测试剧", "collectedAt": 1 }),
            json!("not-an-object"),
        ];
        let folded = vec![json!({ "series_id": "123456", "folderName": "我的夹" }), json!(null)];
        let merged = merge_favorites(rows, folded);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0]["folderName"], json!("我的夹"));
    }

    #[test]
    fn preserves_large_integers_in_json() {
        let raw = r#"{"code":0,"data":{"user_id":1234567890123456789,"name":"a"}}"#;
        let out = preserve_large_json_integers(raw, &["user_id"]);
        let parsed: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["data"]["user_id"], json!("1234567890123456789"));
        assert_eq!(parsed["data"]["name"], json!("a"));
    }

    #[test]
    fn signed_account_request_builds_branch_zero_query() {
        let identity = fallback_identity_for_tests();
        let req = signed_account_request(
            "/reading/bookapi/read_history/list/v1/",
            &[
                ("book_type".into(), "2".into()),
                ("limit".into(), "0".into()),
            ],
            &identity,
            &AccountSignOptions {
                payload: None,
                gzip: false,
                host: ACCOUNT_READ_HOSTS[0],
                extra_headers: &[],
            },
        )
        .unwrap();
        assert_eq!(req.method, "GET");
        let query = req.url.split('?').nth(1).unwrap();
        let khronos = (now_ms() / 1000) as u32;
        assert_eq!(branch_of(query, None, khronos), 0);
        assert!(req.url.contains("version_code=72232"));
        assert!(req.headers.iter().any(|(k, v)| k == "x-medusa" && !v.is_empty()));
    }

    #[test]
    fn checked_passport_response_flags_captcha() {
        let root = json!({"data":{"error_code":1105},"message":"error"});
        let err = checked_passport_response(&root, "send").unwrap_err();
        assert!(err.captcha_required);
        assert!(err.suggest_app_code);
        assert_eq!(err.business_code.as_deref(), Some("1105"));
        let ok = checked_passport_response(&json!({"data":{"user_id":1},"message":"success"}), "profile").unwrap();
        assert_eq!(ok["user_id"], 1);
    }

    #[test]
    fn builds_publish_payloads() {
        let built = build_publish_payload(&json!({
            "kind": "danmaku", "seriesId": "123456", "videoId": "654321",
            "text": "哈哈", "offsetMs": 2000, "durationMs": 60000
        }))
        .unwrap();
        assert_eq!(built.path, "/novel/commentapi/comment/add/v1/");
        assert_eq!(built.body["data_type"], 20);
        assert_eq!(built.body["business_param"]["offset"], 2000);
        let reply = build_publish_payload(&json!({
            "kind": "replies", "seriesId": "123456", "videoId": "654321", "text": "回复",
            "replyTarget": { "commentId": "1111111" }
        }))
        .unwrap();
        assert_eq!(reply.path, "/novel/commentapi/reply/add/v1/");
        assert!(build_publish_payload(&json!({"kind": "other"})).is_err());

        let review = build_publish_payload(&json!({
            "kind": "reviews", "seriesId": "12345678", "videoId": "12345678",
            "text": "剧评内容", "offsetMs": 0, "durationMs": 0,
            "requestId": "11111111-2222-3333-4444-555555555555"
        }))
        .unwrap();
        assert_eq!(review.path, "/novel/commentapi/comment/add/v1/");
        assert_eq!(review.body["group_type"], 1);
        assert_eq!(review.body["commit_source"], 12);
        assert_eq!(review.body["data_type"], 2);
        assert_eq!(review.body["comment_type"], 0);
        let review_reply = build_publish_payload(&json!({
            "kind": "review-replies", "seriesId": "12345678", "videoId": "12345678",
            "text": "回复剧评", "replyTarget": { "commentId": "1111111" }
        }))
        .unwrap();
        assert_eq!(review_reply.path, "/novel/commentapi/reply/add/v1/");
        assert_eq!(review_reply.body["commit_source"], 13);
        assert!(build_publish_payload(&json!({
            "kind": "reviews", "seriesId": "12345678", "videoId": "12345678",
            "text": "带时间剧评", "offsetMs": 5
        }))
        .is_err());
    }

    #[test]
    fn parses_publish_and_delete_receipts() {
        let accepted = publish_receipt_from_response(
            Some(&json!({"code": 0, "data": {"comment": {"comment_id": "123456789"}}})),
            "comments",
        );
        assert_eq!(accepted["state"], "accepted");
        assert_eq!(accepted["commentId"], "123456789");
        let review_accepted = publish_receipt_from_response(
            Some(&json!({"code": 0, "data": {"review": {"review_id": "987654321"}}})),
            "reviews",
        );
        assert_eq!(review_accepted["state"], "accepted");
        assert_eq!(review_accepted["commentId"], "987654321");
        let rejected = publish_receipt_from_response(
            Some(&json!({"code": 0, "data": {"error_code": 2003}})),
            "comments",
        );
        assert_eq!(rejected["state"], "rejected");
        let unknown = publish_receipt_from_response(Some(&json!({"code": 0, "data": {}})), "comments");
        assert_eq!(unknown["state"], "unknown");
        let unknown_http = publish_receipt_from_response(None, "danmaku");
        assert_eq!(unknown_http["state"], "unknown");
        assert_eq!(
            delete_receipt_from_response(&json!({"code": 0, "data": {}}), "12345"),
            "accepted"
        );
        assert_eq!(
            delete_receipt_from_response(&json!({"code": 7, "data": {}}), "12345"),
            "rejected"
        );
        assert_eq!(
            delete_receipt_from_response(&json!({"code": 0, "data": {"comment_id": "99999"}}), "12345"),
            "unknown"
        );
        let delete_payload = build_delete_comment_payload("reviews", "12345").unwrap();
        assert_eq!(delete_payload["service_id"], 2);
        assert_eq!(delete_payload["data_type"], 4);
        assert!(build_delete_comment_payload("reviews", "123456789").unwrap().get("aid").is_none());
    }

    #[test]
    fn phone_helpers_roundtrip() {
        assert_eq!(xor_encode("24"), "3731");
        assert_eq!(format_local_number("13800138000", 11), "138 0013 8000");
        assert_eq!(normalize_dial_code("+86"), "86");
        assert_eq!(normalize_dial_code("abc"), "86");
    }
}

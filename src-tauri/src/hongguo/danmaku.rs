//! 红果官方分时弹幕抓取（纯 Rust 实现，与 src/native/danmaku.js 对齐）。

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::{json, Value};

use super::sign;

const DANMAKU_HOSTS: &[&str] = &[
    "https://api5-normal-sinfonlinea.fqnovel.com",
    "https://api5-normal-sinfonlineb.fqnovel.com",
    "https://api5-normal-hl.fqnovel.com",
];
const APP_USER_AGENT: &str =
    "com.phoenix.read/73532 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; \
     Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)";
const PAGE_COUNT: u32 = 90;
const MAX_PAGES: usize = 40;
const MAX_ITEMS: usize = 3000;
const MAX_EMPTY_PAGES: usize = 5;
const IDENTITY_COMPARE_MAX: usize = 45;
const EFFECTIVE_DURATION_MS: u64 = 3_600_000;
const MAX_TEXT_CHARS: usize = 200;
const MAX_TIME_SECONDS: f64 = 604_800.0;
const CACHE_TTL_OK: Duration = Duration::from_secs(5 * 60);
const CACHE_TTL_FAIL: Duration = Duration::from_secs(15);
const CACHE_MAX: usize = 64;

struct CacheEntry {
    expires: Instant,
    value: Value,
}

fn generate_numeric_id(seed: u64) -> String {
    let mut x = seed ^ 0x9e37_79b9_7f4a_7c15;
    let mut out = String::with_capacity(19);
    out.push('7');
    for _ in 0..18 {
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let d = ((x >> 33) % 10) as u8;
        out.push((b'0' + d) as char);
    }
    out
}

pub struct DanmakuService {
    client: Client,
    cache: Mutex<HashMap<String, CacheEntry>>,
    identity: Mutex<(String, String)>,
    identity_checked: Mutex<bool>,
    nonce_seq: AtomicU64,
}

impl DanmakuService {
    pub fn new(client: Client) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(1);
        let pid = std::process::id() as u64;
        let did = generate_numeric_id(nanos ^ (pid << 17));
        let iid = generate_numeric_id(nanos.rotate_left(19) ^ pid.wrapping_mul(0xbf58_476d));
        Self {
            client,
            cache: Mutex::new(HashMap::new()),
            identity: Mutex::new((did, iid)),
            identity_checked: Mutex::new(false),
            nonce_seq: AtomicU64::new(1),
        }
    }

    fn current_identity(&self) -> (String, String) {
        self.identity.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn candidate_identity(&self) -> (String, String) {
        let seq = self.nonce_seq.fetch_add(1, Ordering::Relaxed);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(seq);
        let did = generate_numeric_id(nanos ^ seq.wrapping_mul(0x94d0_49bb_1331_11eb));
        let iid = generate_numeric_id(nanos.rotate_left(23) ^ seq.wrapping_mul(0xbf58_476d));
        (did, iid)
    }

    fn next_nonce(&self) -> [u8; 11] {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        let seq = self.nonce_seq.fetch_add(1, Ordering::Relaxed);
        let mut a = nanos.wrapping_mul(0x9e3779b97f4a7c15) ^ seq.wrapping_mul(0xbf58476d1ce4e5b9);
        a ^= a >> 30;
        let b = a.wrapping_mul(0x94d049bb133111eb) ^ (std::process::id() as u64);
        let ab = a.to_le_bytes();
        let bb = b.to_le_bytes();
        [
            ab[0], ab[1], ab[2], ab[3], ab[4], ab[5], bb[0], bb[1], bb[2], bb[3], bb[4],
        ]
    }

    pub async fn fetch(&self, series_id: &str, vid: &str, limit: usize) -> Value {
        let sid = series_id.trim();
        let ep = vid.trim();
        let max_items = limit.clamp(1, MAX_ITEMS);
        if !is_numeric_id(sid) || !is_numeric_id(ep) {
            return finalize(sid, ep, Vec::new(), false, "弹幕请求编号无效");
        }

        let cache_key = format!("{}:{}", sid, ep);
        {
            let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = guard.get(&cache_key) {
                if entry.expires > Instant::now() {
                    return entry.value.clone();
                }
            }
            guard.remove(&cache_key);
        }

        let mut items: Vec<(f64, Value)> = Vec::new();
        let mut seen = HashSet::new();
        let mut start_ms: u64 = 0;
        let mut cursor = String::new();
        let mut empty_pages: usize = 0;
        let mut truncated = false;
        let mut last_error = String::new();

        for page in 0..MAX_PAGES {
            if page > 0 {
                tokio::time::sleep(Duration::from_millis(120)).await;
            }
            let active_id = self.current_identity();
            let req_res = self
                .request_window(ep, sid, start_ms, EFFECTIVE_DURATION_MS, &cursor, &active_id)
                .await;
            match req_res {
                Ok(mut payload) => {
                    let mut parsed = parse_page(&payload, ep);
                    // 首窗身份择优：仅当 1..=IDENTITY_COMPARE_MAX 条且本进程尚未比较过时，试一次候选身份取更多那份
                    if page == 0 && (1..=IDENTITY_COMPARE_MAX).contains(&parsed.0.len()) {
                        let should_compare = {
                            let mut checked = self.identity_checked.lock().unwrap_or_else(|e| e.into_inner());
                            if !*checked {
                                *checked = true;
                                true
                            } else {
                                false
                            }
                        };
                        if should_compare {
                            let cand = self.candidate_identity();
                            if let Ok(cand_payload) = self
                                .request_window(ep, sid, start_ms, EFFECTIVE_DURATION_MS, &cursor, &cand)
                                .await
                            {
                                let cand_parsed = parse_page(&cand_payload, ep);
                                if cand_parsed.0.len() > parsed.0.len() {
                                    *self.identity.lock().unwrap_or_else(|e| e.into_inner()) = cand;
                                    payload = cand_payload;
                                    parsed = cand_parsed;
                                }
                            }
                        }
                    }
                    let _ = payload;
                    let (page_items, next_ms, has_more, next_cursor) = parsed;
                    let mut added = 0usize;
                    for item in page_items {
                        let time_sec = item.0;
                        let text = item.1;
                        let color = item.2;
                        let mode = item.3;
                        let key = format!("{}|{}|{}", (time_sec * 1000.0).round() as i64, mode, text);
                        if !seen.insert(key) {
                            continue;
                        }
                        items.push((
                            time_sec,
                            json!({
                                "time": time_sec,
                                "text": text,
                                "color": color,
                                "mode": mode,
                            }),
                        ));
                        added += 1;
                        if items.len() >= max_items {
                            truncated = true;
                            break;
                        }
                    }
                    if truncated {
                        break;
                    }
                    if added == 0 {
                        empty_pages += 1;
                        if empty_pages >= MAX_EMPTY_PAGES {
                            break;
                        }
                    } else {
                        empty_pages = 0;
                    }
                    if has_more == Some(false) {
                        break;
                    }
                    let advanced_time = match next_ms {
                        Some(next) if next > start_ms => {
                            start_ms = next;
                            true
                        }
                        _ => false,
                    };
                    let advanced_cursor = !next_cursor.is_empty() && next_cursor != cursor;
                    if advanced_cursor {
                        cursor = next_cursor;
                    } else if !advanced_time {
                        break;
                    }
                }
                Err(err) => {
                    last_error = err;
                    break;
                }
            }
        }

        items.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let sorted: Vec<Value> = items.into_iter().map(|(_, v)| v).collect();
        let ttl = if last_error.is_empty() {
            CACHE_TTL_OK
        } else {
            CACHE_TTL_FAIL
        };
        let value = finalize(sid, ep, sorted, truncated, &last_error);

        let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        if guard.len() >= CACHE_MAX {
            let now = Instant::now();
            guard.retain(|_, v| v.expires > now);
            if guard.len() >= CACHE_MAX {
                if let Some(first) = guard.keys().next().cloned() {
                    guard.remove(&first);
                }
            }
        }
        guard.insert(
            cache_key,
            CacheEntry {
                expires: Instant::now() + ttl,
                value: value.clone(),
            },
        );
        value
    }

    async fn request_window(
        &self,
        vid: &str,
        book_id: &str,
        start_ms: u64,
        duration_ms: u64,
        cursor: &str,
        identity: &(String, String),
    ) -> Result<Value, String> {
        let stamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let stamp = stamp_ms / 1000;
        let nonce = self.next_nonce();
        let raw_query = sign::build_query(stamp_ms, &identity.0, &identity.1);
        let x_gorgon = sign::comment_x_gorgon(&raw_query, stamp, &nonce);
        let x_ladon = sign::comment_ladon("8662", stamp, &nonce[2..6]);
        let x_argus = sign::comment_argus(&raw_query, stamp, &nonce);

        let body = json!({
            "comment_source": 601,
            "server_channel": 1000,
            "group_id": vid,
            "group_type": 30,
            "comment_type": 20,
            "sort": 1,
            "count": PAGE_COUNT,
            "cursor": cursor,
            "aid": 8662,
            "compliance_status": 0,
            "business_param": {
                "book_id": book_id,
                "start_offset_time": start_ms,
                "playlet_item_duration": duration_ms,
                "need_danmaku_guide_type": [1, 3, 4, 2],
            },
        });

        let mut last_err = String::new();
        for host in DANMAKU_HOSTS {
            let url = format!("{}/novel/commentapi/comment/list/{}/v1/?{}", host, vid, raw_query);
            let resp = match self
                .client
                .post(&url)
                .header("User-Agent", APP_USER_AGENT)
                .header("Accept", "application/json")
                .header("X-XS-From-Web", "0")
                .header("Sdk-Version", "2")
                .header("Content-Type", "application/json; charset=utf-8")
                .header("Comment-Source", "601")
                .header("Server-Channel", "1000")
                .header("X-Gorgon", &x_gorgon)
                .header("X-Khronos", stamp.to_string())
                .header("X-SS-Req-Ticket", (stamp * 1000).to_string())
                .header("X-SS-STUB", "")
                .header("X-Argus", &x_argus)
                .header("X-Ladon", &x_ladon)
                .json(&body)
                .send()
                .await
            {
                Ok(r) => r,
                Err(err) => {
                    last_err = format!("弹幕请求失败：{}", err);
                    continue;
                }
            };

            let payload: Value = match super::http::decode_json_response(resp, "弹幕").await {
                Ok(v) => v,
                Err(err) => {
                    last_err = err;
                    continue;
                }
            };
            let ok_code = match payload.get("code") {
                Some(Value::Number(n)) => n.as_i64() == Some(0),
                Some(Value::String(s)) => s == "0",
                _ => false,
            };
            if ok_code
                && payload
                    .get("data")
                    .and_then(|d| d.get("data_list"))
                    .and_then(Value::as_array)
                    .is_some()
            {
                return Ok(payload);
            }
            last_err = "弹幕接口响应无效".to_string();
        }
        Err(if last_err.is_empty() {
            "弹幕接口响应无效".to_string()
        } else {
            last_err
        })
    }
}

fn finalize(series_id: &str, vid: &str, items: Vec<Value>, truncated: bool, error: &str) -> Value {
    let notice = if !error.is_empty() {
        error.to_string()
    } else if truncated {
        format!("弹幕较多，本次仅载入前 {} 条", items.len())
    } else if items.is_empty() {
        "本集暂无弹幕".to_string()
    } else {
        String::new()
    };
    json!({
        "success": error.is_empty(),
        "source": "official",
        "series_id": series_id,
        "episode_id": vid,
        "total": items.len(),
        "items": items,
        "truncated": truncated,
        "partial": !error.is_empty(),
        "error": error,
        "notice": notice,
    })
}

fn parse_page(payload: &Value, vid: &str) -> (Vec<(f64, String, String, String)>, Option<u64>, Option<bool>, String) {
    let Some(data) = payload.get("data").and_then(Value::as_object) else {
        return (Vec::new(), None, None, String::new());
    };
    let mut next_ms: Option<u64> = data
        .get("extra")
        .and_then(|e| e.get("next_query_danmaku_list_time"))
        .and_then(parse_u64_lenient);

    let mut has_more: Option<bool> = None;
    let mut raw_cursor = String::new();
    if let Some(info) = data.get("common_list_info").and_then(Value::as_object) {
        if let Some(flag) = info.get("has_more") {
            has_more = match flag {
                Value::Bool(b) => Some(*b),
                Value::String(s) => match s.trim().to_ascii_lowercase().as_str() {
                    "1" | "true" | "yes" => Some(true),
                    "0" | "false" | "no" => Some(false),
                    _ => None,
                },
                Value::Number(n) => Some(n.as_i64().unwrap_or(0) != 0),
                _ => None,
            };
        }
        if let Some(cursor_val) = info.get("cursor") {
            if let Some(s) = cursor_val.as_str() {
                raw_cursor = s.trim().to_string();
            }
            let parsed_cursor = match cursor_val {
                Value::String(s) if s.trim().starts_with('{') => {
                    serde_json::from_str::<Value>(s).ok()
                }
                Value::Object(_) => Some(cursor_val.clone()),
                _ => None,
            };
            if let Some(obj) = parsed_cursor.as_ref().and_then(Value::as_object) {
                for key in ["end_offset_time", "next_offset_time", "offset"] {
                    if let Some(c) = obj.get(key).and_then(parse_u64_lenient) {
                        if next_ms.map_or(true, |cur| c > cur) {
                            next_ms = Some(c);
                        }
                        break;
                    }
                }
            }
        }
    }
    if has_more == Some(false) {
        next_ms = None;
        raw_cursor.clear();
    }
    if next_ms == Some(0) {
        next_ms = None;
    }

    let mut out = Vec::new();
    let rows = data
        .get("data_list")
        .and_then(Value::as_array)
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    for raw in rows {
        let Some(comment) = raw.get("comment") else { continue };
        let Some(common) = comment.get("common") else { continue };
        let group_id = value_to_string(common.get("group_id"));
        if !group_id.is_empty() && group_id != vid {
            continue;
        }
        if value_to_string(common.get("status")) != "1" {
            continue;
        }
        let text_raw = common
            .get("content")
            .and_then(|c| c.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let text = sanitize_text(text_raw);
        if text.is_empty() || text.chars().count() > MAX_TEXT_CHARS {
            continue;
        }
        let expand = comment.get("expand");
        let time_ms = expand
            .and_then(|e| e.get("offset_time"))
            .or_else(|| comment.get("offset_time"))
            .and_then(parse_u64_lenient);
        let Some(ms) = time_ms else { continue };
        let time_sec = (ms as f64) / 1000.0;
        if !time_sec.is_finite() || time_sec < 0.0 || time_sec > MAX_TIME_SECONDS {
            continue;
        }

        let mut color = "#FFFFFF".to_string();
        'color_search: for holder in [
            common.get("content"),
            Some(common),
            expand,
            Some(comment),
        ]
        .into_iter()
        .flatten()
        {
            for key in ["color", "font_color", "text_color", "col"] {
                if let Some(cv) = holder.get(key) {
                    if !cv.is_null() {
                        color = normalize_color(cv);
                        break 'color_search;
                    }
                }
            }
        }
        let mode = normalize_mode(&[raw, comment]);
        out.push((time_sec, text, color, mode));
    }

    (out, next_ms, has_more, raw_cursor)
}

fn sanitize_text(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_control() || c == '\u{2028}' || c == '\u{2029}' {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .trim()
        .to_string()
}

fn normalize_color(v: &Value) -> String {
    match v {
        Value::Number(n) => {
            if let Some(u) = n.as_u64() {
                return format!("#{:06X}", u & 0xff_ffff);
            }
            "#FFFFFF".to_string()
        }
        Value::String(s) => {
            let t = s.trim();
            if t.len() == 7 && t.starts_with('#') && t[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
                return t.to_ascii_uppercase();
            }
            if t.len() == 4 && t.starts_with('#') && t[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
                let bytes = t.as_bytes();
                let r = bytes[1] as char;
                let g = bytes[2] as char;
                let b = bytes[3] as char;
                return format!("#{}{}{}{}{}{}", r, r, g, g, b, b).to_ascii_uppercase();
            }
            if let Ok(u) = t.parse::<u64>() {
                return format!("#{:06X}", u & 0xff_ffff);
            }
            "#FFFFFF".to_string()
        }
        _ => "#FFFFFF".to_string(),
    }
}

fn normalize_mode(holders: &[&Value]) -> String {
    for holder in holders {
        for key in ["mode", "danmaku_type", "position", "fix_type", "danmaku_position"] {
            if let Some(v) = holder.get(key).filter(|x| !x.is_null()) {
                let tok = value_to_string(Some(v)).to_ascii_lowercase();
                if matches!(tok.as_str(), "top" | "2" | "fix_top" | "顶部") {
                    return "top".to_string();
                }
                if matches!(tok.as_str(), "bottom" | "3" | "fix_bottom" | "底部") {
                    return "bottom".to_string();
                }
            }
        }
    }
    "scroll".to_string()
}

fn is_numeric_id(value: &str) -> bool {
    (6..=30).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit())
}

fn value_to_string(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => if *b { "1" } else { "0" }.to_string(),
        _ => String::new(),
    }
}

fn parse_u64_lenient(v: &Value) -> Option<u64> {
    match v {
        Value::Number(n) => n.as_u64().or_else(|| n.as_f64().filter(|f| *f >= 0.0).map(|f| f as u64)),
        Value::String(s) => s.trim().parse::<u64>().ok(),
        _ => None,
    }
}

//! 红果 App 签名本集评论读取（纯 Rust 实现，与 src/native/app-comments.js 对齐）。

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::{json, Value};

use super::sign;

const BASE_URL: &str = "https://api5-normal-sinfonlineb.fqnovel.com";
const APP_USER_AGENT: &str =
    "com.phoenix.read/73532 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; \
     Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)";
const DEVICE_ID: &str = "7397450988462912345";
const INSTALL_ID: &str = "7397450988462912346";
const CACHE_TTL: Duration = Duration::from_secs(60);
const CACHE_MAX: usize = 64;

struct CacheEntry {
    expires: Instant,
    value: Value,
}

pub struct AppCommentsService {
    client: Client,
    cache: Mutex<HashMap<String, CacheEntry>>,
    cursors: Mutex<HashMap<String, String>>,
    nonce_seq: AtomicU64,
}

impl AppCommentsService {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            cache: Mutex::new(HashMap::new()),
            cursors: Mutex::new(HashMap::new()),
            nonce_seq: AtomicU64::new(1),
        }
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

    pub async fn fetch(&self, series_id: &str, vid: &str, offset: u32, count: u32) -> Value {
        self.fetch_inner(series_id, vid, offset, count, false).await
    }

    pub async fn fetch_series(&self, series_id: &str, offset: u32, count: u32) -> Value {
        self.fetch_inner(series_id, series_id, offset, count, true).await
    }

    async fn fetch_inner(
        &self,
        series_id: &str,
        group_id: &str,
        offset: u32,
        count: u32,
        series_dim: bool,
    ) -> Value {
        let sid = series_id.trim();
        let ep = group_id.trim();
        if !is_numeric_id(sid) || !is_numeric_id(ep) {
            return json!({
                "success": false,
                "code": "APP_COMMENTS_INVALID",
                "error": "评论请求编号无效"
            });
        }
        let scope = if series_dim { "series" } else { "episode" };
        let limit = count.clamp(1, 30);
        let cache_key = format!("{}:{}:{}:{}:{}", scope, sid, ep, offset, limit);
        {
            let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = guard.get(&cache_key) {
                if entry.expires > Instant::now() {
                    return entry.value.clone();
                }
            }
            guard.remove(&cache_key);
        }

        let cursor = if offset > 0 {
            let ckey = format!("{}:{}:{}:{}", scope, sid, ep, offset);
            self.cursors
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(&ckey)
                .cloned()
                .unwrap_or_default()
        } else {
            String::new()
        };
        if offset > 0 && cursor.is_empty() {
            return json!({
                "success": false,
                "code": "APP_COMMENTS_CURSOR_EXPIRED",
                "error": "翻页已过期，请刷新评论后重试"
            });
        }

        let stamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let stamp = stamp_ms / 1000;
        let nonce = self.next_nonce();
        let raw_query = sign::build_query(stamp_ms, DEVICE_ID, INSTALL_ID);
        let x_gorgon = sign::comment_x_gorgon(&raw_query, stamp, &nonce);
        let x_ladon = sign::comment_ladon("8662", stamp, &nonce[2..6]);
        let x_argus = sign::comment_argus(&raw_query, stamp, &nonce);

        let (comment_source, server_channel, body) = if series_dim {
            let mut obj = json!({
                "comment_source": 1,
                "server_channel": 34,
                "group_id": sid,
                "group_type": 1,
                "comment_type": 2,
                "sort": 1,
                "count": limit,
                "business_param": {
                    "book_id": sid,
                    "need_count": true,
                    "real_level": 2,
                    "req_type": 0,
                },
            });
            if !cursor.is_empty() {
                if let Some(map) = obj.as_object_mut() {
                    map.insert("cursor".to_string(), json!(cursor));
                }
            }
            ("1", "34", obj)
        } else {
            (
                "4",
                "18",
                json!({
                    "comment_source": 4,
                    "server_channel": 18,
                    "group_id": ep,
                    "group_type": 30,
                    "comment_type": 4,
                    "sort": 1,
                    "need_count": true,
                    "count": limit,
                    "cursor": cursor,
                    "aid": 8662,
                    "compliance_status": 0,
                    "business_param": { "book_id": sid, "req_type": 0 },
                }),
            )
        };
        let url = format!("{}/novel/commentapi/comment/list/{}/v1/?{}", BASE_URL, ep, raw_query);

        let resp = match self
            .client
            .post(&url)
            .header("Content-Type", "application/json; charset=utf-8")
            .header("Accept", "application/json")
            .header("User-Agent", APP_USER_AGENT)
            .header("X-XS-From-Web", "0")
            .header("Sdk-Version", "2")
            .header("Comment-Source", comment_source)
            .header("Server-Channel", server_channel)
            .header("X-Gorgon", x_gorgon)
            .header("X-Khronos", stamp.to_string())
            .header("X-SS-Req-Ticket", (stamp * 1000).to_string())
            .header("X-SS-STUB", "")
            .header("X-Argus", x_argus)
            .header("X-Ladon", x_ladon)
            .json(&body)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return json!({
                    "success": false,
                    "code": "APP_COMMENTS_FAILED",
                    "error": err.to_string()
                });
            }
        };

        let payload: Value = match super::http::decode_json_response(resp, "评论").await {
            Ok(v) => v,
            Err(err) => {
                return json!({
                    "success": false,
                    "code": "APP_COMMENTS_FAILED",
                    "error": err
                });
            }
        };

        match self.parse_response(&payload, sid, ep, offset, limit, series_dim) {
            Ok(value) => {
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
                        expires: Instant::now() + CACHE_TTL,
                        value: value.clone(),
                    },
                );
                value
            }
            Err(msg) => json!({
                "success": false,
                "code": "APP_COMMENTS_FAILED",
                "error": msg
            }),
        }
    }

    fn parse_response(
        &self,
        payload: &Value,
        series_id: &str,
        group_id_expected: &str,
        offset: u32,
        count: u32,
        series_dim: bool,
    ) -> Result<Value, String> {
        if payload.get("code").and_then(Value::as_i64) != Some(0) {
            return Err("评论接口未返回成功数据".to_string());
        }
        let Some(data) = payload.get("data").and_then(Value::as_object) else {
            return Err("评论响应格式异常".to_string());
        };
        let info = data
            .get("common_list_info")
            .or_else(|| data.get("comment_list_info"));
        let has_more = info
            .and_then(|v| v.get("has_more"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let next_cursor = info
            .and_then(|v| v.get("cursor"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let rows = data
            .get("data_list")
            .and_then(Value::as_array)
            .map(|a| a.as_slice())
            .unwrap_or(&[]);

        let mut items = Vec::new();
        let mut seen = HashSet::new();
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        for entry in rows.iter().take(100) {
            let Some(row) = entry.get("comment") else { continue };
            let Some(common) = row.get("common") else { continue };
            let Some(expand) = row.get("expand") else { continue };
            let group_id = value_to_string(common.get("group_id"));
            let book_id = value_to_string(expand.get("book_id"));
            if (!group_id.is_empty() && group_id != group_id_expected)
                || (!book_id.is_empty() && book_id != series_id)
            {
                continue;
            }
            if let Some(status) = common.get("status").and_then(Value::as_i64) {
                if status != 1 {
                    continue;
                }
            }
            let id = value_to_string(row.get("comment_id"));
            let content = common
                .get("content")
                .and_then(|c| c.get("text"))
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if id.is_empty() || id.len() > 120 || content.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            let user = common.get("user_info").and_then(|u| u.get("base_info"));
            let author = user
                .and_then(|u| u.get("user_name"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("红果用户")
                .chars()
                .take(200)
                .collect::<String>();
            let avatar = user
                .and_then(|u| u.get("user_avatar"))
                .or_else(|| user.and_then(|u| u.get("expand_user_avatar")))
                .and_then(Value::as_str)
                .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                .unwrap_or("");
            let created_at = common
                .get("create_timestamp")
                .and_then(Value::as_u64)
                .filter(|&s| s > 0)
                .map(|s| if s < 1_000_000_000_000 { s * 1000 } else { s })
                .filter(|&ms| ms <= now_ms + 86_400_000);
            let stat = row.get("stat");
            let likes = stat
                .and_then(|s| s.get("digg_count"))
                .or_else(|| entry.get("stat").and_then(|s| s.get("digg_count")))
                .or_else(|| expand.get("digg_count"))
                .or_else(|| common.get("digg_count"))
                .and_then(Value::as_u64)
                .unwrap_or(0);
            let rating = if series_dim {
                let s = value_to_string(expand.get("score"));
                if s.is_empty() { Value::Null } else { json!(s) }
            } else {
                Value::Null
            };
            items.push(json!({
                "id": id,
                "content": content.chars().take(20000).collect::<String>(),
                "author": author,
                "avatar": avatar,
                "createdAt": created_at,
                "likes": likes,
                "replies": stat.and_then(|s| s.get("reply_count")).and_then(Value::as_u64).unwrap_or(0),
                "rating": rating,
            }));
        }

        let scope = if series_dim { "series" } else { "episode" };
        let next_offset = offset.saturating_add(count);
        let can_page = has_more && !next_cursor.is_empty() && next_cursor.len() <= 8192;
        if can_page {
            let mut cursors = self.cursors.lock().unwrap_or_else(|e| e.into_inner());
            if cursors.len() >= CACHE_MAX * 2 {
                if let Some(first) = cursors.keys().next().cloned() {
                    cursors.remove(&first);
                }
            }
            cursors.insert(
                format!("{}:{}:{}:{}", scope, series_id, group_id_expected, next_offset),
                next_cursor.to_string(),
            );
        }

        let total = info
            .and_then(|v| v.get("total"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .max(items.len() as u64);

        let (score, score_count) = if series_dim {
            let extra = data.get("extra");
            let s = extra
                .and_then(|e| e.get("book_info"))
                .and_then(|b| b.get("score"))
                .or_else(|| extra.and_then(|e| e.get("credibility_score")))
                .map(|v| value_to_string(Some(v)))
                .unwrap_or_default();
            let cnt = extra
                .and_then(|e| e.get("score_cnt"))
                .or_else(|| extra.and_then(|e| e.get("credibility_score_count")))
                .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|x| x.parse::<u64>().ok())))
                .unwrap_or(0);
            (s, cnt)
        } else {
            (String::new(), 0)
        };

        Ok(json!({
            "success": true,
            "source": "app",
            "series_id": series_id,
            "group_id": group_id_expected,
            "scope": scope,
            "total": total,
            "score": score,
            "score_count": score_count,
            "has_more": can_page,
            "next_offset": if can_page { json!(next_offset) } else { Value::Null },
            "items": items,
        }))
    }

    /// 剧评二级回复（楼中楼），与 MyDouyin `ListSeriesReplies` 对齐。
    pub async fn fetch_series_replies(
        &self,
        series_id: &str,
        comment_id: &str,
        cursor: &str,
        count: u32,
    ) -> Value {
        let sid = series_id.trim();
        let cid = comment_id.trim();
        let cur = cursor.trim();
        if !is_numeric_id(sid) || cid.is_empty() || cid.len() > 120 {
            return json!({
                "success": false,
                "code": "APP_REPLIES_INVALID",
                "error": "回复请求参数无效"
            });
        }
        let limit = count.clamp(1, 30);
        let stamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let stamp = stamp_ms / 1000;
        let nonce = self.next_nonce();
        let raw_query = sign::build_query(stamp_ms, DEVICE_ID, INSTALL_ID);
        let x_gorgon = sign::comment_x_gorgon(&raw_query, stamp, &nonce);
        let x_ladon = sign::comment_ladon("8662", stamp, &nonce[2..6]);
        let x_argus = sign::comment_argus(&raw_query, stamp, &nonce);

        let mut body = json!({
            "comment_id": cid,
            "comment_source": 501,
            "comment_type": 2,
            "count": limit,
            "group_id": sid,
            "group_type": 1,
            "server_channel": 34,
            "business_param": {
                "book_id": sid,
                "need_count": cur.is_empty(),
                "real_level": 2,
            },
        });
        if !cur.is_empty() {
            if let Some(map) = body.as_object_mut() {
                map.insert("cursor".to_string(), json!(cur));
            }
        }
        let url = format!("{}/novel/commentapi/reply/list/{}/v1/?{}", BASE_URL, cid, raw_query);

        let resp = match self
            .client
            .post(&url)
            .header("Content-Type", "application/json; charset=utf-8")
            .header("Accept", "application/json")
            .header("User-Agent", APP_USER_AGENT)
            .header("X-XS-From-Web", "0")
            .header("Sdk-Version", "2")
            .header("Comment-Source", "501")
            .header("Server-Channel", "34")
            .header("X-Gorgon", x_gorgon)
            .header("X-Khronos", stamp.to_string())
            .header("X-SS-Req-Ticket", (stamp * 1000).to_string())
            .header("X-SS-STUB", "")
            .header("X-Argus", x_argus)
            .header("X-Ladon", x_ladon)
            .json(&body)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return json!({
                    "success": false,
                    "code": "APP_REPLIES_FAILED",
                    "error": err.to_string()
                });
            }
        };

        let payload: Value = match super::http::decode_json_response(resp, "回复").await {
            Ok(v) => v,
            Err(err) => {
                return json!({
                    "success": false,
                    "code": "APP_REPLIES_FAILED",
                    "error": err
                });
            }
        };

        if payload.get("code").and_then(Value::as_i64) != Some(0) {
            return json!({
                "success": false,
                "code": "APP_REPLIES_FAILED",
                "error": "回复接口未返回成功数据"
            });
        }
        let Some(data) = payload.get("data").and_then(Value::as_object) else {
            return json!({
                "success": false,
                "code": "APP_REPLIES_FAILED",
                "error": "回复响应格式异常"
            });
        };

        let info = data.get("comment_list_info");
        let has_more = info
            .and_then(|v| v.get("has_more"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let next_cursor = info
            .and_then(|v| v.get("cursor"))
            .map(|v| value_to_string(Some(v)))
            .unwrap_or_default();
        let total = info
            .and_then(|v| v.get("total"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let rows = data
            .get("reply_list")
            .and_then(Value::as_array)
            .map(|a| a.as_slice())
            .unwrap_or(&[]);

        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let mut items = Vec::new();
        let mut seen = HashSet::new();
        for row in rows.iter().take(100) {
            let Some(common) = row.get("Common").or_else(|| row.get("common")) else {
                continue;
            };
            let id = value_to_string(row.get("reply_id"));
            let content = common
                .get("content")
                .and_then(|c| c.get("text"))
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if id.is_empty() || id.len() > 120 || content.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            let user = common.get("user_info").and_then(|u| u.get("base_info"));
            let author = user
                .and_then(|u| u.get("user_name"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("红果用户")
                .chars()
                .take(200)
                .collect::<String>();
            let avatar = user
                .and_then(|u| u.get("user_avatar"))
                .or_else(|| user.and_then(|u| u.get("expand_user_avatar")))
                .and_then(Value::as_str)
                .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                .unwrap_or("");
            let created_at = common
                .get("create_timestamp")
                .and_then(Value::as_u64)
                .filter(|&s| s > 0)
                .map(|s| if s < 1_000_000_000_000 { s * 1000 } else { s })
                .filter(|&ms| ms <= now_ms + 86_400_000);
            let stat = row.get("stat");
            let to_reply_id = value_to_string(row.get("reply_to_reply_id"));
            let reply_to = if !to_reply_id.is_empty() && to_reply_id != "0" {
                row.get("reply_to_user_info")
                    .and_then(|u| u.get("base_info"))
                    .and_then(|u| u.get("user_name"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string()
            } else {
                String::new()
            };
            items.push(json!({
                "id": id,
                "content": content.chars().take(20000).collect::<String>(),
                "author": author,
                "avatar": avatar,
                "createdAt": created_at,
                "likes": stat.and_then(|s| s.get("digg_count")).and_then(Value::as_u64).unwrap_or(0),
                "replies": stat.and_then(|s| s.get("reply_count")).and_then(Value::as_u64).unwrap_or(0),
                "replyTo": reply_to,
            }));
        }

        let can_page = has_more && !next_cursor.is_empty() && next_cursor != cur;
        json!({
            "success": true,
            "source": "app",
            "series_id": sid,
            "comment_id": cid,
            "total": total.max(items.len() as u64),
            "has_more": can_page,
            "next_cursor": if can_page { next_cursor } else { String::new() },
            "items": items,
        })
    }
}

fn is_numeric_id(value: &str) -> bool {
    (6..=30).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit())
}

fn value_to_string(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

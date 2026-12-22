//! 红果官网搜索核心（纯 Rust 实现，与 src/native/hongguo-search.js 对齐）。

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{json, Value};

use super::http::{clean_text, normalize_cover_url, SITE_ORIGIN};

const SEARCH_ENDPOINT: &str = "https://hongguoduanju.com/api/search/result";
const CACHE_TTL: Duration = Duration::from_secs(60);
const CACHE_LIMIT: usize = 30;

struct CacheEntry {
    value: Value,
    expires: Instant,
}

pub struct WebSearchService {
    client: Client,
    cache: Mutex<HashMap<String, CacheEntry>>,
}

impl WebSearchService {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            cache: Mutex::new(HashMap::new()),
        }
    }

    pub async fn search(&self, keyword: &str, page: u32) -> Result<Value, String> {
        let kw = keyword.trim();
        if kw.is_empty() || kw.chars().count() > 200 {
            return Err("请输入 1 至 200 字的搜索词".to_string());
        }
        let page = page.clamp(1, 50);
        let cache_key = format!("{}\0{}", kw, page);
        {
            let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = guard.get(&cache_key) {
                if entry.expires > Instant::now() {
                    return Ok(entry.value.clone());
                }
            }
            guard.remove(&cache_key);
        }

        let resp = self
            .client
            .get(SEARCH_ENDPOINT)
            .query(&[("aid", "8662"), ("query", kw), ("page", &page.to_string())])
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .header("Accept", "application/json, text/plain, */*")
            .header("Accept-Language", "zh-CN,zh;q=0.9")
            .header("Referer", format!("{}/", SITE_ORIGIN))
            .header("Sec-Fetch-Dest", "empty")
            .header("Sec-Fetch-Mode", "cors")
            .header("Sec-Fetch-Site", "same-origin")
            .send()
            .await
            .map_err(|err| {
                if err.is_timeout() {
                    "搜索超时，请稍后重试".to_string()
                } else {
                    format!("搜索网络异常：{}", err)
                }
            })?;

        let status = resp.status().as_u16();
        if status == 408 {
            return Err("搜索超时，请稍后重试".to_string());
        }
        if status == 444 {
            return Err("搜索请求被拒绝（HTTP 444，疑似限流）".to_string());
        }
        if status == 429 {
            return Err("搜索请求过于频繁，请稍后重试".to_string());
        }
        if status >= 500 {
            return Err(format!("搜索服务暂不可用（HTTP {}）", status));
        }
        if status >= 400 {
            return Err(format!("搜索接口已变化（HTTP {}）", status));
        }

        let payload: Value = resp
            .json()
            .await
            .map_err(|_| "搜索返回异常数据".to_string())?;
        let mut parsed = parse_search_response(&payload)?;
        if let Some(obj) = parsed.as_object_mut() {
            obj.insert("keyword".to_string(), json!(kw));
        }

        let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        if guard.len() >= CACHE_LIMIT {
            let now = Instant::now();
            guard.retain(|_, v| v.expires > now);
            if guard.len() >= CACHE_LIMIT {
                if let Some(first_key) = guard.keys().next().cloned() {
                    guard.remove(&first_key);
                }
            }
        }
        guard.insert(
            cache_key,
            CacheEntry {
                value: parsed.clone(),
                expires: Instant::now() + CACHE_TTL,
            },
        );
        Ok(parsed)
    }
}

fn episode_count_of(video: &Value) -> u64 {
    if let Some(cnt) = video.get("episode_cnt").and_then(Value::as_u64) {
        if cnt > 0 {
            return cnt;
        }
    }
    if let Some(text) = video.get("episode_right_text").and_then(Value::as_str) {
        let mut digits = String::new();
        for ch in text.chars() {
            if ch.is_ascii_digit() {
                digits.push(ch);
            } else if !digits.is_empty() {
                break;
            }
        }
        if let Ok(num) = digits.parse::<u64>() {
            return num;
        }
    }
    0
}

fn tags_of(video: &Value) -> Vec<String> {
    let list = video
        .get("tags")
        .and_then(Value::as_array)
        .or_else(|| video.get("category_list").and_then(Value::as_array));
    let Some(arr) = list else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let label = item
            .as_str()
            .or_else(|| item.get("name").and_then(Value::as_str))
            .or_else(|| item.get("tag_name").and_then(Value::as_str))
            .or_else(|| item.get("title").and_then(Value::as_str));
        if let Some(text) = label.map(str::trim).filter(|s| !s.is_empty()) {
            if !out.iter().any(|existing: &String| existing == text) {
                out.push(text.to_string());
                if out.len() >= 4 {
                    break;
                }
            }
        }
    }
    out
}

pub fn parse_search_response(payload: &Value) -> Result<Value, String> {
    if payload.is_null() {
        return Err("搜索响应为空".to_string());
    }
    if payload.is_string() {
        return Err("搜索返回了网页内容".to_string());
    }
    let Some(obj) = payload.as_object() else {
        return Err("搜索返回异常数据".to_string());
    };
    if obj.get("code").and_then(Value::as_str).is_some() {
        let msg = obj
            .get("message")
            .or_else(|| obj.get("code"))
            .and_then(Value::as_str)
            .unwrap_or("unknown");
        return Err(format!("搜索服务暂不可用（{}）", msg));
    }
    let Some(search_list) = obj.get("searchList").and_then(Value::as_array) else {
        return Err("搜索返回异常数据".to_string());
    };

    let mut results = Vec::new();
    let mut seen = HashSet::new();
    for item in search_list {
        let video_data = item.get("video_data").filter(|v| {
            v.as_object().map_or(false, |map| !map.is_empty())
        });
        let video = video_data.unwrap_or(item);
        let series_id = video
            .get("series_id")
            .or_else(|| item.get("series_id"))
            .or_else(|| item.get("keyword"))
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        let series_id = series_id.trim();
        let title_raw = video
            .get("series_name")
            .or_else(|| video.get("series_title"))
            .or_else(|| item.get("name"))
            .or_else(|| video.get("title"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let title = clean_text(title_raw);
        if series_id.len() < 6
            || !series_id.bytes().all(|b| b.is_ascii_digit())
            || title.is_empty()
            || !seen.insert(series_id.to_string())
        {
            continue;
        }
        let cover_raw = video
            .get("series_cover")
            .or_else(|| video.get("series_cover_url"))
            .or_else(|| video.get("cover"))
            .or_else(|| video.get("cover_url"))
            .or_else(|| video.get("thumb_url"))
            .or_else(|| video.get("image_url"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let intro_raw = video
            .get("series_intro")
            .and_then(Value::as_str)
            .unwrap_or("");
        results.push(json!({
            "series_id": series_id,
            "series_title": title,
            "cover": normalize_cover_url(cover_raw),
            "episode_count": episode_count_of(video),
            "tags": tags_of(video),
            "description": clean_text(intro_raw),
            "url": format!("{}/detail?series_id={}", SITE_ORIGIN, series_id),
        }));
    }

    if results.is_empty() && !search_list.is_empty() {
        return Err("搜索返回的条目无法识别".to_string());
    }

    let total = obj
        .get("totalCount")
        .and_then(Value::as_u64)
        .unwrap_or(results.len() as u64);
    let total_pages = obj.get("totalPages").and_then(Value::as_u64).unwrap_or(0);
    let page = obj.get("pageNum").and_then(Value::as_u64).unwrap_or(1).max(1);
    let has_more = obj.get("hasMore").and_then(Value::as_bool).unwrap_or(false);

    Ok(json!({
        "results": results,
        "total": total,
        "totalPages": total_pages,
        "page": page,
        "hasMore": has_more,
    }))
}

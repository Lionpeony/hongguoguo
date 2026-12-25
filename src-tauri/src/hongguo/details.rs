//! 红果公开剧集详情解析（纯 Rust 实现，与 src/native/public-details.js 对齐）。

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{json, Value};

use super::http::{normalize_cover_url, SITE_ORIGIN};

const CACHE_TTL: Duration = Duration::from_secs(5 * 60);
const CACHE_LIMIT: usize = 64;

struct DetailCacheEntry {
    expires: Instant,
    data: Value,
}

pub struct PublicDetailsService {
    client: Client,
    cache: Mutex<HashMap<String, DetailCacheEntry>>,
}

impl PublicDetailsService {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            cache: Mutex::new(HashMap::new()),
        }
    }

    pub async fn fetch(&self, series_id: &str, vid: &str, reviews_limit: usize) -> Value {
        let sid = series_id.trim();
        let vid = vid.trim();
        let valid_sid = (6..=30).contains(&sid.len()) && sid.bytes().all(|b| b.is_ascii_digit());
        let valid_vid = vid.is_empty()
            || ((6..=30).contains(&vid.len()) && vid.bytes().all(|b| b.is_ascii_digit()));
        if !valid_sid || !valid_vid {
            return json!({
                "success": false,
                "error": "仅支持有效的红果剧集和分集编号"
            });
        }

        let url = if vid.is_empty() {
            format!("{}/detail?series_id={}", SITE_ORIGIN, sid)
        } else {
            format!("{}/player/{}/{}", SITE_ORIGIN, sid, vid)
        };
        let limit = reviews_limit.clamp(1, 200);
        let cache_key = format!("{}#r{}", url, limit);

        {
            let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = guard.get(&cache_key) {
                if entry.expires > Instant::now() {
                    return entry.data.clone();
                }
            }
            guard.remove(&cache_key);
        }

        let resp = match self
            .client
            .get(&url)
            .header("Referer", format!("{}/", SITE_ORIGIN))
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return json!({
                    "success": false,
                    "sourceUrl": url,
                    "error": if err.is_timeout() {
                        "公开详情加载超时，请重试".to_string()
                    } else {
                        format!("公开详情加载失败：{}", err)
                    }
                });
            }
        };

        let status = resp.status().as_u16();
        if status >= 400 {
            return json!({
                "success": false,
                "sourceUrl": url,
                "error": format!("公开详情加载失败（HTTP {}）", status)
            });
        }

        let html = match resp.text().await {
            Ok(t) => t,
            Err(err) => {
                return json!({
                    "success": false,
                    "sourceUrl": url,
                    "error": format!("读取页面失败：{}", err)
                });
            }
        };

        match parse_public_details(&html, sid, vid, limit) {
            Ok(data) => {
                let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
                if guard.len() >= CACHE_LIMIT {
                    let now = Instant::now();
                    guard.retain(|_, v| v.expires > now);
                    if guard.len() >= CACHE_LIMIT {
                        if let Some(first) = guard.keys().next().cloned() {
                            guard.remove(&first);
                        }
                    }
                }
                guard.insert(
                    cache_key,
                    DetailCacheEntry {
                        expires: Instant::now() + CACHE_TTL,
                        data: data.clone(),
                    },
                );
                data
            }
            Err(msg) => json!({
                "success": false,
                "sourceUrl": url,
                "error": msg
            }),
        }
    }
}

fn read_router_data(html: &str) -> Result<Value, String> {
    let marker = "_ROUTER_DATA";
    let start = html
        .find(marker)
        .ok_or_else(|| "页面未包含 _ROUTER_DATA".to_string())?;
    let after_marker = &html[start + marker.len()..];
    let brace_offset = after_marker
        .find('{')
        .ok_or_else(|| "_ROUTER_DATA 缺少 JSON 起始".to_string())?;
    let slice = &after_marker[brace_offset..];

    let mut depth: i32 = 0;
    let mut in_string = false;
    let mut escaped = false;
    let mut end_idx = None;
    for (idx, ch) in slice.char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    end_idx = Some(idx + 1);
                    break;
                }
            }
            _ => {}
        }
    }
    let end = end_idx.ok_or_else(|| "_ROUTER_DATA JSON 未闭合".to_string())?;
    serde_json::from_str::<Value>(&slice[..end])
        .map_err(|e| format!("_ROUTER_DATA JSON 解析失败：{}", e))
}

fn parse_count(value: Option<&Value>) -> Option<u64> {
    let v = value?;
    if let Some(n) = v.as_u64() {
        return Some(n);
    }
    if let Some(f) = v.as_f64().filter(|x| x.is_finite() && *x >= 0.0) {
        return Some(f.round() as u64);
    }
    if let Some(s) = v.as_str().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(base_s) = s.strip_suffix('万') {
            if let Ok(base) = base_s.trim().parse::<f64>() {
                if base.is_finite() && base >= 0.0 {
                    return Some((base * 10000.0).round() as u64);
                }
            }
        }
        if let Some(base_s) = s.strip_suffix('亿') {
            if let Ok(base) = base_s.trim().parse::<f64>() {
                if base.is_finite() && base >= 0.0 {
                    return Some((base * 100_000_000.0).round() as u64);
                }
            }
        }
        if let Ok(n) = s.parse::<u64>() {
            return Some(n);
        }
    }
    None
}

fn parse_reviews(value: Option<&Value>, max: usize) -> Value {
    let total = parse_count(value.and_then(|v| v.get("total_count")));
    let items: Vec<Value> = value
        .and_then(|v| v.get("reviews"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let content = item.get("content").and_then(Value::as_str)?.trim();
                    if content.is_empty() {
                        return None;
                    }
                    let author = item
                        .get("user_name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .chars()
                        .take(200)
                        .collect::<String>();
                    let avatar = item
                        .get("user_avatar")
                        .and_then(Value::as_str)
                        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                        .unwrap_or("");
                    let created_raw = parse_count(item.get("create_time"));
                    let created_at =
                        created_raw.map(|c| if c < 1_000_000_000_000 { c * 1000 } else { c });
                    Some(json!({
                        "author": author,
                        "avatar": avatar,
                        "content": content.chars().take(20000).collect::<String>(),
                        "created_at": created_at,
                        "likes": parse_count(item.get("digg_count")),
                        "rating": parse_count(item.get("rating")),
                    }))
                })
                .take(max)
                .collect()
        })
        .unwrap_or_default();
    json!({
        "total": total,
        "items": items,
    })
}

pub fn parse_public_details(
    html: &str,
    series_id: &str,
    vid: &str,
    reviews_limit: usize,
) -> Result<Value, String> {
    let router = read_router_data(html)?;
    let loader_data = router
        .get("loaderData")
        .and_then(Value::as_object)
        .ok_or_else(|| "来源页面未返回公开剧集信息".to_string())?;
    let data = loader_data
        .values()
        .find(|v| {
            v.get("seriesDetail").is_some()
                && v.get("isSuccess").and_then(Value::as_bool) != Some(false)
        })
        .ok_or_else(|| "来源页面未返回公开剧集信息".to_string())?;

    let detail = data
        .get("seriesDetail")
        .ok_or_else(|| "来源页面未返回公开剧集信息".to_string())?;
    let got_sid = detail
        .get("series_id")
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    if got_sid != series_id {
        return Err("来源页面剧集不匹配".to_string());
    }
    if !vid.is_empty() {
        let got_vid = data
            .get("vid")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if got_vid != vid {
            return Err("来源页面分集不匹配".to_string());
        }
    }

    let social = data.get("seriesSocialInfo");
    let ep_social = data.get("episodeSocialInfo");
    let vid_list: Vec<String> = detail
        .get("vid_list")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let source_url = if vid.is_empty() {
        format!("{}/detail?series_id={}", SITE_ORIGIN, series_id)
    } else {
        format!("{}/player/{}/{}", SITE_ORIGIN, series_id, vid)
    };

    Ok(json!({
        "success": true,
        "series_id": series_id,
        "episode_id": if vid.is_empty() { Value::Null } else { json!(vid) },
        "public_vid": data.get("vid").and_then(Value::as_str).unwrap_or(""),
        "public_vid_list": vid_list,
        "series_title": detail.get("series_name").and_then(Value::as_str).unwrap_or(""),
        "total": parse_count(detail.get("episode_cnt")),
        "description": detail.get("series_intro").and_then(Value::as_str).unwrap_or(""),
        "cover": normalize_cover_url(detail.get("series_cover").and_then(Value::as_str).unwrap_or("")),
        "rating": parse_count(social.and_then(|s| s.get("rating"))),
        "rating_count": parse_count(social.and_then(|s| s.get("rating_count"))),
        "like_count": parse_count(social.and_then(|s| s.get("series_like_count"))),
        "favorite_count": parse_count(social.and_then(|s| s.get("series_favorite_count"))),
        "reviews": parse_reviews(social.and_then(|s| s.get("reviews")), reviews_limit),
        "episode_reviews": if vid.is_empty() {
            Value::Null
        } else {
            parse_reviews(ep_social.and_then(|s| s.get("reviews")), reviews_limit)
        },
        "episode_like_count": if vid.is_empty() {
            Value::Null
        } else {
            json!(parse_count(ep_social.and_then(|s| s.get("episode_like_count"))))
        },
        "sourceUrl": source_url,
    }))
}

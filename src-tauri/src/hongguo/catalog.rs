//! 红果片库分类与榜单目录（纯 Rust 实现，与 src/native/catalog.js & main.js 对齐）。

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::{json, Value};

use super::http::{normalize_cover_url, SITE_ORIGIN};

const CACHE_TTL: Duration = Duration::from_secs(5 * 60);
const CACHE_LIMIT: usize = 32;

pub fn browse_categories() -> Value {
    json!([
        { "slug": "real-drama", "label": "真人剧" },
        { "slug": "comic-drama", "label": "漫剧" },
        { "slug": "ai-drama", "label": "AI剧" },
        { "slug": "comic", "label": "漫画" },
        { "slug": "hot-drama", "label": "综合热播榜", "group": "rank" },
        { "slug": "hot-real-drama", "label": "真人热播榜", "group": "rank" },
        { "slug": "hot-comic-drama", "label": "漫剧热播榜", "group": "rank" },
        { "slug": "hot-ai-drama", "label": "AI 热播榜", "group": "rank" }
    ])
}

struct CacheEntry {
    expires: Instant,
    data: Value,
}

pub struct CatalogService {
    client: Client,
    cache: Mutex<HashMap<String, CacheEntry>>,
}

impl CatalogService {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            cache: Mutex::new(HashMap::new()),
        }
    }

    pub async fn browse_category(
        &self,
        category: &str,
        genre: &str,
        page: u32,
        force_refresh: bool,
    ) -> Value {
        if !matches!(category, "real-drama" | "comic-drama" | "ai-drama" | "comic") {
            return json!({ "success": false, "error": "无效的目录分类或题材" });
        }
        if !genre.is_empty()
            && !genre
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return json!({ "success": false, "error": "无效的目录分类或题材" });
        }
        let pg = page.max(1);
        let genre_part = if genre.is_empty() {
            String::new()
        } else {
            format!("/{}", genre)
        };
        let page_part = if pg > 1 {
            format!("?page={}", pg)
        } else {
            String::new()
        };
        let url = format!("{}/category/{}{}{}", SITE_ORIGIN, category, genre_part, page_part);

        if !force_refresh {
            let mut guard = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = guard.get(&url) {
                if entry.expires > Instant::now() {
                    return entry.data.clone();
                }
            }
            guard.remove(&url);
        }

        let resp = match self
            .client
            .get(&url)
            .header("Referer", format!("{}/", SITE_ORIGIN))
            .header("Cache-Control", "no-cache")
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return json!({
                    "success": false,
                    "sourceUrl": url,
                    "error": if err.is_timeout() {
                        "目录加载超时，请重试".to_string()
                    } else {
                        format!("目录加载失败：{}", err)
                    }
                });
            }
        };

        let status = resp.status().as_u16();
        if status >= 400 {
            return json!({
                "success": false,
                "sourceUrl": url,
                "error": format!("来源目录暂不可用（HTTP {}）", status)
            });
        }
        let html = match resp.text().await {
            Ok(t) => t,
            Err(err) => {
                return json!({
                    "success": false,
                    "sourceUrl": url,
                    "error": format!("读取目录失败：{}", err)
                });
            }
        };

        match parse_catalog(&html, category, pg, &url) {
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
                    url,
                    CacheEntry {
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
        .ok_or_else(|| "来源目录暂不可用，请重试或打开来源页面".to_string())?;
    let after = &html[start + marker.len()..];
    let brace = after
        .find('{')
        .ok_or_else(|| "来源目录暂不可用，请重试或打开来源页面".to_string())?;
    let slice = &after[brace..];

    let mut depth = 0i32;
    let mut in_str = false;
    let mut escaped = false;
    let mut end_idx = None;
    for (idx, ch) in slice.char_indices() {
        if in_str {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        match ch {
            '"' => in_str = true,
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
    let end = end_idx.ok_or_else(|| "来源目录暂不可用，请重试或打开来源页面".to_string())?;
    serde_json::from_str::<Value>(&slice[..end])
        .map_err(|_| "来源目录暂不可用，请重试或打开来源页面".to_string())
}

pub fn parse_catalog(html: &str, category: &str, page: u32, source_url: &str) -> Result<Value, String> {
    let router = read_router_data(html)?;
    let loader = router
        .get("loaderData")
        .and_then(Value::as_object)
        .ok_or_else(|| "来源目录暂不可用，请重试或打开来源页面".to_string())?;
    let data = loader
        .values()
        .find(|v| {
            v.get("categoryRoute")
                .and_then(|c| c.get("contentType"))
                .and_then(Value::as_str)
                == Some(category)
        })
        .ok_or_else(|| "来源目录暂不可用，请重试或打开来源页面".to_string())?;

    if data.get("isSuccess").and_then(Value::as_bool) == Some(false) {
        return Err("来源目录暂不可用，请重试或打开来源页面".to_string());
    }
    let Some(list) = data.get("recommendList").and_then(Value::as_array) else {
        return Err("来源目录暂不可用，请重试或打开来源页面".to_string());
    };
    let page_title = data
        .get("seo")
        .and_then(|s| s.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if category == "comic" {
        return Ok(json!({
            "success": true,
            "results": [],
            "page": 1,
            "total": 0,
            "totalPages": 0,
            "genres": [],
            "pageTitle": page_title,
            "sourceUrl": source_url,
            "unsupported": true,
            "emptyMessage": "漫画属于图文阅读，暂不支持视频播放或下载；请切换「漫剧」或打开来源页面阅读。"
        }));
    }

    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for item in list {
        let sid = item
            .get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        let name = item
            .get("series_name")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if sid.len() < 6
            || !sid.bytes().all(|b| b.is_ascii_digit())
            || name.is_empty()
            || !seen.insert(sid.clone())
        {
            continue;
        }
        let tags: Vec<String> = item
            .get("tags")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.as_str().map(str::to_string))
                    .take(4)
                    .collect()
            })
            .unwrap_or_default();
        results.push(json!({
            "series_id": sid,
            "series_title": name,
            "cover": normalize_cover_url(item.get("series_cover").and_then(Value::as_str).unwrap_or("")),
            "episode_count": item.get("episode_cnt").and_then(Value::as_u64).unwrap_or(0),
            "tags": tags,
            "url": format!("{}/detail?series_id={}", SITE_ORIGIN, sid),
        }));
    }

    let mut genres = Vec::new();
    if let Some(selectors) = data.get("selectorList").and_then(Value::as_array) {
        for row in selectors {
            if let Some(items) = row.get("items").and_then(Value::as_array) {
                for item in items {
                    let slug = item
                        .get("selector_item_id")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let label = item.get("show_name").and_then(Value::as_str).unwrap_or("");
                    if !slug.is_empty()
                        && !label.is_empty()
                        && slug
                            .bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                    {
                        genres.push(json!({ "slug": slug, "label": label }));
                    }
                }
            }
        }
    }

    let pagination = data.get("pagination");
    Ok(json!({
        "success": true,
        "results": results,
        "page": pagination.and_then(|p| p.get("pageNum")).and_then(Value::as_u64).unwrap_or(page as u64),
        "total": pagination.and_then(|p| p.get("total")).and_then(Value::as_u64).unwrap_or(0),
        "totalPages": pagination.and_then(|p| p.get("totalPages")).and_then(Value::as_u64).unwrap_or(0),
        "genres": genres,
        "pageTitle": page_title,
        "sourceUrl": source_url,
    }))
}

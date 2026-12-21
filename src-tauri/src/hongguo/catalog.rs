//! 红果片库分类与榜单目录（纯 Rust 实现，与 src/native/catalog.js & main.js 对齐）。

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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

    pub async fn browse_list(
        &self,
        category: &str,
        genre: &str,
        page: u32,
        force_refresh: bool,
    ) -> Value {
        let is_ranking = matches!(
            category,
            "hot-drama" | "hot-real-drama" | "hot-comic-drama" | "hot-ai-drama"
        );
        let is_category = matches!(category, "real-drama" | "comic-drama" | "ai-drama" | "comic");
        if (!is_category && !is_ranking)
            || (!genre.is_empty()
                && (is_ranking
                    || !genre
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')))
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
        let prefix = if is_ranking { "rank" } else { "category" };
        let url = format!("{}/{}/{}{}{}", SITE_ORIGIN, prefix, category, genre_part, page_part);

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

        let parsed = if is_ranking {
            parse_ranking(&html, category, pg, &url)
        } else {
            parse_catalog(&html, category, pg, &url)
        };
        match parsed {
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

fn episode_label(item: &Value) -> String {
    item.get("episode_right_text")
        .and_then(Value::as_str)
        .map(|s| s.trim().chars().take(80).collect())
        .unwrap_or_default()
}

fn is_completed_label(label: &str) -> bool {
    let s = label.trim();
    if s == "已完结" || s == "完结" {
        return true;
    }
    let Some(inner) = s.strip_prefix('全').and_then(|r| r.strip_suffix('集')) else {
        return false;
    };
    let t = inner.trim();
    !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit())
}

fn is_ongoing_label(label: &str) -> bool {
    if label.contains("连载") {
        return true;
    }
    let mut rest = label;
    while let Some(pos) = rest.find("更新至") {
        let after = rest[pos + "更新至".len()..].trim_start();
        let digits = after.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digits > 0 && after[digits..].trim_start().starts_with('集') {
            return true;
        }
        rest = &rest[pos + "更新至".len()..];
    }
    false
}

fn completion_status(label: &str) -> &'static str {
    if is_completed_label(label) {
        "completed"
    } else if is_ongoing_label(label) {
        "ongoing"
    } else {
        "unknown"
    }
}

fn published_at(item: &Value) -> Option<u64> {
    let raw = match item.get("first_visible_time")? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    if !raw.is_finite() {
        return None;
    }
    let ts = if raw < 1e12 { raw * 1000.0 } else { raw };
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as f64;
    if ts > 0.0 && ts <= now {
        Some(ts as u64)
    } else {
        None
    }
}

fn metadata_tags(item: &Value) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for tag in item.get("tags").and_then(Value::as_array).into_iter().flatten() {
        if let Some(s) = tag.as_str() {
            let trimmed = s.trim();
            if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                out.push(trimmed.to_string());
                if out.len() >= 8 {
                    break;
                }
            }
        }
    }
    out
}

fn scalar_string(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn metadata_cast(item: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    for person in item
        .get("celebrities")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if person.get("is_label").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let name_raw = person
            .get("nickname")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .or_else(|| person.get("name").and_then(Value::as_str));
        let Some(name_raw) = name_raw else {
            continue;
        };
        let name: String = name_raw.trim().chars().take(80).collect();
        if name.is_empty() {
            continue;
        }
        let id_raw = scalar_string(person.get("celebrity_id"))
            .chars()
            .take(30)
            .collect::<String>();
        let id = if id_raw.is_empty() {
            scalar_string(person.get("actor_id"))
                .chars()
                .take(30)
                .collect::<String>()
        } else {
            id_raw
        };
        let role_raw = scalar_string(person.get("sub_title"));
        let role: String = if role_raw.is_empty() {
            let alt = scalar_string(person.get("role_name"));
            let alt = if alt.is_empty() {
                scalar_string(person.get("role"))
            } else {
                alt
            };
            alt.chars().take(120).collect()
        } else {
            role_raw.chars().take(120).collect()
        };
        let avatar_raw = person
            .get("avatar")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let lower = avatar_raw.to_ascii_lowercase();
        let avatar = if avatar_raw.len() <= 4096
            && (lower.starts_with("http://") || lower.starts_with("https://"))
        {
            avatar_raw
        } else {
            String::new()
        };
        out.push(json!({ "id": id, "name": name, "role": role, "avatar": avatar }));
        if out.len() >= 12 {
            break;
        }
    }
    out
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
        let label = episode_label(item);
        results.push(json!({
            "series_id": sid,
            "series_title": name,
            "cover": normalize_cover_url(item.get("series_cover").and_then(Value::as_str).unwrap_or("")),
            "episode_count": item.get("episode_cnt").and_then(Value::as_u64).unwrap_or(0),
            "tags": metadata_tags(item),
            "episode_label": label,
            "completion_status": completion_status(&label),
            "published_at": published_at(item),
            "cast": metadata_cast(item),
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
    let page_num = pagination
        .and_then(|p| p.get("pageNum"))
        .and_then(Value::as_u64)
        .unwrap_or(page as u64);
    let total_pages = pagination
        .and_then(|p| p.get("totalPages"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    Ok(json!({
        "success": true,
        "results": results,
        "page": page_num,
        "total": pagination.and_then(|p| p.get("total")).and_then(Value::as_u64).unwrap_or(0),
        "totalPages": total_pages,
        "hasMore": page_num < total_pages,
        "genres": genres,
        "pageTitle": page_title,
        "sourceUrl": source_url,
    }))
}

fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        let Some(semi) = after.find(';').filter(|&i| i <= 10) else {
            out.push('&');
            rest = after;
            continue;
        };
        let entity = &after[..semi];
        let decoded = match entity {
            "quot" => Some('"'),
            "apos" => Some('\''),
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            s if s.starts_with("#x") || s.starts_with("#X") => {
                u32::from_str_radix(&s[2..], 16).ok().and_then(char::from_u32)
            }
            s if s.starts_with('#') => s[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        if let Some(ch) = decoded {
            out.push(ch);
            rest = &after[semi + 1..];
        } else {
            out.push('&');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

fn extract_ranking_data(html: &str, category: &str) -> Option<Value> {
    let target_key = format!("rank_{}/page", category);
    // 现行页面直接把榜单放在 _ROUTER_DATA.loaderData 的内联 JSON 里。
    if let Ok(router) = read_router_data(html) {
        if let Some(loader) = router.get("loaderData").and_then(Value::as_object) {
            let preferred = loader.get(&target_key).and_then(|v| v.get("content"));
            let picked = preferred.or_else(|| {
                loader
                    .values()
                    .filter_map(|v| v.get("content"))
                    .find(|c| c.get("rankList").map_or(false, Value::is_array))
            });
            if let Some(content) = picked.filter(|c| c.is_object()) {
                return Some(content.clone());
            }
        }
    }
    // 旧版流式 SSR：mergeLoaderData 的 HTML 编码 JSON 参数。
    let mut data: Option<Value> = None;
    let mut search_from = 0usize;
    while let Some(rel) = html[search_from..].find("data-fn-name=\"mergeLoaderData\"") {
        let pos = search_from + rel;
        search_from = pos + 30;
        let tag_end = match html[pos..].find('>') {
            Some(e) => pos + e,
            None => break,
        };
        let attrs = &html[pos..tag_end];
        let Some(args_pos) = attrs.find("data-fn-args=\"") else {
            continue;
        };
        let val_start = args_pos + "data-fn-args=\"".len();
        let Some(val_end) = attrs[val_start..].find('"') else {
            continue;
        };
        let decoded = decode_html_entities(&attrs[val_start..val_start + val_end]);
        let Ok(args) = serde_json::from_str::<Value>(&decoded) else {
            continue;
        };
        if args.get(0).and_then(Value::as_str) != Some(target_key.as_str()) {
            continue;
        }
        let Some(entries) = args.get(1).and_then(Value::as_array) else {
            continue;
        };
        for entry in entries {
            if entry.get("key").and_then(Value::as_str) == Some("content")
                && entry.get("routerDataFnName").and_then(Value::as_str) == Some("p")
            {
                if let Some(raw_json) = entry
                    .get("routerDataFnArgs")
                    .and_then(|a| a.get(0))
                    .and_then(Value::as_str)
                {
                    if let Ok(parsed) = serde_json::from_str::<Value>(raw_json) {
                        data = Some(parsed);
                    }
                }
            }
        }
    }
    data
}

pub fn parse_ranking(html: &str, category: &str, page: u32, source_url: &str) -> Result<Value, String> {
    let Some(data_val) = extract_ranking_data(html, category) else {
        return Err("来源榜单暂不可用，请重试或打开来源页面".to_string());
    };
    if data_val.get("isSuccess").and_then(Value::as_bool) == Some(false) {
        return Err("来源榜单暂不可用，请重试或打开来源页面".to_string());
    }
    let Some(rank_list) = data_val.get("rankList").and_then(Value::as_array) else {
        return Err("来源榜单暂不可用，请重试或打开来源页面".to_string());
    };

    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for item in rank_list {
        let sid = item
            .get("seriesId")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        let title = item
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let rank = item.get("rank").and_then(Value::as_u64).unwrap_or(0);
        if sid.len() < 6
            || !sid.bytes().all(|b| b.is_ascii_digit())
            || title.is_empty()
            || rank < 1
            || !seen.insert(sid.clone())
        {
            continue;
        }
        let desc = ["intro", "description", "seriesIntro", "series_intro", "abstract"]
            .iter()
            .filter_map(|k| item.get(*k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()))
            .next()
            .unwrap_or("");
        let ep_count = item
            .get("episodeCnt")
            .or_else(|| item.get("episode_cnt"))
            .and_then(Value::as_u64)
            .or_else(|| item.get("episodeVids").and_then(Value::as_array).map(|a| a.len() as u64))
            .unwrap_or(0);
        let cover = normalize_cover_url(item.get("cover").and_then(Value::as_str).unwrap_or(""));
        let heat = item
            .get("heatText")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let label = episode_label(item);
        results.push(json!({
            "series_id": sid,
            "series_title": title,
            "cover": cover,
            "episode_count": ep_count,
            "description": desc,
            "tags": metadata_tags(item),
            "rank": rank,
            "heat": heat,
            "episode_label": label,
            "completion_status": completion_status(&label),
            "published_at": published_at(item),
            "cast": metadata_cast(item),
            "url": format!("{}/detail?series_id={}", SITE_ORIGIN, sid),
        }));
    }

    if results.is_empty() {
        return Err("来源榜单暂不可用，请重试或打开来源页面".to_string());
    }
    let pagination = data_val.get("pagination");
    let current = pagination
        .and_then(|p| p.get("pageNum"))
        .and_then(Value::as_u64)
        .unwrap_or(page as u64);
    let total_pages = pagination
        .and_then(|p| p.get("totalPages"))
        .and_then(Value::as_u64)
        .unwrap_or(current);
    Ok(json!({
        "success": true,
        "results": results,
        "page": current,
        "total": 0,
        "totalPages": total_pages,
        "hasMore": current < total_pages,
        "genres": [],
        "pageTitle": "",
        "sourceUrl": source_url,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_html_entities_properly() {
        assert_eq!(decode_html_entities("&quot;hi&quot; &amp; &#x4E2D;&#22269;"), "\"hi\" & 中国");
    }

    #[test]
    fn maps_public_metadata_fields() {
        let item = serde_json::json!({
            "episode_right_text": "全84集",
            "first_visible_time": 1700000000,
            "tags": [" 甜宠 ", "甜宠", "", "都市", 1],
            "celebrities": [
                { "is_label": true, "nickname": "标签" },
                { "celebrity_id": 123, "nickname": "张三", "sub_title": "饰 顾总", "avatar": "https://img/a.jpg" },
                { "name": "李四", "role_name": "编剧", "avatar": "javascript:alert(1)" }
            ]
        });
        let label = episode_label(&item);
        assert_eq!(label, "全84集");
        assert_eq!(completion_status(&label), "completed");
        assert_eq!(completion_status("更新至 12 集"), "ongoing");
        assert_eq!(completion_status("连载中"), "ongoing");
        assert_eq!(completion_status(""), "unknown");
        assert_eq!(published_at(&item), Some(1700000000000));
        assert_eq!(metadata_tags(&item), vec!["甜宠".to_string(), "都市".to_string()]);
        let cast = metadata_cast(&item);
        assert_eq!(cast.len(), 2);
        assert_eq!(cast[0]["id"], "123");
        assert_eq!(cast[0]["name"], "张三");
        assert_eq!(cast[0]["avatar"], "https://img/a.jpg");
        assert_eq!(cast[1]["avatar"], "");
    }

    #[test]
    fn parses_inline_router_data_ranking() {
        let payload = serde_json::json!({
            "loaderData": {
                "rank_layout": { "some": 1 },
                "rank_hot-drama/page": {
                    "content": {
                        "isSuccess": true,
                        "pagination": { "pageNum": 1, "totalPages": 5 },
                        "rankList": [
                            { "seriesId": "7000001", "title": "榜首", "rank": 1, "cover": "https://img/c.jpg",
                              "heatText": "1234万热度", "episodeCnt": 80, "episode_right_text": "全80集",
                              "tags": ["逆袭"] }
                        ]
                    }
                }
            }
        });
        let html = format!("<script>window._ROUTER_DATA = {};</script>", payload);
        let data = parse_ranking(&html, "hot-drama", 1, "https://hongguoduanju.com/rank/hot-drama").unwrap();
        assert_eq!(data["success"], true);
        assert_eq!(data["hasMore"], true);
        assert_eq!(data["page"], 1);
        assert_eq!(data["totalPages"], 5);
        let item = &data["results"][0];
        assert_eq!(item["series_id"], "7000001");
        assert_eq!(item["series_title"], "榜首");
        assert_eq!(item["completion_status"], "completed");
        assert_eq!(item["heat"], "1234万热度");
    }
}

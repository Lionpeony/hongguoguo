//! 红果 App 搜索结果解析（纯 Rust 实现，与 src/native/hongguo-app-search.js 对齐）。
#![allow(dead_code)]

use std::collections::HashSet;

use serde_json::{json, Value};

use super::http::{clean_text, SITE_ORIGIN};

const SEARCH_TAB: i64 = 11;

pub fn app_cover(raw: &str) -> String {
    let mut url = raw.trim().to_string();
    if url.starts_with("//") {
        url = format!("https:{}", url);
    }
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return String::new();
    }
    if let Ok(parsed) = tauri::Url::parse(&url) {
        let path = parsed.path();
        let host = parsed.host_str().unwrap_or("");
        if path.to_ascii_lowercase().ends_with(".heic")
            && host.to_ascii_lowercase().ends_with("-reading-sign.fqnovelpic.com")
        {
            let source = path.split("~tplv-").next().unwrap_or(path);
            return format!("https://p3-novel.byteimg.com{}~tplv-shrink:320:0.webp", source);
        }
    }
    let lower = url.to_ascii_lowercase();
    if lower.ends_with(".heic") || lower.contains(".heic?") {
        return String::new();
    }
    url
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    clean_text(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn value_as_string(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

pub fn parse_search_payload(payload: &Value, page: u32) -> Result<Value, String> {
    if !(1..=50).contains(&page) {
        return Err("App 搜索页码需为 1 至 50 的整数".to_string());
    }
    if payload.is_null() || !payload.is_object() {
        return Err("App 搜索返回空响应".to_string());
    }
    let code = payload.get("code").and_then(Value::as_i64).unwrap_or(0);
    if code != 0 {
        return Err("App 搜索返回业务错误".to_string());
    }
    let tabs = payload
        .get("search_tabs")
        .or_else(|| payload.get("data").and_then(|d| d.get("search_tabs")))
        .and_then(Value::as_array)
        .ok_or_else(|| "App 搜索数据结构异常".to_string())?;
    let tab = tabs
        .iter()
        .find(|t| t.get("tab_type").and_then(Value::as_i64) == Some(SEARCH_TAB))
        .ok_or_else(|| "App 搜索暂未返回短剧结果".to_string())?;

    let mut results = Vec::new();
    let mut seen = HashSet::new();
    let rows = tab
        .get("data")
        .and_then(Value::as_array)
        .map(|a| a.as_slice())
        .unwrap_or(&[]);

    for cell in rows {
        let mut cells: Vec<Value> = vec![cell.clone()];
        if let Some(lynx) = cell.get("lynx_data") {
            let parsed = match lynx {
                Value::String(s) => serde_json::from_str::<Value>(s).ok(),
                Value::Object(_) => Some(lynx.clone()),
                _ => None,
            };
            if let Some(arr) = parsed.as_ref().and_then(|p| p.get("cell_data")).and_then(Value::as_array) {
                for sub in arr {
                    cells.push(sub.clone());
                }
            }
        }

        for row in cells {
            let videos: Vec<&Value> = match row.get("video_data") {
                Some(Value::Array(arr)) => arr.iter().collect(),
                Some(v @ Value::Object(_)) => vec![v],
                _ => Vec::new(),
            };
            for video in videos {
                let content_type = video
                    .get("content_type")
                    .or_else(|| row.get("content_type"))
                    .and_then(|v| {
                        v.as_str()
                            .map(str::to_string)
                            .or_else(|| v.as_i64().map(|n| n.to_string()))
                    })
                    .unwrap_or_else(|| "1004".to_string());
                let album = if content_type == "1003" {
                    video.get("album_info")
                } else {
                    None
                };
                let series_id = if content_type == "1003" {
                    value_as_string(
                        album
                            .and_then(|a| a.get("album_id_str"))
                            .or_else(|| album.and_then(|a| a.get("album_id"))),
                    )
                } else {
                    value_as_string(
                        video
                            .get("series_id")
                            .or_else(|| row.get("book_id"))
                            .or_else(|| row.get("search_result_id")),
                    )
                };
                if series_id.is_empty()
                    || series_id.len() > 30
                    || !series_id.bytes().all(|b| b.is_ascii_digit())
                    || seen.contains(&series_id)
                {
                    continue;
                }
                let title_raw = row
                    .get("search_high_light")
                    .and_then(|h| h.get("title"))
                    .and_then(|t| t.get("text"))
                    .or_else(|| video.get("series_name"))
                    .or_else(|| video.get("series_title"))
                    .or_else(|| video.get("title"))
                    .or_else(|| row.get("cell_name"))
                    .or_else(|| album.and_then(|a| a.get("title")))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let title = strip_html_tags(title_raw);
                if title.is_empty() {
                    continue;
                }
                seen.insert(series_id.clone());

                let ep_count = (if content_type == "1003" {
                    album.and_then(|a| a.get("episode_cnt"))
                } else {
                    None
                })
                .or_else(|| video.get("episode_cnt"))
                .or_else(|| video.get("series_episode_info").and_then(|i| i.get("episode_cnt")))
                .or_else(|| video.get("episode_count"))
                .or_else(|| album.and_then(|a| a.get("episode_cnt")))
                .or_else(|| row.get("episode_cnt"))
                .and_then(Value::as_u64)
                .unwrap_or(0);

                // 过滤未上线预约宣传卡（无分集且标题为预约文案）
                if ep_count == 0 && (content_type == "1001" || title.contains("点击预约")) {
                    continue;
                }

                let cover_raw = video
                    .get("cover")
                    .or_else(|| video.get("cover_url"))
                    .or_else(|| video.get("series_cover"))
                    .or_else(|| video.get("series_cover_url"))
                    .or_else(|| video.get("thumb_url"))
                    .or_else(|| album.and_then(|a| a.get("cover")))
                    .and_then(Value::as_str)
                    .unwrap_or("");

                let desc_raw = video
                    .get("video_desc")
                    .or_else(|| video.get("series_intro"))
                    .or_else(|| row.get("series_intro"))
                    .or_else(|| album.and_then(|a| a.get("intro")))
                    .and_then(Value::as_str)
                    .unwrap_or("");

                results.push(json!({
                    "series_id": series_id,
                    "series_title": title,
                    "cover": app_cover(cover_raw),
                    "episode_count": ep_count,
                    "description": strip_html_tags(desc_raw),
                    "content_type": content_type,
                    "source": "hongguo",
                    "url": format!("{}/detail?series_id={}", SITE_ORIGIN, series_id),
                }));
            }
        }
    }

    let has_more = tab.get("has_more").and_then(Value::as_bool).unwrap_or(false) && page < 50;
    Ok(json!({
        "success": true,
        "results": results,
        "page": page,
        "total": 0,
        "totalPages": 0,
        "hasMore": has_more,
        "nextPage": if has_more { json!(page + 1) } else { Value::Null },
        "channel": "app",
        "cursor": {
            "search_id": value_as_string(tab.get("search_id")),
            "passback": value_as_string(tab.get("passback")),
            "next_offset": tab.get("next_offset").and_then(Value::as_i64),
        }
    }))
}

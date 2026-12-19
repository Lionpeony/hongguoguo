//! 红果推荐流频道与剧目解析（纯 Rust 底座）。

use serde_json::{json, Value};

use super::app_search_parse::app_cover;
use super::http::{clean_text, SITE_ORIGIN};

#[allow(dead_code)]
pub fn parse_feed_tabs(payload: &Value) -> Vec<Value> {
    let tabs = payload
        .get("data")
        .and_then(|d| d.get("tab_list").or_else(|| d.get("tabs")))
        .or_else(|| payload.get("tab_list"))
        .and_then(Value::as_array)
        .map(|a| a.as_slice())
        .unwrap_or(&[]);

    tabs.iter()
        .filter_map(|tab| {
            let title = tab
                .get("title")
                .or_else(|| tab.get("name"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())?;
            let tab_type = tab
                .get("tab_type")
                .or_else(|| tab.get("client_tab_type"))
                .and_then(Value::as_i64)
                .unwrap_or(0);
            Some(json!({
                "tab_type": tab_type,
                "title": title,
            }))
        })
        .collect()
}

#[allow(dead_code)]
pub fn parse_feed_items(payload: &Value) -> Vec<Value> {
    let rows = payload
        .get("data")
        .and_then(|d| d.get("cell_list").or_else(|| d.get("list")))
        .or_else(|| payload.get("list"))
        .and_then(Value::as_array)
        .map(|a| a.as_slice())
        .unwrap_or(&[]);

    let mut out = Vec::new();
    for row in rows {
        let video = row.get("video_data").unwrap_or(row);
        let sid = video
            .get("series_id")
            .or_else(|| row.get("series_id"))
            .or_else(|| row.get("book_id"))
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        if sid.len() < 6 || !sid.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let title_raw = video
            .get("series_name")
            .or_else(|| video.get("series_title"))
            .or_else(|| video.get("title"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let title = clean_text(title_raw);
        if title.is_empty() {
            continue;
        }
        let cover_raw = video
            .get("series_cover")
            .or_else(|| video.get("cover"))
            .or_else(|| video.get("cover_url"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let desc_raw = video
            .get("series_intro")
            .or_else(|| video.get("video_desc"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let ep_count = video
            .get("episode_cnt")
            .or_else(|| video.get("episode_count"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        out.push(json!({
            "series_id": sid,
            "series_title": title,
            "cover": app_cover(cover_raw),
            "description": clean_text(desc_raw),
            "episode_count": ep_count,
            "url": format!("{}/detail?series_id={}", SITE_ORIGIN, sid),
        }));
    }
    out
}

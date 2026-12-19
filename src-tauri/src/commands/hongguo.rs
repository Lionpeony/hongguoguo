//! 第三批纯 Rust 原生红果内容命令（分类目录、官网搜索）。

use serde_json::{json, Value};

use crate::hongguo::catalog::{browse_categories, CatalogService};
use crate::hongguo::comments::AppCommentsService;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::details::PublicDetailsService;
use crate::hongguo::http::build_web_client;
use crate::hongguo::search::WebSearchService;

pub struct HongguoState {
    pub catalog: CatalogService,
    pub search: WebSearchService,
    pub details: PublicDetailsService,
    pub comments: AppCommentsService,
    pub danmaku: DanmakuService,
}

impl HongguoState {
    pub fn start() -> Result<Self, String> {
        let client = build_web_client()?;
        Ok(Self {
            catalog: CatalogService::new(client.clone()),
            search: WebSearchService::new(client.clone()),
            details: PublicDetailsService::new(client.clone()),
            comments: AppCommentsService::new(client.clone()),
            danmaku: DanmakuService::new(client),
        })
    }
}

#[tauri::command]
pub fn hg_native_browse_categories() -> Value {
    browse_categories()
}

#[tauri::command]
pub async fn hg_native_browse_list(
    state: tauri::State<'_, HongguoState>,
    options: Option<Value>,
) -> Result<Value, String> {
    let obj = options.as_ref().and_then(Value::as_object);
    let category = obj
        .and_then(|m| m.get("category"))
        .and_then(Value::as_str)
        .unwrap_or("real-drama");
    let genre = obj
        .and_then(|m| m.get("genre"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let page = obj
        .and_then(|m| m.get("page"))
        .and_then(Value::as_u64)
        .map(|n| n as u32)
        .unwrap_or(1);
    let force_refresh = obj
        .and_then(|m| m.get("forceRefresh"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Ok(state
        .catalog
        .browse_category(category, genre, page, force_refresh)
        .await)
}

#[tauri::command]
pub async fn hg_native_search_web(
    state: tauri::State<'_, HongguoState>,
    keyword: String,
    page: Option<u32>,
) -> Result<Value, String> {
    state.search.search(&keyword, page.unwrap_or(1)).await
}

#[tauri::command]
pub async fn hg_native_public_details(
    state: tauri::State<'_, HongguoState>,
    series_id: String,
    vid: Option<String>,
    reviews_limit: Option<usize>,
) -> Result<Value, String> {
    Ok(state
        .details
        .fetch(&series_id, vid.as_deref().unwrap_or(""), reviews_limit.unwrap_or(50))
        .await)
}

#[tauri::command]
pub async fn hg_native_app_comments(
    state: tauri::State<'_, HongguoState>,
    series_id: String,
    vid: String,
    offset: Option<u32>,
    count: Option<u32>,
) -> Result<Value, String> {
    Ok(state
        .comments
        .fetch(&series_id, &vid, offset.unwrap_or(0), count.unwrap_or(20))
        .await)
}

#[tauri::command]
pub async fn hg_native_app_danmaku(
    state: tauri::State<'_, HongguoState>,
    series_id: String,
    vid: String,
    limit: Option<usize>,
) -> Result<Value, String> {
    Ok(state
        .danmaku
        .fetch(&series_id, &vid, limit.unwrap_or(3000))
        .await)
}

#[tauri::command]
pub async fn hg_native_app_danmaku_options(
    state: tauri::State<'_, HongguoState>,
    options: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = options.as_ref().and_then(Value::as_object) else {
        return Ok(json!({
            "success": false,
            "source": "official",
            "series_id": "",
            "episode_id": "",
            "items": [],
            "total": 0,
            "truncated": false,
            "partial": false,
            "error": "弹幕请求无效",
            "notice": "弹幕请求无效",
        }));
    };
    let series_id = obj
        .get("seriesId")
        .and_then(Value::as_str)
        .unwrap_or("");
    let vid = obj.get("vid").and_then(Value::as_str).unwrap_or("");
    let limit = obj
        .get("limit")
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .unwrap_or(3000);
    Ok(state.danmaku.fetch(series_id, vid, limit).await)
}

#[tauri::command]
pub async fn hg_native_episode_comments_options(
    state: tauri::State<'_, HongguoState>,
    options: Option<Value>,
) -> Result<Value, String> {
    const NOTICE: &str = "官网仅提供本集部分评论，暂未提供可用的公开翻页接口；更多评论请到红果短剧 App 查看。";
    let Some(obj) = options.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "error": "评论请求无效" }));
    };
    let series_id = obj.get("seriesId").and_then(Value::as_str).unwrap_or("");
    let episode_id = obj.get("episodeId").and_then(Value::as_str).unwrap_or("");
    let limit = obj
        .get("limit")
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .unwrap_or(30)
        .clamp(1, 30);
    if !obj.get("cursor").map_or(true, Value::is_null) {
        return Ok(json!({
            "success": false,
            "source_limited": true,
            "error": NOTICE
        }));
    }
    let details = state.details.fetch(series_id, episode_id, limit).await;
    if details.get("success").and_then(Value::as_bool) != Some(true) {
        return Ok(details);
    }
    let items: Vec<Value> = details
        .get("episode_reviews")
        .and_then(|r| r.get("items"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|review| {
                    let content = review.get("content").and_then(Value::as_str)?.trim();
                    if content.is_empty() {
                        return None;
                    }
                    let author = review.get("author").and_then(Value::as_str).unwrap_or("");
                    let created = review.get("created_at").and_then(Value::as_u64).unwrap_or(0);
                    let raw_id = format!("{}:{}:{}:{}:{}", series_id, episode_id, author, created, content);
                    let id = crate::hongguo::sign::md5_hex(raw_id.as_bytes());
                    Some(json!({ "id": id, "content": content }))
                })
                .take(limit)
                .collect()
        })
        .unwrap_or_default();
    let total = details
        .get("episode_reviews")
        .and_then(|r| r.get("total"))
        .cloned()
        .unwrap_or(Value::Null);
    Ok(json!({
        "success": true,
        "series_id": series_id,
        "episode_id": episode_id,
        "items": items,
        "next_cursor": Value::Null,
        "has_more": false,
        "total": total,
        "source_limited": true,
        "notice": NOTICE,
    }))
}

#[tauri::command]
pub async fn hg_native_series_producer(
    state: tauri::State<'_, HongguoState>,
    series_id: String,
) -> Result<Value, String> {
    let details = state.details.fetch(&series_id, "", 1).await;
    let producer = details.get("producer").cloned().unwrap_or(Value::Null);
    Ok(json!({ "success": true, "producer": producer }))
}

#[tauri::command]
pub fn hg_native_hongguo_status() -> Value {
    json!({
        "phase": 7,
        "nativeCommands": [
            "browse-categories",
            "hg_native_search_web",
            "hg_native_public_details",
            "hg_native_app_comments",
            "hg_native_app_danmaku",
        ],
    })
}

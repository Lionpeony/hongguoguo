//! 第三批纯 Rust 原生红果内容命令（分类目录、官网搜索）。

use serde_json::{json, Value};

use crate::hongguo::catalog::browse_categories;
use crate::hongguo::comments::AppCommentsService;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::details::PublicDetailsService;
use crate::hongguo::http::build_web_client;
use crate::hongguo::search::WebSearchService;

pub struct HongguoState {
    pub search: WebSearchService,
    pub details: PublicDetailsService,
    pub comments: AppCommentsService,
    pub danmaku: DanmakuService,
}

impl HongguoState {
    pub fn start() -> Result<Self, String> {
        let client = build_web_client()?;
        Ok(Self {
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

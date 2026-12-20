//! 第三批纯 Rust 原生红果内容命令（分类目录、官网搜索）。

use serde_json::{json, Value};

use crate::hongguo::account_client::AccountHttpClient;
use crate::hongguo::app_feed::AppFeedService;
use crate::hongguo::app_playback::{extract_video_model, resolve_playable_streams, AppPlaybackService};
use crate::hongguo::app_search::AppSearchService;
use crate::hongguo::catalog::{browse_categories, CatalogService};
use crate::hongguo::comments::AppCommentsService;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::details::PublicDetailsService;
use crate::hongguo::http::build_web_client;
use crate::hongguo::search::WebSearchService;

pub struct HongguoState {
    pub account_client: AccountHttpClient,
    pub app_feed: AppFeedService,
    pub app_playback: AppPlaybackService,
    pub app_search: AppSearchService,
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
            account_client: AccountHttpClient::new(client.clone()),
            app_feed: AppFeedService::new(client.clone()),
            app_playback: AppPlaybackService::new(client.clone()),
            app_search: AppSearchService::new(client.clone()),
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
        .browse_list(category, genre, page, force_refresh)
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
pub async fn hg_native_search_series(
    state: tauri::State<'_, HongguoState>,
    keyword: String,
    options: Option<Value>,
) -> Result<Value, String> {
    let page = options
        .as_ref()
        .and_then(|o| o.get("page"))
        .and_then(Value::as_u64)
        .map(|n| n as u32)
        .unwrap_or(1)
        .clamp(1, 50);
    let source = options
        .as_ref()
        .and_then(|o| o.get("source"))
        .and_then(Value::as_str)
        .unwrap_or("hongguo");
    if source == "hongguo" {
        if let Ok(app_res) = state.app_search.search(&keyword, page).await {
            return Ok(app_res);
        }
    }
    match state.search.search(&keyword, page).await {
        Ok(res) => Ok(res),
        Err(err) => Ok(json!({ "success": false, "error": err })),
    }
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
pub async fn hg_native_pc_comments(
    state: tauri::State<'_, HongguoState>,
    options: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = options.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "error": "评论请求无效" }));
    };
    let series_id = obj.get("seriesId").and_then(Value::as_str).unwrap_or("").trim();
    let group_id = obj.get("groupId").and_then(Value::as_str).unwrap_or("").trim();
    let scope = match obj.get("scope").and_then(Value::as_str) {
        Some("episode") => "episode",
        Some("series") => "series",
        _ => return Ok(json!({ "success": false, "error": "评论请求范围无效" })),
    };
    let offset = obj.get("offset").and_then(Value::as_u64).unwrap_or(0).min(100_000) as u32;
    let count = obj.get("count").and_then(Value::as_u64).unwrap_or(20).clamp(1, 30) as u32;

    if scope == "episode"
        && (6..=30).contains(&group_id.len())
        && group_id.bytes().all(|b| b.is_ascii_digit())
    {
        let app_res = state.comments.fetch(series_id, group_id, offset, count).await;
        if app_res.get("success").and_then(Value::as_bool) == Some(true) {
            return Ok(app_res);
        }
    }

    let client = crate::hongguo::http::build_web_client()?;
    let resp = client
        .get(format!("{}/api/pc/comments", crate::hongguo::http::SITE_ORIGIN))
        .query(&[
            ("series_id", series_id),
            ("group_id", group_id),
            ("scope", scope),
            ("offset", &offset.to_string()),
            ("count", &count.to_string()),
        ])
        .header("Referer", format!("{}/", crate::hongguo::http::SITE_ORIGIN))
        .send()
        .await;
    let Ok(r) = resp else {
        return Ok(json!({
            "success": false,
            "code": "PC_COMMENTS_FAILED",
            "error": "评论加载失败，请重试"
        }));
    };
    let Ok(body) = r.json::<Value>().await else {
        return Ok(json!({
            "success": false,
            "code": "PC_COMMENTS_FAILED",
            "error": "评论加载失败，请重试"
        }));
    };
    if body.get("isSuccess").and_then(Value::as_bool) != Some(true) {
        return Ok(json!({
            "success": false,
            "code": "PC_COMMENTS_UNAVAILABLE",
            "error": "评论暂时无法加载"
        }));
    }
    let data = body.get("data").unwrap_or(&Value::Null);
    let items: Vec<Value> = data
        .get("items")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|row| {
                    let content = row.get("content").and_then(Value::as_str)?.trim();
                    let id = row
                        .get("id")
                        .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
                        .unwrap_or_default();
                    if id.is_empty() || content.is_empty() {
                        return None;
                    }
                    let author = row
                        .get("user_name")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("红果用户");
                    let avatar = row
                        .get("user_avatar")
                        .and_then(Value::as_str)
                        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                        .unwrap_or("");
                    let created_at = row
                        .get("create_time")
                        .and_then(Value::as_u64)
                        .filter(|&s| s > 0)
                        .map(|s| if s < 1_000_000_000_000 { s * 1000 } else { s });
                    Some(json!({
                        "id": id,
                        "content": content,
                        "author": author,
                        "avatar": avatar,
                        "createdAt": created_at,
                        "likes": row.get("digg_count").and_then(Value::as_u64).unwrap_or(0),
                        "replies": row.get("reply_count").and_then(Value::as_u64).unwrap_or(0),
                        "rating": row.get("rating").cloned().unwrap_or(Value::Null),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(json!({
        "success": true,
        "series_id": series_id,
        "group_id": group_id,
        "scope": scope,
        "total": data.get("total_count").and_then(Value::as_u64).unwrap_or(0),
        "has_more": data.get("has_more").and_then(Value::as_bool).unwrap_or(false),
        "next_offset": data.get("next_offset").cloned().unwrap_or(Value::Null),
        "items": items,
    }))
}

#[tauri::command]
pub async fn hg_native_search_series_more(
    state: tauri::State<'_, HongguoState>,
    keyword: String,
    options: Option<Value>,
) -> Result<Value, String> {
    let channel = options
        .as_ref()
        .and_then(|o| o.get("channel"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let cursor = options
        .as_ref()
        .and_then(|o| o.get("cursor"))
        .cloned()
        .unwrap_or(Value::Null);
    let page_opt = options
        .as_ref()
        .and_then(|o| o.get("page"))
        .and_then(Value::as_u64);
    let Some(page_u64) = page_opt.filter(|&p| (2..=50).contains(&p)) else {
        return Ok(json!({
            "success": false,
            "results": [],
            "error": "加载更多页码必须是 2 至 50 的整数",
            "channel": channel,
            "cursor": cursor,
        }));
    };
    let page = page_u64 as u32;
    let source = options
        .as_ref()
        .and_then(|o| o.get("source"))
        .and_then(Value::as_str)
        .unwrap_or("hongguo");
    if source == "hongguo" && channel != "web" {
        if let Ok(app_res) = state.app_search.search(&keyword, page).await {
            return Ok(app_res);
        }
    }
    match state.search.search(&keyword, page).await {
        Ok(res) => Ok(res),
        Err(err) => Ok(json!({
            "success": false,
            "results": [],
            "error": err,
            "channel": channel,
            "cursor": cursor,
        })),
    }
}

#[tauri::command]
pub async fn hg_native_get_new_releases(
    state: tauri::State<'_, HongguoState>,
    options: Option<Value>,
) -> Result<Value, String> {
    let force_refresh = options
        .as_ref()
        .and_then(|o| o.get("forceRefresh"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let pages = options
        .as_ref()
        .and_then(|o| o.get("pages"))
        .and_then(Value::as_u64)
        .map(|n| n as u32)
        .unwrap_or(2)
        .clamp(1, 4);
    Ok(state.app_feed.list_new_releases(pages, !force_refresh).await)
}

#[tauri::command]
pub async fn hg_native_recommend_feed(
    state: tauri::State<'_, HongguoState>,
    native_state: tauri::State<'_, crate::commands::core::NativeState>,
    options: Option<Value>,
) -> Result<Value, String> {
    let reset = options
        .as_ref()
        .and_then(|o| o.get("reset"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let count = options
        .as_ref()
        .and_then(|o| o.get("count"))
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .unwrap_or(12)
        .clamp(1, 30);
    let tab_type = options
        .as_ref()
        .and_then(|o| o.get("tabType"))
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        });
    let state_path = native_state
        .paths
        .playback_file
        .parent()
        .map(|p| p.join("recommend-state.json"))
        .unwrap_or_else(|| std::path::PathBuf::from("recommend-state.json"));
    Ok(state
        .app_feed
        .recommend_feed(count, tab_type.as_deref(), reset, &state_path)
        .await)
}

#[tauri::command]
pub async fn hg_native_find_series_sequels(
    state: tauri::State<'_, HongguoState>,
    native_state: tauri::State<'_, crate::commands::core::NativeState>,
    series_id: String,
    options: Option<Value>,
) -> Result<Value, String> {
    let sid = series_id.trim();
    let local_only = options
        .as_ref()
        .and_then(|o| o.get("localOnly"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !local_only && !sid.is_empty() && sid.len() <= 30 && sid.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(bundle) = state.app_feed.fetch_related_bundle(sid).await {
            if let Some(seasons) = bundle.get("seasons").and_then(Value::as_array) {
                return Ok(json!({
                    "success": true,
                    "officialRelated": true,
                    "results": seasons,
                    "candidates": seasons,
                    "sameIpWorks": bundle.get("sameIpWorks").cloned().unwrap_or_else(|| json!([])),
                }));
            }
        }
    }
    let path = native_state.paths.user_data.join("data.series.json");
    let raw = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let list = raw
        .as_ref()
        .and_then(|v| v.as_array().or_else(|| v.get("series").and_then(Value::as_array)));
    let has_entry = list
        .map(|arr| {
            arr.iter().any(|s| {
                s.get("series_id")
                    .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string())))
                    .as_deref()
                    == Some(sid)
            })
        })
        .unwrap_or(false);
    if !has_entry {
        return Ok(json!({
            "success": false,
            "results": [],
            "error": "未找到该剧档案，请先打开剧集详情。",
        }));
    }
    Ok(json!({
        "success": true,
        "officialRelated": false,
        "results": [],
        "candidates": [],
        "sameIpWorks": [],
    }))
}

fn extract_series_id_from_input(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.len() <= 30 && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return trimmed.to_string();
    }
    if let Some(idx) = trimmed.find("series_id=") {
        let rest = &trimmed[idx + "series_id=".len()..];
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() && digits.len() <= 30 {
            return digits;
        }
    }
    let mut best = String::new();
    let mut cur = String::new();
    for ch in trimmed.chars() {
        if ch.is_ascii_digit() {
            cur.push(ch);
        } else {
            if cur.len() > best.len() && cur.len() <= 30 {
                best = cur.clone();
            }
            cur.clear();
        }
    }
    if cur.len() > best.len() && cur.len() <= 30 {
        best = cur;
    }
    if best.len() >= 10 {
        best
    } else {
        String::new()
    }
}

fn upsert_series_registry(user_data: &std::path::Path, detail: &Value) {
    let Some(sid) = detail
        .get("series_id")
        .or_else(|| detail.get("data").and_then(|d| d.get("series_id")))
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .filter(|s| !s.is_empty())
    else {
        return;
    };
    let info = detail.get("data").unwrap_or(detail);
    let path = user_data.join("data.series.json");
    let raw = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let (is_obj, mut root) = match raw {
        Some(v) if v.is_object() => (true, v),
        Some(v) if v.is_array() => (false, v),
        _ => (false, json!([])),
    };
    let arr_opt = if is_obj {
        root.get_mut("series").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else { return };
    if let Some(existing) = arr.iter_mut().find(|item| {
        item.get("series_id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .as_deref()
            == Some(sid.as_str())
    }) {
        if let Some(obj) = existing.as_object_mut() {
            for key in ["series_title", "cover", "description", "episodes", "total"] {
                if let Some(val) = info.get(key) {
                    obj.insert(key.to_string(), val.clone());
                }
            }
            obj.insert("dismissed".to_string(), json!(false));
        }
    } else {
        let mut entry = info.clone();
        if let Some(obj) = entry.as_object_mut() {
            obj.entry("series_id").or_insert_with(|| json!(sid));
            obj.entry("dismissed").or_insert_with(|| json!(false));
        }
        arr.push(entry);
    }
    let tmp = path.with_extension("json.tmp");
    if let Ok(text) = serde_json::to_string_pretty(&root) {
        if std::fs::write(&tmp, text.as_bytes()).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

#[tauri::command]
pub async fn hg_native_hongguo_resolve(
    state: tauri::State<'_, HongguoState>,
    native_state: tauri::State<'_, crate::commands::core::NativeState>,
    input: Value,
) -> Result<Value, String> {
    let raw = match &input {
        Value::String(s) => s.clone(),
        Value::Object(m) => m
            .get("url")
            .or_else(|| m.get("seriesId"))
            .or_else(|| m.get("series_id"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    };
    let sid = extract_series_id_from_input(&raw);
    if sid.is_empty() {
        return Ok(json!({ "success": false, "error": "无法识别红果短剧链接或剧集 ID" }));
    }
    let detail = state.details.fetch(&sid, "", 20).await;
    if detail.get("success").and_then(Value::as_bool) != Some(true) {
        return Ok(json!({
            "success": false,
            "error": detail.get("error").and_then(Value::as_str).unwrap_or("解析红果短剧失败"),
        }));
    }
    upsert_series_registry(&native_state.paths.user_data, &detail);
    Ok(json!({ "success": true, "data": detail }))
}

#[tauri::command]
pub async fn hg_native_search_resolve(
    state: tauri::State<'_, HongguoState>,
    native_state: tauri::State<'_, crate::commands::core::NativeState>,
    series_id: String,
    _options: Option<Value>,
) -> Result<Value, String> {
    let sid = extract_series_id_from_input(&series_id);
    if sid.is_empty() {
        return Ok(json!({ "success": false, "error": "剧集 ID 无效" }));
    }
    let detail = state.details.fetch(&sid, "", 20).await;
    if detail.get("success").and_then(Value::as_bool) != Some(true) {
        return Ok(json!({
            "success": false,
            "error": detail.get("error").and_then(Value::as_str).unwrap_or("获取剧集详情失败"),
        }));
    }
    upsert_series_registry(&native_state.paths.user_data, &detail);
    Ok(json!({ "success": true, "data": detail }))
}

#[tauri::command]
pub async fn hg_native_prepare_online_play(
    app: tauri::AppHandle,
    state: tauri::State<'_, HongguoState>,
    native_state: tauri::State<'_, crate::commands::core::NativeState>,
    media_state: tauri::State<'_, crate::commands::media::MediaState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    use tauri::Emitter;
    use crate::media_proxy::MediaTarget;

    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "error": "播放请求参数无效" }));
    };
    let vid = obj
        .get("vid")
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    if vid.is_empty() {
        return Ok(json!({ "success": false, "error": "缺少视频 vid" }));
    }
    let series_id = obj
        .get("seriesId")
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    let vid_index = obj
        .get("vidIndex")
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
        .unwrap_or(0);
    let content_type = obj
        .get("contentType")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("short_drama");
    let force = obj.get("force").and_then(Value::as_bool).unwrap_or(false);
    let quality = obj.get("quality").and_then(Value::as_str).unwrap_or("auto");
    let prefer_h264 = quality == "compat";
    let request_id = obj.get("requestId").cloned().unwrap_or(Value::Null);

    // 1. 优先命中本地 compat-cache 或已完成下载任务（非强制刷新时）
    if !force && !series_id.is_empty() && vid_index > 0 {
        let stem = crate::commands::status::compat_series_stem(&series_id);
        let compat_path = native_state
            .paths
            .user_data
            .join("compat-cache")
            .join(format!("{}_{:03}.mp4", stem, vid_index));
        if compat_path.is_file() {
            let proxy_url = media_state
                .proxy
                .register(MediaTarget::LocalFile {
                    path: compat_path,
                    content_type: "video/mp4".to_string(),
                })
                .await;
            return Ok(json!({
                "success": true,
                "url": proxy_url,
                "cached": true,
                "streaming": false,
                "extension": "mp4",
                "codec": "h264",
                "requestId": request_id,
            }));
        }
        let tasks_path = native_state.paths.user_data.join("data.tasks.json");
        if let Ok(raw) = std::fs::read_to_string(&tasks_path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                let arr = val
                    .as_array()
                    .or_else(|| val.get("tasks").and_then(Value::as_array));
                if let Some(items) = arr {
                    for t in items {
                        if t.get("status").and_then(Value::as_str) != Some("completed") {
                            continue;
                        }
                        let info = t.get("hongguoInfo");
                        let t_sid = info
                            .and_then(|i| i.get("series_id"))
                            .and_then(|v| {
                                v.as_str()
                                    .map(str::to_string)
                                    .or_else(|| v.as_u64().map(|n| n.to_string()))
                            })
                            .unwrap_or_default();
                        let t_idx = info
                            .and_then(|i| i.get("vid_index"))
                            .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
                            .unwrap_or(0);
                        if t_sid == series_id && t_idx == vid_index {
                            if let Some(sp) = t.get("savePath").and_then(Value::as_str) {
                                let p = std::path::PathBuf::from(sp);
                                if p.is_file() {
                                    let proxy_url = media_state
                                        .proxy
                                        .register(MediaTarget::LocalFile {
                                            path: p,
                                            content_type: "video/mp4".to_string(),
                                        })
                                        .await;
                                    return Ok(json!({
                                        "success": true,
                                        "url": proxy_url,
                                        "cached": true,
                                        "streaming": false,
                                        "extension": "mp4",
                                        "requestId": request_id,
                                    }));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. 在线调用纯 Rust AppPlaybackService 解析 video_model 并经 NativeMediaProxy 转发
    let _ = app.emit(
        "online-play-progress",
        json!({ "requestId": request_id, "stage": "resolve", "percent": 20 }),
    );
    let raw = match state
        .app_playback
        .fetch_multi_video_model(&vid, content_type)
        .await
    {
        Ok(v) => v,
        Err(err) => return Ok(json!({ "success": false, "error": err, "requestId": request_id })),
    };
    let model = match extract_video_model(&raw, content_type, &vid) {
        Ok(m) => m,
        Err(err) => return Ok(json!({ "success": false, "error": err, "requestId": request_id })),
    };
    let resolved = match resolve_playable_streams(&model, &vid, prefer_h264) {
        Ok(r) => r,
        Err(err) => return Ok(json!({ "success": false, "error": err, "requestId": request_id })),
    };
    let remote_url = resolved
        .get("url")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if remote_url.is_empty() {
        return Ok(json!({ "success": false, "error": "未获取到有效播放地址", "requestId": request_id }));
    }
    let proxy_url = media_state
        .proxy
        .register(MediaTarget::Remote {
            url: remote_url,
            headers: vec![(
                "User-Agent".to_string(),
                "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN)".to_string(),
            )],
        })
        .await;
    let _ = app.emit(
        "online-play-progress",
        json!({ "requestId": request_id, "stage": "ready", "percent": 100 }),
    );
    Ok(json!({
        "success": true,
        "url": proxy_url,
        "cached": false,
        "streaming": true,
        "extension": "mp4",
        "codec": resolved.get("codec").cloned().unwrap_or(json!("")),
        "quality": resolved.get("quality").cloned().unwrap_or(json!("")),
        "encrypted": resolved.get("encrypted").cloned().unwrap_or(json!(false)),
        "requestId": request_id,
    }))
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

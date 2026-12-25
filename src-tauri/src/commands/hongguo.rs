//! 第三批纯 Rust 原生红果内容命令（分类目录、官网搜索）。

use serde_json::{json, Value};

use crate::hongguo::app_catalog::AppCatalogService;
use crate::hongguo::app_feed::AppFeedService;
use crate::hongguo::app_playback::AppPlaybackService;
use crate::hongguo::app_search::AppSearchService;
use crate::hongguo::catalog::{browse_categories, CatalogService};
use crate::hongguo::comments::AppCommentsService;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::details::PublicDetailsService;
use crate::hongguo::http::build_web_client;
use crate::hongguo::search::WebSearchService;

pub struct HongguoState {
    pub app_catalog: AppCatalogService,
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
            app_catalog: AppCatalogService::new(),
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

#[tauri::command(async)]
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
    let channel = obj
        .and_then(|m| m.get("catalogChannel"))
        .and_then(Value::as_str)
        .unwrap_or("app");
    let scope = obj
        .and_then(|m| m.get("catalogScope"))
        .and_then(Value::as_str)
        .unwrap_or("default");
    if channel == "web" {
        return Ok(state
            .catalog
            .browse_list(category, genre, page, force_refresh)
            .await);
    }
    if channel != "app" {
        return Ok(json!({ "success": false, "error": "不支持的红果目录线路" }));
    }
    Ok(state
        .app_catalog
        .browse_list(&state.app_feed, category, genre, page, force_refresh, scope)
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
    let mut app_err: Option<String> = None;
    if source == "hongguo" {
        match state.app_search.search(&keyword, page).await {
            Ok(app_res) => {
                if app_res
                    .get("results")
                    .and_then(Value::as_array)
                    .map_or(false, |arr| !arr.is_empty())
                {
                    return Ok(app_res);
                }
                app_err = Some("App 搜索返回为空".to_string());
            }
            Err(err) => {
                app_err = Some(err);
            }
        }
    }
    match state.search.search(&keyword, page).await {
        Ok(res) => Ok(res),
        Err(err) => {
            let msg = match app_err {
                Some(ae) if !ae.is_empty() => format!("{}（App 搜索：{}）", err, ae),
                _ => err,
            };
            Ok(json!({ "success": false, "error": msg }))
        }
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

pub(crate) fn upsert_series_registry(user_data: &std::path::Path, detail: &Value) {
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
    options: Option<Value>,
) -> Result<Value, String> {
    let _ = &options;
    let sid = extract_series_id_from_input(&series_id);
    if sid.is_empty() {
        return Ok(json!({ "success": false, "error": "剧集 ID 无效" }));
    }
    let mut detail = state.details.fetch(&sid, "", 20).await;
    if detail.get("success").and_then(Value::as_bool) != Some(true) {
        return Ok(json!({
            "success": false,
            "error": detail.get("error").and_then(Value::as_str).unwrap_or("获取剧集详情失败"),
        }));
    }
    // App 详情分集（数字 vid）优先；失败或超时回退公开详情的 build_episode_list
    let app_list = tokio::time::timeout(
        std::time::Duration::from_millis(9000),
        state.app_playback.fetch_app_episode_list(&sid, None),
    )
    .await
    .ok()
    .and_then(|result| result.ok());
    let list = match app_list {
        Some(list) => Some(list),
        None => {
            let need_list = detail
                .get("episodes")
                .and_then(Value::as_array)
                .map_or(true, |a| a.is_empty());
            if need_list {
                Some(crate::commands::account::build_episode_list(&detail))
            } else {
                None
            }
        }
    };
    if let Some(list) = list {
        if let Some(obj) = detail.as_object_mut() {
            let from_app = list.get("source").and_then(Value::as_str) == Some("app");
            if let Some(eps) = list.get("episodes") {
                obj.insert("episodes".to_string(), eps.clone());
            }
            if from_app {
                if let Some(total) = list.get("total") {
                    obj.insert("total".to_string(), total.clone());
                }
                if let Some(ct) = list
                    .get("content_type")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    obj.insert("content_type".to_string(), json!(ct));
                }
                for key in ["series_title", "cover", "description"] {
                    let empty = obj
                        .get(key)
                        .and_then(Value::as_str)
                        .map_or(true, |s| s.trim().is_empty());
                    if empty {
                        if let Some(value) = list
                            .get(key)
                            .and_then(Value::as_str)
                            .filter(|s| !s.trim().is_empty())
                        {
                            obj.insert(key.to_string(), json!(value));
                        }
                    }
                }
                for key in ["like_count", "favorite_count"] {
                    let empty = obj.get(key).map_or(true, |v| v.as_f64().unwrap_or(0.0) <= 0.0);
                    if empty && list.get(key).and_then(Value::as_f64).unwrap_or(0.0) > 0.0 {
                        if let Some(value) = list.get(key) {
                            obj.insert(key.to_string(), value.clone());
                        }
                    }
                }
                obj.insert("episode_source".to_string(), json!("app"));
            }
        }
    }
    upsert_series_registry(&native_state.paths.user_data, &detail);
    Ok(json!({ "success": true, "data": detail }))
}

const ONLINE_MAX_BYTES: u64 = 300 * 1024 * 1024;
pub(crate) const ONLINE_UA: &str = "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)";

fn online_cancels(
) -> &'static std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>> {
    static MAP: std::sync::OnceLock<
        std::sync::Mutex<
            std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
        >,
    > = std::sync::OnceLock::new();
    MAP.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

pub(crate) fn cancel_online_request(request_id: &str) {
    let flag = online_cancels()
        .lock()
        .ok()
        .and_then(|m| m.get(request_id).cloned());
    if let Some(flag) = flag {
        flag.store(true, std::sync::atomic::Ordering::SeqCst);
    }
}

fn sanitize_cache_token(raw: &str) -> String {
    let s: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if s.is_empty() {
        "unknown".to_string()
    } else {
        s.chars().take(48).collect()
    }
}

fn online_host_allowed(url: &reqwest::Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    ["qznovelvod.com", "fqnovelvod.com", "douyinvod.com"]
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{}", suffix)))
}

fn parse_content_range_total(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() < 7 || !bytes[..6].eq_ignore_ascii_case(b"bytes ") {
        return None;
    }
    let rest = trimmed[6..].trim_start();
    let (range, total) = rest.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    if start.is_empty()
        || end.is_empty()
        || total.is_empty()
        || !start.bytes().all(|b| b.is_ascii_digit())
        || !end.bytes().all(|b| b.is_ascii_digit())
        || !total.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    total.parse::<u64>().ok()
}

fn file_has_mp4_header(path: &std::path::Path) -> bool {
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut head = [0u8; 64];
    let n = std::io::Read::read(&mut file, &mut head).unwrap_or(0);
    let slice = &head[..n];
    slice.windows(4).any(|w| w == b"ftyp" || w == b"moov" || w == b"mdat")
}

fn online_get(client: &reqwest::Client, url: &str) -> reqwest::RequestBuilder {
    client
        .get(url)
        .header("User-Agent", ONLINE_UA)
        .header("Accept", "*/*")
        .header("Accept-Encoding", "identity")
}

struct OnlineCtx<'a> {
    app: &'a tauri::AppHandle,
    vid: &'a str,
    series_id: &'a str,
    vid_index: u64,
    request_id: &'a Value,
}

fn emit_online_progress(
    ctx: &OnlineCtx,
    received: u64,
    total: u64,
    phase: &str,
    notice: Option<&str>,
) {
    use tauri::Emitter;
    let percent = if total > 0 {
        ((received.min(total) as u128 * 100) / total as u128) as u64
    } else {
        0
    };
    let mut payload = json!({
        "vid": ctx.vid,
        "seriesId": ctx.series_id,
        "vidIndex": ctx.vid_index,
        "requestId": ctx.request_id,
        "received": received,
        "total": total,
        "percent": percent,
        "phase": phase,
    });
    if let Some(n) = notice {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("notice".to_string(), json!(n));
        }
    }
    let _ = ctx.app.emit("online-play-progress", payload);
}

pub(crate) async fn prepare_streaming_encrypted(
    client: &reqwest::Client,
    url: &str,
    key: &[u8; 16],
) -> Option<crate::hongguo::mp4_decrypt::StreamingMp4Decryptor> {
    use crate::hongguo::mp4_decrypt::{create_streaming_mp4_decryptor, StreamingCreate};
    const INIT_BYTES: u64 = 256 * 1024;
    const MAX_HEADER_BYTES: u64 = 8 * 1024 * 1024;
    let resp = online_get(client, url)
        .header("Range", format!("bytes=0-{}", INIT_BYTES - 1))
        .send()
        .await
        .ok()?;
    if resp.status().as_u16() != 206 {
        return None;
    }
    let cr = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let total = parse_content_range_total(&cr)?;
    if total == 0 || total > ONLINE_MAX_BYTES {
        return None;
    }
    let mut header_buf = resp.bytes().await.ok()?.to_vec();
    match create_streaming_mp4_decryptor(&header_buf, total, key) {
        StreamingCreate::Available(ctx) => Some(ctx),
        StreamingCreate::NeedBytes(need) => {
            if need as u64 > MAX_HEADER_BYTES {
                return None;
            }
            let start = header_buf.len() as u64;
            if start >= need as u64 {
                return None;
            }
            let resp2 = online_get(client, url)
                .header("Range", format!("bytes={}-{}", start, need as u64 - 1))
                .send()
                .await
                .ok()?;
            if resp2.status().as_u16() != 206 {
                return None;
            }
            let more = resp2.bytes().await.ok()?;
            header_buf.extend_from_slice(&more);
            match create_streaming_mp4_decryptor(&header_buf, total, key) {
                StreamingCreate::Available(ctx) => Some(ctx),
                _ => None,
            }
        }
        StreamingCreate::Fallback => None,
    }
}

async fn download_and_decrypt_online(
    ctx: &OnlineCtx<'_>,
    client: &reqwest::Client,
    url: &str,
    key: &[u8; 16],
    cache_path: &std::path::Path,
    cancel: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<u64, String> {
    use futures_util::StreamExt;
    use std::sync::atomic::Ordering;
    if cancel.load(Ordering::SeqCst) {
        return Err("已取消播放".to_string());
    }
    let resp = online_get(client, url).send().await.map_err(|err| {
        if err.is_timeout() {
            "片源请求超时，请重试".to_string()
        } else {
            "片源请求失败，请重试".to_string()
        }
    })?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!(
            "片源请求失败（HTTP {}），请重新获取片源",
            status.as_u16()
        ));
    }
    if !online_host_allowed(&resp.url()) {
        return Err("片源跳转地址非受支持的红果 CDN 域名".to_string());
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if content_type.contains("text/html") || content_type.contains("application/json") {
        return Err("片源返回了错误页面，请重新获取片源".to_string());
    }
    let total = resp.content_length().unwrap_or(0);
    if total > ONLINE_MAX_BYTES {
        return Err("本集过大，请下载后播放".to_string());
    }
    if let Some(parent) = cache_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("无法创建缓存目录：{}", e))?;
    }
    let part_path = cache_path.with_extension("mp4.part");
    let _ = tokio::fs::remove_file(&part_path).await;
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("无法创建临时文件：{}", e))?;
    let mut stream = resp.bytes_stream();
    let mut received: u64 = 0;
    let mut last_emit = std::time::Instant::now() - std::time::Duration::from_secs(1);
    loop {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("已取消播放".to_string());
        }
        let next = tokio::select! {
            biased;
            _ = tokio::time::sleep(std::time::Duration::from_millis(200)) => continue,
            next = stream.next() => next,
        };
        let Some(chunk) = next else { break };
        let bytes = match chunk {
            Ok(b) => b,
            Err(_) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err("视频下载不完整，请重试".to_string());
            }
        };
        if bytes.is_empty() {
            continue;
        }
        received += bytes.len() as u64;
        if received > ONLINE_MAX_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("本集过大，请下载后播放".to_string());
        }
        if tokio::io::AsyncWriteExt::write_all(&mut file, &bytes)
            .await
            .is_err()
        {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("写入缓存文件失败，请检查磁盘空间".to_string());
        }
        if last_emit.elapsed() >= std::time::Duration::from_millis(150) {
            last_emit = std::time::Instant::now();
            emit_online_progress(ctx, received, total, "downloading", None);
        }
    }
    let _ = tokio::io::AsyncWriteExt::flush(&mut file).await;
    drop(file);
    if received == 0 || (total > 0 && received != total) {
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err("视频下载不完整，请重试".to_string());
    }
    if cancel.load(Ordering::SeqCst) {
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err("已取消播放".to_string());
    }
    emit_online_progress(ctx, received, total.max(received), "decrypting", None);
    let key_copy = *key;
    let part_for_task = part_path.clone();
    let dec_part = cache_path.with_extension("mp4.dec.part");
    let _ = tokio::fs::remove_file(&dec_part).await;
    let dec_for_task = dec_part.clone();
    let dec_result = tokio::task::spawn_blocking(move || -> Result<u64, String> {
        crate::hongguo::mp4_decrypt::decrypt_mp4_file(&part_for_task, &dec_for_task, &key_copy)
    })
    .await;
    let _ = tokio::fs::remove_file(&part_path).await;
    let decrypted_len = match dec_result {
        Ok(Ok(len)) => len,
        Ok(Err(e)) => {
            let _ = tokio::fs::remove_file(&dec_part).await;
            return Err(format!("视频解密失败：{}", e));
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&dec_part).await;
            return Err(format!("视频解密任务异常：{}", e));
        }
    };
    if decrypted_len > ONLINE_MAX_BYTES {
        let _ = tokio::fs::remove_file(&dec_part).await;
        return Err("本集过大，请下载后播放".to_string());
    }
    if cancel.load(Ordering::SeqCst) {
        let _ = tokio::fs::remove_file(&dec_part).await;
        return Err("已取消播放".to_string());
    }
    tokio::fs::rename(&dec_part, cache_path)
        .await
        .map_err(|e| {
            let _ = std::fs::remove_file(&dec_part);
            format!("保存缓存文件失败：{}", e)
        })?;
    emit_online_progress(
        ctx,
        decrypted_len,
        decrypted_len,
        "ready",
        None,
    );
    Ok(decrypted_len)
}

#[tauri::command]
pub async fn hg_native_prepare_online_play(
    app: tauri::AppHandle,
    state: tauri::State<'_, HongguoState>,
    native_state: tauri::State<'_, crate::commands::core::NativeState>,
    media_state: tauri::State<'_, crate::commands::media::MediaState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    use crate::media_proxy::MediaTarget;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use tauri::Emitter;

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
    let prefetch = obj.get("prefetch").and_then(Value::as_bool).unwrap_or(false);
    let allow_lower_quality = obj
        .get("allowLowerQuality")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let quality = obj.get("quality").and_then(Value::as_str).unwrap_or("auto");
    let prefer_h264 = quality == "compat";
    let request_id = obj.get("requestId").cloned().unwrap_or(Value::Null);

    // 前端分集来自公开详情时 vid 是 Web 的 v1_...，App 取源只认数字分集 vid
    let vid = if crate::text_export::is_hongguo_id(&vid) || series_id.is_empty() || vid_index == 0 {
        vid
    } else {
        match state
            .app_playback
            .resolve_app_vid_by_index(&series_id, vid_index)
            .await
        {
            Ok(resolved) => resolved,
            Err(err) => {
                return Ok(json!({
                    "success": false,
                    "error": format!("分集编号解析失败：{}", err),
                    "requestId": request_id,
                }))
            }
        }
    };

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

    let request_id_key = match &request_id {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    };
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(key) = &request_id_key {
        online_cancels()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key.clone(), cancel.clone());
    }

    let cache_name = format!(
        "{}_{}.mp4",
        sanitize_cache_token(&vid),
        sanitize_cache_token(if quality.trim().is_empty() {
            "auto"
        } else {
            quality
        })
    );
    let cache_path = native_state
        .paths
        .user_data
        .join("online-cache")
        .join(cache_name);

    let outcome: Result<Value, String> = async {
        // 2. 在线调用纯 Rust AppPlaybackService 解析 video_model
        let _ = app.emit(
            "online-play-progress",
            json!({
                "requestId": request_id.clone(),
                "vid": vid.clone(),
                "seriesId": series_id.clone(),
                "vidIndex": vid_index,
                "stage": "resolve",
                "phase": "resolving",
                "percent": 20,
            }),
        );
        let resolved = match state
            .app_playback
            .resolve_play_streams(
                &vid,
                content_type,
                prefer_h264,
                Some(quality),
                allow_lower_quality,
            )
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return Ok(json!({ "success": false, "error": err, "requestId": request_id.clone() }))
            }
        };

        // 本地已缓存过“整集下载后解密”的片源：直接复用，跳过网络
        if !force && cache_path.is_file() && file_has_mp4_header(&cache_path) {
            if let Ok(meta) = std::fs::metadata(&cache_path) {
                if meta.len() > 1024 {
                    let proxy_url = media_state
                        .proxy
                        .register(MediaTarget::LocalFile {
                            path: cache_path.clone(),
                            content_type: "video/mp4".to_string(),
                        })
                        .await;
                    let _ = app.emit(
                        "online-play-progress",
                        json!({
                            "requestId": request_id.clone(),
                            "vid": vid.clone(),
                            "seriesId": series_id.clone(),
                            "vidIndex": vid_index,
                            "stage": "ready",
                            "phase": "ready",
                            "percent": 100,
                        }),
                    );
                    return Ok(json!({
                        "success": true,
                        "url": proxy_url,
                        "cached": true,
                        "streaming": false,
                        "extension": "mp4",
                        "size": meta.len(),
                        "requestId": request_id.clone(),
                    }));
                }
            }
        }

        let client = match reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(std::time::Duration::from_secs(12))
            .read_timeout(std::time::Duration::from_secs(60))
            .redirect(reqwest::redirect::Policy::limited(4))
            .build()
        {
            Ok(c) => c,
            Err(err) => {
                return Ok(json!({
                    "success": false,
                    "error": format!("创建网络客户端失败：{}", err),
                    "requestId": request_id.clone(),
                }))
            }
        };
        let media_headers = vec![
            ("User-Agent".to_string(), ONLINE_UA.to_string()),
            ("Accept".to_string(), "*/*".to_string()),
            ("Accept-Encoding".to_string(), "identity".to_string()),
        ];
        let variants: Vec<Value> = resolved
            .get("variants")
            .and_then(Value::as_array)
            .cloned()
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| vec![resolved.clone()]);
        let progress_ctx = OnlineCtx {
            app: &app,
            vid: &vid,
            series_id: &series_id,
            vid_index,
            request_id: &request_id,
        };
        let mut last_error = String::new();
        for variant in variants {
            if cancel.load(Ordering::SeqCst) {
                return Ok(json!({
                    "success": false,
                    "error": "已取消播放",
                    "requestId": request_id.clone(),
                }));
            }
            let remote_url = variant
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if remote_url.is_empty() {
                continue;
            }
            let raw_key = variant
                .get("contentKey")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let codec = variant
                .get("codec")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let variant_quality = variant
                .get("quality")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let width = variant.get("width").and_then(Value::as_u64).unwrap_or(0);
            let height = variant.get("height").and_then(Value::as_u64).unwrap_or(0);
            let source_provider = variant
                .get("sourceProvider")
                .and_then(Value::as_str)
                .unwrap_or("hongguo_app")
                .to_string();

            if raw_key.is_empty() {
                let proxy_url = media_state
                    .proxy
                    .register(MediaTarget::Remote {
                        url: remote_url,
                        headers: media_headers.clone(),
                    })
                    .await;
                let _ = app.emit(
                    "online-play-progress",
                    json!({
                        "requestId": request_id.clone(),
                        "vid": vid.clone(),
                        "seriesId": series_id.clone(),
                        "vidIndex": vid_index,
                        "stage": "ready",
                        "phase": "ready",
                        "percent": 100,
                    }),
                );
                return Ok(json!({
                    "success": true,
                    "url": proxy_url,
                    "cached": false,
                    "streaming": true,
                    "extension": "mp4",
                    "codec": codec,
                    "quality": variant_quality,
                    "width": width,
                    "height": height,
                    "sourceProvider": source_provider,
                    "encrypted": variant.get("encrypted").cloned().unwrap_or(json!(false)),
                    "requestId": request_id.clone(),
                }));
            }

            let Some(key) = crate::hongguo::mp4_decrypt::parse_content_key(raw_key) else {
                last_error = "片源解密密钥格式无效".to_string();
                continue;
            };

            // 方案一：faststart 加密片源，边下边解通过本地代理流式播放
            if let Some(decryptor) = prepare_streaming_encrypted(&client, &remote_url, &key).await {
                let proxy_url = media_state
                    .proxy
                    .register(MediaTarget::EncryptedRemote {
                        url: remote_url.clone(),
                        headers: media_headers.clone(),
                        decryptor: Arc::new(decryptor),
                    })
                    .await;
                let _ = app.emit(
                    "online-play-progress",
                    json!({
                        "requestId": request_id.clone(),
                        "vid": vid.clone(),
                        "seriesId": series_id.clone(),
                        "vidIndex": vid_index,
                        "stage": "ready",
                        "phase": "ready",
                        "percent": 100,
                    }),
                );
                return Ok(json!({
                    "success": true,
                    "url": proxy_url,
                    "cached": false,
                    "streaming": true,
                    "extension": "mp4",
                    "codec": codec,
                    "quality": variant_quality,
                    "width": width,
                    "height": height,
                    "sourceProvider": source_provider,
                    "encrypted": true,
                    "requestId": request_id.clone(),
                }));
            }

            // 方案二：整集下载到临时文件、CENC 解密后以本地缓存文件提供播放。
            // 预取只负责流式头部，不在后台静默下载整集，避免占用起播带宽。
            if prefetch {
                last_error = "预取未取得可流式解密片段".to_string();
                continue;
            }
            match download_and_decrypt_online(
                &progress_ctx,
                &client,
                &remote_url,
                &key,
                &cache_path,
                &cancel,
            )
            .await
            {
                Ok(size) => {
                    let proxy_url = media_state
                        .proxy
                        .register(MediaTarget::LocalFile {
                            path: cache_path.clone(),
                            content_type: "video/mp4".to_string(),
                        })
                        .await;
                    let _ = app.emit(
                        "online-play-progress",
                        json!({
                            "requestId": request_id.clone(),
                            "vid": vid.clone(),
                            "seriesId": series_id.clone(),
                            "vidIndex": vid_index,
                            "stage": "ready",
                            "phase": "ready",
                            "percent": 100,
                        }),
                    );
                    return Ok(json!({
                        "success": true,
                        "url": proxy_url,
                        "cached": false,
                        "streaming": false,
                        "extension": "mp4",
                        "size": size,
                        "codec": codec,
                        "quality": variant_quality,
                        "width": width,
                        "height": height,
                        "sourceProvider": source_provider,
                        "encrypted": true,
                        "requestId": request_id.clone(),
                    }));
                }
                Err(err) => {
                    if cancel.load(Ordering::SeqCst) || err == "已取消播放" {
                        return Ok(json!({
                            "success": false,
                            "error": "已取消播放",
                            "requestId": request_id.clone(),
                        }));
                    }
                    last_error = err;
                    continue;
                }
            }
        }

        Ok(json!({
            "success": false,
            "error": if last_error.is_empty() { "未获取到有效播放地址".to_string() } else { last_error },
            "requestId": request_id.clone(),
        }))
    }
    .await;

    if let Some(key) = request_id_key {
        online_cancels()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&key);
    }
    outcome
}

#[tauri::command(async)]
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

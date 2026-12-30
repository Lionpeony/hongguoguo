//! 红果 App 端片库分类与榜单目录（纯 Rust，移植自 src/native/hongguo-app-catalog.js）。
//! 签名请求复用 app_feed::AppFeedService，分页游标会话保存在内存中。

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use futures_util::future::join_all;
use serde_json::{json, Value};

use super::app_feed::AppFeedService;
use super::app_search_parse::app_cover;
use super::http::{clean_text, SITE_ORIGIN};

const CATEGORY_API: &str = "/reading/distribution/category/landpage/v/";
const RANK_API: &str = "/reading/bookapi/bookmall/cell/change/v";
const CACHE_TTL: Duration = Duration::from_secs(5 * 60);
const MAX_SESSIONS: usize = 32;
const MAX_PAGES: usize = 8;
const ALL_FORMATS: [&str; 3] = ["real-drama", "comic-drama", "ai-drama"];

fn category_scene(category: &str) -> Option<(&'static str, &'static str)> {
    match category {
        "real-drama" => Some(("default", "short_play")),
        "comic-drama" => Some(("comic_series", "comic_series")),
        "ai-drama" => Some(("ai_series", "ai_series")),
        _ => None,
    }
}

fn rank_tags(category: &str) -> Option<(&'static str, &'static str)> {
    match category {
        "hot-drama" => Some(("all", "ranklist_hot_play_sc")),
        "hot-real-drama" => Some(("human", "human_hot_play")),
        "hot-comic-drama" => Some(("comic_series_rank", "comic_series_hot_play")),
        "hot-ai-drama" => Some(("ai_playlet", "ai_playlet_hot_play")),
        _ => None,
    }
}

fn valid_app_genre(slug: &str) -> bool {
    slug.strip_prefix("cate_").map_or(false, |rest| {
        !rest.is_empty() && rest.len() <= 8 && rest.bytes().all(|b| b.is_ascii_digit())
    })
}

fn fail(message: &str, code: &str, source_url: &str) -> Value {
    json!({
        "success": false,
        "error": format!("{}，可重试或切换官网", message),
        "code": code,
        "sourceUrl": source_url,
    })
}

fn parse_int(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::Number(n) => n.as_u64(),
        Value::String(s) => {
            let t = s.trim();
            if !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit()) {
                t.parse::<u64>().ok()
            } else {
                None
            }
        }
        _ => None,
    }
}

fn parse_signed_int(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn clean_title(raw: &str) -> String {
    let mut stripped = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => stripped.push(ch),
            _ => {}
        }
    }
    clean_text(&stripped)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn catalog_cover(value: &str) -> String {
    let compatible = app_cover(value);
    let Ok(url) = tauri::Url::parse(value) else {
        return compatible;
    };
    let path = url.path();
    if !path.to_ascii_lowercase().ends_with(".heic") {
        return compatible;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let host_ok = host == "fqnovelpic.com"
        || host.ends_with(".fqnovelpic.com")
        || host == "byteimg.com"
        || host.ends_with(".byteimg.com");
    if !matches!(url.scheme(), "http" | "https")
        || !host_ok
        || !path.starts_with("/novel-pic/")
        || !path.contains('~')
    {
        return String::new();
    }
    let base = path.split('~').next().unwrap_or(path);
    format!("https://p3-novel.byteimg.com{}~tplv-shrink:640:0.image", base)
}

fn first_non_empty_str(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> String {
    for key in keys {
        if let Some(Value::String(s)) = obj.get(*key) {
            if !s.is_empty() {
                return s.clone();
            }
        }
    }
    String::new()
}

fn build_cards(rows: &[Value], content_types: &[i64]) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for video in rows {
        let Some(obj) = video.as_object() else {
            continue;
        };
        let id = match obj.get("series_id") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Number(n)) => n.as_u64().map(|v| v.to_string()).unwrap_or_default(),
            _ => String::new(),
        };
        let title = clean_title(&first_non_empty_str(obj, &["title", "series_title", "series_name"]));
        if id.is_empty()
            || id.len() > 30
            || !id.bytes().all(|b| b.is_ascii_digit())
            || title.is_empty()
            || seen.contains(&id)
        {
            continue;
        }
        let Some(content_type) = parse_signed_int(obj.get("content_type")) else {
            continue;
        };
        if !content_types.contains(&content_type) {
            continue;
        }
        seen.insert(id.clone());
        let tags: Vec<String> = obj
            .get("sub_title_list")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("content").and_then(Value::as_str))
                    .map(clean_title)
                    .filter(|t| !t.is_empty())
                    .take(4)
                    .collect()
            })
            .unwrap_or_default();
        let description = clean_title(&first_non_empty_str(obj, &["series_intro", "video_desc"]));
        let heat = extract_heat(obj);
        out.push(json!({
            "series_id": id,
            "series_title": title,
            "cover": catalog_cover(obj.get("cover").and_then(Value::as_str).unwrap_or("")),
            "episode_count": parse_int(obj.get("episode_cnt")).unwrap_or(0),
            "description": description,
            "tags": tags,
            "heat": heat,
            "completion_status": "unknown",
            "source": "hongguo",
            "url": format!("{}/detail?series_id={}", SITE_ORIGIN, id),
        }));
    }
    out
}

fn fmt_wan(n: u64) -> String {
    if n >= 100_000_000 {
        format!("{:.1}亿热度", n as f64 / 100_000_000.0)
    } else if n >= 10_000 {
        format!("{:.1}万热度", n as f64 / 10_000.0)
    } else if n > 0 {
        format!("{}热度", n)
    } else {
        String::new()
    }
}

fn extract_heat(obj: &serde_json::Map<String, Value>) -> String {
    for key in [
        "heat",
        "hot_value",
        "popularity_desc",
        "rank_desc",
        "recommend_count_desc",
        "hot_desc",
        "score_desc",
    ] {
        if let Some(s) = obj.get(key).and_then(Value::as_str) {
            let t = clean_title(s);
            if !t.is_empty() {
                return t;
            }
        }
    }
    if let Some(val) = obj.get("hot_score").or_else(|| obj.get("hot_value")) {
        if let Some(s) = val.as_str() {
            let t = clean_title(s);
            if !t.is_empty() {
                return if t.bytes().all(|b| b.is_ascii_digit()) {
                    t.parse::<u64>().map(fmt_wan).unwrap_or(t)
                } else {
                    t
                };
            }
        }
        if let Some(n) = val.as_u64() {
            return fmt_wan(n);
        }
    }
    if let Some(n) = obj
        .get("social_info")
        .and_then(|s| s.get("hot_score").or_else(|| s.get("play_count")))
        .or_else(|| obj.get("play_count"))
        .or_else(|| obj.get("play_cnt"))
        .and_then(|v| parse_int(Some(v)))
    {
        return fmt_wan(n);
    }
    String::new()
}

fn merge_filter_rows(usable: &[Value]) -> Vec<Value> {
    let mut order: Vec<String> = Vec::new();
    let mut by_key: HashMap<String, (Vec<Value>, HashSet<String>)> = HashMap::new();
    for resp in usable {
        let Some(rows) = resp.get("filterRows").and_then(Value::as_array) else {
            continue;
        };
        for row in rows {
            let key = row
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if key.is_empty() || key == "category_dim_theme" {
                continue;
            }
            let Some(items) = row.get("items").and_then(Value::as_array) else {
                continue;
            };
            let entry = by_key.entry(key.to_string()).or_insert_with(|| {
                order.push(key.to_string());
                (Vec::new(), HashSet::new())
            });
            for opt in items {
                let val = opt
                    .get("value")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                let label = opt
                    .get("label")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                let dedupe = if !val.is_empty() { val } else { label };
                if !label.is_empty() && entry.1.insert(dedupe.to_string()) {
                    entry.0.push(opt.clone());
                }
            }
        }
    }
    order
        .into_iter()
        .filter_map(|key| {
            let (items, _) = by_key.remove(&key)?;
            if items.len() > 1 {
                Some(json!({ "key": key, "items": items }))
            } else {
                None
            }
        })
        .collect()
}

fn parse_filter_rows(data: &serde_json::Map<String, Value>) -> Vec<Value> {
    let Some(rows) = data.get("selector_rows").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for row in rows {
        let rtype = row
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if rtype.is_empty() || rtype == "genre" {
            continue;
        }
        let Some(items) = row.get("items").and_then(Value::as_array) else {
            continue;
        };
        let mut opts = Vec::new();
        let mut seen = HashSet::new();
        for item in items {
            let val = item
                .get("selector_item_id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let label = clean_title(item.get("show_name").and_then(Value::as_str).unwrap_or(""));
            if label.is_empty() || !seen.insert(val.to_string()) {
                continue;
            }
            let selected = item
                .get("is_selected")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            opts.push(json!({
                "value": val,
                "label": label,
                "selected": selected,
            }));
        }
        if opts.len() > 1 {
            out.push(json!({
                "key": rtype,
                "items": opts,
            }));
        }
    }
    out
}

fn selected_item(selector: Option<&Value>) -> Option<&Value> {
    selector?
        .get("outer_row")?
        .get("items")?
        .as_array()?
        .iter()
        .find(|item| item.get("is_selected").and_then(Value::as_bool) == Some(true))
}

#[derive(Clone)]
struct Cursor {
    offset: u64,
    session_id: String,
}

struct AppSession {
    expires: Instant,
    genres: Vec<Value>,
    pages: HashMap<u32, Value>,
    cursors: HashMap<u32, Cursor>,
}

struct ParsedPage {
    response: Value,
    genres: Vec<Value>,
    next: Option<Cursor>,
}

type ParseResult<T> = Result<T, (&'static str, &'static str)>;

fn parse_page(
    payload: &Value,
    category: &str,
    genre: &str,
    page: u32,
    cursor: &Cursor,
    cached_genres: &[Value],
    source_url: &str,
) -> ParseResult<ParsedPage> {
    let obj = payload
        .as_object()
        .filter(|m| m.contains_key("code"))
        .ok_or(("App 目录返回异常数据", "APP_SCHEMA"))?;
    if parse_signed_int(obj.get("code")) != Some(0) {
        return Err(("App 目录服务暂不可用", "APP_BUSINESS"));
    }
    let data = obj
        .get("data")
        .and_then(Value::as_object)
        .ok_or(("App 目录缺少列表数据", "APP_SCHEMA"))?;
    let view = data.get("cell_view").and_then(Value::as_object);

    let (rows, genres, filter_rows) = if let Some((sel, sub)) = rank_tags(category) {
        let view = view.ok_or(("App 榜单结构异常", "APP_SCHEMA"))?;
        let cell_data = view
            .get("cell_data")
            .and_then(Value::as_array)
            .ok_or(("App 榜单结构异常", "APP_SCHEMA"))?;
        if let Some(selected) = selected_item(view.get("cell_selector")) {
            let sel_id = selected.get("selector_item_id").and_then(Value::as_str).unwrap_or("");
            let child_id = selected_item(selected.get("sub_cell_selector"))
                .and_then(|c| c.get("selector_item_id"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if sel_id != sel || child_id != sub {
                return Err(("App 返回了其他榜单", "APP_SCHEMA"));
            }
        }
        let mut rows: Vec<Value> = Vec::new();
        for cell in cell_data {
            match cell.get("video_data") {
                Some(Value::Array(arr)) => rows.extend(arr.iter().cloned()),
                Some(v) if v.is_object() => rows.push(v.clone()),
                _ => {}
            }
        }
        if rows.is_empty()
            && cell_data.iter().any(|cell| {
                cell.get("ugc_user_data")
                    .and_then(Value::as_array)
                    .map_or(false, |a| !a.is_empty())
            })
        {
            return Err(("App 返回了演员榜，未作为短剧展示", "APP_SCHEMA"));
        }
        (rows, cached_genres.to_vec(), Vec::new())
    } else {
        let rows = data
            .get("video_data")
            .and_then(Value::as_array)
            .cloned()
            .ok_or(("App 分类结构异常", "APP_SCHEMA"))?;
        let mut genres = cached_genres.to_vec();
        let frows = parse_filter_rows(data);
        if let Some(selector_rows) = data.get("selector_rows").and_then(Value::as_array) {
            if page == 1 || !selector_rows.is_empty() {
                let themes = selector_rows
                    .iter()
                    .find(|row| row.get("type").and_then(Value::as_str) == Some("category_dim_theme"));
                let mut seen = HashSet::new();
                let mut next_genres = Vec::new();
                for item in themes
                    .and_then(|t| t.get("items"))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    let slug = item.get("selector_item_id").and_then(Value::as_str).unwrap_or("");
                    let label = clean_title(item.get("show_name").and_then(Value::as_str).unwrap_or(""));
                    if valid_app_genre(slug) && !label.is_empty() && seen.insert(slug.to_string()) {
                        next_genres.push(json!({ "slug": slug, "label": label }));
                    }
                }
                if !genre.is_empty()
                    && !next_genres
                        .iter()
                        .any(|g| g.get("slug").and_then(Value::as_str) == Some(genre))
                {
                    // 当前体裁不包含该题材时返回空列表而非报错，避免「全部」并发合并时抖动或保留旧片单。
                    return Ok(ParsedPage {
                        response: json!({
                            "success": true,
                            "results": [],
                            "page": page,
                            "total": 0,
                            "totalPages": 0,
                            "hasMore": false,
                            "genres": next_genres,
                            "filterRows": frows,
                            "sourceUrl": source_url,
                        }),
                        genres: next_genres,
                        next: None,
                    });
                }
                genres = next_genres;
            }
        }
        (rows, genres, frows)
    };

    let content_types: &[i64] = if category == "hot-drama" {
        &[1, 1004]
    } else if category == "real-drama" || category == "hot-real-drama" {
        &[1]
    } else {
        &[1004]
    };
    let results = build_cards(&rows, content_types);
    if !rows.is_empty() && results.is_empty() {
        return Err(("App 目录未返回有效短剧", "APP_SCHEMA"));
    }

    let more = data
        .get("has_more")
        .and_then(Value::as_bool)
        .or_else(|| view.and_then(|v| v.get("has_more")).and_then(Value::as_bool))
        .unwrap_or(false);
    let offset = data
        .get("next_offset")
        .or_else(|| view.and_then(|v| v.get("next_offset")))
        .and_then(|v| parse_int(Some(v)));
    let session_id = data
        .get("session_id")
        .or_else(|| view.and_then(|v| v.get("session_id")))
        .and_then(Value::as_str)
        .unwrap_or("");
    if more
        && (offset.map_or(true, |o| o <= cursor.offset)
            || session_id.is_empty()
            || session_id.len() > 4096)
    {
        return Err(("App 分页游标无效，请重新加载第 1 页", "APP_CURSOR"));
    }
    let has_more = more && page < 50;
    let next = if has_more {
        Some(Cursor {
            offset: offset.unwrap_or(0),
            session_id: session_id.to_string(),
        })
    } else {
        None
    };
    let response = json!({
        "success": true,
        "results": results,
        "page": page,
        "total": 0,
        "totalPages": 0,
        "hasMore": has_more,
        "genres": genres,
        "filterRows": filter_rows,
        "sourceUrl": source_url,
    });
    Ok(ParsedPage {
        response,
        genres,
        next,
    })
}

pub struct AppCatalogService {
    sessions: Mutex<HashMap<String, AppSession>>,
}

impl Default for AppCatalogService {
    fn default() -> Self {
        Self::new()
    }
}

impl AppCatalogService {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub async fn browse_list(
        &self,
        feed: &AppFeedService,
        category: &str,
        genre: &str,
        page: u32,
        force_refresh: bool,
        catalog_scope: &str,
    ) -> Value {
        if category == "all" {
            return self
                .browse_all_formats(feed, genre, page, force_refresh, catalog_scope)
                .await;
        }
        self.browse_single(feed, category, genre, page, force_refresh, catalog_scope)
            .await
    }

    // 「全部」不是上游分类：并发取三个真实分类后轮转合并，保留各自的游标链。
    async fn browse_all_formats(
        &self,
        feed: &AppFeedService,
        genre: &str,
        page: u32,
        force_refresh: bool,
        catalog_scope: &str,
    ) -> Value {
        if !matches!(catalog_scope, "default" | "browse")
            || !(1..=50).contains(&page)
            || (!genre.is_empty() && !valid_app_genre(genre))
        {
            return fail("App 分类、题材或页码无效", "APP_INPUT", "");
        }
        // 三个体裁对同名题材分配了不同的 cate_xxx slug；按已缓存的各体裁 genres 反向解析 label -> 各体裁 slug。
        let cat_genres: Vec<(&'static str, String)> = {
            if genre.is_empty() {
                ALL_FORMATS.iter().map(|&c| (c, String::new())).collect()
            } else {
                let guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
                let mut target_label: Option<String> = None;
                for &cat in &ALL_FORMATS {
                    let base_key = format!("{}\0{}\0", catalog_scope, cat);
                    if let Some(state) = guard.get(&base_key) {
                        if let Some(found) = state.genres.iter().find(|entry| {
                            entry.get("slug").and_then(Value::as_str) == Some(genre)
                        }) {
                            if let Some(lbl) = found.get("label").and_then(Value::as_str) {
                                target_label = Some(lbl.to_string());
                                break;
                            }
                        }
                    }
                }
                ALL_FORMATS
                    .iter()
                    .map(|&cat| {
                        let mapped = if let Some(ref lbl) = target_label {
                            let base_key = format!("{}\0{}\0", catalog_scope, cat);
                            guard
                                .get(&base_key)
                                .and_then(|state| {
                                    state.genres.iter().find(|entry| {
                                        entry.get("label").and_then(Value::as_str)
                                            == Some(lbl.as_str())
                                    })
                                })
                                .and_then(|entry| entry.get("slug").and_then(Value::as_str))
                                .map(str::to_string)
                                .unwrap_or_else(|| genre.to_string())
                        } else {
                            genre.to_string()
                        };
                        (cat, mapped)
                    })
                    .collect()
            }
        };
        let responses = join_all(cat_genres.iter().map(|(cat, cat_genre)| {
            self.browse_single(feed, cat, cat_genre, page, force_refresh, catalog_scope)
        }))
        .await;
        let usable: Vec<Value> = responses
            .iter()
            .filter(|r| r.get("success").and_then(Value::as_bool) == Some(true))
            .cloned()
            .collect();
        if usable.is_empty() {
            if let Some(cursor) = responses
                .iter()
                .find(|r| r.get("code").and_then(Value::as_str) == Some("APP_CURSOR"))
            {
                return cursor.clone();
            }
            return fail("App 目录服务暂不可用", "APP_NETWORK", "");
        }
        let lists: Vec<Vec<Value>> = usable
            .iter()
            .map(|r| {
                r.get("results")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default()
            })
            .collect();
        let longest = lists.iter().map(Vec::len).max().unwrap_or(0);
        let mut seen = HashSet::new();
        let mut results = Vec::new();
        for index in 0..longest {
            for list in &lists {
                let Some(item) = list.get(index) else {
                    continue;
                };
                let id = item.get("series_id").and_then(Value::as_str).unwrap_or("");
                if !id.is_empty() && !seen.insert(id.to_string()) {
                    continue;
                }
                results.push(item.clone());
            }
        }
        let mut genres = Vec::new();
        let mut genre_seen = HashSet::new();
        for item in &usable {
            for entry in item
                .get("genres")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let slug = entry.get("slug").and_then(Value::as_str).unwrap_or("");
                let label = entry.get("label").and_then(Value::as_str).unwrap_or("");
                let dedupe_key = if !label.is_empty() { label } else { slug };
                if !slug.is_empty() && genre_seen.insert(dedupe_key.to_string()) {
                    genres.push(entry.clone());
                }
            }
        }
        let total: u64 = usable
            .iter()
            .map(|i| i.get("total").and_then(Value::as_u64).unwrap_or(0))
            .sum();
        let total_pages = usable
            .iter()
            .filter_map(|i| i.get("totalPages").and_then(Value::as_u64))
            .max()
            .unwrap_or(0);
        let has_more = usable
            .iter()
            .any(|i| i.get("hasMore").and_then(Value::as_bool) == Some(true));
        let filter_rows = merge_filter_rows(&usable);
        json!({
            "success": true,
            "results": results,
            "page": page,
            "total": total,
            "totalPages": total_pages,
            "hasMore": has_more,
            "genres": genres,
            "filterRows": filter_rows,
            "sourceUrl": "",
        })
    }

    async fn browse_single(
        &self,
        feed: &AppFeedService,
        category: &str,
        genre: &str,
        page: u32,
        force_refresh: bool,
        catalog_scope: &str,
    ) -> Value {
        let scene = category_scene(category);
        let rank = rank_tags(category);
        let is_ranking = rank.is_some();
        let source_url = format!(
            "{}/{}/{}{}",
            SITE_ORIGIN,
            if is_ranking { "rank" } else { "category" },
            category,
            if page > 1 {
                format!("?page={}", page)
            } else {
                String::new()
            }
        );
        if (scene.is_none() && !is_ranking && category != "comic")
            || !matches!(catalog_scope, "default" | "browse")
            || (!genre.is_empty() && (!valid_app_genre(genre) || is_ranking))
            || !(1..=50).contains(&page)
        {
            return fail("App 分类、题材或页码无效", "APP_INPUT", &source_url);
        }
        if category == "comic" {
            return json!({
                "success": true,
                "results": [],
                "page": 1,
                "total": 0,
                "totalPages": 0,
                "hasMore": false,
                "genres": [],
                "sourceUrl": source_url,
                "unsupported": true,
                "emptyMessage": "漫画属于图文阅读，暂不支持视频播放或下载；请切换「漫剧」或打开官网阅读。",
            });
        }

        let key = format!("{}\0{}\0{}", catalog_scope, category, genre);
        // shortcut: 未做同页并发 pending 合并，重复触发会多发一次签名请求；出现并发抖动再补。
        let (cursor, cached_genres) = {
            let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            if let Some(state) = guard.get(&key) {
                if state.expires <= now || (force_refresh && page == 1) {
                    guard.remove(&key);
                }
            }
            if !guard.contains_key(&key) {
                if page != 1 {
                    return fail(
                        "App 分页记录已失效，请重新加载第 1 页",
                        "APP_CURSOR",
                        &source_url,
                    );
                }
                if guard.len() >= MAX_SESSIONS {
                    if let Some(oldest) = guard.keys().next().cloned() {
                        guard.remove(&oldest);
                    }
                }
                let mut cursors = HashMap::new();
                cursors.insert(
                    1u32,
                    Cursor {
                        offset: 0,
                        session_id: String::new(),
                    },
                );
                guard.insert(
                    key.clone(),
                    AppSession {
                        expires: now + CACHE_TTL,
                        genres: Vec::new(),
                        pages: HashMap::new(),
                        cursors,
                    },
                );
            }
            let state = guard.get_mut(&key).expect("会话已插入");
            if !force_refresh {
                if let Some(hit) = state.pages.get(&page) {
                    return hit.clone();
                }
            }
            let Some(cursor) = state.cursors.get(&page).cloned() else {
                return fail(
                    "App 尚无这一页的游标，请逐页浏览或重新加载第 1 页",
                    "APP_CURSOR",
                    &source_url,
                );
            };
            if force_refresh {
                state.pages.retain(|p, _| *p < page);
                state.cursors.retain(|p, _| *p <= page);
            }
            (cursor, state.genres.clone())
        };

        let mut payload_opt: Option<Value> = None;
        let mut last_err = String::new();
        if let Some((sel, sub)) = rank {
            let offset_s = cursor.offset.to_string();
            let query: Vec<(&str, &str)> = vec![
                ("tab_type", if page == 1 { "26" } else { "18" }),
                ("client_req_type", "2"),
                ("client_template", "2"),
                ("background_selected_items", ""),
                ("category_id", "0"),
                ("limit", "20"),
                ("cell_sub_id", "0"),
                ("gender", "2"),
                ("cell_id", "7470092475068071998"),
                ("selected_items", sel),
                ("sub_selected_items", sub),
                ("panel_selected_items", ""),
                ("offset", offset_s.as_str()),
                ("session_id", cursor.session_id.as_str()),
                ("filter_ids", ""),
                ("unlimited_selector_change_type", "0"),
            ];
            for host in super::host_picker::global_host_picker().ordered_hosts(4) {
                match tokio::time::timeout(
                    Duration::from_secs(5),
                    feed.signed_json_request(host, RANK_API, &query, None),
                )
                .await
                {
                    Ok(Ok(v)) => {
                        payload_opt = Some(v);
                        break;
                    }
                    Ok(Err(err)) => last_err = err,
                    Err(_) => {
                        super::host_picker::global_host_picker().mark_bad(host);
                        last_err = "请求超时".to_string();
                    }
                }
            }
        } else {
            let (req_scene, genre_key) = scene.expect("分类已校验");
            let themes: Vec<&str> = if genre.is_empty() { Vec::new() } else { vec![genre] };
            let body = json!({
                "filter_ids": "",
                "req_scene": req_scene,
                "offset": cursor.offset,
                "need_selector_panel": page == 1,
                "limit": 15,
                "select_items": {
                    "genre": [genre_key],
                    "sort": ["hot_score"],
                    "category_dim_theme": themes,
                    "category_dim_role": [],
                    "category_dim_epoch": [],
                    "gender": [],
                    "online_time": [],
                    "creation_status": [],
                },
                "session_id": cursor.session_id,
                "req_type": if page == 1 { "default" } else { "only_content" },
                "client_req_type": 3,
            });
            let body_bytes = body.to_string().into_bytes();
            for host in super::host_picker::global_host_picker().ordered_hosts(4) {
                match tokio::time::timeout(
                    Duration::from_secs(5),
                    feed.signed_json_request(host, CATEGORY_API, &[], Some(&body_bytes)),
                )
                .await
                {
                    Ok(Ok(v)) => {
                        payload_opt = Some(v);
                        break;
                    }
                    Ok(Err(err)) => last_err = err,
                    Err(_) => {
                        super::host_picker::global_host_picker().mark_bad(host);
                        last_err = "请求超时".to_string();
                    }
                }
            }
        }
        let Some(payload) = payload_opt else {
            let lower = last_err.to_ascii_lowercase();
            let timeout =
                lower.contains("timed out") || lower.contains("timeout") || last_err.contains("超时");
            return fail(
                if timeout {
                    "App 目录加载超时"
                } else {
                    "App 目录网络请求失败"
                },
                if timeout { "APP_TIMEOUT" } else { "APP_NETWORK" },
                &source_url,
            );
        };

        match parse_page(
            &payload,
            category,
            genre,
            page,
            &cursor,
            &cached_genres,
            &source_url,
        ) {
            Ok(parsed) => {
                let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(state) = guard.get_mut(&key) {
                    state.genres = parsed.genres;
                    state.pages.insert(page, parsed.response.clone());
                    if state.pages.len() > MAX_PAGES {
                        if let Some(evict) = state
                            .pages
                            .keys()
                            .copied()
                            .filter(|p| *p != 1)
                            .min()
                        {
                            state.pages.remove(&evict);
                        }
                    }
                    match parsed.next {
                        Some(next) => {
                            state.cursors.insert(page + 1, next);
                        }
                        None => {
                            state.cursors.remove(&(page + 1));
                        }
                    }
                }
                parsed.response
            }
            Err((message, code)) => fail(message, code, &source_url),
        }
    }

    /// 片库多维筛选查询（透传全部 selector_rows 与用户选中的多维 filters）。
    pub async fn browse_filtered(
        &self,
        feed: &AppFeedService,
        category: &str,
        filters: &HashMap<String, String>,
        page: u32,
        force_refresh: bool,
    ) -> Value {
        if category == "all" {
            let raw_theme = filters
                .get("category_dim_theme")
                .map(|s| s.trim())
                .unwrap_or("");
            let per_cat_filters: Vec<(&'static str, HashMap<String, String>)> = {
                let guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
                let target_label = if raw_theme.is_empty() {
                    None
                } else {
                    ALL_FORMATS.iter().find_map(|&cat| {
                        let base_key = format!("browse\0{}\0", cat);
                        guard.get(&base_key).and_then(|state| {
                            state
                                .genres
                                .iter()
                                .find(|entry| {
                                    entry.get("slug").and_then(Value::as_str) == Some(raw_theme)
                                })
                                .and_then(|entry| entry.get("label").and_then(Value::as_str))
                                .map(str::to_string)
                        })
                    })
                };
                ALL_FORMATS
                    .iter()
                    .map(|&cat| {
                        let mut f = filters.clone();
                        if let Some(ref lbl) = target_label {
                            let base_key = format!("browse\0{}\0", cat);
                            let mapped = guard
                                .get(&base_key)
                                .and_then(|state| {
                                    state
                                        .genres
                                        .iter()
                                        .find(|entry| {
                                            entry.get("label").and_then(Value::as_str)
                                                == Some(lbl.as_str())
                                        })
                                        .and_then(|entry| entry.get("slug").and_then(Value::as_str))
                                        .map(str::to_string)
                                })
                                .unwrap_or_else(|| raw_theme.to_string());
                            f.insert("category_dim_theme".to_string(), mapped);
                        }
                        (cat, f)
                    })
                    .collect()
            };
            let responses = join_all(per_cat_filters.iter().map(|(cat, f)| {
                self.browse_filtered_single(feed, cat, f, page, force_refresh)
            }))
            .await;
            let usable: Vec<Value> = responses
                .iter()
                .filter(|r| r.get("success").and_then(Value::as_bool) == Some(true))
                .cloned()
                .collect();
            if usable.is_empty() {
                if let Some(cursor) = responses
                    .iter()
                    .find(|r| r.get("code").and_then(Value::as_str) == Some("APP_CURSOR"))
                {
                    return cursor.clone();
                }
                return fail("App 目录服务暂不可用", "APP_NETWORK", "");
            }
            let lists: Vec<Vec<Value>> = usable
                .iter()
                .map(|r| {
                    r.get("results")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default()
                })
                .collect();
            let longest = lists.iter().map(Vec::len).max().unwrap_or(0);
            let mut seen = HashSet::new();
            let mut results = Vec::new();
            for index in 0..longest {
                for list in &lists {
                    let Some(item) = list.get(index) else {
                        continue;
                    };
                    let id = item.get("series_id").and_then(Value::as_str).unwrap_or("");
                    if !id.is_empty() && !seen.insert(id.to_string()) {
                        continue;
                    }
                    results.push(item.clone());
                }
            }
            let has_more = usable
                .iter()
                .any(|i| i.get("hasMore").and_then(Value::as_bool) == Some(true));
            let filter_rows = merge_filter_rows(&usable);
            return json!({
                "success": true,
                "results": results,
                "page": page,
                "hasMore": has_more,
                "filterRows": filter_rows,
                "sourceUrl": "",
            });
        }
        self.browse_filtered_single(feed, category, filters, page, force_refresh)
            .await
    }

    async fn browse_filtered_single(
        &self,
        feed: &AppFeedService,
        category: &str,
        filters: &HashMap<String, String>,
        page: u32,
        force_refresh: bool,
    ) -> Value {
        let source_url = format!("{}/library", SITE_ORIGIN);
        let (req_scene, genre_key) = match category {
            "real-drama" => ("default", "short_play"),
            "comic-drama" => ("comic_series", "comic_series"),
            "ai-drama" => ("ai_series", "ai_series"),
            _ => ("default", "short_play"),
        };
        let mut sorted_keys: Vec<&String> = filters.keys().collect();
        sorted_keys.sort();
        let sig = sorted_keys
            .iter()
            .map(|k| format!("{}={}", k, filters[*k]))
            .collect::<Vec<_>>()
            .join("&");
        let key = format!("flt\0{}\0{}", category, sig);

        let cursor = {
            let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            if let Some(state) = guard.get(&key) {
                if state.expires <= now || (force_refresh && page == 1) {
                    guard.remove(&key);
                }
            }
            if !guard.contains_key(&key) {
                if page != 1 {
                    return fail("筛选分页游标已失效，请重新加载第 1 页", "APP_CURSOR", &source_url);
                }
                if guard.len() >= MAX_SESSIONS {
                    if let Some(oldest) = guard.keys().next().cloned() {
                        guard.remove(&oldest);
                    }
                }
                let mut cursors = HashMap::new();
                cursors.insert(
                    1u32,
                    Cursor {
                        offset: 0,
                        session_id: String::new(),
                    },
                );
                guard.insert(
                    key.clone(),
                    AppSession {
                        expires: now + CACHE_TTL,
                        genres: Vec::new(),
                        pages: HashMap::new(),
                        cursors,
                    },
                );
            }
            let state = guard.get_mut(&key).expect("会话已插入");
            if !force_refresh {
                if let Some(hit) = state.pages.get(&page) {
                    return hit.clone();
                }
            }
            let Some(c) = state.cursors.get(&page).cloned() else {
                return fail("尚无该页游标，请逐页浏览", "APP_CURSOR", &source_url);
            };
            c
        };

        let mut select_items = serde_json::Map::new();
        select_items.insert("genre".to_string(), json!([genre_key]));
        select_items.insert("sort".to_string(), json!(["hot_score"]));
        for dim in [
            "category_dim_theme",
            "category_dim_role",
            "category_dim_epoch",
            "gender",
            "online_time",
            "creation_status",
        ] {
            select_items.insert(dim.to_string(), json!([]));
        }
        for (k, v) in filters {
            if k == "genre" {
                continue;
            }
            let t = v.trim();
            if t.is_empty() {
                select_items.insert(k.clone(), json!([]));
            } else {
                select_items.insert(k.clone(), json!([t]));
            }
        }
        let body = json!({
            "filter_ids": "",
            "req_scene": req_scene,
            "offset": cursor.offset,
            "need_selector_panel": page == 1,
            "limit": 15,
            "select_items": Value::Object(select_items),
            "session_id": cursor.session_id,
            "req_type": if page == 1 { "default" } else { "only_content" },
            "client_req_type": 3,
        });
        let body_bytes = body.to_string().into_bytes();
        let mut payload_opt: Option<Value> = None;
        let mut last_err = String::new();
        for host in super::host_picker::global_host_picker().ordered_hosts(4) {
            match tokio::time::timeout(
                Duration::from_secs(5),
                feed.signed_json_request(host, CATEGORY_API, &[], Some(&body_bytes)),
            )
            .await
            {
                Ok(Ok(v)) => {
                    payload_opt = Some(v);
                    break;
                }
                Ok(Err(err)) => last_err = err,
                Err(_) => {
                    super::host_picker::global_host_picker().mark_bad(host);
                    last_err = "请求超时".to_string();
                }
            }
        }
        let Some(payload) = payload_opt else {
            return fail(
                if last_err.contains("超时") { "App 目录加载超时" } else { "App 目录网络请求失败" },
                "APP_NETWORK",
                &source_url,
            );
        };
        let Some(data) = payload.get("data").and_then(Value::as_object) else {
            return fail("App 分类返回异常", "APP_SCHEMA", &source_url);
        };
        let rows = data
            .get("video_data")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let content_types: &[i64] = if category == "real-drama" {
            &[1]
        } else if category == "comic-drama" || category == "ai-drama" {
            &[1004]
        } else {
            &[1, 1004]
        };
        let results = build_cards(&rows, content_types);
        let filter_rows = parse_filter_rows(data);
        let has_more = data.get("has_more").and_then(Value::as_bool).unwrap_or(false) && page < 50;
        let next_offset = data
            .get("next_offset")
            .and_then(|v| parse_int(Some(v)))
            .unwrap_or(0);
        let next_sid = data
            .get("session_id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let resp = json!({
            "success": true,
            "results": results,
            "page": page,
            "hasMore": has_more,
            "filterRows": filter_rows,
            "sourceUrl": source_url,
        });
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(state) = guard.get_mut(&key) {
            state.pages.insert(page, resp.clone());
            if has_more && next_offset > cursor.offset && !next_sid.is_empty() {
                state.cursors.insert(
                    page + 1,
                    Cursor {
                        offset: next_offset,
                        session_id: next_sid,
                    },
                );
            }
        }
        resp
    }

    /// 完整多榜单接口（动态返回官方 cell_selector 中的全部体裁与全部子榜种）。
    pub async fn rank_list(
        &self,
        feed: &AppFeedService,
        content: &str,
        board: &str,
        page: u32,
        force_refresh: bool,
    ) -> Value {
        let sel = if content.trim().is_empty() { "all" } else { content.trim() };
        let sub = board.trim();
        let source_url = format!("{}/rankings", SITE_ORIGIN);
        let key = format!("rnk\0{}\0{}", sel, sub);

        let cursor = {
            let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            if let Some(state) = guard.get(&key) {
                if state.expires <= now || (force_refresh && page == 1) {
                    guard.remove(&key);
                }
            }
            if !guard.contains_key(&key) {
                if page != 1 {
                    return fail("榜单分页游标已失效，请重新加载", "APP_CURSOR", &source_url);
                }
                if guard.len() >= MAX_SESSIONS {
                    if let Some(oldest) = guard.keys().next().cloned() {
                        guard.remove(&oldest);
                    }
                }
                let mut cursors = HashMap::new();
                cursors.insert(
                    1u32,
                    Cursor {
                        offset: 0,
                        session_id: String::new(),
                    },
                );
                guard.insert(
                    key.clone(),
                    AppSession {
                        expires: now + CACHE_TTL,
                        genres: Vec::new(),
                        pages: HashMap::new(),
                        cursors,
                    },
                );
            }
            let state = guard.get_mut(&key).expect("会话已插入");
            if !force_refresh {
                if let Some(hit) = state.pages.get(&page) {
                    return hit.clone();
                }
            }
            state.cursors.get(&page).cloned().unwrap_or(Cursor {
                offset: 0,
                session_id: String::new(),
            })
        };

        let offset_s = cursor.offset.to_string();
        let query: Vec<(&str, &str)> = vec![
            ("tab_type", if page == 1 { "26" } else { "18" }),
            ("client_req_type", "2"),
            ("client_template", "2"),
            ("background_selected_items", ""),
            ("category_id", "0"),
            ("limit", "20"),
            ("cell_sub_id", "0"),
            ("gender", "2"),
            ("cell_id", "7470092475068071998"),
            ("selected_items", sel),
            ("sub_selected_items", sub),
            ("panel_selected_items", ""),
            ("offset", offset_s.as_str()),
            ("session_id", cursor.session_id.as_str()),
            ("filter_ids", ""),
            ("unlimited_selector_change_type", "0"),
        ];
        let mut payload_opt: Option<Value> = None;
        for host in super::host_picker::global_host_picker().ordered_hosts(4) {
            if let Ok(Ok(v)) = tokio::time::timeout(
                Duration::from_secs(5),
                feed.signed_json_request(host, RANK_API, &query, None),
            )
            .await
            {
                payload_opt = Some(v);
                break;
            }
        }
        let Some(payload) = payload_opt else {
            return fail("App 榜单加载失败", "APP_NETWORK", &source_url);
        };
        let Some(view) = payload
            .get("data")
            .and_then(|d| d.get("cell_view"))
            .and_then(Value::as_object)
        else {
            return fail("App 榜单结构异常", "APP_SCHEMA", &source_url);
        };

        // 提取全部真实体裁 & 当前体裁下全部真实子榜种
        let mut contents: Vec<Value> = Vec::new();
        let mut boards: Vec<Value> = Vec::new();
        if let Some(items) = view
            .get("cell_selector")
            .and_then(|s| s.get("outer_row"))
            .and_then(|r| r.get("items"))
            .and_then(Value::as_array)
        {
            for it in items {
                let id = it
                    .get("selector_item_id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                let name = clean_title(it.get("show_name").and_then(Value::as_str).unwrap_or(""));
                let is_sel = it.get("is_selected").and_then(Value::as_bool).unwrap_or(false);
                if id.is_empty() || name.is_empty() {
                    continue;
                }
                contents.push(json!({ "id": id, "name": name, "selected": is_sel }));
                if is_sel || id == sel {
                    if let Some(sub_items) = it
                        .get("sub_cell_selector")
                        .and_then(|s| s.get("outer_row"))
                        .and_then(|r| r.get("items"))
                        .and_then(Value::as_array)
                    {
                        boards.clear();
                        for sit in sub_items {
                            let sid = sit
                                .get("selector_item_id")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim();
                            let sname = clean_title(
                                sit.get("show_name").and_then(Value::as_str).unwrap_or(""),
                            );
                            let ssel = sit
                                .get("is_selected")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            if sid.is_empty() || sname.is_empty() {
                                continue;
                            }
                            boards.push(json!({ "id": sid, "name": sname, "selected": ssel }));
                        }
                    }
                }
            }
        }

        let mut rows: Vec<Value> = Vec::new();
        if let Some(cell_data) = view.get("cell_data").and_then(Value::as_array) {
            for cell in cell_data {
                match cell.get("video_data") {
                    Some(Value::Array(arr)) => rows.extend(arr.iter().cloned()),
                    Some(v) if v.is_object() => rows.push(v.clone()),
                    _ => {}
                }
            }
        }
        let results = build_cards(&rows, &[1, 1004, 1001, 1002, 1003, 1005]);
        let has_more = view.get("has_more").and_then(Value::as_bool).unwrap_or(false) && page < 20;
        let next_offset = view
            .get("next_offset")
            .and_then(|v| parse_int(Some(v)))
            .unwrap_or(0);
        let next_sid = view
            .get("session_id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let resp = json!({
            "success": true,
            "contents": contents,
            "boards": boards,
            "results": results,
            "page": page,
            "hasMore": has_more,
            "sourceUrl": source_url,
        });
        let selected_board_id = boards
            .iter()
            .find(|b| b.get("selected").and_then(Value::as_bool) == Some(true))
            .or_else(|| boards.first())
            .and_then(|b| b.get("id").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(state) = guard.get_mut(&key) {
            state.pages.insert(page, resp.clone());
            if has_more && next_offset > cursor.offset && !next_sid.is_empty() {
                state.cursors.insert(
                    page + 1,
                    Cursor {
                        offset: next_offset,
                        session_id: next_sid.clone(),
                    },
                );
            }
        }
        // 首次请求 board 为空时，同步把第 2 页游标写入默认选中榜种的 key，
        // 避免前端更新 _board 为真实 id 后翻页命中 APP_CURSOR 丢失下一页。
        if sub.is_empty()
            && !selected_board_id.is_empty()
            && has_more
            && next_offset > cursor.offset
            && !next_sid.is_empty()
        {
            let alias_key = format!("rnk\0{}\0{}", sel, selected_board_id);
            let mut alias_cursors = HashMap::new();
            alias_cursors.insert(
                page + 1,
                Cursor {
                    offset: next_offset,
                    session_id: next_sid,
                },
            );
            guard.insert(
                alias_key,
                AppSession {
                    expires: Instant::now() + CACHE_TTL,
                    genres: Vec::new(),
                    pages: HashMap::new(),
                    cursors: alias_cursors,
                },
            );
        }
        resp
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cursor() -> Cursor {
        Cursor {
            offset: 0,
            session_id: String::new(),
        }
    }

    #[test]
    fn valid_app_genre_checks_shape() {
        assert!(valid_app_genre("cate_5000"));
        assert!(!valid_app_genre("cate_"));
        assert!(!valid_app_genre("cate_123456789"));
        assert!(!valid_app_genre("romance"));
        assert!(!valid_app_genre("cate_12a"));
    }

    #[test]
    fn parse_page_builds_category_cards_and_cursor() {
        let payload = json!({
            "code": 0,
            "data": {
                "video_data": [
                    {
                        "series_id": "7000001",
                        "title": "<b>测试</b>短剧 &amp; 一",
                        "cover": "https://p3-novel.byteimg.com/novel-pic/a~tplv-shrink:640:0.image",
                        "episode_cnt": "80",
                        "video_desc": "简介",
                        "content_type": 1,
                        "sub_title_list": [{ "content": "甜宠" }, { "content": "先婚后爱" }]
                    },
                    { "series_id": "7000002", "title": "漫剧条目", "content_type": 1004 },
                    { "series_id": "bad", "title": "无效", "content_type": 1 }
                ],
                "selector_rows": [
                    {
                        "type": "category_dim_theme",
                        "items": [
                            { "selector_item_id": "cate_5000", "show_name": "爱情" },
                            { "selector_item_id": "cate_5061", "show_name": "都市爱情" },
                            { "selector_item_id": "other", "show_name": "忽略" }
                        ]
                    }
                ],
                "has_more": true,
                "next_offset": 15,
                "session_id": "sess-1"
            }
        });
        let parsed = parse_page(&payload, "real-drama", "", 1, &cursor(), &[], "u").unwrap();
        let results = parsed.response["results"].as_array().unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0]["series_id"], "7000001");
        assert_eq!(results[0]["series_title"], "测试短剧 & 一");
        assert_eq!(results[0]["episode_count"], 80);
        assert_eq!(results[0]["tags"], json!(["甜宠", "先婚后爱"]));
        assert_eq!(parsed.response["hasMore"], true);
        let genres = parsed.response["genres"].as_array().unwrap();
        assert_eq!(genres.len(), 2);
        assert_eq!(genres[0]["slug"], "cate_5000");
        let next = parsed.next.unwrap();
        assert_eq!(next.offset, 15);
        assert_eq!(next.session_id, "sess-1");
    }

    #[test]
    fn parse_page_rejects_stale_cursor_and_actor_rank() {
        let payload = json!({
            "code": 0,
            "data": { "video_data": [], "has_more": true, "next_offset": 0, "session_id": "s" }
        });
        let err = parse_page(&payload, "real-drama", "", 1, &cursor(), &[], "u")
            .err()
            .unwrap();
        assert_eq!(err.1, "APP_CURSOR");

        let actor = json!({
            "code": 0,
            "data": { "cell_view": { "cell_data": [{ "ugc_user_data": [{ "uid": "1" }] }], "has_more": false } }
        });
        let err = parse_page(&actor, "hot-drama", "", 1, &cursor(), &[], "u")
            .err()
            .unwrap();
        assert_eq!(err.0, "App 返回了演员榜，未作为短剧展示");
    }

    #[test]
    fn parse_page_parses_app_ranking() {
        let payload = json!({
            "code": 0,
            "data": {
                "cell_view": {
                    "cell_selector": {
                        "outer_row": { "items": [{ "is_selected": true, "selector_item_id": "human",
                            "sub_cell_selector": { "outer_row": { "items": [{ "is_selected": true, "selector_item_id": "human_hot_play" }] } } }] }
                    },
                    "cell_data": [
                        { "video_data": [{ "series_id": "7000010", "title": "真人榜第一", "content_type": 1 }, { "series_id": "7000011", "title": "漫剧", "content_type": 1004 }] }
                    ],
                    "has_more": true,
                    "next_offset": 20,
                    "session_id": "rank-sess"
                }
            }
        });
        let parsed = parse_page(&payload, "hot-real-drama", "", 1, &cursor(), &[], "u").unwrap();
        let results = parsed.response["results"].as_array().unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0]["series_id"], "7000010");
        assert_eq!(parsed.next.unwrap().session_id, "rank-sess");
    }

    #[test]
    fn catalog_cover_converts_generic_heic() {
        let out = catalog_cover("https://p9-novel.fqnovelpic.com/novel-pic/abc~tplv-resize:200:0.heic");
        assert_eq!(
            out,
            "https://p3-novel.byteimg.com/novel-pic/abc~tplv-shrink:640:0.image"
        );
    }
}

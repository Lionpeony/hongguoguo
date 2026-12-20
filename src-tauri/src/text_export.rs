//! 纯 Rust 文字导出（弹幕 / 评论 / 剧评），对齐 `src/native/text-export.js`。
//!
//! 后台导出任务在视频下载入队后运行：逐集抓取弹幕与剧评/评论并原子写入同目录 JSON 文件，
//! 完成后通过 `text-export-done` 事件回报统计结果。

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write as IoWrite;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use futures_util::stream::{self, StreamExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::downloads::DownloadsState;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::details::PublicDetailsService;
use crate::hongguo::http::build_web_client;
use crate::runtime::random_uuid_v4;

const COMMENTS_NOTICE: &str = "官网仅提供本集部分评论，暂未提供可用的公开翻页接口；更多评论请到红果短剧 App 查看。";
const REVIEWS_UNAVAILABLE_NOTICE: &str = "官网未开放本集公开评论，请到红果短剧 App 查看。";
const EXPORT_CONCURRENCY: usize = 4;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn is_hongguo_id(value: &str) -> bool {
    (6..=30).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit())
}

fn is_v1_id(value: &str) -> bool {
    match value.strip_prefix("v1_") {
        Some(rest) => {
            (6..=120).contains(&rest.len())
                && rest
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }
        None => false,
    }
}

/// 归一化导出开关：只接受布尔 true。
pub fn normalize_kinds(value: Option<&Value>) -> Value {
    let get = |key: &str| value.and_then(|v| v.get(key)).and_then(Value::as_bool) == Some(true);
    json!({
        "danmaku": get("danmaku"),
        "comments": get("comments"),
        "reviews": get("reviews"),
    })
}

fn kind_wanted(kinds: &Value, key: &str) -> bool {
    kinds.get(key).and_then(Value::as_bool) == Some(true)
}

fn is_partial(data: &Value) -> bool {
    if data.get("partial").and_then(Value::as_bool) == Some(true)
        || data.get("truncated").and_then(Value::as_bool) == Some(true)
        || data.get("source_limited").and_then(Value::as_bool) == Some(true)
    {
        return true;
    }
    let total = data.get("total").and_then(Value::as_f64).filter(|v| v.is_finite());
    let len = data
        .get("items")
        .and_then(Value::as_array)
        .map(|arr| arr.len() as f64);
    match (total, len) {
        (Some(total), Some(len)) => total > len,
        _ => false,
    }
}

fn truthy_string(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => {
            if n.as_f64() == Some(0.0) {
                String::new()
            } else {
                n.to_string()
            }
        }
        Some(Value::Bool(true)) => "true".to_string(),
        _ => String::new(),
    }
}

fn episode_index_value(ep: &ExportEpisode) -> Value {
    match ep.vid_index {
        Some(idx) => json!(idx),
        None => Value::Null,
    }
}

pub fn danmaku_doc(series_id: &str, series_title: &str, ep: &ExportEpisode, data: &Value, fetched_at: u64) -> Value {
    let episode_id = data
        .get("episode_id")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!(ep.vid));
    let source = data
        .get("source")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("official");
    let items: Vec<Value> = data
        .get("items")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|it| {
                    json!({
                        "time": it.get("time").cloned().unwrap_or(Value::Null),
                        "text": it.get("text").cloned().unwrap_or(Value::Null),
                        "color": truthy_string(it.get("color")),
                        "mode": truthy_string(it.get("mode")),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "kind": "danmaku",
        "series_id": series_id,
        "episode_id": episode_id,
        "episode_index": episode_index_value(ep),
        "series_title": series_title,
        "source": source,
        "fetched_at": fetched_at,
        "truncated": data.get("truncated").and_then(Value::as_bool) == Some(true),
        "partial": is_partial(data),
        "notice": data.get("notice").and_then(Value::as_str).unwrap_or(""),
        "items": items,
    })
}

pub fn comments_doc(series_id: &str, series_title: &str, ep: &ExportEpisode, data: &Value, fetched_at: u64) -> Value {
    let episode_id = data
        .get("episode_id")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!(ep.vid));
    let items: Vec<Value> = data
        .get("items")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|it| {
                    json!({
                        "id": it.get("id").cloned().unwrap_or(Value::Null),
                        "content": it.get("content").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "kind": "comments",
        "series_id": series_id,
        "episode_id": episode_id,
        "episode_index": episode_index_value(ep),
        "series_title": series_title,
        "fetched_at": fetched_at,
        "total": data.get("total").cloned().unwrap_or(Value::Null),
        "source_limited": data.get("source_limited").and_then(Value::as_bool) == Some(true),
        "partial": is_partial(data),
        "notice": data.get("notice").and_then(Value::as_str).unwrap_or(""),
        "items": items,
    })
}

pub fn reviews_doc(series_id: &str, series_title: &str, reviews: &Value, fetched_at: u64) -> Value {
    let items: Vec<Value> = reviews
        .get("items")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|it| {
                    json!({
                        "author": it.get("author").cloned().unwrap_or(Value::Null),
                        "avatar": truthy_string(it.get("avatar")),
                        "content": it.get("content").cloned().unwrap_or(Value::Null),
                        "created_at": it.get("created_at").cloned().unwrap_or(Value::Null),
                        "likes": it.get("likes").cloned().unwrap_or(Value::Null),
                        "rating": it.get("rating").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    json!({
        "kind": "reviews",
        "series_id": series_id,
        "series_title": series_title,
        "fetched_at": fetched_at,
        "total": reviews.get("total").cloned().unwrap_or(Value::Null),
        "partial": is_partial(reviews),
        "items": items,
    })
}

/// 将任务列表保存位置快照用于写入前校验（任务删除或迁移后不写入）。
#[derive(Clone, Debug)]
pub struct TaskSnapshot {
    pub id: String,
    pub save_path: String,
}

fn check_snapshots(app: &AppHandle, snapshots: &[TaskSnapshot]) -> Result<(), String> {
    if snapshots.is_empty() {
        return Ok(());
    }
    let state = app.state::<DownloadsState>();
    let tasks = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    for snap in snapshots {
        let Some(task) = tasks
            .iter()
            .find(|t| t.get("id").and_then(Value::as_str) == Some(snap.id.as_str()))
        else {
            return Err("导出对应下载任务已删除，未写入".to_string());
        };
        let current = task.get("savePath").and_then(Value::as_str).unwrap_or("");
        if current != snap.save_path {
            return Err("下载任务已迁移，未写入".to_string());
        }
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FileStamp {
    len: u64,
    modified_ns: u128,
    created_ns: u128,
}

fn time_ns(time: std::io::Result<SystemTime>) -> u128 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn stamp_of(md: &fs::Metadata) -> FileStamp {
    FileStamp {
        len: md.len(),
        modified_ns: time_ns(md.modified()),
        created_ns: time_ns(md.created()),
    }
}

#[derive(Clone, Debug)]
struct TargetState {
    exists: bool,
    stamp: Option<FileStamp>,
}

fn target_state(target: &Path) -> TargetState {
    match fs::symlink_metadata(target) {
        Ok(md) => {
            if !md.is_file() || md.file_type().is_symlink() {
                TargetState { exists: true, stamp: None }
            } else {
                TargetState { exists: true, stamp: Some(stamp_of(&md)) }
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            TargetState { exists: false, stamp: None }
        }
        Err(_) => TargetState { exists: true, stamp: None },
    }
}

fn target_unchanged(target: &Path, initial: &TargetState) -> bool {
    let now = target_state(target);
    if initial.exists != now.exists {
        return false;
    }
    if !initial.exists {
        return true;
    }
    match (&initial.stamp, &now.stamp) {
        (None, None) => true,
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

fn write_json_atomic(target: &Path, obj: &Value, initial: &TargetState) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "导出路径无效".to_string())?;
    let tmp = parent.join(format!(".hg-json-{}.tmp", random_uuid_v4()));
    let result = (|| -> Result<(), String> {
        if !target_unchanged(target, initial) {
            return Err("导出目标已变化，未覆盖".to_string());
        }
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&tmp).map_err(|e| e.to_string())?;
        let mut text = serde_json::to_string_pretty(obj).map_err(|e| e.to_string())?;
        text.push('\n');
        file.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        if !target_unchanged(target, initial) {
            return Err("导出目标已变化，未覆盖".to_string());
        }
        fs::rename(&tmp, target).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[derive(Clone, Debug)]
pub struct ExportEpisode {
    pub vid: String,
    pub vid_index: Option<u64>,
    pub save_path: Option<String>,
}

enum ExportKind<'a> {
    Reviews {
        series_id: &'a str,
        series_title: &'a str,
    },
    Danmaku {
        series_id: &'a str,
        series_title: &'a str,
        ep: &'a ExportEpisode,
    },
    Comments {
        series_id: &'a str,
        series_title: &'a str,
        ep: &'a ExportEpisode,
    },
}

#[derive(Debug)]
enum WriteOutcome {
    Ok { partial: bool, item_count: usize, target: String },
    Skipped { item_count: Option<usize> },
    Unavailable,
    Fail,
}

fn episode_stem(save_path: &str) -> Option<String> {
    let path = Path::new(save_path);
    if !path.is_absolute() {
        return None;
    }
    if save_path.len() >= 4 && save_path.is_char_boundary(save_path.len() - 4) {
        let tail = &save_path[save_path.len() - 4..];
        if tail.eq_ignore_ascii_case(".mp4") {
            return Some(save_path[..save_path.len() - 4].to_string());
        }
    }
    None
}

fn hash_comment_id(series_id: &str, episode_id: &str, review: &Value) -> String {
    let payload = json!([
        series_id,
        episode_id,
        review.get("author").cloned().unwrap_or(json!("")),
        review.get("created_at").cloned().unwrap_or(Value::Null),
        review.get("content").cloned().unwrap_or(json!("")),
    ]);
    let bytes = serde_json::to_vec(&payload).unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let digest = hasher.finalize();
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest.iter() {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// 对齐 `fetchEpisodeComments`：从公开详情页读取本集评论预览，支持 v1 分集编号按集序映射兜底。
async fn fetch_episode_comments(
    details: &PublicDetailsService,
    series_id: &str,
    episode_id: &str,
    episode_index: Option<u64>,
    limit: usize,
) -> Value {
    if !is_hongguo_id(series_id) || !(is_hongguo_id(episode_id) || is_v1_id(episode_id)) {
        return json!({ "success": false, "error": "评论请求编号或条数无效" });
    }
    let limit = limit.clamp(1, 30);
    let mut target_id = episode_id.to_string();
    let mut detail = details.fetch(series_id, &target_id, limit).await;
    if detail.get("success").and_then(Value::as_bool) != Some(true)
        && !is_v1_id(episode_id)
        && episode_index.map_or(false, |idx| idx >= 1)
    {
        let index = episode_index.unwrap_or(0) as usize;
        let series_detail = details.fetch(series_id, "", 1).await;
        if series_detail.get("success").and_then(Value::as_bool) == Some(true) {
            let list: Vec<String> = series_detail
                .get("public_vid_list")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let mut mapped = list.get(index.saturating_sub(1)).cloned().unwrap_or_default();
            if mapped.is_empty() && index == 1 {
                mapped = series_detail
                    .get("public_vid")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
            }
            if is_v1_id(&mapped) {
                target_id = mapped;
                detail = details.fetch(series_id, &target_id, limit).await;
            } else if !list.is_empty() && index > list.len() {
                return json!({
                    "success": false,
                    "source_limited": true,
                    "code": "EPISODE_COMMENTS_UNAVAILABLE",
                    "error": REVIEWS_UNAVAILABLE_NOTICE,
                });
            }
        }
    }
    if detail.get("success").and_then(Value::as_bool) != Some(true) {
        return detail;
    }
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    if let Some(reviews) = detail
        .get("episode_reviews")
        .and_then(|r| r.get("items"))
        .and_then(Value::as_array)
    {
        for review in reviews {
            let id = hash_comment_id(series_id, episode_id, review);
            if !seen.insert(id.clone()) {
                continue;
            }
            items.push(json!({
                "id": id,
                "content": review.get("content").cloned().unwrap_or(Value::Null),
            }));
            if items.len() >= limit {
                break;
            }
        }
    }
    let total = detail
        .get("episode_reviews")
        .and_then(|r| r.get("total"))
        .cloned()
        .unwrap_or(Value::Null);
    json!({
        "success": true,
        "series_id": series_id,
        "episode_id": episode_id,
        "items": items,
        "next_cursor": Value::Null,
        "has_more": false,
        "total": total,
        "source_limited": true,
        "notice": COMMENTS_NOTICE,
    })
}

async fn write_one(
    app: &AppHandle,
    snapshots: &[TaskSnapshot],
    target: Option<&Path>,
    kind: ExportKind<'_>,
    details: &PublicDetailsService,
    danmaku: &DanmakuService,
) -> WriteOutcome {
    let Some(target) = target else {
        return WriteOutcome::Fail;
    };
    if !target.is_absolute() {
        return WriteOutcome::Fail;
    }
    let mut retry = false;
    let initial;
    match fs::read_to_string(target) {
        Ok(text) => {
            let Ok(previous) = serde_json::from_str::<Value>(&text) else {
                return WriteOutcome::Fail;
            };
            if previous.get("partial").and_then(Value::as_bool) != Some(true) {
                let count = previous
                    .get("items")
                    .and_then(Value::as_array)
                    .map(|arr| arr.len());
                return WriteOutcome::Skipped { item_count: count };
            }
            retry = true;
            initial = target_state(target);
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            initial = TargetState { exists: false, stamp: None };
        }
        Err(_) => return WriteOutcome::Fail,
    }

    let doc = match kind {
        ExportKind::Reviews { series_id, series_title } => {
            let data = details.fetch(series_id, "", 200).await;
            let allowed = data.get("success").and_then(Value::as_bool) == Some(true)
                || (!retry && data.get("partial").and_then(Value::as_bool) == Some(true));
            if !allowed {
                return WriteOutcome::Fail;
            }
            let reviews = data.get("reviews").cloned().unwrap_or(Value::Null);
            reviews_doc(series_id, series_title, &reviews, now_ms())
        }
        ExportKind::Danmaku { series_id, series_title, ep } => {
            let data = danmaku.fetch(series_id, &ep.vid, 3000).await;
            if data.get("success").and_then(Value::as_bool) == Some(false)
                && data.get("source_limited").and_then(Value::as_bool) == Some(true)
                && data.get("code").and_then(Value::as_str) == Some("EPISODE_COMMENTS_UNAVAILABLE")
            {
                return WriteOutcome::Unavailable;
            }
            let allowed = data.get("success").and_then(Value::as_bool) == Some(true)
                || (!retry && data.get("partial").and_then(Value::as_bool) == Some(true));
            if !allowed {
                return WriteOutcome::Fail;
            }
            danmaku_doc(series_id, series_title, ep, &data, now_ms())
        }
        ExportKind::Comments { series_id, series_title, ep } => {
            let data = fetch_episode_comments(details, series_id, &ep.vid, ep.vid_index, 30).await;
            if data.get("success").and_then(Value::as_bool) == Some(false)
                && data.get("source_limited").and_then(Value::as_bool) == Some(true)
                && data.get("code").and_then(Value::as_str) == Some("EPISODE_COMMENTS_UNAVAILABLE")
            {
                return WriteOutcome::Unavailable;
            }
            let allowed = data.get("success").and_then(Value::as_bool) == Some(true)
                || (!retry && data.get("partial").and_then(Value::as_bool) == Some(true));
            if !allowed {
                return WriteOutcome::Fail;
            }
            comments_doc(series_id, series_title, ep, &data, now_ms())
        }
    };

    if check_snapshots(app, snapshots).is_err() {
        return WriteOutcome::Fail;
    }
    if write_json_atomic(target, &doc, &initial).is_err() {
        return WriteOutcome::Fail;
    }
    let partial = doc.get("partial").and_then(Value::as_bool) == Some(true);
    let item_count = doc
        .get("items")
        .and_then(Value::as_array)
        .map(|arr| arr.len())
        .unwrap_or(0);
    WriteOutcome::Ok {
        partial,
        item_count,
        target: target.to_string_lossy().to_string(),
    }
}

fn tally() -> Value {
    json!({
        "ok": 0,
        "fail": 0,
        "skipped": 0,
        "partial": 0,
        "items": 0,
        "empty": 0,
        "unavailable": 0,
    })
}

fn bump(out: &mut Value, kind: &str, field: &str, delta: u64) {
    if let Some(cell) = out.get_mut(kind).and_then(|v| v.get_mut(field)) {
        let current = cell.as_u64().unwrap_or(0);
        *cell = json!(current + delta);
    }
}

fn record(out: &mut Value, kind: &str, outcome: &WriteOutcome) {
    match outcome {
        WriteOutcome::Ok { partial, item_count, target } => {
            bump(out, kind, "ok", 1);
            bump(out, kind, "items", *item_count as u64);
            if *item_count == 0 {
                bump(out, kind, "empty", 1);
            }
            if *partial {
                bump(out, kind, "partial", 1);
            }
            let need_push = out
                .get("files")
                .and_then(Value::as_array)
                .map_or(true, |files| !files.iter().any(|f| f.as_str() == Some(target.as_str())));
            if need_push {
                if let Some(files) = out.get_mut("files").and_then(Value::as_array_mut) {
                    files.push(json!(target));
                }
            }
        }
        WriteOutcome::Skipped { item_count } => {
            bump(out, kind, "skipped", 1);
            if let Some(count) = item_count {
                bump(out, kind, "items", *count as u64);
                if *count == 0 {
                    bump(out, kind, "empty", 1);
                }
            }
        }
        WriteOutcome::Unavailable => bump(out, kind, "unavailable", 1),
        WriteOutcome::Fail => bump(out, kind, "fail", 1),
    }
}

/// 执行整剧文字导出并返回统计（`danmaku` / `comments` / `reviews` / `files`）。
pub async fn export_series_text(
    app: AppHandle,
    series_id: String,
    series_title: String,
    episodes: Vec<ExportEpisode>,
    kinds: Value,
    reviews_path: Option<PathBuf>,
    snapshots: Vec<TaskSnapshot>,
) -> Result<Value, String> {
    let mut out = json!({
        "danmaku": tally(),
        "comments": tally(),
        "reviews": tally(),
        "files": [],
    });
    let want_danmaku = kind_wanted(&kinds, "danmaku");
    let want_comments = kind_wanted(&kinds, "comments");
    let want_reviews = kind_wanted(&kinds, "reviews");
    if !want_danmaku && !want_comments && !want_reviews {
        return Ok(out);
    }
    if !is_hongguo_id(&series_id) {
        if want_danmaku {
            bump(&mut out, "danmaku", "skipped", episodes.len() as u64);
        }
        if want_comments {
            bump(&mut out, "comments", "skipped", episodes.len() as u64);
        }
        if want_reviews {
            bump(&mut out, "reviews", "skipped", 1);
        }
        return Ok(out);
    }

    let client = build_web_client()?;
    let details = std::sync::Arc::new(PublicDetailsService::new(client.clone()));
    let danmaku = std::sync::Arc::new(DanmakuService::new(client));

    if want_reviews {
        let outcome = write_one(
            &app,
            &snapshots,
            reviews_path.as_deref(),
            ExportKind::Reviews { series_id: &series_id, series_title: &series_title },
            &details,
            &danmaku,
        )
        .await;
        record(&mut out, "reviews", &outcome);
    }

    if want_danmaku || want_comments {
        let snapshots = std::sync::Arc::new(snapshots);
        let series_id = std::sync::Arc::new(series_id);
        let series_title = std::sync::Arc::new(series_title);
        let results: Vec<(Option<WriteOutcome>, Option<WriteOutcome>)> = stream::iter(
            episodes.into_iter().map(move |ep| {
                let app = app.clone();
                let details = details.clone();
                let danmaku = danmaku.clone();
                let snapshots = snapshots.clone();
                let series_id = series_id.clone();
                let series_title = series_title.clone();
                async move {
                    let stem = ep.save_path.as_deref().and_then(episode_stem);
                    let mut cell = (None, None);
                    if want_danmaku {
                        let target = stem
                            .as_ref()
                            .map(|s| PathBuf::from(format!("{}.danmaku.json", s)));
                        cell.0 = Some(
                            write_one(
                                &app,
                                &snapshots,
                                target.as_deref(),
                                ExportKind::Danmaku {
                                    series_id: series_id.as_str(),
                                    series_title: series_title.as_str(),
                                    ep: &ep,
                                },
                                &details,
                                &danmaku,
                            )
                            .await,
                        );
                    }
                    if want_comments {
                        let target = stem
                            .as_ref()
                            .map(|s| PathBuf::from(format!("{}.comments.json", s)));
                        cell.1 = Some(
                            write_one(
                                &app,
                                &snapshots,
                                target.as_deref(),
                                ExportKind::Comments {
                                    series_id: series_id.as_str(),
                                    series_title: series_title.as_str(),
                                    ep: &ep,
                                },
                                &details,
                                &danmaku,
                            )
                            .await,
                        );
                    }
                    cell
                }
            }),
        )
        .buffered(EXPORT_CONCURRENCY)
        .collect()
        .await;
        for (danmaku_outcome, comments_outcome) in results {
            if let Some(outcome) = danmaku_outcome {
                record(&mut out, "danmaku", &outcome);
            }
            if let Some(outcome) = comments_outcome {
                record(&mut out, "comments", &outcome);
            }
        }
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_ep() -> ExportEpisode {
        ExportEpisode {
            vid: "12345678".to_string(),
            vid_index: Some(3),
            save_path: Some("C:/downloads/剧/第003集.mp4".to_string()),
        }
    }

    #[test]
    fn normalizes_kinds_and_ids() {
        assert_eq!(normalize_kinds(None), json!({"danmaku": false, "comments": false, "reviews": false}));
        let k = normalize_kinds(Some(&json!({"danmaku": true, "comments": 1, "reviews": "yes"})));
        assert_eq!(k, json!({"danmaku": true, "comments": false, "reviews": false}));
        assert!(is_hongguo_id("12345678"));
        assert!(!is_hongguo_id("12345"));
        assert!(is_v1_id("v1_abcdef"));
        assert!(!is_v1_id("v1_abc"));
        assert_eq!(episode_stem("C:/downloads/a.MP4").as_deref(), Some("C:/downloads/a"));
        assert_eq!(episode_stem("relative/a.mp4"), None);
        assert_eq!(episode_stem("C:/downloads/a.mkv"), None);
    }

    #[test]
    fn builds_export_documents() {
        let ep = sample_ep();
        let danmaku = danmaku_doc(
            "12345678",
            "测试剧",
            &ep,
            &json!({
                "success": true,
                "source": "official",
                "episode_id": "12345678",
                "truncated": false,
                "partial": false,
                "notice": "",
                "items": [{"time": 1.5, "text": "好看", "color": "#FFFFFF", "mode": "scroll"}],
            }),
            1700000000000,
        );
        assert_eq!(danmaku["kind"], "danmaku");
        assert_eq!(danmaku["episode_index"], 3);
        assert_eq!(danmaku["items"][0]["text"], "好看");
        assert_eq!(danmaku["partial"], false);

        let comments = comments_doc(
            "12345678",
            "测试剧",
            &ep,
            &json!({
                "success": true,
                "episode_id": "12345678",
                "items": [{"id": "abc", "content": "评论"}],
                "total": 10,
                "source_limited": true,
                "notice": COMMENTS_NOTICE,
            }),
            1700000000000,
        );
        assert_eq!(comments["kind"], "comments");
        assert_eq!(comments["source_limited"], true);
        assert_eq!(comments["partial"], true);
        assert_eq!(comments["items"][0]["content"], "评论");

        let reviews = reviews_doc(
            "12345678",
            "测试剧",
            &json!({
                "total": 1,
                "items": [{"author": "甲", "avatar": "", "content": "剧评", "created_at": 1700000000000u64, "likes": 1, "rating": 5}],
            }),
            1700000000000,
        );
        assert_eq!(reviews["kind"], "reviews");
        assert_eq!(reviews["partial"], false);
        assert_eq!(reviews["items"][0]["author"], "甲");
    }

    #[test]
    fn hash_stable_and_partial_detection() {
        let review = json!({"author": "甲", "created_at": 1700000000000u64, "content": "剧评"});
        let a = hash_comment_id("12345678", "87654321", &review);
        let b = hash_comment_id("12345678", "87654321", &review);
        assert_eq!(a.len(), 64);
        assert_eq!(a, b);
        assert!(is_partial(&json!({"total": 5, "items": [1, 2]})));
        assert!(!is_partial(&json!({"total": 2, "items": [1, 2]})));
        assert!(is_partial(&json!({"truncated": true})));
    }
}

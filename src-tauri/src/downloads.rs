//! 纯 Rust 下载引擎：任务持久化（data.tasks.json）、并发调度、流式下载、取消/恢复/重试与进度事件。
//!
//! 对齐 Electron `main.js` 的下载队列可观察行为与 `src/components/DownloadManager.jsx` 事件协议。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write as IoWrite;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::core::NativeState;
use crate::commands::hongguo::HongguoState;
use crate::hongguo::app_playback::extract_video_model;
use crate::runtime::random_uuid_v4;

const DOWNLOAD_UA: &str =
    "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)";
const MIN_COMPLETE_BYTES: u64 = 100 * 1024;
const TRANSFER_RETRY_DELAYS_MS: [u64; 3] = [10_000, 30_000, 60_000];
const REJECTION_RETRY_DELAYS_MS: [u64; 6] = [15_000, 30_000, 60_000, 120_000, 300_000, 600_000];
const ALLOWED_MEDIA_SUFFIXES: [&str; 3] = ["qznovelvod.com", "fqnovelvod.com", "douyinvod.com"];

pub struct DownloadsState {
    pub tasks: Mutex<Vec<Value>>,
    pub running: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub queue: Mutex<Vec<String>>,
    pub active: AtomicUsize,
    pub loaded: AtomicBool,
    pub shutdown: AtomicBool,
}

impl DownloadsState {
    pub fn new() -> Self {
        Self {
            tasks: Mutex::new(Vec::new()),
            running: Mutex::new(HashMap::new()),
            queue: Mutex::new(Vec::new()),
            active: AtomicUsize::new(0),
            loaded: AtomicBool::new(false),
            shutdown: AtomicBool::new(false),
        }
    }
}

static RETRY_GENERATIONS: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

fn retry_generations() -> &'static Mutex<HashMap<String, u64>> {
    RETRY_GENERATIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
    crate::runtime::current_timestamp_ms()
}

fn state(app: &AppHandle) -> tauri::State<'_, DownloadsState> {
    app.state::<DownloadsState>()
}

fn tasks_path(app: &AppHandle) -> PathBuf {
    app.state::<NativeState>()
        .paths
        .user_data
        .join("data.tasks.json")
}

fn read_tasks_file(path: &Path) -> Vec<Value> {
    let raw = fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    raw.as_ref()
        .and_then(|v| {
            v.as_array()
                .or_else(|| v.get("tasks").and_then(Value::as_array))
        })
        .cloned()
        .unwrap_or_default()
}

pub(crate) fn write_json_atomic(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    {
        let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        file.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        let _ = file.sync_all();
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(path);
        fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn persist(app: &AppHandle) -> Result<(), String> {
    let list = state(app)
        .tasks
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    write_json_atomic(&tasks_path(app), &Value::Array(list))
}

fn emit_queue_changed(app: &AppHandle, action: &str) {
    let _ = app.emit("download-queue-changed", json!({ "action": action }));
}

/// 启动装载：与 Electron `loadDownloadTasks()` 一致，中断任务标记为失败并保留记录。
pub fn on_startup(app: &AppHandle) {
    let st = state(app);
    if st.loaded.swap(true, Ordering::SeqCst) {
        return;
    }
    let mut list = read_tasks_file(&tasks_path(app));
    list.sort_by(|a, b| {
        let at = a.get("startTime").and_then(Value::as_u64).unwrap_or(0);
        let bt = b.get("startTime").and_then(Value::as_u64).unwrap_or(0);
        bt.cmp(&at)
    });
    let mut changed = false;
    for task in list.iter_mut() {
        let status = task.get("status").and_then(Value::as_str).unwrap_or("").to_string();
        let in_progress = status == "downloading" || status == "pending";
        if let Some(obj) = task.as_object_mut() {
            if in_progress {
                obj.insert("status".to_string(), json!("failed"));
                obj.insert("error".to_string(), json!("应用关闭时任务中断"));
                changed = true;
            }
            if status != "completed" {
                obj.insert("qualityNotice".to_string(), json!(""));
            }
        }
    }
    *st.tasks.lock().unwrap_or_else(|e| e.into_inner()) = list;
    if changed {
        let _ = persist(app);
    }
}

pub fn on_settings_saved(app: &AppHandle) {
    if state(app).loaded.load(Ordering::SeqCst) {
        pump(app);
    }
}

pub fn shutdown(app: &AppHandle) -> Result<(), String> {
    let st = state(app);
    st.shutdown.store(true, Ordering::SeqCst);
    for (_, cancel) in st.running.lock().unwrap_or_else(|e| e.into_inner()).iter() {
        cancel.store(true, Ordering::SeqCst);
    }
    Ok(())
}

pub fn tasks_snapshot(app: &AppHandle) -> Vec<Value> {
    state(app)
        .tasks
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

fn find_task(app: &AppHandle, id: &str) -> Option<Value> {
    state(app)
        .tasks
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .find(|t| t.get("id").and_then(Value::as_str) == Some(id))
        .cloned()
}

fn patch_task<F: FnOnce(&mut serde_json::Map<String, Value>)>(app: &AppHandle, id: &str, f: F) -> bool {
    let st_ref = state(app);
    let mut list = st_ref.tasks.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(task) = list
        .iter_mut()
        .find(|t| t.get("id").and_then(Value::as_str) == Some(id))
    {
        if let Some(obj) = task.as_object_mut() {
            f(obj);
            return true;
        }
    }
    false
}

fn hg_info(task: &Value) -> &Value {
    task.get("hongguoInfo").unwrap_or(&Value::Null)
}

fn hg_string(task: &Value, key: &str) -> String {
    match hg_info(task).get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn hg_u64(task: &Value, key: &str) -> u64 {
    hg_info(task)
        .get(key)
        .and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_f64().map(|f| f as u64))
                .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
        })
        .unwrap_or(0)
}

pub fn normalize_download_quality(value: Option<&str>) -> &'static str {
    match value.map(str::trim) {
        Some("1080p") | Some("1080P") => "1080p",
        Some("720p") | Some("720P") => "720p",
        Some("540p") | Some("540P") => "540p",
        Some("360p") | Some("360P") => "360p",
        _ => "auto",
    }
}

// ===== 文件名与目录规则（对齐 main.js） =====

pub fn sanitize_folder_name(name: &str) -> String {
    let mut cleaned: String = name
        .chars()
        .filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') && !(*c as u32) < 0x20)
        .collect();
    while cleaned.starts_with(' ') {
        cleaned.remove(0);
    }
    cleaned = cleaned.chars().take(80).collect();
    let trimmed_len = cleaned.trim_end_matches(['.', ' ']).len();
    cleaned.truncate(trimmed_len);
    let upper = cleaned.to_ascii_uppercase();
    let base = upper.split('.').next().unwrap_or("").to_string();
    let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && base.as_bytes()[3].is_ascii_digit()
            && base.as_bytes()[3] != b'0');
    if reserved {
        cleaned = format!("_{}", cleaned);
        let trimmed_len = cleaned.trim_end_matches(['.', ' ']).len();
        cleaned.truncate(trimmed_len);
    }
    cleaned
}

pub fn short_hash(input: &str, hex_len: usize) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(input.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
    hex.chars().take(hex_len).collect()
}

fn render_name(format: &str, series_title: &str, vid_index: u64, ep_title: &str) -> Option<String> {
    let fmt = format.trim();
    if fmt.is_empty() {
        return None;
    }
    let index_str = format!("{}", vid_index);
    let mut expanded = String::new();
    let mut chars = fmt.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '剧' {
            let mut rest: String = chars.clone().take(1).collect();
            if rest == "名" {
                chars.next();
                expanded.push_str(series_title.trim());
                continue;
            }
            rest.clear();
        }
        if ch == '集' {
            let rest: String = chars.clone().take(1).collect();
            if rest == "数" {
                chars.next();
                expanded.push_str(&index_str);
                continue;
            }
        }
        if ch == '标' {
            let rest: String = chars.clone().take(1).collect();
            if rest == "题" {
                chars.next();
                expanded.push_str(ep_title.trim());
                continue;
            }
        }
        expanded.push(ch);
    }
    // 英文变量替换：series_title / vid_index / ep_title
    let vars: [(&str, String); 3] = [
        ("series_title", series_title.trim().to_string()),
        ("vid_index", index_str.clone()),
        ("ep_title", ep_title.trim().to_string()),
    ];
    let bytes: Vec<char> = expanded.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() || bytes[i] == '_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == '_') {
                i += 1;
            }
            let token: String = bytes[start..i].iter().collect();
            let mut replaced = false;
            for (name, value) in &vars {
                if token.eq_ignore_ascii_case(name) {
                    out.push_str(value);
                    replaced = true;
                    break;
                }
            }
            if !replaced {
                out.push_str(&token);
            }
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    let mut name: String = out
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 0x20 {
                '_'
            } else {
                c
            }
        })
        .collect();
    let collapsed: Vec<&str> = name.split_whitespace().collect();
    name = collapsed.join(" ");
    let trimmed_len = name.trim_end_matches(['.', ' ']).len();
    name.truncate(trimmed_len);
    if name.is_empty() {
        return None;
    }
    let upper = name.to_ascii_uppercase();
    let base = upper.split('.').next().unwrap_or("").to_string();
    let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && base.as_bytes()[3].is_ascii_digit()
            && base.as_bytes()[3] != b'0');
    if reserved {
        name = format!("_{}", name);
        let trimmed_len = name.trim_end_matches(['.', ' ']).len();
        name.truncate(trimmed_len);
    }
    Some(name)
}

fn unique_episode_filename(settings: &Value, title: &str, vid_index: u64, ep_title: &str) -> String {
    let index = format!("{:03}", vid_index);
    let format = settings
        .get("name_format")
        .and_then(Value::as_str)
        .unwrap_or("");
    let rendered = render_name(format, title, vid_index, ep_title).unwrap_or_else(|| title.to_string());
    let has_index_token = format.contains("集数") || format.contains("vid_index");
    if has_index_token {
        format!("{}.mp4", rendered)
    } else {
        format!("{}_第{}集.mp4", rendered, index)
    }
}

pub fn series_download_dir(root: &Path, series_id: &str, series_title: &str) -> PathBuf {
    let title = {
        let s = sanitize_folder_name(series_title);
        if s.is_empty() {
            "未命名短剧".to_string()
        } else {
            s
        }
    };
    let sid = series_id.to_string();
    let category = if sid.starts_with("dramabox:") {
        "DramaBox"
    } else if sid.starts_with("reelshort:") {
        "ReelShort"
    } else if sid.starts_with("hema:") {
        "河马短剧"
    } else if sid.starts_with("xifan:") {
        "西饭短剧"
    } else {
        "红果短剧"
    };
    root.join(category).join(format!("{}-{}", title, short_hash(&sid, 12)))
}

fn default_root(app: &AppHandle) -> PathBuf {
    let native = app.state::<NativeState>();
    let settings = native.store.get_section("settings");
    settings
        .get("root")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| native.paths.downloads.clone())
}

// ===== 调度 =====

pub fn queue_status(app: &AppHandle) -> Value {
    let st = state(app);
    let active = st.active.load(Ordering::SeqCst);
    let queued = st.queue.lock().unwrap_or_else(|e| e.into_inner()).len();
    let max = crate::runtime::max_concurrent_downloads(&app.state::<NativeState>());
    json!({ "active": active, "queued": queued, "maxConcurrent": max })
}

pub fn enqueue_ids(app: &AppHandle, ids: &[String]) {
    {
        let st = state(app);
        let mut queue = st.queue.lock().unwrap_or_else(|e| e.into_inner());
        for id in ids {
            if !queue.iter().any(|q| q == id) {
                queue.push(id.clone());
            }
        }
    }
    pump(app);
}

pub fn pump(app: &AppHandle) {
    let st = state(app);
    if st.shutdown.load(Ordering::SeqCst) || !st.loaded.load(Ordering::SeqCst) {
        return;
    }
    let max = crate::runtime::max_concurrent_downloads(&app.state::<NativeState>());
    loop {
        if st.active.load(Ordering::SeqCst) >= max {
            break;
        }
        let next_id = {
            let mut queue = st.queue.lock().unwrap_or_else(|e| e.into_inner());
            let running_paths: HashSet<String> = {
                let running = st.running.lock().unwrap_or_else(|e| e.into_inner());
                let tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
                running
                    .keys()
                    .filter_map(|id| {
                        tasks
                            .iter()
                            .find(|t| t.get("id").and_then(Value::as_str) == Some(id.as_str()))
                            .and_then(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
                    })
                    .collect()
            };
            // 找到第一个状态仍为 pending 且目标路径未被运行中任务占用的排队项
            let mut chosen = None;
            let tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
            let mut idx = 0;
            while idx < queue.len() {
                let id = queue[idx].clone();
                let task = tasks
                    .iter()
                    .find(|t| t.get("id").and_then(Value::as_str) == Some(id.as_str()));
                let ok = task
                    .map(|t| {
                        t.get("status").and_then(Value::as_str) == Some("pending")
                            && !t
                                .get("savePath")
                                .and_then(Value::as_str)
                                .map_or(false, |p| running_paths.contains(p))
                    })
                    .unwrap_or(false);
                if ok {
                    chosen = Some(queue.remove(idx));
                    break;
                }
                if task.is_none() || task.and_then(|t| t.get("status").and_then(Value::as_str)) != Some("pending") {
                    queue.remove(idx);
                    continue;
                }
                idx += 1;
            }
            chosen
        };
        let Some(id) = next_id else { break };
        let cancel = Arc::new(AtomicBool::new(false));
        if st.running.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), cancel.clone()).is_none() {
            st.active.fetch_add(1, Ordering::SeqCst);
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                run_task(app_clone.clone(), id.clone(), cancel).await;
                let st = state(&app_clone);
                st.running.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                st.active.fetch_sub(1, Ordering::SeqCst);
                pump(&app_clone);
            });
        }
    }
}

// ===== 任务执行 =====

#[derive(Clone)]
struct StreamCandidate {
    url: String,
    width: u64,
    height: u64,
    quality: String,
    codec: String,
    content_key: Option<[u8; 16]>,
}

struct ResolvedStream {
    candidates: Vec<StreamCandidate>,
}

enum RunOutcome {
    Completed { size: u64, actual_quality: String, notice: String, source_provider: String },
    Stopped,
    Failed { code: String, message: String, status: Option<u16>, no_retry: bool },
}

fn is_allowed_media_host(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    ALLOWED_MEDIA_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{}", suffix)))
}

fn content_type_for(vid_content_type: &str) -> &'static str {
    let ct = vid_content_type.trim();
    if ct.is_empty() || ct == "1004" {
        "short_drama"
    } else if ct == "short_drama" || ct == "video" || ct == "short_play" {
        static_map_content_type(ct)
    } else {
        "short_drama"
    }
}

fn static_map_content_type(ct: &str) -> &'static str {
    match ct {
        "video" => "video",
        "short_play" => "short_play",
        _ => "short_drama",
    }
}

async fn resolve_stream(app: &AppHandle, task: &Value) -> Result<ResolvedStream, (String, String, bool)> {
    let vid = hg_string(task, "vid");
    if vid.is_empty() || !vid.bytes().all(|b| b.is_ascii_digit()) || vid.len() > 30 {
        return Err((
            "UNSUPPORTED_SOURCE".to_string(),
            "该片源暂不支持下载，请使用红果官方片源".to_string(),
            true,
        ));
    }
    let content_type = content_type_for(&hg_string(task, "content_type"));
    let quality = normalize_download_quality(task.get("downloadQuality").and_then(Value::as_str));
    let hg = app.state::<HongguoState>();
    let mut last_err = String::new();
    let mut model_opt = None;
    for attempt in 0..2 {
        match hg.app_playback.fetch_multi_video_model(&vid, content_type).await {
            Ok(raw) => match extract_video_model(&raw, content_type, &vid) {
                Ok(model) => {
                    model_opt = Some(model);
                    break;
                }
                Err(err) => {
                    last_err = err;
                    if attempt == 0 {
                        // 尝试用备用 content_type 再次解析同一响应
                        if let Ok(alt) = extract_video_model(&raw, "short_drama", &vid) {
                            model_opt = Some(alt);
                            break;
                        }
                    }
                }
            },
            Err(err) => last_err = err,
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    }
    let Some(model) = model_opt else {
        let message = match last_err.as_str() {
            "BUSINESS_REJECTED" => "红果接口拒绝了本次取源请求".to_string(),
            "MISSING_MODEL" | "INVALID_RESPONSE" | "EMPTY_RESPONSE" => "未获取到本集片源模型".to_string(),
            other if other.ends_with("：BUSINESS_REJECTED") => "红果接口拒绝了本次取源请求".to_string(),
            other if other.ends_with("：MISSING_MODEL") || other.ends_with("：INVALID_RESPONSE") => {
                "未获取到本集片源模型".to_string()
            }
            other => format!("获取片源失败：{}", other),
        };
        return Err(("SOURCE_UNAVAILABLE".to_string(), message, false));
    };
    let parsed = hg
        .app_playback
        .resolve_model_streams(&model, &vid, true, Some(quality), quality != "auto")
        .await
        .map_err(|err| {
            let message = match err.as_str() {
                "NO_COMPATIBLE_SOURCE" => "本集暂未提供兼容的 H.264/HEVC 片源".to_string(),
                "NO_COMPATIBLE_SOURCE: ByteVC2 only" => {
                    "本集仅提供播放器不支持的 ByteVC2 编码，当前无法下载，请在官方 App 观看".to_string()
                }
                other if other.starts_with("NO_COMPATIBLE_SOURCE") => {
                    "本集暂未提供兼容的 H.264/HEVC 片源".to_string()
                }
                other if other.starts_with("QUALITY_UNAVAILABLE") => {
                    format!("本集暂无满足 {} 的片源", quality.to_uppercase())
                }
                "SECURITY_BLOCKED" => "片源地址校验未通过（非受支持的红果 CDN 域名）".to_string(),
                _ => "本集片源地址或密钥无法解析".to_string(),
            };
            ("SOURCE_UNAVAILABLE".to_string(), message, true)
        })?;
    let variants = parsed
        .get("variants")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let variant_items: Vec<Value> = if variants.is_empty() {
        vec![parsed.clone()]
    } else {
        variants
    };
    let mut candidates: Vec<StreamCandidate> = Vec::new();
    for item in variant_items {
        let url = item
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if url.is_empty() {
            continue;
        }
        let raw_key = item
            .get("contentKey")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        let content_key = if raw_key.is_empty() {
            None
        } else {
            match crate::hongguo::mp4_decrypt::parse_content_key(raw_key) {
                Some(k) => Some(k),
                None => continue,
            }
        };
        candidates.push(StreamCandidate {
            url,
            width: item.get("width").and_then(Value::as_u64).unwrap_or(0),
            height: item.get("height").and_then(Value::as_u64).unwrap_or(0),
            quality: item
                .get("quality")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            codec: item
                .get("codec")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            content_key,
        });
    }
    if candidates.is_empty() {
        return Err((
            "SOURCE_UNAVAILABLE".to_string(),
            "未获取到有效下载地址".to_string(),
            true,
        ));
    }
    Ok(ResolvedStream { candidates })
}

fn pixels_from(candidate: &StreamCandidate) -> u64 {
    if candidate.width > 0 && candidate.height > 0 {
        candidate.width.min(candidate.height)
    } else {
        let digits: String = candidate
            .quality
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        digits.parse::<u64>().unwrap_or(0)
    }
}

fn emit_progress(app: &AppHandle, id: &str, progress: u64, received: u64, total: u64, notice: Option<&str>) {
    let mut payload = json!({
        "id": id,
        "progress": progress,
        "receivedBytes": received,
        "totalBytes": total,
    });
    if let Some(n) = notice {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("qualityNotice".to_string(), json!(n));
        }
    }
    let _ = app.emit("download-progress", payload);
}

fn basic_mp4_ok(path: &Path) -> Result<u64, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let size = meta.len();
    if size <= MIN_COMPLETE_BYTES {
        return Err("视频下载不完整，请重试".to_string());
    }
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut head = [0u8; 64];
    let n = std::io::Read::read(&mut file, &mut head).unwrap_or(0);
    let has_box = head[..n].windows(4).any(|w| w == b"ftyp" || w == b"moov" || w == b"mdat");
    if !has_box {
        return Err("下载的文件不是有效 MP4 视频，请重试".to_string());
    }
    Ok(size)
}

async fn download_to_file(
    client: &reqwest::Client,
    url: &str,
    part_path: &Path,
    cancel: &Arc<AtomicBool>,
    on_progress: &(dyn Fn(u64, u64) + Send + Sync),
) -> Result<u64, RunOutcome> {
    let parsed = reqwest::Url::parse(url).map_err(|_| RunOutcome::Failed {
        code: "INVALID_URL".to_string(),
        message: "无效的下载地址".to_string(),
        status: None,
        no_retry: true,
    })?;
    let resp = client
        .get(parsed.clone())
        .header("User-Agent", DOWNLOAD_UA)
        .header("Accept", "*/*")
        .header("Accept-Encoding", "identity")
        .send()
        .await
        .map_err(|err| RunOutcome::Failed {
            code: if err.is_timeout() { "ETIMEDOUT".to_string() } else { "NETWORK_ERROR".to_string() },
            message: format!("片源请求失败：{}", err),
            status: None,
            no_retry: false,
        })?;
    let status = resp.status();
    if !(status.is_success()) {
        let code = status.as_u16();
        let retryable_rejection = code == 403 || code == 429;
        return Err(RunOutcome::Failed {
            code: if retryable_rejection { "DEVICE_REGISTRATION_FAILED".to_string() } else { format!("HTTP_{}", code) },
            message: format!("片源请求失败（HTTP {}），请重新连接片源", code),
            status: Some(code),
            no_retry: !(retryable_rejection || (500..=599).contains(&code) || code == 404 || code == 410 || code == 408),
        });
    }
    if !is_allowed_media_host(&resp.url()) {
        return Err(RunOutcome::Failed {
            code: "ERR_WEB_MEDIA_ADDRESS".to_string(),
            message: "片源跳转地址非受支持的红果 CDN 域名，已拒绝下载".to_string(),
            status: None,
            no_retry: true,
        });
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if content_type.contains("text/html") || content_type.contains("application/json") {
        return Err(RunOutcome::Failed {
            code: "MEDIA_TRANSFER_ERROR".to_string(),
            message: "片源返回了错误页面，请重新获取片源".to_string(),
            status: Some(status.as_u16()),
            no_retry: false,
        });
    }
    let total = resp.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(part_path)
        .await
        .map_err(|err| RunOutcome::Failed {
            code: "LOCAL_IO_ERROR".to_string(),
            message: format!("无法创建下载文件：{}", err),
            status: None,
            no_retry: true,
        })?;
    let mut stream = resp.bytes_stream();
    let mut received: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    loop {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = tokio::fs::remove_file(part_path).await;
            return Err(RunOutcome::Stopped);
        }
        let chunk = tokio::select! {
            biased;
            _ = tokio::time::sleep(Duration::from_millis(200)) => {
                if cancel.load(Ordering::SeqCst) { continue; }
                continue;
            }
            next = stream.next() => next,
        };
        let Some(chunk) = chunk else { break };
        let bytes = match chunk {
            Ok(b) => b,
            Err(_) => {
                drop(file);
                let _ = tokio::fs::remove_file(part_path).await;
                return Err(RunOutcome::Failed {
                    code: "MEDIA_TRANSFER_ERROR".to_string(),
                    message: "视频下载不完整，请重试".to_string(),
                    status: None,
                    no_retry: false,
                });
            }
        };
        if bytes.is_empty() {
            continue;
        }
        if tokio::io::AsyncWriteExt::write_all(&mut file, &bytes).await.is_err() {
            drop(file);
            let _ = tokio::fs::remove_file(part_path).await;
            return Err(RunOutcome::Failed {
                code: "LOCAL_IO_ERROR".to_string(),
                message: "写入下载文件失败，请检查磁盘空间或目录权限".to_string(),
                status: None,
                no_retry: true,
            });
        }
        received += bytes.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(150) {
            last_emit = Instant::now();
            let progress = if total > 0 {
                ((received as u128 * 100 / total as u128).min(99)) as u64
            } else {
                0
            };
            on_progress(progress, received);
        }
    }
    let _ = tokio::io::AsyncWriteExt::flush(&mut file).await;
    drop(file);
    if received == 0 || (total > 0 && received != total) {
        let _ = tokio::fs::remove_file(part_path).await;
        return Err(RunOutcome::Failed {
            code: "MEDIA_TRANSFER_ERROR".to_string(),
            message: "视频下载不完整，请重试".to_string(),
            status: None,
            no_retry: false,
        });
    }
    Ok(received)
}

async fn execute_task(app: &AppHandle, id: &str, cancel: &Arc<AtomicBool>) -> Option<RunOutcome> {
    let mut task = find_task(app, id)?;
    if task.get("status").and_then(Value::as_str) != Some("pending") {
        return None;
    }
    let vid = hg_string(&task, "vid");
    let series_id = hg_string(&task, "series_id");
    let series_title = hg_string(&task, "series_title");
    let vid_index = hg_u64(&task, "vid_index");
    let ep_title = hg_string(&task, "ep_title");
    if vid.is_empty() {
        return Some(RunOutcome::Failed {
            code: "INVALID_TASK".to_string(),
            message: "下载任务缺少视频编号".to_string(),
            status: None,
            no_retry: true,
        });
    }
    let native = app.state::<NativeState>();
    let settings = native.store.get_section("settings");
    let download_quality = normalize_download_quality(task.get("downloadQuality").and_then(Value::as_str)).to_string();
    // 补全保存路径
    let mut save_path = PathBuf::from(task.get("savePath").and_then(Value::as_str).unwrap_or(""));
    if save_path.as_os_str().is_empty() {
        let root = default_root(app);
        let custom_dir = task
            .get("customDir")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty());
        let dir = match custom_dir {
            Some(d) => PathBuf::from(d),
            None => series_download_dir(&root, &series_id, &series_title),
        };
        let filename = unique_episode_filename(&settings, &series_title, vid_index, &ep_title);
        save_path = dir.join(&filename);
        let sp = save_path.to_string_lossy().to_string();
        patch_task(app, id, |obj| {
            obj.insert("savePath".to_string(), json!(sp));
            obj.insert("customDir".to_string(), json!(dir.to_string_lossy()));
            obj.insert("filename".to_string(), json!(filename));
        });
        task = find_task(app, id)?;
    }
    if let Some(parent) = save_path.parent() {
        if let Err(err) = fs::create_dir_all(parent) {
            return Some(RunOutcome::Failed {
                code: "LOCAL_IO_ERROR".to_string(),
                message: format!("无法创建下载目录：{}", err),
                status: None,
                no_retry: true,
            });
        }
    }
    // 已有完整文件：无需重复下载
    if save_path.is_file() {
        match basic_mp4_ok(&save_path) {
            Ok(size) => {
                let notice = if let Some(existing) = task.get("qualityNotice").and_then(Value::as_str) {
                    existing.replace("正在下载", "已下载")
                } else {
                    String::new()
                };
                let actual = task
                    .get("actualQuality")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                return Some(RunOutcome::Completed {
                    size,
                    actual_quality: actual,
                    notice,
                    source_provider: "local".to_string(),
                });
            }
            Err(err) => {
                return Some(RunOutcome::Failed {
                    code: "MEDIA_DECODE_ERROR".to_string(),
                    message: format!("{}；已有文件不完整，请先自行检查或移除", err),
                    status: None,
                    no_retry: true,
                });
            }
        }
    }

    // 标记 downloading 并广播进度
    let _ = patch_task(app, id, |obj| {
        obj.insert("status".to_string(), json!("downloading"));
        obj.insert("cancelled".to_string(), json!(false));
        obj.insert("progress".to_string(), json!(0));
        obj.remove("retryAt");
        obj.remove("error");
        obj.remove("qualityNotice");
        obj.remove("actualQuality");
        obj.remove("sourceProvider");
    });
    let _ = persist(app);
    emit_progress(app, id, 0, 0, 0, Some(""));

    let target_pixels: u64 = if download_quality == "auto" {
        0
    } else {
        download_quality.trim_end_matches('p').parse::<u64>().unwrap_or(0)
    };

    let mut notice = String::new();
    let resolved = match resolve_stream(app, &task).await {
        Ok(r) => r,
        Err((code, message, no_retry)) => {
            return Some(RunOutcome::Failed { code, message, status: None, no_retry });
        }
    };
    let first_candidate = resolved.candidates.first().cloned().unwrap();
    let pixels = pixels_from(&first_candidate);
    if download_quality != "auto" && pixels > 0 && pixels < target_pixels {
        notice = format!(
            "正在下载更低质量片源：{}P（原选 {}）",
            pixels,
            download_quality.to_uppercase()
        );
        let _ = patch_task(app, id, |obj| {
            obj.insert("qualityNotice".to_string(), json!(notice));
        });
        emit_progress(app, id, 0, 0, 0, Some(&notice));
    }
    let actual_quality_first = if pixels > 0 {
        format!("{}p", pixels)
    } else {
        first_candidate.quality.clone()
    };

    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::limited(4))
        .build()
    {
        Ok(c) => c,
        Err(err) => {
            return Some(RunOutcome::Failed {
                code: "HTTP_CLIENT_ERROR".to_string(),
                message: format!("创建下载客户端失败：{}", err),
                status: None,
                no_retry: true,
            });
        }
    };
    let part_path = save_path.with_extension("mp4.part");
    let _ = fs::remove_file(&part_path);
    let progress_app = app.clone();
    let progress_id = id.to_string();
    let on_progress = move |progress: u64, received: u64| {
        let _ = patch_task(&progress_app, &progress_id, |obj| {
            obj.insert("progress".to_string(), json!(progress));
            obj.insert("receivedBytes".to_string(), json!(received));
        });
        let total = find_task(&progress_app, &progress_id)
            .and_then(|t| t.get("totalBytes").and_then(Value::as_u64))
            .unwrap_or(0);
        emit_progress(&progress_app, &progress_id, progress, received, total, None);
    };
    // 依次尝试所有候选地址（备用线路 / 其他编码），首个成功下载的候选进入解密与落盘阶段。
    let mut last_failure: Option<RunOutcome> = None;
    let mut downloaded: Option<(u64, StreamCandidate)> = None;
    for candidate in &resolved.candidates {
        if cancel.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&part_path);
            return Some(RunOutcome::Stopped);
        }
        let _ = fs::remove_file(&part_path);
        match download_to_file(&client, &candidate.url, &part_path, cancel, &on_progress).await {
            Ok(received) => {
                downloaded = Some((received, candidate.clone()));
                break;
            }
            Err(RunOutcome::Stopped) => {
                let _ = fs::remove_file(&part_path);
                return Some(RunOutcome::Stopped);
            }
            Err(outcome) => {
                let _ = fs::remove_file(&part_path);
                last_failure = Some(outcome);
            }
        }
    }
    let Some((received, candidate)) = downloaded else {
        return last_failure.or(Some(RunOutcome::Failed {
            code: "MEDIA_TRANSFER_ERROR".to_string(),
            message: "视频下载失败，请重试".to_string(),
            status: None,
            no_retry: false,
        }));
    };
    if cancel.load(Ordering::SeqCst) {
        let _ = fs::remove_file(&part_path);
        return Some(RunOutcome::Stopped);
    }
    let chosen_pixels = pixels_from(&candidate);
    let actual_quality = if chosen_pixels > 0 {
        format!("{}p", chosen_pixels)
    } else if !candidate.quality.is_empty() {
        candidate.quality.clone()
    } else {
        actual_quality_first.clone()
    };

    // 内容密钥（CENC-AES-CTR）加密片源：完整下载后在落盘前解密，绝不以加密字节冒充完成文件。
    if let Some(key) = candidate.content_key {
        emit_progress(app, id, 99, received, received, Some("正在解密视频"));
        let enc_bytes = match fs::read(&part_path) {
            Ok(b) => b,
            Err(err) => {
                let _ = fs::remove_file(&part_path);
                return Some(RunOutcome::Failed {
                    code: "LOCAL_IO_ERROR".to_string(),
                    message: format!("读取待解密文件失败：{}", err),
                    status: None,
                    no_retry: true,
                });
            }
        };
        let dec_result = tokio::task::spawn_blocking(move || {
            crate::hongguo::mp4_decrypt::decrypt_mp4_buffer(enc_bytes, &key)
        })
        .await;
        let decrypted = match dec_result {
            Ok(Ok(buf)) => buf,
            Ok(Err(message)) => {
                let _ = fs::remove_file(&part_path);
                return Some(RunOutcome::Failed {
                    code: "MEDIA_DECODE_ERROR".to_string(),
                    message: format!("视频解密失败：{}", message),
                    status: None,
                    no_retry: false,
                });
            }
            Err(err) => {
                let _ = fs::remove_file(&part_path);
                return Some(RunOutcome::Failed {
                    code: "MEDIA_DECODE_ERROR".to_string(),
                    message: format!("视频解密任务异常：{}", err),
                    status: None,
                    no_retry: false,
                });
            }
        };
        if cancel.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&part_path);
            return Some(RunOutcome::Stopped);
        }
        let dec_path = save_path.with_extension("mp4.dec.tmp");
        let _ = fs::remove_file(&dec_path);
        if let Err(err) = fs::write(&dec_path, &decrypted) {
            let _ = fs::remove_file(&dec_path);
            let _ = fs::remove_file(&part_path);
            return Some(RunOutcome::Failed {
                code: "LOCAL_IO_ERROR".to_string(),
                message: format!("写入解密后的视频失败：{}", err),
                status: None,
                no_retry: true,
            });
        }
        drop(decrypted);
        let _ = fs::remove_file(&part_path);
        return match basic_mp4_ok(&dec_path) {
            Ok(size) => {
                if save_path.exists() {
                    let _ = fs::remove_file(&save_path);
                }
                if let Err(err) = fs::rename(&dec_path, &save_path) {
                    let _ = fs::remove_file(&dec_path);
                    return Some(RunOutcome::Failed {
                        code: "LOCAL_IO_ERROR".to_string(),
                        message: format!("保存下载文件失败：{}", err),
                        status: None,
                        no_retry: true,
                    });
                }
                Some(RunOutcome::Completed {
                    size,
                    actual_quality,
                    notice,
                    source_provider: candidate.codec.clone(),
                })
            }
            Err(message) => {
                let _ = fs::remove_file(&dec_path);
                Some(RunOutcome::Failed {
                    code: "MEDIA_DECODE_ERROR".to_string(),
                    message,
                    status: None,
                    no_retry: false,
                })
            }
        };
    }

    match basic_mp4_ok(&part_path) {
        Ok(size) => {
            if save_path.exists() {
                let _ = fs::remove_file(&save_path);
            }
            if let Err(err) = fs::rename(&part_path, &save_path) {
                let _ = fs::remove_file(&part_path);
                return Some(RunOutcome::Failed {
                    code: "LOCAL_IO_ERROR".to_string(),
                    message: format!("保存下载文件失败：{}", err),
                    status: None,
                    no_retry: true,
                });
            }
            Some(RunOutcome::Completed {
                size,
                actual_quality: actual_quality_first,
                notice,
                source_provider: candidate.codec.clone(),
            })
        }
        Err(message) => {
            let _ = fs::remove_file(&part_path);
            Some(RunOutcome::Failed {
                code: "MEDIA_DECODE_ERROR".to_string(),
                message,
                status: None,
                no_retry: false,
            })
        }
    }
}

fn arm_retry(app: &AppHandle, id: &str, retry_at: u64, attempt: u64) {
    let gen = {
        let mut map = retry_generations().lock().unwrap_or_else(|e| e.into_inner());
        let entry = map.entry(id.to_string()).or_insert(0);
        *entry += 1;
        *entry
    };
    let _ = attempt;
    let app_clone = app.clone();
    let id_owned = id.to_string();
    let delay = retry_at.saturating_sub(now_ms());
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(delay.max(1000)));
        let map = retry_generations().lock().unwrap_or_else(|e| e.into_inner());
        if map.get(&id_owned).copied() != Some(gen) {
            return;
        }
        drop(map);
        let ready = patch_task(&app_clone, &id_owned, |obj| {
            let same_retry = obj.get("retryAt").and_then(Value::as_u64) == Some(retry_at);
            let failed = obj.get("status").and_then(Value::as_str) == Some("failed");
            if same_retry && failed {
                obj.insert("status".to_string(), json!("pending"));
                obj.insert("progress".to_string(), json!(0));
                obj.insert("receivedBytes".to_string(), json!(0));
                obj.insert("totalBytes".to_string(), json!(0));
                obj.insert("cancelled".to_string(), json!(false));
                obj.remove("error");
            } else {
                obj.insert("__skip__".to_string(), json!(true));
            }
        });
        if ready {
            let skipped = state(&app_clone)
                .tasks
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .iter()
                .find(|t| t.get("id").and_then(Value::as_str) == Some(id_owned.as_str()))
                .and_then(|t| t.get("__skip__").and_then(Value::as_bool))
                .unwrap_or(true);
            if skipped {
                patch_task(&app_clone, &id_owned, |obj| {
                    obj.remove("__skip__");
                });
                return;
            }
            patch_task(&app_clone, &id_owned, |obj| {
                obj.remove("__skip__");
            });
            let _ = persist(&app_clone);
            emit_queue_changed(&app_clone, "auto-retry");
            enqueue_ids(&app_clone, &[id_owned]);
        }
    });
}

async fn run_task(app: AppHandle, id: String, cancel: Arc<AtomicBool>) {
    let outcome = execute_task(&app, &id, &cancel).await;
    let Some(outcome) = outcome else { return };
    let Some(task_snapshot) = find_task(&app, &id) else { return };
    match outcome {
        RunOutcome::Completed {
            size,
            actual_quality,
            notice,
            source_provider,
        } => {
            let mut notice_final = notice;
            if task_snapshot
                .get("qualityNotice")
                .and_then(Value::as_str)
                .map_or(false, |n| !n.is_empty())
            {
                notice_final = task_snapshot
                    .get("qualityNotice")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .replace("正在下载", "已下载");
            }
            let save_path = task_snapshot
                .get("savePath")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let _ = patch_task(&app, &id, |obj| {
                obj.insert("status".to_string(), json!("completed"));
                obj.insert("progress".to_string(), json!(100));
                obj.insert("receivedBytes".to_string(), json!(size));
                obj.insert("totalBytes".to_string(), json!(size));
                obj.insert("endTime".to_string(), json!(now_ms()));
                obj.insert("cancelled".to_string(), json!(false));
                obj.insert("actualQuality".to_string(), json!(actual_quality));
                obj.insert("qualityNotice".to_string(), json!(notice_final));
                obj.insert("sourceProvider".to_string(), json!(source_provider));
                obj.remove("error");
                obj.remove("retryAt");
                obj.remove("sourceRetries");
                obj.remove("sourceRetryLimit");
            });
            let _ = persist(&app);
            let mut payload = find_task(&app, &id).unwrap_or(Value::Null);
            if let Some(obj) = payload.as_object_mut() {
                obj.insert("id".to_string(), json!(id));
                obj.insert("path".to_string(), json!(save_path));
                obj.insert("actualQuality".to_string(), json!(actual_quality));
                obj.insert("qualityNotice".to_string(), json!(notice_final));
            }
            let _ = app.emit("download-completed", payload);
            emit_queue_changed(&app, "completed");
        }
        RunOutcome::Stopped => {
            let save_path = task_snapshot
                .get("savePath")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if task_snapshot.get("status").and_then(Value::as_str) != Some("pending") {
                let _ = patch_task(&app, &id, |obj| {
                    obj.insert("status".to_string(), json!("stopped"));
                    obj.insert("error".to_string(), json!(""));
                    obj.insert("endTime".to_string(), json!(now_ms()));
                    obj.insert("cancelled".to_string(), json!(true));
                    obj.insert("qualityNotice".to_string(), json!(""));
                    obj.insert("progress".to_string(), json!(0));
                    obj.insert("receivedBytes".to_string(), json!(0));
                });
                let _ = persist(&app);
                let _ = app.emit(
                    "download-stopped",
                    json!({ "id": id, "path": save_path, "qualityNotice": "" }),
                );
            }
        }
        RunOutcome::Failed {
            code,
            message,
            status,
            no_retry,
        } => {
            let _ = patch_task(&app, &id, |obj| {
                obj.insert("status".to_string(), json!("failed"));
                obj.insert("endTime".to_string(), json!(now_ms()));
                obj.insert("qualityNotice".to_string(), json!(""));
                obj.insert("cancelled".to_string(), json!(false));
                obj.insert("error".to_string(), json!(message));
            });
            let retries = task_snapshot
                .get("sourceRetries")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            let rejection = code == "DEVICE_REGISTRATION_FAILED";
            let delays: &[u64] = if rejection {
                &REJECTION_RETRY_DELAYS_MS
            } else {
                &TRANSFER_RETRY_DELAYS_MS
            };
            let transient = !no_retry
                && (rejection
                    || matches!(status, Some(404) | Some(408) | Some(410))
                    || status.map_or(true, |s| s >= 500 && s <= 599)
                    || matches!(
                        code.as_str(),
                        "NETWORK_ERROR"
                            | "ETIMEDOUT"
                            | "MEDIA_TRANSFER_ERROR"
                            | "EMPTY_RESPONSE"
                            | "SOURCE_UNAVAILABLE"
                    ));
            if transient && (retries as usize) < delays.len() {
                let delay = delays[retries as usize];
                let retry_at = now_ms() + delay;
                let wait = if delay >= 120_000 {
                    format!("{} 分钟", delay / 60000)
                } else {
                    format!("{} 秒", delay / 1000)
                };
                let error_text = format!(
                    "{} 将在 {}后自动重试（{}/{}）。",
                    message,
                    wait,
                    retries + 1,
                    delays.len()
                );
                let _ = patch_task(&app, &id, |obj| {
                    obj.insert("error".to_string(), json!(error_text));
                    obj.insert("sourceRetries".to_string(), json!(retries + 1));
                    obj.insert("sourceRetryLimit".to_string(), json!(delays.len()));
                    obj.insert("retryAt".to_string(), json!(retry_at));
                });
                let _ = persist(&app);
                let _ = app.emit(
                    "download-failed",
                    json!({
                        "id": id,
                        "error": error_text,
                        "retryAt": retry_at,
                        "sourceRetries": retries + 1,
                        "sourceRetryLimit": delays.len(),
                        "qualityNotice": "",
                    }),
                );
                arm_retry(&app, &id, retry_at, retries);
            } else {
                let _ = patch_task(&app, &id, |obj| {
                    obj.remove("retryAt");
                    obj.remove("sourceRetries");
                    obj.remove("sourceRetryLimit");
                });
                let _ = persist(&app);
                let _ = app.emit(
                    "download-failed",
                    json!({
                        "id": id,
                        "error": message,
                        "retryAt": null,
                        "sourceRetries": 0,
                        "sourceRetryLimit": 3,
                        "qualityNotice": "",
                    }),
                );
            }
            emit_queue_changed(&app, "failed");
        }
    }
}

// ===== 任务操作 API（供 status.rs 命令调用） =====

pub fn stop_task(app: &AppHandle, id: &str) -> Value {
    let Some(_task) = find_task(app, id) else {
        return json!({ "success": false, "error": "任务不存在" });
    };
    let retry_gen = {
        let mut map = retry_generations().lock().unwrap_or_else(|e| e.into_inner());
        let e = map.entry(id.to_string()).or_insert(0);
        *e += 1;
    };
    let _ = retry_gen;
    {
        let st = state(app);
        st.queue.lock().unwrap_or_else(|e| e.into_inner()).retain(|q| q != id);
        let cancel = st.running.lock().unwrap_or_else(|e| e.into_inner()).get(id).cloned();
        if let Some(cancel) = cancel {
            cancel.store(true, Ordering::SeqCst);
        }
    }
    let path = patch_task(app, id, |obj| {
        obj.insert("cancelled".to_string(), json!(true));
        obj.insert("status".to_string(), json!("stopped"));
        obj.insert("error".to_string(), json!(""));
        obj.insert("endTime".to_string(), json!(now_ms()));
        obj.remove("retryAt");
        obj.remove("sourceRetries");
        obj.remove("sourceRetryLimit");
        obj.remove("qualityNotice");
        obj.insert("progress".to_string(), json!(0));
        obj.insert("receivedBytes".to_string(), json!(0));
    });
    if !path {
        return json!({ "success": false, "error": "任务不存在" });
    }
    let _ = persist(app);
    let save_path = find_task(app, id)
        .and_then(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default();
    let _ = app.emit(
        "download-stopped",
        json!({ "id": id, "path": save_path, "qualityNotice": "" }),
    );
    emit_queue_changed(app, "stop");
    json!({ "success": true })
}

pub fn pause_all(app: &AppHandle) -> u64 {
    let st = state(app);
    let ids: Vec<String> = st
        .queue
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .drain(..)
        .collect();
    {
        let running = st.running.lock().unwrap_or_else(|e| e.into_inner());
        for cancel in running.values() {
            cancel.store(true, Ordering::SeqCst);
        }
    }
    let mut count = 0u64;
    {
        let mut tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
        for task in tasks.iter_mut() {
            let status = task.get("status").and_then(Value::as_str).unwrap_or("").to_string();
            let has_retry = task.get("retryAt").is_some();
            if ids.iter().any(|i| task.get("id").and_then(Value::as_str) == Some(i.as_str()))
                || status == "downloading"
                || (status == "failed" && has_retry)
            {
                if let Some(obj) = task.as_object_mut() {
                    obj.insert("status".to_string(), json!("stopped"));
                    obj.insert("error".to_string(), json!("已手动暂停"));
                    obj.insert("endTime".to_string(), json!(now_ms()));
                    obj.insert("cancelled".to_string(), json!(true));
                    obj.remove("retryAt");
                    obj.remove("sourceRetries");
                    obj.remove("sourceRetryLimit");
                    obj.insert("progress".to_string(), json!(0));
                    obj.insert("receivedBytes".to_string(), json!(0));
                }
                count += 1;
            }
        }
    }
    {
        let mut map = retry_generations().lock().unwrap_or_else(|e| e.into_inner());
        for (_, v) in map.iter_mut() {
            *v += 1;
        }
    }
    if count > 0 {
        let _ = persist(app);
    }
    emit_queue_changed(app, "pause-all");
    count
}

pub fn resume_all(app: &AppHandle) -> u64 {
    let mut count = 0u64;
    let mut ids: Vec<String> = Vec::new();
    {
        let st = state(app);
        let tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
        for task in tasks.iter() {
            let status = task.get("status").and_then(Value::as_str).unwrap_or("");
            let completed_missing = status == "completed"
                && task
                    .get("savePath")
                    .and_then(Value::as_str)
                    .map_or(true, |p| !Path::new(p).is_file());
            if matches!(status, "stopped" | "failed" | "pending") || completed_missing {
                if let Some(id) = task.get("id").and_then(Value::as_str) {
                    ids.push(id.to_string());
                }
            }
        }
    }
    for id in &ids {
        if set_pending_for_retry(app, id) {
            count += 1;
        }
    }
    if count > 0 {
        let _ = persist(app);
        enqueue_ids(app, &ids);
    }
    emit_queue_changed(app, "resume-all");
    count
}

fn set_pending_for_retry(app: &AppHandle, id: &str) -> bool {
    let ok = patch_task(app, id, |obj| {
        obj.insert("status".to_string(), json!("pending"));
        obj.insert("cancelled".to_string(), json!(false));
        obj.insert("progress".to_string(), json!(0));
        obj.insert("receivedBytes".to_string(), json!(0));
        obj.insert("totalBytes".to_string(), json!(0));
        obj.remove("error");
        obj.remove("retryAt");
        obj.remove("sourceRetries");
        obj.remove("sourceRetryLimit");
        obj.remove("qualityNotice");
        obj.remove("endTime");
    });
    if ok {
        let mut map = retry_generations().lock().unwrap_or_else(|e| e.into_inner());
        let e = map.entry(id.to_string()).or_insert(0);
        *e += 1;
    }
    ok
}

pub fn retry_task(app: &AppHandle, id: &str) -> Value {
    let Some(task) = find_task(app, id) else {
        return json!({ "success": false, "error": "任务不存在" });
    };
    let status = task.get("status").and_then(Value::as_str).unwrap_or("");
    let completed_missing = status == "completed"
        && task
            .get("savePath")
            .and_then(Value::as_str)
            .map_or(true, |p| !Path::new(p).is_file());
    if !matches!(status, "failed" | "stopped") && !completed_missing {
        return json!({ "success": false, "error": "任务仍在进行中或已完成" });
    }
    set_pending_for_retry(app, id);
    let _ = persist(app);
    enqueue_ids(app, &[id.to_string()]);
    json!({ "success": true })
}

pub fn retry_tasks(app: &AppHandle, ids: &[String]) -> Value {
    if ids.is_empty() {
        return json!({ "success": false, "count": 0, "error": "没有要重试的任务" });
    }
    let tasks = tasks_snapshot(app);
    let mut changed = Vec::new();
    for id in ids {
        if let Some(task) = tasks.iter().find(|t| t.get("id").and_then(Value::as_str) == Some(id.as_str())) {
            let status = task.get("status").and_then(Value::as_str).unwrap_or("");
            let completed_missing = status == "completed"
                && task
                    .get("savePath")
                    .and_then(Value::as_str)
                    .map_or(true, |p| !Path::new(p).is_file());
            if matches!(status, "failed" | "stopped") || completed_missing {
                if set_pending_for_retry(app, id) {
                    changed.push(id.clone());
                }
            }
        }
    }
    if changed.is_empty() {
        return json!({ "success": true, "count": 0 });
    }
    if let Err(err) = persist(app) {
        return json!({ "success": false, "count": 0, "error": err });
    }
    enqueue_ids(app, &changed);
    json!({ "success": true, "count": changed.len() })
}

pub fn delete_tasks_by_ids(app: &AppHandle, ids: &HashSet<String>, delete_files: bool) -> Value {
    if ids.is_empty() {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "任务不存在" });
    }
    {
        let st = state(app);
        let running = st.running.lock().unwrap_or_else(|e| e.into_inner());
        for id in ids {
            if let Some(cancel) = running.get(id) {
                cancel.store(true, Ordering::SeqCst);
            }
        }
    }
    let mut removed: Vec<Value> = Vec::new();
    {
        let st = state(app);
        let mut list = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let mut remaining = Vec::with_capacity(list.len());
        for task in list.drain(..) {
            let tid = task.get("id").and_then(Value::as_str).unwrap_or("");
            if ids.contains(tid) {
                removed.push(task);
            } else {
                remaining.push(task);
            }
        }
        *list = remaining;
        st.queue.lock().unwrap_or_else(|e| e.into_inner()).retain(|q| !ids.contains(q));
    }
    if removed.is_empty() {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": 0, "error": "任务不存在" });
    }
    let count = removed.len() as u64;
    let mut file_count = 0u64;
    let mut freed = 0u64;
    let mut failed = 0u64;
    if delete_files {
        let remaining = tasks_snapshot(app);
        let still_used: HashSet<String> = remaining
            .iter()
            .filter_map(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
            .collect();
        for task in &removed {
            if let Some(sp) = task.get("savePath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                if still_used.contains(sp) {
                    continue;
                }
                let p = Path::new(sp);
                if p.is_file() {
                    let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                    if fs::remove_file(p).is_ok() {
                        file_count += 1;
                        freed = freed.saturating_add(sz);
                    } else {
                        failed += 1;
                    }
                }
            }
        }
    }
    if let Err(err) = persist(app) {
        return json!({ "success": false, "count": 0, "fileCount": 0, "freed": 0, "failed": failed, "error": err });
    }
    emit_queue_changed(app, "delete");
    json!({
        "success": true,
        "count": count,
        "fileCount": file_count,
        "freed": freed,
        "failed": failed,
        "warning": "",
    })
}

fn merging_series_ids(app: &AppHandle) -> HashSet<String> {
    let path = tasks_path(app).with_file_name("data.mergeTasks.json");
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .map(|v| {
            v.as_array()
                .or_else(|| v.get("mergeTasks").and_then(Value::as_array))
                .or_else(|| v.get("tasks").and_then(Value::as_array))
                .cloned()
                .unwrap_or_default()
        })
        .unwrap_or_default()
        .into_iter()
        .filter(|t| t.get("status").and_then(Value::as_str) == Some("running"))
        .filter_map(|t| {
            t.get("seriesId").and_then(|v| {
                v.as_str().map(str::to_string).or_else(|| v.as_u64().map(|n| n.to_string()))
            })
        })
        .collect()
}

pub fn delete_series_files(app: &AppHandle, series_id: &str) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "剧集 ID 无效" });
    }
    if merging_series_ids(app).contains(sid) {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "该剧正在合并中，请稍后再删除" });
    }
    let mut removed: Vec<Value> = Vec::new();
    {
        let st = state(app);
        let running_ids: HashSet<String> = st
            .running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .keys()
            .cloned()
            .collect();
        let mut list = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let mut remaining = Vec::with_capacity(list.len());
        for task in list.drain(..) {
            let tid = task.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            let status = task.get("status").and_then(Value::as_str).unwrap_or("");
            let is_running = matches!(status, "downloading" | "preparing") || running_ids.contains(&tid);
            if hg_string(&task, "series_id") == sid && !is_running {
                removed.push(task);
            } else {
                remaining.push(task);
            }
        }
        *list = remaining;
        let removed_ids: HashSet<String> = removed
            .iter()
            .filter_map(|t| t.get("id").and_then(Value::as_str).map(str::to_string))
            .collect();
        st.queue
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|q| !removed_ids.contains(q));
    }
    let still_used: HashSet<String> = tasks_snapshot(app)
        .iter()
        .filter_map(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
        .collect();
    let (mut count, mut freed, mut failed) = (0u64, 0u64, 0u64);
    for task in &removed {
        if let Some(sp) = task.get("savePath").and_then(Value::as_str) {
            if sp.is_empty() || still_used.contains(sp) {
                continue;
            }
            let p = Path::new(sp);
            if p.is_file() {
                let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                if fs::remove_file(p).is_ok() {
                    count += 1;
                    freed = freed.saturating_add(sz);
                } else {
                    failed += 1;
                }
            }
        }
    }
    if !removed.is_empty() {
        if let Err(err) = persist(app) {
            return json!({ "success": false, "count": count, "freed": freed, "failed": failed, "warning": "", "error": err });
        }
        emit_queue_changed(app, "delete-series");
    }
    json!({
        "success": failed == 0,
        "count": count,
        "freed": freed,
        "failed": failed,
        "warning": "",
    })
}

pub fn delete_episode_file(app: &AppHandle, series_id: &str, vid_index: u64) -> Value {
    let sid = series_id.trim();
    if sid.is_empty() || vid_index == 0 {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "剧集或集数无效" });
    }
    if merging_series_ids(app).contains(sid) {
        return json!({ "success": false, "count": 0, "freed": 0, "failed": 0, "warning": "", "error": "该剧正在合并中，请稍后再删除" });
    }
    let mut removed: Vec<Value> = Vec::new();
    {
        let st = state(app);
        let running_ids: HashSet<String> = st
            .running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .keys()
            .cloned()
            .collect();
        let mut list = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let mut remaining = Vec::with_capacity(list.len());
        for task in list.drain(..) {
            let tid = task.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            let status = task.get("status").and_then(Value::as_str).unwrap_or("");
            let is_running = matches!(status, "downloading" | "preparing") || running_ids.contains(&tid);
            if hg_string(&task, "series_id") == sid && hg_u64(&task, "vid_index") == vid_index && !is_running {
                removed.push(task);
            } else {
                remaining.push(task);
            }
        }
        *list = remaining;
        let removed_ids: HashSet<String> = removed
            .iter()
            .filter_map(|t| t.get("id").and_then(Value::as_str).map(str::to_string))
            .collect();
        st.queue
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|q| !removed_ids.contains(q));
    }
    let still_used: HashSet<String> = tasks_snapshot(app)
        .iter()
        .filter_map(|t| t.get("savePath").and_then(Value::as_str).map(str::to_string))
        .collect();
    let (mut count, mut freed, mut failed) = (0u64, 0u64, 0u64);
    for task in &removed {
        if let Some(sp) = task.get("savePath").and_then(Value::as_str) {
            if sp.is_empty() || still_used.contains(sp) {
                continue;
            }
            let p = Path::new(sp);
            if p.is_file() {
                let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                if fs::remove_file(p).is_ok() {
                    count += 1;
                    freed = freed.saturating_add(sz);
                } else {
                    failed += 1;
                }
            }
        }
    }
    if !removed.is_empty() {
        if let Err(err) = persist(app) {
            return json!({ "success": false, "count": count, "freed": freed, "failed": failed, "warning": "", "error": err });
        }
        emit_queue_changed(app, "delete-episode");
    }
    json!({
        "success": failed == 0,
        "count": count,
        "freed": freed,
        "failed": failed,
        "warning": "",
    })
}

pub fn delete_all_downloaded(app: &AppHandle) -> Value {
    let tasks = tasks_snapshot(app);
    let mut series_ids: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for task in &tasks {
        let sid = hg_string(task, "series_id");
        if !sid.is_empty() && seen.insert(sid.clone()) {
            series_ids.push(sid);
        }
    }
    let (mut count, mut freed, mut failed, mut skipped) = (0u64, 0u64, 0u64, 0u64);
    for sid in series_ids {
        let res = delete_series_files(app, &sid);
        if res.get("success").and_then(Value::as_bool) == Some(false)
            && res
                .get("error")
                .and_then(Value::as_str)
                .map_or(false, |e| e.contains("合并中"))
        {
            skipped += 1;
            continue;
        }
        count += res.get("count").and_then(Value::as_u64).unwrap_or(0);
        freed = freed.saturating_add(res.get("freed").and_then(Value::as_u64).unwrap_or(0));
        failed += res.get("failed").and_then(Value::as_u64).unwrap_or(0);
    }
    json!({
        "success": failed == 0,
        "count": count,
        "freed": freed,
        "failed": failed,
        "skipped": skipped,
        "warning": "",
    })
}

/// 将剧集分集列表加入下载队列。
pub fn enqueue_episodes(
    app: &AppHandle,
    series_id: &str,
    series_title: &str,
    episodes: &[Value],
    cover: &str,
    quality: Option<&str>,
    nas_destination: Option<Value>,
) -> Result<usize, String> {
    if episodes.is_empty() {
        return Ok(0);
    }
    let sid = series_id.trim().to_string();
    let native = app.state::<NativeState>();
    let settings = native.store.get_section("settings");
    let download_quality = normalize_download_quality(
        quality.or_else(|| settings.get("download_quality").and_then(Value::as_str)),
    );
    let root = default_root(app);
    let clean_title = {
        let s = sanitize_folder_name(series_title);
        if s.is_empty() {
            "红果短剧".to_string()
        } else {
            s
        }
    };
    let download_dir = match nas_destination.as_ref().and_then(|d| d.get("directory")).and_then(Value::as_str) {
        Some(dir) if !dir.trim().is_empty() => PathBuf::from(dir),
        _ => series_download_dir(&root, &sid, &clean_title),
    };
    if nas_destination.is_none() {
        fs::create_dir_all(&download_dir).map_err(|e| format!("无法创建下载目录：{}", e))?;
    }
    let batch_id = format!("hongguobatch_{}", random_uuid_v4());
    let first_cover = cover.to_string();
    let batch_info = json!({
        "batchId": batch_id,
        "platform": "hongguo",
        "nickname": format!("《{}》", clean_title),
        "avatar": first_cover,
        "totalCount": episodes.len(),
        "createTime": now_ms(),
    });
    let mut created = 0usize;
    let mut new_ids: Vec<String> = Vec::new();
    let mut added_tasks: Vec<Value> = Vec::new();
    {
        let st = state(app);
        let mut tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
        for ep in episodes {
            let vid = match ep.get("vid") {
                Some(Value::String(s)) => s.trim().to_string(),
                Some(Value::Number(n)) => n.to_string(),
                _ => String::new(),
            };
            if vid.is_empty() {
                continue;
            }
            let vid_index = ep
                .get("vid_index")
                .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
                .unwrap_or(0);
            if vid_index == 0 {
                continue;
            }
            let ep_title = ep.get("title").and_then(Value::as_str).unwrap_or("").to_string();
            let ep_cover = ep
                .get("cover")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(&first_cover)
                .to_string();
            let filename = unique_episode_filename(&settings, &clean_title, vid_index, &ep_title);
            let final_path = download_dir.join(&filename);
            let dup_index = tasks.iter().position(|t| hg_string(t, "vid") == vid);
            if let Some(i) = dup_index {
                let status = tasks[i].get("status").and_then(Value::as_str).unwrap_or("").to_string();
                if status == "stopped" || status == "failed"
                    || (status == "completed"
                        && tasks[i]
                            .get("savePath")
                            .and_then(Value::as_str)
                            .map_or(true, |p| !Path::new(p).is_file()))
                {
                    let id = tasks[i].get("id").and_then(Value::as_str).unwrap_or("").to_string();
                    if let Some(obj) = tasks[i].as_object_mut() {
                        obj.insert("status".to_string(), json!("pending"));
                        obj.insert("cancelled".to_string(), json!(false));
                        obj.insert("progress".to_string(), json!(0));
                        obj.insert("receivedBytes".to_string(), json!(0));
                        obj.insert("totalBytes".to_string(), json!(0));
                        obj.insert("downloadQuality".to_string(), json!(download_quality));
                        obj.remove("actualQuality");
                        obj.remove("error");
                        obj.remove("retryAt");
                    }
                    if !id.is_empty() {
                        new_ids.push(id);
                        created += 1;
                    }
                }
                continue;
            }
            let id = random_uuid_v4();
            let task = json!({
                "id": id,
                "batchId": batch_id,
                "batchInfo": batch_info,
                "savePath": final_path.to_string_lossy(),
                "customDir": download_dir.to_string_lossy(),
                "title": format!("《{}》第{:03}集{}", clean_title, vid_index, if ep_title.is_empty() { String::new() } else { format!(" {}", ep_title) }),
                "filename": filename,
                "platform": "hongguo",
                "type": "hongguo",
                "downloadQuality": download_quality,
                "status": "pending",
                "progress": 0,
                "receivedBytes": 0,
                "totalBytes": 0,
                "startTime": now_ms(),
                "videoInfo": {
                    "author": clean_title,
                    "title": format!("《{}》第{:03}集", clean_title, vid_index),
                    "cover": ep_cover,
                    "aweme_id": vid,
                },
                "hongguoInfo": {
                    "vid": vid,
                    "series_id": sid,
                    "series_title": clean_title,
                    "vid_index": vid_index,
                    "ep_title": ep_title,
                    "content_type": ep.get("content_type").and_then(Value::as_str).unwrap_or(""),
                    "web_available": ep.get("web_available").cloned().unwrap_or(Value::Null),
                },
            });
            tasks.insert(0, task.clone());
            added_tasks.push(task);
            new_ids.push(id);
            created += 1;
        }
    }
    if created > 0 {
        persist(app)?;
    }
    for task in &added_tasks {
        let _ = app.emit("download-task-added", task.clone());
    }
    if !new_ids.is_empty() {
        enqueue_ids(app, &new_ids);
    }
    Ok(created)
}

/// 从下载目录扫描孤立的已下载 mp4 并补回完成记录（对齐 rescanDownloadsFromDisk）。
pub fn rescan_downloads(app: &AppHandle) -> Value {
    let st = state(app);
    let mut tasks = st.tasks.lock().unwrap_or_else(|e| e.into_inner());
    let mut existing_paths: HashSet<String> = HashSet::new();
    let mut scan_dirs: HashMap<PathBuf, String> = HashMap::new();
    for task in tasks.iter() {
        if let Some(sp) = task.get("savePath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            existing_paths.insert(sp.to_string());
            let sid = hg_string(task, "series_id");
            if !sid.is_empty() {
                if let Some(parent) = Path::new(sp).parent() {
                    scan_dirs.entry(parent.to_path_buf()).or_insert(sid);
                }
            }
        }
    }
    let mut added = 0u64;
    let now = now_ms();
    for (dir, sid) in scan_dirs {
        let Ok(entries) = fs::read_dir(&dir) else { continue; };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() { continue; }
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            if !ext.eq_ignore_ascii_case("mp4") { continue; }
            let path_str = p.to_string_lossy().to_string();
            if existing_paths.contains(&path_str) { continue; }
            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            if size <= MIN_COMPLETE_BYTES { continue; }
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            if stem.contains("合集") { continue; }
            let digits: String = stem.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<String>().chars().rev().collect();
            let ep_num: u64 = digits.parse().unwrap_or(0);
            if ep_num == 0 { continue; }
            let file_name = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
            tasks.push(json!({
                "id": format!("rescan-{}-{}-{}", sid, ep_num, now),
                "title": file_name,
                "filename": file_name,
                "platform": "hongguo",
                "type": "hongguo",
                "status": "completed",
                "progress": 100,
                "receivedBytes": size,
                "totalBytes": size,
                "savePath": path_str,
                "startTime": now,
                "endTime": now,
                "hongguoInfo": {
                    "vid": "",
                    "series_id": sid,
                    "series_title": "",
                    "vid_index": ep_num,
                },
                "rescanAdded": true,
            }));
            existing_paths.insert(path_str);
            added += 1;
        }
    }
    drop(tasks);
    if added > 0 {
        if let Err(err) = persist(app) {
            return json!({ "success": false, "error": err });
        }
        emit_queue_changed(app, "rescan");
    }
    json!({ "success": true, "count": added })
}

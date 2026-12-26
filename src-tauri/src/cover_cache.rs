//! 红果封面自定义协议（`hgimg://`）：
//! 通过 Rust `reqwest`（强制 `.no_proxy()`）直连拉取白名单 CDN 封面，
//! 配备并发限流信号量（最多 6 路）、24 MiB 内存 LRU + 64 MiB 本地磁盘 LRU（`ring::digest::SHA256`），
//! 让 WebView2 `<img>` 自动绕开系统代理且二次展示/重启后零网络开销。

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use reqwest::Client;
use ring::digest::{digest, SHA256};
use tauri::http::{header, Response, StatusCode};
use tauri::UriSchemeResponder;
use tokio::sync::Semaphore;

const MAX_ENTRIES: usize = 320;
const MAX_TOTAL_BYTES: usize = 24 * 1024 * 1024;
const MAX_SINGLE_BYTES: usize = 2 * 1024 * 1024;
const FETCH_CONCURRENCY: usize = 6;
const DISK_MAX_FILES: usize = 600;
const DISK_MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Clone)]
struct CachedCover {
    bytes: Arc<Vec<u8>>,
    content_type: String,
}

#[derive(Default)]
struct LruInner {
    map: HashMap<String, CachedCover>,
    order: VecDeque<String>,
    total_bytes: usize,
}

impl LruInner {
    fn get(&mut self, key: &str) -> Option<CachedCover> {
        let hit = self.map.get(key).cloned()?;
        if let Some(pos) = self.order.iter().position(|k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key.to_string());
        Some(hit)
    }

    fn insert(&mut self, key: String, val: CachedCover) {
        let size = val.bytes.len();
        if size == 0 || size > MAX_SINGLE_BYTES {
            return;
        }
        if let Some(prev) = self.map.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(prev.bytes.len());
            if let Some(pos) = self.order.iter().position(|k| k == &key) {
                self.order.remove(pos);
            }
        }
        while self.map.len() >= MAX_ENTRIES || self.total_bytes.saturating_add(size) > MAX_TOTAL_BYTES {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.map.remove(&oldest) {
                self.total_bytes = self.total_bytes.saturating_sub(removed.bytes.len());
            }
        }
        self.total_bytes = self.total_bytes.saturating_add(size);
        self.order.push_back(key.clone());
        self.map.insert(key, val);
    }
}

struct CoverStore {
    client: Client,
    lru: Mutex<LruInner>,
    fetch_sem: Arc<Semaphore>,
    disk_dir: Option<PathBuf>,
}

fn resolve_disk_cache_dir() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("hongguo-drama").join("cover-cache");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn cache_key_hash(url: &str) -> String {
    let d = digest(&SHA256, url.as_bytes());
    let mut out = String::with_capacity(d.as_ref().len() * 2);
    for b in d.as_ref() {
        use std::fmt::Write;
        let _ = write!(&mut out, "{:02x}", b);
    }
    out
}

fn detect_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

fn read_disk_cover(dir: &PathBuf, key: &str) -> Option<(Vec<u8>, String)> {
    let path = dir.join(format!("{}.img", cache_key_hash(key)));
    let bytes = std::fs::read(&path).ok()?;
    if bytes.is_empty() || bytes.len() > MAX_SINGLE_BYTES {
        return None;
    }
    let mime = detect_image_mime(&bytes).to_string();
    Some((bytes, mime))
}

fn write_disk_cover(dir: &PathBuf, key: &str, bytes: &[u8]) {
    if bytes.is_empty() || bytes.len() > MAX_SINGLE_BYTES {
        return;
    }
    let hash = cache_key_hash(key);
    let final_path = dir.join(format!("{}.img", hash));
    let tmp_path = dir.join(format!("{}.tmp", hash));
    if std::fs::write(&tmp_path, bytes).is_ok() {
        let _ = std::fs::rename(&tmp_path, &final_path);
    }
    // 轻量按修改时间淘汰磁盘旧缓存（仅在超限时清理）。
    let Ok(read_dir) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total = 0u64;
    for item in read_dir.flatten() {
        let p = item.path();
        if p.extension().and_then(|s| s.to_str()) != Some("img") {
            continue;
        }
        if let Ok(meta) = item.metadata() {
            let len = meta.len();
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            total = total.saturating_add(len);
            entries.push((p, len, modified));
        }
    }
    if entries.len() <= DISK_MAX_FILES && total <= DISK_MAX_BYTES {
        return;
    }
    entries.sort_by_key(|(_, _, t)| *t);
    let mut count = entries.len();
    for (p, len, _) in entries {
        if count <= DISK_MAX_FILES && total <= DISK_MAX_BYTES {
            break;
        }
        if std::fs::remove_file(&p).is_ok() {
            count = count.saturating_sub(1);
            total = total.saturating_sub(len);
        }
    }
}

fn cover_store() -> &'static CoverStore {
    static STORE: OnceLock<CoverStore> = OnceLock::new();
    STORE.get_or_init(|| {
        let client = Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .connect_timeout(Duration::from_secs(4))
            .timeout(Duration::from_secs(8))
            .pool_max_idle_per_host(12)
            .pool_idle_timeout(Duration::from_secs(90))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
            .build()
            .expect("cover cache client build failed");
        CoverStore {
            client,
            lru: Mutex::new(LruInner::default()),
            fetch_sem: Arc::new(Semaphore::new(FETCH_CONCURRENCY)),
            disk_dir: resolve_disk_cache_dir(),
        }
    })
}

fn is_allowed_cover_url(raw: &str) -> bool {
    let Ok(parsed) = tauri::Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    host == "byteimg.com"
        || host.ends_with(".byteimg.com")
        || host == "fqnovelpic.com"
        || host.ends_with(".fqnovelpic.com")
        || host == "douyinpic.com"
        || host.ends_with(".douyinpic.com")
        || host == "pstatp.com"
        || host.ends_with(".pstatp.com")
        || host == "toutiaoimg.com"
        || host.ends_with(".toutiaoimg.com")
        || host == "ibytedtos.com"
        || host.ends_with(".ibytedtos.com")
        || host == "bytedance.com"
        || host.ends_with(".bytedance.com")
        || host == "snssdk.com"
        || host.ends_with(".snssdk.com")
        || host == "bytecdn.cn"
        || host.ends_with(".bytecdn.cn")
}

fn build_response(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "public, max-age=86400")
        .header("Access-Control-Allow-Origin", "*")
        .body(body)
        .unwrap_or_else(|_| {
            Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Vec::new())
                .expect("fallback response")
        })
}

fn extract_target_url(uri: &tauri::http::Uri) -> Option<String> {
    let query = uri.query()?;
    let parsed = tauri::Url::parse(&format!("http://hgimg.localhost/?{}", query)).ok()?;
    parsed
        .query_pairs()
        .find(|(k, _)| k == "u")
        .map(|(_, v)| v.into_owned())
}

/// 无 Tauri 依赖的纯 Rust 封面拉取接口（供 Tauri `hgimg://` 与 Flutter 共享）。
/// 返回 `(字节, MIME)`；失败返回 HTTP 语义状态码（403 / 502 / 503）。
pub async fn fetch_cover_bytes(target: &str) -> Result<(Vec<u8>, String), u16> {
    if !is_allowed_cover_url(target) {
        return Err(403);
    }
    let store = cover_store();
    if let Ok(mut lru) = store.lru.lock() {
        if let Some(hit) = lru.get(target) {
            return Ok(((*hit.bytes).clone(), hit.content_type));
        }
    }
    if let Some(ref dir) = store.disk_dir {
        let dir_c = dir.clone();
        let key_c = target.to_string();
        if let Ok(Some((bytes, mime))) = tokio::task::spawn_blocking(move || read_disk_cover(&dir_c, &key_c)).await {
            if let Ok(mut lru) = store.lru.lock() {
                lru.insert(
                    target.to_string(),
                    CachedCover {
                        bytes: Arc::new(bytes.clone()),
                        content_type: mime.clone(),
                    },
                );
            }
            return Ok((bytes, mime));
        }
    }
    let _permit = store.fetch_sem.clone().acquire_owned().await.map_err(|_| 503u16)?;
    let resp = store
        .client
        .get(target)
        .header(reqwest::header::REFERER, "https://hongguoduanju.com/")
        .send()
        .await
        .ok()
        .filter(|r| r.status().is_success())
        .ok_or(502u16)?;
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|s| s.starts_with("image/"))
        .unwrap_or("image/jpeg")
        .to_string();
    let bytes = resp.bytes().await.map_err(|_| 502u16)?.to_vec();
    let arc_bytes = Arc::new(bytes.clone());
    if let Ok(mut lru) = store.lru.lock() {
        lru.insert(
            target.to_string(),
            CachedCover {
                bytes: Arc::clone(&arc_bytes),
                content_type: content_type.clone(),
            },
        );
    }
    if let Some(ref dir) = store.disk_dir {
        let dir_c = dir.clone();
        let key_c = target.to_string();
        tokio::task::spawn_blocking(move || write_disk_cover(&dir_c, &key_c, &arc_bytes));
    }
    Ok((bytes, content_type))
}

pub fn handle_protocol_request(uri: &tauri::http::Uri, responder: UriSchemeResponder) {
    let Some(target) = extract_target_url(uri) else {
        responder.respond(build_response(StatusCode::BAD_REQUEST, "text/plain", Vec::new()));
        return;
    };
    if !is_allowed_cover_url(&target) {
        responder.respond(build_response(StatusCode::FORBIDDEN, "text/plain", Vec::new()));
        return;
    }
    let store = cover_store();
    if let Ok(mut lru) = store.lru.lock() {
        if let Some(hit) = lru.get(&target) {
            responder.respond(build_response(
                StatusCode::OK,
                &hit.content_type,
                (*hit.bytes).clone(),
            ));
            return;
        }
    }
    tauri::async_runtime::spawn(async move {
        match fetch_cover_bytes(&target).await {
            Ok((bytes, content_type)) => {
                responder.respond(build_response(StatusCode::OK, &content_type, bytes));
            }
            Err(code) => {
                let status = StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_GATEWAY);
                responder.respond(build_response(status, "text/plain", Vec::new()));
            }
        }
    });
}

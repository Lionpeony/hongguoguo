//! 红果封面自定义协议（`hgimg://`）：
//! 通过 Rust `reqwest`（强制 `.no_proxy()`）直连拉取白名单 CDN 封面，并附带小容量内存 LRU 缓存，
//! 让 WebView2 `<img>` 自动绕开系统代理且二次展示零网络开销（< 1ms）。

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use reqwest::Client;
use tauri::http::{header, Response, StatusCode};
use tauri::UriSchemeResponder;

const MAX_ENTRIES: usize = 240;
const MAX_TOTAL_BYTES: usize = 16 * 1024 * 1024;
const MAX_SINGLE_BYTES: usize = 2 * 1024 * 1024;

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
        let store = cover_store();
        let resp = match store
            .client
            .get(&target)
            .header(reqwest::header::REFERER, "https://hongguoduanju.com/")
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => {
                responder.respond(build_response(StatusCode::BAD_GATEWAY, "text/plain", Vec::new()));
                return;
            }
        };
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .filter(|s| s.starts_with("image/"))
            .unwrap_or("image/jpeg")
            .to_string();
        let Ok(bytes) = resp.bytes().await else {
            responder.respond(build_response(StatusCode::BAD_GATEWAY, "text/plain", Vec::new()));
            return;
        };
        let vec = bytes.to_vec();
        if let Ok(mut lru) = store.lru.lock() {
            lru.insert(
                target,
                CachedCover {
                    bytes: Arc::new(vec.clone()),
                    content_type: content_type.clone(),
                },
            );
        }
        responder.respond(build_response(StatusCode::OK, &content_type, vec));
    });
}

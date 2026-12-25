//! 纯 Rust 异步 HTTP/1.1 本地回环流媒体代理（零缓冲 Range 流式转发）。
//! 监听 127.0.0.1:0，会话随机 token 鉴权；支持上游 HTTPS 流与本地文件精确切片。

use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{RwLock, Semaphore};

#[allow(dead_code)]
#[derive(Clone)]
pub enum MediaTarget {
    Remote {
        url: String,
        headers: Vec<(String, String)>,
    },
    /// CENC-AES-CTR 加密的远端 MP4：边下边解，对播放器呈现解密后的普通 MP4。
    EncryptedRemote {
        url: String,
        headers: Vec<(String, String)>,
        decryptor: Arc<crate::hongguo::mp4_decrypt::StreamingMp4Decryptor>,
    },
    LocalFile {
        path: PathBuf,
        content_type: String,
    },
}

const FIRST_CHUNK_BYTES: usize = 512 * 1024;
const FIRST_CHUNK_MAX_ENTRIES: usize = 8;
const FIRST_CHUNK_TTL: Duration = Duration::from_secs(5 * 60);
const PREFETCH_CONCURRENCY: usize = 2;

struct RegisteredTarget {
    target: MediaTarget,
    cancelled: Arc<AtomicBool>,
}

#[derive(Clone)]
struct CachedFirstChunk {
    bytes: Arc<Vec<u8>>,
    total_size: Option<u64>,
    content_type: String,
    stored_at: std::time::Instant,
    last_used: std::time::Instant,
}

fn is_open_from_zero_range(raw: &str) -> bool {
    let Some(spec) = raw.trim().strip_prefix("bytes=") else {
        return false;
    };
    let Some((start_s, end_s)) = spec.split_once('-') else {
        return false;
    };
    start_s.trim() == "0" && end_s.trim().is_empty()
}

fn parse_first_chunk_range(raw: &str, cached_len: usize) -> Option<(usize, usize)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    let (start_s, end_s) = spec.split_once('-')?;
    let start: usize = start_s.trim().parse().ok()?;
    if start != 0 || cached_len == 0 {
        return None;
    }
    let end = if end_s.trim().is_empty() {
        return None;
    } else {
        end_s.trim().parse::<usize>().ok()?
    };
    if end < cached_len && end >= start {
        Some((start, end))
    } else {
        None
    }
}

pub struct NativeMediaProxy {
    port: u16,
    token: String,
    client: reqwest::Client,
    targets: Arc<RwLock<HashMap<String, RegisteredTarget>>>,
    first_chunks: Arc<RwLock<HashMap<String, CachedFirstChunk>>>,
    prefetch_sem: Arc<Semaphore>,
    next_id: AtomicU64,
}

impl NativeMediaProxy {
    pub fn start() -> Result<Arc<Self>, String> {
        let std_listener = std::net::TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("MEDIA_PROXY_BIND_FAILED: {}", e))?;
        let port = std_listener
            .local_addr()
            .map_err(|e| format!("MEDIA_PROXY_ADDR_FAILED: {}", e))?
            .port();
        std_listener
            .set_nonblocking(true)
            .map_err(|e| format!("MEDIA_PROXY_NONBLOCK_FAILED: {}", e))?;

        let token = generate_token();
        let client = reqwest::Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .connect_timeout(Duration::from_secs(5))
            .pool_max_idle_per_host(8)
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .map_err(|e| format!("REQWEST_CLIENT_FAILED: {}", e))?;

        let proxy = Arc::new(Self {
            port,
            token,
            client,
            targets: Arc::new(RwLock::new(HashMap::new())),
            first_chunks: Arc::new(RwLock::new(HashMap::new())),
            prefetch_sem: Arc::new(Semaphore::new(PREFETCH_CONCURRENCY)),
            next_id: AtomicU64::new(1),
        });

        let proxy_loop = Arc::clone(&proxy);
        tauri::async_runtime::spawn(async move {
            let Ok(listener) = TcpListener::from_std(std_listener) else {
                eprintln!("[rust-media-proxy] failed to convert TcpListener");
                return;
            };
            loop {
                let Ok((socket, _)) = listener.accept().await else {
                    continue;
                };
                let state = Arc::clone(&proxy_loop);
                tokio::spawn(async move {
                    let _ = handle_connection(state, socket).await;
                });
            }
        });

        Ok(proxy)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    #[allow(dead_code)]
    pub fn token(&self) -> &str {
        &self.token
    }

    #[allow(dead_code)]
    pub fn client(&self) -> &reqwest::Client {
        &self.client
    }

    #[allow(dead_code)]
    pub async fn register(&self, target: MediaTarget) -> String {
        let id = format!("m{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let cancelled = Arc::new(AtomicBool::new(false));
        match target {
            MediaTarget::Remote { ref url, ref headers } => {
                let client = self.client.clone();
                let cache = Arc::clone(&self.first_chunks);
                let sem = Arc::clone(&self.prefetch_sem);
                let cancel = Arc::clone(&cancelled);
                let cache_id = id.clone();
                let prefetch_url = url.clone();
                let prefetch_headers = headers.clone();
                tauri::async_runtime::spawn(async move {
                    let Ok(_permit) = sem.acquire_owned().await else { return };
                    if cancel.load(Ordering::Relaxed) {
                        return;
                    }
                    let mut req = client
                        .get(&prefetch_url)
                        .timeout(Duration::from_secs(6))
                        .header("Range", format!("bytes=0-{}", FIRST_CHUNK_BYTES - 1));
                    for (k, v) in &prefetch_headers {
                        req = req.header(k.as_str(), v.as_str());
                    }
                    let Ok(resp) = req.send().await else { return };
                    if cancel.load(Ordering::Relaxed) {
                        return;
                    }
                    let status = resp.status().as_u16();
                    if status != 206 && status != 200 {
                        return;
                    }
                    let content_type = sanitize_header_value(
                        resp.headers()
                            .get(reqwest::header::CONTENT_TYPE)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("video/mp4"),
                    );
                    let total_size = resp
                        .headers()
                        .get(reqwest::header::CONTENT_RANGE)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|cr| cr.rsplit_once('/').and_then(|(_, t)| t.trim().parse::<u64>().ok()))
                        .or_else(|| {
                            if status == 200 {
                                resp.content_length()
                            } else {
                                None
                            }
                        });
                    let Ok(data) = resp.bytes().await else { return };
                    if cancel.load(Ordering::Relaxed) || data.is_empty() || data.len() > FIRST_CHUNK_BYTES {
                        return;
                    }
                    store_first_chunk(&cache, cache_id, data.to_vec(), total_size, content_type).await;
                });
            }
            MediaTarget::EncryptedRemote {
                ref url,
                ref headers,
                ref decryptor,
            } => {
                let client = self.client.clone();
                let cache = Arc::clone(&self.first_chunks);
                let sem = Arc::clone(&self.prefetch_sem);
                let cancel = Arc::clone(&cancelled);
                let cache_id = id.clone();
                let prefetch_url = url.clone();
                let prefetch_headers = headers.clone();
                let decryptor = Arc::clone(decryptor);
                tauri::async_runtime::spawn(async move {
                    let Ok(_permit) = sem.acquire_owned().await else { return };
                    if cancel.load(Ordering::Relaxed) {
                        return;
                    }
                    if let Some(chunk) = fetch_encrypted_first_chunk(
                        &client,
                        &prefetch_url,
                        &prefetch_headers,
                        &decryptor,
                    )
                    .await
                    {
                        if !cancel.load(Ordering::Relaxed) {
                            store_first_chunk(
                                &cache,
                                cache_id,
                                chunk,
                                Some(decryptor.total_out_size),
                                "video/mp4".to_string(),
                            )
                            .await;
                        }
                    }
                });
            }
            MediaTarget::LocalFile { .. } => {}
        }
        self.targets.write().await.insert(
            id.clone(),
            RegisteredTarget {
                target,
                cancelled,
            },
        );
        format!(
            "http://127.0.0.1:{}/media/{}?token={}",
            self.port, id, self.token
        )
    }

    #[allow(dead_code)]
    pub async fn unregister(&self, id: &str) {
        if let Some(removed) = self.targets.write().await.remove(id) {
            removed.cancelled.store(true, Ordering::Relaxed);
        }
        self.first_chunks.write().await.remove(id);
    }

    pub async fn target_count(&self) -> usize {
        self.targets.read().await.len()
    }
}

fn generate_token() -> String {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut bytes = [0u8; 32];
    if SystemRandom::new().fill(&mut bytes).is_ok() {
        return bytes.iter().map(|b| format!("{:02x}", b)).collect();
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    format!("{:032x}{:016x}", nanos ^ (pid << 64), nanos.wrapping_mul(0x9e3779b97f4a7c15))
}

fn sanitize_header_value(val: &str) -> String {
    val.chars()
        .filter(|&c| c != '\r' && c != '\n' && c != '\0')
        .take(512)
        .collect()
}

async fn write_simple(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    body: &str,
) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{}",
        status,
        reason,
        body.len(),
        body
    );
    stream.write_all(resp.as_bytes()).await
}

fn parse_query_param<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v);
            }
        }
    }
    None
}

fn parse_range_header(raw: &str, total: u64) -> Option<(u64, u64)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    let (start_s, end_s) = spec.split_once('-')?;
    if total == 0 {
        return None;
    }
    let start: u64 = if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        total.saturating_sub(suffix)
    } else {
        start_s.parse().ok()?
    };
    let end: u64 = if start_s.is_empty() || end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if start > end || start >= total {
        None
    } else {
        Some((start, end))
    }
}

async fn handle_connection(proxy: Arc<NativeMediaProxy>, stream: TcpStream) -> std::io::Result<()> {
    const MAX_HEADER_LINE_BYTES: usize = 8192;
    const MAX_HEADERS: usize = 64;
    let read_timeout = Duration::from_secs(10);

    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let first_n = tokio::time::timeout(read_timeout, reader.read_line(&mut request_line))
        .await
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "request line timeout"))??;
    if first_n == 0 || first_n > MAX_HEADER_LINE_BYTES {
        return Ok(());
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let full_path = parts.next().unwrap_or("").to_string();

    let mut range_header: Option<String> = None;
    let mut token_header: Option<String> = None;
    let mut header_count = 0usize;
    loop {
        let mut line = String::new();
        let n = tokio::time::timeout(read_timeout, reader.read_line(&mut line))
            .await
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "header timeout"))??;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        header_count += 1;
        if n > MAX_HEADER_LINE_BYTES || header_count > MAX_HEADERS {
            let mut socket = reader.into_inner();
            return write_simple(&mut socket, 431, "Request Header Fields Too Large", "headers too large").await;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            let val = v.trim();
            if key.eq_ignore_ascii_case("range") {
                range_header = Some(val.to_string());
            } else if key.eq_ignore_ascii_case("x-hg-media-token") {
                token_header = Some(val.to_string());
            }
        }
    }

    let mut socket = reader.into_inner();
    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Content-Type\r\nConnection: close\r\n\r\n";
        return socket.write_all(resp.as_bytes()).await;
    }
    if method != "GET" && method != "HEAD" {
        return write_simple(&mut socket, 405, "Method Not Allowed", "method not allowed").await;
    }

    let (path, query) = full_path.split_once('?').unwrap_or((&full_path, ""));
    let query_token = parse_query_param(query, "token").unwrap_or("");
    let auth = token_header.as_deref().unwrap_or(query_token);
    if auth != proxy.token {
        return write_simple(&mut socket, 403, "Forbidden", "forbidden").await;
    }

    let Some(id) = path.strip_prefix("/media/") else {
        return write_simple(&mut socket, 404, "Not Found", "not found").await;
    };
    let (target, cancelled) = {
        let map = proxy.targets.read().await;
        let Some(entry) = map.get(id) else {
            return write_simple(&mut socket, 404, "Not Found", "media not found").await;
        };
        (entry.target.clone(), Arc::clone(&entry.cancelled))
    };

    match target {
        MediaTarget::LocalFile { path, content_type } => {
            serve_local_file(&mut socket, &method, path, &content_type, range_header.as_deref())
                .await
        }
        MediaTarget::Remote { url, headers } => {
            if method == "GET" {
                if let Some(raw_range) = range_header.as_deref() {
                    if let Some((bytes, total_size, content_type, start, end, open_tail)) =
                        lookup_first_chunk(&proxy.first_chunks, id, raw_range).await
                    {
                        if open_tail {
                            if let Some(total) = total_size.filter(|&t| t >= bytes.len() as u64 && t > 0) {
                                let head = format!(
                                    "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes 0-{}/{}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                                    content_type,
                                    total,
                                    total - 1,
                                    total
                                );
                                socket.write_all(head.as_bytes()).await?;
                                socket.write_all(&bytes).await?;
                                let next_offset = bytes.len() as u64;
                                if next_offset < total {
                                    let mut req = proxy
                                        .client
                                        .get(&url)
                                        .header("Range", format!("bytes={}-", next_offset));
                                    for (k, v) in &headers {
                                        req = req.header(k.as_str(), v.as_str());
                                    }
                                    if let Ok(resp) = req.send().await {
                                        let st = resp.status().as_u16();
                                        if st == 206 || (st == 200 && next_offset == 0) {
                                            let mut stream = resp.bytes_stream();
                                            while let Some(chunk) = stream.next().await {
                                                if cancelled.load(Ordering::Relaxed) {
                                                    break;
                                                }
                                                match chunk {
                                                    Ok(data) => {
                                                        if socket.write_all(&data).await.is_err() {
                                                            break;
                                                        }
                                                    }
                                                    Err(_) => break,
                                                }
                                            }
                                        }
                                    }
                                }
                                return Ok(());
                            }
                        } else {
                            let slice = &bytes[start..=end];
                            let total_str = total_size
                                .map(|t| t.to_string())
                                .unwrap_or_else(|| "*".to_string());
                            let head = format!(
                                "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                                content_type,
                                slice.len(),
                                start,
                                end,
                                total_str
                            );
                            socket.write_all(head.as_bytes()).await?;
                            socket.write_all(slice).await?;
                            return Ok(());
                        }
                    }
                }
            }
            serve_remote_stream(
                &proxy.client,
                &mut socket,
                &method,
                &url,
                &headers,
                range_header.as_deref(),
            )
            .await
        }
        MediaTarget::EncryptedRemote {
            url,
            headers,
            decryptor,
        } => {
            if method == "GET" {
                if let Some(raw_range) = range_header.as_deref() {
                    if let Some((bytes, total_size, content_type, start, end, open_tail)) =
                        lookup_first_chunk(&proxy.first_chunks, id, raw_range).await
                    {
                        if open_tail {
                            let total = total_size.unwrap_or(decryptor.total_out_size);
                            if total >= bytes.len() as u64 && total > 0 {
                                let head = format!(
                                    "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes 0-{}/{}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                                    content_type,
                                    total,
                                    total - 1,
                                    total
                                );
                                socket.write_all(head.as_bytes()).await?;
                                socket.write_all(&bytes).await?;
                                let next_offset = bytes.len() as u64;
                                if next_offset < total {
                                    stream_encrypted_body(
                                        &proxy.client,
                                        &mut socket,
                                        &url,
                                        &headers,
                                        &decryptor,
                                        next_offset,
                                        total - 1,
                                        &cancelled,
                                    )
                                    .await?;
                                }
                                return Ok(());
                            }
                        } else {
                            let slice = &bytes[start..=end];
                            let total_str = total_size
                                .unwrap_or(decryptor.total_out_size)
                                .to_string();
                            let head = format!(
                                "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                                content_type,
                                slice.len(),
                                start,
                                end,
                                total_str
                            );
                            socket.write_all(head.as_bytes()).await?;
                            socket.write_all(slice).await?;
                            return Ok(());
                        }
                    }
                }
            }
            serve_encrypted_remote(
                &proxy.client,
                &mut socket,
                &method,
                &url,
                &headers,
                decryptor,
                range_header.as_deref(),
                &cancelled,
            )
            .await
        }
    }
}

async fn store_first_chunk(
    cache: &Arc<RwLock<HashMap<String, CachedFirstChunk>>>,
    cache_id: String,
    bytes: Vec<u8>,
    total_size: Option<u64>,
    content_type: String,
) {
    if bytes.is_empty() || bytes.len() > FIRST_CHUNK_BYTES {
        return;
    }
    let now = std::time::Instant::now();
    let mut map = cache.write().await;
    map.retain(|_, v| now.duration_since(v.stored_at) < FIRST_CHUNK_TTL);
    if map.len() >= FIRST_CHUNK_MAX_ENTRIES {
        if let Some(oldest) = map
            .iter()
            .min_by_key(|(_, v)| v.last_used)
            .map(|(k, _)| k.clone())
        {
            map.remove(&oldest);
        }
    }
    map.insert(
        cache_id,
        CachedFirstChunk {
            bytes: Arc::new(bytes),
            total_size,
            content_type,
            stored_at: now,
            last_used: now,
        },
    );
}

async fn lookup_first_chunk(
    cache: &Arc<RwLock<HashMap<String, CachedFirstChunk>>>,
    id: &str,
    raw_range: &str,
) -> Option<(Arc<Vec<u8>>, Option<u64>, String, usize, usize, bool)> {
    let is_open_zero = is_open_from_zero_range(raw_range);
    let mut map = cache.write().await;
    let entry = map.get_mut(id)?;
    if entry.stored_at.elapsed() >= FIRST_CHUNK_TTL {
        map.remove(id);
        return None;
    }
    if is_open_zero {
        entry.last_used = std::time::Instant::now();
        Some((
            Arc::clone(&entry.bytes),
            entry.total_size,
            entry.content_type.clone(),
            0usize,
            entry.bytes.len().saturating_sub(1),
            true,
        ))
    } else if let Some((s, e)) = parse_first_chunk_range(raw_range, entry.bytes.len()) {
        entry.last_used = std::time::Instant::now();
        Some((
            Arc::clone(&entry.bytes),
            entry.total_size,
            entry.content_type.clone(),
            s,
            e,
            false,
        ))
    } else {
        None
    }
}

async fn fetch_encrypted_first_chunk(
    client: &reqwest::Client,
    url: &str,
    headers: &[(String, String)],
    ctx: &crate::hongguo::mp4_decrypt::StreamingMp4Decryptor,
) -> Option<Vec<u8>> {
    let total = ctx.total_out_size;
    if total == 0 {
        return None;
    }
    let target_len = total.min(FIRST_CHUNK_BYTES as u64) as usize;
    let mut out = Vec::with_capacity(target_len);
    let header_out_len = ctx.header_out.len() as u64;
    let moov_end_orig = ctx.moov_end_orig;
    let tail_end_orig = ctx.moov_end_orig.saturating_add(ctx.initial_tail.len() as u64);
    let mut cursor = 0u64;
    let end = (target_len as u64).saturating_sub(1);

    while cursor <= end {
        if cursor < header_out_len {
            let hdr_end = end.min(header_out_len - 1);
            let s = cursor as usize;
            let e = (hdr_end + 1) as usize;
            out.extend_from_slice(&ctx.header_out[s..e]);
            cursor = hdr_end + 1;
            continue;
        }
        let chunk_end = end;
        let orig_start_i = cursor as i128 - ctx.delta as i128;
        let orig_end_i = chunk_end as i128 - ctx.delta as i128;
        if orig_start_i < 0 || orig_end_i < 0 || orig_end_i > u64::MAX as i128 {
            return None;
        }
        let orig_start = orig_start_i as u64;
        let orig_end = orig_end_i as u64;
        if orig_end < orig_start {
            return None;
        }
        let (fetch_start, fetch_end) = ctx.expand_orig_range(orig_start, orig_end);
        let mut slice: Vec<u8>;
        if fetch_start >= moov_end_orig && fetch_end < tail_end_orig {
            let s = (fetch_start - moov_end_orig) as usize;
            let e = (fetch_end - moov_end_orig + 1) as usize;
            if e > ctx.initial_tail.len() || s > e {
                return None;
            }
            slice = ctx.initial_tail[s..e].to_vec();
        } else {
            let mut req = client
                .get(url)
                .timeout(Duration::from_secs(6))
                .header("Range", format!("bytes={}-{}", fetch_start, fetch_end));
            for (k, v) in headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let resp = req.send().await.ok()?;
            let code = resp.status().as_u16();
            if code != 200 && code != 206 {
                return None;
            }
            let raw = resp.bytes().await.ok()?;
            if code == 200 {
                let s = usize::try_from(fetch_start).ok()?;
                let e = usize::try_from(fetch_end + 1).ok()?;
                if e > raw.len() || s > e {
                    return None;
                }
                slice = raw[s..e].to_vec();
            } else {
                slice = raw.to_vec();
            }
        }
        ctx.decrypt_range_in_place(&mut slice, fetch_start);
        let cut_start = usize::try_from(orig_start - fetch_start).ok()?;
        let cut_end_excl = usize::try_from(orig_end - fetch_start + 1).ok()?;
        if cut_start > cut_end_excl || cut_end_excl > slice.len() {
            return None;
        }
        out.extend_from_slice(&slice[cut_start..cut_end_excl]);
        cursor = chunk_end + 1;
    }
    if out.is_empty() { None } else { Some(out) }
}

fn next_encrypted_chunk_end(cursor: u64, start: u64, end: u64) -> u64 {
    const FIRST_CHUNK_SIZE: u64 = 256 * 1024;
    const CHUNK_SIZE: u64 = 2 * 1024 * 1024;
    let active_chunk = if cursor == start || cursor < FIRST_CHUNK_SIZE {
        FIRST_CHUNK_SIZE
    } else {
        CHUNK_SIZE
    };
    end.min(cursor.saturating_add(active_chunk).saturating_sub(1))
}

async fn fetch_and_decrypt_chunk(
    client: reqwest::Client,
    url: String,
    headers: Vec<(String, String)>,
    ctx: Arc<crate::hongguo::mp4_decrypt::StreamingMp4Decryptor>,
    cursor: u64,
    chunk_end: u64,
    cancelled: Arc<AtomicBool>,
) -> Option<Vec<u8>> {
    if cancelled.load(Ordering::Relaxed) {
        return None;
    }
    let header_out_len = ctx.header_out.len() as u64;
    if cursor < header_out_len {
        let hdr_end = chunk_end.min(header_out_len - 1);
        let s = cursor as usize;
        let e = (hdr_end + 1) as usize;
        return Some(ctx.header_out[s..e].to_vec());
    }
    let moov_end_orig = ctx.moov_end_orig;
    let tail_end_orig = ctx.moov_end_orig.saturating_add(ctx.initial_tail.len() as u64);
    let orig_start_i = cursor as i128 - ctx.delta as i128;
    let orig_end_i = chunk_end as i128 - ctx.delta as i128;
    if orig_start_i < 0 || orig_end_i < 0 || orig_end_i > u64::MAX as i128 {
        return None;
    }
    let orig_start = orig_start_i as u64;
    let orig_end = orig_end_i as u64;
    if orig_end < orig_start {
        return None;
    }
    let (fetch_start, fetch_end) = ctx.expand_orig_range(orig_start, orig_end);
    let mut slice: Vec<u8>;
    if fetch_start >= moov_end_orig && fetch_end < tail_end_orig {
        let s = (fetch_start - moov_end_orig) as usize;
        let e = (fetch_end - moov_end_orig + 1) as usize;
        if e > ctx.initial_tail.len() || s > e {
            return None;
        }
        slice = ctx.initial_tail[s..e].to_vec();
    } else {
        let mut req = client.get(&url);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        req = req.header("Range", format!("bytes={}-{}", fetch_start, fetch_end));
        let resp = req.send().await.ok()?;
        if cancelled.load(Ordering::Relaxed) {
            return None;
        }
        let code = resp.status().as_u16();
        if code != 200 && code != 206 {
            return None;
        }
        let raw = resp.bytes().await.ok()?;
        if cancelled.load(Ordering::Relaxed) {
            return None;
        }
        if code == 200 {
            let s = usize::try_from(fetch_start).ok()?;
            let e = usize::try_from(fetch_end + 1).ok()?;
            if e > raw.len() || s > e {
                return None;
            }
            slice = raw[s..e].to_vec();
        } else {
            slice = raw.to_vec();
        }
    }
    ctx.decrypt_range_in_place(&mut slice, fetch_start);
    let cut_start = usize::try_from(orig_start - fetch_start).ok()?;
    let cut_end_excl = usize::try_from(orig_end - fetch_start + 1).ok()?;
    if cut_start > cut_end_excl || cut_end_excl > slice.len() {
        return None;
    }
    Some(slice[cut_start..cut_end_excl].to_vec())
}

/// 双缓冲流水线加密流转发：写回块 N 的同时异步预取并解密块 N+1，
/// 断开或 `unregister()` 时立即 `abort` 在途任务，消除每块停等一个 RTT 的周期卡顿。
async fn stream_encrypted_body(
    client: &reqwest::Client,
    socket: &mut TcpStream,
    url: &str,
    headers: &[(String, String)],
    ctx: &Arc<crate::hongguo::mp4_decrypt::StreamingMp4Decryptor>,
    start: u64,
    end: u64,
    cancelled: &Arc<AtomicBool>,
) -> std::io::Result<()> {
    let header_out_len = ctx.header_out.len() as u64;
    let mut cursor = start;

    // 头部字节直接命中内存，零异步开销写回。
    while cursor <= end && cursor < header_out_len {
        if cancelled.load(Ordering::Relaxed) {
            return Ok(());
        }
        let hdr_end = end.min(header_out_len - 1);
        let s = cursor as usize;
        let e = (hdr_end + 1) as usize;
        if socket.write_all(&ctx.header_out[s..e]).await.is_err() {
            return Ok(());
        }
        cursor = hdr_end + 1;
    }
    if cursor > end {
        return Ok(());
    }

    let first_end = next_encrypted_chunk_end(cursor, start, end);
    let mut inflight = Some(tokio::spawn(fetch_and_decrypt_chunk(
        client.clone(),
        url.to_string(),
        headers.to_vec(),
        Arc::clone(ctx),
        cursor,
        first_end,
        Arc::clone(cancelled),
    )));
    let mut current_end = first_end;

    while let Some(task) = inflight.take() {
        if cancelled.load(Ordering::Relaxed) {
            task.abort();
            break;
        }
        let next_cursor = current_end + 1;
        let next_task = if next_cursor <= end {
            let next_end = next_encrypted_chunk_end(next_cursor, start, end);
            let spawned = tokio::spawn(fetch_and_decrypt_chunk(
                client.clone(),
                url.to_string(),
                headers.to_vec(),
                Arc::clone(ctx),
                next_cursor,
                next_end,
                Arc::clone(cancelled),
            ));
            Some((next_end, spawned))
        } else {
            None
        };

        let chunk = match task.await {
            Ok(Some(data)) => data,
            _ => {
                if let Some((_, nt)) = next_task {
                    nt.abort();
                }
                break;
            }
        };

        if cancelled.load(Ordering::Relaxed) || socket.write_all(&chunk).await.is_err() {
            if let Some((_, nt)) = next_task {
                nt.abort();
            }
            break;
        }

        if let Some((ne, nt)) = next_task {
            current_end = ne;
            inflight = Some(nt);
        }
    }
    Ok(())
}

async fn serve_encrypted_remote(
    client: &reqwest::Client,
    socket: &mut TcpStream,
    method: &str,
    url: &str,
    headers: &[(String, String)],
    decryptor: Arc<crate::hongguo::mp4_decrypt::StreamingMp4Decryptor>,
    range: Option<&str>,
    cancelled: &Arc<AtomicBool>,
) -> std::io::Result<()> {
    let ctx = decryptor;
    let total = ctx.total_out_size;
    if method == "HEAD" {
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
            total
        );
        return socket.write_all(head.as_bytes()).await;
    }

    let (status, start, end, content_range) = match range {
        None => (200u16, 0u64, total.saturating_sub(1), None),
        Some(raw) => match parse_range_header(raw, total) {
            Some((s, e)) => (206u16, s, e, Some(format!("bytes {}-{}/{}", s, e, total))),
            None => {
                let resp = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{}\r\nContent-Length: 0\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                    total
                );
                return socket.write_all(resp.as_bytes()).await;
            }
        },
    };
    if total == 0 {
        return write_simple(socket, 416, "Range Not Satisfiable", "empty media").await;
    }
    let length = end - start + 1;
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n",
        status,
        if status == 206 { "Partial Content" } else { "OK" },
        length
    );
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    head.push_str("\r\n");
    socket.write_all(head.as_bytes()).await?;

    stream_encrypted_body(client, socket, url, headers, &ctx, start, end, cancelled).await
}

async fn serve_local_file(
    socket: &mut TcpStream,
    method: &str,
    path: PathBuf,
    content_type: &str,
    range: Option<&str>,
) -> std::io::Result<()> {
    let mut file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(_) => return write_simple(socket, 404, "Not Found", "file missing").await,
    };
    let total = file.metadata().await?.len();
    let (status, start, end, content_range) = match range.and_then(|r| parse_range_header(r, total)) {
        Some((s, e)) => (206, s, e, Some(format!("bytes {}-{}/{}", s, e, total))),
        None => (200, 0, total.saturating_sub(1), None),
    };
    let length = if total == 0 { 0 } else { end - start + 1 };

    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n",
        status,
        if status == 206 { "Partial Content" } else { "OK" },
        content_type,
        length
    );
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    head.push_str("\r\n");
    socket.write_all(head.as_bytes()).await?;

    if method == "HEAD" || length == 0 {
        return Ok(());
    }
    file.seek(SeekFrom::Start(start)).await?;
    let mut remaining = length;
    let mut buf = vec![0u8; 64 * 1024];
    while remaining > 0 {
        let to_read = remaining.min(buf.len() as u64) as usize;
        let n = file.read(&mut buf[..to_read]).await?;
        if n == 0 {
            break;
        }
        if socket.write_all(&buf[..n]).await.is_err() {
            break;
        }
        remaining -= n as u64;
    }
    Ok(())
}

async fn serve_remote_stream(
    client: &reqwest::Client,
    socket: &mut TcpStream,
    method: &str,
    url: &str,
    headers: &[(String, String)],
    range: Option<&str>,
) -> std::io::Result<()> {
    let mut req = if method == "HEAD" {
        client.head(url)
    } else {
        client.get(url)
    };
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    if let Some(r) = range {
        req = req.header("Range", r);
    }
    let resp = match req.send().await {
        Ok(r) => r,
        Err(_err) => {
            return write_simple(socket, 502, "Bad Gateway", "upstream request failed").await;
        }
    };

    let status = resp.status();
    let content_type = sanitize_header_value(
        resp.headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("video/mp4"),
    );
    let content_len = resp
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .map(sanitize_header_value);
    let content_range = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(sanitize_header_value);

    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n",
        status.as_u16(),
        sanitize_header_value(status.canonical_reason().unwrap_or("OK")),
        content_type
    );
    if let Some(cl) = content_len {
        head.push_str(&format!("Content-Length: {}\r\n", cl));
    }
    if let Some(cr) = content_range {
        head.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    head.push_str("\r\n");
    socket.write_all(head.as_bytes()).await?;

    if method == "HEAD" {
        return Ok(());
    }
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(bytes) => {
                if socket.write_all(&bytes).await.is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_open_zero_range_and_closed_first_chunk() {
        assert!(is_open_from_zero_range("bytes=0-"));
        assert!(is_open_from_zero_range(" bytes=0- "));
        assert!(!is_open_from_zero_range("bytes=0-1023"));
        assert!(!is_open_from_zero_range("bytes=100-"));
        assert_eq!(parse_first_chunk_range("bytes=0-1023", 4096), Some((0, 1023)));
        assert_eq!(parse_first_chunk_range("bytes=0-", 4096), None);
    }

    #[tokio::test]
    async fn first_chunk_cache_hits_open_and_closed_ranges_and_evicts_lru() {
        let cache: Arc<RwLock<HashMap<String, CachedFirstChunk>>> =
            Arc::new(RwLock::new(HashMap::new()));
        store_first_chunk(
            &cache,
            "m1".to_string(),
            vec![7u8; 2048],
            Some(10_000),
            "video/mp4".to_string(),
        )
        .await;

        let open_hit = lookup_first_chunk(&cache, "m1", "bytes=0-").await;
        assert!(matches!(open_hit, Some((_, Some(10_000), _, 0, 2047, true))));

        let closed_hit = lookup_first_chunk(&cache, "m1", "bytes=0-511").await;
        assert!(matches!(closed_hit, Some((_, Some(10_000), _, 0, 511, false))));

        let miss = lookup_first_chunk(&cache, "m1", "bytes=2048-").await;
        assert!(miss.is_none());

        for i in 2..=(FIRST_CHUNK_MAX_ENTRIES + 2) {
            store_first_chunk(
                &cache,
                format!("m{}", i),
                vec![1u8; 64],
                Some(64),
                "video/mp4".to_string(),
            )
            .await;
        }
        assert!(cache.read().await.len() <= FIRST_CHUNK_MAX_ENTRIES);
    }
}

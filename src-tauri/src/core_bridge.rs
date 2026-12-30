//! 无 WebView2 的本地核心桥接服务（`--core-server`）。
//! 直接复用 `hongguo/*`、`media_proxy` 与 `cover_cache`，通过 `127.0.0.1` + 随机令牌
//! 向 Flutter 原生前端提供真实推荐流、片库榜单、封面缓存与 CENC-AES-CTR 流式解密代理地址。

use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use crate::cover_cache;
use crate::hongguo::account_client::{
    account_json, assert_ok_code, build_reservation_payload, clean_cover, finish_web_redirect,
    folder_detail_payload, now_ms, parse_bookshelf_folder_item, parse_bookshelf_folders,
    parse_favorites, parse_history, parse_passport_profile, parse_qr, random_uuid_v4,
    registered_playback_device, response_data, response_data_allowing_empty, web_json,
    AccountJsonOptions, CookieJar, Credentials, Profile, LQ_HOST, WEB_BASE,
};
use crate::hongguo::app_catalog::AppCatalogService;
use crate::hongguo::app_feed::AppFeedService;
use crate::hongguo::app_playback::AppPlaybackService;
use crate::hongguo::app_search::AppSearchService;
use crate::hongguo::comments::AppCommentsService;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::mp4_decrypt::{decrypt_mp4_file, parse_content_key};
use crate::media_proxy::{MediaTarget, NativeMediaProxy};
use futures_util::StreamExt;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

struct QrLoginSession {
    id: String,
    token: String,
    jar: CookieJar,
    expires_at_ms: u64,
}

struct CoreAccountState {
    cookie: String,
    profile: Option<Profile>,
    last_sync_at_ms: Option<u64>,
    login: Option<QrLoginSession>,
    session_path: PathBuf,
}

impl CoreAccountState {
    fn open(session_path: PathBuf) -> Self {
        let mut state = Self {
            cookie: String::new(),
            profile: None,
            last_sync_at_ms: None,
            login: None,
            session_path,
        };
        state.try_restore();
        state
    }

    fn try_restore(&mut self) {
        if !crate::dpapi::is_available() {
            return;
        }
        let Ok(bytes) = std::fs::read(&self.session_path) else {
            return;
        };
        let Ok(plain) = crate::dpapi::unprotect(&bytes) else {
            return;
        };
        let Ok(val) = serde_json::from_slice::<Value>(&plain) else {
            return;
        };
        let cookie = val.get("cookie").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let uid = val.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let nickname = val.get("nickname").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if !cookie.is_empty() && !uid.is_empty() {
            self.cookie = cookie;
            self.profile = Some(Profile { id: uid, nickname });
            self.last_sync_at_ms = val.get("lastSyncAt").and_then(Value::as_u64);
        }
    }

    fn persist(&self) -> Result<(), String> {
        if !crate::dpapi::is_available() {
            return Err("当前环境不支持 DPAPI 加密，登录态仅本次运行有效".to_string());
        }
        let Some(p) = &self.profile else {
            return Ok(());
        };
        let payload = json!({
            "cookie": self.cookie,
            "id": p.id,
            "nickname": p.nickname,
            "lastSyncAt": self.last_sync_at_ms,
        });
        let raw = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
        let cipher = crate::dpapi::protect(&raw).map_err(|e| format!("会话加密失败：{}", e))?;
        write_atomic(&self.session_path, &cipher)
    }

    fn recommendation_scope(&self) -> String {
        use sha2::{Digest, Sha256};
        match &self.profile {
            Some(p) if !p.id.is_empty() && !self.cookie.trim().is_empty() =>
                format!("{:x}", Sha256::digest(format!("recommend:{}", p.id))),
            _ => "guest".into(),
        }
    }

    fn public_status(&self) -> Value {
        let profile_json = self.profile.as_ref().map(|p| {
            let masked = if p.id.len() > 6 {
                format!("{}****{}", &p.id[..3], &p.id[p.id.len() - 3..])
            } else {
                "****".to_string()
            };
            json!({
                "nickname": if p.nickname.is_empty() { "红果用户" } else { &p.nickname },
                "uidMasked": masked,
            })
        });
        json!({
            "success": true,
            "signedIn": self.profile.is_some() && !self.cookie.is_empty(),
            "recommendationScope": self.recommendation_scope(),
            "profile": profile_json,
            "lastSyncAt": self.last_sync_at_ms,
            "dpapiAvailable": crate::dpapi::is_available(),
        })
    }
}

struct CoreState {
    token: String,
    http: reqwest::Client,
    feed: AppFeedService,
    catalog: AppCatalogService,
    playback: AppPlaybackService,
    search: AppSearchService,
    comments: AppCommentsService,
    danmaku: DanmakuService,
    account: tokio::sync::Mutex<CoreAccountState>,
    downloads: tokio::sync::Mutex<DownloadManager>,
    proxy: Arc<NativeMediaProxy>,
    rec_state_path: PathBuf,
    recommendation_gate: tokio::sync::Mutex<()>,
    prefs_path: PathBuf,
}

#[derive(Clone)]
struct DownloadTaskRecord {
    id: String,
    series_id: String,
    title: String,
    vid: String,
    vid_index: u64,
    quality: String,
    status: String, // queued | downloading | decrypting | done | cancelled | failed
    bytes_downloaded: u64,
    total_bytes: u64,
    file_path: String,
    error: String,
    content_type: String,
    created_at_ms: u64,
}

impl DownloadTaskRecord {
    fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "seriesId": self.series_id,
            "title": self.title,
            "vid": self.vid,
            "vidIndex": self.vid_index,
            "quality": self.quality,
            "status": self.status,
            "bytesDownloaded": self.bytes_downloaded,
            "totalBytes": self.total_bytes,
            "filePath": self.file_path,
            "error": self.error,
            "contentType": self.content_type,
            "createdAtMs": self.created_at_ms,
        })
    }
}

struct DownloadManager {
    tasks: Vec<DownloadTaskRecord>,
    cancels: HashMap<String, Arc<AtomicBool>>,
    state_path: PathBuf,
}

impl DownloadManager {
    fn open(state_path: PathBuf) -> Self {
        let mut mgr = Self {
            tasks: Vec::new(),
            cancels: HashMap::new(),
            state_path,
        };
        if let Ok(raw) = std::fs::read_to_string(&mgr.state_path) {
            if let Ok(arr) = serde_json::from_str::<Vec<Value>>(&raw) {
                for v in arr.into_iter().take(100) {
                    let status = v.get("status").and_then(Value::as_str).unwrap_or("failed");
                    let normalized = if matches!(status, "queued" | "downloading" | "decrypting") {
                        "cancelled"
                    } else {
                        status
                    };
                    mgr.tasks.push(DownloadTaskRecord {
                        id: v.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
                        series_id: v.get("seriesId").and_then(Value::as_str).unwrap_or("").to_string(),
                        title: v.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
                        vid: v.get("vid").and_then(Value::as_str).unwrap_or("").to_string(),
                        vid_index: v.get("vidIndex").and_then(Value::as_u64).unwrap_or(1),
                        quality: v.get("quality").and_then(Value::as_str).unwrap_or("auto").to_string(),
                        status: normalized.to_string(),
                        bytes_downloaded: v.get("bytesDownloaded").and_then(Value::as_u64).unwrap_or(0),
                        total_bytes: v.get("totalBytes").and_then(Value::as_u64).unwrap_or(0),
                        file_path: v.get("filePath").and_then(Value::as_str).unwrap_or("").to_string(),
                        error: v.get("error").and_then(Value::as_str).unwrap_or("").to_string(),
                        content_type: v.get("contentType").and_then(Value::as_str).unwrap_or("short_drama").to_string(),
                        created_at_ms: v.get("createdAtMs").and_then(Value::as_u64).unwrap_or(0),
                    });
                }
            }
        }
        mgr
    }

    fn persist(&self) {
        let list: Vec<Value> = self.tasks.iter().take(100).map(|t| t.to_json()).collect();
        if let Ok(s) = serde_json::to_string_pretty(&list) {
            let _ = write_atomic(&self.state_path, s.as_bytes());
        }
    }

    fn list_json(&self) -> Value {
        json!({
            "success": true,
            "items": self.tasks.iter().map(|t| t.to_json()).collect::<Vec<_>>(),
        })
    }
}

fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "hongguo_drama".to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

fn resolve_download_state_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("hongguo-drama").join("flutter-core");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("downloads.json")
}

fn resolve_download_dir() -> PathBuf {
    let base = std::env::var_os("USERPROFILE")
        .map(|p| PathBuf::from(p).join("Videos").join("HongguoDrama"))
        .unwrap_or_else(|| std::env::temp_dir().join("HongguoDrama"));
    let _ = std::fs::create_dir_all(&base);
    base
}

fn resolve_download_dir_with_prefs(prefs_path: &PathBuf) -> PathBuf {
    let prefs = read_prefs_file(prefs_path);
    if let Some(custom) = prefs.get("downloadDir").and_then(Value::as_str) {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if std::fs::create_dir_all(&p).is_ok() {
                return p;
            }
        }
    }
    resolve_download_dir()
}

async fn run_download_task(
    state: Arc<CoreState>,
    task_id: String,
    series_id: String,
    title: String,
    raw_vid: String,
    vid_index: u64,
    quality: String,
    content_type: String,
    cancel: Arc<AtomicBool>,
) {
    let cleanup_state = Arc::clone(&state);
    let cleanup_id = task_id.clone();
    run_download_task_inner(
        state,
        task_id,
        series_id,
        title,
        raw_vid,
        vid_index,
        quality,
        content_type,
        cancel,
    )
    .await;
    // 确保任何错误/取消提前返回路径都会清理 cancels，防止内存泄漏
    cleanup_state.downloads.lock().await.cancels.remove(&cleanup_id);
}

async fn run_download_task_inner(
    state: Arc<CoreState>,
    task_id: String,
    series_id: String,
    title: String,
    raw_vid: String,
    vid_index: u64,
    quality: String,
    content_type: String,
    cancel: Arc<AtomicBool>,
) {
    let update = |status: Option<&str>, got: Option<u64>, total: Option<u64>, path: Option<String>, err: Option<String>, persist: bool| {
        let st = Arc::clone(&state);
        let id = task_id.clone();
        let status_owned = status.map(str::to_string);
        async move {
            let mut mgr = st.downloads.lock().await;
            if let Some(t) = mgr.tasks.iter_mut().find(|x| x.id == id) {
                if let Some(s) = status_owned {
                    t.status = s;
                }
                if let Some(g) = got {
                    t.bytes_downloaded = g;
                }
                if let Some(tot) = total {
                    t.total_bytes = tot;
                }
                if let Some(p) = path {
                    t.file_path = p;
                }
                if let Some(e) = err {
                    t.error = e;
                }
            }
            if persist {
                mgr.persist();
            }
        }
    };

    if cancel.load(Ordering::Relaxed) {
        update(Some("cancelled"), None, None, None, None, true).await;
        return;
    }

    let vid = if crate::text_export::is_hongguo_id(&raw_vid) || series_id.is_empty() {
        raw_vid
    } else {
        match state.playback.resolve_app_vid_by_index(&series_id, vid_index).await {
            Ok(v) => v,
            Err(err) => {
                update(Some("failed"), None, None, None, Some(err), true).await;
                return;
            }
        }
    };
    if vid.is_empty() {
        update(Some("failed"), None, None, None, Some("缺少视频 vid".to_string()), true).await;
        return;
    }

    let resolved = match state
        .playback
        .resolve_play_streams(&vid, &content_type, false, Some(&quality), true)
        .await
    {
        Ok(r) => r,
        Err(err) => {
            update(Some("failed"), None, None, None, Some(err), true).await;
            return;
        }
    };

    let variants: Vec<Value> = resolved
        .get("variants")
        .and_then(Value::as_array)
        .cloned()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| vec![resolved]);
    let Some(picked) = variants
        .into_iter()
        .find(|v| !v.get("url").and_then(Value::as_str).unwrap_or("").trim().is_empty())
    else {
        update(Some("failed"), None, None, None, Some("未找到可用下载流".to_string()), true).await;
        return;
    };

    let remote_url = picked.get("url").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let raw_key = picked.get("contentKey").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let dir = resolve_download_dir_with_prefs(&state.prefs_path).join(sanitize_filename(&title));
    let _ = std::fs::create_dir_all(&dir);
    let final_path = dir.join(format!("第{:02}集.mp4", vid_index));
    let part_path = dir.join(format!("第{:02}集.mp4.part", vid_index));

    update(
        Some("downloading"),
        Some(0),
        None,
        Some(final_path.to_string_lossy().into_owned()),
        Some(String::new()),
        true,
    )
    .await;

    let resp = match state
        .http
        .get(&remote_url)
        .header("User-Agent", crate::commands::hongguo::ONLINE_UA)
        .header("Accept", "*/*")
        .header("Accept-Encoding", "identity")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            update(Some("failed"), None, None, None, Some(format!("下载失败 HTTP {}", r.status().as_u16())), true).await;
            return;
        }
        Err(err) => {
            update(Some("failed"), None, None, None, Some(err.to_string()), true).await;
            return;
        }
    };

    let total = resp.content_length().unwrap_or(0);
    update(None, Some(0), Some(total), None, None, false).await;

    let mut file = match tokio::fs::File::create(&part_path).await {
        Ok(f) => f,
        Err(err) => {
            update(Some("failed"), None, None, None, Some(err.to_string()), true).await;
            return;
        }
    };

    let mut got: u64 = 0;
    let mut last_notify: u64 = 0;
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if cancel.load(Ordering::Relaxed) {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            update(Some("cancelled"), None, None, None, None, true).await;
            return;
        }
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(err) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                update(Some("failed"), None, None, None, Some(err.to_string()), true).await;
                return;
            }
        };
        if let Err(err) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            update(Some("failed"), None, None, None, Some(err.to_string()), true).await;
            return;
        }
        got += chunk.len() as u64;
        if got - last_notify >= 256 * 1024 {
            last_notify = got;
            update(None, Some(got), None, None, None, false).await;
        }
    }
    let _ = file.flush().await;
    drop(file);

    if !raw_key.is_empty() {
        let Some(key) = parse_content_key(&raw_key) else {
            let _ = tokio::fs::remove_file(&part_path).await;
            update(Some("failed"), None, None, None, Some("密钥格式无效".to_string()), true).await;
            return;
        };
        update(Some("decrypting"), Some(got), Some(total.max(got)), None, None, false).await;
        let src_p = part_path.clone();
        let dst_p = final_path.clone();
        let dec_res = tokio::task::spawn_blocking(move || decrypt_mp4_file(&src_p, &dst_p, &key)).await;
        let _ = tokio::fs::remove_file(&part_path).await;
        match dec_res {
            Ok(Ok(_)) => {
                update(Some("done"), Some(got), Some(total.max(got)), None, None, true).await;
            }
            Ok(Err(err)) => {
                update(Some("failed"), None, None, None, Some(err), true).await;
            }
            Err(err) => {
                update(Some("failed"), None, None, None, Some(err.to_string()), true).await;
            }
        }
    } else {
        match tokio::fs::rename(&part_path, &final_path).await {
            Ok(()) => update(Some("done"), Some(got), Some(total.max(got)), None, None, true).await,
            Err(err) => {
                let _ = tokio::fs::remove_file(&part_path).await;
                update(Some("failed"), None, None, None, Some(err.to_string()), true).await;
            }
        }
    }
}

fn generate_token() -> String {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut bytes = [0u8; 24];
    if SystemRandom::new().fill(&mut bytes).is_ok() {
        return bytes.iter().map(|b| format!("{:02x}", b)).collect();
    }
    format!("core{:x}", std::process::id())
}

fn resolve_rec_state_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("hongguo-drama").join("flutter-core");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("recommend-state.json")
}

fn resolve_prefs_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("hongguo-drama").join("flutter-core");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("prefs.json")
}

fn resolve_account_session_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("hongguo-drama").join("flutter-core");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("account-session.bin")
}

fn read_prefs_file(path: &PathBuf) -> Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}))
}

fn write_atomic(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    for delay_ms in [0u64, 20, 40, 80] {
        if delay_ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
        }
        if std::fs::rename(&tmp, path).is_ok() {
            return Ok(());
        }
    }
    // Windows 目标文件被短时占用时兜底覆盖写并清理临时文件
    let res = std::fs::write(path, bytes).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&tmp);
    res
}

fn write_prefs_file(path: &PathBuf, value: &Value) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    write_atomic(path, serialized.as_bytes())
}

fn decode_query_value(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                } else {
                    out.push(bytes[i]);
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn get_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(decode_query_value(v));
            }
        }
    }
    None
}

// Ignore refreshed query signatures. Distinguish alternatives sharing the same path.
fn playback_routes(variants: Vec<Value>, failed: &str) -> Vec<(String, Value)> {
    use sha2::{Digest, Sha256};
    let mut counts = std::collections::HashMap::new();
    let mut routes = Vec::new();
    for variant in variants {
        let url = variant["url"].as_str().unwrap_or("").trim();
        let path = url.split('?').next().unwrap_or_default();
        let hash = format!("{:x}", Sha256::digest(path.as_bytes()));
        let count = counts.entry(hash.clone()).or_insert(0usize);
        let id = format!("{hash}-{count}");
        *count += 1;
        routes.push((id, variant));
    }
    if let Some(i) = routes.iter().position(|(id, _)| id == failed) {
        let quality = routes[i].1["quality"].clone();
        routes.sort_by_key(|(id, variant)| (id == failed, variant["quality"] != quality));
    }
    routes
}

#[cfg(test)]
mod route_tests {
    use super::*;

    #[test]
    fn retries_same_quality_first_even_after_url_refresh() {
        let mut variants = vec![
            json!({"url":"https://a.example/video?old", "quality":"720p"}),
            json!({"url":"https://b.example/video", "quality":"540p"}),
            json!({"url":"https://c.example/video", "quality":"720p"}),
        ];
        let failed = playback_routes(variants.clone(), "")[0].0.clone();
        variants[0]["url"] = json!("https://a.example/video?new");
        let ordered = playback_routes(variants.clone(), &failed);
        assert_eq!(ordered[0].1, variants[2]);
        assert_eq!(ordered[1].1, variants[1]);
        assert_eq!(ordered[2].0, failed);
        assert_eq!(playback_routes(vec![variants[0].clone()], &failed).len(), 1);
    }
}

async fn write_http(
    socket: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        status,
        reason,
        content_type,
        body.len()
    );
    socket.write_all(head.as_bytes()).await?;
    socket.write_all(body).await
}

async fn write_json(socket: &mut TcpStream, status: u16, reason: &str, val: &Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(val).unwrap_or_else(|_| b"{}".to_vec());
    write_http(socket, status, reason, "application/json; charset=utf-8", &body).await
}

async fn handle_request(state: Arc<CoreState>, stream: TcpStream) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let n = tokio::time::timeout(Duration::from_secs(10), reader.read_line(&mut request_line))
        .await
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "timeout"))??;
    if n == 0 {
        return Ok(());
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("").to_string();

    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        let read_n = tokio::time::timeout(Duration::from_secs(10), reader.read_line(&mut line))
            .await
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "timeout"))??;
        if read_n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().unwrap_or(0).min(128 * 1024);
            }
        }
    }

    let mut req_body = Vec::new();
    if content_length > 0 {
        req_body.resize(content_length, 0);
        tokio::time::timeout(Duration::from_secs(10), reader.read_exact(&mut req_body))
            .await
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "timeout"))??;
    }

    let mut socket = reader.into_inner();
    if method == "OPTIONS" {
        return write_http(&mut socket, 204, "No Content", "text/plain", &[]).await;
    }

    let (path, query) = target.split_once('?').unwrap_or((&target, ""));
    if path == "/api/health" {
        return write_json(&mut socket, 200, "OK", &json!({ "ok": true, "proxyPort": state.proxy.port() })).await;
    }

    let provided = get_query_param(query, "token").unwrap_or_default();
    if provided != state.token {
        return write_json(&mut socket, 403, "Forbidden", &json!({ "success": false, "error": "forbidden" })).await;
    }

    match path {
        "/api/download/list" => {
            let mgr = state.downloads.lock().await;
            let default_dir = resolve_download_dir().to_string_lossy().into_owned();
            let current_dir = resolve_download_dir_with_prefs(&state.prefs_path).to_string_lossy().into_owned();
            let mut body = mgr.list_json();
            if let Some(obj) = body.as_object_mut() {
                obj.insert("downloadDir".to_string(), json!(current_dir));
                obj.insert("defaultDir".to_string(), json!(default_dir));
            }
            write_json(&mut socket, 200, "OK", &body).await
        }
        "/api/download/enqueue" => {
            let incoming: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or_else(|_| json!({}));
            let series_id = incoming.get("seriesId").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let title = incoming.get("title").and_then(Value::as_str).unwrap_or("未命名短剧").trim().to_string();
            let vid = incoming.get("vid").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let vid_index = incoming.get("vidIndex").and_then(Value::as_u64).unwrap_or(1);
            let quality = incoming.get("quality").and_then(Value::as_str).unwrap_or("auto").to_string();
            let content_type = incoming.get("contentType").and_then(Value::as_str).unwrap_or("short_drama").to_string();
            if series_id.is_empty() && vid.is_empty() {
                return write_json(&mut socket, 400, "Bad Request", &json!({ "success": false, "error": "缺少剧集或分集编号" })).await;
            }
            let task_id = random_uuid_v4();
            let cancel = Arc::new(AtomicBool::new(false));
            let record = DownloadTaskRecord {
                id: task_id.clone(),
                series_id: series_id.clone(),
                title: title.clone(),
                vid: vid.clone(),
                vid_index,
                quality: quality.clone(),
                status: "queued".to_string(),
                bytes_downloaded: 0,
                total_bytes: 0,
                file_path: String::new(),
                error: String::new(),
                content_type: content_type.clone(),
                created_at_ms: now_ms(),
            };
            {
                let mut mgr = state.downloads.lock().await;
                mgr.tasks.insert(0, record.clone());
                if mgr.tasks.len() > 100 {
                    mgr.tasks.truncate(100);
                }
                mgr.cancels.insert(task_id.clone(), Arc::clone(&cancel));
                mgr.persist();
            }
            let st = Arc::clone(&state);
            tokio::spawn(async move {
                run_download_task(st, task_id, series_id, title, vid, vid_index, quality, content_type, cancel).await;
            });
            write_json(&mut socket, 200, "OK", &json!({ "success": true, "task": record.to_json() })).await
        }
        "/api/download/cancel" => {
            let incoming: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or_else(|_| json!({}));
            let id = incoming
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| get_query_param(query, "id"))
                .unwrap_or_default();
            let mut mgr = state.downloads.lock().await;
            if let Some(flag) = mgr.cancels.remove(&id) {
                flag.store(true, Ordering::Relaxed);
            }
            if let Some(t) = mgr.tasks.iter_mut().find(|x| x.id == id) {
                if matches!(t.status.as_str(), "queued" | "downloading" | "decrypting") {
                    t.status = "cancelled".to_string();
                }
            }
            mgr.persist();
            write_json(&mut socket, 200, "OK", &mgr.list_json()).await
        }
        "/api/download/retry" => {
            let incoming: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or_else(|_| json!({}));
            let id = incoming.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let cancel = Arc::new(AtomicBool::new(false));
            let spawned = {
                let mut mgr = state.downloads.lock().await;
                if let Some(t) = mgr.tasks.iter_mut().find(|x| x.id == id) {
                    if matches!(t.status.as_str(), "queued" | "downloading" | "decrypting") {
                        None
                    } else {
                        t.status = "queued".to_string();
                        t.bytes_downloaded = 0;
                        t.total_bytes = 0;
                        t.error = String::new();
                        let args = (
                            t.id.clone(),
                            t.series_id.clone(),
                            t.title.clone(),
                            t.vid.clone(),
                            t.vid_index,
                            t.quality.clone(),
                            if t.content_type.is_empty() { "short_drama".to_string() } else { t.content_type.clone() },
                        );
                        mgr.cancels.insert(args.0.clone(), Arc::clone(&cancel));
                        mgr.persist();
                        Some(args)
                    }
                } else {
                    None
                }
            };
            if let Some((task_id, series_id, title, vid, vid_index, quality, content_type)) = spawned {
                let st = Arc::clone(&state);
                tokio::spawn(async move {
                    run_download_task(st, task_id, series_id, title, vid, vid_index, quality, content_type, cancel).await;
                });
                let mgr = state.downloads.lock().await;
                write_json(&mut socket, 200, "OK", &mgr.list_json()).await
            } else {
                write_json(&mut socket, 404, "Not Found", &json!({ "success": false, "error": "任务不存在或正在运行" })).await
            }
        }
        "/api/download/delete" => {
            let incoming: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or_else(|_| json!({}));
            let id = incoming.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let mut mgr = state.downloads.lock().await;
            if id == "__clear_done__" {
                mgr.tasks.retain(|t| matches!(t.status.as_str(), "queued" | "downloading" | "decrypting"));
            } else {
                if let Some(flag) = mgr.cancels.remove(&id) {
                    flag.store(true, Ordering::Relaxed);
                }
                mgr.tasks.retain(|t| t.id != id);
            }
            mgr.persist();
            write_json(&mut socket, 200, "OK", &mgr.list_json()).await
        }
        "/api/account/status" => {
            let guard = state.account.lock().await;
            write_json(&mut socket, 200, "OK", &guard.public_status()).await
        }
        "/api/account/qr/start" => {
            let mut jar = CookieJar::default();
            let next_param = format!("{}/", WEB_BASE);
            let res = web_json(
                &state.http,
                "/passport/web/get_qrcode/",
                &[("next".into(), next_param.clone())],
                &mut jar,
                &next_param,
            )
            .await;
            let payload = match res {
                Ok(p) => p,
                Err(err) => {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await;
                }
            };
            let qr = match parse_qr(&payload) {
                Ok(q) => q,
                Err(err) => {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await;
                }
            };
            let expires_in = qr.get("expiresIn").and_then(Value::as_i64).unwrap_or(180);
            let id = random_uuid_v4();
            let token = qr.get("token").and_then(Value::as_str).unwrap_or("").to_string();
            let mut guard = state.account.lock().await;
            guard.login = Some(QrLoginSession {
                id: id.clone(),
                token,
                jar,
                expires_at_ms: now_ms() + (expires_in.max(0) as u64) * 1000,
            });
            write_json(
                &mut socket,
                200,
                "OK",
                &json!({
                    "success": true,
                    "sessionId": id,
                    "image": qr.get("image").cloned().unwrap_or(Value::Null),
                    "expiresIn": expires_in,
                }),
            )
            .await
        }
        "/api/account/qr/poll" => {
            let session_id = get_query_param(query, "sessionId").unwrap_or_default();
            let mut current = {
                let mut guard = state.account.lock().await;
                let Some(s) = guard.login.take() else {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "status": "expired", "error": "扫码会话已失效" })).await;
                };
                if s.id != session_id {
                    guard.login = Some(s);
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "status": "expired", "error": "扫码会话不匹配" })).await;
                }
                if now_ms() >= s.expires_at_ms {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": true, "status": "expired" })).await;
                }
                s
            };
            let next_param = format!("{}/", WEB_BASE);
            let payload = match web_json(
                &state.http,
                "/passport/web/check_qrconnect/",
                &[
                    ("next".into(), next_param.clone()),
                    ("token".into(), current.token.clone()),
                ],
                &mut current.jar,
                &next_param,
            )
            .await
            {
                Ok(p) => p,
                Err(err) => {
                    let mut guard = state.account.lock().await;
                    guard.login = Some(current);
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "status": "pending", "error": err.message })).await;
                }
            };
            let data = match response_data(&payload) {
                Ok(d) => d,
                Err(err) => {
                    let mut guard = state.account.lock().await;
                    guard.login = Some(current);
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "status": "pending", "error": err.message })).await;
                }
            };
            let status_str = data
                .get("status")
                .map(|v| match v {
                    Value::String(s) => s.trim().to_string(),
                    Value::Number(n) => n.to_string(),
                    _ => String::new(),
                })
                .unwrap_or_default();
            if status_str == "5" || status_str == "expired" {
                return write_json(&mut socket, 200, "OK", &json!({ "success": true, "status": "expired" })).await;
            }
            if status_str != "3" && status_str != "confirmed" {
                let mut guard = state.account.lock().await;
                guard.login = Some(current);
                return write_json(&mut socket, 200, "OK", &json!({ "success": true, "status": "pending" })).await;
            }
            if let Some(redirect) = data.get("redirect_url").and_then(Value::as_str) {
                if !redirect.is_empty() {
                    if let Err(err) = finish_web_redirect(&state.http, redirect, &mut current.jar).await {
                        let mut guard = state.account.lock().await;
                        guard.login = Some(current);
                        return write_json(&mut socket, 200, "OK", &json!({ "success": false, "status": "pending", "error": err.message })).await;
                    }
                }
            }
            if !current.jar.has_session() {
                let mut guard = state.account.lock().await;
                guard.login = Some(current);
                return write_json(&mut socket, 200, "OK", &json!({ "success": true, "status": "pending" })).await;
            }
            let cookie = current.jar.header();
            let mut verify_jar = CookieJar::new(&cookie);
            let profile_payload = match web_json(
                &state.http,
                "/passport/account/info/v2/",
                &[],
                &mut verify_jar,
                &format!("{}/", WEB_BASE),
            )
            .await
            {
                Ok(p) => p,
                Err(err) => {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await;
                }
            };
            let profile = match parse_passport_profile(&profile_payload) {
                Ok(p) => p,
                Err(err) => {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await;
                }
            };
            let mut guard = state.account.lock().await;
            guard.cookie = cookie;
            guard.profile = Some(profile);
            guard.last_sync_at_ms = Some(now_ms());
            let storage_warning = guard.persist().err().unwrap_or_default();
            let mut resp = guard.public_status();
            resp["status"] = json!("signed-in");
            if !storage_warning.is_empty() {
                resp["storageWarning"] = json!(storage_warning);
            }
            write_json(&mut socket, 200, "OK", &resp).await
        }
        "/api/account/sync" => {
            let (cookie, profile_id) = {
                let guard = state.account.lock().await;
                let Some(p) = &guard.profile else {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "请先扫码登录红果账号" })).await;
                };
                if guard.cookie.is_empty() {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "请先扫码登录红果账号" })).await;
                }
                (guard.cookie.clone(), p.id.clone())
            };
            let mut jar = CookieJar::new(&cookie);
            let verified = web_json(
                &state.http,
                "/passport/account/info/v2/",
                &[],
                &mut jar,
                &format!("{}/", WEB_BASE),
            )
            .await;
            let profile = match verified.and_then(|p| parse_passport_profile(&p)) {
                Ok(p) => p,
                Err(err) => {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await;
                }
            };

            let creds = Credentials {
                cookie: cookie.clone(),
                profile: Some(profile.clone()),
                ..Default::default()
            };
            let mut cloud_history: Vec<Value> = Vec::new();
            let mut cloud_favorites: Vec<Value> = Vec::new();
            let mut warnings: Vec<String> = Vec::new();

            match tokio::time::timeout(Duration::from_secs(12), registered_playback_device(&state.http)).await {
                Ok(Ok(identity)) => {
                    let h_params = vec![
                        ("book_type".to_string(), "2".to_string()),
                        ("limit".to_string(), "0".to_string()),
                        ("offset".to_string(), "0".to_string()),
                        ("last_min_read_timestamp_ms".to_string(), "0".to_string()),
                        ("full_field".to_string(), "true".to_string()),
                        ("is_first_load".to_string(), "true".to_string()),
                        ("query_soft_deleted".to_string(), "false".to_string()),
                    ];
                    match account_json(
                        &state.http,
                        &creds,
                        &identity,
                        "/reading/bookapi/read_history/list/v1/",
                        &h_params,
                        &AccountJsonOptions::default(),
                    )
                    .await
                    {
                        Ok(raw) => match parse_history(&raw) {
                            Ok(rows) => cloud_history = rows,
                            Err(err) => warnings.push(format!("历史解析：{}", err.message)),
                        },
                        Err(err) => warnings.push(format!("历史拉取：{}", err.message)),
                    }

                    let mut f_params: Vec<(String, String)> = Vec::new();
                    if !profile_id.is_empty() && profile_id.len() <= 30 && profile_id.bytes().all(|b| b.is_ascii_digit()) {
                        f_params.push(("target_user_id".to_string(), profile_id.clone()));
                    }
                    let mut seen_fav = std::collections::HashSet::<String>::new();
                    let shelf_res = account_json(
                        &state.http,
                        &creds,
                        &identity,
                        "/reading/bookapi/bookshelf/video/list/v1/",
                        &f_params,
                        &AccountJsonOptions::default(),
                    )
                    .await;
                    let mut fav_debug = json!({});
                    let mut fav_parsed = match &shelf_res {
                        Ok(raw) => parse_favorites(raw),
                        Err(e) => Err(e.clone()),
                    };
                    // 若 list/v1/ 返回精简 ID 列表或失败，回退至 info/v1/ 获取完整标题与封面
                    if fav_parsed.as_ref().map(|v| v.is_empty()).unwrap_or(true) {
                        match account_json(
                            &state.http,
                            &creds,
                            &identity,
                            "/reading/bookapi/bookshelf/video/info/v1/",
                            &[],
                            &AccountJsonOptions::default(),
                        )
                        .await
                        {
                            Ok(raw) => {
                                let info_res = parse_favorites(&raw);
                                fav_debug["infoParsed"] = json!(info_res.as_ref().map(|v| v.len() as i64).unwrap_or(-1));
                                if let Err(e) = &info_res {
                                    fav_debug["infoErr"] = json!(e.message);
                                }
                                fav_parsed = info_res;
                            }
                            Err(err) => {
                                fav_debug["infoReqErr"] = json!(err.message);
                                fav_parsed = Err(err);
                            }
                        }
                    }
                    if let Ok(rows) = fav_parsed {
                        for r in rows {
                            let sid = r.get("series_id").and_then(Value::as_str).unwrap_or("").to_string();
                            if !sid.is_empty() && seen_fav.insert(sid) {
                                cloud_favorites.push(r);
                            }
                        }
                    }

                    // 额外拉取红果收藏夹列表及夹内剧集（许多账号的收藏保存在 folder 里）
                    let folder_body = json!({ "offset": 0, "count": 20, "preview_items_limit": 0, "has_detail": false }).to_string();
                    let folder_opts = AccountJsonOptions {
                        body: Some(&folder_body),
                        retryable: true,
                        ..Default::default()
                    };
                    match account_json(
                        &state.http,
                        &creds,
                        &identity,
                        "/reading/distribution/bookshelf_folder/list/v1/",
                        &[],
                        &folder_opts,
                    )
                    .await
                    {
                        Ok(raw_folders) => {
                            let fkeys: Vec<String> = raw_folders
                                .get("data")
                                .and_then(Value::as_object)
                                .map(|m| m.keys().cloned().collect())
                                .unwrap_or_default();
                            fav_debug["folderKeys"] = json!(fkeys);
                            if let Ok(folders) = parse_bookshelf_folders(&raw_folders) {
                                fav_debug["folderCount"] = json!(folders.len());
                                for folder in folders {
                                    let fid = folder.get("folder_id").and_then(Value::as_str).unwrap_or("").to_string();
                                    if fid.is_empty() {
                                        continue;
                                    }
                                    let mut offset = 0i64;
                                    for _ in 0..10 {
                                        let Ok(body_text) = folder_detail_payload(&fid, offset, 50) else { break };
                                        let detail_opts = AccountJsonOptions {
                                            body: Some(&body_text),
                                            retryable: true,
                                            ..Default::default()
                                        };
                                        let Ok(raw_detail) = account_json(
                                            &state.http,
                                            &creds,
                                            &identity,
                                            "/reading/distribution/bookshelf_folder/detail/v1/",
                                            &[],
                                            &detail_opts,
                                        )
                                        .await
                                        else {
                                            break;
                                        };
                                        let Ok(Some(data)) = response_data_allowing_empty(&raw_detail) else { break };
                                        let rows = data
                                            .get("items")
                                            .or_else(|| data.get("data_list"))
                                            .and_then(Value::as_array)
                                            .cloned()
                                            .unwrap_or_default();
                                        fav_debug["lastFolderItems"] = json!(rows.len());
                                        for row in &rows {
                                            if let Some(item) = parse_bookshelf_folder_item(row, Some(&folder)) {
                                                let sid = item.get("series_id").and_then(Value::as_str).unwrap_or("").to_string();
                                                if !sid.is_empty() && seen_fav.insert(sid) {
                                                    cloud_favorites.push(item);
                                                }
                                            }
                                        }
                                        if data.get("has_more").and_then(Value::as_bool) != Some(true) {
                                            break;
                                        }
                                        let next_off = data.get("next_offset").and_then(Value::as_i64).unwrap_or(0);
                                        if next_off <= offset {
                                            break;
                                        }
                                        offset = next_off;
                                    }
                                }
                            }
                        }
                        Err(e) => {
                            fav_debug["folderErr"] = json!(e.message);
                        }
                    }

                    // 拉取云端新剧预约列表
                    let mut cloud_reservations: Vec<Value> = Vec::new();
                    let mut seen_res = std::collections::HashSet::<String>::new();
                    for online in [false, true] {
                        let r_params = vec![
                            ("offset".to_string(), "0".to_string()),
                            ("limit".to_string(), "30".to_string()),
                            ("is_online".to_string(), if online { "true" } else { "false" }.to_string()),
                            ("tab_type".to_string(), "13".to_string()),
                            ("subscribe_order_type".to_string(), "0".to_string()),
                            ("swipe_type".to_string(), "0".to_string()),
                            ("need_calendar_schema".to_string(), "false".to_string()),
                            ("subscribe_offset".to_string(), "0".to_string()),
                        ];
                        let r_opts = AccountJsonOptions {
                            host: Some(crate::hongguo::account_client::LQ_HOST),
                            ..Default::default()
                        };
                        let raw_res = match account_json(
                            &state.http,
                            &creds,
                            &identity,
                            "/reading/user/subscribe/list/v1/",
                            &r_params,
                            &r_opts,
                        )
                        .await
                        {
                            Ok(r) => r,
                            Err(_) => {
                                let Ok(r) = account_json(
                                    &state.http,
                                    &creds,
                                    &identity,
                                    "/reading/user/subscribe/list/v0/",
                                    &r_params,
                                    &AccountJsonOptions::default(),
                                )
                                .await
                                else {
                                    continue;
                                };
                                r
                            }
                        };
                        let Ok(data) = response_data(&raw_res) else { continue };
                        let rows = data
                            .get("subscribe_items")
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        for row in rows {
                            let video = row
                                .get("subscribe_data")
                                .or_else(|| row.get("video_data"))
                                .unwrap_or(&row);
                            let video_detail = video
                                .get("video_detail")
                                .filter(|v| v.is_object())
                                .unwrap_or(video);
                            let sid = video
                                .get("series_id")
                                .or_else(|| video_detail.get("series_id"))
                                .or_else(|| row.get("series_id"))
                                .or_else(|| row.get("item_id"))
                                .or_else(|| row.get("book_id"))
                                .map(|v| match v {
                                    Value::String(s) => s.trim().to_string(),
                                    Value::Number(n) => n.to_string(),
                                    _ => String::new(),
                                })
                                .unwrap_or_default();
                            let title = video_detail
                                .get("series_title")
                                .or_else(|| row.get("series_title"))
                                .or_else(|| video.get("title"))
                                .or_else(|| video.get("book_name"))
                                .or_else(|| row.get("name"))
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            if sid.is_empty() || title.is_empty() || !seen_res.insert(sid.clone()) {
                                continue;
                            }
                            let cover_raw = video_detail
                                .get("series_cover")
                                .or_else(|| video_detail.get("series_cover_url"))
                                .or_else(|| video_detail.get("cover"))
                                .or_else(|| video_detail.get("cover_url"))
                                .or_else(|| video.get("series_cover"))
                                .or_else(|| video.get("series_cover_url"))
                                .or_else(|| video.get("cover"))
                                .or_else(|| video.get("cover_url"))
                                .or_else(|| video.get("thumb_url"))
                                .or_else(|| video.get("poster"))
                                .or_else(|| video.get("image_url"))
                                .or_else(|| row.get("series_cover_url"))
                                .or_else(|| row.get("series_cover"))
                                .or_else(|| row.get("cover"))
                                .or_else(|| row.get("cover_url"))
                                .or_else(|| row.get("thumb_url"))
                                .or_else(|| row.get("poster"))
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim();
                            let cover = clean_cover(cover_raw);
                            cloud_reservations.push(json!({
                                "series_id": sid,
                                "series_title": title,
                                "cover": cover,
                                "total": video_detail
                                    .get("episode_cnt")
                                    .or_else(|| video.get("episode_cnt"))
                                    .or_else(|| video.get("episode_count"))
                                    .and_then(Value::as_u64)
                                    .unwrap_or(0),
                            }));
                        }
                    }

                    let mut guard = state.account.lock().await;
                    guard.profile = Some(profile);
                    guard.last_sync_at_ms = Some(now_ms());
                    let _ = guard.persist();
                    let mut resp = guard.public_status();
                    resp["history"] = json!(cloud_history);
                    resp["favorites"] = json!(cloud_favorites);
                    resp["reservations"] = json!(cloud_reservations);
                    resp["favDebug"] = fav_debug;
                    resp["warning"] = json!(warnings.join("；"));
                    resp["message"] = json!(format!(
                        "已同步云端 {} 条历史、{} 部收藏、{} 部预约",
                        cloud_history.len(),
                        cloud_favorites.len(),
                        cloud_reservations.len()
                    ));
                    return write_json(&mut socket, 200, "OK", &resp).await;
                }
                Ok(Err(err)) => warnings.push(format!("设备初始化：{}", err.message)),
                Err(_) => warnings.push("设备初始化超时".to_string()),
            }

            let mut guard = state.account.lock().await;
            guard.profile = Some(profile);
            guard.last_sync_at_ms = Some(now_ms());
            let _ = guard.persist();
            let mut resp = guard.public_status();
            resp["history"] = json!(cloud_history);
            resp["favorites"] = json!(cloud_favorites);
            resp["warning"] = json!(warnings.join("；"));
            resp["message"] = json!(format!(
                "已同步云端 {} 条历史、{} 部收藏",
                cloud_history.len(),
                cloud_favorites.len()
            ));
            write_json(&mut socket, 200, "OK", &resp).await
        }
        "/api/account/favorite" => {
            if method != "POST" {
                return write_json(&mut socket, 405, "Method Not Allowed", &json!({ "success": false, "error": "method not allowed" })).await;
            }
            let payload: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or(Value::Null);
            let series_id = payload.get("seriesId").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let add = payload.get("add").and_then(Value::as_bool).unwrap_or(true);
            if series_id.is_empty() || !series_id.chars().all(|c| c.is_ascii_digit()) {
                return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "剧集编号无效" })).await;
            }
            let (cookie, profile) = {
                let guard = state.account.lock().await;
                let Some(p) = guard.profile.clone() else {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "未登录" })).await;
                };
                if guard.cookie.is_empty() {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "未登录" })).await;
                }
                (guard.cookie.clone(), p)
            };
            let creds = Credentials {
                cookie,
                profile: Some(profile),
                ..Default::default()
            };
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let mut entry = json!({
                "book_id": series_id,
                "book_type": 2,
                "modify_time": now_ms,
                "video_shelf_operate_type": if add { 0 } else { 1 },
            });
            if !add {
                entry["group_name"] = json!("");
            }
            let body_json = json!({
                "is_cancelled": false,
                "update_bookshelf_video_list": [entry],
            })
            .to_string();
            match tokio::time::timeout(Duration::from_secs(12), registered_playback_device(&state.http)).await {
                Ok(Ok(identity)) => {
                    let opts = AccountJsonOptions {
                        body: Some(&body_json),
                        ..Default::default()
                    };
                    match account_json(
                        &state.http,
                        &creds,
                        &identity,
                        "/reading/bookapi/bookshelf/video/update/v1/",
                        &[],
                        &opts,
                    )
                    .await
                    {
                        Ok(val) => {
                            let code = val.get("code").and_then(Value::as_i64).unwrap_or(-1);
                            write_json(&mut socket, 200, "OK", &json!({ "success": code == 0, "code": code })).await
                        }
                        Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await,
                    }
                }
                _ => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "设备身份准备超时" })).await,
            }
        }
        "/api/account/reservation" => {
            if method != "POST" {
                return write_json(&mut socket, 405, "Method Not Allowed", &json!({ "success": false, "error": "method not allowed" })).await;
            }
            let payload: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or(Value::Null);
            let series_id = payload
                .get("seriesId")
                .or_else(|| payload.get("itemId"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            let reserved = payload.get("reserved").and_then(Value::as_bool).unwrap_or(true);
            let body_val = match build_reservation_payload(&series_id, reserved) {
                Ok(v) => v,
                Err(err) => return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await,
            };
            let body_json = body_val.to_string();
            let (cookie, profile) = {
                let guard = state.account.lock().await;
                let Some(p) = guard.profile.clone() else {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "未登录" })).await;
                };
                if guard.cookie.is_empty() {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "未登录" })).await;
                }
                (guard.cookie.clone(), p)
            };
            let creds = Credentials {
                cookie,
                profile: Some(profile),
                ..Default::default()
            };
            match tokio::time::timeout(Duration::from_secs(12), registered_playback_device(&state.http)).await {
                Ok(Ok(identity)) => {
                    let opts = AccountJsonOptions {
                        body: Some(&body_json),
                        gzip: true,
                        host: Some(LQ_HOST),
                        ..Default::default()
                    };
                    match account_json(
                        &state.http,
                        &creds,
                        &identity,
                        "/reading/bookapi/search/uncover_subscribe/v",
                        &[],
                        &opts,
                    )
                    .await
                    {
                        Ok(val) => match assert_ok_code(&val, if reserved { "预约失败" } else { "取消预约失败" }) {
                            Ok(_) => write_json(&mut socket, 200, "OK", &json!({ "success": true, "reserved": reserved })).await,
                            Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await,
                        },
                        Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await,
                    }
                }
                _ => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "设备身份准备超时" })).await,
            }
        }
        "/api/account/progress" => {
            if method != "POST" {
                return write_json(&mut socket, 405, "Method Not Allowed", &json!({ "success": false, "error": "method not allowed" })).await;
            }
            let payload: Value = serde_json::from_slice::<Value>(&req_body).unwrap_or(Value::Null);
            let series_id = payload.get("seriesId").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let vid = payload.get("vid").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let vid_index = payload.get("vidIndex").and_then(Value::as_i64).unwrap_or(1).max(1);
            let pos_sec = payload.get("positionSec").and_then(Value::as_i64).unwrap_or(0).max(0);
            let dur_sec = payload.get("durationSec").and_then(Value::as_i64).unwrap_or(0).max(0);
            let total = payload.get("total").and_then(Value::as_i64).unwrap_or(0).max(0);
            if series_id.is_empty() || vid.is_empty() || !vid.chars().all(|c| c.is_ascii_digit()) {
                return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "参数无效" })).await;
            }
            let (cookie, profile) = {
                let guard = state.account.lock().await;
                let Some(p) = guard.profile.clone() else {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "未登录" })).await;
                };
                if guard.cookie.is_empty() {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "未登录" })).await;
                }
                (guard.cookie.clone(), p)
            };
            let creds = Credentials {
                cookie,
                profile: Some(profile),
                ..Default::default()
            };
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let rate = if dur_sec > 0 {
                format!("{:.4}", (pos_sec as f64 / dur_sec as f64).clamp(0.0, 1.0))
            } else {
                "0".to_string()
            };
            let body_json = json!({
                "books": [{
                    "book_id": series_id,
                    "item_id": vid,
                    "vid_index": vid_index,
                    "current_play_time": pos_sec,
                    "current_total_time": dur_sec,
                    "episode_count": total,
                    "read_timestamp_ms": now_ms,
                    "book_type": 2,
                    "progress_rate": rate,
                    "player_cumulative_total_duration": pos_sec,
                    "is_listen_mode": false,
                    "effective_consumption_status": 1,
                }],
                "write_mode": 1,
            })
            .to_string();
            match tokio::time::timeout(Duration::from_secs(12), registered_playback_device(&state.http)).await {
                Ok(Ok(identity)) => {
                    let opts = AccountJsonOptions {
                        body: Some(&body_json),
                        ..Default::default()
                    };
                    match account_json(
                        &state.http,
                        &creds,
                        &identity,
                        "/reading/bookapi/read_progress/upload/v1/",
                        &[],
                        &opts,
                    )
                    .await
                    {
                        Ok(val) => {
                            let code = val.get("code").and_then(Value::as_i64).unwrap_or(-1);
                            write_json(&mut socket, 200, "OK", &json!({ "success": code == 0, "code": code })).await
                        }
                        Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await,
                    }
                }
                _ => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "设备身份准备超时" })).await,
            }
        }
        "/api/account/logout" => {
            let mut guard = state.account.lock().await;
            guard.cookie.clear();
            guard.profile = None;
            guard.last_sync_at_ms = None;
            guard.login = None;
            let _ = std::fs::remove_file(&guard.session_path);
            write_json(&mut socket, 200, "OK", &guard.public_status()).await
        }
        "/api/account/messages" => {
            let guard = state.account.lock().await;
            if guard.profile.is_none() {
                return write_json(
                    &mut socket,
                    200,
                    "OK",
                    &json!({ "success": false, "error": "请先扫码登录查看消息", "items": [] }),
                )
                .await;
            }
            write_json(
                &mut socket,
                200,
                "OK",
                &json!({ "success": true, "items": [], "unread": 0 }),
            )
            .await
        }
        "/api/prefs" => {
            if method == "PUT" || method == "POST" {
                let incoming: Value = match serde_json::from_slice::<Value>(&req_body) {
                    Ok(v) if v.is_object() => v,
                    _ => {
                        return write_json(
                            &mut socket,
                            400,
                            "Bad Request",
                            &json!({ "success": false, "error": "invalid json object" }),
                        )
                        .await;
                    }
                };
                let mut current = read_prefs_file(&state.prefs_path);
                if let (Some(dst), Some(src)) = (current.as_object_mut(), incoming.as_object()) {
                    for (k, v) in src {
                        // 不落盘明文密码字段
                        if k.to_ascii_lowercase().contains("password") {
                            continue;
                        }
                        dst.insert(k.clone(), v.clone());
                    }
                }
                match write_prefs_file(&state.prefs_path, &current) {
                    Ok(()) => {
                        return write_json(&mut socket, 200, "OK", &json!({ "success": true, "prefs": current })).await;
                    }
                    Err(err) => {
                        return write_json(&mut socket, 500, "Internal Server Error", &json!({ "success": false, "error": err })).await;
                    }
                }
            }
            let current = read_prefs_file(&state.prefs_path);
            write_json(&mut socket, 200, "OK", &json!({ "success": true, "prefs": current })).await
        }
        "/api/recommend" => {
            let count = get_query_param(query, "count")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(12)
                .clamp(1, 30);
            let tab = get_query_param(query, "tabType");
            let reset = get_query_param(query, "reset").map(|s| s == "true" || s == "1").unwrap_or(false);
            // Serialize cursor updates from the feed and next-drama prefetch.
            let (scope, account_cookie) = {
                let guard = state.account.lock().await;
                let scope = guard.recommendation_scope();
                let cookie = (scope != "guest").then(|| guard.cookie.clone());
                (scope, cookie)
            };
            let path = state.rec_state_path.with_file_name(format!("recommend-{scope}.json"));
            let _gate = state.recommendation_gate.lock().await;
            let mut res = tokio::time::timeout(Duration::from_secs(10),
                state.feed.recommend_feed_with_cookie(
                    count, tab.as_deref(), reset, &path, account_cookie.as_deref(),
                ),
            ).await.unwrap_or_else(|_| json!({"success":false,"items":[]}));
            if !res["items"].as_array().is_some_and(|items| !items.is_empty()) {
                let reason = if res["success"] == true { "empty" } else { "unavailable" };
                let mut pool = Vec::new();
                let mut pages = 0;
                let deadline = tokio::time::Instant::now() + Duration::from_secs(6);
                // Catalog pages require the cursor from the preceding page.
                for page in 1..=5 {
                    let Ok(batch) = tokio::time::timeout_at(deadline,
                        state.catalog.browse_list(&state.feed, "hot-real-drama", "", page, false, "default")
                    ).await else { break };
                    let Some(rows) = batch["results"].as_array() else { break };
                    if rows.is_empty() { break; }
                    pool.extend(rows.iter().cloned());
                    pages += 1;
                    if batch["hasMore"] != true { break; }
                }
                let items = state.feed.fallback_batch(&path, pool, count);
                res = json!({
                    "success": !items.is_empty(), "items": items,
                    "recommendationSource": "hot-real-drama", "fallback": "hot-real-drama",
                    "fallbackReason": reason, "pages": pages, "personalized": null,
                });
            }
            res["recommendationScope"] = json!(scope);
            drop(_gate);
            write_json(&mut socket, 200, "OK", &res).await
        }
        "/api/browse" => {
            let category = get_query_param(query, "category").unwrap_or_else(|| "hot-drama".to_string());
            let page = get_query_param(query, "page")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(1);
            let genre = get_query_param(query, "genre").unwrap_or_default();
            let filters_raw = get_query_param(query, "filters").unwrap_or_default();
            let force_refresh = get_query_param(query, "refresh")
                .map(|s| s == "1" || s == "true")
                .unwrap_or(false);
            let scope = get_query_param(query, "scope")
                .filter(|s| s == "default" || s == "browse")
                .unwrap_or_else(|| "default".to_string());
            let res = if !filters_raw.is_empty() {
                let mut map = std::collections::HashMap::new();
                if let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(&filters_raw) {
                    for (k, v) in obj {
                        if let Some(s) = v.as_str() {
                            map.insert(k, s.to_string());
                        }
                    }
                }
                if !genre.is_empty() && !map.contains_key("category_dim_theme") {
                    map.insert("category_dim_theme".to_string(), genre);
                }
                state.catalog.browse_filtered(&state.feed, &category, &map, page, force_refresh).await
            } else {
                state.catalog.browse_list(&state.feed, &category, &genre, page, force_refresh, &scope).await
            };
            write_json(&mut socket, 200, "OK", &res).await
        }
        "/api/rank" => {
            let content = get_query_param(query, "content").unwrap_or_else(|| "all".to_string());
            let board = get_query_param(query, "board").unwrap_or_default();
            let page = get_query_param(query, "page")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(1);
            let force_refresh = get_query_param(query, "refresh")
                .map(|s| s == "1" || s == "true")
                .unwrap_or(false);
            let res = state.catalog.rank_list(&state.feed, &content, &board, page, force_refresh).await;
            write_json(&mut socket, 200, "OK", &res).await
        }
        "/api/search" => {
            let keyword = get_query_param(query, "q").unwrap_or_default();
            let page = get_query_param(query, "page")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(1);
            if keyword.trim().is_empty() {
                return write_json(&mut socket, 200, "OK", &json!({ "success": true, "results": [] })).await;
            }
            match state.search.search(keyword.trim(), page).await {
                Ok(val) => write_json(&mut socket, 200, "OK", &val).await,
                Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err, "results": [] })).await,
            }
        }
        "/api/episodes" => {
            let series_id = get_query_param(query, "seriesId").unwrap_or_default();
            let content_type = get_query_param(query, "contentType").filter(|s| !s.is_empty());
            match state.playback.fetch_app_episode_list(&series_id, content_type.as_deref()).await {
                Ok(val) => write_json(&mut socket, 200, "OK", &val).await,
                Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err })).await,
            }
        }
        "/api/series/detail" => {
            let series_id = get_query_param(query, "seriesId").unwrap_or_default();
            match state.feed.fetch_related_bundle(&series_id).await {
                Ok(bundle) => {
                    let seasons = bundle.get("seasons").cloned().unwrap_or_else(|| json!([]));
                    let related = bundle.get("sameIpWorks").cloned().unwrap_or_else(|| json!([]));
                    write_json(
                        &mut socket,
                        200,
                        "OK",
                        &json!({
                            "success": true,
                            "series_id": series_id,
                            "seasons": seasons,
                            "related": related,
                        }),
                    )
                    .await
                }
                Err(err) => write_json(
                    &mut socket,
                    200,
                    "OK",
                    &json!({
                        "success": false,
                        "series_id": series_id,
                        "seasons": [],
                        "related": [],
                        "error": err,
                    }),
                )
                .await,
            }
        }
        "/api/comments" => {
            let series_id = get_query_param(query, "seriesId").unwrap_or_default();
            let vid = get_query_param(query, "vid").unwrap_or_default();
            let scope = get_query_param(query, "scope").unwrap_or_default();
            let offset = get_query_param(query, "offset")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(0);
            let count = get_query_param(query, "count")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(20);
            let val = if scope == "series" {
                state.comments.fetch_series(&series_id, offset, count).await
            } else {
                state.comments.fetch(&series_id, &vid, offset, count).await
            };
            write_json(&mut socket, 200, "OK", &val).await
        }
        "/api/comments/replies" => {
            let series_id = get_query_param(query, "seriesId").unwrap_or_default();
            let comment_id = get_query_param(query, "commentId").unwrap_or_default();
            let cursor = get_query_param(query, "cursor").unwrap_or_default();
            let count = get_query_param(query, "count")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(10);
            let val = state
                .comments
                .fetch_series_replies(&series_id, &comment_id, &cursor, count)
                .await;
            write_json(&mut socket, 200, "OK", &val).await
        }
        "/api/danmaku" => {
            let series_id = get_query_param(query, "seriesId").unwrap_or_default();
            let vid = get_query_param(query, "vid").unwrap_or_default();
            let limit = get_query_param(query, "limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(600);
            let val = state.danmaku.fetch(&series_id, &vid, limit).await;
            write_json(&mut socket, 200, "OK", &val).await
        }
        "/api/cover" => {
            let Some(url) = get_query_param(query, "u") else {
                return write_http(&mut socket, 400, "Bad Request", "text/plain", b"missing u").await;
            };
            match cover_cache::fetch_cover_bytes(&url).await {
                Ok((bytes, mime)) => write_http(&mut socket, 200, "OK", &mime, &bytes).await,
                Err(403) => write_http(&mut socket, 403, "Forbidden", "text/plain", b"forbidden").await,
                Err(503) => write_http(&mut socket, 503, "Service Unavailable", "text/plain", b"busy").await,
                Err(_) => write_http(&mut socket, 502, "Bad Gateway", "text/plain", b"fetch failed").await,
            }
        }
        "/api/play" => {
            let series_id = get_query_param(query, "seriesId").unwrap_or_default();
            let raw_vid = get_query_param(query, "vid").unwrap_or_default();
            let vid_index = get_query_param(query, "vidIndex")
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(1);
            let quality = get_query_param(query, "quality").unwrap_or_else(|| "auto".to_string());
            let content_type = get_query_param(query, "contentType")
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "short_drama".to_string());

            let vid = if crate::text_export::is_hongguo_id(&raw_vid) || series_id.is_empty() {
                raw_vid
            } else {
                match state.playback.resolve_app_vid_by_index(&series_id, vid_index).await {
                    Ok(v) => v,
                    Err(err) => {
                        return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err })).await;
                    }
                }
            };
            if vid.is_empty() {
                return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "缺少视频 vid" })).await;
            }

            let resolved = match state
                .playback
                .resolve_play_streams(&vid, &content_type, false, Some(&quality), true)
                .await
            {
                Ok(r) => r,
                Err(err) => {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err })).await;
                }
            };

            let media_headers = vec![
                ("User-Agent".to_string(), crate::commands::hongguo::ONLINE_UA.to_string()),
                ("Accept".to_string(), "*/*".to_string()),
                ("Accept-Encoding".to_string(), "identity".to_string()),
            ];
            let variants: Vec<Value> = resolved
                .get("variants")
                .and_then(Value::as_array)
                .cloned()
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| vec![resolved.clone()]);

            // 提取去重并按清晰度降序排列的可用清晰度列表
            let mut qualities: Vec<String> = Vec::new();
            for v in &variants {
                let raw_q = v.get("quality").and_then(Value::as_str).unwrap_or("").trim();
                let h = v.get("height").and_then(Value::as_u64).unwrap_or(0);
                let w = v.get("width").and_then(Value::as_u64).unwrap_or(0);
                let norm = if !raw_q.is_empty() {
                    raw_q.to_ascii_lowercase()
                } else if w > 0 && h > 0 {
                    format!("{}p", w.min(h))
                } else {
                    String::new()
                };
                if !norm.is_empty() && !qualities.contains(&norm) {
                    qualities.push(norm);
                }
            }
            qualities.sort_by(|a, b| {
                let na = a.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse::<u64>().unwrap_or(0);
                let nb = b.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse::<u64>().unwrap_or(0);
                nb.cmp(&na)
            });

            let failed = get_query_param(query, "failedRoute").unwrap_or_default();
            for (route_id, variant) in playback_routes(variants, &failed) {
                let remote_url = variant.get("url").and_then(Value::as_str).unwrap_or("").trim().to_string();
                if remote_url.is_empty() {
                    continue;
                }
                let raw_key = variant.get("contentKey").and_then(Value::as_str).unwrap_or("").trim();
                let codec = variant.get("codec").and_then(Value::as_str).unwrap_or("").to_string();
                let v_quality = variant.get("quality").and_then(Value::as_str).unwrap_or("").to_string();
                let width = variant.get("width").and_then(Value::as_u64).unwrap_or(0);
                let height = variant.get("height").and_then(Value::as_u64).unwrap_or(0);
                let mut out_qualities = qualities.clone();
                if out_qualities.is_empty() && !v_quality.is_empty() {
                    out_qualities.push(v_quality.to_ascii_lowercase());
                }

                if raw_key.is_empty() {
                    let proxy_url = state
                        .proxy
                        .register(MediaTarget::Remote {
                            url: remote_url,
                            headers: media_headers.clone(),
                        })
                        .await;
                    return write_json(
                        &mut socket,
                        200,
                        "OK",
                        &json!({
                            "success": true,
                            "url": proxy_url,
                            "vid": vid,
                            "codec": codec,
                            "routeId": route_id,
                            "quality": v_quality,
                            "qualities": out_qualities,
                            "width": width,
                            "height": height,
                            "encrypted": false,
                        }),
                    )
                    .await;
                }
                if let Some(key) = parse_content_key(raw_key) {
                    if let Some(decryptor) = crate::commands::hongguo::prepare_streaming_encrypted(&state.http, &remote_url, &key).await {
                        let proxy_url = state
                            .proxy
                            .register(MediaTarget::EncryptedRemote {
                                url: remote_url,
                                headers: media_headers.clone(),
                                decryptor: Arc::new(decryptor),
                            })
                            .await;
                        return write_json(
                            &mut socket,
                            200,
                            "OK",
                            &json!({
                                "success": true,
                                "url": proxy_url,
                                "vid": vid,
                                "codec": codec,
                                "routeId": route_id,
                                "quality": v_quality,
                                "qualities": out_qualities,
                                "width": width,
                                "height": height,
                                "encrypted": true,
                            }),
                        )
                        .await;
                    }
                }
            }
            write_json(
                &mut socket,
                200,
                "OK",
                &json!({ "success": false, "error": "未能取得可流式解密的片源" }),
            )
            .await
        }
        _ => write_json(&mut socket, 404, "Not Found", &json!({ "success": false, "error": "not found" })).await,
    }
}

pub fn run_blocking() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("core bridge tokio runtime");
    rt.block_on(async {
        let proxy = NativeMediaProxy::start().expect("start media proxy");
        let http = reqwest::Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::limited(4))
            .build()
            .expect("core bridge http client");
        let state = Arc::new(CoreState {
            token: generate_token(),
            feed: AppFeedService::new(http.clone()),
            catalog: AppCatalogService::new(),
            playback: AppPlaybackService::new(http.clone()),
            search: AppSearchService::new(http.clone()),
            comments: AppCommentsService::new(http.clone()),
            danmaku: DanmakuService::new(http.clone()),
            account: tokio::sync::Mutex::new(CoreAccountState::open(resolve_account_session_path())),
            downloads: tokio::sync::Mutex::new(DownloadManager::open(resolve_download_state_path())),
            http,
            proxy,
            rec_state_path: resolve_rec_state_path(),
            recommendation_gate: tokio::sync::Mutex::new(()),
            prefs_path: resolve_prefs_path(),
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind core bridge");
        let port = listener.local_addr().expect("core bridge addr").port();
        println!(
            "HONGGUO_CORE_READY {}",
            json!({ "port": port, "token": state.token, "proxyPort": state.proxy.port() })
        );
        let _ = std::io::stdout().flush();

        // 监听 stdin EOF：父进程（Flutter 窗口）无论正常关闭、崩溃还是被强杀，
        // 操作系统都会关闭管道，核心服务随之立即退出，彻底杜绝孤儿进程残留。
        std::thread::spawn(|| {
            let mut buf = [0u8; 64];
            let stdin = std::io::stdin();
            let mut lock = stdin.lock();
            loop {
                match std::io::Read::read(&mut lock, &mut buf) {
                    Ok(0) | Err(_) => std::process::exit(0),
                    Ok(_) => {}
                }
            }
        });

        loop {
            let Ok((socket, _)) = listener.accept().await else {
                continue;
            };
            let st = Arc::clone(&state);
            tokio::spawn(async move {
                let _ = handle_request(st, socket).await;
            });
        }
    });
}

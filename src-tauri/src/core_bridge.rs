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
    finish_web_redirect, now_ms, parse_passport_profile, parse_qr, random_uuid_v4, response_data,
    web_json, CookieJar, Profile, WEB_BASE,
};
use crate::hongguo::app_catalog::AppCatalogService;
use crate::hongguo::app_feed::AppFeedService;
use crate::hongguo::app_playback::AppPlaybackService;
use crate::hongguo::app_search::AppSearchService;
use crate::hongguo::comments::AppCommentsService;
use crate::hongguo::danmaku::DanmakuService;
use crate::hongguo::mp4_decrypt::parse_content_key;
use crate::media_proxy::{MediaTarget, NativeMediaProxy};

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
        std::fs::write(&self.session_path, cipher).map_err(|e| e.to_string())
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
    proxy: Arc<NativeMediaProxy>,
    rec_state_path: PathBuf,
    prefs_path: PathBuf,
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

fn write_prefs_file(path: &PathBuf, value: &Value) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(path, serialized).map_err(|e| e.to_string())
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
            let cookie = {
                let guard = state.account.lock().await;
                if guard.cookie.is_empty() || guard.profile.is_none() {
                    return write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": "请先扫码登录红果账号" })).await;
                }
                guard.cookie.clone()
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
            match verified.and_then(|p| parse_passport_profile(&p)) {
                Ok(profile) => {
                    let mut guard = state.account.lock().await;
                    guard.profile = Some(profile);
                    guard.last_sync_at_ms = Some(now_ms());
                    let _ = guard.persist();
                    let mut resp = guard.public_status();
                    resp["message"] = json!("账号状态已校验并完成同步");
                    write_json(&mut socket, 200, "OK", &resp).await
                }
                Err(err) => write_json(&mut socket, 200, "OK", &json!({ "success": false, "error": err.message })).await,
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
            let mut res = state
                .feed
                .recommend_feed(count, tab.as_deref(), reset, &state.rec_state_path)
                .await;
            let has_items = res
                .get("items")
                .and_then(Value::as_array)
                .map(|a| !a.is_empty())
                .unwrap_or(false);
            if !has_items {
                let fallback = state.catalog.browse_list(&state.feed, "hot-real-drama", "", 1, false, "default").await;
                if let Some(results) = fallback.get("results").and_then(Value::as_array) {
                    if !results.is_empty() {
                        let sliced: Vec<Value> = results.iter().take(count).cloned().collect();
                        res = json!({
                            "success": true,
                            "items": sliced,
                            "fallback": "hot-real-drama",
                        });
                    }
                }
            }
            write_json(&mut socket, 200, "OK", &res).await
        }
        "/api/browse" => {
            let category = get_query_param(query, "category").unwrap_or_else(|| "hot-drama".to_string());
            let page = get_query_param(query, "page")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(1);
            let genre = get_query_param(query, "genre").unwrap_or_default();
            let scope = get_query_param(query, "scope")
                .filter(|s| s == "default" || s == "browse")
                .unwrap_or_else(|| "default".to_string());
            let res = state.catalog.browse_list(&state.feed, &category, &genre, page, false, &scope).await;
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
            let offset = get_query_param(query, "offset")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(0);
            let count = get_query_param(query, "count")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(20);
            let val = state.comments.fetch(&series_id, &vid, offset, count).await;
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

            for variant in variants {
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
            http,
            proxy,
            rec_state_path: resolve_rec_state_path(),
            prefs_path: resolve_prefs_path(),
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind core bridge");
        let port = listener.local_addr().expect("core bridge addr").port();
        println!(
            "HONGGUO_CORE_READY {}",
            json!({ "port": port, "token": state.token, "proxyPort": state.proxy.port() })
        );
        let _ = std::io::stdout().flush();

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

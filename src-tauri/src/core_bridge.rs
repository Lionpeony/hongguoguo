//! 无 WebView2 的本地核心桥接服务（`--core-server`）。
//! 直接复用 `hongguo/*`、`media_proxy` 与 `cover_cache`，通过 `127.0.0.1` + 随机令牌
//! 向 Flutter 原生前端提供真实推荐流、片库榜单、封面缓存与 CENC-AES-CTR 流式解密代理地址。

use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use crate::cover_cache;
use crate::hongguo::app_catalog::AppCatalogService;
use crate::hongguo::app_feed::AppFeedService;
use crate::hongguo::app_playback::AppPlaybackService;
use crate::hongguo::app_search::AppSearchService;
use crate::hongguo::mp4_decrypt::parse_content_key;
use crate::media_proxy::{MediaTarget, NativeMediaProxy};

struct CoreState {
    token: String,
    http: reqwest::Client,
    feed: AppFeedService,
    catalog: AppCatalogService,
    playback: AppPlaybackService,
    search: AppSearchService,
    proxy: Arc<NativeMediaProxy>,
    rec_state_path: PathBuf,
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

    loop {
        let mut line = String::new();
        let read_n = tokio::time::timeout(Duration::from_secs(10), reader.read_line(&mut line))
            .await
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "timeout"))??;
        if read_n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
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
            http,
            proxy,
            rec_state_path: resolve_rec_state_path(),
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

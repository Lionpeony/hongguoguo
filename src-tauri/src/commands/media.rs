//! 第二批纯 Rust 原生媒体与下载命令。

use std::sync::Arc;

use serde_json::{json, Value};

use crate::downloader::NativeDownloader;
use crate::media_proxy::NativeMediaProxy;

pub struct MediaState {
    pub proxy: Arc<NativeMediaProxy>,
    pub downloader: Arc<NativeDownloader>,
}

impl MediaState {
    pub fn start() -> Result<Self, String> {
        let proxy = NativeMediaProxy::start()?;
        let downloader = NativeDownloader::new(proxy.client().clone(), 3);
        Ok(Self { proxy, downloader })
    }
}

#[tauri::command]
pub async fn hg_native_media_status(state: tauri::State<'_, MediaState>) -> Result<Value, String> {
    let target_count = state.proxy.target_count().await;
    let tasks = state.downloader.list().await;
    Ok(json!({
        "phase": 2,
        "proxyPort": state.proxy.port(),
        "registeredTargets": target_count,
        "downloadTasks": tasks.len(),
    }))
}

#[tauri::command]
pub async fn hg_native_proxy_probe(
    state: tauri::State<'_, MediaState>,
    url: String,
) -> Result<Value, String> {
    let parsed = tauri::Url::parse(url.trim()).map_err(|e| format!("INVALID_URL: {}", e))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("UNSUPPORTED_SCHEME".to_string());
    }
    let resp = state
        .proxy
        .client()
        .head(parsed.as_str())
        .send()
        .await
        .map_err(|e| format!("PROBE_FAILED: {}", e))?;
    Ok(json!({
        "ok": resp.status().is_success(),
        "status": resp.status().as_u16(),
        "contentLength": resp.content_length(),
        "acceptRanges": resp
            .headers()
            .get(reqwest::header::ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(""),
        "contentType": resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(""),
    }))
}

//! 第二批纯 Rust 原生媒体与下载命令。

use std::sync::Arc;

use serde_json::{json, Value};

use crate::media_proxy::NativeMediaProxy;

pub struct MediaState {
    pub proxy: Arc<NativeMediaProxy>,
}

impl MediaState {
    pub fn start() -> Result<Self, String> {
        let proxy = NativeMediaProxy::start()?;
        Ok(Self { proxy })
    }
}

#[tauri::command]
pub async fn hg_native_media_status(state: tauri::State<'_, MediaState>) -> Result<Value, String> {
    let target_count = state.proxy.target_count().await;
    Ok(json!({
        "phase": 2,
        "proxyPort": state.proxy.port(),
        "registeredTargets": target_count,
        "downloadTasks": 0,
    }))
}

#[tauri::command]
pub async fn hg_native_proxy_probe(
    url: String,
) -> Result<Value, String> {
    let parsed = tauri::Url::parse(url.trim()).map_err(|e| format!("INVALID_URL: {}", e))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("UNSUPPORTED_SCHEME".to_string());
    }
    let host = parsed.host_str().ok_or_else(|| "INVALID_HOST".to_string())?;
    if !crate::commands::prefs::is_public_host(host) {
        return Err("FORBIDDEN_HOST".to_string());
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    let addrs = tokio::net::lookup_host((host, port))
        .await
        .map_err(|e| format!("DNS_FAILED: {}", e))?;
    let mut resolved_any = false;
    for addr in addrs {
        resolved_any = true;
        if !crate::commands::prefs::is_public_ip(addr.ip()) {
            return Err("FORBIDDEN_HOST".to_string());
        }
    }
    if !resolved_any {
        return Err("DNS_EMPTY".to_string());
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("CLIENT_ERROR: {}", e))?;
    let resp = client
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

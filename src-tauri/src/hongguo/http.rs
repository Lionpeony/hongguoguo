//! 红果官网统一 HTTP 辅助工具（复用 reqwest 客户端，带桌面 UA 与超时）。

use std::time::Duration;

use reqwest::Client;

pub const SITE_ORIGIN: &str = "https://hongguoduanju.com";
pub const WEB_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

pub fn build_web_client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .user_agent(WEB_USER_AGENT)
        .pool_max_idle_per_host(6)
        .build()
        .map_err(|e| format!("HONGGUO_CLIENT_FAILED: {}", e))
}

pub fn clean_url(raw: &str) -> String {
    raw.replace("\\u002F", "/")
        .replace("\\u002f", "/")
        .replace("\\/", "/")
        .replace("\\u0026", "&")
        .replace("&amp;", "&")
        .trim()
        .to_string()
}

pub fn normalize_cover_url(raw: &str) -> String {
    let url = clean_url(raw);
    if url.is_empty() {
        return String::new();
    }
    if let Some(rest) = url.strip_prefix("//") {
        return format!("https://{}", rest);
    }
    if url.starts_with("http://") || url.starts_with("https://") {
        return url;
    }
    String::new()
}

pub fn clean_text(raw: &str) -> String {
    raw.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
        .trim()
        .to_string()
}

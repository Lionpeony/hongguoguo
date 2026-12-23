//! 红果官网统一 HTTP 辅助工具（复用 reqwest 客户端，带桌面 UA 与超时）。

use std::io::Read;
use std::time::Duration;

use flate2::read::GzDecoder;
use reqwest::{Client, Response};
use serde_json::Value;

pub const SITE_ORIGIN: &str = "https://hongguoduanju.com";
pub const WEB_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

pub fn build_web_client() -> Result<Client, String> {
    Client::builder()
        .no_proxy()
        .tcp_nodelay(true)
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(8))
        .user_agent(WEB_USER_AGENT)
        .pool_max_idle_per_host(8)
        .pool_idle_timeout(Duration::from_secs(90))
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

/// 统一解包并解析 JSON 字节（兼容 gzip 压缩、检测空响应，失败时附带长度/类型/前 12 字节诊断信息）。
pub fn decode_json_bytes(
    raw: &[u8],
    content_type: &str,
    content_encoding: &str,
    label: &str,
) -> Result<Value, String> {
    if raw.is_empty() {
        return Err(format!(
            "{} 返回空响应体 (enc={} ct={})",
            label, content_encoding, content_type
        ));
    }
    let is_gzip = content_encoding.to_ascii_lowercase().contains("gzip")
        || (raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b);
    let decoded: Vec<u8> = if is_gzip {
        let mut decoder = GzDecoder::new(raw);
        let mut out = Vec::new();
        decoder
            .read_to_end(&mut out)
            .map_err(|e| format!("{} gzip 解压失败：{}", label, e))?;
        out
    } else {
        raw.to_vec()
    };
    serde_json::from_slice(&decoded).map_err(|e| {
        let preview_len = decoded.len().min(12);
        let hex: String = decoded[..preview_len]
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect::<Vec<_>>()
            .join(" ");
        format!(
            "{} 响应解析失败：{} (len={} enc={} ct={} head=[{}])",
            label, e, raw.len(), content_encoding, content_type, hex
        )
    })
}

/// 统一读取 reqwest 响应并解析为 JSON Value。
pub async fn decode_json_response(resp: Response, label: &str) -> Result<Value, String> {
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let content_encoding = resp
        .headers()
        .get(reqwest::header::CONTENT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let raw = resp
        .bytes()
        .await
        .map_err(|e| format!("{} 读取响应失败：{}", label, e))?;
    decode_json_bytes(&raw, &content_type, &content_encoding, label)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn decodes_plain_and_gzip_json() {
        let plain = br#"{"code":0,"ok":true}"#;
        let v = decode_json_bytes(plain, "application/json", "", "test").unwrap();
        assert_eq!(v["ok"], true);

        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(plain).unwrap();
        let gz = encoder.finish().unwrap();
        let v2 = decode_json_bytes(&gz, "application/json", "gzip", "test").unwrap();
        assert_eq!(v2["code"], 0);
        // 即使缺少 Content-Encoding 头，也应靠魔数 0x1f 0x8b 自动识别解压
        let v3 = decode_json_bytes(&gz, "application/json", "", "test").unwrap();
        assert_eq!(v3["ok"], true);
    }

    #[test]
    fn reports_empty_and_invalid_body_diagnostics() {
        let err_empty = decode_json_bytes(b"", "application/json", "", "search").unwrap_err();
        assert!(err_empty.contains("空响应体"));

        let err_bad = decode_json_bytes(b"<html>bad</html>", "text/html", "", "search").unwrap_err();
        assert!(err_bad.contains("len=16"));
        assert!(err_bad.contains("ct=text/html"));
        assert!(err_bad.contains("head=["));
    }
}

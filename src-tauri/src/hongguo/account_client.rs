//! 红果账号带登录态签名 HTTP 客户端（纯 Rust，串联 dpapi + app_request + app_sign）。
#![allow(dead_code)]

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::{json, Value};

use super::app_request::build_app_security_headers;
use super::app_sign::branch_of;
use super::device::generate_device_id;
use crate::commands::account::read_session;

const ACCOUNT_HOSTS: [&str; 2] = [
    "api5-normal-sinfonlinea.fqnovel.com",
    "api5-normal-sinfonlineb.fqnovel.com",
];
const APP_UA: &str =
    "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)";

fn build_account_query(
    extra: &[(&str, &str)],
    device_id: &str,
    iid: &str,
    cdid: &str,
    khronos: u32,
    ticket: u64,
) -> String {
    let base: [(&str, &str); 28] = [
        ("ac", "wifi"),
        ("channel", "update_64"),
        ("aid", "8662"),
        ("app_name", "novelread"),
        ("version_code", "72232"),
        ("version_name", "7.2.2.32"),
        ("device_platform", "android"),
        ("os", "android"),
        ("ssmix", "a"),
        ("device_type", "25053RT47C"),
        ("device_brand", "Redmi"),
        ("language", "zh"),
        ("os_api", "36"),
        ("os_version", "16"),
        ("manifest_version_code", "72232"),
        ("resolution", "1280*2772"),
        ("dpi", "520"),
        ("update_version_code", "72232"),
        ("host_abi", "arm64-v8a"),
        ("dragon_device_type", "phone"),
        ("pv_player", "72232"),
        ("compliance_status", "0"),
        ("need_personal_recommend", "1"),
        ("player_so_load", "1"),
        ("is_android_pad_screen", "0"),
        ("iid", iid),
        ("device_id", device_id),
        ("cdid", cdid),
    ];
    let mut parts: Vec<String> = base
        .iter()
        .chain(extra.iter())
        .map(|(k, v)| format!("{}={}", k, v))
        .collect();
    parts.push(format!("ts={}", khronos));
    parts.push(format!("_rticket={}", ticket));
    parts.join("&")
}

pub fn not_signed_in_response() -> Value {
    json!({
        "success": false,
        "code": "ACCOUNT_REQUIRED",
        "error": "请先在「红果账号」页登录后再操作",
    })
}

pub struct AccountHttpClient {
    client: Client,
    fallback_device_id: String,
    fallback_iid: String,
    fallback_cdid: String,
    seq: AtomicU64,
}

impl AccountHttpClient {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            fallback_device_id: generate_device_id(707),
            fallback_iid: generate_device_id(808),
            fallback_cdid: "2d7e5a1b-9c3f-4e6a-8b1d-5f2a3c4e6b7d".to_string(),
            seq: AtomicU64::new(1),
        }
    }

    pub async fn signed_request(
        &self,
        user_data: &Path,
        api_path: &str,
        extra_query: &[(&str, &str)],
        body_json: Option<&Value>,
    ) -> Result<Value, Value> {
        let session = match read_session(user_data) {
            Ok(Some(s)) => s,
            _ => return Err(not_signed_in_response()),
        };
        let cookie = session
            .get("cookie")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(not_signed_in_response)?;
        let device_id = session
            .get("deviceId")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.fallback_device_id);
        let iid = session
            .get("installId")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.fallback_iid);
        let cdid = session
            .get("cdid")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.fallback_cdid);

        let body_bytes = body_json.map(|v| v.to_string().into_bytes());
        let body_ref = body_bytes.as_deref();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| json!({ "success": false, "error": e.to_string() }))?;
        let khronos = now.as_secs() as u32;
        let ticket_base = now.as_millis() as u64;

        let mut chosen_query = String::new();
        let mut chosen_ticket = ticket_base;
        for n in 0..128u64 {
            let ticket = ticket_base + n;
            let q = build_account_query(extra_query, device_id, iid, cdid, khronos, ticket);
            if branch_of(&q, body_ref, khronos) == 0 {
                chosen_query = q;
                chosen_ticket = ticket;
                break;
            }
        }
        if chosen_query.is_empty() {
            return Err(json!({ "success": false, "error": "无法生成账号请求签名" }));
        }
        let seed = self.seq.fetch_add(1, Ordering::Relaxed) ^ ticket_base;
        let sec_headers = build_app_security_headers(
            &chosen_query,
            body_ref,
            khronos,
            chosen_ticket,
            device_id,
            "7.2.2.32",
            seed,
        );
        let mut last_err = String::new();
        for host in ACCOUNT_HOSTS {
            let url = format!("https://{}{}?{}", host, api_path, chosen_query);
            let mut req = if let Some(b) = body_bytes.as_ref() {
                self.client
                    .post(&url)
                    .header("Content-Type", "application/json; charset=utf-8")
                    .body(b.clone())
            } else {
                self.client.get(&url)
            };
            req = req
                .header("User-Agent", APP_UA)
                .header("Cookie", cookie)
                .header("Accept", "application/json; charset=utf-8");
            for (k, v) in &sec_headers {
                req = req.header(*k, v.as_str());
            }
            match req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    return resp
                        .json::<Value>()
                        .await
                        .map_err(|e| json!({ "success": false, "error": format!("账号响应解析失败：{}", e) }));
                }
                Ok(resp) => last_err = format!("HTTP {}", resp.status().as_u16()),
                Err(err) => last_err = err.to_string(),
            }
        }
        Err(json!({ "success": false, "error": format!("账号请求失败：{}", last_err) }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_account_query_with_extra_params() {
        let q = build_account_query(&[("count", "20")], "123", "456", "cdid-x", 1700000000, 1700000000000);
        assert!(q.contains("aid=8662"));
        assert!(q.contains("count=20"));
        assert!(q.contains("device_id=123"));
        assert!(q.contains("ts=1700000000"));
    }

    #[test]
    fn not_signed_in_response_has_expected_code() {
        let v = not_signed_in_response();
        assert_eq!(v["success"], false);
        assert_eq!(v["code"], "ACCOUNT_REQUIRED");
    }
}

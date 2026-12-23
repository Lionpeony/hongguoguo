//! 红果 App 端签名搜索服务（纯 Rust，串联 app_request + app_search_parse）。
#![allow(dead_code)]

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::Value;

use super::app_request::build_app_security_headers;
use super::app_search_parse::parse_search_payload;
use super::app_sign::branch_of;
use super::device::generate_device_id;
use super::host_picker::global_host_picker;
use super::http::decode_json_response;

const SEARCH_PATH: &str = "/reading/bookapi/search/tab/v";
const SEARCH_UA: &str =
    "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)";

fn url_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for &b in raw.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            let hex = format!("{:02X}", b);
            out.push_str(&hex);
        }
    }
    out
}

fn build_search_query(
    keyword: &str,
    offset: u32,
    device_id: &str,
    iid: &str,
    cdid: &str,
    khronos: u32,
    ticket: u64,
) -> String {
    let kw: String = keyword.chars().take(80).collect();
    let pairs: [(&str, &str); 32] = [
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
        ("query", &kw),
        ("count", "20"),
        ("tab_type", "11"),
        ("bookshelf_search_plan", "4"),
    ];
    let mut parts: Vec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{}={}", k, url_encode_component(v)))
        .collect();
    parts.push("use_correct=true".to_string());
    parts.push("user_is_login=0".to_string());
    parts.push(format!("offset={}", offset));
    parts.push(format!("ts={}", khronos));
    parts.push(format!("_rticket={}", ticket));
    parts.join("&")
}

pub struct AppSearchService {
    client: Client,
    device_id: String,
    iid: String,
    cdid: String,
    seq: AtomicU64,
}

impl AppSearchService {
    pub fn new(client: Client) -> Self {
        let did = generate_device_id(101);
        let iid = generate_device_id(202);
        let cdid = crate::runtime::random_uuid_v4();
        Self {
            client,
            device_id: did,
            iid,
            cdid,
            seq: AtomicU64::new(1),
        }
    }

    pub async fn search(&self, keyword: &str, page: u32) -> Result<Value, String> {
        let kw = keyword.trim();
        if kw.is_empty() || kw.chars().count() > 200 {
            return Err("请输入 1 至 200 字的搜索词".to_string());
        }
        let pg = page.clamp(1, 50);
        let offset = (pg - 1) * 20;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?;
        let khronos = now.as_secs() as u32;
        let ticket_base = now.as_millis() as u64;

        let picker = global_host_picker();
        let candidates = picker.ordered_hosts(5);
        // 优先向 fqnovel 注册真实匿名设备身份（未注册的随机 ID 会被 search/tab/v 返回 200 空体）
        let mut registered = super::account_client::registered_playback_device(&self.client).await.ok();
        let mut did_reset_device = false;
        let mut last_err = String::new();
        for (attempt, host) in candidates.into_iter().enumerate() {
            let started = Instant::now();
            let (did, iid, cdid) = if let Some(ref reg) = registered {
                (reg.device_id.clone(), reg.iid.clone(), reg.cdid.clone())
            } else if attempt == 0 {
                (self.device_id.clone(), self.iid.clone(), self.cdid.clone())
            } else {
                let s = self.seq.fetch_add(1, Ordering::Relaxed).wrapping_add(attempt as u64);
                (
                    generate_device_id(101 + s),
                    generate_device_id(202 + s),
                    crate::runtime::random_uuid_v4(),
                )
            };
            let mut req_query = String::new();
            let mut req_ticket = ticket_base;
            for n in 0..128u64 {
                let t = ticket_base + (attempt as u64) * 128 + n;
                let q = build_search_query(kw, offset, &did, &iid, &cdid, khronos, t);
                if branch_of(&q, None, khronos) == 0 {
                    req_query = q;
                    req_ticket = t;
                    break;
                }
            }
            if req_query.is_empty() {
                continue;
            }
            let req_seed = self.seq.fetch_add(1, Ordering::Relaxed) ^ ticket_base ^ attempt as u64;
            let req_sec_headers = build_app_security_headers(
                &req_query,
                None,
                khronos,
                req_ticket,
                &did,
                "7.2.2.32",
                req_seed,
            );
            let url = format!("https://{}{}?{}", host, SEARCH_PATH, req_query);
            let mut req = self
                .client
                .get(&url)
                .header("User-Agent", SEARCH_UA)
                .header("Accept", "application/json; charset=utf-8,application/x-protobuf");
            for (k, v) in &req_sec_headers {
                req = req.header(*k, v.as_str());
            }

            let resp = match tokio::time::timeout(std::time::Duration::from_secs(5), req.send()).await {
                Ok(Ok(r)) => r,
                Ok(Err(e)) => {
                    picker.mark_bad(host);
                    last_err = format!("{} 网络异常：{}", host, e);
                    continue;
                }
                Err(_) => {
                    picker.mark_bad(host);
                    last_err = format!("{} 请求超时", host);
                    continue;
                }
            };
            let status = resp.status().as_u16();
            if status != 200 {
                picker.mark_bad(host);
                last_err = format!("{} HTTP {}", host, status);
                continue;
            }
            let payload = match decode_json_response(resp, host).await {
                Ok(p) => p,
                Err(e) => {
                    picker.mark_bad(host);
                    // 遇到 200 空响应体风控时，自动清空并重新注册一次匿名设备身份
                    if !did_reset_device && e.contains("空响应体") {
                        did_reset_device = true;
                        super::account_client::reset_registered_playback_device().await;
                        registered = super::account_client::registered_playback_device(&self.client).await.ok();
                    }
                    last_err = e;
                    continue;
                }
            };
            if let Ok(parsed) = parse_search_payload(&payload, pg) {
                picker.mark_good(host, started.elapsed().as_millis() as u64);
                return Ok(parsed);
            }
            picker.mark_bad(host);
            last_err = format!("{} 返回结构异常", host);
        }
        Err(if last_err.is_empty() {
            "App 搜索不可用".to_string()
        } else {
            last_err
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "需要外网实时调用红果 App 搜索接口"]
    async fn live_search_probe() {
        let client = super::super::http::build_web_client().unwrap();
        let svc = AppSearchService::new(client);
        let res = svc.search("全球死考", 1).await;
        println!("LIVE_SEARCH_RES={:?}", res);
    }
}

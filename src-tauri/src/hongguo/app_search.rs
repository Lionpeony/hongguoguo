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
        let cdid = "7a4e1c2b-9d3f-4e8a-b1c2-3d4e5f6a7b8c".to_string();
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

        let mut chosen_query = String::new();
        let mut chosen_ticket = ticket_base;
        for n in 0..128u64 {
            let ticket = ticket_base + n;
            let q = build_search_query(
                kw,
                offset,
                &self.device_id,
                &self.iid,
                &self.cdid,
                khronos,
                ticket,
            );
            if branch_of(&q, None, khronos) == 0 {
                chosen_query = q;
                chosen_ticket = ticket;
                break;
            }
        }
        if chosen_query.is_empty() {
            return Err("无法生成搜索请求签名".to_string());
        }

        let seed = self.seq.fetch_add(1, Ordering::Relaxed) ^ ticket_base;
        let sec_headers = build_app_security_headers(
            &chosen_query,
            None,
            khronos,
            chosen_ticket,
            &self.device_id,
            "7.2.2.32",
            seed,
        );
        let picker = global_host_picker();
        let candidates = picker.ordered_hosts(5);
        let mut last_err = String::new();
        for host in candidates {
            let started = Instant::now();
            let url = format!("https://{}{}?{}", host, SEARCH_PATH, chosen_query);
            let mut req = self
                .client
                .get(&url)
                .header("User-Agent", SEARCH_UA)
                .header("Accept", "application/json; charset=utf-8");
            for (k, v) in &sec_headers {
                req = req.header(*k, v.as_str());
            }

            let resp = match req.send().await {
                Ok(r) => r,
                Err(e) => {
                    picker.mark_bad(host);
                    last_err = format!("{} 网络异常：{}", host, e);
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

//! 红果 App 端播放地址解析服务（纯 Rust，串联 app_request + playback + spade）。
#![allow(dead_code)]

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::{json, Value};

use super::app_request::build_app_security_headers;
use super::app_sign::branch_of;
use super::device::generate_device_id;
use super::playback::{parse_app_play_model, PlayModelOptions};
use super::spade::derive_content_key;

const VIDEO_API_HOSTS: [&str; 2] = [
    "api5-normal-sinfonlineb.fqnovel.com",
    "api5-normal-sinfonlinea.fqnovel.com",
];
const MULTI_VIDEO_MODEL_PATH: &str = "/novel/player/multi_video_model/v1/";
const APP_UA: &str =
    "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)";

fn build_play_query(
    device_id: &str,
    iid: &str,
    cdid: &str,
    khronos: u32,
    ticket: u64,
) -> String {
    let pairs: [(&str, &str); 28] = [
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
    let mut parts: Vec<String> = pairs.iter().map(|(k, v)| format!("{}={}", k, v)).collect();
    parts.push(format!("ts={}", khronos));
    parts.push(format!("_rticket={}", ticket));
    parts.join("&")
}

/// 从 `multi_video_model/v1/` 响应中提取并解析 `video_model` 对象。
pub fn extract_video_model(
    response: &Value,
    content_type: &str,
    vid: &str,
) -> Result<Value, String> {
    if response.is_null() {
        return Err("EMPTY_RESPONSE".to_string());
    }
    if let Some(code) = response.get("code").and_then(Value::as_i64) {
        if code != 0 {
            return Err("BUSINESS_REJECTED".to_string());
        }
    }
    let Some(data) = response.get("data") else {
        return Err("INVALID_RESPONSE".to_string());
    };
    let entries = data
        .get(content_type)
        .or_else(|| data.get("video_model_data"))
        .unwrap_or(data);
    let entry = entries
        .get(vid)
        .or_else(|| entries.as_object().and_then(|m| m.values().next()))
        .ok_or_else(|| "MISSING_MODEL".to_string())?;
    let Some(raw_model) = entry.get("video_model") else {
        return Err("MISSING_MODEL".to_string());
    };
    if let Some(s) = raw_model.as_str() {
        serde_json::from_str::<Value>(s).map_err(|_| "INVALID_RESPONSE".to_string())
    } else if raw_model.is_object() {
        Ok(raw_model.clone())
    } else {
        Err("INVALID_RESPONSE".to_string())
    }
}

/// 从 `video_model` 提取候选视频流并优选最佳画质，同时校验域名白名单与加密密钥 metadata。
pub fn resolve_playable_streams(
    model: &Value,
    vid: &str,
    prefer_h264: bool,
    quality: Option<&str>,
    allow_lower_quality: bool,
) -> Result<Value, String> {
    let requested = quality
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .unwrap_or("auto");
    let normalized = if requested.eq_ignore_ascii_case("compat") {
        "auto"
    } else {
        requested
    };
    let opts = PlayModelOptions {
        quality: Some(normalized.to_string()),
        allow_lower_quality: allow_lower_quality && normalized != "auto",
        prefer_h264,
        hevc_supported: Some(true),
        source_provider: Some("hongguo_app".to_string()),
    };
    let parsed = parse_app_play_model(model, vid, &opts)?;
    let url = parsed
        .get("url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "INVALID_RESPONSE".to_string())?
        .to_string();
    let urls: Vec<String> = parsed
        .get("variants")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.get("url").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_else(|| vec![url.clone()]);
    let mut spade_a = String::new();
    if let Some(list_obj) = model.get("video_list").and_then(Value::as_object) {
        for item in list_obj.values() {
            if let Some(s) = item
                .get("spade_a")
                .or_else(|| item.get("encrypt_info").and_then(|e| e.get("spade_a")))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                spade_a = s.to_string();
                break;
            }
        }
    }
    let has_valid_key = if spade_a.is_empty() {
        false
    } else {
        derive_content_key(&spade_a).is_ok()
    };
    let content_key = parsed.get("contentKey").cloned().unwrap_or(Value::Null);
    Ok(json!({
        "url": url,
        "urls": urls,
        "codec": parsed.get("codec").cloned().unwrap_or(json!("")),
        "quality": parsed.get("quality").cloned().unwrap_or(json!("")),
        "width": parsed.get("width").cloned().unwrap_or(json!(0)),
        "height": parsed.get("height").cloned().unwrap_or(json!(0)),
        "contentKey": content_key,
        "encrypted": parsed.get("encrypted").and_then(Value::as_bool).unwrap_or(false) || !spade_a.is_empty(),
        "hasValidKey": has_valid_key,
        "variants": parsed.get("variants").cloned().unwrap_or(json!([])),
    }))
}

pub struct AppPlaybackService {
    client: Client,
    device_id: String,
    iid: String,
    cdid: String,
    seq: AtomicU64,
}

impl AppPlaybackService {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            device_id: generate_device_id(505),
            iid: generate_device_id(606),
            cdid: "4c1f8a92-7b3d-4e2f-9a1b-8c5d6e7f8a9b".to_string(),
            seq: AtomicU64::new(1),
        }
    }

    pub async fn fetch_multi_video_model(
        &self,
        vid: &str,
        content_type: &str,
    ) -> Result<Value, String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?;
        let khronos = now.as_secs() as u32;
        let ticket_base = now.as_millis() as u64;
        let body = json!({
            "video_id": vid,
            "content_type": content_type,
            "biz_param": {
                "detail_page_version": 0,
                "need_all_video_definition": true,
                "need_mp4_align": false,
                "source": 4,
            }
        });
        let body_bytes = body.to_string().into_bytes();

        let mut chosen_query = String::new();
        let mut chosen_ticket = ticket_base;
        for n in 0..128u64 {
            let ticket = ticket_base + n;
            let q = build_play_query(&self.device_id, &self.iid, &self.cdid, khronos, ticket);
            if branch_of(&q, Some(&body_bytes), khronos) == 0 {
                chosen_query = q;
                chosen_ticket = ticket;
                break;
            }
        }
        if chosen_query.is_empty() {
            return Err("无法生成播放取址请求签名".to_string());
        }
        let seed = self.seq.fetch_add(1, Ordering::Relaxed) ^ ticket_base;
        let sec_headers = build_app_security_headers(
            &chosen_query,
            Some(&body_bytes),
            khronos,
            chosen_ticket,
            &self.device_id,
            "7.2.2.32",
            seed,
        );
        let mut last_err = String::new();
        for host in VIDEO_API_HOSTS {
            let url = format!("https://{}{}?{}", host, MULTI_VIDEO_MODEL_PATH, chosen_query);
            let mut req = self
                .client
                .post(&url)
                .header("User-Agent", APP_UA)
                .header("Content-Type", "application/json; charset=utf-8")
                .header("Accept", "application/json; charset=utf-8")
                .body(body_bytes.clone());
            for (k, v) in &sec_headers {
                req = req.header(*k, v.as_str());
            }
            match req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    return resp
                        .json::<Value>()
                        .await
                        .map_err(|e| format!("播放模型解析失败：{}", e));
                }
                Ok(resp) => last_err = format!("HTTP {}", resp.status().as_u16()),
                Err(err) => last_err = err.to_string(),
            }
        }
        Err(format!("播放取址失败：{}", last_err))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_video_model_from_string_and_object() {
        let resp_str = json!({
            "code": 0,
            "data": {
                "short_drama": {
                    "777": {
                        "video_model": "{\"video_list\":{}}"
                    }
                }
            }
        });
        let m1 = extract_video_model(&resp_str, "short_drama", "777").unwrap();
        assert!(m1.get("video_list").is_some());

        let resp_obj = json!({
            "code": 0,
            "data": {
                "video_model_data": {
                    "888": {
                        "video_model": { "video_list": {} }
                    }
                }
            }
        });
        let m2 = extract_video_model(&resp_obj, "short_drama", "888").unwrap();
        assert!(m2.get("video_list").is_some());
    }

    #[test]
    fn extracts_missing_model_and_rejects_business_error() {
        let err_resp = json!({ "code": 1001, "data": {} });
        assert_eq!(
            extract_video_model(&err_resp, "short_drama", "777").unwrap_err(),
            "BUSINESS_REJECTED"
        );
        let missing = json!({ "code": 0, "data": { "short_drama": { "777": {} } } });
        assert_eq!(
            extract_video_model(&missing, "short_drama", "777").unwrap_err(),
            "MISSING_MODEL"
        );
    }
}

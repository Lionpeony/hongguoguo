//! 红果 App 播放模型解析与清晰度/编码筛选（纯 Rust 实现，与 src/native/app-source.js 对齐）。
#![allow(dead_code)]

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine as _;

use super::http::clean_url;
use super::spade::{decrypt_spade_url, derive_content_key};

const ALLOWED_MEDIA_HOSTS: &[&str] = &["qznovelvod.com", "fqnovelvod.com", "douyinvod.com"];

#[derive(Debug, Clone, Default, Deserialize)]
pub struct PlayModelOptions {
    pub quality: Option<String>,
    pub allow_lower_quality: bool,
    pub prefer_h264: bool,
    pub hevc_supported: Option<bool>,
    pub source_provider: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PlayVariant {
    pub url: String,
    pub codec: String,
    pub quality: String,
    pub width: u64,
    pub height: u64,
    pub source: String,
    pub source_provider: String,
    pub vid: String,
    pub encrypted: bool,
    #[serde(rename = "contentKey", skip_serializing_if = "Option::is_none")]
    pub content_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
}

#[derive(Debug, Clone)]
struct CandidateRow<'a> {
    item: &'a Value,
    codec: String,
    codec_rank: u8,
    quality: String,
    pixels: u64,
    width: u64,
    height: u64,
}

pub fn normalize_quality(raw: Option<&str>) -> String {
    let val = raw.unwrap_or("auto").trim().to_ascii_lowercase();
    match val.as_str() {
        "" | "auto" => "auto".to_string(),
        "1080" | "1080p" => "1080p".to_string(),
        "720" | "720p" => "720p".to_string(),
        "540" | "540p" => "540p".to_string(),
        "480" | "480p" => "480p".to_string(),
        "360" | "360p" => "360p".to_string(),
        _ => "auto".to_string(),
    }
}

fn quality_min_pixels(quality: &str) -> u64 {
    match quality {
        "1080p" => 1080,
        "720p" => 720,
        "540p" => 540,
        "480p" => 480,
        "360p" => 360,
        _ => 0,
    }
}

/// 对应 JS `meetsDownloadQuality`：auto 恒达标，其余要求短边 >= 标称清晰度。
pub fn meets_quality(width: u64, height: u64, quality: &str) -> bool {
    if quality == "auto" {
        return true;
    }
    let min = quality_min_pixels(quality);
    min == 0 || (width > 0 && height > 0 && width.min(height) >= min)
}

fn codec_rank_of(codec: &str) -> u8 {
    match codec {
        "h264" | "avc" | "avc1" => 0,
        "hevc" | "h265" | "hvc1" | "hev1" | "bytevc1" => 1,
        "bytevc2" => 2,
        _ => 3,
    }
}

fn first_digits(s: &str) -> u64 {
    let mut digits = String::new();
    for ch in s.chars() {
        if ch.is_ascii_digit() {
            digits.push(ch);
        } else if !digits.is_empty() {
            break;
        }
    }
    digits.parse::<u64>().unwrap_or(0)
}

fn dimensions_of(item: &Value) -> (u64, u64) {
    let meta = item.get("video_meta");
    let pairs = [
        (item.get("vwidth"), item.get("vheight")),
        (item.get("width"), item.get("height")),
        (
            meta.and_then(|m| m.get("vwidth")),
            meta.and_then(|m| m.get("vheight")),
        ),
        (
            meta.and_then(|m| m.get("width")),
            meta.and_then(|m| m.get("height")),
        ),
    ];
    for (w, h) in pairs {
        if let (Some(wv), Some(hv)) = (
            w.and_then(Value::as_u64).filter(|&x| x > 0),
            h.and_then(Value::as_u64).filter(|&x| x > 0),
        ) {
            return (wv, hv);
        }
    }
    (0, 0)
}

pub fn checked_media_url(raw: &str) -> Result<String, String> {
    let cleaned = clean_url(raw);
    let parsed = tauri::Url::parse(&cleaned).map_err(|_| "INVALID_MEDIA_URL".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err("SECURITY_BLOCKED".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("SECURITY_BLOCKED".to_string());
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let allowed = ALLOWED_MEDIA_HOSTS
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{}", suffix)));
    if !allowed {
        return Err("SECURITY_BLOCKED".to_string());
    }
    Ok(parsed.to_string())
}

pub fn parse_app_play_model(
    info: &Value,
    vid: &str,
    options: &PlayModelOptions,
) -> Result<Value, String> {
    parse_app_play_model_with(info, vid, options, false, 0)
}

/// 对应 JS `parseAppPlayModel(info, vid, options, inline, requireEncryptionMetadata, minimumPixels)`。
/// 加密元数据缺失时返回 `INCOMPLETE_ENCRYPTION_METADATA:<minimumPixels>` 供调用方回退。
pub fn parse_app_play_model_with(
    info: &Value,
    vid: &str,
    options: &PlayModelOptions,
    require_encryption_metadata: bool,
    minimum_pixels: u64,
) -> Result<Value, String> {
    // 线上 video_list 可能是对象也可能是数组（JS 用 Object.values 两者都吃）。
    let video_list: Vec<&Value> = match info.get("video_list") {
        Some(Value::Object(map)) => map.values().collect(),
        Some(Value::Array(list)) => list.iter().collect(),
        _ => return Err("MISSING_MODEL".to_string()),
    };
    let requested_quality = normalize_quality(options.quality.as_deref());
    let req_min = quality_min_pixels(&requested_quality);
    let allow_lower = options.allow_lower_quality && requested_quality != "auto";
    let prefer_h264 = options.prefer_h264 || options.hevc_supported == Some(false);
    let provider = options
        .source_provider
        .as_deref()
        .unwrap_or("official")
        .to_string();
    let info_video_id = info
        .get("video_id")
        .map(|v| match v {
            Value::String(s) => s.trim().to_string(),
            Value::Number(n) => n.to_string(),
            _ => String::new(),
        })
        .unwrap_or_default();
    let info_duration = info
        .get("video_duration")
        .map(|v| match v {
            Value::String(s) => s.trim().parse::<f64>().unwrap_or(f64::NAN),
            _ => v.as_f64().unwrap_or(f64::NAN),
        })
        .unwrap_or(f64::NAN);

    let mut compatible: Vec<CandidateRow<'_>> = Vec::new();
    let mut saw_bytevc2 = false;
    for item in video_list {
        let has_url = ["main_url", "backup_url", "backup_url_1"].iter()
            .any(|key| item.get(*key).and_then(Value::as_str).is_some_and(|s| !s.is_empty()))
            || item.get("backup_url_list").and_then(Value::as_array).map_or(false, |a| !a.is_empty());
        if !has_url {
            continue;
        }
        let codec = item
            .get("codec_type")
            .or_else(|| item.get("video_meta").and_then(|m| m.get("codec_type")))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if codec == "bytevc2" {
            saw_bytevc2 = true;
        }
        let codec_rank = codec_rank_of(&codec);
        if codec_rank >= 3 {
            continue;
        }
        let (width, height) = dimensions_of(item);
        if minimum_pixels > 0 && width.min(height) < minimum_pixels {
            continue;
        }
        if codec_rank == 2 {
            // ByteVC2 仅在画面尺寸、video_id 与时长元数据完整时才可作为候选。
            if width == 0
                || height == 0
                || info_video_id.is_empty()
                || !info_duration.is_finite()
                || info_duration <= 0.0
            {
                continue;
            }
        }
        let mut quality = item
            .get("quality_desc")
            .or_else(|| item.get("definition"))
            .or_else(|| item.get("video_meta").and_then(|m| m.get("definition")))
            .or_else(|| item.get("height"))
            .or_else(|| item.get("vheight"))
            .and_then(|v| match v {
                Value::String(s) => Some(s.trim().to_string()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .unwrap_or_default();
        if quality.is_empty() {
            quality = String::new();
        }
        let pixels = if width > 0 && height > 0 {
            width.min(height)
        } else {
            first_digits(&quality)
        };
        compatible.push(CandidateRow {
            item,
            codec,
            codec_rank,
            quality,
            pixels,
            width,
            height,
        });
    }

    let had_compatible = !compatible.is_empty();
    let mut rows: Vec<CandidateRow<'_>> = compatible
        .into_iter()
        .filter(|r| allow_lower || req_min == 0 || (r.pixels >= req_min))
        .collect();

    if rows.is_empty() {
        if had_compatible && requested_quality != "auto" && !allow_lower {
            return Err(format!("QUALITY_UNAVAILABLE: {}", requested_quality));
        }
        return Err(if saw_bytevc2 {
            "NO_COMPATIBLE_SOURCE: ByteVC2 only".to_string()
        } else if req_min > 0 && !allow_lower {
            format!("QUALITY_UNAVAILABLE: {}", requested_quality)
        } else {
            "NO_COMPATIBLE_SOURCE".to_string()
        });
    }

    rows.sort_by(|a, b| {
        if requested_quality == "auto" {
            let bvc2 = (a.codec_rank == 2).cmp(&(b.codec_rank == 2));
            if bvc2 != std::cmp::Ordering::Equal {
                return bvc2;
            }
            if prefer_h264 {
                a.codec_rank
                    .cmp(&b.codec_rank)
                    .then_with(|| b.pixels.cmp(&a.pixels))
            } else {
                b.pixels
                    .cmp(&a.pixels)
                    .then_with(|| a.codec_rank.cmp(&b.codec_rank))
            }
        } else {
            let a_meets = req_min == 0 || a.pixels >= req_min;
            let b_meets = req_min == 0 || b.pixels >= req_min;
            b_meets.cmp(&a_meets).then_with(|| {
                let a_px = a.width.min(a.height);
                let b_px = b.width.min(b.height);
                let ordering = if a_meets {
                    a_px.cmp(&b_px)
                } else {
                    b_px.cmp(&a_px)
                };
                if a_meets {
                    let bvc2 = (a.codec_rank == 2).cmp(&(b.codec_rank == 2));
                    if bvc2 != std::cmp::Ordering::Equal {
                        return bvc2;
                    }
                }
                ordering.then_with(|| a.codec_rank.cmp(&b.codec_rank))
            })
        }
    });

    let best_pixels = rows[0].pixels;
    let selected_rows: Vec<&CandidateRow<'_>> = if requested_quality == "auto" {
        if best_pixels > 0 {
            rows.iter().filter(|r| r.pixels == best_pixels).collect()
        } else {
            rows.iter().take(1).collect()
        }
    } else {
        rows.iter().collect()
    };

    let key_seed: Option<Vec<u8>> = info
        .get("key_seed")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .and_then(|s| BASE64_STD.decode(s.trim()).ok());

    let mut variants: Vec<PlayVariant> = Vec::new();
    let mut seen = HashSet::new();
    let mut last_err = String::from("INVALID_RESPONSE");
    let mut incomplete_encryption_metadata = false;

    for row in selected_rows {
        let spade_a = row
            .item
            .get("spade_a")
            .or_else(|| {
                row.item
                    .get("encrypt_info")
                    .and_then(|e| e.get("spade_a"))
            })
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty());
        if require_encryption_metadata && spade_a.is_none() {
            let encrypt = row
                .item
                .get("encrypt_info")
                .and_then(|e| e.get("encrypt"))
                .filter(|v| !v.is_null())
                .or_else(|| row.item.get("encrypt").filter(|v| !v.is_null()));
            let plain = match encrypt {
                None => {
                    incomplete_encryption_metadata = true;
                    false
                }
                Some(Value::Bool(false)) => true,
                Some(Value::Number(n)) => n.as_f64() == Some(0.0),
                Some(Value::String(s)) => s == "0" || s == "false",
                Some(_) => false,
            };
            if !plain {
                last_err = "INVALID_RESPONSE".to_string();
                continue;
            }
        }
        let content_key = match spade_a {
            Some(secret) => match derive_content_key(secret) {
                Ok(key) => Some(key),
                Err(_) => {
                    last_err = "INVALID_RESPONSE".to_string();
                    continue;
                }
            },
            None => None,
        };
        let encrypted = spade_a.is_some();

        let mut candidates: Vec<String> = Vec::new();
        for key in ["main_url", "backup_url", "backup_url_1"] {
            if let Some(u) = row.item.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
                candidates.push(u.to_string());
            }
        }
        if let Some(arr) = row.item.get("backup_url_list").and_then(Value::as_array) {
            for v in arr {
                if let Some(u) = v.as_str().filter(|s| !s.is_empty()) {
                    candidates.push(u.to_string());
                }
            }
        }

        let norm_codec = if row.codec == "bytevc1" {
            "hevc".to_string()
        } else {
            row.codec.clone()
        };

        for candidate in candidates {
            let media = match &key_seed {
                Some(seed) => match decrypt_spade_url(&candidate, seed) {
                    Ok(v) => v,
                    Err(e) => {
                        last_err = e;
                        continue;
                    }
                },
                None => clean_url(&candidate),
            };
            let url = match checked_media_url(&media) {
                Ok(u) => u,
                Err(err) => {
                    last_err = err;
                    continue;
                }
            };
            let key_hex = content_key.map(|k| {
                k.iter().map(|b| format!("{:02x}", b)).collect::<String>()
            });
            let identity = format!("{}:{}", url, key_hex.as_deref().unwrap_or(""));
            if !seen.insert(identity) {
                continue;
            }
            let label_quality = if allow_lower {
                if row.width > 0 && row.height > 0 {
                    format!("{}p", row.width.min(row.height))
                } else {
                    String::new()
                }
            } else if requested_quality == "auto" {
                if !row.quality.is_empty() {
                    row.quality.clone()
                } else if row.pixels > 0 {
                    format!("{}p", row.pixels)
                } else {
                    requested_quality.clone()
                }
            } else {
                requested_quality.clone()
            };
            let include_dims = requested_quality != "auto" || row.codec_rank == 2;
            variants.push(PlayVariant {
                url,
                codec: norm_codec.clone(),
                quality: label_quality,
                width: if include_dims { row.width } else { 0 },
                height: if include_dims { row.height } else { 0 },
                source: "app".to_string(),
                source_provider: provider.clone(),
                vid: vid.to_string(),
                encrypted,
                content_key: key_hex,
                duration: if row.codec_rank == 2 && info_duration.is_finite() {
                    Some(info_duration)
                } else {
                    None
                },
            });
        }
    }

    if variants.is_empty() {
        if last_err == "SECURITY_BLOCKED" {
            return Err(last_err);
        }
        if incomplete_encryption_metadata {
            let min_pixels = rows
                .first()
                .map(|r| r.width.min(r.height))
                .unwrap_or(0);
            return Err(format!("INCOMPLETE_ENCRYPTION_METADATA:{}", min_pixels));
        }
        return Err("INVALID_RESPONSE".to_string());
    }

    let first = &variants[0];
    Ok(json!({
        "url": first.url,
        "codec": first.codec,
        "quality": first.quality,
        "width": first.width,
        "height": first.height,
        "source": first.source,
        "sourceProvider": first.source_provider,
        "vid": first.vid,
        "encrypted": first.encrypted,
        "contentKey": first.content_key,
        "variants": variants,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_highest_resolution_and_dedups_urls() {
        let model = json!({
            "video_list": {
                "v1": {
                    "codec_type": "hevc",
                    "definition": "720p",
                    "vwidth": 720,
                    "vheight": 1280,
                    "main_url": "https://v3.fqnovelvod.com/720.mp4"
                },
                "v2": {
                    "codec_type": "h264",
                    "definition": "1080p",
                    "vwidth": 1080,
                    "vheight": 1920,
                    "main_url": "https://v3.qznovelvod.com/1080.mp4",
                    "backup_url": "https://v3.qznovelvod.com/1080.mp4",
                    "backup_url_1": "https://v5.douyinvod.com/1080-b.mp4"
                }
            }
        });
        let parsed = parse_app_play_model(&model, "123456", &PlayModelOptions::default()).unwrap();
        assert_eq!(parsed["quality"], "1080p");
        assert_eq!(parsed["codec"], "h264");
        assert_eq!(parsed["variants"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn accepts_standalone_backup_url_1() {
        let model = json!({"video_list": [{
            "codec_type": "h264", "vwidth": 720, "vheight": 1280,
            "backup_url_1": "https://v3.fqnovelvod.com/only.mp4"
        }]});
        let parsed = parse_app_play_model(&model, "123456", &PlayModelOptions::default()).unwrap();
        assert_eq!(parsed["variants"][0]["url"], model["video_list"][0]["backup_url_1"]);
    }

    #[test]
    fn blocks_untrusted_media_hosts() {
        assert_eq!(checked_media_url("https://evil.example.com/v.mp4").unwrap_err(), "SECURITY_BLOCKED");
        assert_eq!(checked_media_url("file:///etc/passwd").unwrap_err(), "SECURITY_BLOCKED");
        assert!(checked_media_url("https://v9.fqnovelvod.com/ok.mp4").is_ok());
    }

    #[test]
    fn parses_array_video_list() {
        let model = json!({
            "video_id": "7716029213534325784",
            "video_duration": 123.4,
            "video_list": [
                {
                    "video_meta": { "codec_type": "hevc", "definition": "1080p", "vwidth": 1080, "vheight": 1920 },
                    "main_url": "https://v5-ex-reading-video-a.qznovelvod.com/1080.mp4"
                },
                {
                    "video_meta": { "codec_type": "h264", "definition": "720p", "vwidth": 720, "vheight": 1280 },
                    "main_url": "https://v5-ex-reading-video-a.qznovelvod.com/720.mp4"
                }
            ]
        });
        let parsed = parse_app_play_model(&model, "7716029213534325784", &PlayModelOptions::default()).unwrap();
        assert_eq!(parsed["quality"], "1080p");
        assert_eq!(parsed["codec"], "hevc");
    }

    #[test]
    fn prefer_h264_wins_over_higher_res_hevc() {
        let model = json!({
            "video_list": {
                "v1": {
                    "codec_type": "hevc",
                    "definition": "1080p",
                    "vwidth": 1080,
                    "vheight": 1920,
                    "main_url": "https://v3.fqnovelvod.com/1080-hevc.mp4"
                },
                "v2": {
                    "codec_type": "h264",
                    "definition": "720p",
                    "vwidth": 720,
                    "vheight": 1280,
                    "main_url": "https://v3.fqnovelvod.com/720-h264.mp4"
                }
            }
        });
        let opts = PlayModelOptions {
            prefer_h264: true,
            ..Default::default()
        };
        let parsed = parse_app_play_model(&model, "654321", &opts).unwrap();
        assert_eq!(parsed["codec"], "h264");
        assert_eq!(parsed["quality"], "720p");
    }

    #[test]
    fn meets_quality_requires_positive_min_side() {
        assert!(meets_quality(0, 0, "auto"));
        assert!(meets_quality(1080, 1920, "1080p"));
        assert!(meets_quality(720, 1280, "720p"));
        assert!(!meets_quality(720, 1280, "1080p"));
        assert!(!meets_quality(0, 0, "720p"));
    }

    #[test]
    fn encryption_metadata_requirement_and_minimum_pixels() {
        let unmarked = json!({
            "video_list": {
                "v1": {
                    "codec_type": "h264",
                    "vwidth": 720,
                    "vheight": 1280,
                    "main_url": "https://v3.fqnovelvod.com/a.mp4"
                }
            }
        });
        let opts = PlayModelOptions::default();
        assert!(parse_app_play_model(&unmarked, "1", &opts).is_ok());
        assert_eq!(
            parse_app_play_model_with(&unmarked, "1", &opts, true, 0).unwrap_err(),
            "INCOMPLETE_ENCRYPTION_METADATA:720"
        );
        let plain = json!({
            "video_list": {
                "v1": {
                    "codec_type": "h264",
                    "vwidth": 720,
                    "vheight": 1280,
                    "encrypt_info": { "encrypt": false },
                    "main_url": "https://v3.fqnovelvod.com/a.mp4"
                }
            }
        });
        assert!(parse_app_play_model_with(&plain, "1", &opts, true, 0).is_ok());
        assert_eq!(
            parse_app_play_model_with(&plain, "1", &opts, false, 1080).unwrap_err(),
            "NO_COMPATIBLE_SOURCE"
        );
    }
}

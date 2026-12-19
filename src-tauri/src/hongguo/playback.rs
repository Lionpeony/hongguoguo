//! 红果 App 播放模型解析与清晰度/编码筛选（纯 Rust 实现，与 src/native/app-source.js 对齐）。
#![allow(dead_code)]

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::http::clean_url;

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
    let Some(video_list) = info.get("video_list").and_then(Value::as_object) else {
        return Err("MISSING_MODEL".to_string());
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

    let mut compatible = Vec::new();
    let mut has_bytevc2 = false;
    for item in video_list.values() {
        let has_url = item.get("main_url").and_then(Value::as_str).map_or(false, |s| !s.is_empty())
            || item.get("backup_url").and_then(Value::as_str).map_or(false, |s| !s.is_empty())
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
            has_bytevc2 = true;
        }
        let codec_rank = codec_rank_of(&codec);
        if codec_rank >= 3 {
            continue;
        }
        let quality = item
            .get("quality_desc")
            .or_else(|| item.get("definition"))
            .or_else(|| item.get("video_meta").and_then(|m| m.get("definition")))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let (width, height) = dimensions_of(item);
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

    let mut rows: Vec<CandidateRow<'_>> = compatible
        .into_iter()
        .filter(|r| allow_lower || req_min == 0 || r.pixels >= req_min)
        .collect();

    if rows.is_empty() {
        return Err(if has_bytevc2 {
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
            let a_meets = a.pixels >= req_min;
            let b_meets = b.pixels >= req_min;
            b_meets
                .cmp(&a_meets)
                .then_with(|| {
                    if a_meets {
                        a.pixels.cmp(&b.pixels)
                    } else {
                        b.pixels.cmp(&a.pixels)
                    }
                })
                .then_with(|| a.codec_rank.cmp(&b.codec_rank))
        }
    });

    let best_pixels = rows[0].pixels;
    let selected_rows: Vec<&CandidateRow<'_>> = if requested_quality == "auto" && best_pixels > 0 {
        rows.iter().filter(|r| r.pixels == best_pixels).collect()
    } else if requested_quality == "auto" {
        rows.iter().take(1).collect()
    } else {
        rows.iter().collect()
    };

    let mut variants: Vec<PlayVariant> = Vec::new();
    let mut seen = HashSet::new();
    let mut last_err = String::new();

    for row in selected_rows {
        let encrypted = row
            .item
            .get("spade_a")
            .or_else(|| row.item.get("encrypt_info").and_then(|e| e.get("spade_a")))
            .and_then(Value::as_str)
            .map_or(false, |s| !s.is_empty());

        let mut candidates: Vec<&str> = Vec::new();
        for key in ["main_url", "backup_url", "backup_url_1"] {
            if let Some(u) = row.item.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
                candidates.push(u);
            }
        }
        if let Some(arr) = row.item.get("backup_url_list").and_then(Value::as_array) {
            for v in arr {
                if let Some(u) = v.as_str().filter(|s| !s.is_empty()) {
                    candidates.push(u);
                }
            }
        }

        let norm_codec = if row.codec == "bytevc1" {
            "hevc".to_string()
        } else {
            row.codec.clone()
        };
        let label_quality = if !row.quality.is_empty() {
            row.quality.clone()
        } else if row.pixels > 0 {
            format!("{}p", row.pixels)
        } else {
            requested_quality.clone()
        };

        for raw_url in candidates {
            match checked_media_url(raw_url) {
                Ok(url) => {
                    if !seen.insert(url.clone()) {
                        continue;
                    }
                    variants.push(PlayVariant {
                        url,
                        codec: norm_codec.clone(),
                        quality: label_quality.clone(),
                        width: row.width,
                        height: row.height,
                        source: "app".to_string(),
                        source_provider: provider.clone(),
                        vid: vid.to_string(),
                        encrypted,
                    });
                }
                Err(err) => {
                    last_err = err;
                }
            }
        }
    }

    if variants.is_empty() {
        return Err(if last_err.is_empty() {
            "INVALID_RESPONSE".to_string()
        } else {
            last_err
        });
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
    fn blocks_untrusted_media_hosts() {
        assert_eq!(checked_media_url("https://evil.example.com/v.mp4").unwrap_err(), "SECURITY_BLOCKED");
        assert_eq!(checked_media_url("file:///etc/passwd").unwrap_err(), "SECURITY_BLOCKED");
        assert!(checked_media_url("https://v9.fqnovelvod.com/ok.mp4").is_ok());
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
}

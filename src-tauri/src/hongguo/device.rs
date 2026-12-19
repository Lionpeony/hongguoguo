//! 匿名设备指纹生成与本地持久化（19 位数字串，兼容现有 danmaku-device.json 格式）。
#![allow(dead_code)]

use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceIdentity {
    #[serde(rename = "deviceId")]
    pub device_id: String,
    #[serde(rename = "installId")]
    pub install_id: String,
}

fn is_valid_id(id: &str) -> bool {
    id.len() == 19 && id.bytes().all(|b| b.is_ascii_digit())
}

pub fn generate_device_id(salt: u64) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mixed = nanos
        .wrapping_mul(0x9e37_79b9_7f4a_7c15)
        ^ salt.wrapping_mul(0xbf58_476d_1ce4_e5b9)
        ^ (std::process::id() as u64).rotate_left(17);
    let id = 1_000_000_000_000_000_000u64 + (mixed % 8_000_000_000_000_000_000u64);
    id.to_string()
}

pub fn load_or_create_device_identity(file_path: &Path) -> DeviceIdentity {
    if let Ok(text) = fs::read_to_string(file_path) {
        if let Ok(parsed) = serde_json::from_str::<DeviceIdentity>(&text) {
            if is_valid_id(&parsed.device_id) && is_valid_id(&parsed.install_id) {
                return parsed;
            }
        }
    }
    let created = DeviceIdentity {
        device_id: generate_device_id(1),
        install_id: generate_device_id(2),
    };
    if let Some(parent) = file_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string(&created) {
        let _ = fs::write(file_path, json);
    }
    created
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_19_digit_ids() {
        let a = generate_device_id(11);
        let b = generate_device_id(22);
        assert!(is_valid_id(&a));
        assert!(is_valid_id(&b));
        assert_ne!(a, b);
    }
}

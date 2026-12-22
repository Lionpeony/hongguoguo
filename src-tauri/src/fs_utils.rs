//! 通用文件与命名工具（原子 JSON 写入与安全目录名过滤）。

use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::Value;

pub(crate) fn write_json_atomic(path: &Path, value: &Value) -> Result<(), String> {
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("json.{}.{}.tmp", std::process::id(), seq));
    let write_res = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(text.as_bytes())?;
        let _ = file.sync_all();
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("RENAME_FAILED".to_string());
    }
    Ok(())
}

pub fn sanitize_folder_name(name: &str) -> String {
    let mut cleaned: String = name
        .chars()
        .filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') && !c.is_control())
        .collect();
    while cleaned.starts_with(' ') {
        cleaned.remove(0);
    }
    cleaned = cleaned.chars().take(80).collect();
    let trimmed_len = cleaned.trim_end_matches(['.', ' ']).len();
    cleaned.truncate(trimmed_len);
    let upper = cleaned.to_ascii_uppercase();
    let base = upper.split('.').next().unwrap_or("").to_string();
    let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && base.as_bytes()[3].is_ascii_digit()
            && base.as_bytes()[3] != b'0');
    if reserved {
        cleaned = format!("_{}", cleaned);
        let trimmed_len = cleaned.trim_end_matches(['.', ' ']).len();
        cleaned.truncate(trimmed_len);
    }
    cleaned
}

#[cfg(test)]
mod tests {
    use super::sanitize_folder_name;

    #[test]
    fn filters_control_chars_and_reserved_names() {
        let cleaned = sanitize_folder_name("测试\x00剧\x07名\x1f:*/?\"<>|");
        assert_eq!(cleaned, "测试剧名");
        assert!(!cleaned.chars().any(char::is_control));
        assert_eq!(sanitize_folder_name("CON"), "_CON");
    }
}

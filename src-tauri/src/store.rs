//! 线程安全 JSON 存储底座（兼容现有 data.json 结构，原子写入）。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};

pub struct JsonStore {
    path: PathBuf,
    data: Mutex<Value>,
}

impl JsonStore {
    pub fn open(path: PathBuf) -> Self {
        let initial = read_json_or_default(&path);
        Self {
            path,
            data: Mutex::new(initial),
        }
    }

    pub fn get_section(&self, key: &str) -> Value {
        let guard = self.data.lock().unwrap_or_else(|e| e.into_inner());
        guard.get(key).cloned().unwrap_or(Value::Null)
    }

    #[allow(dead_code)]
    pub fn set_section(&self, key: &str, value: Value) -> Result<(), String> {
        let mut guard = self.data.lock().unwrap_or_else(|e| e.into_inner());
        if !guard.is_object() {
            *guard = json!({});
        }
        if let Some(obj) = guard.as_object_mut() {
            obj.insert(key.to_string(), value);
        }
        write_json_atomic(&self.path, &guard)
    }

    pub fn reload(&self) {
        let latest = read_json_or_default(&self.path);
        let mut guard = self.data.lock().unwrap_or_else(|e| e.into_inner());
        *guard = latest;
    }

    #[allow(dead_code)]
    pub fn path(&self) -> &Path {
        &self.path
    }
}

fn read_json_or_default(path: &Path) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn write_json_atomic(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("CREATE_DIR_FAILED: {}", e))?;
    }
    let tmp = path.with_extension("json.tmp");
    let content = serde_json::to_string_pretty(value)
        .map_err(|e| format!("JSON_SERIALIZE_FAILED: {}", e))?;
    fs::write(&tmp, content.as_bytes()).map_err(|e| format!("WRITE_TMP_FAILED: {}", e))?;
    fs::rename(&tmp, path).map_err(|e| format!("RENAME_FAILED: {}", e))
}

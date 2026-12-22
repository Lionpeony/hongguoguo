//! 线程安全 JSON 存储底座（兼容现有 data.json 结构，原子写入）。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::UNIX_EPOCH;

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

fn parse_series_items(raw: &str) -> Option<Vec<Value>> {
    let parsed: Value = serde_json::from_str(raw).ok()?;
    match parsed {
        Value::Array(arr) => Some(arr),
        other => other.get("series").and_then(Value::as_array).cloned(),
    }
}

struct SeriesFileCache {
    stamp: (u64, u64),
    items: Arc<Vec<Value>>,
}

static SERIES_FILE_CACHE: OnceLock<Mutex<Option<SeriesFileCache>>> = OnceLock::new();

/// 读取并缓存 data.series.json 的剧集数组，按文件 mtime + 长度自动失效。
/// 该文件在账号同步后可达十几 MB，频繁 IPC（进度、列表、保存进度）不能每次重新解析。
pub fn load_series_items_cached(path: &Path) -> Arc<Vec<Value>> {
    let stamp = fs::metadata(path).ok().map(|meta| {
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        (modified, meta.len())
    });
    let cache = SERIES_FILE_CACHE.get_or_init(|| Mutex::new(None));
    if let Some(stamp) = stamp {
        if let Ok(guard) = cache.lock() {
            if let Some(entry) = guard.as_ref() {
                if entry.stamp == stamp {
                    return Arc::clone(&entry.items);
                }
            }
        }
    }
    let Some(items) = fs::read_to_string(path)
        .ok()
        .and_then(|raw| parse_series_items(&raw))
    else {
        return Arc::new(Vec::new());
    };
    let items = Arc::new(items);
    if let Some(stamp) = stamp {
        if let Ok(mut guard) = cache.lock() {
            *guard = Some(SeriesFileCache {
                stamp,
                items: Arc::clone(&items),
            });
        }
    }
    items
}

fn read_json_or_default(path: &Path) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn write_json_atomic(path: &Path, value: &Value) -> Result<(), String> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("CREATE_DIR_FAILED: {}", e))?;
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("json.{}.{}.tmp", std::process::id(), seq));
    let content = serde_json::to_string_pretty(value)
        .map_err(|e| format!("JSON_SERIALIZE_FAILED: {}", e))?;
    let write_res = (|| -> std::io::Result<()> {
        let mut f = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&tmp)?;
        f.write_all(content.as_bytes())?;
        let _ = f.sync_all();
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("WRITE_TMP_FAILED: {}", e));
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("RENAME_FAILED: {}", e));
    }
    Ok(())
}

//! 纯 Rust 异步并发下载队列底座（信号量限流 + .part 原子落盘 + 状态查询）。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use futures_util::StreamExt;
use serde::Serialize;
use tokio::io::AsyncWriteExt;
use tokio::sync::{RwLock, Semaphore};

#[derive(Debug, Clone, Serialize)]
pub struct DownloadTaskSnapshot {
    pub id: String,
    pub url: String,
    pub dest: String,
    pub status: String,
    pub downloaded: u64,
    pub total: u64,
    pub error: Option<String>,
}

struct TaskEntry {
    snapshot: DownloadTaskSnapshot,
    cancelled: Arc<AtomicBool>,
}

pub struct NativeDownloader {
    client: reqwest::Client,
    semaphore: Arc<Semaphore>,
    tasks: Arc<RwLock<HashMap<String, TaskEntry>>>,
}

impl NativeDownloader {
    pub fn new(client: reqwest::Client, max_concurrent: usize) -> Arc<Self> {
        Arc::new(Self {
            client,
            semaphore: Arc::new(Semaphore::new(max_concurrent.max(1))),
            tasks: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    pub async fn list(&self) -> Vec<DownloadTaskSnapshot> {
        self.tasks
            .read()
            .await
            .values()
            .map(|e| e.snapshot.clone())
            .collect()
    }

    #[allow(dead_code)]
    pub async fn enqueue(self: &Arc<Self>, id: String, url: String, dest: PathBuf) {
        let cancelled = Arc::new(AtomicBool::new(false));
        let entry = TaskEntry {
            snapshot: DownloadTaskSnapshot {
                id: id.clone(),
                url: url.clone(),
                dest: dest.to_string_lossy().to_string(),
                status: "queued".to_string(),
                downloaded: 0,
                total: 0,
                error: None,
            },
            cancelled: Arc::clone(&cancelled),
        };
        self.tasks.write().await.insert(id.clone(), entry);

        let dl = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let Ok(_permit) = dl.semaphore.acquire().await else {
                return;
            };
            if cancelled.load(Ordering::Relaxed) {
                dl.set_status(&id, "cancelled", None).await;
                return;
            }
            dl.set_status(&id, "downloading", None).await;
            if let Err(err) = dl.run_download(&id, &url, &dest, &cancelled).await {
                let status = if cancelled.load(Ordering::Relaxed) {
                    "cancelled"
                } else {
                    "failed"
                };
                dl.set_status(&id, status, Some(err)).await;
            } else {
                dl.set_status(&id, "completed", None).await;
            }
        });
    }

    #[allow(dead_code)]
    pub async fn cancel(&self, id: &str) -> bool {
        if let Some(entry) = self.tasks.read().await.get(id) {
            entry.cancelled.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }

    async fn set_status(&self, id: &str, status: &str, error: Option<String>) {
        if let Some(entry) = self.tasks.write().await.get_mut(id) {
            entry.snapshot.status = status.to_string();
            entry.snapshot.error = error;
        }
    }

    async fn run_download(
        &self,
        id: &str,
        url: &str,
        dest: &PathBuf,
        cancelled: &AtomicBool,
    ) -> Result<(), String> {
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("MKDIR_FAILED: {}", e))?;
        }
        let resp = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("REQUEST_FAILED: {}", e))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP_{}", resp.status().as_u16()));
        }
        let total = resp.content_length().unwrap_or(0);
        if let Some(entry) = self.tasks.write().await.get_mut(id) {
            entry.snapshot.total = total;
        }

        let part = dest.with_extension("part");
        let mut file = tokio::fs::File::create(&part)
            .await
            .map_err(|e| format!("CREATE_PART_FAILED: {}", e))?;
        let mut downloaded = 0u64;
        let mut stream = resp.bytes_stream();
        while let Some(item) = stream.next().await {
            if cancelled.load(Ordering::Relaxed) {
                let _ = tokio::fs::remove_file(&part).await;
                return Err("cancelled".to_string());
            }
            let bytes = item.map_err(|e| format!("STREAM_ERROR: {}", e))?;
            file.write_all(&bytes)
                .await
                .map_err(|e| format!("WRITE_ERROR: {}", e))?;
            downloaded += bytes.len() as u64;
            if let Some(entry) = self.tasks.write().await.get_mut(id) {
                entry.snapshot.downloaded = downloaded;
            }
        }
        file.flush()
            .await
            .map_err(|e| format!("FLUSH_ERROR: {}", e))?;
        drop(file);
        tokio::fs::rename(&part, dest)
            .await
            .map_err(|e| format!("RENAME_ERROR: {}", e))?;
        Ok(())
    }
}

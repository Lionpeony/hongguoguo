//! 跨平台应用路径解析（兼容 Electron 既有 userData / HG_USER_DATA 目录约定）。

use std::path::PathBuf;

pub const APP_NAME: &str = "hongguo-drama";

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub user_data: PathBuf,
    pub data_file: PathBuf,
    #[allow(dead_code)]
    pub playback_file: PathBuf,
    #[allow(dead_code)]
    pub downloads: PathBuf,
}

impl AppPaths {
    pub fn resolve() -> Self {
        let user_data = std::env::var_os("HG_USER_DATA")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(default_user_data_dir);
        let downloads = default_downloads_dir(&user_data);
        Self {
            data_file: user_data.join("data.json"),
            playback_file: user_data.join("data.playback.json"),
            user_data,
            downloads,
        }
    }
}

fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn default_user_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(appdata) = std::env::var_os("APPDATA").filter(|s| !s.is_empty()) {
            return PathBuf::from(appdata).join(APP_NAME);
        }
        home_dir().join("AppData").join("Roaming").join(APP_NAME)
    }
    #[cfg(target_os = "macos")]
    {
        home_dir()
            .join("Library")
            .join("Application Support")
            .join(APP_NAME)
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|s| !s.is_empty()) {
            return PathBuf::from(xdg).join(APP_NAME);
        }
        home_dir().join(".config").join(APP_NAME)
    }
}

fn default_downloads_dir(fallback: &PathBuf) -> PathBuf {
    let dir = home_dir().join("Downloads");
    if dir.exists() {
        dir
    } else {
        fallback.clone()
    }
}

//! 纯 Rust FFmpeg / FFprobe 状态探测命令。

use std::process::Command;

use serde_json::{json, Value};

fn probe_tool(program: &str) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.arg("-version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .map(|s| s.trim().to_string())
}

#[tauri::command]
pub async fn hg_native_get_ffmpeg_status() -> Value {
    tauri::async_runtime::spawn_blocking(|| {
        let ffmpeg_ver = probe_tool("ffmpeg");
        let ffprobe_ver = probe_tool("ffprobe");
        let ff_ok = ffmpeg_ver.is_some();
        let fp_ok = ffprobe_ver.is_some();
        json!({
            "success": true,
            "available": ff_ok && fp_ok,
            "ffmpeg": if ff_ok { "ffmpeg" } else { "" },
            "ffprobe": if fp_ok { "ffprobe" } else { "" },
            "version": ffmpeg_ver.unwrap_or_default(),
        })
    })
    .await
    .unwrap_or_else(|_| json!({ "success": true, "available": false, "ffmpeg": "", "ffprobe": "", "version": "" }))
}

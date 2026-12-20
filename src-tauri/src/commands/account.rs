//! 纯 Rust 红果账号会话存储与状态命令（基于 Windows 原生 DPAPI）。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::Emitter;

use crate::commands::core::NativeState;
use crate::dpapi;

const WEB_BASE: &str = "https://hongguoduanju.com";
static QR_LOGIN_TOKEN: Mutex<Option<String>> = Mutex::new(None);

fn session_file(user_data: &Path) -> PathBuf {
    user_data.join("account-session.bin")
}

#[allow(dead_code)]
pub fn save_session(user_data: &Path, session: &Value) -> Result<(), String> {
    if !dpapi::is_available() {
        return Err("当前平台暂不支持原生安全存储".to_string());
    }
    let plain = serde_json::to_vec(session).map_err(|e| e.to_string())?;
    let cipher = dpapi::protect(&plain)?;
    let target = session_file(user_data);
    let tmp = target.with_extension("bin.tmp");
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&tmp, &cipher).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn read_session(user_data: &Path) -> Result<Option<Value>, String> {
    let target = session_file(user_data);
    if !target.exists() {
        return Ok(None);
    }
    if !dpapi::is_available() {
        return Err("当前平台暂不支持原生安全存储".to_string());
    }
    let cipher = fs::read(&target).map_err(|e| e.to_string())?;
    let plain = dpapi::unprotect(&cipher)?;
    let val: Value = serde_json::from_slice(&plain).map_err(|_| "账号会话数据格式无效".to_string())?;
    let cookie = val
        .get("cookie")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if cookie.is_empty() {
        return Ok(None);
    }
    Ok(Some(val))
}

pub fn clear_session(user_data: &Path) -> Result<(), String> {
    let target = session_file(user_data);
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

fn public_account_view(session: &Value) -> Value {
    let profile = session.get("profile").and_then(Value::as_object);
    let id = profile
        .and_then(|p| p.get("id"))
        .and_then(|v| {
            v.as_str()
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    let nickname = profile
        .and_then(|p| p.get("nickname"))
        .and_then(Value::as_str)
        .unwrap_or("红果用户")
        .to_string();
    let avatar = profile
        .and_then(|p| p.get("avatar"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let auth_source = session
        .get("authSource")
        .and_then(Value::as_str)
        .unwrap_or("app")
        .to_string();
    json!({
        "id": id,
        "nickname": nickname,
        "avatar": avatar,
        "authSource": auth_source,
    })
}

#[tauri::command]
pub fn hg_native_get_account_status(state: tauri::State<'_, NativeState>) -> Value {
    match read_session(&state.paths.user_data) {
        Ok(Some(session)) => json!({
            "success": true,
            "signedIn": true,
            "account": public_account_view(&session),
            "status": "signed-in",
        }),
        Ok(None) => json!({
            "success": true,
            "signedIn": false,
            "account": Value::Null,
            "status": "signed-out",
        }),
        Err(err) => json!({
            "success": true,
            "signedIn": false,
            "account": Value::Null,
            "status": "signed-out",
            "storageWarning": format!("本地凭据无法读取（{}），请重新扫码登录", err),
        }),
    }
}

#[tauri::command]
pub fn hg_native_logout_account(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    if let Err(err) = clear_session(&state.paths.user_data) {
        return json!({ "success": false, "error": err });
    }
    let payload = json!({
        "success": true,
        "signedIn": false,
        "account": Value::Null,
        "status": "signed-out",
    });
    let _ = app.emit("account-updated", payload.clone());
    payload
}

#[tauri::command]
pub fn hg_native_account_host_status(state: tauri::State<'_, NativeState>) -> Value {
    let signed_in = matches!(read_session(&state.paths.user_data), Ok(Some(_)));
    json!({
        "success": true,
        "available": false,
        "signedIn": signed_in,
        "status": if signed_in { "signed-in" } else { "idle" },
    })
}

#[tauri::command]
pub fn hg_native_account_host_logout(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
) -> Value {
    hg_native_logout_account(app, state)
}

fn emit_account_play_navigate(app: &tauri::AppHandle, payload: Option<Value>, default_resume: bool) -> Value {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return json!({ "success": false, "error": "播放参数无效" });
    };
    let series_id = obj
        .get("seriesId")
        .or_else(|| obj.get("series_id"))
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    if series_id.is_empty() {
        return json!({ "success": false, "error": "剧集 ID 无效" });
    }
    let vid_index = obj
        .get("vidIndex")
        .or_else(|| obj.get("vid_index"))
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f as u64)))
        .unwrap_or(1);
    let resume = obj
        .get("resume")
        .and_then(Value::as_bool)
        .unwrap_or(default_resume);
    let start_time = obj
        .get("startTime")
        .and_then(Value::as_f64)
        .filter(|f| f.is_finite() && *f > 0.0)
        .unwrap_or(0.0);
    let _ = app.emit(
        "navigate",
        json!({
            "page": "player",
            "payload": {
                "seriesId": series_id,
                "vidIndex": vid_index,
                "resume": resume,
                "startTime": start_time,
            }
        }),
    );
    json!({ "success": true })
}

#[tauri::command]
pub fn hg_native_play_account_favorite(
    app: tauri::AppHandle,
    payload: Option<Value>,
) -> Value {
    emit_account_play_navigate(&app, payload, false)
}

#[tauri::command]
pub fn hg_native_play_account_history(
    app: tauri::AppHandle,
    payload: Option<Value>,
) -> Value {
    emit_account_play_navigate(&app, payload, true)
}

#[tauri::command]
pub async fn hg_native_publish_account_interaction(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "发布内容无效" }));
    };
    let text = obj.get("text").and_then(Value::as_str).unwrap_or("").trim();
    if text.is_empty() {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "请输入评论或弹幕内容" }));
    }
    let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("comments");
    let api_path = if matches!(kind, "replies" | "danmaku-replies") {
        "/novel/commentapi/reply/add/v1/"
    } else {
        "/novel/commentapi/comment/add/v1/"
    };
    match hg_state
        .account_client
        .signed_request(&state.paths.user_data, api_path, &[], payload.as_ref())
        .await
    {
        Ok(resp) => Ok(json!({ "success": true, "data": resp })),
        Err(err_json) => Ok(err_json),
    }
}

#[tauri::command]
pub async fn hg_native_like_account_interaction(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "点赞参数无效" }));
    };
    let comment_id = obj.get("commentId").and_then(Value::as_str).unwrap_or("").trim();
    if comment_id.is_empty() {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "缺少评论 ID" }));
    }
    match hg_state
        .account_client
        .signed_request(
            &state.paths.user_data,
            "/novel/commentapi/comment/do_action/v1/",
            &[],
            payload.as_ref(),
        )
        .await
    {
        Ok(resp) => Ok(json!({ "success": true, "data": resp })),
        Err(err_json) => Ok(err_json),
    }
}

#[tauri::command]
pub async fn hg_native_delete_account_interaction(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "删除内容无效" }));
    };
    let comment_id = obj.get("commentId").and_then(Value::as_str).unwrap_or("").trim();
    if comment_id.is_empty() {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "缺少评论 ID" }));
    }
    match hg_state
        .account_client
        .signed_request(
            &state.paths.user_data,
            "/novel/commentapi/comment/del/v1/",
            &[],
            payload.as_ref(),
        )
        .await
    {
        Ok(resp) => Ok(json!({ "success": true, "data": resp })),
        Err(err_json) => Ok(err_json),
    }
}

#[tauri::command]
pub async fn hg_native_publish_social(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    hg_native_publish_account_interaction(state, hg_state, payload).await
}

#[tauri::command]
pub async fn hg_native_delete_social_comment(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    hg_native_delete_account_interaction(state, hg_state, payload).await
}

#[tauri::command]
pub async fn hg_native_delete_social_comment_status(
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let Some(obj) = payload.as_ref().and_then(Value::as_object) else {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "删除状态无效" }));
    };
    let comment_id = obj.get("commentId").and_then(Value::as_str).unwrap_or("").trim();
    if comment_id.is_empty() {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "删除状态无效" }));
    }
    let signed_in = matches!(read_session(&state.paths.user_data), Ok(Some(_)));
    if !signed_in {
        return Ok(json!({ "success": false, "code": "ACCOUNT_REQUIRED", "error": "请先在「红果账号」页登录" }));
    }
    Ok(json!({
        "success": true,
        "commentId": comment_id,
        "canDelete": true,
    }))
}

async fn account_get_json(
    state: &NativeState,
    hg_state: &crate::commands::hongguo::HongguoState,
    api_path: &str,
    extra_query: &[(&str, &str)],
) -> Value {
    match hg_state
        .account_client
        .signed_request(&state.paths.user_data, api_path, extra_query, None)
        .await
    {
        Ok(resp) => json!({ "success": true, "data": resp }),
        Err(err_json) => err_json,
    }
}

#[tauri::command]
pub async fn hg_native_get_account_history(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
) -> Result<Value, String> {
    Ok(account_get_json(&state, &hg_state, "/reading/bookapi/read_history/list/v1/", &[("count", "50")]).await)
}

#[tauri::command]
pub async fn hg_native_get_account_favorites(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
) -> Result<Value, String> {
    Ok(account_get_json(&state, &hg_state, "/reading/bookapi/bookshelf/video/list/v1/", &[("count", "50")]).await)
}

#[tauri::command]
pub async fn hg_native_get_account_likes(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
) -> Result<Value, String> {
    Ok(account_get_json(&state, &hg_state, "/reading/ugc/action/mget/v", &[]).await)
}

#[tauri::command]
pub async fn hg_native_get_account_reservations(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
) -> Result<Value, String> {
    Ok(account_get_json(&state, &hg_state, "/reading/user/subscribe/list/v1/", &[("count", "50")]).await)
}

#[tauri::command]
pub async fn hg_native_get_account_message_unread(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
) -> Result<Value, String> {
    Ok(account_get_json(&state, &hg_state, "/reading/msgapi/getnewmsggroupcount/v", &[]).await)
}

#[tauri::command]
pub async fn hg_native_get_account_messages(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
) -> Result<Value, String> {
    Ok(account_get_json(&state, &hg_state, "/reading/msgapi/get_ugc_message/v", &[("count", "30")]).await)
}

#[tauri::command]
pub async fn hg_native_get_creator_profile(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    user_id: Option<String>,
) -> Result<Value, String> {
    let uid = user_id.unwrap_or_default();
    if uid.trim().is_empty() {
        return Ok(json!({ "success": false, "error": "缺少创作者 ID" }));
    }
    Ok(account_get_json(&state, &hg_state, "/reading/user/profile/get/v", &[("user_id", uid.trim())]).await)
}

#[tauri::command]
pub async fn hg_native_get_creator_works(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    user_id: Option<String>,
) -> Result<Value, String> {
    let uid = user_id.unwrap_or_default();
    if uid.trim().is_empty() {
        return Ok(json!({ "success": false, "error": "缺少创作者 ID" }));
    }
    Ok(account_get_json(&state, &hg_state, "/novel/commentapi/user/profile/v1/", &[("user_id", uid.trim())]).await)
}

async fn account_post_json(
    state: &NativeState,
    hg_state: &crate::commands::hongguo::HongguoState,
    api_path: &str,
    payload: Option<&Value>,
) -> Value {
    match hg_state
        .account_client
        .signed_request(&state.paths.user_data, api_path, &[], payload)
        .await
    {
        Ok(resp) => json!({ "success": true, "data": resp }),
        Err(err_json) => err_json,
    }
}

#[tauri::command]
pub async fn hg_native_set_account_favorite(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/bookapi/bookshelf/video/update/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_move_account_favorite(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/distribution/bookshelf_folder/item/update/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_create_account_folder(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/distribution/bookshelf_folder/update/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_rename_account_folder(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/distribution/bookshelf_folder/update/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_delete_account_folders(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/distribution/bookshelf_folder/update/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_set_series_like(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/novel/articleapi/do_action/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_upload_account_progress(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/bookapi/read_progress/upload/v1/", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_set_series_reservation(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/bookapi/search/uncover_subscribe/v", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_delete_account_reservations(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/reading/user/subscribe/delete/v", payload.as_ref()).await)
}

#[tauri::command]
pub async fn hg_native_set_follow_creator(
    state: tauri::State<'_, NativeState>,
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    Ok(account_post_json(&state, &hg_state, "/novel/commentapi/comment/do_action/v1/", payload.as_ref()).await)
}

fn extract_cookies_from_headers(headers: &reqwest::header::HeaderMap) -> String {
    let mut parts: Vec<String> = Vec::new();
    for val in headers.get_all(reqwest::header::SET_COOKIE).iter() {
        if let Ok(s) = val.to_str() {
            if let Some(pair) = s.split(';').next() {
                let trimmed = pair.trim();
                if !trimmed.is_empty() && trimmed.contains('=') {
                    parts.push(trimmed.to_string());
                }
            }
        }
    }
    parts.join("; ")
}

#[tauri::command]
pub async fn hg_native_start_account_login() -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("{}/passport/web/get_qrcode/?next={}/", WEB_BASE, WEB_BASE);
    let resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(err) => return Ok(json!({ "success": false, "error": format!("获取二维码失败：{}", err) })),
    };
    let payload: Value = match resp.json().await {
        Ok(v) => v,
        Err(err) => return Ok(json!({ "success": false, "error": format!("解析二维码响应失败：{}", err) })),
    };
    let data = payload.get("data").unwrap_or(&payload);
    let token = data
        .get("token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let qrcode = data
        .get("qrcode")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if token.is_empty() || qrcode.is_empty() {
        return Ok(json!({ "success": false, "error": "服务端未返回有效登录二维码" }));
    }
    if let Ok(mut guard) = QR_LOGIN_TOKEN.lock() {
        *guard = Some(token.clone());
    }
    Ok(json!({
        "success": true,
        "status": "pending",
        "token": token,
        "qrcode": qrcode,
        "expiresIn": data.get("expires_in").and_then(Value::as_u64).unwrap_or(180),
    }))
}

#[tauri::command]
pub async fn hg_native_poll_account_login(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    token: Option<String>,
) -> Result<Value, String> {
    let tok = token
        .filter(|s| !s.trim().is_empty())
        .or_else(|| QR_LOGIN_TOKEN.lock().ok().and_then(|g| g.clone()))
        .unwrap_or_default();
    if tok.is_empty() {
        return Ok(json!({ "success": true, "status": "cancelled" }));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!(
        "{}/passport/web/check_qrconnect/?next={}/&token={}",
        WEB_BASE, WEB_BASE, tok
    );
    let resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(err) => return Ok(json!({ "success": false, "status": "pending", "error": err.to_string() })),
    };
    let cookie_hdr = extract_cookies_from_headers(resp.headers());
    let payload: Value = match resp.json().await {
        Ok(v) => v,
        Err(_) => return Ok(json!({ "success": true, "status": "pending" })),
    };
    let data = payload.get("data").unwrap_or(&payload);
    let raw_status = data
        .get("status")
        .and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_i64().map(|n| n.to_string())))
        .unwrap_or_default();
    let status = match raw_status.as_str() {
        "confirmed" | "3" => "signed-in",
        "expired" | "5" => "expired",
        "scanned" | "2" => "scanned",
        _ => "pending",
    };
    if status == "signed-in" && !cookie_hdr.is_empty() {
        let session = json!({
            "cookie": cookie_hdr,
            "authSource": "qr",
            "profile": {
                "id": "",
                "nickname": "红果用户",
            },
        });
        if let Err(err) = save_session(&state.paths.user_data, &session) {
            return Ok(json!({ "success": false, "status": "error", "error": err }));
        }
        if let Ok(mut guard) = QR_LOGIN_TOKEN.lock() {
            *guard = None;
        }
        let view = json!({
            "success": true,
            "signedIn": true,
            "status": "signed-in",
            "account": public_account_view(&session),
        });
        let _ = app.emit("account-updated", view.clone());
        return Ok(view);
    }
    Ok(json!({
        "success": true,
        "status": status,
        "signedIn": false,
    }))
}

#[tauri::command]
pub fn hg_native_cancel_account_login() -> Value {
    if let Ok(mut guard) = QR_LOGIN_TOKEN.lock() {
        *guard = None;
    }
    json!({ "success": true, "status": "cancelled" })
}

#[tauri::command]
pub async fn hg_native_account_host_qr_start() -> Result<Value, String> {
    hg_native_start_account_login().await
}

#[tauri::command]
pub async fn hg_native_account_host_qr_poll(
    app: tauri::AppHandle,
    state: tauri::State<'_, NativeState>,
    token: Option<String>,
) -> Result<Value, String> {
    hg_native_poll_account_login(app, state, token).await
}

#[tauri::command]
pub fn hg_native_account_host_qr_cancel() -> Value {
    hg_native_cancel_account_login()
}

#[tauri::command]
pub fn hg_native_open_account_web_login() -> Value {
    crate::commands::core::hg_native_open_external_url(format!("{}/", WEB_BASE))
}

#[tauri::command]
pub fn hg_native_account_host_qr_commit(state: tauri::State<'_, NativeState>) -> Value {
    match read_session(&state.paths.user_data) {
        Ok(Some(session)) => json!({
            "success": true,
            "signedIn": true,
            "status": "signed-in",
            "account": public_account_view(&session),
        }),
        _ => json!({
            "success": false,
            "code": "ACCOUNT_REQUIRED",
            "error": "尚未完成扫码确认",
        }),
    }
}

#[tauri::command]
pub async fn hg_native_send_account_sms_code(
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let phone = payload
        .as_ref()
        .and_then(|p| p.get("mobile").or_else(|| p.get("phone")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if phone.is_empty() || !phone.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "请输入有效的手机号" }));
    }
    match hg_state
        .account_client
        .signed_request(
            &state.paths.user_data,
            "/passport/mobile/send_code/v1/",
            &[],
            payload.as_ref(),
        )
        .await
    {
        Ok(resp) => Ok(json!({ "success": true, "data": resp })),
        Err(_) => Ok(json!({
            "success": false,
            "code": "SMS_LOGIN_REQUIRES_HOST",
            "error": "当前纯 Rust 短信登录需验证码风控，请优先使用扫码登录",
        })),
    }
}

#[tauri::command]
pub async fn hg_native_login_account_sms(
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let code = payload
        .as_ref()
        .and_then(|p| p.get("code"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if code.is_empty() {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "请输入短信验证码" }));
    }
    match hg_state
        .account_client
        .signed_request(
            &state.paths.user_data,
            "/passport/mobile/sms_login/",
            &[],
            payload.as_ref(),
        )
        .await
    {
        Ok(resp) => Ok(json!({ "success": true, "data": resp })),
        Err(_) => Ok(json!({
            "success": false,
            "code": "SMS_LOGIN_REQUIRES_HOST",
            "error": "当前纯 Rust 短信登录需验证码风控，请优先使用扫码登录",
        })),
    }
}

#[tauri::command]
pub async fn hg_native_verify_account_sms_mfa(
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let code = payload
        .as_ref()
        .and_then(|p| p.get("code"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if code.is_empty() {
        return Ok(json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "请输入二次验证码" }));
    }
    match hg_state
        .account_client
        .signed_request(
            &state.paths.user_data,
            "/passport/auth/validate_mobile_login/",
            &[],
            payload.as_ref(),
        )
        .await
    {
        Ok(resp) => Ok(json!({ "success": true, "data": resp })),
        Err(_) => Ok(json!({
            "success": false,
            "code": "SMS_MFA_REQUIRES_HOST",
            "error": "二次验证未完成，请优先使用扫码登录",
        })),
    }
}

#[tauri::command]
pub fn hg_native_cancel_account_sms_login() -> Value {
    json!({ "success": true, "status": "cancelled" })
}

#[tauri::command]
pub async fn hg_native_account_host_send_code(
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    hg_native_send_account_sms_code(hg_state, state, payload).await
}

#[tauri::command]
pub async fn hg_native_account_host_login(
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    hg_native_login_account_sms(hg_state, state, payload).await
}

#[tauri::command]
pub async fn hg_native_account_host_continue(
    hg_state: tauri::State<'_, crate::commands::hongguo::HongguoState>,
    state: tauri::State<'_, NativeState>,
    payload: Option<Value>,
) -> Result<Value, String> {
    hg_native_verify_account_sms_mfa(hg_state, state, payload).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_view_strips_cookie_and_token() {
        let s = json!({
            "cookie": "secret=123",
            "token": "tok_abc",
            "authSource": "qr",
            "profile": { "id": "42", "nickname": "测试用户" },
        });
        let view = public_account_view(&s);
        assert_eq!(view["id"], "42");
        assert_eq!(view["nickname"], "测试用户");
        assert_eq!(view["authSource"], "qr");
        assert!(view.get("cookie").is_none());
        assert!(view.get("token").is_none());
    }
}

//! 纯 Rust 红果账号会话、登录与官方扩展能力命令（对齐 account-session.js、
//! account-controller.js、phone-login.js 与 account-web-login.js）。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri::Url;

use crate::commands::core::NativeState;
use crate::commands::hongguo::HongguoState;
use crate::dpapi;
use crate::hongguo::account_client::{
    account_json, build_delete_comment_payload, build_delete_folders_payload, build_follow_user_payload,
    build_passport_request_envelope, build_publish_payload, build_rename_folder_payload,
    build_series_like_payload, checked_passport_response, clean_cover, clean_text,
    delete_receipt_from_response,
    default_login_regions, favorite_update_payload, finish_web_redirect,
    folder_detail_payload, folder_move_payload, folder_remove_payload, http_request, is_retryable_account_error,
    merge_favorites, normalize_passport_user_id, now_ms, parse_bookshelf_folder_item, parse_bookshelf_folders,
    parse_creator_profile, parse_creator_works, parse_favorites, parse_history, parse_json_response,
    parse_likes_page, parse_login_regions, parse_message_unread, parse_messages_page, parse_passport_profile,
    parse_qr, parse_reservations_page, parse_upsms_challenge, pick_field,
    publish_receipt_from_response,
    random_uuid_v4, response_data, response_data_allowing_empty, safe_message, safe_message_str,
    valid_numeric_id, value_text, AccountError, AccountJsonOptions, AResult, Credentials, CookieJar, Identity, Profile, RegionRow,
    UpsmsChallenge, ACCOUNT_INFO_PATH, LQ_HOST, PASSPORT_HOSTS, REGIONS_SETTINGS_URL, SEND_CODE_PATH,
    SMS_LOGIN_PATH, UPSMS_VERIFY_PATH, WEB_BASE,
};
use crate::hongguo::http::build_web_client;

const SESSION_FILE_NAME: &str = "account-session.bin";
const WEB_LOGIN_LABEL: &str = "account-login";
const WEB_LOGIN_URL: &str = "https://hongguoduanju.com/";

fn kv(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
        .collect()
}

fn text_of(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

fn obj_of(value: Option<&Value>) -> Map<String, Value> {
    value.and_then(Value::as_object).cloned().unwrap_or_default()
}

fn err_failure(error: AccountError) -> Value {
    json!({
        "success": false,
        "error": safe_message(&error, "账号操作失败，请稍后重试"),
    })
}

// ===== DPAPI 会话存储 =====

fn session_file(user_data: &Path) -> PathBuf {
    user_data.join(SESSION_FILE_NAME)
}

fn save_session_json(file_path: &Path, value: &Value) -> Result<(), String> {
    if !dpapi::is_available() {
        return Err("系统安全存储不可用，本次登录只保留到应用退出".to_string());
    }
    let plain = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    let cipher = dpapi::protect(&plain)?;
    let parent = file_path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = file_path.with_extension(format!("bin.{}.tmp", random_uuid_v4().replace('-', "")[..8].to_string()));
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        f.write_all(&cipher).map_err(|e| e.to_string())?;
        let _ = f.sync_all();
    }
    if let Err(err) = std::fs::rename(&tmp, file_path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    Ok(())
}

fn save_session_file(file_path: &Path, credentials: &Credentials, profile: Option<&Profile>) -> Result<(), String> {
    let mut value = credentials.to_json();
    if let (Some(obj), Some(profile)) = (value.as_object_mut(), profile) {
        obj.insert(
            "profile".into(),
            json!({ "id": profile.id, "nickname": profile.nickname }),
        );
    }
    save_session_json(file_path, &value)
}

fn load_session_file(file_path: &Path) -> Result<Option<Credentials>, String> {
    if !file_path.exists() {
        return Ok(None);
    }
    if !dpapi::is_available() {
        return Err("系统安全存储不可用，无法读取上次登录".to_string());
    }
    let cipher = std::fs::read(file_path).map_err(|_| {
        "上次登录凭据无法读取（可能来自旧版客户端或已损坏），请重新扫码登录".to_string()
    })?;
    let plain = dpapi::unprotect(&cipher).map_err(|_| {
        "上次登录凭据无法读取（可能来自旧版客户端或已损坏），请重新扫码登录".to_string()
    })?;
    let value: Value = serde_json::from_slice(&plain).map_err(|_| "登录态文件无效，请重新扫码".to_string())?;
    let Some(credentials) = Credentials::from_json(&value) else {
        return Err("登录态文件无效，请重新扫码".to_string());
    };
    Ok(Some(credentials))
}

fn clear_session_file(file_path: &Path) -> Result<(), String> {
    match std::fs::remove_file(file_path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

// ===== 校验辅助 =====

async fn resolve_identity_for(client: &reqwest::Client, creds: &Credentials, timeout_message: &str) -> AResult<Identity> {
    if let Some(identity) = creds.identity_if_complete() {
        return Ok(identity);
    }
    match tokio::time::timeout(
        Duration::from_millis(10_000),
        crate::hongguo::account_client::registered_playback_device(client),
    )
    .await
    {
        Err(_) => Err(AccountError::new(timeout_message)),
        Ok(result) => result,
    }
}

async fn web_verify_profile(client: &reqwest::Client, creds: &Credentials) -> AResult<Profile> {
    let mut jar = CookieJar::new(&creds.cookie);
    let payload = crate::hongguo::account_client::web_json(
        client,
        "/passport/account/info/v2/",
        &[],
        &mut jar,
        &format!("{}/", WEB_BASE),
    )
    .await?;
    parse_passport_profile(&payload)
}

async fn verify_app_session_with(
    client: &reqwest::Client,
    creds: &Credentials,
    identity: &Identity,
) -> AResult<Profile> {
    let mut jar = CookieJar::new(&creds.cookie);
    let token = creds.token.clone();
    let mut last_error: Option<AccountError> = None;
    for (index, host) in PASSPORT_HOSTS.iter().enumerate() {
        let envelope = build_passport_request_envelope(
            ACCOUNT_INFO_PATH,
            None,
            None,
            identity,
            host,
            &mut jar,
            &token,
            now_ms(),
        );
        let envelope = match envelope {
            Ok(e) => e,
            Err(err) => {
                let retry = index + 1 < PASSPORT_HOSTS.len() && is_retryable_account_error(&err);
                last_error = Some(err);
                if retry {
                    continue;
                }
                break;
            }
        };
        let outcome = match http_request(
            client,
            envelope.method,
            &envelope.url,
            &envelope.headers,
            envelope.body,
            12_000,
        )
        .await
        {
            Ok(o) => o,
            Err(err) => {
                let retry = index + 1 < PASSPORT_HOSTS.len() && is_retryable_account_error(&err);
                last_error = Some(err);
                if retry {
                    continue;
                }
                break;
            }
        };
        let parsed = (|| -> AResult<Profile> {
            let payload = parse_json_response(&outcome, "红果账号态核验失败")?;
            checked_passport_response(&payload, "profile")?;
            parse_passport_profile(&payload)
        })();
        match parsed {
            Ok(profile) => return Ok(profile),
            Err(err) => {
                let retry = index + 1 < PASSPORT_HOSTS.len() && is_retryable_account_error(&err);
                last_error = Some(err);
                if !retry {
                    break;
                }
            }
        }
    }
    Err(last_error.unwrap_or_else(|| AccountError::new("红果账号态核验失败")))
}

async fn verify_credentials(client: &reqwest::Client, creds: &Credentials, timeout_message: &str) -> AResult<Profile> {
    if creds.auth_source == "sms" {
        let identity = resolve_identity_for(client, creds, timeout_message).await?;
        return verify_app_session_with(client, creds, &identity).await;
    }
    match web_verify_profile(client, creds).await {
        Ok(profile) => Ok(profile),
        Err(err) => {
            if !creds.token.is_empty() {
                let identity = resolve_identity_for(client, creds, timeout_message).await?;
                verify_app_session_with(client, creds, &identity).await
            } else {
                Err(err)
            }
        }
    }
}

fn matches_expired_message(message: &str) -> bool {
    if message.contains("会话过期")
        || message.contains("会话已过期")
        || message.contains("登录态未通过")
        || message.contains("账号编号无效")
    {
        return true;
    }
    let lower = message.to_ascii_lowercase();
    let mut idx = 0;
    while let Some(pos) = lower[idx..].find("http") {
        let mut k = idx + pos + 4;
        let bytes = lower.as_bytes();
        while k < bytes.len() && bytes[k].is_ascii_whitespace() {
            k += 1;
        }
        if lower[k..].starts_with("401") || lower[k..].starts_with("403") {
            return true;
        }
        idx = k.max(idx + pos + 4);
    }
    false
}

// ===== 服务状态 =====

struct QrLogin {
    id: String,
    token: String,
    jar: CookieJar,
    expires_at: u64,
}

struct SmsSession {
    jar: CookieJar,
    token: String,
    identity: Identity,
    env: Vec<(String, String)>,
    host: String,
    mobile_formatted: String,
    code: String,
    challenge: Option<UpsmsChallenge>,
    verifying: bool,
}

pub struct AccountService {
    client: reqwest::Client,
    file_path: PathBuf,
    _data_file: PathBuf,
    credentials: Option<Credentials>,
    profile: Option<Profile>,
    history: Vec<Value>,
    history_loaded: bool,
    restored: bool,
    restore_error: Option<String>,
    generation: u64,
    login: Option<QrLogin>,
    login_generation: u64,
    sms_session: Option<SmsSession>,
    sms_next_send_at: u64,
    sms_regions: Vec<RegionRow>,
    sms_regions_fetched_at: u64,
}

pub struct AccountState {
    pub service: Arc<tokio::sync::Mutex<AccountService>>,
    pub resume_positions: std::sync::Mutex<HashMap<String, Value>>,
    pub social_attempts: Arc<std::sync::Mutex<HashMap<String, Value>>>,
    pub delete_journal: Arc<std::sync::Mutex<HashMap<String, Value>>>,
}

impl AccountState {
    pub fn open(user_data: &Path, data_file: PathBuf) -> Self {
        let client = build_web_client().unwrap_or_else(|err| {
            eprintln!("[Account] build_web_client failed, using timeout fallback: {}", err);
            reqwest::Client::builder()
                .no_proxy()
                .connect_timeout(std::time::Duration::from_secs(8))
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .expect("fallback reqwest client build failed")
        });
        let service = AccountService {
            client,
            file_path: session_file(user_data),
            _data_file: data_file,
            credentials: None,
            profile: None,
            history: Vec::new(),
            history_loaded: false,
            restored: false,
            restore_error: None,
            generation: 0,
            login: None,
            login_generation: 0,
            sms_session: None,
            sms_next_send_at: 0,
            sms_regions: default_login_regions(),
            sms_regions_fetched_at: 0,
        };
        Self {
            service: Arc::new(tokio::sync::Mutex::new(service)),
            resume_positions: std::sync::Mutex::new(HashMap::new()),
            social_attempts: Arc::new(std::sync::Mutex::new(HashMap::new())),
            delete_journal: Arc::new(std::sync::Mutex::new(HashMap::new())),
        }
    }

    pub fn take_resume_position(&self, series_id: &str) -> Option<Value> {
        self.resume_positions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(series_id)
    }

    fn put_resume_position(&self, series_id: &str, value: Value) {
        self.resume_positions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(series_id.to_string(), value);
    }

    fn remove_resume_position(&self, series_id: &str) {
        self.resume_positions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(series_id);
    }
}

impl AccountService {
    fn public_account(&self, extra: Value) -> Value {
        let mut map = Map::new();
        map.insert("success".into(), json!(true));
        map.insert("signedIn".into(), json!(self.profile.is_some()));
        map.insert(
            "account".into(),
            match &self.profile {
                Some(p) => json!({ "id": p.id, "nickname": p.nickname }),
                None => Value::Null,
            },
        );
        if let Value::Object(extra_map) = extra {
            for (k, v) in extra_map {
                map.insert(k, v);
            }
        }
        Value::Object(map)
    }

    async fn resolve_identity(&self, creds: &Credentials) -> AResult<Identity> {
        resolve_identity_for(&self.client, creds, "账号设备初始化超时，请重试").await
    }

    async fn request_account_json(
        &self,
        creds: &Credentials,
        api_path: &str,
        params: &[(String, String)],
        opts: &AccountJsonOptions<'_>,
    ) -> AResult<Value> {
        let identity = self.resolve_identity(creds).await?;
        account_json(&self.client, creds, &identity, api_path, params, opts).await
    }

    async fn account_json_value(
        &self,
        creds: &Credentials,
        api_path: &str,
        params: &[(String, String)],
        body: Option<&Value>,
        extra: AccountJsonOptions<'_>,
    ) -> AResult<Value> {
        let body_text = body.map(|b| serde_json::to_string(b).unwrap_or_else(|_| b.to_string()));
        let mut opts = extra;
        opts.body = body_text.as_deref();
        self.request_account_json(creds, api_path, params, &opts).await
    }

    fn signed_in_creds(&self) -> Option<(Credentials, Profile)> {
        match (&self.credentials, &self.profile) {
            (Some(c), Some(p)) => Some((c.clone(), p.clone())),
            _ => None,
        }
    }

    async fn ensure_restored(&mut self, app: &AppHandle) -> Value {
        if self.restored {
            if self.profile.is_none() {
                if let Some(err) = &self.restore_error {
                    return json!({
                        "success": true,
                        "signedIn": false,
                        "account": null,
                        "error": err,
                    });
                }
            }
            return self.public_account(json!({}));
        }
        match load_session_file(&self.file_path) {
            Err(msg) => {
                self.restored = true;
                let message = safe_message_str(&msg, "上次登录暂时无法恢复");
                self.restore_error = Some(message.clone());
                json!({ "success": true, "signedIn": false, "account": null, "error": message })
            }
            Ok(None) => {
                self.restored = true;
                self.public_account(json!({}))
            }
            Ok(Some(saved)) => {
                if let Some(cached_profile) = saved.profile.clone() {
                    self.credentials = Some(saved.clone());
                    self.profile = Some(cached_profile);
                    self.restored = true;
                    let token_gen = self.generation;
                    // 不能在此处取得 Arc<Mutex<Self>>（已在锁内），改用独立后台任务经全局状态触发。
                    schedule_background_verify(app.clone(), saved, token_gen);
                    self.public_account(json!({}))
                } else {
                    let client = self.client.clone();
                    let creds = saved.clone();
                    let result = match tokio::time::timeout(Duration::from_millis(12_000), async move {
                        verify_credentials(&client, &creds, "账号设备初始化超时，请重试").await
                    })
                    .await
                    {
                        Err(_) => Err(AccountError::new("登录态验证超时，请稍后重试")),
                        Ok(r) => r,
                    };
                    self.restored = true;
                    match result {
                        Ok(profile) => {
                            let mut creds = saved;
                            creds.profile = Some(profile.clone());
                            self.credentials = Some(creds.clone());
                            self.profile = Some(profile.clone());
                            let _ = save_session_file(&self.file_path, &creds, Some(&profile));
                            self.public_account(json!({}))
                        }
                        Err(err) => {
                            let message = safe_message(&err, "上次登录暂时无法恢复");
                            self.restore_error = Some(message.clone());
                            json!({ "success": true, "signedIn": false, "account": null, "error": message })
                        }
                    }
                }
            }
        }
    }

    async fn status(&mut self, app: &AppHandle) -> Value {
        let restored = self.ensure_restored(app).await;
        if restored.get("signedIn").and_then(Value::as_bool) == Some(true) {
            self.public_account(json!({}))
        } else {
            restored
        }
    }

    async fn complete_web_login(&mut self, cookie: &str) -> AResult<Value> {
        let trimmed = cookie.trim();
        if trimmed.is_empty()
            || cookie.chars().count() > 32768
            || cookie.contains('\r')
            || cookie.contains('\n')
            || cookie.contains('\0')
        {
            return Err(AccountError::new("登录态无效，请重新登录"));
        }
        let attempt = self.login_generation + 1;
        self.login_generation = attempt;
        self.login = None;
        let token_gen = self.generation;
        let creds_probe = Credentials {
            cookie: cookie.to_string(),
            ..Default::default()
        };
        let client = self.client.clone();
        let next_profile = match tokio::time::timeout(Duration::from_millis(15_000), async move {
            verify_credentials(&client, &creds_probe, "账号设备初始化超时，请重试").await
        })
        .await
        {
            Err(_) => return Err(AccountError::new("账号资料验证超时，请重试")),
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return Err(e),
        };
        if attempt != self.login_generation || token_gen != self.generation {
            return Ok(json!({ "success": true, "status": "cancelled" }));
        }
        let next_credentials = Credentials {
            cookie: cookie.to_string(),
            profile: Some(next_profile.clone()),
            ..Default::default()
        };
        let mut storage_warning = String::new();
        if let Err(err) = save_session_file(&self.file_path, &next_credentials, Some(&next_profile)) {
            storage_warning = safe_message_str(&err, "账号操作失败，请稍后重试");
        }
        self.credentials = Some(next_credentials);
        self.profile = Some(next_profile);
        self.history.clear();
        self.history_loaded = false;
        self.restore_error = None;
        self.generation += 1;
        self.restored = true;
        Ok(self.public_account(json!({ "status": "signed-in", "storageWarning": storage_warning })))
    }

    async fn start_login(&mut self) -> AResult<Value> {
        let attempt = self.login_generation + 1;
        self.login_generation = attempt;
        self.login = None;
        let mut jar = CookieJar::default();
        let next_param = format!("{}/", WEB_BASE);
        let payload = crate::hongguo::account_client::web_json(
            &self.client,
            "/passport/web/get_qrcode/",
            &[("next".into(), next_param.clone())],
            &mut jar,
            &next_param,
        )
        .await?;
        if attempt != self.login_generation {
            return Err(AccountError::new("扫码已取消，请重新获取二维码"));
        }
        let qr = parse_qr(&payload)?;
        let expires_in = qr.get("expiresIn").and_then(Value::as_i64).unwrap_or(180);
        let id = random_uuid_v4();
        let token = qr.get("token").and_then(Value::as_str).unwrap_or("").to_string();
        self.login = Some(QrLogin {
            id: id.clone(),
            token,
            jar,
            expires_at: now_ms() + (expires_in.max(0) as u64) * 1000,
        });
        Ok(json!({
            "success": true,
            "loginId": id,
            "image": qr.get("image").cloned().unwrap_or(Value::Null),
            "expiresIn": expires_in,
        }))
    }

    async fn poll_login(&mut self, login_id: &str) -> AResult<Value> {
        let Some(mut current) = self.login.take() else {
            return Err(AccountError::new("扫码会话已失效，请重新获取二维码"));
        };
        if current.id != login_id {
            self.login = Some(current);
            return Err(AccountError::new("扫码会话已失效，请重新获取二维码"));
        }
        if now_ms() >= current.expires_at {
            return Ok(json!({ "success": true, "status": "expired" }));
        }
        let next_param = format!("{}/", WEB_BASE);
        let token = current.token.clone();
        let jar_result = crate::hongguo::account_client::web_json(
            &self.client,
            "/passport/web/check_qrconnect/",
            &[
                ("next".into(), next_param.clone()),
                ("token".into(), token),
            ],
            &mut current.jar,
            &next_param,
        )
        .await;
        let payload = match jar_result {
            Ok(p) => p,
            Err(err) => {
                self.login = Some(current);
                return Err(err);
            }
        };
        let data = match response_data(&payload) {
            Ok(d) => d,
            Err(err) => {
                self.login = Some(current);
                return Err(err);
            }
        };
        let status = text_of(data.get("status"));
        if status == "5" || status == "expired" {
            return Ok(json!({ "success": true, "status": "expired" }));
        }
        if status != "3" && status != "confirmed" {
            self.login = Some(current);
            return Ok(json!({ "success": true, "status": "pending" }));
        }
        if let Some(redirect) = data.get("redirect_url").and_then(Value::as_str) {
            if !redirect.is_empty() {
                if let Err(err) = finish_web_redirect(&self.client, redirect, &mut current.jar).await {
                    self.login = Some(current);
                    return Err(err);
                }
            }
        }
        if !current.jar.has_session() {
            self.login = Some(current);
            return Ok(json!({ "success": true, "status": "pending" }));
        }
        let cookie = current.jar.header();
        let creds_probe = Credentials {
            cookie: cookie.clone(),
            ..Default::default()
        };
        let client = self.client.clone();
        let verified = match tokio::time::timeout(Duration::from_millis(15_000), async move {
            verify_credentials(&client, &creds_probe, "账号设备初始化超时，请重试").await
        })
        .await
        {
            Err(_) => Err(AccountError::new("账号资料验证超时，请重试")),
            Ok(r) => r,
        };
        let next_profile = match verified {
            Ok(p) => p,
            Err(err) => {
                self.login = Some(current);
                return Err(err);
            }
        };
        if self.login.is_some() {
            // 理论上不会发生（互斥锁保证），保持当前会话。
            return Ok(json!({ "success": true, "status": "cancelled" }));
        }
        let next_credentials = Credentials {
            cookie,
            profile: Some(next_profile.clone()),
            ..Default::default()
        };
        let mut storage_warning = String::new();
        if let Err(err) = save_session_file(&self.file_path, &next_credentials, Some(&next_profile)) {
            storage_warning = safe_message_str(&err, "账号操作失败，请稍后重试");
        }
        self.credentials = Some(next_credentials);
        self.profile = Some(next_profile);
        self.history.clear();
        self.history_loaded = false;
        self.restore_error = None;
        self.generation += 1;
        self.login = None;
        self.restored = true;
        Ok(self.public_account(json!({ "storageWarning": storage_warning, "status": "signed-in" })))
    }

    fn cancel_login(&mut self, login_id: &str) -> Value {
        if !login_id.is_empty() {
            if let Some(login) = &self.login {
                if login.id != login_id {
                    return json!({ "success": true });
                }
            }
        }
        self.login_generation += 1;
        self.login = None;
        json!({ "success": true })
    }

    async fn logout(&mut self) -> Value {
        if let Err(err) = clear_session_file(&self.file_path) {
            return json!({
                "success": false,
                "signedIn": self.profile.is_some(),
                "account": self.profile.as_ref().map(|p| json!({"id": p.id, "nickname": p.nickname})),
                "error": format!("退出账号失败，无法清除本机登录凭据；请关闭占用后重试。（{}）", safe_message_str(&err, "")),
            });
        }
        self.login_generation += 1;
        self.generation += 1;
        self.credentials = None;
        self.profile = None;
        self.history.clear();
        self.history_loaded = false;
        self.login = None;
        self.sms_session = None;
        self.restore_error = None;
        self.restored = true;
        self.public_account(json!({}))
    }

    async fn refresh_history(&mut self, app: &AppHandle) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(self.public_account(json!({ "results": [] })));
        };
        let token_gen = self.generation;
        let params = kv(&[
            ("book_type", "2"),
            ("limit", "0"),
            ("offset", "0"),
            ("last_min_read_timestamp_ms", "0"),
            ("full_field", "true"),
            ("is_first_load", "true"),
            ("query_soft_deleted", "false"),
        ]);
        let raw = self
            .request_account_json(&current, "/reading/bookapi/read_history/list/v1/", &params, &AccountJsonOptions::default())
            .await?;
        let rows = parse_history(&raw)?;
        if token_gen != self.generation {
            return Ok(self.public_account(json!({ "results": [] })));
        }
        self.history = rows
            .into_iter()
            .map(|mut row| {
                let title = text_of(row.get("series_title"));
                if title.is_empty() {
                    let sid = text_of(row.get("series_id"));
                    if let Some(obj) = row.as_object_mut() {
                        obj.insert("series_title".into(), json!(format!("剧集 {}", sid)));
                    }
                }
                row
            })
            .collect();
        self.history_loaded = true;
        Ok(self.public_account(json!({ "results": self.history.clone() })))
    }

    async fn history(&mut self, app: &AppHandle, refresh: bool) -> AResult<Value> {
        self.ensure_restored(app).await;
        if self.signed_in_creds().is_none() {
            return Ok(self.public_account(json!({ "results": [] })));
        }
        if !self.history_loaded || refresh {
            return self.refresh_history(app).await;
        }
        Ok(self.public_account(json!({ "results": self.history.clone() })))
    }

    async fn read_shelf(&self, current: &Credentials, profile: &Profile, token_gen: u64) -> AResult<Vec<Value>> {
        let target_user_id = profile.id.clone();
        let list_result = async {
            let mut params: Vec<(String, String)> = Vec::new();
            let sid_valid = !target_user_id.is_empty()
                && target_user_id.len() <= 30
                && target_user_id.bytes().all(|b| b.is_ascii_digit());
            if sid_valid {
                params.push(("target_user_id".into(), target_user_id.clone()));
            }
            let raw = self
                .request_account_json(
                    current,
                    "/reading/bookapi/bookshelf/video/list/v1/",
                    &params,
                    &AccountJsonOptions::default(),
                )
                .await?;
            parse_favorites(&raw)
        }
        .await;
        match list_result {
            Ok(rows) => Ok(rows),
            Err(err) => {
                if token_gen != self.generation {
                    return Err(err);
                }
                let raw = self
                    .request_account_json(
                        current,
                        "/reading/bookapi/bookshelf/video/info/v1/",
                        &[],
                        &AccountJsonOptions::default(),
                    )
                    .await?;
                parse_favorites(&raw)
            }
        }
    }

    async fn read_folders(&self, current: &Credentials, token_gen: u64) -> AResult<Value> {
        let deadline = now_ms() + 20_000;
        let mut folders: Vec<Value> = Vec::new();
        let mut offset: i64 = 0;
        let mut folders_complete = false;
        let mut folder_list_error = String::new();
        for _page in 0..50 {
            if now_ms() >= deadline {
                folder_list_error = "收藏夹列表读取超时".to_string();
                break;
            }
            let body = json!({ "offset": offset, "count": 20, "preview_items_limit": 0, "has_detail": false });
            let body_text = body.to_string();
            let opts = AccountJsonOptions {
                body: Some(&body_text),
                retryable: true,
                deadline_ms: Some(deadline),
                ..Default::default()
            };
            let raw = match self
                .request_account_json(current, "/reading/distribution/bookshelf_folder/list/v1/", &[], &opts)
                .await
            {
                Ok(r) => r,
                Err(err) => {
                    if token_gen != self.generation {
                        return Err(err);
                    }
                    return Ok(json!({
                        "items": [],
                        "folders": folders,
                        "complete": false,
                        "error": safe_message(&err, "账号操作失败，请稍后重试"),
                    }));
                }
            };
            folders.extend(parse_bookshelf_folders(&raw)?);
            let data = response_data_allowing_empty(&raw)?.unwrap_or_else(|| json!({}));
            if data.get("has_more").and_then(Value::as_bool) != Some(true) {
                folders_complete = true;
                break;
            }
            let next = crate::hongguo::account_client::js_number(data.get("next_offset"));
            if !next.is_finite() || next <= offset as f64 {
                folder_list_error = "收藏夹列表分页数据无效，无法确认完整收藏".to_string();
                break;
            }
            offset = next as i64;
        }
        if !folders_complete {
            return Ok(json!({
                "items": [],
                "folders": folders,
                "complete": false,
                "error": if folder_list_error.is_empty() { "收藏夹列表分页数据无效，无法确认完整收藏".to_string() } else { folder_list_error },
            }));
        }
        let mut items: Vec<Value> = Vec::new();
        let mut complete = true;
        let mut partial_error = String::new();
        for folder in &folders {
            let folder_label = {
                let name = pick_field(folder, &["folder_name"]);
                if name.is_empty() {
                    pick_field(folder, &["folder_id"])
                } else {
                    name
                }
            };
            if now_ms() >= deadline {
                complete = false;
                partial_error = "收藏夹读取超时，已显示已读取部分".to_string();
                break;
            }
            let folder_id = pick_field(folder, &["folder_id"]);
            let mut item_offset: i64 = 0;
            let mut page_limit: i64 = 20;
            let mut items_complete = false;
            let mut item_error = String::new();
            for _page in 0..50 {
                if now_ms() >= deadline {
                    item_error = format!("收藏夹 {} 读取超时", folder_label);
                    break;
                }
                let mut page_loaded = false;
                let mut raw = Value::Null;
                while !page_loaded {
                    let payload_text = match folder_detail_payload(&folder_id, item_offset, page_limit) {
                        Ok(t) => t,
                        Err(err) => {
                            complete = false;
                            if partial_error.is_empty() {
                                partial_error = safe_message(&err, "账号操作失败，请稍后重试");
                            }
                            break;
                        }
                    };
                    let opts = AccountJsonOptions {
                        body: Some(&payload_text),
                        retryable: true,
                        deadline_ms: Some(deadline),
                        ..Default::default()
                    };
                    match self
                        .request_account_json(
                            current,
                            "/reading/distribution/bookshelf_folder/detail/v1/",
                            &[],
                            &opts,
                        )
                        .await
                    {
                        Ok(r) => {
                            raw = r;
                            page_loaded = true;
                        }
                        Err(err) => {
                            if token_gen != self.generation {
                                return Err(err);
                            }
                            if is_retryable_account_error(&err) && page_limit > 5 && now_ms() < deadline {
                                page_limit = (page_limit / 2).max(5);
                                continue;
                            }
                            complete = false;
                            if partial_error.is_empty() {
                                partial_error = safe_message(&err, "账号操作失败，请稍后重试");
                            }
                            break;
                        }
                    }
                }
                if !page_loaded {
                    break;
                }
                let data = response_data_allowing_empty(&raw)?.unwrap_or_else(|| json!({}));
                if let Some(list) = data.get("items").and_then(Value::as_array) {
                    for item in list {
                        if let Some(parsed) = parse_bookshelf_folder_item(item, Some(folder)) {
                            items.push(parsed);
                        }
                    }
                }
                if data.get("has_more").and_then(Value::as_bool) != Some(true) {
                    items_complete = true;
                    break;
                }
                let next = crate::hongguo::account_client::js_number(data.get("next_offset"));
                if !next.is_finite() || next <= item_offset as f64 {
                    item_error = format!("收藏夹 {} 分页数据无效，无法确认完整收藏", folder_label);
                    break;
                }
                item_offset = next as i64;
            }
            if !items_complete {
                complete = false;
                if partial_error.is_empty() {
                    partial_error = if item_error.is_empty() {
                        format!("收藏夹 {} 分页数据无效，无法确认完整收藏", folder_label)
                    } else {
                        item_error
                    };
                }
            }
        }
        Ok(json!({
            "items": items,
            "folders": folders,
            "complete": complete,
            "error": partial_error,
        }))
    }

    async fn favorites(&mut self, app: &AppHandle) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, profile)) = self.signed_in_creds() else {
            return Ok(self.public_account(json!({ "results": [], "folders": [], "complete": true, "warning": "" })));
        };
        let token_gen = self.generation;
        let shelf_rows = self.read_shelf(&current, &profile, token_gen).await?;
        if token_gen != self.generation {
            return Ok(self.public_account(json!({ "results": [], "complete": false })));
        }
        let mut folder_rows: Vec<Value> = Vec::new();
        let mut folders: Vec<Value> = Vec::new();
        let mut folder_error: Option<AccountError> = None;
        let mut folder_complete = true;
        match self.read_folders(&current, token_gen).await {
            Ok(result) => {
                folder_rows = result
                    .get("items")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                folders = result
                    .get("folders")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                folder_complete = result.get("complete").and_then(Value::as_bool) != Some(false);
                if !folder_complete {
                    let msg = result
                        .get("error")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("收藏夹读取未完成");
                    folder_error = Some(AccountError::new(msg));
                }
            }
            Err(err) => {
                folder_error = Some(err);
            }
        }
        if token_gen != self.generation {
            return Ok(self.public_account(json!({ "results": [] })));
        }
        let merged = merge_favorites(shelf_rows, folder_rows);
        if merged.is_empty() {
            if let Some(err) = &folder_error {
                if folder_complete && ![Some(404u16), Some(405u16)].contains(&err.status) {
                    return Err(err.clone());
                }
            }
        }
        let folder_degraded = folder_error
            .as_ref()
            .map_or(false, |e| ![Some(404u16), Some(405u16)].contains(&e.status));
        let warning = if folder_degraded {
            folder_error
                .as_ref()
                .map(|e| safe_message(e, "账号操作失败，请稍后重试"))
                .unwrap_or_default()
        } else {
            String::new()
        };
        Ok(self.public_account(json!({
            "results": merged,
            "folders": folders,
            "complete": !folder_degraded && folder_complete,
            "warning": warning,
        })))
    }

    async fn set_favorite(&mut self, app: &AppHandle, series_id: &str, favorite: bool) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let sid = series_id.trim().to_string();
        let token_gen = self.generation;
        let before = match self.favorites(app).await {
            Ok(v) => v,
            Err(err) => {
                return Ok(json!({
                    "success": false,
                    "signedIn": false,
                    "confirmed": false,
                    "error": safe_message(&err, "账号操作失败，请稍后重试"),
                }));
            }
        };
        if token_gen != self.generation {
            return Ok(json!({ "success": false, "signedIn": false, "confirmed": false, "error": "账号已切换，请刷新收藏" }));
        }
        if before.get("success").and_then(Value::as_bool) != Some(true) {
            return Ok(before);
        }
        if before.get("complete").and_then(Value::as_bool) == Some(false) {
            let mut out = before.as_object().cloned().unwrap_or_default();
            let warning = out.get("warning").and_then(Value::as_str).unwrap_or("").to_string();
            out.insert("success".into(), json!(false));
            out.insert("confirmed".into(), json!(false));
            out.insert(
                "error".into(),
                json!(if warning.is_empty() { "官方收藏读取不完整，未执行修改".to_string() } else { warning }),
            );
            return Ok(Value::Object(out));
        }
        let results = before
            .get("results")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let row = results
            .iter()
            .find(|item| text_of(item.get("series_id")) == sid)
            .cloned();
        let row_on_shelf = row
            .as_ref()
            .map(|r| r.get("onShelf").and_then(Value::as_bool) == Some(true))
            .unwrap_or(false);
        if favorite && row_on_shelf {
            let mut out = before.as_object().cloned().unwrap_or_default();
            out.insert("confirmed".into(), json!(true));
            out.insert("favorite".into(), json!(true));
            return Ok(Value::Object(out));
        }
        if !favorite && row.is_none() {
            let mut out = before.as_object().cloned().unwrap_or_default();
            out.insert("confirmed".into(), json!(true));
            out.insert("favorite".into(), json!(false));
            return Ok(Value::Object(out));
        }
        let mut write_error: Option<AccountError> = None;
        let record = |res: AResult<Value>, slot: &mut Option<AccountError>| {
            match res {
                Ok(raw) => {
                    if let Err(err) = response_data_allowing_empty(&raw) {
                        if slot.is_none() {
                            *slot = Some(err);
                        }
                    }
                }
                Err(err) => {
                    if slot.is_none() {
                        *slot = Some(err);
                    }
                }
            }
        };
        if favorite {
            let payload = favorite_update_payload(&sid, true, now_ms())?;
            let res = self
                .account_json_value(
                    &current,
                    "/reading/bookapi/bookshelf/video/update/v1/",
                    &[],
                    Some(&payload),
                    AccountJsonOptions::default(),
                )
                .await;
            record(res, &mut write_error);
        } else {
            if row_on_shelf {
                let payload = favorite_update_payload(&sid, false, now_ms())?;
                let res = self
                    .account_json_value(
                        &current,
                        "/reading/bookapi/bookshelf/video/update/v1/",
                        &[],
                        Some(&payload),
                        AccountJsonOptions::default(),
                    )
                    .await;
                record(res, &mut write_error);
            }
            if let Some(row) = &row {
                let memberships = row
                    .get("folderMemberships")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mut folder_items: Vec<(String, Vec<Value>)> = Vec::new();
                for membership in &memberships {
                    let mut item_id = text_of(membership.get("itemId"));
                    if item_id.is_empty() {
                        item_id = text_of(row.get("itemId"));
                    }
                    if item_id.is_empty() {
                        item_id = sid.clone();
                    }
                    let folder_id = membership.get("folderId").cloned().unwrap_or(Value::Null);
                    if let Some(entry) = folder_items.iter_mut().find(|(k, _)| *k == item_id) {
                        entry.1.push(folder_id);
                    } else {
                        folder_items.push((item_id, vec![folder_id]));
                    }
                }
                let row_content_type = row
                    .get("contentType")
                    .map(|v| crate::hongguo::account_client::js_number(Some(v)));
                let row_book_type = row
                    .get("bookType")
                    .map(|v| crate::hongguo::account_client::js_number(Some(v)));
                for (item_id, folder_ids) in folder_items {
                    let membership = memberships
                        .iter()
                        .find(|m| text_of(m.get("itemId")) == item_id)
                        .cloned();
                    let content_type = membership
                        .as_ref()
                        .and_then(|m| m.get("contentType"))
                        .map(|v| crate::hongguo::account_client::js_number(Some(v)))
                        .or(row_content_type)
                        .filter(|n| n.is_finite());
                    let book_type = membership
                        .as_ref()
                        .and_then(|m| m.get("bookType"))
                        .map(|v| crate::hongguo::account_client::js_number(Some(v)))
                        .or(row_book_type)
                        .filter(|n| n.is_finite());
                    let payload = match folder_remove_payload(&item_id, &folder_ids, content_type, book_type) {
                        Ok(p) => p,
                        Err(err) => {
                            if write_error.is_none() {
                                write_error = Some(err);
                            }
                            continue;
                        }
                    };
                    let res = self
                        .account_json_value(
                            &current,
                            "/reading/distribution/bookshelf_folder/item/update/v1/",
                            &[],
                            Some(&payload),
                            AccountJsonOptions::default(),
                        )
                        .await;
                    record(res, &mut write_error);
                }
            }
        }
        if token_gen != self.generation {
            return Ok(json!({ "success": false, "signedIn": false, "error": "账号已切换，请刷新收藏" }));
        }
        let after = match self.favorites(app).await {
            Ok(v) => v,
            Err(err) => {
                return Ok(json!({
                    "success": false,
                    "signedIn": false,
                    "confirmed": false,
                    "error": safe_message(&err, "账号操作失败，请稍后重试"),
                }));
            }
        };
        if token_gen != self.generation {
            return Ok(json!({ "success": false, "signedIn": false, "confirmed": false, "error": "账号已切换，请刷新收藏" }));
        }
        let after_results = after
            .get("results")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let matching: Vec<&Value> = after_results
            .iter()
            .filter(|item| text_of(item.get("series_id")) == sid)
            .collect();
        let present = !matching.is_empty();
        let on_shelf = matching.iter().any(|item| item.get("onShelf").and_then(Value::as_bool) == Some(true));
        let confirmed = after.get("complete").and_then(Value::as_bool) != Some(false)
            && (if favorite { on_shelf } else { !present });
        let mut out = after.as_object().cloned().unwrap_or_default();
        out.insert("success".into(), json!(confirmed));
        out.insert("confirmed".into(), json!(confirmed));
        out.insert("favorite".into(), json!(favorite));
        if !confirmed {
            let fallback = if favorite {
                "加入收藏结果未确认，请刷新后重试"
            } else {
                "取消收藏结果未确认，请刷新后重试"
            };
            let msg = match &write_error {
                Some(err) => safe_message(err, fallback),
                None => fallback.to_string(),
            };
            out.insert("error".into(), json!(msg));
        }
        Ok(Value::Object(out))
    }

    async fn move_favorite(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let obj = obj_of(Some(options));
        let token_gen = self.generation;
        let payload = match folder_move_payload(
            &text_of(obj.get("itemId")),
            &text_of(obj.get("sourceFolderId")),
            &text_of(obj.get("targetFolderId")),
            obj.get("content_type")
                .or_else(|| obj.get("contentType"))
                .map(|v| crate::hongguo::account_client::js_number(Some(v))),
            obj.get("book_type")
                .or_else(|| obj.get("bookType"))
                .map(|v| crate::hongguo::account_client::js_number(Some(v))),
            now_ms(),
        ) {
            Ok(p) => p,
            Err(err) => {
                return Ok(json!({ "success": false, "signedIn": true, "error": safe_message(&err, "账号操作失败，请稍后重试") }));
            }
        };
        let mut write_error: Option<AccountError> = None;
        match self
            .account_json_value(
                &current,
                "/reading/distribution/bookshelf_folder/item/update/v1/",
                &[],
                Some(&payload),
                AccountJsonOptions::default(),
            )
            .await
        {
            Ok(raw) => {
                if let Err(err) = response_data_allowing_empty(&raw) {
                    write_error = Some(err);
                }
            }
            Err(err) => write_error = Some(err),
        }
        if token_gen != self.generation {
            return Ok(json!({ "success": false, "signedIn": false, "error": "账号已切换，请刷新收藏" }));
        }
        let after = match self.favorites(app).await {
            Ok(v) => v,
            Err(err) => {
                return Ok(json!({
                    "success": false,
                    "signedIn": false,
                    "confirmed": false,
                    "error": safe_message(&err, "账号操作失败，请稍后重试"),
                }));
            }
        };
        if token_gen != self.generation {
            return Ok(json!({ "success": false, "signedIn": false, "confirmed": false, "error": "账号已切换，请刷新收藏" }));
        }
        let item_id = text_of(obj.get("itemId"));
        let source = text_of(obj.get("sourceFolderId"));
        let target = text_of(obj.get("targetFolderId"));
        let results = after
            .get("results")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let row = results.iter().find(|item| {
            text_of(item.get("itemId")) == item_id
                || item
                    .get("folderMemberships")
                    .and_then(Value::as_array)
                    .map_or(false, |list| list.iter().any(|m| text_of(m.get("itemId")) == item_id))
        });
        let folder_ids: Vec<String> = row
            .and_then(|r| r.get("folderIds"))
            .and_then(Value::as_array)
            .map(|arr| arr.iter().map(|v| text_of(Some(v))).collect())
            .unwrap_or_default();
        let confirmed = after.get("complete").and_then(Value::as_bool) != Some(false)
            && folder_ids.contains(&target)
            && !folder_ids.contains(&source);
        let mut out = after.as_object().cloned().unwrap_or_default();
        out.insert("success".into(), json!(confirmed));
        out.insert("confirmed".into(), json!(confirmed));
        if !confirmed {
            let msg = match &write_error {
                Some(err) => safe_message(err, "移动收藏夹结果未确认，请刷新后重试"),
                None => "移动收藏夹结果未确认，请刷新后重试".to_string(),
            };
            out.insert("error".into(), json!(msg));
        }
        Ok(Value::Object(out))
    }

    pub async fn upload_progress(&mut self, app: &AppHandle, payload: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "未登录红果账号" }));
        };
        let obj = obj_of(Some(payload));
        let sid = text_of(obj.get("seriesId")).trim().to_string();
        let ep_id = text_of(obj.get("vid")).trim().to_string();
        let valid_id = |s: &str| !s.is_empty() && s.len() <= 30 && s.bytes().all(|b| b.is_ascii_digit());
        if !valid_id(&sid) || !valid_id(&ep_id) {
            return Ok(json!({ "success": false, "signedIn": true, "error": "剧集或分集编号无效" }));
        }
        let num = |key: &str| {
            obj.get(key)
                .map(|v| crate::hongguo::account_client::js_number(Some(v)))
                .filter(|n| n.is_finite())
                .unwrap_or(0.0)
        };
        let pos_ms = (num("currentTime") * 1000.0).round().max(0.0) as i64;
        let dur_ms = (num("duration") * 1000.0).round().max(0.0) as i64;
        let rate = if dur_ms > 0 {
            let r = (pos_ms as f64 / dur_ms as f64).clamp(0.0, 1.0);
            format!("{}", r)
        } else {
            "0".to_string()
        };
        let vid_index = (num("vidIndex").floor() as i64).max(1);
        let episode_count = (num("episodeCount").floor() as i64).max(0);
        let entry = json!({
            "book_id": sid,
            "item_id": ep_id,
            "vid_index": vid_index,
            "current_play_time": pos_ms,
            "current_total_time": dur_ms,
            "episode_count": episode_count,
            "read_timestamp_ms": now_ms(),
            "book_type": 2,
            "progress_rate": rate,
            "player_cumulative_total_duration": pos_ms,
        });
        let body = json!({ "books": [entry], "write_mode": 1 });
        let res = self
            .account_json_value(
                &current,
                "/reading/bookapi/read_progress/upload/v1/",
                &[],
                Some(&body),
                AccountJsonOptions::default(),
            )
            .await?;
        let code = match res.get("code") {
            Some(v) if v.is_null() => -1.0,
            Some(v) => crate::hongguo::account_client::js_number(Some(v)),
            None => -1.0,
        };
        if code != 0.0 {
            return Err(AccountError::new(format!("云端进度同步失败（错误码 {}）", value_text(res.get("code")))));
        }
        Ok(self.public_account(json!({ "uploaded": true })))
    }

    async fn reservations(&mut self, app: &AppHandle) -> Value {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return self.public_account(json!({ "results": [] }));
        };
        let mut merged: Vec<Value> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for online in [false, true] {
            let params = kv(&[
                ("offset", "0"),
                ("limit", "30"),
                ("is_online", if online { "true" } else { "false" }),
                ("tab_type", "13"),
                ("subscribe_order_type", "0"),
                ("swipe_type", "0"),
                ("need_calendar_schema", "false"),
                ("subscribe_offset", "0"),
            ]);
            let raw = match self
                .request_account_json(&current, "/reading/user/subscribe/list/v0/", &params, &AccountJsonOptions::default())
                .await
            {
                Ok(r) => r,
                Err(_) => continue,
            };
            let data = match response_data(&raw) {
                Ok(d) => d,
                Err(_) => continue,
            };
            let rows = data
                .get("subscribe_items")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for row in rows {
                let video = row
                    .get("subscribe_data")
                    .or_else(|| row.get("video_data"))
                    .unwrap_or(&row);
                let mut sid = pick_field(video, &["series_id"]);
                if sid.is_empty() {
                    sid = pick_field(&row, &["series_id"]);
                }
                if sid.is_empty() {
                    sid = pick_field(&row, &["book_id"]);
                }
                let mut title_src = pick_field(&row, &["series_title"]);
                if title_src.is_empty() {
                    title_src = pick_field(video, &["title"]);
                }
                if title_src.is_empty() {
                    title_src = pick_field(video, &["book_name"]);
                }
                if title_src.is_empty() {
                    title_src = pick_field(&row, &["name"]);
                }
                let title = clean_text(&title_src, 500);
                if title.is_empty() {
                    continue;
                }
                let mut cover_src = pick_field(&row, &["series_cover_url"]);
                if cover_src.is_empty() {
                    cover_src = pick_field(video, &["cover"]);
                }
                if cover_src.is_empty() {
                    cover_src = pick_field(video, &["cover_url"]);
                }
                if cover_src.is_empty() {
                    cover_src = pick_field(video, &["thumb_url"]);
                }
                let cover = clean_cover(&cover_src);
                let raw_stamp = crate::hongguo::account_client::js_number(row.get("schedule_publish_time"));
                let publish_at = if raw_stamp.is_finite() && raw_stamp > 0.0 {
                    if raw_stamp < 10_000_000_000.0 {
                        (raw_stamp * 1000.0) as i64
                    } else {
                        raw_stamp as i64
                    }
                } else {
                    0
                };
                let valid_sid = valid_digits(&sid);
                let key = if valid_sid {
                    sid.clone()
                } else {
                    format!("reservation:{}", {
                        let v = pick_field(&row, &["item_id"]);
                        if v.is_empty() { title.clone() } else { v }
                    })
                };
                if !seen.insert(key.clone()) {
                    continue;
                }
                let mut intro_src = pick_field(video, &["video_desc"]);
                if intro_src.is_empty() {
                    intro_src = pick_field(&row, &["abstract"]);
                }
                if intro_src.is_empty() {
                    intro_src = pick_field(&row, &["item_desc"]);
                }
                let episode_count = crate::hongguo::account_client::js_number(
                    video.get("episode_cnt").or_else(|| video.get("episode_count")),
                );
                merged.push(json!({
                    "series_id": key,
                    "playable": online && valid_sid,
                    "online": online,
                    "series_title": title,
                    "cover": cover,
                    "intro": clean_text(&intro_src, 500),
                    "episode_count": if episode_count.is_finite() && episode_count > 0.0 { episode_count as i64 } else { 0 },
                    "publishAt": publish_at,
                }));
            }
        }
        self.public_account(json!({ "results": merged }))
    }

    pub async fn get_login_regions_unlocked(shared: Arc<tokio::sync::Mutex<Self>>) -> Value {
        let (need_fetch, client, cached) = {
            let guard = shared.lock().await;
            let stale = now_ms().saturating_sub(guard.sms_regions_fetched_at) > 30 * 60 * 1000;
            (stale, guard.client.clone(), guard.sms_regions.clone())
        };
        let mut regions_out = cached;
        if need_fetch {
            let fetched = tokio::time::timeout(Duration::from_millis(2500), async move {
                let headers = vec![("Accept".to_string(), "application/json".to_string())];
                let outcome = http_request(&client, "GET", REGIONS_SETTINGS_URL, &headers, None, 5000).await?;
                let payload = parse_json_response(&outcome, "获取区号列表失败")?;
                Ok::<Vec<RegionRow>, AccountError>(parse_login_regions(&payload))
            })
            .await;
            if let Ok(Ok(regions)) = fetched {
                if !regions.is_empty() {
                    let mut guard = shared.lock().await;
                    guard.sms_regions = regions.clone();
                    guard.sms_regions_fetched_at = now_ms();
                    regions_out = regions;
                }
            }
        }
        json!({
            "success": true,
            "regions": regions_out.iter().map(|r| r.to_json()).collect::<Vec<_>>(),
        })
    }

    async fn ensure_sms_session(&mut self, reset_cookies: bool, reuse_for_mobile: &str, identity_timeout_msg: &str) -> AResult<()> {
        if !reset_cookies {
            if let Some(session) = &self.sms_session {
                if reuse_for_mobile.is_empty() || session.mobile_formatted == reuse_for_mobile {
                    return Ok(());
                }
            }
        }
        let existing_identity = self.sms_session.as_ref().map(|s| s.identity.clone());
        let identity = match existing_identity {
            Some(id) if id.is_complete() => id,
            _ => {
                match tokio::time::timeout(
                    Duration::from_millis(10_000),
                    crate::hongguo::account_client::registered_playback_device(&self.client),
                )
                .await
                {
                    Err(_) => return Err(AccountError::new(identity_timeout_msg)),
                    Ok(Err(err)) => return Err(err),
                    Ok(Ok(id)) => id,
                }
            }
        };
        self.sms_session = Some(SmsSession {
            jar: CookieJar::default(),
            token: String::new(),
            identity,
            env: vec![
                ("normal_session_id".into(), random_uuid_v4()),
                ("cold_start_session_id".into(), random_uuid_v4()),
            ],
            host: PASSPORT_HOSTS[0].to_string(),
            mobile_formatted: String::new(),
            code: String::new(),
            challenge: None,
            verifying: false,
        });
        Ok(())
    }

    async fn send_passport_post(
        &self,
        session: &mut SmsSession,
        api_path: &str,
        form: &[(String, String)],
    ) -> AResult<Value> {
        let envelope = build_passport_request_envelope(
            api_path,
            Some(form),
            Some(&session.env),
            &session.identity,
            &session.host,
            &mut session.jar,
            &session.token,
            now_ms(),
        )?;
        let outcome = http_request(
            &self.client,
            envelope.method,
            &envelope.url,
            &envelope.headers,
            envelope.body,
            15_000,
        )
        .await?;
        session.jar.absorb(&outcome.headers);
        let next_token = crate::hongguo::account_client::header_value(&outcome.headers, "x-tt-token");
        let trimmed = next_token.trim();
        if !trimmed.is_empty() && next_token.len() <= 8192 {
            session.token = trimmed.to_string();
        }
        parse_json_response(&outcome, "红果账号服务暂不可用，请稍后重试")
    }

    async fn complete_sms_login(
        &mut self,
        mut session: SmsSession,
        mobile_formatted: &str,
        code: &str,
        retry: bool,
    ) -> AResult<Value> {
        let mut form: Vec<(String, String)> = vec![
            ("account_sdk_source".into(), "app".into()),
            ("passport_support_flow".into(), "captcha,verify".into()),
            ("mix_mode".into(), "1".into()),
            ("mobile".into(), crate::hongguo::account_client::xor_encode(mobile_formatted)),
            ("code".into(), crate::hongguo::account_client::xor_encode(code)),
        ];
        if retry {
            let Some(challenge) = session.challenge.clone() else {
                self.sms_session = Some(session);
                return Err(AccountError::new("验证会话已失效，请重新登录"));
            };
            form.push(("passport_mfa_retry_tag".into(), "1".into()));
            form.push(("sms_code_key".into(), crate::hongguo::account_client::xor_encode(&challenge.sms_code_key)));
        }
        let root = match self.send_passport_post(&mut session, SMS_LOGIN_PATH, &form).await {
            Ok(r) => r,
            Err(err) => {
                self.sms_session = Some(session);
                return Err(err);
            }
        };
        let challenge = match parse_upsms_challenge(&root, now_ms()) {
            Ok(c) => c,
            Err(err) => {
                self.sms_session = Some(session);
                return Err(err);
            }
        };
        if let Some(challenge) = challenge {
            session.challenge = Some(challenge.clone());
            session.mobile_formatted = mobile_formatted.to_string();
            session.code = code.to_string();
            let now = now_ms();
            let expires_in = ((challenge.expires_at as i64 - now as i64) as f64 / 1000.0).max(0.0).round() as i64;
            let destination = challenge.destination.clone();
            let content = challenge.content.clone();
            self.sms_session = Some(session);
            return Ok(json!({
                "success": true,
                "status": "mfa_required",
                "verification": {
                    "kind": "upsms",
                    "destination": destination,
                    "content": content,
                    "expiresIn": expires_in,
                },
            }));
        }
        let data = match checked_passport_response(&root, if retry { "resume" } else { "login" }) {
            Ok(d) => d,
            Err(err) => {
                self.sms_session = Some(session);
                return Err(err);
            }
        };
        let uid = normalize_passport_user_id(&data);
        let cookie = session.jar.header();
        if uid.is_empty() || (!session.jar.has_session() && session.token.is_empty()) {
            self.sms_session = Some(session);
            return Err(AccountError::new("红果尚未返回完整的登录会话，请重试"));
        }
        let valid_digits_1_30 = |s: &str| !s.is_empty() && s.len() <= 30 && s.bytes().all(|b| b.is_ascii_digit());
        if let (Some(str_id), Some(num_id)) = (data.get("user_id_str"), data.get("user_id")) {
            if !str_id.is_null() && !num_id.is_null() {
                let a = value_text(Some(str_id)).trim().to_string();
                let b = value_text(Some(num_id)).trim().to_string();
                if valid_digits_1_30(&a) && valid_digits_1_30(&b) && a != b {
                    self.sms_session = Some(session);
                    return Err(AccountError::new("登录响应的账号身份不一致，请重试"));
                }
            }
        }
        let nick_src = pick_field(&data, &["screen_name", "name", "username"]);
        let mut nickname = clean_text(&nick_src, 100);
        if nickname.is_empty() {
            nickname = "红果用户".into();
        }
        let next_profile = Profile { id: uid, nickname };
        let cookie_value = if cookie.is_empty() {
            format!("sessionid={}", session.token)
        } else {
            cookie
        };
        let next_credentials = Credentials {
            cookie: cookie_value,
            token: session.token.clone(),
            device_id: session.identity.device_id.clone(),
            install_id: session.identity.iid.clone(),
            cdid: session.identity.cdid.clone(),
            auth_source: "sms".into(),
            profile: Some(next_profile.clone()),
        };
        let mut storage_warning = String::new();
        if let Err(err) = save_session_file(&self.file_path, &next_credentials, Some(&next_profile)) {
            storage_warning = safe_message_str(&err, "账号操作失败，请稍后重试");
        }
        self.credentials = Some(next_credentials);
        self.profile = Some(next_profile);
        self.history.clear();
        self.history_loaded = false;
        self.restore_error = None;
        self.generation += 1;
        self.login = None;
        self.sms_session = None;
        self.restored = true;
        Ok(self.public_account(json!({ "status": "signed-in", "storageWarning": storage_warning })))
    }

    async fn send_sms_code(&mut self, region_code: &str, phone: &str) -> AResult<Value> {
        let normalized = crate::hongguo::account_client::normalize_passport_mobile(region_code, phone, &self.sms_regions)?;
        let current_time = now_ms();
        if current_time < self.sms_next_send_at {
            let retry_after = (((self.sms_next_send_at - current_time) as f64) / 1000.0).ceil().max(1.0) as i64;
            return Ok(json!({
                "success": false,
                "error": format!("请等待 {} 秒后再获取验证码", retry_after),
                "retryAfter": retry_after,
            }));
        }
        let attempt = self.login_generation + 1;
        self.login_generation = attempt;
        self.login = None;
        self.ensure_sms_session(true, "", "账号设备初始化超时，请检查网络后重试").await?;
        if attempt != self.login_generation {
            return Ok(json!({ "success": true, "status": "cancelled" }));
        }
        self.sms_next_send_at = now_ms() + 60_000;
        let Some(mut session) = self.sms_session.take() else {
            return Err(AccountError::new("短信会话已失效，请重新获取验证码"));
        };
        let form: Vec<(String, String)> = vec![
            ("auto_read".into(), "0".into()),
            ("account_sdk_source".into(), "app".into()),
            ("passport_support_flow".into(), "captcha,verify".into()),
            ("unbind_exist".into(), "34".into()),
            ("mix_mode".into(), "1".into()),
            ("mobile".into(), crate::hongguo::account_client::xor_encode(&normalized.formatted)),
            ("type".into(), crate::hongguo::account_client::xor_encode("24")),
        ];
        let send_result = self.send_passport_post(&mut session, SEND_CODE_PATH, &form).await;
        let root = match send_result {
            Ok(r) => r,
            Err(err) => {
                self.sms_session = Some(session);
                if err.business_code.as_deref().map_or(true, |c| !matches!(c, "2006" | "7")) {
                    self.sms_next_send_at = now_ms() + 5_000;
                }
                return Ok(json!({
                    "success": false,
                    "error": safe_message(&err, "发送验证码失败，可在手机红果 App 获取验证码后直接填回此处登录"),
                    "suggestAppCode": true,
                    "captchaRequired": err.captcha_required,
                }));
            }
        };
        if attempt != self.login_generation {
            self.sms_session = Some(session);
            return Ok(json!({ "success": true, "status": "cancelled" }));
        }
        let data = match checked_passport_response(&root, "send") {
            Ok(d) => d,
            Err(err) => {
                self.sms_session = Some(session);
                if err.business_code.as_deref().map_or(true, |c| !matches!(c, "2006" | "7")) {
                    self.sms_next_send_at = now_ms() + 5_000;
                }
                return Ok(json!({
                    "success": false,
                    "error": safe_message(&err, "发送验证码失败，可在手机红果 App 获取验证码后直接填回此处登录"),
                    "suggestAppCode": true,
                    "captchaRequired": err.captcha_required,
                }));
            }
        };
        let retry_raw = crate::hongguo::account_client::js_number(data.get("retry_time"));
        let retry_after = if retry_raw.is_finite() && (30.0..=600.0).contains(&retry_raw) {
            retry_raw.round() as i64
        } else {
            60
        };
        self.sms_next_send_at = now_ms() + (retry_after as u64) * 1000;
        session.mobile_formatted = normalized.formatted.clone();
        session.challenge = None;
        self.sms_session = Some(session);
        Ok(json!({
            "success": true,
            "retryAfter": retry_after,
            "regionCode": normalized.region.code,
        }))
    }

    async fn login_with_sms(&mut self, region_code: &str, phone: &str, code: &str) -> AResult<Value> {
        let normalized = crate::hongguo::account_client::normalize_passport_mobile(region_code, phone, &self.sms_regions)?;
        let clean_code = code.trim().to_string();
        if clean_code.len() < 4 || clean_code.len() > 8 || !clean_code.bytes().all(|b| b.is_ascii_digit()) {
            return Err(AccountError::new("请输入 4–8 位短信验证码"));
        }
        let attempt = self.login_generation + 1;
        self.login_generation = attempt;
        self.login = None;
        self.ensure_sms_session(false, &normalized.formatted, "账号设备初始化超时，请检查网络后重试")
            .await?;
        if attempt != self.login_generation {
            return Ok(json!({ "success": true, "status": "cancelled" }));
        }
        if let Some(session) = self.sms_session.as_mut() {
            session.mobile_formatted = normalized.formatted.clone();
            session.code = clean_code.clone();
            session.challenge = None;
        }
        let Some(session) = self.sms_session.take() else {
            return Err(AccountError::new("短信会话已失效，请重新获取验证码"));
        };
        self.complete_sms_login(session, &normalized.formatted, &clean_code, false).await
    }

    async fn verify_sms_mfa(&mut self) -> AResult<Value> {
        let Some(session) = self.sms_session.take() else {
            return Ok(json!({ "success": false, "error": "没有待确认的上行短信验证，请重新登录" }));
        };
        let Some(challenge) = session.challenge.clone() else {
            self.sms_session = Some(session);
            return Ok(json!({ "success": false, "error": "没有待确认的上行短信验证，请重新登录" }));
        };
        if now_ms() >= challenge.expires_at {
            let mut session = session;
            session.challenge = None;
            self.sms_session = Some(session);
            return Ok(json!({ "success": true, "status": "expired" }));
        }
        if session.verifying {
            self.sms_session = Some(session);
            return Ok(json!({ "success": true, "status": "pending" }));
        }
        let mut session = session;
        session.verifying = true;
        let biz_params = json!({
            "passport_mfa_retry_tag": "1",
            "sms_code_key": challenge.sms_code_key,
        })
        .to_string();
        let form: Vec<(String, String)> = vec![
            ("encrypt_uid".into(), challenge.encrypt_uid.clone()),
            ("verify_ticket".into(), String::new()),
            ("biz_params".into(), biz_params),
            ("verify_scene".into(), "sms_login".into()),
            ("verify_reason".into(), "ato".into()),
            ("copywriting_key".into(), "sms_login".into()),
            ("ies_safety_diversion_tag".into(), "mfa".into()),
            ("new_verify_flow".into(), "1".into()),
            ("new_authn_sdk_version".into(), "1.1.31".into()),
            ("new_authn_sdk_log_id".into(), challenge.log_id.clone()),
            ("new_authn_sdk_verify_reason".into(), "ato".into()),
            ("new_authn_sdk_verify_scene".into(), "sms_login".into()),
            ("request_tag_from".into(), "h5".into()),
        ];
        let root = match self.send_passport_post(&mut session, UPSMS_VERIFY_PATH, &form).await {
            Ok(r) => r,
            Err(err) => {
                session.verifying = false;
                self.sms_session = Some(session);
                return Err(err);
            }
        };
        let raw_code = root
            .get("data")
            .and_then(|d| d.get("error_code"))
            .or_else(|| root.get("error_code"))
            .or_else(|| root.get("code"))
            .map(|v| value_text(Some(v)))
            .unwrap_or_default();
        if raw_code == "1045" {
            session.verifying = false;
            self.sms_session = Some(session);
            return Ok(json!({ "success": true, "status": "pending" }));
        }
        let data = match checked_passport_response(&root, "verify") {
            Ok(d) => d,
            Err(err) => {
                session.verifying = false;
                self.sms_session = Some(session);
                return Err(err);
            }
        };
        let ticket = match data.get("ticket").and_then(Value::as_str) {
            Some(t) if !t.trim().is_empty() => t.trim().to_string(),
            _ => data
                .get("verify_ticket")
                .and_then(Value::as_str)
                .map(|t| t.trim().to_string())
                .unwrap_or_default(),
        };
        if ticket.is_empty() {
            session.verifying = false;
            self.sms_session = Some(session);
            return Ok(json!({ "success": true, "status": "pending" }));
        }
        session.verifying = false;
        let mobile = session.mobile_formatted.clone();
        let code = session.code.clone();
        self.complete_sms_login(session, &mobile, &code, true).await
    }

    fn cancel_sms_login(&mut self) -> Value {
        self.login_generation += 1;
        self.sms_session = None;
        json!({ "success": true })
    }

    async fn get_likes_unlocked(shared: Arc<tokio::sync::Mutex<Self>>, app: &AppHandle, offset: f64) -> AResult<Value> {
        let (client, current, profile) = {
            let mut guard = shared.lock().await;
            guard.ensure_restored(app).await;
            let Some((creds, prof)) = guard.signed_in_creds() else {
                return Ok(json!({ "success": true, "signedIn": false, "items": [], "hasMore": false, "nextOffset": 0 }));
            };
            (guard.client.clone(), creds, prof)
        };
        let safe_offset = if offset.is_finite() { offset.max(0.0).min(2000.0).floor() as i64 } else { 0 };
        let params = kv(&[
            ("object_type_list", "6,15,10"),
            ("action_type", "3"),
            ("offset", &safe_offset.to_string()),
            ("count", "100"),
        ]);
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let identity = resolve_identity_for(&client, &current, "账号设备初始化超时，请重试").await?;
        let raw = account_json(&client, &current, &identity, "/reading/ugc/action/mget/v", &params, &opts).await?;
        let mut page = parse_likes_page(&raw)?;
        if let Some(obj) = page.as_object_mut() {
            let mut out = Map::new();
            out.insert("success".into(), json!(true));
            out.insert("signedIn".into(), json!(true));
            out.insert("account".into(), json!({"id": profile.id, "nickname": profile.nickname}));
            for (k, v) in obj.iter() {
                out.insert(k.clone(), v.clone());
            }
            return Ok(Value::Object(out));
        }
        Ok(page)
    }

    async fn set_series_like(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let obj = obj_of(Some(options));
        let liked = obj
            .get("liked")
            .map(|v| crate::hongguo::account_client::value_truthy(Some(v)))
            .unwrap_or(true);
        let payload = build_series_like_payload(
            &text_of(obj.get("seriesId")),
            &text_of(obj.get("videoId")),
            liked,
        )?;
        let raw = self
            .account_json_value(
                &current,
                "/novel/articleapi/do_action/v1/",
                &[],
                Some(&payload),
                AccountJsonOptions::default(),
            )
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, if liked { "点赞失败" } else { "取消点赞失败" })?;
        Ok(json!({ "success": true, "liked": liked }))
    }

    async fn get_reservations_unlocked(shared: Arc<tokio::sync::Mutex<Self>>, app: &AppHandle, options: &Value) -> AResult<Value> {
        let (client, current, profile) = {
            let mut guard = shared.lock().await;
            guard.ensure_restored(app).await;
            let Some((creds, prof)) = guard.signed_in_creds() else {
                return Ok(json!({ "success": true, "signedIn": false, "items": [], "hasMore": false, "nextOffset": 0 }));
            };
            (guard.client.clone(), creds, prof)
        };
        let obj = obj_of(Some(options));
        let online = obj.get("online").map(|v| crate::hongguo::account_client::value_truthy(Some(v))).unwrap_or(false);
        let offset = obj
            .get("offset")
            .map(|v| crate::hongguo::account_client::js_number(Some(v)))
            .unwrap_or(0.0);
        let safe_offset = if offset.is_finite() { offset.max(0.0).min(2000.0).floor() as i64 } else { 0 };
        let params = kv(&[
            ("limit", "20"),
            ("offset", &safe_offset.to_string()),
            ("subscribe_offset", &safe_offset.to_string()),
            ("tab_type", "13"),
            ("subscribe_order_type", "0"),
            ("swipe_type", "0"),
            ("need_calendar_schema", "false"),
            ("is_online", if online { "true" } else { "false" }),
        ]);
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let identity = resolve_identity_for(&client, &current, "账号设备初始化超时，请重试").await?;
        let raw = account_json(&client, &current, &identity, "/reading/user/subscribe/list/v1/", &params, &opts).await?;
        let page = parse_reservations_page(&raw, online)?;
        let mut out = Map::new();
        out.insert("success".into(), json!(true));
        out.insert("signedIn".into(), json!(true));
        out.insert(
            "account".into(),
            json!({
                "id": profile.id,
                "nickname": profile.nickname,
            }),
        );
        if let Value::Object(map) = page {
            for (k, v) in map {
                out.insert(k, v);
            }
        }
        Ok(Value::Object(out))
    }

    async fn set_reservation(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let obj = obj_of(Some(options));
        let reserved = obj
            .get("reserved")
            .map(|v| crate::hongguo::account_client::value_truthy(Some(v)))
            .unwrap_or(true);
        let mut item_id = text_of(obj.get("itemId"));
        if item_id.is_empty() {
            item_id = text_of(obj.get("seriesId"));
        }
        if item_id.is_empty() {
            item_id = text_of(obj.get("series_id"));
        }
        let payload = crate::hongguo::account_client::build_reservation_payload(&item_id, reserved)?;
        let opts = AccountJsonOptions {
            gzip: true,
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let raw = self
            .account_json_value(&current, "/reading/bookapi/search/uncover_subscribe/v", &[], Some(&payload), opts)
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, if reserved { "预约失败" } else { "取消预约失败" })?;
        Ok(json!({ "success": true, "reserved": reserved }))
    }

    async fn delete_reservations(&mut self, app: &AppHandle, item_ids: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let raw_items: Vec<Value> = match item_ids {
            Value::Array(arr) => arr.clone(),
            Value::Null => Vec::new(),
            other => vec![other.clone()],
        };
        let mut ids: Vec<String> = Vec::new();
        for v in raw_items {
            let id = crate::hongguo::account_client::valid_numeric_id(&text_of(Some(&v)), 6, 30);
            if !id.is_empty() && !ids.contains(&id) {
                ids.push(id);
            }
        }
        if ids.is_empty() {
            return Err(AccountError::new("请选择要删除的预约"));
        }
        let payload = json!({ "tab_type": 13, "item_ids": ids });
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let raw = self
            .account_json_value(&current, "/reading/user/subscribe/delete/v", &[], Some(&payload), opts)
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, "删除预约失败")?;
        Ok(json!({ "success": true, "deleted": ids.len() }))
    }

    async fn publish_interaction(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let built = build_publish_payload(options)?;
        let kind = text_of(options.get("kind"));
        let is_review = kind == "reviews" || kind == "review-replies";
        let body_text = built.body.to_string();
        let opts = AccountJsonOptions {
            body: Some(&body_text),
            extra_headers: if is_review {
                vec![
                    ("comment-source".into(), "1".into()),
                    ("server-channel".into(), "34".into()),
                ]
            } else {
                vec![
                    ("comment-source".into(), "4".into()),
                    ("server-channel".into(), "18".into()),
                ]
            },
            preserve_fields: Some(vec![
                "comment_id".into(),
                "reply_id".into(),
                "review_id".into(),
                "user_id".into(),
            ]),
            ..Default::default()
        };
        let raw = self
            .request_account_json(&current, &built.path, &[], &opts)
            .await?;
        let data = crate::hongguo::account_client::assert_ok_code(&raw, "发送失败")?.unwrap_or_else(|| json!({}));
        let is_reply = kind == "replies" || kind == "danmaku-replies" || kind == "review-replies";
        let obj = if is_reply {
            data.get("reply").cloned().unwrap_or_else(|| data.clone())
        } else if is_review {
            data.get("review").cloned().unwrap_or_else(|| data.clone())
        } else {
            data.get("comment").cloned().unwrap_or_else(|| data.clone())
        };
        let mut comment_id = pick_field(&obj, &["reply_id"]);
        if comment_id.is_empty() {
            comment_id = pick_field(&obj, &["review_id"]);
        }
        if comment_id.is_empty() {
            comment_id = pick_field(&obj, &["comment_id"]);
        }
        if comment_id.is_empty() && !is_reply {
            comment_id = pick_field(&data, &["reply_id"]);
            if comment_id.is_empty() {
                comment_id = pick_field(&data, &["comment_id"]);
            }
        }
        Ok(json!({
            "success": true,
            "commentId": comment_id,
            "message": "已提交给红果，公开展示可能稍有延迟。",
        }))
    }

    async fn like_interaction(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let obj = obj_of(Some(options));
        let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("comments").to_string();
        let liked = obj
            .get("liked")
            .map(|v| crate::hongguo::account_client::value_truthy(Some(v)))
            .unwrap_or(true);
        let payload = crate::hongguo::account_client::build_comment_like_payload(
            &kind,
            &text_of(obj.get("commentId")),
            &text_of(obj.get("videoId")),
            liked,
        )?;
        let opts = if kind == "danmaku" {
            AccountJsonOptions::default()
        } else {
            AccountJsonOptions {
                extra_headers: vec![
                    ("comment-source".into(), "4".into()),
                    ("server-channel".into(), "18".into()),
                ],
                ..Default::default()
            }
        };
        let raw = self
            .account_json_value(&current, "/novel/commentapi/comment/do_action/v1/", &[], Some(&payload), opts)
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, if !liked { "取消点赞失败" } else { "点赞失败" })?;
        Ok(json!({ "success": true, "liked": liked }))
    }

    async fn delete_interaction(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let obj = obj_of(Some(options));
        let kind = obj.get("kind").and_then(Value::as_str).unwrap_or("comments").to_string();
        let payload = build_delete_comment_payload(&kind, &text_of(obj.get("commentId")))?;
        let raw = self
            .account_json_value(
                &current,
                "/novel/commentapi/comment/del/v1/",
                &[],
                Some(&payload),
                AccountJsonOptions::default(),
            )
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, "删除失败")?;
        Ok(json!({ "success": true }))
    }

    async fn get_message_unread_unlocked(shared: Arc<tokio::sync::Mutex<Self>>, app: &AppHandle) -> AResult<Value> {
        let empty_counts = json!({ "total": 0, "mention": 0, "comment": 0, "like": 0, "fan": 0, "system": 0 });
        let (client, current) = {
            let mut guard = shared.lock().await;
            guard.ensure_restored(app).await;
            let Some((creds, _)) = guard.signed_in_creds() else {
                return Ok(guard.public_account(json!({ "counts": empty_counts })));
            };
            (guard.client.clone(), creds)
        };
        let params = kv(&[
            ("skip_cache", "false"),
            ("im_merchant_msg_count", "0"),
            ("im_conversation_msg_count", "0"),
            ("is_pull_notifications", "false"),
            ("im_show_count", "true"),
            ("msg_group_list_type", "2"),
        ]);
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let identity = resolve_identity_for(&client, &current, "账号设备初始化超时，请重试").await?;
        let raw = account_json(&client, &current, &identity, "/reading/msgapi/getnewmsggroupcount/v", &params, &opts).await?;
        let counts = parse_message_unread(&raw)?;
        let guard = shared.lock().await;
        Ok(guard.public_account(json!({ "counts": counts })))
    }

    async fn get_messages_unlocked(shared: Arc<tokio::sync::Mutex<Self>>, app: &AppHandle, options: &Value) -> AResult<Value> {
        let (client, current) = {
            let mut guard = shared.lock().await;
            guard.ensure_restored(app).await;
            let Some((creds, _)) = guard.signed_in_creds() else {
                return Ok(json!({ "success": true, "signedIn": false, "items": [], "hasMore": false, "nextCursor": "" }));
            };
            (guard.client.clone(), creds)
        };
        let obj = obj_of(Some(options));
        let group_raw = obj
            .get("groupType")
            .map(|v| crate::hongguo::account_client::js_number(Some(v)))
            .unwrap_or(10.0);
        let group = if [10.0, 2.0, 3.0, 1.0].contains(&group_raw) { group_raw as i64 } else { 10 };
        let mut cursor = text_of(obj.get("cursor"));
        if cursor.is_empty() {
            cursor = "0".into();
        }
        let params = kv(&[
            ("msg_group_type", &group.to_string()),
            ("count", "20"),
            ("cursor", &cursor),
            ("before_session_read_max_msg_id", "0"),
        ]);
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            preserve_fields: Some(
                ["msg_id", "next_max_msg_id", "user_id", "from_user_id", "book_id", "series_id"]
                    .iter()
                    .map(|s| s.to_string())
                    .collect(),
            ),
            ..Default::default()
        };
        let identity = resolve_identity_for(&client, &current, "账号设备初始化超时，请重试").await?;
        let raw = account_json(&client, &current, &identity, "/reading/msgapi/get_ugc_message/v", &params, &opts).await?;
        let page = parse_messages_page(&raw)?;
        let guard = shared.lock().await;
        Ok(guard.public_account(page))
    }

    async fn get_user_profile_unlocked(shared: Arc<tokio::sync::Mutex<Self>>, app: &AppHandle, user_id: &str) -> AResult<Value> {
        let uid = crate::hongguo::account_client::valid_numeric_id(user_id, 5, 30);
        if uid.is_empty() {
            return Err(AccountError::new("创作者编号无效"));
        }
        let (client, current) = {
            let mut guard = shared.lock().await;
            guard.ensure_restored(app).await;
            let Some((creds, _)) = guard.signed_in_creds() else {
                return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号后查看创作者主页" }));
            };
            (guard.client.clone(), creds)
        };
        let params = kv(&[("target_user_id", &uid), ("user_id", &uid)]);
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            preserve_fields: Some(vec!["user_id".into()]),
            ..Default::default()
        };
        let identity = resolve_identity_for(&client, &current, "账号设备初始化超时，请重试").await?;
        let raw = account_json(&client, &current, &identity, "/reading/user/profile/get/v", &params, &opts).await?;
        let creator = parse_creator_profile(&raw)?;
        let guard = shared.lock().await;
        Ok(guard.public_account(json!({
            "creator": creator,
            "profile": creator,
            "data": creator,
        })))
    }

    async fn get_user_works_unlocked(shared: Arc<tokio::sync::Mutex<Self>>, app: &AppHandle, user_id: &str, cursor: &str) -> AResult<Value> {
        let uid = crate::hongguo::account_client::valid_numeric_id(user_id, 5, 30);
        if uid.is_empty() {
            return Err(AccountError::new("创作者编号无效"));
        }
        let (client, current) = {
            let mut guard = shared.lock().await;
            guard.ensure_restored(app).await;
            let Some((creds, _)) = guard.signed_in_creds() else {
                return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号后查看创作者作品" }));
            };
            (guard.client.clone(), creds)
        };
        let cursor_text = if cursor.is_empty() { "0".to_string() } else { cursor.to_string() };
        let params = kv(&[
            ("target_user_id", &uid),
            ("tab_type", "1"),
            ("sub_tab_type", "0"),
            ("profile_user_type", "1"),
            ("count", "20"),
            ("cursor", &cursor_text),
            ("sort", "0"),
            ("is_video_tab_comment", "1"),
        ]);
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let identity = resolve_identity_for(&client, &current, "账号设备初始化超时，请重试").await?;
        let raw = account_json(&client, &current, &identity, "/novel/commentapi/user/profile/v1/", &params, &opts).await?;
        let page = parse_creator_works(&raw)?;
        let guard = shared.lock().await;
        Ok(guard.public_account(page))
    }

    async fn set_follow_user(&mut self, app: &AppHandle, options: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, profile)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let obj = obj_of(Some(options));
        let uid = crate::hongguo::account_client::valid_numeric_id(&text_of(obj.get("userId")), 5, 30);
        if uid.is_empty() {
            return Err(AccountError::new("创作者编号无效"));
        }
        if profile.id == uid {
            return Err(AccountError::new("不能关注自己"));
        }
        let following = obj
            .get("follow")
            .or_else(|| obj.get("following"))
            .map(|v| crate::hongguo::account_client::value_truthy(Some(v)))
            .unwrap_or(true);
        let payload = build_follow_user_payload(&uid, following)?;
        let opts = AccountJsonOptions {
            host: Some(LQ_HOST),
            ..Default::default()
        };
        let raw = self
            .account_json_value(&current, "/novel/commentapi/comment/do_action/v1/", &[], Some(&payload), opts)
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, if following { "关注失败" } else { "取消关注失败" })?;
        Ok(json!({ "success": true, "following": following }))
    }

    async fn create_folder(&mut self, app: &AppHandle, name: &str) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let payload = crate::hongguo::account_client::build_create_folder_payload(name)?;
        let raw = self
            .account_json_value(
                &current,
                "/reading/distribution/bookshelf_folder/update/v1/",
                &[],
                Some(&payload),
                AccountJsonOptions::default(),
            )
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, "新建收藏夹失败")?;
        self.favorites(app).await
    }

    async fn rename_folder(&mut self, app: &AppHandle, folder_id: &str, name: &str) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let payload_text = build_rename_folder_payload(folder_id, name)?;
        let opts = AccountJsonOptions {
            body: Some(&payload_text),
            ..Default::default()
        };
        let raw = self
            .request_account_json(
                &current,
                "/reading/distribution/bookshelf_folder/update/v1/",
                &[],
                &opts,
            )
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, "重命名收藏夹失败")?;
        self.favorites(app).await
    }

    async fn delete_folders(&mut self, app: &AppHandle, folder_ids: &Value) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, _)) = self.signed_in_creds() else {
            return Ok(json!({ "success": false, "signedIn": false, "error": "请先登录红果账号" }));
        };
        let ids: Vec<Value> = match folder_ids {
            Value::Array(arr) => arr.clone(),
            Value::Null => Vec::new(),
            other => vec![other.clone()],
        };
        let payload_text = build_delete_folders_payload(&ids)?;
        let opts = AccountJsonOptions {
            body: Some(&payload_text),
            ..Default::default()
        };
        let raw = self
            .request_account_json(
                &current,
                "/reading/distribution/bookshelf_folder/update/v1/",
                &[],
                &opts,
            )
            .await?;
        crate::hongguo::account_client::assert_ok_code(&raw, "删除收藏夹失败")?;
        self.favorites(app).await
    }
}

fn valid_request_id(raw: &str) -> bool {
    let len = raw.len();
    (16..=64).contains(&len)
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn delete_public_view(
    kind: &str,
    series_id: &str,
    comment_id: &str,
    can_delete: bool,
    entry: Option<&Value>,
) -> Value {
    let mut out = Map::new();
    out.insert("kind".into(), json!(kind));
    out.insert("seriesId".into(), json!(series_id));
    out.insert("commentId".into(), json!(comment_id));
    out.insert("canDelete".into(), json!(can_delete));
    let state = entry
        .and_then(|e| e.get("state"))
        .and_then(Value::as_str)
        .unwrap_or("unobserved");
    out.insert("state".into(), json!(state));
    if let Some(rid) = entry.and_then(|e| e.get("requestId")).and_then(Value::as_str) {
        out.insert("requestId".into(), json!(rid));
    }
    Value::Object(out)
}

impl AccountService {
    async fn publish_social(
        &mut self,
        app: &AppHandle,
        options: &Value,
        attempts: &std::sync::Mutex<HashMap<String, Value>>,
    ) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, profile)) = self.signed_in_creds() else {
            return Err(AccountError::new("请先登录红果账号"));
        };
        let obj = obj_of(Some(options));
        let kind = text_of(obj.get("kind"));
        let request_id = text_of(obj.get("requestId"));
        if !valid_request_id(&request_id) {
            return Err(AccountError::new("发送标识无效"));
        }
        let built = build_publish_payload(options)?;
        let body_text = built.body.to_string();
        let fingerprint = format!("{}\0{}", profile.id, body_text);
        {
            let map = attempts.lock().unwrap_or_else(|e| e.into_inner());
            for entry in map.values() {
                if entry.get("fingerprint").and_then(Value::as_str) == Some(fingerprint.as_str()) {
                    if let Some(receipt) = entry.get("receipt") {
                        if receipt.get("state").and_then(Value::as_str) != Some("rejected") {
                            return Ok(receipt.clone());
                        }
                    }
                }
            }
            if map.contains_key(&request_id) {
                return Err(AccountError::new("该发送标识已使用，请重新编辑内容"));
            }
            if map.len() >= 200 {
                return Err(AccountError::new("本次会话发送次数已达上限"));
            }
        }
        let identity = self.resolve_identity(&current).await?;
        let unknown = publish_receipt_from_response(None, &kind);
        {
            let mut map = attempts.lock().unwrap_or_else(|e| e.into_inner());
            map.insert(
                request_id.clone(),
                json!({ "fingerprint": fingerprint, "receipt": unknown.clone() }),
            );
        }
        let is_review = kind == "reviews" || kind == "review-replies";
        let opts = AccountJsonOptions {
            body: Some(&body_text),
            extra_headers: if is_review {
                vec![
                    ("comment-source".into(), "1".into()),
                    ("server-channel".into(), "34".into()),
                ]
            } else {
                vec![
                    ("comment-source".into(), "4".into()),
                    ("server-channel".into(), "18".into()),
                ]
            },
            preserve_fields: Some(vec![
                "comment_id".into(),
                "reply_id".into(),
                "review_id".into(),
                "user_id".into(),
            ]),
            ..Default::default()
        };
        let receipt = match account_json(&self.client, &current, &identity, &built.path, &[], &opts).await {
            Ok(root) => publish_receipt_from_response(Some(&root), &kind),
            Err(_) => unknown,
        };
        {
            let mut map = attempts.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = map.get_mut(&request_id) {
                if let Some(obj) = entry.as_object_mut() {
                    obj.insert("receipt".into(), receipt.clone());
                }
            }
        }
        Ok(receipt)
    }

    async fn delete_social_comment(
        &mut self,
        app: &AppHandle,
        options: &Value,
        journal: &std::sync::Mutex<HashMap<String, Value>>,
    ) -> AResult<Value> {
        self.ensure_restored(app).await;
        let Some((current, profile)) = self.signed_in_creds() else {
            return Err(AccountError::new("请先登录红果账号"));
        };
        let obj = obj_of(Some(options));
        let kind = text_of(obj.get("kind"));
        let series_id = text_of(obj.get("seriesId"));
        let comment_id = text_of(obj.get("commentId"));
        let author_id = text_of(obj.get("authorId"));
        let request_id = text_of(obj.get("requestId"));
        let kinds = ["comments", "replies", "danmaku", "reviews", "review-replies"];
        if !kinds.contains(&kind.as_str()) {
            return Err(AccountError::new("评论管理参数无效"));
        }
        let sid = valid_numeric_id(&series_id, 8, 29);
        let cid = valid_numeric_id(&comment_id, 5, 30);
        let author = valid_numeric_id(&author_id, 5, 29);
        if sid.is_empty() || cid.is_empty() || author.is_empty() {
            return Err(AccountError::new("评论对象无效，请刷新列表"));
        }
        if !valid_request_id(&request_id) {
            return Err(AccountError::new("删除操作标识无效"));
        }
        if author != profile.id {
            return Err(AccountError::new("只能删除当前红果账号本人发布的内容"));
        }
        let key = format!("{}\0{}\0{}\0{}", profile.id, kind, sid, cid);
        {
            let map = journal.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(entry) = map.get(&key) {
                let state = entry
                    .get("state")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown");
                let same_request =
                    entry.get("requestId").and_then(Value::as_str) == Some(request_id.as_str());
                if state == "accepted" || state == "unknown" || same_request {
                    return Ok(delete_public_view(&kind, &sid, &cid, true, Some(entry)));
                }
            }
            if map.len() >= 256 {
                return Err(AccountError::new("评论操作记录已满，未发送删除"));
            }
        }
        let payload = build_delete_comment_payload(&kind, &cid)?;
        let body_text = payload.to_string();
        let identity = self.resolve_identity(&current).await?;
        {
            let mut map = journal.lock().unwrap_or_else(|e| e.into_inner());
            map.insert(
                key.clone(),
                json!({ "state": "unknown", "requestId": request_id }),
            );
        }
        let opts = AccountJsonOptions {
            body: Some(&body_text),
            preserve_fields: Some(vec!["comment_id".into(), "error_code".into()]),
            ..Default::default()
        };
        let state = match account_json(
            &self.client,
            &current,
            &identity,
            "/novel/commentapi/comment/del/v1/",
            &[],
            &opts,
        )
        .await
        {
            Ok(root) => delete_receipt_from_response(&root, &cid),
            Err(_) => "unknown",
        };
        let entry = {
            let mut map = journal.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(row) = map.get_mut(&key) {
                if let Some(obj) = row.as_object_mut() {
                    obj.insert("state".into(), json!(state));
                }
                row.clone()
            } else {
                json!({ "state": state, "requestId": request_id })
            }
        };
        Ok(delete_public_view(&kind, &sid, &cid, true, Some(&entry)))
    }

    async fn delete_social_comment_status(
        &mut self,
        app: &AppHandle,
        options: &Value,
        journal: &std::sync::Mutex<HashMap<String, Value>>,
    ) -> AResult<Value> {
        self.ensure_restored(app).await;
        let obj = obj_of(Some(options));
        let kind = text_of(obj.get("kind"));
        let series_id = text_of(obj.get("seriesId"));
        let comment_id = text_of(obj.get("commentId"));
        let author_id = text_of(obj.get("authorId"));
        let kinds = ["comments", "replies", "danmaku", "reviews", "review-replies"];
        if !kinds.contains(&kind.as_str()) {
            return Err(AccountError::new("评论管理参数无效"));
        }
        let sid = valid_numeric_id(&series_id, 8, 29);
        let cid = valid_numeric_id(&comment_id, 5, 30);
        let author = valid_numeric_id(&author_id, 5, 29);
        if sid.is_empty() || cid.is_empty() || author.is_empty() {
            return Err(AccountError::new("评论对象无效，请刷新列表"));
        }
        let Some((_, profile)) = self.signed_in_creds() else {
            return Ok(delete_public_view(&kind, &sid, &cid, false, None));
        };
        if author != profile.id {
            return Ok(delete_public_view(&kind, &sid, &cid, false, None));
        }
        let key = format!("{}\0{}\0{}\0{}", profile.id, kind, sid, cid);
        let map = journal.lock().unwrap_or_else(|e| e.into_inner());
        let entry = map.get(&key);
        Ok(delete_public_view(&kind, &sid, &cid, true, entry))
    }
}

fn valid_digits(sid: &str) -> bool {
    !sid.is_empty() && sid.len() <= 30 && sid.bytes().all(|b| b.is_ascii_digit())
}

// ===== 后台恢复校验 =====

fn schedule_background_verify(app: AppHandle, saved: Credentials, token_gen: u64) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AccountState>();
        let shared = state.service.clone();
        let client = {
            let guard = shared.lock().await;
            guard.client.clone()
        };
        let creds_for_verify = saved.clone();
        let client_for_verify = client.clone();
        let result = match tokio::time::timeout(Duration::from_millis(12_000), async move {
            verify_credentials(
                &client_for_verify,
                &creds_for_verify,
                "账号设备初始化超时，请重试",
            )
            .await
        })
        .await
        {
            Err(_) => Err(AccountError::new("登录态验证超时")),
            Ok(r) => r,
        };
        let mut guard = shared.lock().await;
        if guard.generation != token_gen {
            return;
        }
        match result {
            Ok(next_profile) => {
                guard.profile = Some(next_profile.clone());
                if let Some(creds) = guard.credentials.as_mut() {
                    creds.profile = Some(next_profile.clone());
                }
                let _ = save_session_file(&guard.file_path, &saved, Some(&next_profile));
            }
            Err(error) => {
                let message = safe_message(&error, "");
                if matches_expired_message(&message) {
                    guard.credentials = None;
                    guard.profile = None;
                    guard.history.clear();
                    guard.history_loaded = false;
                    guard.restored = true;
                    let _ = clear_session_file(&guard.file_path);
                    let _ = app.emit("account-updated", json!({ "signedIn": false }));
                }
            }
        }
    });
}

// ===== 官网登录窗口 =====

fn is_allowed_login_url(url: &Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    if host == "hongguoduanju.com" || host.ends_with(".hongguoduanju.com") {
        return true;
    }
    host == "open.douyin.com" && url.path().starts_with("/platform/oauth/")
}

fn close_web_login_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(WEB_LOGIN_LABEL) {
        let _ = win.clear_all_browsing_data();
        let _ = win.close();
    }
}

fn clear_web_login_cookies(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(WEB_LOGIN_LABEL) {
        // 若窗口正在显示登录页，清空浏览数据即可；不要关闭用户正在使用的登录窗口。
        if let Err(err) = win.clear_all_browsing_data() {
            return Err(err.to_string());
        }
    }
    Ok(())
}

fn emit_account_updated(app: &AppHandle, payload: Value) {
    let _ = app.emit("account-updated", payload);
}

// ===== 常用命令 =====

#[tauri::command]
pub async fn hg_native_get_account_status(
    app: AppHandle,
) -> Value {
    let state = app.state::<AccountState>();
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    svc.status(&app).await
}

#[tauri::command]
pub async fn hg_native_logout_account(
    app: AppHandle,
) -> Value {
    let state = app.state::<AccountState>();
    close_web_login_window(&app);
    let result = {
        let shared = state.service.clone();
        let mut svc = shared.lock().await;
        svc.logout().await
    };
    if result.get("success").and_then(Value::as_bool) == Some(true) {
        let mut warning = String::new();
        if let Err(err) = clear_web_login_cookies(&app) {
            warning = format!("账号已退出，但浏览器 Cookie 清理失败：{}", safe_message_str(&err, ""));
        }
        emit_account_updated(&app, json!({ "signedIn": false }));
        if !warning.is_empty() {
            let mut out = result.as_object().cloned().unwrap_or_default();
            out.insert("warning".into(), json!(warning));
            return Value::Object(out);
        }
    }
    result
}

// ===== 旧版账号宿主 API（纯 Rust 适配 AccountService，保持原前端协议） =====

fn legacy_account_status_from(raw: &Value) -> Value {
    let signed = raw.get("signedIn").and_then(Value::as_bool).unwrap_or(false);
    let account = raw.get("account");
    let id = account
        .and_then(|a| a.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let nickname = account
        .and_then(|a| a.get("nickname"))
        .and_then(Value::as_str)
        .unwrap_or("");
    json!({
        "success": true,
        "authenticated": signed,
        "phase": if signed { "authenticated" } else { "idle" },
        "displayName": nickname,
        "userId": id,
        "writeReady": signed,
        "retryAfter": 0,
        "sessionSaved": true,
        "sessionNotice": "",
        "rememberLogin": true,
        "loginAvailable": true,
    })
}

fn is_mainland_mobile(raw: &str) -> bool {
    raw.len() == 11 && raw.starts_with('1') && raw.bytes().all(|b| b.is_ascii_digit())
}

#[tauri::command]
pub async fn hg_native_account_host_status(app: AppHandle) -> Value {
    let service = app.state::<AccountState>().service.clone();
    let raw = {
        let mut svc = service.lock().await;
        svc.status(&app).await
    };
    legacy_account_status_from(&raw)
}

#[tauri::command]
pub async fn hg_native_account_host_logout(app: AppHandle) -> Value {
    let service = app.state::<AccountState>().service.clone();
    let result = {
        let mut svc = service.lock().await;
        svc.logout().await
    };
    if result.get("success").and_then(Value::as_bool) == Some(true) {
        emit_account_updated(&app, json!({ "signedIn": false }));
        legacy_account_status_from(&result)
    } else {
        json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": result
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("退出登录失败"),
        })
    }
}

#[tauri::command]
pub async fn hg_native_account_host_qr_start(app: AppHandle) -> Value {
    let service = app.state::<AccountState>().service.clone();
    let mut svc = service.lock().await;
    let current = svc.status(&app).await;
    if current.get("signedIn").and_then(Value::as_bool) == Some(true) {
        return json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": "当前账号已登录；扫码不会替换已有账号。",
        });
    }
    match svc.start_login().await {
        Ok(v) => json!({
            "success": true,
            "authenticated": false,
            "phase": "waiting",
            "identityVerified": false,
            "pending": true,
            "sessionId": v.get("loginId").cloned().unwrap_or(Value::Null),
            "qrImage": v.get("image").cloned().unwrap_or(Value::Null),
            "qrText": "",
            "expiresIn": v.get("expiresIn").cloned().unwrap_or(json!(180)),
        }),
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "无法获取登录二维码"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_account_host_qr_poll(app: AppHandle, session_id: Option<Value>) -> Value {
    let sid = text_of(session_id.as_ref());
    let service = app.state::<AccountState>().service.clone();
    let mut svc = service.lock().await;
    match svc.poll_login(&sid).await {
        Ok(v) => {
            if v.get("signedIn").and_then(Value::as_bool) == Some(true) {
                let mut status = legacy_account_status_from(&v);
                if let Some(obj) = status.as_object_mut() {
                    obj.insert("phase".into(), json!("confirmed"));
                    obj.insert("identityVerified".into(), json!(true));
                    obj.insert("pending".into(), json!(false));
                }
                emit_account_updated(&app, json!({ "signedIn": true }));
                return status;
            }
            match v.get("status").and_then(Value::as_str).unwrap_or("") {
                "expired" => json!({
                    "success": true,
                    "authenticated": false,
                    "phase": "expired",
                    "identityVerified": false,
                    "pending": false,
                    "message": "二维码已失效，请重新获取",
                }),
                "cancelled" => json!({
                    "success": true,
                    "authenticated": false,
                    "phase": "cancelled",
                    "identityVerified": false,
                    "pending": false,
                }),
                _ => json!({
                    "success": true,
                    "authenticated": false,
                    "phase": "waiting",
                    "identityVerified": false,
                    "pending": true,
                }),
            }
        }
        Err(err) => json!({
            "success": true,
            "authenticated": false,
            "phase": "error",
            "identityVerified": false,
            "pending": false,
            "message": safe_message(&err, "扫码状态读取失败"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_account_host_qr_cancel(app: AppHandle, session_id: Option<Value>) -> Value {
    let sid = text_of(session_id.as_ref());
    let service = app.state::<AccountState>().service.clone();
    let mut svc = service.lock().await;
    svc.cancel_login(&sid);
    json!({
        "success": true,
        "phase": "cancelled",
        "authenticated": false,
        "identityVerified": false,
        "pending": false,
    })
}

#[tauri::command]
pub async fn hg_native_account_host_qr_commit(app: AppHandle, session_id: Option<Value>) -> Value {
    let _ = session_id;
    let service = app.state::<AccountState>().service.clone();
    let raw = {
        let mut svc = service.lock().await;
        svc.status(&app).await
    };
    if raw.get("signedIn").and_then(Value::as_bool) == Some(true) {
        legacy_account_status_from(&raw)
    } else {
        json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": "扫码账号尚未核验，原登录已保留。",
        })
    }
}

#[tauri::command]
pub async fn hg_native_account_host_send_code(app: AppHandle, phone: Option<Value>) -> Value {
    let phone_text = text_of(phone.as_ref()).trim().to_string();
    if !is_mainland_mobile(&phone_text) {
        return json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": "请输入中国大陆 11 位手机号",
        });
    }
    let service = app.state::<AccountState>().service.clone();
    let mut svc = service.lock().await;
    let current = svc.status(&app).await;
    if current.get("signedIn").and_then(Value::as_bool) == Some(true) {
        return json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": "请先退出当前账号",
        });
    }
    match svc.send_sms_code("86", &phone_text).await {
        Ok(v) => {
            if v.get("success").and_then(Value::as_bool) == Some(false) {
                return v;
            }
            if v.get("status").and_then(Value::as_str) == Some("cancelled") {
                return json!({
                    "success": false,
                    "code": "ACCOUNT_HOST_REJECTED",
                    "error": "已取消登录",
                });
            }
            json!({
                "success": true,
                "authenticated": false,
                "phase": "code_sent",
                "displayName": "",
                "userId": "",
                "writeReady": false,
                "retryAfter": v.get("retryAfter").cloned().unwrap_or(json!(60)),
                "regionCode": v.get("regionCode").cloned().unwrap_or(json!("86")),
                "sessionSaved": true,
                "sessionNotice": "",
                "loginAvailable": true,
            })
        }
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "发送验证码失败，可在手机红果 App 获取验证码后直接填回此处登录"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_account_host_login(
    app: AppHandle,
    phone: Option<Value>,
    code: Option<Value>,
) -> Value {
    let phone_text = text_of(phone.as_ref()).trim().to_string();
    if !is_mainland_mobile(&phone_text) {
        return json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": "请输入中国大陆 11 位手机号",
        });
    }
    let code_text = text_of(code.as_ref()).trim().to_string();
    if !(4..=8).contains(&code_text.len()) || !code_text.bytes().all(|b| b.is_ascii_digit()) {
        return json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": "请输入 4–8 位短信验证码",
        });
    }
    let service = app.state::<AccountState>().service.clone();
    let mut svc = service.lock().await;
    match svc.login_with_sms("86", &phone_text, &code_text).await {
        Ok(v) => {
            if v.get("signedIn").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
                return legacy_account_status_from(&v);
            }
            if v.get("status").and_then(Value::as_str) == Some("mfa_required") {
                return json!({
                    "success": true,
                    "authenticated": false,
                    "phase": "verification_required",
                    "displayName": "",
                    "userId": "",
                    "writeReady": false,
                    "retryAfter": 0,
                    "verification": v.get("verification").cloned().unwrap_or(Value::Null),
                    "sessionSaved": true,
                    "sessionNotice": "",
                    "loginAvailable": true,
                });
            }
            if v.get("status").and_then(Value::as_str) == Some("cancelled") {
                return json!({
                    "success": false,
                    "code": "ACCOUNT_HOST_REJECTED",
                    "error": "已取消登录",
                });
            }
            if v.get("success").and_then(Value::as_bool) == Some(false) {
                return v;
            }
            legacy_account_status_from(&v)
        }
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "登录失败"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_account_host_continue(app: AppHandle) -> Value {
    let service = app.state::<AccountState>().service.clone();
    let mut svc = service.lock().await;
    match svc.verify_sms_mfa().await {
        Ok(v) => {
            if v.get("signedIn").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
                return legacy_account_status_from(&v);
            }
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                match v.get("status").and_then(Value::as_str) {
                    Some("pending") => {
                        return json!({
                            "success": true,
                            "authenticated": false,
                            "phase": "verification_required",
                            "identityVerified": false,
                            "pending": true,
                            "displayName": "",
                            "userId": "",
                            "writeReady": false,
                            "retryAfter": 0,
                            "sessionSaved": true,
                            "sessionNotice": "",
                            "loginAvailable": true,
                        })
                    }
                    Some("expired") => {
                        return json!({
                            "success": false,
                            "code": "ACCOUNT_HOST_REJECTED",
                            "error": "验证已过期，请重新登录",
                        })
                    }
                    _ => {}
                }
            }
            v
        }
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "验证尚未完成"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_publish_social(app: AppHandle, payload: Option<Value>) -> Value {
    let Some(value) = payload.as_ref().filter(|v| v.is_object()) else {
        return json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "发布内容无效" });
    };
    let state = app.state::<AccountState>();
    let service = state.service.clone();
    let attempts = state.social_attempts.clone();
    let result = {
        let mut svc = service.lock().await;
        svc.publish_social(&app, value, &attempts).await
    };
    match result {
        Ok(receipt) => {
            let mut out = receipt.as_object().cloned().unwrap_or_default();
            out.insert("success".into(), json!(true));
            Value::Object(out)
        }
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "发布失败，请稍后重试"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_delete_social_comment(app: AppHandle, payload: Option<Value>) -> Value {
    let Some(value) = payload.as_ref().filter(|v| v.is_object()) else {
        return json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "删除内容无效" });
    };
    let state = app.state::<AccountState>();
    let service = state.service.clone();
    let journal = state.delete_journal.clone();
    let result = {
        let mut svc = service.lock().await;
        svc.delete_social_comment(&app, value, &journal).await
    };
    match result {
        Ok(view) => {
            let mut out = view.as_object().cloned().unwrap_or_default();
            out.insert("success".into(), json!(true));
            let state_text = out
                .get("state")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string();
            let message = match state_text.as_str() {
                "accepted" => "已删除",
                "rejected" => "红果未接受此次删除，请稍后在手机红果核对",
                _ => "删除结果尚未确认，请先在手机红果核对",
            };
            out.insert("message".into(), json!(message));
            Value::Object(out)
        }
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "删除失败"),
        }),
    }
}

#[tauri::command]
pub async fn hg_native_delete_social_comment_status(app: AppHandle, payload: Option<Value>) -> Value {
    let Some(value) = payload.as_ref().filter(|v| v.is_object()) else {
        return json!({ "success": false, "code": "ACCOUNT_HOST_INVALID", "error": "删除状态无效" });
    };
    let state = app.state::<AccountState>();
    let service = state.service.clone();
    let journal = state.delete_journal.clone();
    let result = {
        let mut svc = service.lock().await;
        svc.delete_social_comment_status(&app, value, &journal).await
    };
    match result {
        Ok(view) => {
            let mut out = view.as_object().cloned().unwrap_or_default();
            out.insert("success".into(), json!(true));
            Value::Object(out)
        }
        Err(err) => json!({
            "success": false,
            "code": "ACCOUNT_HOST_REJECTED",
            "error": safe_message(&err, "读取删除状态失败"),
        }),
    }
}

// ===== 旧版会话能力命令 =====

#[tauri::command]
pub async fn hg_native_publish_account_interaction(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.publish_interaction(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_like_account_interaction(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.like_interaction(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_delete_account_interaction(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.delete_interaction(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_account_history(
    app: AppHandle,
    options: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let refresh = options
        .as_ref()
        .and_then(|o| o.get("refresh"))
        .and_then(Value::as_bool)
        == Some(true);
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.history(&app, refresh).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_account_favorites(
    app: AppHandle,
    _options: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.favorites(&app).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_account_likes(
    app: AppHandle,
    options: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let offset = options
        .as_ref()
        .and_then(|o| o.get("offset"))
        .map(|v| crate::hongguo::account_client::js_number(Some(v)))
        .unwrap_or(0.0);
    let shared = state.service.clone();
    match AccountService::get_likes_unlocked(shared, &app, offset).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_account_reservations(
    app: AppHandle,
    options: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let has_keys = options
        .as_ref()
        .and_then(Value::as_object)
        .map_or(false, |o| !o.is_empty());
    let shared = state.service.clone();
    if has_keys {
        let opts = options.unwrap_or_else(|| json!({}));
        match AccountService::get_reservations_unlocked(shared, &app, &opts).await {
            Ok(v) => v,
            Err(e) => err_failure(e),
        }
    } else {
        let mut svc = shared.lock().await;
        svc.reservations(&app).await
    }
}

#[tauri::command]
pub async fn hg_native_get_account_message_unread(
    app: AppHandle,
) -> Value {
    let state = app.state::<AccountState>();
    let shared = state.service.clone();
    match AccountService::get_message_unread_unlocked(shared, &app).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_account_messages(
    app: AppHandle,
    options: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let opts = options.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    match AccountService::get_messages_unlocked(shared, &app, &opts).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_creator_profile(
    app: AppHandle,
    user_id: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let uid = text_of(user_id.as_ref());
    let shared = state.service.clone();
    match AccountService::get_user_profile_unlocked(shared, &app, &uid).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_get_creator_works(
    app: AppHandle,
    user_id: Option<Value>,
    cursor: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let uid = text_of(user_id.as_ref());
    let cursor_text = match cursor.as_ref() {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    };
    let shared = state.service.clone();
    match AccountService::get_user_works_unlocked(shared, &app, &uid, &cursor_text).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_set_account_favorite(
    app: AppHandle,
    series_id: Option<Value>,
    favorite: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let (sid, add) = match series_id.as_ref() {
        Some(Value::Object(obj)) => {
            let sid = text_of(obj.get("seriesId"));
            let sid = if sid.is_empty() { text_of(obj.get("series_id")) } else { sid };
            let add = obj.get("add").and_then(Value::as_bool).unwrap_or(true);
            (sid, add)
        }
        Some(other) => {
            let add = favorite.as_ref().and_then(Value::as_bool).unwrap_or(true);
            (text_of(Some(other)), add)
        }
        None => (String::new(), true),
    };
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.set_favorite(&app, &sid, add).await {
        Ok(v) => {
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
            }
            v
        }
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_move_account_favorite(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.move_favorite(&app, &options).await {
        Ok(v) => {
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
            }
            v
        }
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_create_account_folder(
    app: AppHandle,
    name: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let name_text = text_of(name.as_ref());
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.create_folder(&app, &name_text).await {
        Ok(v) => {
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
            }
            v
        }
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_rename_account_folder(
    app: AppHandle,
    folder_id: Option<Value>,
    name: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let fid = text_of(folder_id.as_ref());
    let name_text = text_of(name.as_ref());
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.rename_folder(&app, &fid, &name_text).await {
        Ok(v) => {
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
            }
            v
        }
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_delete_account_folders(
    app: AppHandle,
    folder_ids: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let ids = folder_ids.unwrap_or(Value::Null);
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.delete_folders(&app, &ids).await {
        Ok(v) => {
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                emit_account_updated(&app, json!({ "signedIn": true }));
            }
            v
        }
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_set_series_like(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.set_series_like(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_upload_account_progress(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.upload_progress(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_set_series_reservation(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.set_reservation(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_delete_account_reservations(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let ids = payload.unwrap_or(Value::Null);
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.delete_reservations(&app, &ids).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_set_follow_creator(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let options = payload.unwrap_or_else(|| json!({}));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.set_follow_user(&app, &options).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

// ===== 官网扫码（原生接口）+ 短信登录命令 =====

#[tauri::command]
pub async fn hg_native_start_account_login(
    app: AppHandle,
) -> Value {
    let state = app.state::<AccountState>();
    close_web_login_window(&app);
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    svc.cancel_login("");
    drop(svc);
    let _ = clear_web_login_cookies(&app);
    let mut svc = shared.lock().await;
    match svc.start_login().await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_poll_account_login(
    app: AppHandle,
    login_id: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let id = text_of(login_id.as_ref());
    let shared = state.service.clone();
    let result = {
        let mut svc = shared.lock().await;
        match svc.poll_login(&id).await {
            Ok(v) => v,
            Err(e) => err_failure(e),
        }
    };
    if result.get("success").and_then(Value::as_bool) == Some(false) {
        let _ = clear_web_login_cookies(&app);
    }
    if result.get("status").and_then(Value::as_str) == Some("signed-in") {
        emit_account_updated(&app, json!({ "signedIn": true }));
    }
    result
}

#[tauri::command]
pub async fn hg_native_cancel_account_login(
    app: AppHandle,
    login_id: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let id = text_of(login_id.as_ref());
    let shared = state.service.clone();
    let result = {
        let mut svc = shared.lock().await;
        svc.cancel_login(&id)
    };
    let _ = clear_web_login_cookies(&app);
    result
}

#[tauri::command]
pub async fn hg_native_open_account_web_login(
    app: AppHandle,
) -> Value {
    let state = app.state::<AccountState>();
    if let Some(win) = app.get_webview_window(WEB_LOGIN_LABEL) {
        let _ = win.set_focus();
        return json!({ "success": true });
    }
    {
        let shared = state.service.clone();
        let mut svc = shared.lock().await;
        svc.cancel_login("");
    }
    let url = match Url::parse(WEB_LOGIN_URL) {
        Ok(u) => u,
        Err(_) => return json!({ "success": false, "error": "登录地址无效" }),
    };
    let data_dir = app
        .path()
        .app_local_data_dir()
        .map(|dir| dir.join("account-login-webview"))
        .ok();
    let app_for_window = app.clone();
    let mut builder = tauri::WebviewWindowBuilder::new(&app, WEB_LOGIN_LABEL, tauri::WebviewUrl::External(url))
        .title("红果官网登录")
        .inner_size(1000.0, 760.0)
        .center()
        .on_navigation(|url| is_allowed_login_url(url))
        .on_new_window(move |url, _features| {
            if is_allowed_login_url(&url) {
                let handle = app_for_window.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(win) = handle.get_webview_window(WEB_LOGIN_LABEL) {
                        let _ = win.navigate(url);
                    }
                });
            }
            tauri::webview::NewWindowResponse::<tauri::Wry>::Deny
        });
    if let Some(dir) = data_dir {
        let _ = std::fs::create_dir_all(&dir);
        builder = builder.data_directory(dir);
    }
    if let Err(err) = builder.build() {
        return json!({ "success": false, "error": safe_message_str(&format!("打开红果官网登录失败：{}", err), "打开红果官网登录失败") });
    }
    spawn_web_login_observer(app.clone(), state.service.clone());
    json!({ "success": true })
}

fn spawn_web_login_observer(app: AppHandle, shared: Arc<tokio::sync::Mutex<AccountService>>) {
    tauri::async_runtime::spawn(async move {
        let Ok(url) = Url::parse(WEB_LOGIN_URL) else {
            return;
        };
        loop {
            tokio::time::sleep(Duration::from_millis(700)).await;
            let Some(win) = app.get_webview_window(WEB_LOGIN_LABEL) else {
                let mut svc = shared.lock().await;
                svc.cancel_login("");
                break;
            };
            let cookies = match win.cookies_for_url(url.clone()) {
                Ok(c) => c,
                Err(_) => continue,
            };
            let has_session = cookies
                .iter()
                .any(|c| (c.name() == "sessionid" || c.name() == "sessionid_ss") && !c.value().is_empty());
            if !has_session {
                continue;
            }
            let cookie_header = cookies
                .iter()
                .filter(|c| !c.name().is_empty() && !c.value().is_empty())
                .map(|c| format!("{}={}", c.name(), c.value()))
                .collect::<Vec<_>>()
                .join("; ");
            let result = {
                let mut svc = shared.lock().await;
                svc.complete_web_login(&cookie_header).await
            };
            match result {
                Ok(value) => {
                    if value.get("success").and_then(Value::as_bool) == Some(false) {
                        let message = value
                            .get("error")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                            .unwrap_or("账号验证失败，请重试");
                        emit_account_updated(&app, json!({ "error": safe_message_str(message, "账号验证失败，请重试") }));
                        continue;
                    }
                    if value.get("status").and_then(Value::as_str) == Some("signed-in") {
                        emit_account_updated(&app, json!({ "signedIn": true }));
                        let _ = win.clear_all_browsing_data();
                        let _ = win.close();
                        break;
                    }
                }
                Err(err) => {
                    emit_account_updated(&app, json!({ "error": safe_message(&err, "账号验证失败，请重试") }));
                }
            }
        }
    });
}

#[tauri::command]
pub async fn hg_native_send_account_sms_code(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    close_web_login_window(&app);
    let obj = obj_of(payload.as_ref());
    let region_code = {
        let v = text_of(obj.get("regionCode"));
        if v.is_empty() { "86".to_string() } else { v }
    };
    let phone = text_of(obj.get("phone"));
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    match svc.send_sms_code(&region_code, &phone).await {
        Ok(v) => v,
        Err(e) => err_failure(e),
    }
}

#[tauri::command]
pub async fn hg_native_login_account_sms(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    close_web_login_window(&app);
    let obj = obj_of(payload.as_ref());
    let region_code = {
        let v = text_of(obj.get("regionCode"));
        if v.is_empty() { "86".to_string() } else { v }
    };
    let phone = text_of(obj.get("phone"));
    let code = text_of(obj.get("code"));
    let shared = state.service.clone();
    let result = {
        let mut svc = shared.lock().await;
        match svc.login_with_sms(&region_code, &phone, &code).await {
            Ok(v) => v,
            Err(e) => err_failure(e),
        }
    };
    if result.get("status").and_then(Value::as_str) == Some("signed-in") {
        emit_account_updated(&app, json!({ "signedIn": true }));
    }
    result
}

#[tauri::command]
pub async fn hg_native_verify_account_sms_mfa(
    app: AppHandle,
) -> Value {
    let state = app.state::<AccountState>();
    let shared = state.service.clone();
    let result = {
        let mut svc = shared.lock().await;
        match svc.verify_sms_mfa().await {
            Ok(v) => v,
            Err(e) => err_failure(e),
        }
    };
    if result.get("status").and_then(Value::as_str) == Some("signed-in") {
        emit_account_updated(&app, json!({ "signedIn": true }));
    }
    result
}

#[tauri::command]
pub async fn hg_native_cancel_account_sms_login(app: AppHandle) -> Value {
    let state = app.state::<AccountState>();
    let shared = state.service.clone();
    let mut svc = shared.lock().await;
    svc.cancel_sms_login()
}

// ===== 打开官方收藏 / APP 观看记录 =====

fn extract_play_series_id(payload: Option<&Value>) -> String {
    match payload {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Object(obj)) => {
            let mut sid = text_of(obj.get("seriesId"));
            if sid.is_empty() {
                sid = text_of(obj.get("series_id"));
            }
            sid.trim().to_string()
        }
        _ => String::new(),
    }
}

fn get_registry_entry(user_data: &Path, sid: &str) -> Option<Value> {
    let path = user_data.join("data.series.json");
    let raw = std::fs::read_to_string(&path).ok()?;
    let root: Value = serde_json::from_str(&raw).ok()?;
    let arr = root
        .get("series")
        .and_then(Value::as_array)
        .or_else(|| root.as_array())?;
    arr.iter()
        .find(|item| text_of(item.get("series_id")).trim() == sid)
        .cloned()
}

fn clear_dismiss_flags(user_data: &Path, sid: &str) {
    let path = user_data.join("data.series.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(mut root) = serde_json::from_str::<Value>(&raw) else {
        return;
    };
    let is_obj = root.is_object();
    let arr_opt = if is_obj {
        root.get_mut("series").and_then(Value::as_array_mut)
    } else {
        root.as_array_mut()
    };
    let Some(arr) = arr_opt else {
        return;
    };
    let mut modified = false;
    for item in arr.iter_mut() {
        if text_of(item.get("series_id")).trim() == sid {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("dismissed".into(), json!(false));
                obj.insert("forgotten".into(), json!(false));
                modified = true;
            }
            break;
        }
    }
    if modified {
        let tmp = path.with_extension("json.tmp");
        if let Ok(text) = serde_json::to_string_pretty(&root) {
            if std::fs::write(&tmp, text.as_bytes()).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

pub(crate) fn build_episode_list(detail: &Value) -> Value {
    let sid = text_of(detail.get("series_id"));
    let title = text_of(detail.get("series_title"));
    let cover = text_of(detail.get("cover"));
    let description = text_of(detail.get("description"));
    let vids: Vec<String> = detail
        .get("public_vid_list")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|v| text_of(Some(v)))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let episodes: Vec<Value> = vids
        .iter()
        .enumerate()
        .map(|(i, vid)| {
            json!({
                "vid": vid,
                "vid_index": i + 1,
                "title": "",
                "series_id": sid,
                "series_title": title,
                "cover": cover,
            })
        })
        .collect();
    let total = detail.get("total").and_then(Value::as_u64).unwrap_or(0);
    json!({
        "series_id": sid,
        "series_title": title,
        "cover": cover,
        "description": description,
        "total": if total > 0 { total } else { episodes.len() as u64 },
        "episodes": episodes,
    })
}

async fn ensure_registry_entry(
    hg_state: &HongguoState,
    user_data: &Path,
    sid: &str,
) -> Result<Option<Value>, String> {
    let mut entry = get_registry_entry(user_data, sid);
    let needs_fetch = entry
        .as_ref()
        .map_or(true, |e| e.get("episodes").and_then(Value::as_array).map_or(true, |a| a.is_empty()));
    if needs_fetch {
        let detail = hg_state.details.fetch(sid, "", 20).await;
        if detail.get("success").and_then(Value::as_bool) != Some(true) {
            return Ok(entry.filter(|e| {
                e.get("episodes").and_then(Value::as_array).map_or(false, |a| !a.is_empty())
            }));
        }
        let list = build_episode_list(&detail);
        crate::commands::hongguo::upsert_series_registry(user_data, &list);
        entry = get_registry_entry(user_data, sid);
    }
    Ok(entry)
}

#[tauri::command]
pub async fn hg_native_play_account_favorite(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let hg_state = app.state::<HongguoState>();
    let native_state = app.state::<NativeState>();
    let sid = extract_play_series_id(payload.as_ref());
    if sid.is_empty() || !valid_digits(&sid) {
        return json!({ "success": false, "error": "官方收藏剧号无效" });
    }
    let user_data = native_state.paths.user_data.clone();
    let entry = match ensure_registry_entry(&hg_state, &user_data, &sid).await {
        Ok(e) => e,
        Err(_) => None,
    };
    let has_episodes = entry
        .as_ref()
        .and_then(|e| e.get("episodes"))
        .and_then(Value::as_array)
        .map_or(false, |a| !a.is_empty());
    if !has_episodes {
        return json!({ "success": false, "error": "暂时无法读取这部剧的分集" });
    }
    clear_dismiss_flags(&user_data, &sid);
    let _ = app.emit(
        "navigate",
        json!({
            "page": "player",
            "payload": {
                "seriesId": sid,
                "vidIndex": 1,
                "resume": false,
                "startTime": 0,
            }
        }),
    );
    json!({ "success": true })
}

#[tauri::command]
pub async fn hg_native_play_account_history(
    app: AppHandle,
    payload: Option<Value>,
) -> Value {
    let state = app.state::<AccountState>();
    let hg_state = app.state::<HongguoState>();
    let native_state = app.state::<NativeState>();
    let sid = extract_play_series_id(payload.as_ref());
    if sid.is_empty() || !valid_digits(&sid) {
        return json!({ "success": false, "error": "APP 观看记录编号无效" });
    }
    let fail = |message: &str| {
        state.remove_resume_position(&sid);
        json!({ "success": false, "error": message })
    };
    let row = {
        let shared = state.service.clone();
        let mut svc = shared.lock().await;
        svc.ensure_restored(&app).await;
        let mut found = svc
            .history
            .iter()
            .find(|r| text_of(r.get("series_id")) == sid)
            .cloned();
        if found.is_none() {
            match svc.refresh_history(&app).await {
                Ok(refreshed) => {
                    if refreshed.get("success").and_then(Value::as_bool) != Some(true) {
                        return refreshed;
                    }
                    found = svc
                        .history
                        .iter()
                        .find(|r| text_of(r.get("series_id")) == sid)
                        .cloned();
                }
                Err(err) => {
                    let message = safe_message(&err, "打开 APP 观看记录失败");
                    return json!({ "success": false, "error": message });
                }
            }
        }
        found
    };
    let Some(row) = row else {
        return fail("APP 观看记录已变化，请刷新后重试");
    };
    let user_data = native_state.paths.user_data.clone();
    let entry = match ensure_registry_entry(&hg_state, &user_data, &sid).await {
        Ok(e) => e,
        Err(_) => None,
    };
    let Some(entry) = entry else {
        return fail("暂时无法读取这部剧的分集");
    };
    let episodes = entry
        .get("episodes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if episodes.is_empty() {
        return fail("暂时无法读取这部剧的分集");
    }
    let row_vid = text_of(row.get("episode_id"));
    let row_idx = row
        .get("vid_index")
        .map(|v| crate::hongguo::account_client::js_number(Some(v)))
        .filter(|n| n.is_finite())
        .unwrap_or(0.0);
    let episode = episodes
        .iter()
        .find(|ep| !row_vid.is_empty() && text_of(ep.get("vid")) == row_vid)
        .or_else(|| {
            if row_idx > 0.0 {
                episodes.iter().find(|ep| {
                    crate::hongguo::account_client::js_number(ep.get("vid_index")) == row_idx
                })
            } else {
                None
            }
        })
        .cloned();
    let Some(episode) = episode else {
        return fail("APP 进度对应的分集已变化，请先在 APP 中重新打开这部剧");
    };
    if episode.get("locked").and_then(Value::as_bool) == Some(true) {
        return fail("APP 进度对应的分集暂不可播放");
    }
    clear_dismiss_flags(&user_data, &sid);
    let vid_index = crate::hongguo::account_client::js_number(episode.get("vid_index"));
    let vid_index = if vid_index.is_finite() && vid_index > 0.0 { vid_index as i64 } else { 1 };
    let current_time = row
        .get("currentTime")
        .map(|v| crate::hongguo::account_client::js_number(Some(v)))
        .filter(|n| n.is_finite())
        .unwrap_or(0.0)
        .max(0.0);
    let updated_at = row.get("updatedAt").and_then(Value::as_i64).unwrap_or_else(|| now_ms() as i64);
    state.put_resume_position(
        &sid,
        json!({
            "vid_index": vid_index,
            "currentTime": current_time,
            "updatedAt": updated_at,
        }),
    );
    let _ = app.emit(
        "navigate",
        json!({
            "page": "player",
            "payload": {
                "seriesId": sid,
                "vidIndex": vid_index,
                "resume": true,
                "startTime": 0,
            }
        }),
    );
    json!({ "success": true })
}

// 保留旧函数名兼容（若有其他模块引用）
#[allow(dead_code)]
pub fn clear_session(user_data: &Path) -> Result<(), String> {
    clear_session_file(&session_file(user_data))
}

#[allow(dead_code)]
pub fn save_session(user_data: &Path, session: &Value) -> Result<(), String> {
    save_session_json(&session_file(user_data), session)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_series_id_from_payload_shapes() {
        assert_eq!(extract_play_series_id(Some(&json!("123456"))), "123456");
        assert_eq!(extract_play_series_id(Some(&json!({ "seriesId": " 654321 " }))), "654321");
        assert_eq!(extract_play_series_id(Some(&json!({ "series_id": 42 }))), "42");
        assert_eq!(extract_play_series_id(None), "");
    }

    #[test]
    fn web_login_url_allowlist() {
        assert!(is_allowed_login_url(&Url::parse("https://hongguoduanju.com/").unwrap()));
        assert!(is_allowed_login_url(&Url::parse("https://www.hongguoduanju.com/path").unwrap()));
        assert!(is_allowed_login_url(&Url::parse("https://open.douyin.com/platform/oauth/connect/").unwrap()));
        assert!(!is_allowed_login_url(&Url::parse("https://open.douyin.com/other").unwrap()));
        assert!(!is_allowed_login_url(&Url::parse("http://hongguoduanju.com/").unwrap()));
        assert!(!is_allowed_login_url(&Url::parse("https://evil.example.com/").unwrap()));
        assert!(!is_allowed_login_url(&Url::parse("https://user:pass@hongguoduanju.com/").unwrap()));
    }

    #[test]
    fn expired_message_pattern() {
        assert!(matches_expired_message("账号会话已过期，请重新登录"));
        assert!(matches_expired_message("HTTP 401"));
        assert!(matches_expired_message("http   403"));
        assert!(!matches_expired_message("HTTP 500"));
    }

    #[test]
    fn builds_episode_list_from_detail() {
        let detail = json!({
            "series_id": "123456",
            "series_title": "测试剧",
            "cover": "https://p3.com/c.jpg",
            "description": "简介",
            "public_vid_list": ["111", "222", "333"],
        });
        let list = build_episode_list(&detail);
        assert_eq!(list["episodes"].as_array().unwrap().len(), 3);
        assert_eq!(list["episodes"][1]["vid_index"], 2);
        assert_eq!(list["total"], 3);
    }
}

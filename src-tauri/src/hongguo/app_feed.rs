//! 红果 App 端「近期上新」与「推荐流」服务（纯 Rust，复用 app_request + app_sign）。
#![allow(dead_code)]

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde_json::{json, Value};

use super::app_request::build_app_security_headers;
use super::app_search_parse::app_cover;
use super::app_sign::branch_of;
use super::device::generate_device_id;
use super::http::{clean_text, SITE_ORIGIN};

pub(crate) const METADATA_HOSTS: [&str; 4] = [
    "api5-normal-sinfonlinea.fqnovel.com",
    "api5-normal-sinfonlineb.fqnovel.com",
    "api5-normal-hl.fqnovel.com",
    "api5-normal-lf.fqnovel.com",
];
const CATEGORY_API: &str = "/reading/distribution/category/landpage/v/";
const TAB_API: &str = "/reading/bookapi/bookmall/tab/v";
const APP_UA: &str =
    "com.phoenix.read/72232 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3)";
const NEW_RELEASE_CACHE_TTL: Duration = Duration::from_secs(60);
const MAX_SEEN_PERSIST: usize = 540;

fn url_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for &b in raw.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}

fn build_base_query(
    extra: &[(&str, &str)],
    device_id: &str,
    iid: &str,
    cdid: &str,
    khronos: u32,
    ticket: u64,
) -> String {
    let base: [(&str, &str); 28] = [
        ("ac", "wifi"),
        ("channel", "update_64"),
        ("aid", "8662"),
        ("app_name", "novelread"),
        ("version_code", "72232"),
        ("version_name", "7.2.2.32"),
        ("device_platform", "android"),
        ("os", "android"),
        ("ssmix", "a"),
        ("device_type", "25053RT47C"),
        ("device_brand", "Redmi"),
        ("language", "zh"),
        ("os_api", "36"),
        ("os_version", "16"),
        ("manifest_version_code", "72232"),
        ("resolution", "1280*2772"),
        ("dpi", "520"),
        ("update_version_code", "72232"),
        ("host_abi", "arm64-v8a"),
        ("dragon_device_type", "phone"),
        ("pv_player", "72232"),
        ("compliance_status", "0"),
        ("need_personal_recommend", "1"),
        ("player_so_load", "1"),
        ("is_android_pad_screen", "0"),
        ("iid", iid),
        ("device_id", device_id),
        ("cdid", cdid),
    ];
    let mut parts: Vec<String> = base
        .iter()
        .chain(extra.iter())
        .map(|(k, v)| format!("{}={}", k, url_encode_component(v)))
        .collect();
    parts.push(format!("ts={}", khronos));
    parts.push(format!("_rticket={}", ticket));
    parts.join("&")
}

fn parse_numeric_id(val: Option<&Value>) -> String {
    let s = val
        .and_then(|v| {
            v.as_str()
                .map(str::trim)
                .map(str::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
        })
        .unwrap_or_default();
    if !s.is_empty() && s.len() <= 30 && s.bytes().all(|b| b.is_ascii_digit()) {
        s
    } else {
        String::new()
    }
}

fn parse_int(val: Option<&Value>) -> u64 {
    val.and_then(|v| {
        v.as_u64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
    })
    .unwrap_or(0)
}

fn new_release_from_row(row: &Value) -> Option<Value> {
    let obj = row.as_object()?;
    let id = parse_numeric_id(obj.get("series_id"));
    if id.is_empty() {
        return None;
    }
    let title_raw = obj
        .get("title")
        .or_else(|| obj.get("series_title"))
        .or_else(|| obj.get("series_name"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let title = clean_text(title_raw);
    if title.is_empty() {
        return None;
    }
    let mut labels: Vec<String> = Vec::new();
    let mut add_label = |v: Option<&Value>| {
        if let Some(s) = v.and_then(Value::as_str) {
            let t = clean_text(s);
            if !t.is_empty() && !labels.contains(&t) {
                labels.push(t);
            }
        }
    };
    add_label(obj.get("tag_info").and_then(|t| t.get("text")));
    if let Some(arr) = obj.get("sub_title_list").and_then(Value::as_array) {
        for item in arr {
            add_label(item.get("content"));
        }
    }
    let released_today = labels.iter().any(|l| l == "今日上新");
    let tags: Vec<String> = labels
        .into_iter()
        .filter(|l| l != "新剧" && l != "今日上新")
        .take(4)
        .collect();
    let cover = app_cover(obj.get("cover").and_then(Value::as_str).unwrap_or(""));
    let desc = clean_text(
        obj.get("series_intro")
            .or_else(|| obj.get("video_desc"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let mut item = json!({
        "series_id": id,
        "series_title": title,
        "cover": cover,
        "episode_count": parse_int(obj.get("episode_cnt")),
        "description": desc,
        "tags": tags,
        "new_release": true,
        "source": "hongguo",
        "url": format!("{}/detail?series_id={}", SITE_ORIGIN, id),
    });
    if released_today {
        item["released_today"] = json!(true);
    }
    Some(item)
}

fn collect_new_release_rows(rows: &[Value]) -> Vec<Value> {
    let mut order: Vec<String> = Vec::new();
    let mut map: HashMap<String, Value> = HashMap::new();
    for row in rows {
        let Some(item) = new_release_from_row(row) else {
            continue;
        };
        let sid = item["series_id"].as_str().unwrap_or("").to_string();
        if let Some(existing) = map.get_mut(&sid) {
            if item.get("released_today").and_then(Value::as_bool) == Some(true) {
                existing["released_today"] = json!(true);
            }
            if existing["cover"].as_str().unwrap_or("").is_empty() {
                existing["cover"] = item["cover"].clone();
            }
            if existing["description"].as_str().unwrap_or("").is_empty() {
                existing["description"] = item["description"].clone();
            }
            if existing["episode_count"].as_u64().unwrap_or(0) == 0 {
                existing["episode_count"] = item["episode_count"].clone();
            }
            let mut merged_tags: Vec<String> = existing["tags"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            if let Some(new_tags) = item["tags"].as_array() {
                for t in new_tags.iter().filter_map(Value::as_str) {
                    if !merged_tags.iter().any(|x| x == t) {
                        merged_tags.push(t.to_string());
                    }
                }
            }
            merged_tags.truncate(4);
            existing["tags"] = json!(merged_tags);
        } else {
            order.push(sid.clone());
            map.insert(sid, item);
        }
    }
    order.into_iter().filter_map(|id| map.remove(&id)).collect()
}

fn extract_first_episode(outer: &Value, row: &Value) -> (String, u64) {
    let direct = parse_numeric_id(row.get("first_vid").or_else(|| outer.get("first_vid")));
    if !direct.is_empty() {
        return (direct, 1);
    }
    let list = row
        .get("video_list")
        .or_else(|| outer.get("video_list"))
        .and_then(Value::as_array);
    if let Some(items) = list {
        let mut best = String::new();
        let mut best_index = u64::MAX;
        for item in items {
            let vid = parse_numeric_id(item.get("vid"));
            if vid.is_empty() {
                continue;
            }
            let idx = parse_int(item.get("vid_index"));
            if best.is_empty() || (idx > 0 && idx < best_index) {
                best = vid;
                if idx > 0 {
                    best_index = idx;
                }
                if best_index == 1 {
                    break;
                }
            }
        }
        if !best.is_empty() {
            return (best, if best_index == u64::MAX { 1 } else { best_index });
        }
    }
    let fallback = parse_numeric_id(outer.get("vid").or_else(|| row.get("vid")));
    if !fallback.is_empty() {
        (fallback, 1)
    } else {
        (String::new(), 0)
    }
}

/// 推荐流优先保留上游指定的具体集数 `vid` 与 `vid_index`（未指定时回退到首集）。
fn extract_recommended_episode(outer: &Value, row: &Value) -> (String, u64) {
    let rec_vid = parse_numeric_id(row.get("vid").or_else(|| outer.get("vid")));
    if !rec_vid.is_empty() {
        let mut idx = parse_int(
            row.get("vid_index")
                .or_else(|| outer.get("vid_index"))
                .or_else(|| row.get("episode_index"))
                .or_else(|| outer.get("episode_index")),
        );
        if idx == 0 {
            if let Some(items) = row
                .get("video_list")
                .or_else(|| outer.get("video_list"))
                .and_then(Value::as_array)
            {
                for item in items {
                    if parse_numeric_id(item.get("vid")) == rec_vid {
                        idx = parse_int(item.get("vid_index").or_else(|| item.get("episode_index")));
                        break;
                    }
                }
            }
        }
        if idx == 0 {
            idx = 1;
        }
        return (rec_vid, idx);
    }
    extract_first_episode(outer, row)
}

#[derive(Default)]
struct NewReleaseCache {
    expires: Option<Instant>,
    pages: u32,
    items: Vec<Value>,
}

#[derive(Default)]
struct RecommendState {
    loaded_path: Option<std::path::PathBuf>,
    session: String,
    offset: u64,
    seen: Vec<String>,
    seen_set: HashSet<String>,
    host_index: usize,
    tab_type: String,
}

impl RecommendState {
    fn load_if_needed(&mut self, path: &Path) {
        if self.loaded_path.as_deref() == Some(path) {
            return;
        }
        *self = Self { loaded_path: Some(path.to_owned()), ..Self::default() };
        let Ok(raw) = fs::read_to_string(path) else {
            return;
        };
        let Ok(val) = serde_json::from_str::<Value>(&raw) else {
            return;
        };
        if let Some(s) = val.get("session").and_then(Value::as_str) {
            if s.len() <= 4096 && !s.contains(['\r', '\n', '\0']) {
                self.session = s.to_string();
            }
        }
        if let Some(off) = val.get("offset").and_then(Value::as_u64) {
            if off <= 1_000_000 {
                self.offset = off;
            }
        }
        if let Some(tab) = val.get("tab_type").and_then(Value::as_str) {
            if !tab.is_empty() && tab.bytes().all(|b| b.is_ascii_digit()) {
                self.tab_type = tab.to_string();
            }
        }
        if let Some(arr) = val.get("seen").and_then(Value::as_array) {
            let start = arr.len().saturating_sub(MAX_SEEN_PERSIST);
            for id in arr[start..].iter().filter_map(Value::as_str) {
                if !id.is_empty() && id.len() <= 32 && self.seen_set.insert(id.to_string()) {
                    self.seen.push(id.to_string());
                }
            }
        }
    }

    fn persist(&self, path: &Path) {
        let start = self.seen.len().saturating_sub(MAX_SEEN_PERSIST);
        let payload = json!({
            "session": self.session,
            "offset": self.offset,
            "tab_type": self.tab_type,
            "seen": &self.seen[start..],
        });
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(path, payload.to_string());
    }

    fn sample_fallback(&self, pool: Vec<Value>, count: usize) -> Vec<Value> {
        let has_fresh = pool.iter().any(|row| {
            row["series_id"].as_str().is_some_and(|id| !id.is_empty() && !self.seen_set.contains(id))
        });
        if has_fresh {
            return select_recommendations(pool, &self.seen_set, count, true);
        }
        // A finite chart must not leave a returning viewer with an empty feed.
        let mut recycled = unique_candidates(pool, &HashSet::new());
        recycled.sort_by_cached_key(|row| self.seen.iter().position(|id| row["series_id"] == *id));
        recycled.truncate(count);
        recycled
    }

    fn mark_seen(&mut self, id: &str) {
        if !self.seen_set.insert(id.to_string()) {
            self.seen.retain(|previous| previous != id);
        }
        self.seen.push(id.to_string());
        if self.seen.len() > MAX_SEEN_PERSIST {
            self.seen_set.remove(&self.seen.remove(0));
        }
    }
}

fn recommendation_videos(row: &Value) -> &[Value] {
    match row.get("video_data") {
        Some(Value::Array(videos)) if !videos.is_empty() => videos,
        Some(video @ Value::Object(_)) => std::slice::from_ref(video),
        _ => std::slice::from_ref(row),
    }
}

fn unique_candidates(mut pool: Vec<Value>, seen: &HashSet<String>) -> Vec<Value> {
    let mut unique = HashSet::new();
    pool.retain(|row| {
        let id = row["series_id"].as_str().unwrap_or("");
        !id.is_empty() && !seen.contains(id) && unique.insert(id.to_owned())
    });
    pool
}

fn select_recommendations(
    pool: Vec<Value>, seen: &HashSet<String>, limit: usize, shuffle: bool,
) -> Vec<Value> {
    use std::hash::{BuildHasher, RandomState};
    let mut pool = unique_candidates(pool, seen);
    let random = RandomState::new();
    let size = limit.min(pool.len());
    if shuffle {
        pool.sort_by_cached_key(|row| random.hash_one(row["series_id"].as_str()));
    } else {
        // Sample one discovery slot per five while preserving the other rankings.
        for slot in (0..size).step_by(5) {
            let index = slot + random.hash_one(slot) as usize % (pool.len() - slot);
            pool[slot..=index].rotate_right(1);
        }
    }
    pool.truncate(limit);
    pool
}

pub struct AppFeedService {
    client: Client,
    device_id: String,
    iid: String,
    cdid: String,
    seq: AtomicU64,
    new_cache: Mutex<NewReleaseCache>,
    rec_state: Mutex<RecommendState>,
}

fn parse_cn_season_digits(s: &str) -> u64 {
    if let Ok(n) = s.parse::<u64>() {
        return n;
    }
    let map = |c: char| -> Option<u64> {
        match c {
            '零' => Some(0),
            '一' => Some(1),
            '二' | '两' => Some(2),
            '三' => Some(3),
            '四' => Some(4),
            '五' => Some(5),
            '六' => Some(6),
            '七' => Some(7),
            '八' => Some(8),
            '九' => Some(9),
            _ => None,
        }
    };
    if s == "十" {
        return 10;
    }
    if let Some((tens, ones)) = s.split_once('十') {
        let t = if tens.is_empty() {
            1
        } else {
            tens.chars().next().and_then(map).unwrap_or(0)
        };
        let o = if ones.is_empty() {
            0
        } else {
            ones.chars().next().and_then(map).unwrap_or(0)
        };
        return t * 10 + o;
    }
    s.chars().next().and_then(map).unwrap_or(0)
}

fn parse_season_num_from_title(title: &str) -> u64 {
    let chars: Vec<char> = title.chars().collect();
    for i in 0..chars.len() {
        if chars[i] == '第' {
            let mut j = i + 1;
            let mut token = String::new();
            while j < chars.len() && j < i + 6 {
                let c = chars[j];
                if c == '季' || c == '部' {
                    if !token.is_empty() {
                        let n = parse_cn_season_digits(&token);
                        if n > 0 && n <= 99 {
                            return n;
                        }
                    }
                    break;
                }
                if c.is_ascii_digit() || matches!(c, '零' | '一' | '二' | '两' | '三' | '四' | '五' | '六' | '七' | '八' | '九' | '十') {
                    token.push(c);
                    j += 1;
                } else {
                    break;
                }
            }
        }
    }
    0
}

fn normalize_season_base(title: &str) -> String {
    let mut out = String::new();
    let trimmed = title.trim();
    // 去掉末尾的「第X季/部」
    let base = if let Some(pos) = trimmed.rfind('第') {
        let tail = &trimmed[pos..];
        if tail.ends_with('季') || tail.ends_with('部') {
            &trimmed[..pos]
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    for c in base.chars() {
        if !c.is_whitespace() && !c.is_ascii_punctuation() && c != '：' && c != '·' && c != '，' && c != '！' && c != '（' && c != '）' {
            for lc in c.to_lowercase() {
                out.push(lc);
            }
        }
    }
    out
}

impl AppFeedService {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            device_id: generate_device_id(303),
            iid: generate_device_id(404),
            cdid: super::account_client::random_uuid_v4(),
            seq: AtomicU64::new(1),
            new_cache: Mutex::new(NewReleaseCache::default()),
            rec_state: Mutex::new(RecommendState::default()),
        }
    }

    pub(crate) async fn signed_json_request(
        &self,
        host: &str,
        api_path: &str,
        extra_query: &[(&str, &str)],
        body_bytes: Option<&[u8]>,
    ) -> Result<Value, String> {
        self.signed_json_request_with_cookie(host, api_path, extra_query, body_bytes, None)
            .await
    }

    pub(crate) async fn signed_json_request_with_cookie(
        &self,
        host: &str,
        api_path: &str,
        extra_query: &[(&str, &str)],
        body_bytes: Option<&[u8]>,
        cookie: Option<&str>,
    ) -> Result<Value, String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?;
        let khronos = now.as_secs() as u32;
        let ticket_base = now.as_millis() as u64;

        let registered = super::account_client::registered_playback_device(&self.client)
            .await
            .ok();
        let (did, iid, cdid) = if let Some(ref reg) = registered {
            (reg.device_id.as_str(), reg.iid.as_str(), reg.cdid.as_str())
        } else {
            (self.device_id.as_str(), self.iid.as_str(), self.cdid.as_str())
        };

        let mut chosen_query = String::new();
        let mut chosen_ticket = ticket_base;
        for n in 0..128u64 {
            let ticket = ticket_base + n;
            let q = build_base_query(
                extra_query,
                did,
                iid,
                cdid,
                khronos,
                ticket,
            );
            if branch_of(&q, body_bytes, khronos) == 0 {
                chosen_query = q;
                chosen_ticket = ticket;
                break;
            }
        }
        if chosen_query.is_empty() {
            return Err("无法生成 App 元数据请求签名".to_string());
        }
        let seed = self.seq.fetch_add(1, Ordering::Relaxed) ^ ticket_base;
        let sec_headers = build_app_security_headers(
            &chosen_query,
            body_bytes,
            khronos,
            chosen_ticket,
            did,
            "7.2.2.32",
            seed,
        );
        let url = format!("https://{}{}?{}", host, api_path, chosen_query);
        let mut req = if let Some(b) = body_bytes {
            self.client
                .post(&url)
                .header("Content-Type", "application/json; charset=utf-8")
                .body(b.to_vec())
        } else {
            self.client.get(&url)
        };
        let started = Instant::now();
        req = req
            .header("User-Agent", APP_UA)
            .header("Accept", "application/json; charset=utf-8");
        if let Some(c) = cookie.map(str::trim).filter(|s| !s.is_empty()) {
            req = req.header("Cookie", c);
        }
        for (k, v) in sec_headers {
            req = req.header(k, v);
        }
        let picker = super::host_picker::global_host_picker();
        let resp = match tokio::time::timeout(std::time::Duration::from_secs(5), req.send()).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                picker.mark_bad(host);
                return Err(format!("App 元数据网络异常：{}", e));
            }
            Err(_) => {
                picker.mark_bad(host);
                return Err("App 元数据请求超时".to_string());
            }
        };
        let status = resp.status().as_u16();
        if status != 200 {
            picker.mark_bad(host);
            return Err(format!("App 元数据接口异常（HTTP {}）", status));
        }
        match super::http::decode_json_response(resp, host).await {
            Ok(val) => {
                picker.mark_good(host, started.elapsed().as_millis() as u64);
                Ok(val)
            }
            Err(e) => {
                picker.mark_bad(host);
                Err(e)
            }
        }
    }

    pub async fn list_new_releases(&self, pages: u32, use_cache: bool) -> Value {
        let pgs = pages.clamp(1, 4);
        if use_cache {
            if let Ok(guard) = self.new_cache.lock() {
                if let Some(exp) = guard.expires {
                    if Instant::now() < exp && guard.pages >= pgs {
                        return json!({
                            "success": true,
                            "results": guard.items,
                            "partial": false,
                            "cached": true,
                        });
                    }
                }
            }
        }

        let genres = [("default", "short_play"), ("ai_series", "ai_series")];
        let mut all_rows: Vec<Value> = Vec::new();
        let mut partial = false;
        let mut last_err = String::new();

        for (req_scene, genre) in genres {
            let mut offset = 0u64;
            let mut session_id = String::new();
            for _ in 0..pgs {
                let body = json!({
                    "filter_ids": "",
                    "req_scene": req_scene,
                    "offset": offset,
                    "need_selector_panel": false,
                    "limit": 50,
                    "select_items": {
                        "genre": [genre],
                        "sort": ["online_time"],
                        "category_dim_theme": [],
                        "category_dim_role": [],
                        "category_dim_epoch": [],
                        "gender": [],
                        "online_time": ["days_7"],
                        "creation_status": [],
                    },
                    "session_id": session_id,
                    "req_type": if offset > 0 { "only_content" } else { "default" },
                    "client_req_type": 3,
                });
                let body_bytes = body.to_string().into_bytes();
                let mut ok_payload = None;
                for host in super::host_picker::global_host_picker().ordered_hosts(4) {
                    match self
                        .signed_json_request(host, CATEGORY_API, &[], Some(&body_bytes))
                        .await
                    {
                        Ok(p) => {
                            ok_payload = Some(p);
                            break;
                        }
                        Err(err) => {
                            last_err = err;
                        }
                    }
                }
                let Some(payload) = ok_payload else {
                    partial = true;
                    break;
                };
                let data = payload.get("data").unwrap_or(&payload);
                if let Some(arr) = data
                    .get("video_data")
                    .or_else(|| data.get("list"))
                    .or_else(|| data.get("cell_list"))
                    .or_else(|| data.get("series_list"))
                    .or_else(|| data.get("items"))
                    .and_then(Value::as_array)
                {
                    for row in arr {
                        let inner = row.get("video_data").unwrap_or(row);
                        all_rows.push(inner.clone());
                    }
                    if arr.is_empty() {
                        break;
                    }
                    offset += arr.len() as u64;
                } else {
                    break;
                }
                if let Some(sid) = data.get("session_id").and_then(Value::as_str) {
                    if !sid.is_empty() {
                        session_id = sid.to_string();
                    }
                }
                if data.get("has_more").and_then(Value::as_bool) == Some(false) {
                    break;
                }
            }
        }

        let mut items = collect_new_release_rows(&all_rows);
        // 严格 days_7 筛空时，放宽为按 online_time 排序拉取最新上线剧单兜底，避免近 7 天新上剧单空屏
        if items.is_empty() {
            for (req_scene, genre) in genres {
                let body = json!({
                    "filter_ids": "",
                    "req_scene": req_scene,
                    "offset": 0,
                    "need_selector_panel": false,
                    "limit": 50,
                    "select_items": {
                        "genre": [genre],
                        "sort": ["online_time"],
                        "category_dim_theme": [],
                        "category_dim_role": [],
                        "category_dim_epoch": [],
                        "gender": [],
                        "online_time": [],
                        "creation_status": [],
                    },
                    "session_id": "",
                    "req_type": "default",
                    "client_req_type": 3,
                });
                let body_bytes = body.to_string().into_bytes();
                for host in super::host_picker::global_host_picker().ordered_hosts(4) {
                    if let Ok(payload) = self
                        .signed_json_request(host, CATEGORY_API, &[], Some(&body_bytes))
                        .await
                    {
                        let data = payload.get("data").unwrap_or(&payload);
                        if let Some(arr) = data
                            .get("video_data")
                            .or_else(|| data.get("list"))
                            .or_else(|| data.get("cell_list"))
                            .or_else(|| data.get("series_list"))
                            .or_else(|| data.get("items"))
                            .and_then(Value::as_array)
                        {
                            for row in arr {
                                let inner = row.get("video_data").unwrap_or(row);
                                all_rows.push(inner.clone());
                            }
                            break;
                        }
                    }
                }
            }
            items = collect_new_release_rows(&all_rows);
            if !items.is_empty() {
                partial = true;
            }
        }
        if items.is_empty() && !last_err.is_empty() {
            return json!({
                "success": false,
                "results": [],
                "error": last_err,
            });
        }
        if !items.is_empty() {
            if let Ok(mut guard) = self.new_cache.lock() {
                guard.expires = Some(Instant::now() + NEW_RELEASE_CACHE_TTL);
                guard.pages = pgs;
                guard.items = items.clone();
            }
        }
        json!({
            "success": true,
            "results": items,
            "partial": partial,
            "cached": false,
        })
    }

    pub async fn recommend_feed(
        &self,
        count: usize,
        tab_type: Option<&str>,
        reset: bool,
        state_path: &Path,
    ) -> Value {
        self.recommend_feed_with_cookie(count, tab_type, reset, state_path, None)
            .await
    }

    pub fn fallback_batch(&self, path: &Path, pool: Vec<Value>, count: usize) -> Vec<Value> {
        let mut state = self.rec_state.lock().unwrap_or_else(|e| e.into_inner());
        state.load_if_needed(path);
        let batch = state.sample_fallback(pool, count);
        for row in &batch {
            if let Some(id) = row["series_id"].as_str() {
                state.mark_seen(id);
            }
        }
        state.persist(path);
        batch
    }

    pub async fn recommend_feed_with_cookie(
        &self,
        count: usize,
        tab_type: Option<&str>,
        reset: bool,
        state_path: &Path,
        cookie: Option<&str>,
    ) -> Value {
        let auth_cookie = cookie.map(str::trim).filter(|s| !s.is_empty());
        let signed_in = auth_cookie.is_some();
        let target = count.clamp(1, 30);
        let tab = tab_type
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .unwrap_or("16")
            .to_string();

        let (session, offset, host_start, seen_filter, prev_seen) = {
            let Ok(mut st) = self.rec_state.lock() else {
                return json!({ "success": false, "items": [], "error": "推荐状态锁异常" });
            };
            st.load_if_needed(state_path);
            if reset || (!st.tab_type.is_empty() && st.tab_type != tab) {
                st.session.clear();
                st.offset = 0;
                st.host_index = 0;
                st.tab_type = tab.clone();
                st.persist(state_path);
            } else if st.tab_type.is_empty() {
                st.tab_type = tab.clone();
            }
            let filter_ids = st.seen.iter().rev().take(200).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(",");
            (st.session.clone(), st.offset, st.host_index, filter_ids, st.seen_set.clone())
        };

        let off_str = offset.to_string();
        let mut extra: Vec<(&str, &str)> = vec![
            ("tab_type", &tab),
            ("offset", &off_str),
            ("user_is_login", if signed_in { "1" } else { "0" }),
        ];
        if !session.is_empty() {
            extra.push(("session_id", &session));
        }
        if !seen_filter.is_empty() {
            extra.push(("filter_ids", &seen_filter));
        }

        let mut payload = None;
        let mut last_err = String::new();
        let _ = host_start;
        let hosts = super::host_picker::global_host_picker().ordered_hosts(4);
        for (idx, host) in hosts.into_iter().enumerate() {
            match self
                .signed_json_request_with_cookie(host, TAB_API, &extra, None, auth_cookie)
                .await
            {
                Ok(p) => {
                    if let Ok(mut st) = self.rec_state.lock() {
                        st.host_index = idx;
                    }
                    payload = Some(p);
                    break;
                }
                Err(err) => {
                    last_err = err;
                }
            }
        }

        let Some(data_root) = payload else {
            return json!({
                "success": false,
                "items": [],
                "error": if last_err.is_empty() { "推荐流加载失败".to_string() } else { last_err },
            });
        };

        let data = data_root.get("data").unwrap_or(&data_root);
        // 真实 /reading/bookapi/bookmall/tab/v 返回 data.tab_item[] -> cell_data[] -> cell_data[] -> video_data
        let target_tab_num = tab.parse::<u64>().ok();
        let tab_obj = data
            .get("tab_item")
            .and_then(Value::as_array)
            .and_then(|tabs| {
                if let Some(tnum) = target_tab_num {
                    tabs.iter()
                        .find(|t| parse_int(t.get("tab_type")) == tnum)
                        .or_else(|| tabs.first())
                } else {
                    tabs.first()
                }
            });

        let mut candidate_rows: Vec<&Value> = Vec::new();
        if let Some(tobj) = tab_obj {
            if let Some(outer_cells) = tobj.get("cell_data").and_then(Value::as_array) {
                for cell in outer_cells {
                    if let Some(inner_cells) = cell.get("cell_data").and_then(Value::as_array) {
                        for ic in inner_cells {
                            candidate_rows.push(ic);
                        }
                    } else {
                        candidate_rows.push(cell);
                    }
                }
            }
        }
        if candidate_rows.is_empty() {
            if let Some(flat) = data
                .get("cell_list")
                .or_else(|| data.get("list"))
                .and_then(Value::as_array)
            {
                for r in flat {
                    candidate_rows.push(r);
                }
            }
        }
        let rows_len = candidate_rows.len();

        let mut items = Vec::new();
        let mut local_seen = HashSet::new();
        for (row, video_obj) in candidate_rows.into_iter().flat_map(|row| {
            recommendation_videos(row).iter().map(move |video| (row, video))
        }) {
            let detail_obj = video_obj.get("video_detail").unwrap_or(video_obj);
            let sid = parse_numeric_id(
                video_obj
                    .get("series_id")
                    .or_else(|| detail_obj.get("series_id"))
                    .or_else(|| row.get("series_id"))
                    .or_else(|| row.get("book_id")),
            );
            if sid.is_empty() || !local_seen.insert(sid.clone()) {
                continue;
            }
            let title = clean_text(
                detail_obj
                    .get("series_name")
                    .or_else(|| detail_obj.get("series_title"))
                    .or_else(|| detail_obj.get("title"))
                    .or_else(|| video_obj.get("series_title"))
                    .or_else(|| video_obj.get("title"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            if title.is_empty() {
                continue;
            }
            let cover = app_cover(
                detail_obj
                    .get("series_cover")
                    .or_else(|| detail_obj.get("cover"))
                    .or_else(|| detail_obj.get("cover_url"))
                    .or_else(|| video_obj.get("series_cover"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let desc = clean_text(
                detail_obj
                    .get("series_intro")
                    .or_else(|| detail_obj.get("video_desc"))
                    .or_else(|| video_obj.get("series_intro"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            );
            let (first_vid, first_index) = extract_recommended_episode(video_obj, detail_obj);
            let (first_vid, first_index) = if first_vid.is_empty() && recommendation_videos(row).len() == 1 {
                extract_recommended_episode(row, detail_obj)
            } else {
                (first_vid, first_index)
            };
            let mut item = json!({
                "series_id": sid,
                "series_title": title,
                "cover": cover,
                "description": desc,
                "episode_count": parse_int(
                    detail_obj
                        .get("episode_cnt")
                        .or_else(|| detail_obj.get("episode_count"))
                        .or_else(|| video_obj.get("episode_cnt"))
                ),
                "source": "hongguo",
                "url": format!("{}/detail?series_id={}", SITE_ORIGIN, sid),
            });
            if !first_vid.is_empty() {
                item["first_vid"] = json!(first_vid);
                item["first_index"] = json!(first_index);
                item["first_vid_index"] = json!(first_index);
            }
            let tags: Vec<_> = [detail_obj, video_obj].into_iter()
                .flat_map(|obj| [obj.get("tags"), obj.get("sub_title_list")])
                .flatten()
                .filter_map(Value::as_array)
                .flatten()
                .filter_map(|v| v.as_str().or_else(|| v["content"].as_str()))
                .map(clean_text)
                .filter(|s| !s.is_empty())
                .take(4)
                .collect();
            item["tags"] = json!(tags);
            items.push(item);
        }

        let items = select_recommendations(items, &prev_seen, target, !signed_in);

        let has_more = tab_obj
            .and_then(|t| t.get("has_more").and_then(Value::as_bool))
            .or_else(|| data.get("has_more").and_then(Value::as_bool))
            .unwrap_or(rows_len > 0);
        if let Ok(mut st) = self.rec_state.lock() {
            let next_sid = tab_obj
                .and_then(|t| t.get("session_id").and_then(Value::as_str))
                .or_else(|| data.get("session_id").and_then(Value::as_str));
            if let Some(new_sid) = next_sid {
                if !new_sid.is_empty() {
                    st.session = new_sid.to_string();
                }
            }
            if !has_more || rows_len == 0 {
                st.session.clear();
                st.offset = 0;
            } else {
                st.offset = st.offset.saturating_add(rows_len as u64);
            }
            for item in &items {
                if let Some(id) = item["series_id"].as_str() {
                    st.mark_seen(id);
                }
            }
            st.persist(state_path);
        }

        json!({
            "success": true,
            "items": items,
            "hasMore": has_more,
            "recommendationSource": "upstream",
            "personalized": null,
            "tabType": tab,
        })
    }

    pub async fn fetch_related_bundle(&self, series_id: &str) -> Result<Value, String> {
        let sid = series_id.trim();
        if sid.is_empty() || sid.len() > 30 || !sid.bytes().all(|b| b.is_ascii_digit()) {
            return Ok(json!({ "seasons": [], "sameIpWorks": [] }));
        }
        let extra: [(&str, &str); 5] = [
            ("scene", "10"),
            ("from", "detail_page_more_related"),
            ("book_id", sid),
            ("limit", "0"),
            ("offset", "0"),
        ];
        let mut payload = None;
        let mut last_err = String::new();
        for host in super::host_picker::global_host_picker().ordered_hosts(4) {
            match self
                .signed_json_request(host, "/reading/bookapi/plan/v:version/", &extra, None)
                .await
            {
                Ok(p) => {
                    payload = Some(p);
                    break;
                }
                Err(err) => last_err = err,
            }
        }
        let Some(root) = payload else {
            return Err(if last_err.is_empty() {
                "官方相关作品接口返回异常".to_string()
            } else {
                last_err
            });
        };
        if root.get("code").and_then(Value::as_i64) != Some(0) {
            return Err("官方相关作品接口返回异常".to_string());
        }
        let Some(cells) = root.get("data").and_then(Value::as_array) else {
            return Err("官方相关作品接口返回异常".to_string());
        };
        let mut seasons: Vec<(u64, Value)> = Vec::new();
        let mut same_ip: Vec<Value> = Vec::new();
        let mut seen = HashSet::new();
        let mut base_season_sets: HashMap<String, HashSet<u64>> = HashMap::new();
        let mut base_play_sums: HashMap<String, u64> = HashMap::new();
        let mut pending: Vec<(u64, String, String, u64, Value)> = Vec::new();
        for cell in cells {
            let show_type = cell.get("show_type").and_then(Value::as_i64).unwrap_or(0);
            let cell_name = cell.get("cell_name").and_then(Value::as_str).unwrap_or("");
            if show_type != 547 && cell_name != "相关作品" {
                continue;
            }
            let Some(rows) = cell.get("video_data").and_then(Value::as_array) else {
                continue;
            };
            for row in rows {
                let rid = parse_numeric_id(row.get("series_id"));
                if rid.is_empty() || !seen.insert(rid.clone()) {
                    continue;
                }
                let is_current = rid == sid;
                let title = clean_text(
                    row.get("title")
                        .or_else(|| row.get("series_title"))
                        .or_else(|| row.get("book_name"))
                        .and_then(Value::as_str)
                        .unwrap_or(""),
                );
                let ep_count = parse_int(row.get("episode_cnt"));
                if title.is_empty() {
                    continue;
                }
                let cover = app_cover(
                    row.get("cover")
                        .or_else(|| row.get("series_cover"))
                        .and_then(Value::as_str)
                        .unwrap_or(""),
                );
                let desc = clean_text(
                    row.get("series_intro")
                        .or_else(|| row.get("video_desc"))
                        .and_then(Value::as_str)
                        .unwrap_or(""),
                );
                let play_count = parse_int(
                    row.get("play_count")
                        .or_else(|| row.get("play_cnt"))
                        .or_else(|| row.get("social_info").and_then(|s| s.get("play_count"))),
                );
                let label = row
                    .get("label")
                    .or_else(|| row.get("tag_info").and_then(|t| t.get("text")))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let raw_season_num = row
                    .get("season_num")
                    .or_else(|| row.get("season_number"))
                    .and_then(|v| {
                        v.as_u64()
                            .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
                    })
                    .unwrap_or(0);
                let season_num = if raw_season_num > 0 {
                    raw_season_num
                } else {
                    parse_season_num_from_title(&title)
                };
                let is_upcoming = ep_count == 0;
                let mut item = json!({
                    "series_id": rid,
                    "series_title": title,
                    "cover": cover,
                    "description": desc,
                    "episode_count": ep_count,
                    "play_count": play_count,
                    "upcoming": is_upcoming,
                    "statusText": if is_upcoming { "待上线" } else { "" },
                    "current": is_current,
                    "source": "hongguo",
                    "url": format!("{}/detail?series_id={}", SITE_ORIGIN, rid),
                });
                let base = normalize_season_base(&title);
                if season_num > 0 {
                    item["seasonNumber"] = json!(season_num);
                    if !base.is_empty() && label != "同IP" {
                        base_season_sets.entry(base.clone()).or_default().insert(season_num);
                        *base_play_sums.entry(base.clone()).or_insert(0) += play_count;
                    }
                }
                pending.push((season_num, label.to_string(), base, play_count, item));
            }
        }
        // 只保留与主系列 base 同名且不重复季号的条目作为 seasons；避免把不同作品的第2/3季混入换季条。
        let dominant_base = base_season_sets
            .iter()
            .max_by_key(|(b, set)| (set.len(), *base_play_sums.get(*b).unwrap_or(&0)))
            .map(|(b, _)| b.clone());
        let mut by_season: HashMap<u64, (u64, Value)> = HashMap::new();
        for (season_num, label, base, play_count, mut item) in pending {
            let is_current = item.get("current").and_then(Value::as_bool) == Some(true);
            let ep_count = item.get("episode_count").and_then(Value::as_u64).unwrap_or(0);
            let matches_dominant = dominant_base
                .as_deref()
                .map_or(false, |dom| !base.is_empty() && base == dom);
            if matches_dominant && label != "同IP" {
                let s_num = if season_num > 0 { season_num } else { 1 };
                item["seasonNumber"] = json!(s_num);
                let replace = by_season
                    .get(&s_num)
                    .map_or(true, |(prev_plays, _)| play_count > *prev_plays);
                if replace {
                    if let Some((_, evicted)) = by_season.insert(s_num, (play_count, item)) {
                        let ev_cur = evicted.get("current").and_then(Value::as_bool) == Some(true);
                        let ev_ep = evicted.get("episode_count").and_then(Value::as_u64).unwrap_or(0);
                        if !ev_cur && ev_ep > 0 {
                            same_ip.push(evicted);
                        }
                    }
                } else if !is_current && ep_count > 0 {
                    same_ip.push(item);
                }
            } else if !is_current && ep_count > 0 {
                same_ip.push(item);
            }
        }
        seasons.extend(by_season.into_iter().map(|(n, (_, v))| (n, v)));
        seasons.sort_by_key(|(n, _)| *n);
        let seasons_out: Vec<Value> = seasons.into_iter().map(|(_, v)| v).collect();
        Ok(json!({ "seasons": seasons_out, "sameIpWorks": same_ip }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recommendation_arrays_keep_all_candidates() {
        let row = json!({"video_data":[{"series_id":"a"},{"series_id":"b"}]});
        let videos = recommendation_videos(&row);
        assert_eq!(videos.len(), 2);
        assert_eq!(videos[1]["series_id"], "b");
        let single = json!({"video_data":{"series_id":"c"}});
        assert_eq!(recommendation_videos(&single)[0]["series_id"], "c");
    }

    #[test]
    fn recommendation_sampling_filters_before_limiting() {
        let mut state = RecommendState::default();
        state.mark_seen("old");
        let rows = vec![json!({"series_id":"old"}), json!({"series_id":"a"}),
            json!({"series_id":"a"}), json!({"series_id":"b"})];
        let batch = select_recommendations(rows, &state.seen_set, 2, true);
        assert_eq!(batch.len(), 2);
        assert_ne!(batch[0]["series_id"], batch[1]["series_id"]);
        assert!(batch.iter().all(|v| v["series_id"] != "old"));
        assert!(select_recommendations(vec![json!({"series_id":"old"})], &state.seen_set, 1, false).is_empty());
    }

    #[test]
    fn exhausted_pool_reuses_oldest_only_after_fresh_items_run_out() {
        let mut state = RecommendState::default();
        state.mark_seen("a");
        state.mark_seen("b");
        let rows = vec![json!({"series_id":"b"}), json!({"series_id":"a"})];
        let batch = state.sample_fallback(rows.clone(), 1);
        assert_eq!(batch[0]["series_id"], "a");
        state.mark_seen("a");
        assert_eq!(state.sample_fallback(rows.clone(), 1)[0]["series_id"], "b");
        let mut more = rows;
        more.push(json!({"series_id":"new"}));
        assert_eq!(state.sample_fallback(more, 2), vec![json!({"series_id":"new"})]);
    }

    #[test]
    fn recommendation_scope_switch_drops_previous_cursor() {
        let mut state = RecommendState::default();
        state.load_if_needed(Path::new("missing-guest-test.json"));
        state.offset = 42;
        state.mark_seen("old");
        state.load_if_needed(Path::new("missing-account-test.json"));
        assert_eq!(state.offset, 0);
        assert!(state.seen_set.is_empty());
    }

    #[test]
    fn new_release_dedup_merges_fields() {
        let rows = vec![
            json!({
                "series_id": "123456789",
                "title": "测试新剧",
                "cover": "",
                "episode_cnt": 0,
                "tag_info": { "text": "新剧" },
                "sub_title_list": [{ "content": "甜宠" }],
            }),
            json!({
                "series_id": "123456789",
                "title": "测试新剧",
                "cover": "https://p3-sign.douyinpic.com/a.jpg",
                "episode_cnt": 80,
                "video_desc": "简介",
                "sub_title_list": [{ "content": "今日上新" }, { "content": "古装" }],
            }),
        ];
        let out = collect_new_release_rows(&rows);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["episode_count"], 80);
        assert_eq!(out[0]["released_today"], true);
        assert_eq!(out[0]["description"], "简介");
        assert_eq!(out[0]["tags"], json!(["甜宠", "古装"]));
    }

    #[test]
    fn extract_first_episode_prefers_first_vid() {
        let outer = json!({ "vid": "999" });
        let row = json!({ "first_vid": "111", "video_list": [{ "vid": "222", "vid_index": 2 }] });
        assert_eq!(extract_first_episode(&outer, &row), ("111".to_string(), 1));
    }

    #[test]
    fn extract_recommended_episode_preserves_upstream_vid_and_index() {
        let outer = json!({ "vid": "222" });
        let row = json!({ "first_vid": "111", "video_list": [{ "vid": "222", "vid_index": 5 }] });
        assert_eq!(extract_recommended_episode(&outer, &row), ("222".to_string(), 5));
        let explicit = json!({ "vid": "333", "vid_index": 8, "first_vid": "111" });
        assert_eq!(extract_recommended_episode(&json!({}), &explicit), ("333".to_string(), 8));
        let fallback_row = json!({ "first_vid": "111" });
        assert_eq!(extract_recommended_episode(&json!({}), &fallback_row), ("111".to_string(), 1));
    }
}

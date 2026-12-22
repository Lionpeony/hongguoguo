//! 边缘节点健康度与动态排序器（移植自参考项目 hongguo-drama/src/native/app-race-source.js 的 createHostPicker）。
//! 维护 EWMA 耗时平滑权重与指数退避冷却（15s → 30s → 60s），避免重复打向已失败/限流节点。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const DEFAULT_EDGE_HOSTS: &[&str] = &[
    "api5-normal-sinfonlineb.fqnovel.com",
    "api5-normal-sinfonlinea.fqnovel.com",
    "api5-normal-sinfonlinec.fqnovel.com",
    "api5-normal-hl.fqnovel.com",
    "api5-normal-lf.fqnovel.com",
    "api5-normal-lq.fqnovel.com",
    "api5-normal.fqnovel.com",
    "api3-normal-hl.fqnovel.com",
    "api3-normal-lq.fqnovel.com",
    "api3-normal-lf.fqnovel.com",
];

const BASE_COOLDOWN_SECS: u64 = 15;
const MAX_COOLDOWN_SECS: u64 = 60;

#[derive(Clone, Debug, Default)]
struct HostStats {
    ok: u64,
    fails: u64,
    consecutive_fails: u32,
    ewma_ms: u64,
    cooldown_until: Option<Instant>,
}

pub struct HostPicker {
    hosts: Vec<&'static str>,
    stats: Mutex<HashMap<&'static str, HostStats>>,
    last_winner: Mutex<Option<&'static str>>,
}

impl HostPicker {
    pub fn new(hosts: &[&'static str]) -> Self {
        Self {
            hosts: hosts.to_vec(),
            stats: Mutex::new(HashMap::new()),
            last_winner: Mutex::new(None),
        }
    }

    pub fn mark_good(&self, host: &str, elapsed_ms: u64) {
        let Some(&key) = self.hosts.iter().find(|h| **h == host) else {
            return;
        };
        if let Ok(mut map) = self.stats.lock() {
            let entry = map.entry(key).or_default();
            entry.ok = entry.ok.saturating_add(1);
            entry.consecutive_fails = 0;
            entry.cooldown_until = None;
            let sample = elapsed_ms.max(1);
            entry.ewma_ms = if entry.ewma_ms > 0 {
                (entry.ewma_ms * 65 + sample * 35) / 100
            } else {
                sample
            };
        }
        if let Ok(mut winner) = self.last_winner.lock() {
            *winner = Some(key);
        }
    }

    pub fn mark_bad(&self, host: &str) {
        let Some(&key) = self.hosts.iter().find(|h| **h == host) else {
            return;
        };
        let now = Instant::now();
        if let Ok(mut map) = self.stats.lock() {
            let entry = map.entry(key).or_default();
            entry.fails = entry.fails.saturating_add(1);
            entry.consecutive_fails = entry.consecutive_fails.saturating_add(1);
            let exp = entry.consecutive_fails.saturating_sub(1).min(2);
            let backoff_secs = (BASE_COOLDOWN_SECS << exp).min(MAX_COOLDOWN_SECS);
            entry.cooldown_until = Some(now + Duration::from_secs(backoff_secs));
        }
        if let Ok(mut winner) = self.last_winner.lock() {
            if *winner == Some(key) {
                *winner = None;
            }
        }
    }

    /// 返回按健康度与 EWMA 延迟排序后的节点列表（健康节点在前，冷却节点按最早恢复时间在后）。
    pub fn ordered_hosts(&self, limit: usize) -> Vec<&'static str> {
        let now = Instant::now();
        let winner = self.last_winner.lock().ok().and_then(|w| *w);
        let map = self.stats.lock().unwrap_or_else(|e| e.into_inner());
        let mut healthy: Vec<(&'static str, u64, bool)> = Vec::new();
        let mut cooling: Vec<(&'static str, Instant)> = Vec::new();

        for &host in &self.hosts {
            let st = map.get(host);
            if let Some(until) = st.and_then(|s| s.cooldown_until) {
                if until > now {
                    cooling.push((host, until));
                    continue;
                }
            }
            let ewma = st.map(|s| s.ewma_ms).unwrap_or(0);
            let is_winner = winner == Some(host);
            healthy.push((host, ewma, is_winner));
        }

        // 上次成功节点优先；其次按已观测 EWMA 从小到大排（未探测过的节点排在已观测节点之后、保留原始顺序）。
        healthy.sort_by(|a, b| {
            b.2.cmp(&a.2)
                .then_with(|| match (a.1 > 0, b.1 > 0) {
                    (true, true) => a.1.cmp(&b.1),
                    (true, false) => std::cmp::Ordering::Less,
                    (false, true) => std::cmp::Ordering::Greater,
                    (false, false) => std::cmp::Ordering::Equal,
                })
        });
        cooling.sort_by_key(|item| item.1);

        let mut out: Vec<&'static str> = healthy.into_iter().map(|(h, _, _)| h).collect();
        out.extend(cooling.into_iter().map(|(h, _)| h));
        if limit > 0 && out.len() > limit {
            out.truncate(limit);
        }
        out
    }
}

pub fn global_host_picker() -> &'static HostPicker {
    static PICKER: OnceLock<HostPicker> = OnceLock::new();
    PICKER.get_or_init(|| HostPicker::new(DEFAULT_EDGE_HOSTS))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_fastest_healthy_host_and_cools_down_failed() {
        let picker = HostPicker::new(&["a.test", "b.test", "c.test"]);
        picker.mark_good("a.test", 300);
        picker.mark_good("b.test", 80);
        assert_eq!(picker.ordered_hosts(0)[0], "b.test");

        picker.mark_bad("b.test");
        let after_fail = picker.ordered_hosts(0);
        assert_ne!(after_fail[0], "b.test");
        assert_eq!(after_fail.last().copied(), Some("b.test"));
    }

    #[test]
    fn ewma_smooths_latency_and_recovers_after_good() {
        let picker = HostPicker::new(&["x.test", "y.test"]);
        picker.mark_good("x.test", 200);
        picker.mark_good("x.test", 100);
        let map = picker.stats.lock().unwrap();
        let ewma = map.get("x.test").unwrap().ewma_ms;
        // (200 * 65 + 100 * 35) / 100 = 165
        assert_eq!(ewma, 165);
        drop(map);

        picker.mark_bad("x.test");
        picker.mark_good("x.test", 50);
        let map = picker.stats.lock().unwrap();
        assert_eq!(map.get("x.test").unwrap().consecutive_fails, 0);
        assert!(map.get("x.test").unwrap().cooldown_until.is_none());
    }
}

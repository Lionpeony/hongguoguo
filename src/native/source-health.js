// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const PROVIDERS = Object.freeze(['app_race', 'app', 'web', 'openhongguo', 'sdk']);

function classifyCode(code = '') {
  const c = String(code || '').toUpperCase();
  if (['HTTP_444', 'HTTP_429', 'HTTP_403', 'ANONYMOUS_LIMITED', 'BUSINESS_REJECTED'].includes(c)) {
    return 'rate_limited';
  }
  if (['PUBLIC_ACCESS_LIMITED', 'PUBLIC_FALLBACK_UNAVAILABLE', 'PROTECTED_PLAYBACK_UNAVAILABLE'].includes(c)) {
    return 'access_limited';
  }
  if (['SDK_UNAVAILABLE', 'SDK_INIT_FAILED', 'SDK_SPAWN_FAILED'].includes(c)) {
    return 'unavailable';
  }
  if (['EMPTY_RESPONSE', 'TIMEOUT', 'ETIMEDOUT', 'NETWORK_ERROR', 'ERR_NETWORK', 'DEVICE_REGISTRATION_FAILED'].includes(c)) {
    return 'degraded';
  }
  return c ? 'degraded' : 'unknown';
}

function createSourceHealthMonitor({ now = () => Date.now() } = {}) {
  const state = new Map();
  for (const id of PROVIDERS) {
    state.set(id, { id, status: 'unknown', code: '', message: '', failCount: 0, okCount: 0, updatedAt: 0 });
  }

  function recordOutcome(provider, { ok = false, code = '', message = '' } = {}) {
    const id = String(provider || '');
    if (!id) return;
    const prev = state.get(id) || { id, status: 'unknown', code: '', message: '', failCount: 0, okCount: 0, updatedAt: 0 };
    if (ok) {
      state.set(id, {
        id,
        status: 'ok',
        code: '',
        message: '',
        failCount: 0,
        okCount: prev.okCount + 1,
        updatedAt: now(),
      });
      return;
    }
    state.set(id, {
      id,
      status: classifyCode(code),
      code: String(code || ''),
      message: String(message || '').slice(0, 160),
      failCount: prev.failCount + 1,
      okCount: prev.okCount,
      updatedAt: now(),
    });
  }

  function getHealthSummary() {
    const items = [...state.values()];
    const rateLimited = items.filter((i) => i.status === 'rate_limited').map((i) => i.id);
    const accessLimited = items.filter((i) => i.status === 'access_limited').map((i) => i.id);
    const degraded = items.filter((i) => i.status === 'degraded').map((i) => i.id);
    const healthy = items.filter((i) => i.status === 'ok').map((i) => i.id);

    let hint = '各片源暂未检测到异常';
    if (healthy.length === 0 && (rateLimited.length || degraded.length || accessLimited.length)) {
      if (rateLimited.length) hint = `部分片源触发接口限流（${rateLimited.join(', ')}），建议稍后重试或切换来源`;
      else if (degraded.length) hint = `上游片源返回空响应或超时（${degraded.join(', ')}），已自动尝试降级`;
      else hint = `当前片源存在访问受限（${accessLimited.join(', ')}），请检查是否为仅 App 开放集数`;
    } else if (rateLimited.length || degraded.length || accessLimited.length) {
      hint = `当前可用：${healthy.join(', ') || '自动选择'}；部分来源异常已自动降权`;
    } else if (healthy.length) {
      hint = `当前可用：${healthy.join(', ')}`;
    }

    return {
      updatedAt: now(),
      hint,
      healthy,
      rateLimited,
      accessLimited,
      degraded,
      providers: items,
    };
  }

  /**
   * 联动应急公告（若包含 disabled_sources 字段）将已声明不可用的源安全降权到末尾。
   */
  function applyEmergencyAnnouncement(announcement, playbackSourceOrder) {
    if (!announcement || announcement.active === false || !playbackSourceOrder) return false;
    const disabled = Array.isArray(announcement.disabled_sources)
      ? announcement.disabled_sources.map(String).filter(Boolean)
      : [];
    if (!disabled.length) return false;
    const current = playbackSourceOrder.getSourceOrder();
    const disabledSet = new Set(disabled);
    const reordered = [
      ...current.filter((id) => !disabledSet.has(id)),
      ...current.filter((id) => disabledSet.has(id)),
    ];
    for (const id of disabled) {
      recordOutcome(id, { ok: false, code: 'EMERGENCY_DISABLED', message: '应急公告标记暂不可用' });
    }
    playbackSourceOrder.setSourceOrder(reordered);
    return true;
  }

  function reset() {
    for (const id of PROVIDERS) {
      state.set(id, { id, status: 'unknown', code: '', message: '', failCount: 0, okCount: 0, updatedAt: 0 });
    }
  }

  return { recordOutcome, getHealthSummary, applyEmergencyAnnouncement, reset };
}

const defaultMonitor = createSourceHealthMonitor();

module.exports = {
  PROVIDERS,
  classifyCode,
  createSourceHealthMonitor,
  recordOutcome: defaultMonitor.recordOutcome,
  getHealthSummary: defaultMonitor.getHealthSummary,
  applyEmergencyAnnouncement: defaultMonitor.applyEmergencyAnnouncement,
  reset: defaultMonitor.reset,
};

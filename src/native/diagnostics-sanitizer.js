// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const SENSITIVE_KEY_RE = /(cookie|token|secret|password|passwd|authorization|session|device_id|deviceid|install_id|iid|cdid|openudid|clientudid|x-argus|x-ladon|x-medusa|x-helios|spade_a|contentkey|proxy_password|phone|mobile)/i;

function sanitizeString(input) {
  let text = String(input);
  // 脱敏 Windows / macOS / Linux 用户目录名
  text = text.replace(/([A-Za-z]:[\\/]+Users[\\/]+)([^\\/\s"']+)/gi, '$1<USER>');
  text = text.replace(/(\/Users\/)([^/\s"']+)/g, '$1<USER>');
  text = text.replace(/(\/home\/)([^/\s"']+)/g, '$1<USER>');
  // 脱敏 URL 查询串中的敏感参数与基础认证
  text = text.replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1<USER>:<REDACTED>@');
  text = text.replace(/([?&](?:device_id|iid|install_id|cdid|token|sessionid|cookie|x-signature|auth_key)=)[^&\s"']+/gi, '$1<REDACTED>');
  // 脱敏常见 Authorization / Cookie 键值
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1<REDACTED>');
  text = text.replace(/(sessionid|sid_tt|passport_csrf_token)=[^;\s"']+/gi, '$1=<REDACTED>');
  return text;
}

function sanitizeValue(value, depth = 0) {
  if (depth > 8) return '<TRUNCATED>';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 500).map((item) => sanitizeValue(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '<REDACTED>';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function createRingLogger(maxEntries = 300) {
  const entries = [];
  return {
    push(event, payload = {}) {
      entries.push({ t: Date.now(), event: String(event || ''), ...sanitizeValue(payload) });
      if (entries.length > maxEntries) entries.splice(0, entries.length - maxEntries);
    },
    list() {
      return entries.slice();
    },
    clear() {
      entries.length = 0;
    },
  };
}

module.exports = {
  sanitizeString,
  sanitizeValue,
  createRingLogger,
};

// SPDX-License-Identifier: GPL-3.0-only
// Adapted from hongguoTV AppCommentPages.kt + CommentTransport.kt (GPL-3.0).
'use strict';

/**
 * 红果 App 签名本集评论读取（只读，不携带账号凭证）。
 * 直接使用纯数字 vid 请求：
 *   POST https://api5-normal-sinfonlineb.fqnovel.com/novel/commentapi/comment/list/{vid}/v1/
 * 解决官网公开接口 /api/pc/comments 仅开放第 1 集（v1_...）导致第 2～N 集无评论的问题。
 */

const axios = require('axios');
const crypto = require('node:crypto');
const sign = require('./danmaku-sign');

const BASE_URL = 'https://api5-normal-sinfonlineb.fqnovel.com';
const USER_AGENT =
  'com.phoenix.read/73532 (Linux; U; Android 16; zh_CN; 25053RT47C; Build/BP2A.250605.031.A3; ' +
  'Cronet/TTNetVersion:04657795 2026-01-23 QuicVersion:c67e9834 2025-09-08)';
const TIMEOUT = 15000;
const MAX_BYTES = 2 * 1024 * 1024;
const CACHE_TTL = 60 * 1000;
const CACHE_MAX = 64;

const seriesPattern = /^\d{6,30}$/;
const deviceId = '7397450988462912345';
const installId = '7397450988462912346';

const cache = new Map();
const cursorMap = new Map(); // `${seriesId}:${vid}:${offset}` -> server cursor string
const pending = new Map();

function safeCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function safeTimestamp(value) {
  const sec = Number(value);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  const ms = sec < 1e12 ? sec * 1000 : sec;
  return ms <= Date.now() + 86400000 ? ms : null;
}

function limitMap(map, key, max = CACHE_MAX) {
  if (map.has(key)) {
    const val = map.get(key);
    map.delete(key);
    map.set(key, val);
  }
  while (map.size > max) map.delete(map.keys().next().value);
}

function parseAppComments(payload, { seriesId, vid, offset, count }) {
  if (!payload || typeof payload !== 'object' || Number(payload.code) !== 0) {
    throw new Error('评论接口未返回成功数据');
  }
  const data = payload.data;
  if (!data || typeof data !== 'object') throw new Error('评论响应格式异常');
  const info = data.common_list_info || {};
  const hasMore = info.has_more === true;
  const nextCursor = typeof info.cursor === 'string' ? info.cursor : '';
  const rows = Array.isArray(data.data_list) ? data.data_list : [];
  const items = [];
  const seen = new Set();
  for (const entry of rows.slice(0, 100)) {
    const row = entry?.comment;
    const common = row?.common;
    const expand = row?.expand;
    if (!row || !common || !expand) continue;
    if (String(common.group_id || '') !== vid || String(expand.book_id || '') !== seriesId) continue;
    if (Number(common.status) !== 1) continue;
    const id = String(row.comment_id || '').trim();
    const content = typeof common.content?.text === 'string' ? common.content.text.trim().slice(0, 20000) : '';
    if (!id || id.length > 120 || !content || seen.has(id)) continue;
    seen.add(id);
    const user = common.user_info?.base_info || {};
    const rawAvatar = typeof user.user_avatar === 'string' ? user.user_avatar : '';
    const avatar = /^https?:\/\//i.test(rawAvatar) ? rawAvatar.slice(0, 4096) : '';
    items.push({
      id,
      content,
      author: (typeof user.user_name === 'string' ? user.user_name.slice(0, 200) : '') || '红果用户',
      avatar,
      createdAt: safeTimestamp(common.create_timestamp),
      likes: safeCount(row.stat?.digg_count),
      replies: safeCount(row.stat?.reply_count),
      rating: null,
    });
  }
  const nextOffset = offset + count;
  if (hasMore && nextCursor && nextCursor.length <= 8192) {
    const cKey = `${seriesId}:${vid}:${nextOffset}`;
    cursorMap.set(cKey, nextCursor);
    limitMap(cursorMap, cKey, CACHE_MAX * 2);
  }
  return {
    success: true,
    source: 'app',
    series_id: seriesId,
    group_id: vid,
    scope: 'episode',
    total: Math.max(safeCount(info.total), items.length),
    has_more: hasMore && Boolean(nextCursor),
    next_offset: hasMore && nextCursor ? nextOffset : null,
    items,
  };
}

async function fetchAppEpisodeComments({ seriesId, vid, offset = 0, count = 20 } = {}) {
  const sid = String(seriesId || '');
  const episode = String(vid || '');
  const off = Number.isInteger(offset) && offset >= 0 ? offset : 0;
  const limit = Number.isInteger(count) && count >= 1 && count <= 30 ? count : 20;
  if (!seriesPattern.test(sid) || !seriesPattern.test(episode)) {
    return { success: false, code: 'APP_COMMENTS_INVALID', error: '评论请求编号无效' };
  }
  const cacheKey = JSON.stringify([sid, episode, off, limit]);
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.value;
  if (pending.has(cacheKey)) return pending.get(cacheKey);

  const task = (async () => {
    try {
      const cursor = off > 0 ? (cursorMap.get(`${sid}:${episode}:${off}`) || '') : '';
      if (off > 0 && !cursor) {
        return {
          success: false,
          code: 'APP_COMMENTS_CURSOR_EXPIRED',
          error: '翻页已过期，请刷新评论后重试',
        };
      }
      const stampMs = Date.now();
      const stamp = Math.floor(stampMs / 1000);
      const nonce = crypto.randomBytes(sign.NONCE_BYTES || 16);
      const rawQuery = sign.buildQuery({ stampMs, deviceId, installId });
      const payload = {
        comment_source: 4,
        server_channel: 18,
        group_id: episode,
        group_type: 30,
        comment_type: 4,
        sort: 1,
        need_count: true,
        count: limit,
        cursor,
        aid: 8662,
        compliance_status: 0,
        business_param: { book_id: sid, req_type: 0 },
      };
      const bodyStr = JSON.stringify(payload);
      const sigHeaders = sign.signCommentHeaders({ rawQuery, stamp, nonce });
      const url = `${BASE_URL}/novel/commentapi/comment/list/${encodeURIComponent(episode)}/v1/?${rawQuery}`;
      const response = await axios.post(url, bodyStr, {
        timeout: TIMEOUT,
        signal: AbortSignal.timeout(TIMEOUT),
        maxRedirects: 0,
        maxContentLength: MAX_BYTES,
        responseType: 'json',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          'X-XS-From-Web': '0',
          'Sdk-Version': '2',
          'Comment-Source': '4',
          'Server-Channel': '18',
          ...sigHeaders,
        },
      });
      const value = parseAppComments(response.data, { seriesId: sid, vid: episode, offset: off, count: limit });
      cache.set(cacheKey, { expires: Date.now() + CACHE_TTL, value });
      limitMap(cache, cacheKey);
      return value;
    } catch (error) {
      return {
        success: false,
        code: 'APP_COMMENTS_FAILED',
        error: error?.message || '评论加载失败，请重试',
      };
    } finally {
      pending.delete(cacheKey);
    }
  })();
  pending.set(cacheKey, task);
  return task;
}

module.exports = { fetchAppEpisodeComments, parseAppComments };

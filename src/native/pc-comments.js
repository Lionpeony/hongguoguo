'use strict';

/**
 * Public PC comment reader.
 *
 * The anonymous web page exposes a paged JSON endpoint with real totals,
 * ratings and reply counts. It is read-only and needs no account cookies.
 * Episode scope is attempted with the episode vid (the same id used by the
 * official danmaku endpoint); callers must keep a fallback for pages that
 * reject it.
 */

const axios = require('axios');
const { fetchPublicDetails } = require('./public-details');
const { fetchAppEpisodeComments } = require('./app-comments');

const SITE = 'https://hongguoduanju.com';
const ENDPOINT = `${SITE}/api/pc/comments`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT = 10000;
const MAX_BYTES = 8 * 1024 * 1024;
const CACHE_TTL = 60 * 1000;
const CACHE_MAX = 64;

const cache = new Map();
const pending = new Map();

const seriesPattern = /^\d{6,30}$/;
const v1Pattern = /^v1_[A-Za-z0-9_-]{6,120}$/;
const groupPattern = /^(?:\d{6,30}|v1_[A-Za-z0-9_-]{6,120})$/;
const count = value => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
};
const text = value => typeof value === 'string' ? value.slice(0, 20000) : '';
const avatar = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value.slice(0, 4096) : '';
const timestamp = value => {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const ms = seconds < 1e12 ? seconds * 1000 : seconds;
  return ms <= Date.now() + 86400000 ? ms : null;
};

function normalize(payload, request) {
  const data = payload?.data;
  if (!data || typeof data !== 'object') throw new Error('评论接口未返回数据');
  const items = [];
  const seen = new Set();
  for (const row of Array.isArray(data.items) ? data.items : []) {
    if (!row || typeof row !== 'object') continue;
    const id = String(row.id || '').trim();
    if (!id || seen.has(id) || !text(row.content).trim()) continue;
    seen.add(id);
    items.push({
      id,
      content: text(row.content),
      author: text(row.user_name).slice(0, 200) || '红果用户',
      avatar: avatar(row.user_avatar),
      createdAt: timestamp(row.create_time),
      likes: count(row.digg_count),
      replies: count(row.reply_count),
      rating: Number.isFinite(Number(row.rating)) ? Number(row.rating) : null,
    });
  }
  return {
    success: true,
    series_id: request.seriesId,
    group_id: request.groupId,
    scope: request.scope,
    total: count(data.total_count),
    has_more: data.has_more === true,
    next_offset: Number.isFinite(Number(data.next_offset)) ? Number(data.next_offset) : null,
    items,
  };
}

function limit(cacheKey) {
  const stored = cache.get(cacheKey);
  if (stored) {
    cache.delete(cacheKey);
    cache.set(cacheKey, stored);
  }
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

async function resolveEpisodeGroup(seriesId, groupId, episodeIndex) {
  if (v1Pattern.test(groupId) || !Number.isInteger(episodeIndex) || episodeIndex < 1) {
    return { groupId, locked: false };
  }
  const details = await fetchPublicDetails(seriesId);
  if (!details?.success) return { groupId, locked: false };
  const list = Array.isArray(details.public_vid_list) ? details.public_vid_list : [];
  const mapped = list[episodeIndex - 1] || (episodeIndex === 1 && v1Pattern.test(details.public_vid || '') ? details.public_vid : '');
  if (mapped && v1Pattern.test(mapped)) return { groupId: mapped, locked: false };
  if (list.length > 0 && episodeIndex > list.length) return { groupId, locked: true };
  return { groupId, locked: false };
}

async function fetchPcComments(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return { success: false, error: '评论请求无效' };
  const seriesId = String(options.seriesId || '');
  const groupId = String(options.groupId || '');
  const scope = options.scope === 'episode' ? 'episode' : options.scope === 'series' ? 'series' : '';
  const offset = Number(options.offset ?? 0);
  const countValue = Number(options.count ?? 20);
  const episodeIndex = Number.isInteger(options.episodeIndex) && options.episodeIndex >= 1 ? options.episodeIndex : null;
  if (!seriesPattern.test(seriesId) || !groupPattern.test(groupId)) return { success: false, error: '评论请求编号无效' };
  if (!scope) return { success: false, error: '评论请求范围无效' };
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return { success: false, error: '评论页码无效' };
  if (!Number.isSafeInteger(countValue) || countValue < 1 || countValue > 30) return { success: false, error: '评论条数无效' };

  const request = { seriesId, groupId, scope, offset, count: countValue, episodeIndex };
  const cacheKey = JSON.stringify([seriesId, groupId, scope, offset, countValue, episodeIndex]);
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.value;
  if (pending.has(cacheKey)) return pending.get(cacheKey);

  const task = (async () => {
    try {
      let targetGroupId = groupId;
      if (scope === 'episode' && !v1Pattern.test(groupId) && episodeIndex) {
        const resolved = await resolveEpisodeGroup(seriesId, groupId, episodeIndex);
        if (resolved.locked || !v1Pattern.test(resolved.groupId)) {
          // 官网仅公开前几集 v1_... ID；详情失败、无公开映射或超出公开集数时，均回退到 App 签名评论接口。
          const appResult = await fetchAppEpisodeComments({ seriesId, vid: groupId, offset, count: countValue });
          if (appResult?.success) {
            cache.set(cacheKey, { expires: Date.now() + CACHE_TTL, value: appResult });
            limit(cacheKey);
            return appResult;
          }
          if (resolved.locked) {
            return {
              success: false,
              code: 'PC_COMMENTS_LOCKED',
              source_limited: true,
              error: '官网未开放本集公开评论，请到红果短剧 App 查看。',
            };
          }
        }
        targetGroupId = resolved.groupId;
      }
      const response = await axios.get(ENDPOINT, {
        params: { series_id: seriesId, group_id: targetGroupId, scope, offset: String(offset), count: String(countValue) },
        timeout: TIMEOUT,
        signal: AbortSignal.timeout(TIMEOUT),
        maxRedirects: 0,
        responseType: 'json',
        maxContentLength: MAX_BYTES,
        headers: { 'User-Agent': UA, Referer: `${SITE}/` },
      });
      const body = response.data;
      if (body?.isSuccess !== true) {
        return { success: false, code: 'PC_COMMENTS_UNAVAILABLE',
          error: `评论暂时无法加载${body?.reason ? `（${String(body.reason).slice(0, 40)}）` : ''}` };
      }
      const value = normalize(body, { ...request, groupId: targetGroupId });
      cache.set(cacheKey, { expires: Date.now() + CACHE_TTL, value });
      limit(cacheKey);
      return value;
    } catch (error) {
      const errBody = error.response?.data;
      if (errBody && errBody.isSuccess === false) {
        return { success: false, code: 'PC_COMMENTS_UNAVAILABLE',
          error: `评论暂时无法加载${errBody.reason ? `（${String(errBody.reason).slice(0, 40)}）` : ''}` };
      }
      const timedOut = ['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'].includes(error.code);
      return { success: false, code: timedOut ? 'PC_COMMENTS_TIMEOUT' : 'PC_COMMENTS_FAILED',
        error: timedOut ? '评论加载超时，请重试' : '评论加载失败，请重试' };
    } finally {
      pending.delete(cacheKey);
    }
  })();
  pending.set(cacheKey, task);
  return task;
}

module.exports = { fetchPcComments, normalize };

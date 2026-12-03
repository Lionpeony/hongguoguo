const { createHash } = require('node:crypto');
const { fetchPublicDetails } = require('./public-details');

const NOTICE = '官网仅提供本集部分评论，暂未提供可用的公开翻页接口；更多评论请到红果短剧 App 查看。';

const v1Pattern = /^v1_[A-Za-z0-9_-]{6,120}$/;
const episodePattern = /^(?:\d{6,30}|v1_[A-Za-z0-9_-]{6,120})$/;

async function fetchEpisodeComments(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return { success: false, error: '评论请求无效' };
  const { seriesId, episodeId, cursor = null, limit = 30, episodeIndex = null } = options;
  if (typeof seriesId !== 'string' || !/^\d{6,30}$/.test(seriesId) ||
      typeof episodeId !== 'string' || !episodePattern.test(episodeId) ||
      !Number.isInteger(limit) || limit < 1 || limit > 30) return { success: false, error: '评论请求编号或条数无效' };
  if (cursor !== null) return { success: false, source_limited: true, error: NOTICE };
  let targetEpisodeId = episodeId;
  let details = await fetchPublicDetails(seriesId, targetEpisodeId);
  if (!details.success && !v1Pattern.test(episodeId) && Number.isInteger(episodeIndex) && episodeIndex >= 1) {
    const seriesDetails = await fetchPublicDetails(seriesId);
    if (seriesDetails?.success) {
      const list = Array.isArray(seriesDetails.public_vid_list) ? seriesDetails.public_vid_list : [];
      const mapped = list[episodeIndex - 1] || (episodeIndex === 1 && v1Pattern.test(seriesDetails.public_vid || '') ? seriesDetails.public_vid : '');
      if (mapped && v1Pattern.test(mapped)) {
        targetEpisodeId = mapped;
        details = await fetchPublicDetails(seriesId, targetEpisodeId);
      } else if (list.length > 0 && episodeIndex > list.length) {
        return { success: false, source_limited: true, code: 'EPISODE_COMMENTS_UNAVAILABLE',
          error: '官网未开放本集公开评论，请到红果短剧 App 查看。' };
      }
    }
  }
  if (!details.success) return details;
  const seen = new Set();
  const items = [];
  for (const review of details.episode_reviews?.items || []) {
    // The public preview has no comment IDs; hash stable fields, excluding changing like counts.
    const id = createHash('sha256').update(JSON.stringify([seriesId, episodeId, review.author, review.created_at, review.content])).digest('hex');
    if (seen.has(id)) continue;
    seen.add(id);
    items.push({ id, content: review.content });
    if (items.length >= limit) break;
  }
  // shortcut: anonymous SSR exposes a preview only; use real cursors when a public paging API exists.
  return { success: true, series_id: seriesId, episode_id: episodeId, items, next_cursor: null,
    has_more: false, total: details.episode_reviews?.total ?? null, source_limited: true, notice: NOTICE };
}

module.exports = { fetchEpisodeComments };

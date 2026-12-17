const axios = require('axios');
const { readRouterData, publicMetadata } = require('./catalog');
const { fetchAppEpisodeList } = require('./app-source');
const SITE = 'https://hongguoduanju.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const cache = new Map();
const pending = new Map();
const appStatsCache = new Map();
const appStatsPending = new Map();
const count = value => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const unitMatch = /^(\d+(?:\.\d+)?)\s*([万亿])$/.exec(trimmed);
    if (unitMatch) {
      const base = Number(unitMatch[1]);
      if (Number.isFinite(base) && base >= 0) {
        return Math.round(base * (unitMatch[2] === '亿' ? 100000000 : 10000));
      }
    }
  }
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
};

async function fetchAppSocialStats(seriesId, vid = '', loader = fetchAppEpisodeList) {
  if (typeof loader !== 'function') return null;
  const useCache = loader === fetchAppEpisodeList;
  const cached = useCache ? appStatsCache.get(seriesId) : null;
  let detail = cached && cached.expires > Date.now() ? cached.data : null;
  if (!detail) {
    let req = useCache ? appStatsPending.get(seriesId) : null;
    if (!req) {
      req = Promise.resolve()
        .then(() => loader(seriesId))
        .then(res => {
          if (useCache && res && Array.isArray(res.episodes)) {
            appStatsCache.set(seriesId, { expires: Date.now() + 2 * 60 * 1000, data: res });
            if (appStatsCache.size > 48) appStatsCache.delete(appStatsCache.keys().next().value);
          }
          return res;
        })
        .catch(() => null)
        .finally(() => {
          if (useCache) appStatsPending.delete(seriesId);
        });
      if (useCache) appStatsPending.set(seriesId, req);
    }
    detail = await req;
  }
  if (!detail || !Array.isArray(detail.episodes)) return null;
  const ep = vid ? detail.episodes.find(item => String(item?.vid || '') === String(vid)) : detail.episodes[0];
  const epLike = count(ep?.like_count ?? ep?.digged_count);
  const seriesLike = count(detail.like_count);
  const seriesFavorite = count(detail.favorite_count ?? detail.followed_cnt);
  return {
    description: typeof detail.description === 'string' ? detail.description : '',
    cover: typeof detail.cover === 'string' ? detail.cover : '',
    like_count: seriesLike && seriesLike > 0 ? seriesLike : epLike,
    favorite_count: seriesFavorite,
    episode_like_count: vid ? epLike : null,
  };
}

// Export review limit adapted from jayeeliu's PR #61 (GPL-3.0).
function reviews(value, max = 50) {
  return { total: count(value?.total_count), items: (Array.isArray(value?.reviews) ? value.reviews : [])
    .filter(item => typeof item?.content === 'string' && item.content.trim()).slice(0, max).map(item => {
      const created = count(item.create_time);
      return { author: typeof item.user_name === 'string' ? item.user_name.slice(0, 200) : '',
        avatar: typeof item.user_avatar === 'string' && /^https?:\/\//i.test(item.user_avatar) ? item.user_avatar.slice(0, 4096) : '',
        content: item.content.slice(0, 20000), created_at: created ? created * (created < 1e12 ? 1000 : 1) : null,
        likes: count(item.digg_count), rating: count(item.rating) };
    }) };
}

function parsePublicDetails(html, seriesId, vid = '', options = {}) {
  const router = readRouterData(html);
  const data = Object.values(router.loaderData || {}).find(value => value?.seriesDetail && value.isSuccess !== false);
  if (!data) throw new Error('来源页面未返回公开剧集信息');
  if (String(data.seriesDetail.series_id) !== seriesId) throw new Error('来源页面剧集不匹配');
  if (vid && String(data.vid) !== vid) throw new Error('来源页面分集不匹配');
  const social = data.seriesSocialInfo || {};
  return { success: true, series_id: seriesId, episode_id: vid || null,
    public_vid: typeof data.vid === 'string' ? data.vid : '',
    public_vid_list: Array.isArray(data.seriesDetail?.vid_list) ? data.seriesDetail.vid_list.filter(item => typeof item === 'string' && item) : [],
    ...publicMetadata(data.seriesDetail),
    series_title: typeof data.seriesDetail.series_name === 'string' ? data.seriesDetail.series_name : '',
    total: count(data.seriesDetail.episode_cnt),
    description: typeof data.seriesDetail.series_intro === 'string' ? data.seriesDetail.series_intro : '',
    cover: typeof data.seriesDetail.series_cover === 'string' ? data.seriesDetail.series_cover : '',
    rating: count(social.rating), rating_count: count(social.rating_count),
    like_count: count(social.series_like_count), favorite_count: count(social.series_favorite_count),
    reviews: reviews(social.reviews, options.reviewsLimit ?? 50), episode_reviews: vid ? reviews(data.episodeSocialInfo?.reviews, options.reviewsLimit ?? 50) : null,
    episode_like_count: vid ? count(data.episodeSocialInfo?.episode_like_count) : null,
    sourceUrl: vid ? `${SITE}/player/${seriesId}/${vid}` : `${SITE}/detail?series_id=${seriesId}` };
}

async function fetchPublicDetails(seriesId, vid = '', options = {}) {
  seriesId = String(seriesId || '');
  vid = String(vid || '');
  const reviewsLimit = Number.isInteger(options.reviewsLimit) && options.reviewsLimit > 0 ? options.reviewsLimit : 50;
  if (!/^\d{6,30}$/.test(seriesId) || (vid && !/^\d{6,30}$/.test(vid))) return { success: false, error: '仅支持有效的红果剧集和分集编号' };
  const url = vid ? `${SITE}/player/${seriesId}/${vid}` : `${SITE}/detail?series_id=${seriesId}`;
  const cacheKey = `${url}#r${reviewsLimit}`;
  if (cache.get(cacheKey)?.expires > Date.now()) return cache.get(cacheKey).data;
  if (pending.has(cacheKey)) return pending.get(cacheKey);
  const request = (async () => {
    try {
      // Axios defaults preserve the app's configured proxy; no cookies or account headers are added.
      const response = await axios.get(url, { timeout: 10000, signal: AbortSignal.timeout(10000),
        maxRedirects: 0, responseType: 'text', maxContentLength: 8 * 1024 * 1024,
        headers: { 'User-Agent': UA, Referer: `${SITE}/` } });
      let data = parsePublicDetails(response.data, seriesId, vid, { reviewsLimit });
      const allowFallback = options.allowAppFallback !== false;
      if (allowFallback && data && (data.like_count == null || data.favorite_count == null || (vid && data.episode_like_count == null))) {
        const detailLoader = options.appDetailLoader || fetchAppEpisodeList;
        const needWebDetailMeta = Boolean(vid) && (data.like_count == null || data.favorite_count == null);
        const [appStats, webDetailMeta] = await Promise.all([
          detailLoader ? fetchAppSocialStats(seriesId, vid, detailLoader) : Promise.resolve(null),
          needWebDetailMeta
            ? axios.get(`${SITE}/detail?series_id=${seriesId}`, {
                timeout: 6000, signal: AbortSignal.timeout(6000),
                maxRedirects: 0, responseType: 'text', maxContentLength: 8 * 1024 * 1024,
                headers: { 'User-Agent': UA, Referer: `${SITE}/` },
              }).then(resp => parsePublicDetails(resp.data, seriesId, '', { reviewsLimit: 1 })).catch(() => null)
            : Promise.resolve(null),
        ]);
        data = {
          ...data,
          like_count: data.like_count ?? webDetailMeta?.like_count ?? appStats?.like_count ?? null,
          favorite_count: data.favorite_count ?? webDetailMeta?.favorite_count ?? appStats?.favorite_count ?? null,
          episode_like_count: data.episode_like_count ?? appStats?.episode_like_count ?? null,
        };
      }
      cache.set(cacheKey, { expires: Date.now() + 5 * 60 * 1000, data });
      if (cache.size > 64) cache.delete(cache.keys().next().value);
      return data;
    } catch (error) {
      if (vid && error.response?.status === 302) {
        try {
          const redirect = new URL(error.response.headers?.location, SITE);
          if (redirect.origin === SITE && !redirect.username && !redirect.password &&
              new RegExp(`^/player/${seriesId}/(?:\\d{6,30}|v1_[A-Za-z0-9_-]{6,120})$`).test(redirect.pathname) &&
              redirect.searchParams.get('pc_locked_episode') === vid) {
            return { success: false, sourceUrl: url, source_limited: true,
              code: 'EPISODE_COMMENTS_UNAVAILABLE', error: '官网未开放本集评论，请到红果短剧 App 查看。' };
          }
        } catch (_) {}
      }
      if (options.allowAppFallback === true) {
        try {
          const detailLoader = options.appDetailLoader || fetchAppEpisodeList;
          const [webDetailMeta, appStats] = await Promise.all([
            vid
              ? axios.get(`${SITE}/detail?series_id=${seriesId}`, {
                  timeout: 6000, signal: AbortSignal.timeout(6000),
                  maxRedirects: 0, responseType: 'text', maxContentLength: 8 * 1024 * 1024,
                  headers: { 'User-Agent': UA, Referer: `${SITE}/` },
                }).then(resp => parsePublicDetails(resp.data, seriesId, '', { reviewsLimit })).catch(() => null)
              : Promise.resolve(null),
            detailLoader ? fetchAppSocialStats(seriesId, vid, detailLoader) : Promise.resolve(null),
          ]);
          if (webDetailMeta || appStats) {
            const merged = {
              ...(webDetailMeta || {
                success: true,
                series_id: seriesId,
                episode_id: vid || null,
                reviews: { total: null, items: [] },
                episode_reviews: null,
                sourceUrl: url,
              }),
              description: webDetailMeta?.description || appStats?.description || '',
              cover: webDetailMeta?.cover || appStats?.cover || '',
              like_count: webDetailMeta?.like_count ?? appStats?.like_count ?? null,
              favorite_count: webDetailMeta?.favorite_count ?? appStats?.favorite_count ?? null,
              episode_like_count: webDetailMeta?.episode_like_count ?? appStats?.episode_like_count ?? null,
            };
            cache.set(cacheKey, { expires: Date.now() + 2 * 60 * 1000, data: merged });
            if (cache.size > 64) cache.delete(cache.keys().next().value);
            return merged;
          }
        } catch (_) {}
      }
      return { success: false, sourceUrl: url, error: ['ECONNABORTED', 'ERR_CANCELED'].includes(error.code)
        ? '公开评论加载超时，请重试' : error.response ? `公开评论加载失败（HTTP ${error.response.status}）` : error.message };
    } finally { pending.delete(cacheKey); }
  })();
  pending.set(cacheKey, request);
  return request;
}

module.exports = { fetchPublicDetails, parsePublicDetails };

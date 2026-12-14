// 推荐流纯数据模型：分类、归一化、去重与计数格式化。
// 组件只负责取数与播放，形状兼容逻辑集中在这里，便于单测。

export const FEED_TABS = [
  { id: 'recommended', label: '推荐' },
  { id: 'real', label: '真人剧' },
  { id: 'comic', label: '漫剧' },
  { id: 'ai', label: 'AI剧' },
  { id: 'following', label: '关注' },
  { id: 'guess', label: '猜你喜欢' },
];

const text = value => typeof value === 'string' ? value.trim() : '';
const httpsCover = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';
const number = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};

export function normalizeFeedItem(item, source = '') {
  if (!item || typeof item !== 'object') return null;
  const seriesId = String(item.series_id || item.id || '').trim();
  const seriesTitle = text(item.series_title) || text(item.series_name) || text(item.title) || text(item.book_name);
  if (!/^\d{6,30}$/.test(seriesId) || !seriesTitle || item.locked === true) return null;
  const tags = Array.isArray(item.tags)
    ? [...new Set(item.tags.filter(tag => typeof tag === 'string' && tag.trim()).map(tag => tag.trim()))].slice(0, 8)
    : [];
  return {
    series_id: seriesId,
    series_title: seriesTitle,
    cover: httpsCover(item.cover) || httpsCover(item.series_cover) || httpsCover(item.series_cover_url) || httpsCover(item.thumb_url),
    episode_count: number(item.episode_count) || number(item.episode_cnt) || number(item.total),
    first_vid: /^\d{1,30}$/.test(String(item.first_vid || '')) ? String(item.first_vid) : '',
    first_vid_index: Number(item.first_vid_index) > 0 ? Math.floor(Number(item.first_vid_index)) : 0,
    tags,
    intro: text(item.intro) || text(item.description) || text(item.series_intro),
    content_type: text(item.content_type) || text(item.contentType),
    source: text(source) || text(item.source),
    account: item.account === true,
    favorite: item.favorite === true,
  };
}

export function mergeFeedItems(...lists) {
  const seen = new Set();
  const merged = [];
  for (const list of lists) {
    for (const raw of Array.isArray(list) ? list : []) {
      const item = raw && raw.series_title ? raw : normalizeFeedItem(raw);
      if (!item || seen.has(item.series_id)) continue;
      seen.add(item.series_id);
      merged.push(item);
    }
  }
  return merged;
}

export function filterDismissed(items, dismissed) {
  const hidden = dismissed instanceof Set ? dismissed : new Set(Array.isArray(dismissed) ? dismissed : []);
  return (Array.isArray(items) ? items : []).filter(item => item && !hidden.has(String(item.series_id)));
}

// 同 IP 系列合并：仅当两边标题都带季号且基础标题相同时才合并，
// 保留集数更多的一条，避免把不同剧误并成一部。
const SEASON_MARK = /(第[一二三四五六七八九十百\d]+[季部]|[一二三四五六七八九十\d]+季)$/;
function seriesFamilyKey(title) {
  const raw = String(title || '').replace(/\s+/g, '');
  if (!SEASON_MARK.test(raw)) return '';
  return raw.replace(SEASON_MARK, '');
}
export function collapseSeriesFamilies(items) {
  const list = Array.isArray(items) ? items : [];
  const out = [];
  const at = new Map();
  for (const item of list) {
    const key = seriesFamilyKey(item?.series_title);
    if (!key) { out.push(item); continue; }
    const index = at.get(key);
    if (index == null) { at.set(key, out.length); out.push(item); continue; }
    const prev = out[index];
    if ((Number(item.episode_count) || 0) > (Number(prev.episode_count) || 0)) out[index] = item;
  }
  return out;
}

export function guessFeed({ history = [], favorites = [], local = [], browsePages = [] } = {}) {
  const known = mergeFeedItems(history, favorites, local);
  const fresh = mergeFeedItems(...browsePages);
  const knownIds = new Set(known.map(item => item.series_id));
  return [...known, ...fresh.filter(item => !knownIds.has(item.series_id))];
}

/**
 * App 风格动态推荐重排：
 * 1) 未曝光且未看过的剧优先；2) 命中用户常看题材标签适当加权；3) 叠加随机扰动，避免每次启动同一批从第一名看起。
 */
export function rankRecommendedFeed({ pools = [], seenIds = [], watchedIds = [], preferredTags = [], rng = Math.random } = {}) {
  const candidates = mergeFeedItems(...pools);
  const seen = seenIds instanceof Set ? seenIds : new Set(Array.isArray(seenIds) ? seenIds.map(String) : []);
  const watched = watchedIds instanceof Set ? watchedIds : new Set(Array.isArray(watchedIds) ? watchedIds.map(String) : []);
  const tagWeights = new Map();
  for (const tag of Array.isArray(preferredTags) ? preferredTags : []) {
    const key = String(tag || '').trim();
    if (key) tagWeights.set(key, (tagWeights.get(key) || 0) + 1);
  }
  return candidates
    .map(item => {
      const id = String(item.series_id);
      let score = rng() * 10;
      for (const tag of item.tags || []) {
        const w = tagWeights.get(tag);
        if (w) score += Math.min(w, 3) * 2.5;
      }
      if (seen.has(id)) score -= 100;
      if (watched.has(id)) score -= 200;
      return { item, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.item);
}

export function formatCount(value) {
  const count = Number(value);
  if (!Number.isFinite(count) || count <= 0) return '';
  if (count < 10000) return String(Math.floor(count));
  if (count < 100000000) {
    const amount = count / 10000;
    const shown = amount >= 10 ? Math.floor(amount) : Math.floor(amount * 10) / 10;
    return `${shown}万`;
  }
  const amount = count / 100000000;
  const shown = amount >= 10 ? Math.floor(amount) : Math.floor(amount * 10) / 10;
  return `${shown}亿`;
}

export function formatTime(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function tabLabel(id) {
  return FEED_TABS.find(tab => tab.id === id)?.label || '';
}

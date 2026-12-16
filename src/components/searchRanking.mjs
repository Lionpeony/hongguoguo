/**
 * 搜索结果的标题归一化与相关性排序。
 * 全角/半角、空格和标点不影响匹配（例如“言出法随，诸天万界”与“言出法随 诸天万界”）。
 */
export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
 * 关键词相关过滤：只剔除“与搜索词完全无字面交集”的结果，保留近似/换皮剧
 * （如搜“全球死考”要保留“全球终考/全球试炼”这类同题材近似标题）。
 * 判定：标题/简介/标签里能出现搜索词的任意 ≥2 字连续片段（单字词则直接包含）即保留。
 * 返回空数组时由调用方回退为不过滤，避免误删全部。
 */
export function filterByKeyword(results, keyword) {
  const list = Array.isArray(results) ? results : [];
  const tokens = String(keyword ?? '')
    .split(/[\s\p{P}\p{S}]+/u)
    .map(normalizeSearchText)
    .filter(token => token.length > 0);
  if (!tokens.length) return list;
  return list.filter(item => {
    const hay = normalizeSearchText([
      item?.series_title, item?.series_intro, item?.description, ...(Array.isArray(item?.tags) ? item.tags : []),
    ].join(' '));
    if (!hay) return false;
    return tokens.some(token => sharesFragment(hay, token));
  });
}

function sharesFragment(hay, token) {
  if (token.length === 1) return hay.includes(token);
  const max = Math.min(token.length, 6);
  for (let len = max; len >= 2; len -= 1) {
    for (let start = 0; start + len <= token.length; start += 1) {
      if (hay.includes(token.slice(start, start + len))) return true;
    }
  }
  return false;
}

export function rankSearchResults(results, keyword) {
  const query = normalizeSearchText(keyword);
  // 同一部剧常被多来源/多版本重复下发：按 series_id 合并为一条，保留先到者并补空字段。
  const byId = new Map();
  for (const item of Array.isArray(results) ? results : []) {
    if (!item?.series_id || !item?.series_title) continue;
    const id = String(item.series_id);
    const prev = byId.get(id);
    if (!prev) { byId.set(id, { ...item }); continue; }
    if (!prev.cover && item.cover) prev.cover = item.cover;
    if (!prev.episode_count && item.episode_count) prev.episode_count = item.episode_count;
    if (!prev.first_vid && item.first_vid) { prev.first_vid = item.first_vid; prev.first_vid_index = item.first_vid_index; }
    if (!prev.series_intro && item.series_intro) prev.series_intro = item.series_intro;
    if (!prev.tags?.length && item.tags?.length) prev.tags = item.tags;
  }
  return [...byId.values()].map(item => {
    const title = normalizeSearchText(item.series_title);
    const description = normalizeSearchText(item.series_intro || item.description || '');
    const titleMatch = !!query && title.includes(query);
    // App 上新补搜支持“用户多打了季数/后缀”的反向匹配；这类结果仍算标题命中，
    // 不能因为标题比搜索词短就被排到“其他结果”里。
    const reverseMatch = item.new_release === true && title.length >= 2 && !!query && query.includes(title);
    const contentMatch = !!query && description.includes(query);
    return { ...item, contentMatch,
      relevance: title === query ? 0 : titleMatch ? 1 : reverseMatch ? 1 : contentMatch ? 2 : 3 };
  }).sort((a, b) => a.relevance - b.relevance || (a.fuzzy === b.fuzzy ? 0 : a.fuzzy ? -1 : 1));
}

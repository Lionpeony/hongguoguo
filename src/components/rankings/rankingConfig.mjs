// 榜单数据驱动配置：集中维护经后端真实支持的榜单与体裁映射，便于后续按实测结果扩展。

export const RANK_GENRES = [
  { slug: 'hot-drama', key: 'all', label: '全部' },
  { slug: 'hot-real-drama', key: 'live', label: '真人剧' },
  { slug: 'hot-comic-drama', key: 'comic', label: '漫剧' },
  { slug: 'hot-ai-drama', key: 'ai', label: 'AI剧' },
];

export const RANK_BOARD_TYPES = [
  { id: 'hot', label: '热播榜', source: 'catalog', supportsGenre: true },
  { id: 'new', label: '新剧榜', source: 'new-releases', supportsGenre: true },
  { id: 'recommend', label: '推荐榜', source: 'recommend-feed', supportsGenre: true },
];

export const RANK_HOT_SLUG_BY_GENRE = {
  all: 'hot-drama',
  live: 'hot-real-drama',
  comic: 'hot-comic-drama',
  ai: 'hot-ai-drama',
};

export const RANK_RECOMMEND_TAB_BY_GENRE = {
  all: 'all',
  live: 'live',
  comic: 'comic',
  ai: 'all',
};

export const RANK_CHANNEL_LABELS = {
  'hot-drama': '综合热播',
  'hot-real-drama': '真人剧',
  'hot-comic-drama': '漫剧',
  'hot-ai-drama': 'AI剧',
};

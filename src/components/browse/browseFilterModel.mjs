// 片库多维筛选纯函数模型：远端由 category/genre 驱动，客户端对已加载结果执行即时组合过滤与排序。

export const DEFAULT_LOCAL_FILTERS = Object.freeze({
  sort: 'default',       // default | heat | episodes_desc | episodes_asc
  status: 'all',         // all | ongoing | completed
  episodeRange: 'all',   // all | short | medium | long
  minHeat: 'all',        // all | hot
});

export const SORT_OPTIONS = [
  { id: 'default', label: '默认排序' },
  { id: 'heat', label: '热度优先' },
  { id: 'episodes_desc', label: '集数最多' },
  { id: 'episodes_asc', label: '集数最少' },
];

export const STATUS_OPTIONS = [
  { id: 'all', label: '全部状态' },
  { id: 'ongoing', label: '连载中' },
  { id: 'completed', label: '已完结' },
];

export const EPISODE_RANGE_OPTIONS = [
  { id: 'all', label: '全部集数' },
  { id: 'short', label: '短篇（≤50集）' },
  { id: 'medium', label: '中篇（51–150集）' },
  { id: 'long', label: '长篇（>150集）' },
];

export const HEAT_OPTIONS = [
  { id: 'all', label: '全部热度' },
  { id: 'hot', label: '高热（≥1000万）' },
];

/** 把字符串热度（如 "6125.9万热度" / "8500000"）解析为数字（单位：原始数值） */
export function parseHeatNumber(item) {
  const raw = item?.heat ?? item?.hot_score ?? item?.play_count ?? item?.popularity ?? '';
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const text = String(raw || '').trim();
  if (!text) return 0;
  const match = /([\d.]+)\s*(亿|万)?/.exec(text);
  if (!match) return 0;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return 0;
  if (match[2] === '亿') return n * 1e8;
  if (match[2] === '万') return n * 1e4;
  return n;
}

/** 读取总集数（无数据时返回 0） */
export function parseEpisodeCount(item) {
  const raw = item?.total ?? item?.episode_count ?? item?.total_episodes ?? item?.episodes_count ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 判断剧集是否完结（兼容多种接口字段） */
export function isSeriesCompleted(item) {
  if (item?.completed === true || item?.is_finished === true || item?.is_completed === true) return true;
  const statusText = String(item?.status ?? item?.serial_status ?? item?.badge ?? '').toLowerCase();
  return statusText.includes('完结') || statusText.includes('finished') || statusText.includes('complete');
}

/** 统计当前激活的本地筛选条件个数 */
export function countActiveLocalFilters(filters = DEFAULT_LOCAL_FILTERS) {
  let count = 0;
  if (filters.sort && filters.sort !== 'default') count += 1;
  if (filters.status && filters.status !== 'all') count += 1;
  if (filters.episodeRange && filters.episodeRange !== 'all') count += 1;
  if (filters.minHeat && filters.minHeat !== 'all') count += 1;
  return count;
}

/** 对已加载剧集执行纯函数筛选与排序 */
export function applyLocalFilters(items = [], filters = DEFAULT_LOCAL_FILTERS) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const f = { ...DEFAULT_LOCAL_FILTERS, ...filters };

  let out = items.filter((item) => {
    if (f.status === 'completed' && !isSeriesCompleted(item)) return false;
    if (f.status === 'ongoing' && isSeriesCompleted(item)) return false;

    if (f.episodeRange !== 'all') {
      const eps = parseEpisodeCount(item);
      if (eps <= 0) return false;
      if (f.episodeRange === 'short' && eps > 50) return false;
      if (f.episodeRange === 'medium' && (eps <= 50 || eps > 150)) return false;
      if (f.episodeRange === 'long' && eps <= 150) return false;
    }

    if (f.minHeat === 'hot' && parseHeatNumber(item) < 1e7) return false;
    return true;
  });

  if (f.sort === 'heat') {
    out = [...out].sort((a, b) => parseHeatNumber(b) - parseHeatNumber(a));
  } else if (f.sort === 'episodes_desc') {
    out = [...out].sort((a, b) => parseEpisodeCount(b) - parseEpisodeCount(a));
  } else if (f.sort === 'episodes_asc') {
    out = [...out].sort((a, b) => (parseEpisodeCount(a) || 999999) - (parseEpisodeCount(b) || 999999));
  }
  return out;
}

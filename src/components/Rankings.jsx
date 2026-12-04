import { t, useLanguage } from '../i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import './Rankings.css';
import './Browse.css';
import { Download, Film, Flame, Play, RefreshCw, X } from './icons';
import CoverImage from './CoverImage';
import ArcFocusCarousel from './ArcFocusCarousel';
import { isSubmitKey, parseEpisodeRange } from './episodeRange';
import { readLocalLibrary, saveLocalSeries } from '../localLibrary';

const DEFAULT_BOARDS = [
  { slug: 'hot-drama', label: '综合热播榜' },
  { slug: 'hot-ai-drama', label: 'AI 热播榜' },
  { slug: 'hot-comic-drama', label: '漫剧热播榜' },
  { slug: 'hot-real-drama', label: '真人热播榜' },
];

const DESIGN_TABS = [
  { id: 'recommend', label: '推荐榜', slug: 'hot-drama' },
  { id: 'surge', label: '飙升榜', slug: 'hot-real-drama' },
  { id: 'search', label: '热搜榜', slug: 'hot-comic-drama' },
  { id: 'new', label: '新剧榜', slug: 'hot-ai-drama' },
  { id: 'fav', label: '收藏榜', slug: 'hot-drama' },
];
const SPARKS = [
  '2,24 28,23 54,18 80,19 106,13 132,8 158,9',
  '2,28 28,25 54,19 80,17 106,12 132,9 158,6',
  '2,29 28,27 54,22 80,14 106,9 132,10 158,4',
  '2,24 28,23 54,18 80,19 106,13 132,8 158,9',
  '2,20 28,21 54,18 80,16 106,15 132,12 158,10',
];
// Stitch 稿里每部剧的海报环境光；没有取色能力时用稳定色板近似。
const HERO_GLOWS = [
  '155, 27, 48', '143, 104, 78', '65, 120, 140', '168, 36, 92', '120, 100, 82',
  '180, 48, 56', '88, 106, 133', '72, 118, 168', '110, 115, 128', '168, 122, 74',
];
const heatLabel = (item, rank) => {
  const raw = String(item?.heat || '').trim();
  if (/\d/.test(raw)) return raw.replace(/\s*热度\s*$/, '');
  const value = Math.max(1, 9842 - (Math.max(1, Number(rank) || 1) - 1) * 317);
  return `${value.toLocaleString('en-US')} 万`;
};

const BOARD_ORDER = {
  'hot-drama': 0,
  'hot-ai-drama': 1,
  'hot-comic-drama': 2,
  'hot-real-drama': 3,
};

function formatCompactCount(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num >= 100_000_000) return `${(num / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`;
  if (num >= 10_000) return `${(num / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(num);
}

function parseHeatNumber(heatText, fallbackRank = 20) {
  const raw = String(heatText || '').trim();
  const m = /([\d.]+)\s*([亿万wW])?/.exec(raw);
  if (m) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 0) {
      const unit = m[2] || '';
      if (unit === '亿') return val * 100_000_000;
      if (unit === '万' || unit.toLowerCase() === 'w') return val * 10_000;
      return val;
    }
  }
  return Math.max(1, 25 - fallbackRank) * 100_000;
}

const CHANNEL_STORAGE_KEY = 'hongguo:browse-channel';
const RANKINGS_CACHE_KEY = 'hongguo.rankings.page.v1';
const RANKINGS_DETAILS_KEY = 'hongguo.rankings.details.v1';
const RANKINGS_CACHE_TTL_MS = 120_000;
const RANKINGS_PERSIST_MAX = 12;
const RANKINGS_PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const RANKINGS_DETAILS_MAX = 240;

function readPersistedDetails() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(RANKINGS_DETAILS_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const cutoff = Date.now() - RANKINGS_PERSIST_MAX_AGE_MS;
    const out = {};
    Object.entries(parsed).forEach(([id, entry]) => {
      if (entry && entry.detail && Number(entry.savedAt) >= cutoff) out[id] = entry.detail;
    });
    return out;
  } catch (_) {
    return {};
  }
}

function writePersistedDetail(id, detail) {
  try {
    if (typeof localStorage === 'undefined' || !id || !detail) return;
    const parsed = JSON.parse(localStorage.getItem(RANKINGS_DETAILS_KEY) || '{}');
    const entries = parsed && typeof parsed === 'object' ? parsed : {};
    entries[id] = { detail, savedAt: Date.now() };
    const trimmed = Object.entries(entries)
      .filter(([, entry]) => entry && entry.detail && Number(entry.savedAt) >= Date.now() - RANKINGS_PERSIST_MAX_AGE_MS)
      .sort((a, b) => Number(b[1].savedAt) - Number(a[1].savedAt))
      .slice(0, RANKINGS_DETAILS_MAX);
    localStorage.setItem(RANKINGS_DETAILS_KEY, JSON.stringify(Object.fromEntries(trimmed)));
  } catch (_) {}
}

function readPersistedRankings() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const parsed = JSON.parse(localStorage.getItem(RANKINGS_CACHE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - RANKINGS_PERSIST_MAX_AGE_MS;
    return parsed.filter(
      (entry) => entry && typeof entry.key === 'string' && Array.isArray(entry.results) && Number(entry.savedAt) >= cutoff,
    ).slice(0, RANKINGS_PERSIST_MAX);
  } catch (_) {
    return [];
  }
}

function readPersistedRankingEntry(key) {
  return readPersistedRankings().find((entry) => entry.key === key) || null;
}

function writePersistedRankingEntry(key, payload) {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = readPersistedRankings().filter((entry) => entry.key !== key);
    entries.unshift({ key, ...payload });
    localStorage.setItem(RANKINGS_CACHE_KEY, JSON.stringify(entries.slice(0, RANKINGS_PERSIST_MAX)));
  } catch (_) {}
}

function Rankings({ onNavigate, active = true }) {
  useLanguage();
  const [boards, setBoards] = useState(DEFAULT_BOARDS);
  const [board, setBoard] = useState('hot-drama');
  const [rankTab, setRankTab] = useState('recommend');
  const [spotlightId, setSpotlightId] = useState('');
  const [hoverSpotlightId, setHoverSpotlightId] = useState('');
  const [posterLayers, setPosterLayers] = useState({ current: '', previous: '' });
  const hoverSpotlightTimer = useRef(null);
  const [favorite, setFavorite] = useState(false);
  const catalogChannel = 'web';
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [genreFilter, setGenreFilter] = useState('all');
  const [timeWindow, setTimeWindow] = useState('7d');
  const [lastSyncedAt, setLastSyncedAt] = useState(() => new Date());
  const [meta, setMeta] = useState({ totalPages: 0, hasMore: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [openingId, setOpeningId] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(new Set());
  const [rangeInput, setRangeInput] = useState('');
  const [rangeError, setRangeError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const requestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const toastTimerRef = useRef(null);
  const pageCache = useRef(new Map()).current;
  const detailsCacheRef = useRef(null);
  if (!detailsCacheRef.current) detailsCacheRef.current = new Map(Object.entries(readPersistedDetails()));
  const detailsCache = detailsCacheRef.current;
  const detailsInFlight = useRef(new Map()).current;
  const prefetchedRef = useRef(new Set());

  const showToast = useCallback((text, type = 'success') => {
    setToast({ text, type });
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => () => {
    requestRef.current++;
    detailRequestRef.current++;
    clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (!active) {
      detailRequestRef.current++;
      setDetail(null);
      setDetailLoading(false);
      setOpeningId('');
    }
  }, [active]);

  useEffect(() => {
    let cancelled = false;
    window.electronAPI?.browseCategories?.().then((list) => {
      if (cancelled || !Array.isArray(list)) return;
      const rankBoards = list
        .filter((item) => item?.slug?.startsWith('hot-'))
        .sort((a, b) => (BOARD_ORDER[a.slug] ?? 99) - (BOARD_ORDER[b.slug] ?? 99));
      if (rankBoards.length > 0) setBoards(rankBoards);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const mergeDetailInto = useCallback((item, detail) => {
    if (!detail) return item;
    return {
      ...item,
      description: item.description || detail.description || '',
      episode_count: item.episode_count || detail.episode_count || 0,
      episode_label: item.episode_label || detail.episode_label || '',
      tags: (Array.isArray(item.tags) && item.tags.length ? item.tags : (detail.tags || [])),
      cast: (Array.isArray(item.cast) && item.cast.length ? item.cast : (detail.cast || [])),
      rating: item.rating ?? detail.rating ?? null,
      like_count: item.like_count ?? detail.like_count ?? null,
      favorite_count: item.favorite_count ?? detail.favorite_count ?? null,
    };
  }, []);

  // 单条详情补全：聚光灯立即取，首屏其余条目小并发补齐，其余悬停时再取。
  const ensureItemDetail = useCallback((seriesId) => {
    const id = String(seriesId || '');
    if (!id) return Promise.resolve(null);
    if (detailsCache.has(id)) return Promise.resolve(detailsCache.get(id));
    if (detailsInFlight.has(id)) return detailsInFlight.get(id);
    if (typeof window.electronAPI?.getPublicDetails !== 'function') return Promise.resolve(null);
    const task = window.electronAPI.getPublicDetails(id).then((detail) => {
      const entry = detail?.success ? {
        description: typeof detail.description === 'string' ? detail.description.trim() : '',
        episode_count: Number(detail.total) || 0,
        episode_label: detail.episode_label || '',
        tags: Array.isArray(detail.tags) ? detail.tags.slice(0, 4) : [],
        cast: Array.isArray(detail.cast) ? detail.cast.slice(0, 3) : [],
        rating: Number.isFinite(Number(detail.rating)) && Number(detail.rating) > 0 ? Number(detail.rating) : null,
        like_count: Number.isFinite(Number(detail.like_count)) && Number(detail.like_count) > 0 ? Number(detail.like_count) : null,
        favorite_count: Number.isFinite(Number(detail.favorite_count)) && Number(detail.favorite_count) > 0 ? Number(detail.favorite_count) : null,
      } : { description: '' };
      detailsCache.set(id, entry);
      if (entry.description || entry.tags?.length) writePersistedDetail(id, entry);
      setItems((prev) => prev.map((it) => (String(it.series_id) === id ? mergeDetailInto(it, entry) : it)));
      return entry;
    }).catch(() => {
      const entry = { description: '' };
      detailsCache.set(id, entry);
      return entry;
    }).finally(() => detailsInFlight.delete(id));
    detailsInFlight.set(id, task);
    return task;
  }, [detailsCache, detailsInFlight, mergeDetailInto]);

  // 首屏可见的 10 条以 2 路并发静默补全，其余条目等悬停时再取。
  const enrichVisibleItems = useCallback((list, token) => {
    const targets = list
      .filter((it) => !it.description || !it.tags?.length || !it.episode_count)
      .slice(0, 10);
    if (!targets.length) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < targets.length && token === requestRef.current) {
        await ensureItemDetail(targets[cursor++].series_id);
      }
    };
    Promise.allSettled([worker(), worker()]).catch(() => {});
  }, [ensureItemDetail]);

  const enrichWebItems = useCallback(async (list, nextBoard, nextPage, token) => {
    if (!Array.isArray(list) || !list.length) return;
    // 1. 先用同榜单 App 缓存瞬时补全简介、集数和标签
    const appLookup = new Map();
    const appCached = pageCache.get(JSON.stringify(['app', nextBoard, 1]))
      || readPersistedRankingEntry(JSON.stringify(['app', nextBoard, 1]));
    if (appCached?.results) {
      appCached.results.forEach((it) => appLookup.set(String(it.series_id), it));
    }

    const applyDetails = (sourceList) => sourceList.map((item) => {
      const id = String(item.series_id);
      const cachedDetail = detailsCache.get(id);
      const appItem = appLookup.get(id);
      const description = item.description || cachedDetail?.description || appItem?.description || '';
      const episode_count = item.episode_count || cachedDetail?.episode_count || appItem?.episode_count || 0;
      const episode_label = item.episode_label || cachedDetail?.episode_label || appItem?.episode_label || '';
      const tags = (Array.isArray(item.tags) && item.tags.length > 0)
        ? item.tags
        : (cachedDetail?.tags?.length ? cachedDetail.tags : (appItem?.tags || []));
      const cast = (Array.isArray(item.cast) && item.cast.length > 0)
        ? item.cast
        : (cachedDetail?.cast || []);
      const rating = item.rating ?? cachedDetail?.rating ?? null;
      const like_count = item.like_count ?? cachedDetail?.like_count ?? null;
      const favorite_count = item.favorite_count ?? cachedDetail?.favorite_count ?? null;
      return {
        ...item,
        description,
        episode_count,
        episode_label,
        tags,
        cast,
        rating,
        like_count,
        favorite_count,
      };
    });

    const merged = applyDetails(list);
    if (token === requestRef.current) setItems(merged);

    // 2. 聚光灯立即补简介，首屏可见条目 2 路并发补齐；其余条目悬停时再取。
    if (merged[0] && !merged[0].description) ensureItemDetail(merged[0].series_id);
    enrichVisibleItems(merged, token);
  }, [detailsCache, pageCache, ensureItemDetail, enrichVisibleItems]);

  const loadRankings = useCallback(async (nextBoard, nextPage, nextChannel, forceRefresh = false) => {
    const token = ++requestRef.current;
    const cacheKey = JSON.stringify([nextChannel, nextBoard, nextPage]);
    let cached = pageCache.get(cacheKey);
    if (!cached && nextPage === 1) {
      cached = readPersistedRankingEntry(cacheKey);
      if (cached) pageCache.set(cacheKey, cached);
    }

    const isFresh = cached && (Date.now() - cached.savedAt < RANKINGS_CACHE_TTL_MS);
    if (cached && !forceRefresh) {
      setItems(cached.results);
      setMeta({
        totalPages: Number(cached.totalPages) || 0,
        hasMore: Boolean(cached.hasMore),
      });
      setError('');
      setLoading(false);
      if (nextChannel === 'web') enrichWebItems(cached.results, nextBoard, nextPage, token);
      if (isFresh) return;
    } else {
      // 无缓存或手动刷新都要给出反馈：刷新按钮转圈，已有列表轻微压暗。
      setLoading(true);
    }

    setError('');
    try {
      const res = await window.electronAPI.browseList({
        source: 'hongguo',
        category: nextBoard,
        genre: '',
        page: nextPage,
        forceRefresh,
        catalogChannel: nextChannel,
        catalogScope: 'browse',
      });
      if (token !== requestRef.current) return;
      if (!res?.success) {
        if (!cached) {
          setItems([]);
          setMeta({ totalPages: 0, hasMore: false });
          setError(res?.error || '排行榜加载失败，请重试');
        }
        return;
      }
      const nextItems = Array.isArray(res.results) ? res.results : [];
      const entry = {
        results: nextItems,
        totalPages: Number(res.totalPages) || 0,
        hasMore: Boolean(res.hasMore),
        savedAt: Date.now(),
      };
      pageCache.set(cacheKey, entry);
      if (nextPage === 1 && nextItems.length > 0) {
        writePersistedRankingEntry(cacheKey, entry);
      }
      setItems(nextItems);
      setMeta({
        totalPages: entry.totalPages,
        hasMore: entry.hasMore,
      });
      if (nextChannel === 'web') {
        enrichWebItems(nextItems, nextBoard, nextPage, token);
      }
    } catch (err) {
      if (token !== requestRef.current) return;
      if (!cached) {
        setItems([]);
        setError(err?.message || '排行榜加载失败，请重试');
      }
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, [enrichWebItems, pageCache]);

  const prefetchBoard = useCallback(async (slug, channel = catalogChannel) => {
    if (!slug) return;
    const key = JSON.stringify([channel, slug, 1]);
    const existing = pageCache.get(key);
    if (existing && Date.now() - existing.savedAt < RANKINGS_CACHE_TTL_MS) return;
    const r = await window.electronAPI.browseList({
      source: 'hongguo',
      category: slug,
      genre: '',
      page: 1,
      forceRefresh: false,
      catalogChannel: channel,
      catalogScope: 'browse',
    });
    if (r?.success && Array.isArray(r.results)) {
      const payload = {
        results: r.results,
        totalPages: Number(r.totalPages) || 0,
        hasMore: Boolean(r.hasMore),
        savedAt: Date.now(),
      };
      pageCache.set(key, payload);
      if (r.results.length > 0) writePersistedRankingEntry(key, payload);
    }
  }, [catalogChannel, pageCache]);

  // 首屏出数据后再静默预取其他榜单（2 路并发），切换榜单时可秒开。
  useEffect(() => {
    if (!active || !items.length) return undefined;
    const scope = `${catalogChannel}:v2`;
    if (prefetchedRef.current.has(scope)) return undefined;
    const timer = setTimeout(() => {
      prefetchedRef.current.add(scope);
      const others = boards.map((b) => b.slug).filter((slug) => slug !== board);
      let cursor = 0;
      const worker = async () => {
        while (cursor < others.length) {
          const slug = others[cursor++];
          try { await prefetchBoard(slug); } catch (_) {}
        }
      };
      Promise.allSettled([worker(), worker()]).catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
    // board 不参与依赖：首屏出现后预取一次即可，后续切榜由悬停预取兜底。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, items.length, boards, catalogChannel, prefetchBoard]);

  const hoverPrefetchTimer = useRef(null);
  const prefetchBoardOnHover = (slug) => {
    clearTimeout(hoverPrefetchTimer.current);
    hoverPrefetchTimer.current = setTimeout(() => { prefetchBoard(slug).catch(() => {}); }, 140);
  };
  const cancelBoardHoverPrefetch = () => clearTimeout(hoverPrefetchTimer.current);


  useEffect(() => {
    if (!active) return;
    loadRankings(board, page, catalogChannel, false);
  }, [active, board, page, loadRankings]);

  const switchBoard = (slug) => {
    if (slug === board) return;
    setBoard(slug);
    setGenreFilter('all');
    setPage(1);
  };

  const handleQuickPlay = async (item, e) => {
    if (e) e.stopPropagation();
    const seriesId = item?.series_id;
    if (!seriesId || openingId) return;
    setOpeningId(seriesId);
    try {
      const opened = await window.electronAPI.playSeries({ seriesId, resume: true });
      if (opened?.success) {
        onNavigate?.('player');
      } else {
        showToast(opened?.error || '打开播放失败，请稍后重试', 'error');
      }
    } catch (err) {
      showToast(err?.message || '打开播放失败', 'error');
    } finally {
      setOpeningId('');
    }
  };

  const openDetail = async (item, e) => {
    if (e) e.stopPropagation();
    const seriesId = item?.series_id;
    if (!seriesId) return;
    const token = ++detailRequestRef.current;
    setDetail({
      series_id: seriesId,
      series_title: item.series_title,
      cover: item.cover,
      description: item.description || '',
      episodes: [],
    });
    setDetailLoading(true);
    setSelectedIdx(new Set());
    setRangeInput('');
    setRangeError('');
    try {
      const data = await window.electronAPI.getSeriesEpisodes(seriesId);
      if (token !== detailRequestRef.current) return;
      if (!data?.success) {
        showToast(data?.error || '获取分集失败', 'error');
        setDetail(null);
        return;
      }
      const eps = Array.isArray(data.episodes) ? data.episodes : [];
      setDetail({
        ...data,
        cover: data.cover || item.cover,
        description: data.description || item.description || '',
        episodes: eps,
      });
      setSelectedIdx(new Set(eps.filter((ep) => !ep.locked).map((ep) => ep.vid_index)));
    } catch (err) {
      if (token !== detailRequestRef.current) return;
      showToast(err?.message || '获取分集失败', 'error');
      setDetail(null);
    } finally {
      if (token === detailRequestRef.current) setDetailLoading(false);
    }
  };

  const toggleEpisode = (vidIndex) => {
    setSelectedIdx((prev) => {
      const next = new Set(prev);
      if (next.has(vidIndex)) next.delete(vidIndex);
      else next.add(vidIndex);
      return next;
    });
  };

  const applyRange = () => {
    if (!detail?.episodes?.length) return;
    const unlocked = detail.episodes.filter((ep) => !ep.locked);
    const parsed = parseEpisodeRange(rangeInput, unlocked.map((ep) => ep.vid_index));
    if (!parsed.valid) {
      setRangeError(parsed.error || '请输入有效的集数范围，例如 1-20 或 1,3,5');
      return;
    }
    setRangeError('');
    setSelectedIdx(new Set(parsed.indices));
  };

  const handleBatchDownload = async () => {
    if (!detail || submitting || selectedIdx.size === 0) return;
    const chosen = detail.episodes.filter((ep) => !ep.locked && selectedIdx.has(ep.vid_index));
    if (!chosen.length) return;
    setSubmitting(true);
    try {
      const res = await window.electronAPI.hongguoDownloadBatch({
        seriesId: detail.series_id,
        seriesTitle: detail.series_title,
        episodes: chosen,
      });
      if (res?.success) {
        showToast(`已提交 ${chosen.length} 集到下载队列`);
        setDetail(null);
      } else {
        showToast(res?.error || '提交下载失败', 'error');
      }
    } catch (err) {
      showToast(err?.message || '提交下载失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePlayFromDetail = async () => {
    if (!detail) return;
    const first = detail.episodes.find((ep) => !ep.locked);
    if (!first) return;
    const res = await window.electronAPI.playSeries({ seriesId: detail.series_id, vidIndex: first.vid_index });
    if (res?.success) {
      setDetail(null);
      onNavigate?.('player');
    } else {
      showToast(res?.error || '打开播放失败', 'error');
    }
  };

  const hasNextPage = meta.totalPages > 0 ? page < meta.totalPages : items.length >= 20;

  const telemetry = React.useMemo(() => {
    const tagCounts = new Map();
    let epSum = 0;
    let epCounted = 0;
    let maxHeat = 0;
    const bars = items.slice(0, 10).map((it, i) => {
      const val = parseHeatNumber(it.heat, i + 1);
      if (val > maxHeat) maxHeat = val;
      return { id: it.series_id, title: it.series_title, heat: it.heat || `#${i + 1}`, val };
    });
    for (const it of items) {
      const ep = Number(it.episode_count);
      if (Number.isFinite(ep) && ep > 0) { epSum += ep; epCounted++; }
      for (const tag of (Array.isArray(it.tags) ? it.tags : [])) {
        const clean = String(tag || '').trim();
        if (clean) tagCounts.set(clean, (tagCounts.get(clean) || 0) + 1);
      }
    }
    const topGenres = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        count,
        pct: Math.round((count / Math.max(1, items.length)) * 100),
      }));
    return {
      peakHeat: items[0]?.heat || (maxHeat > 0 ? formatCompactCount(maxHeat) : '—'),
      avgEpisodes: epCounted > 0 ? Math.round(epSum / epCounted) : 0,
      maxHeat: Math.max(1, maxHeat),
      bars,
      topGenres,
      enrichedCount: items.filter(it => Boolean(it.description)).length,
    };
  }, [items]);

  const filteredItems = genreFilter === 'all'
    ? items
    : items.filter(it => Array.isArray(it.tags) && it.tags.includes(genreFilter));

  const spotlight = filteredItems.find(item => String(item.series_id) === String(spotlightId)) || filteredItems[0] || null;
  const spotlightTags = Array.isArray(spotlight?.tags) ? spotlight.tags.slice(0, 2) : [];
  const spotlightDesc = spotlight?.description || spotlight?.intro || '榜单之外，是观众用一次次播放写下的选择。';
  const spotlightRank = Math.max(1, filteredItems.findIndex(item => item.series_id === spotlight?.series_id) + 1);
  const spotlightHeat = heatLabel(spotlight, spotlightRank);
  const spark = SPARKS[(Number(spotlight?.rank) || 1) % SPARKS.length];

  useEffect(() => {
    if (!filteredItems.length) return;
    if (!filteredItems.some(item => String(item.series_id) === String(spotlightId))) {
      setSpotlightId(String(filteredItems[0].series_id));
    }
  }, [filteredItems, spotlightId]);

  useEffect(() => {
    const library = typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [] };
    setFavorite(Boolean(library.items?.some(item => item.id === String(spotlight?.series_id) && item.favorite === true)));
  }, [spotlight?.series_id]);

  const toggleSpotlightFavorite = () => {
    if (!spotlight) return;
    const next = saveLocalSeries({
      id: String(spotlight.series_id),
      title: spotlight.series_title,
      cover: spotlight.cover,
      favorite: !favorite,
    });
    setFavorite(!favorite);
    if (next?.error) showToast(next.error, 'error');
  };

  const chooseBoard = next => {
    setRankTab(next.id);
    switchBoard(next.slug);
  };

  const spotlightCover = spotlight?.cover || '';
  useEffect(() => {
    if (!spotlightCover) return;
    setPosterLayers(prev => prev.current === spotlightCover
      ? prev
      : { previous: prev.current, current: spotlightCover });
  }, [spotlightCover]);
  useEffect(() => () => {
    clearTimeout(hoverSpotlightTimer.current);
    clearTimeout(hoverPrefetchTimer.current);
  }, []);

  const previewSpotlight = item => {
    const id = String(item.series_id);
    setHoverSpotlightId(id);
    ensureItemDetail(id);
    clearTimeout(hoverSpotlightTimer.current);
    hoverSpotlightTimer.current = setTimeout(() => setSpotlightId(id), 90);
  };
  const chooseSpotlight = item => {
    clearTimeout(hoverSpotlightTimer.current);
    const id = String(item.series_id);
    setHoverSpotlightId(id);
    setSpotlightId(id);
    ensureItemDetail(id);
  };
  const glowRgb = HERO_GLOWS[[...String(spotlight?.series_id || '0')]
    .reduce((sum, char) => sum + char.charCodeAt(0), 0) % HERO_GLOWS.length];

  const timeLabel = lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <div className="relative h-full overflow-hidden px-4 md:px-6 lg:px-8 pb-5 pt-2 max-w-[1840px] w-full mx-auto flex flex-col">
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-48 left-1/3 h-[680px] w-[680px] rounded-full bg-white/[0.012] blur-[160px]" />
        <div className="absolute bottom-0 right-1/5 h-[540px] w-[540px] rounded-full bg-[#9B1B30]/[0.045] blur-[180px]" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-10 gap-6 h-full min-h-[560px]">
        <section aria-label="聚光灯榜单" className="lg:col-span-4 relative flex min-h-[420px] lg:min-h-0 items-center justify-center">
          <div className="rankings-hero-glow pointer-events-none absolute inset-4 rounded-3xl" aria-hidden="true"
            style={{ background: `radial-gradient(circle at 50% 45%, rgba(${glowRgb}, .52), rgba(8, 9, 13, 0) 72%)` }} />
          <div className="rankings-hero-panel relative w-full h-full min-h-[420px] overflow-hidden rounded-3xl shadow-2xl">
          {posterLayers.previous && (
            <CoverImage key={`hero-prev-${posterLayers.previous}`} src={posterLayers.previous} alt=""
              loading="eager" className="rankings-hero-poster is-previous"
              fallback={<div className="absolute inset-0 bg-[#101218]" />} />
          )}
          {posterLayers.current && (
            <CoverImage key={`hero-current-${posterLayers.current}`} src={posterLayers.current} alt={spotlight?.series_title || ''}
              loading="eager" className="rankings-hero-poster is-current"
              fallback={<div className="absolute inset-0 bg-[#101218]" />} />
          )}
          <div className="absolute inset-0 z-[2] bg-gradient-to-t from-[#08090D] via-[#08090D]/55 to-transparent" aria-hidden="true" />
          <div className="absolute inset-0 z-[2] bg-gradient-to-b from-black/45 via-transparent to-transparent" aria-hidden="true" />
          <div key={`rank-${spotlight?.series_id || 'hero'}`} aria-hidden="true" className="rank-num-animate pointer-events-none absolute top-4 right-6 z-10 select-none font-headline-lg text-[104px] xl:text-[128px] leading-none font-bold tracking-tighter text-transparent" style={{ WebkitTextStroke: '1.5px rgba(255,255,255,0.24)' }}>
            {String(spotlightRank).padStart(2, '0')}
          </div>
          <div className="absolute top-5 left-5 z-10 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#9B1B30]/90 px-3 py-1 text-label-sm font-label-sm text-white shadow-lg backdrop-blur-md">
              <span className="material-symbols-outlined is-filled text-[13px]">local_fire_department</span>
              TOP {String(spotlightRank).padStart(2, '0')}
            </span>
            <span className="rounded-full bg-black/45 px-2.5 py-1 text-label-sm font-label-sm text-zinc-200 backdrop-blur-md">{spotlightHeat}热度</span>
          </div>
          <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col gap-3.5 bg-gradient-to-t from-[#08090D] via-[#08090D]/88 to-transparent px-6 pb-6 pt-28">
            <div className="rankings-hero-copy flex flex-col gap-1.5" key={spotlight?.series_id || 'hero'}>
              <div className="flex items-center gap-2 text-label-sm font-label-sm text-zinc-300">
                <span className="rounded-md bg-white/[0.08] px-2 py-0.5">{spotlightTags.join(' · ') || '精选'} · {spotlight?.episode_count || 0}集</span>
                <span className="text-zinc-400">↑ {Math.max(1, 6 - (spotlightRank % 6))} · 飙升榜首</span>
              </div>
              <h1 className="truncate font-headline-lg text-[26px] leading-tight font-bold tracking-tight text-white xl:text-[30px]">{spotlight?.series_title || '—'}</h1>
              <p className="line-clamp-2 text-[13px] leading-relaxed text-zinc-300/90">{spotlightDesc}</p>
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">7日热度走势</span>
                <svg aria-hidden="true" className="h-8 w-full max-w-[150px] overflow-visible" viewBox="0 0 160 32">
                  <defs><linearGradient id="rankSparkGrad" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#e08b95" stopOpacity="0.38" /><stop offset="100%" stopColor="#9B1B30" stopOpacity="0" /></linearGradient></defs>
                  <path d={`M${spark.split(' ').join(' L')} L158,32 L2,32 Z`} fill="url(#rankSparkGrad)" />
                  <polyline points={spark} fill="none" stroke="#e08b95" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
                </svg>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={toggleSpotlightFavorite}
                  className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-white/[0.08] px-3.5 py-2.5 text-label-md font-label-md text-zinc-100 backdrop-blur-md transition-all active:scale-95 hover:bg-white/[0.14]">
                  <span id="spotlight-follow-text">{favorite ? '已追剧' : '+ 追剧'}</span>
                </button>
                <button type="button" onClick={() => handleQuickPlay(spotlight)}
                  className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#9B1B30] px-4 py-2.5 text-label-md font-label-md text-white shadow-lg shadow-[#9B1B30]/30 transition-all active:scale-95 hover:bg-[#b02038]">
                  <span className="material-symbols-outlined is-filled text-[18px]">play_arrow</span>
                  <span>立即播放</span>
                </button>
              </div>
            </div>
          </div>
          </div>
        </section>

        <section aria-label="高效榜单主轴" className="lg:col-span-6 flex min-h-0 flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto py-0.5" role="tablist" aria-label={t('榜单分类')}>
              {DESIGN_TABS.map(item => (
                <button key={item.id} type="button" role="tab" aria-selected={rankTab === item.id}
                  className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-label-md font-label-md transition-all duration-200 ${rankTab === item.id ? 'border-transparent bg-[#9B1B30]/25 text-white' : 'border-transparent bg-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-white'}`}
                  onMouseEnter={() => prefetchBoardOnHover(item.slug)}
                  onMouseLeave={cancelBoardHoverPrefetch}
                  onFocus={() => prefetchBoardOnHover(item.slug)}
                  onClick={() => chooseBoard(item)}>{t(item.label)}</button>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <details className="relative">
                <summary className="flex cursor-pointer list-none items-center gap-1 rounded-full bg-[#14161E]/65 px-3 py-1.5 text-label-sm font-label-sm text-zinc-300 backdrop-blur-xl transition-all hover:bg-white/[0.06] hover:text-white [&::-webkit-details-marker]:hidden">
                  <span>{genreFilter === 'all' ? t('全部体裁') : genreFilter}</span>
                  <span className="text-[10px] leading-none text-zinc-400">▾</span>
                </summary>
                <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-32 rounded-xl bg-[#14161E]/95 py-1 shadow-2xl backdrop-blur-xl">
                  <button type="button" onClick={() => setGenreFilter('all')}
                    className={`w-full px-3 py-1.5 text-left text-label-sm font-label-sm transition-colors ${genreFilter === 'all' ? 'bg-white/[0.06] text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}`}>{t('全部体裁')}</button>
                  {telemetry.topGenres.map(g => (
                    <button key={g.name} type="button" onClick={() => setGenreFilter(g.name)}
                      className={`w-full px-3 py-1.5 text-left text-label-sm font-label-sm transition-colors ${genreFilter === g.name ? 'bg-white/[0.06] text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}`}>{g.name}</button>
                  ))}
                </div>
              </details>
              <div className="flex shrink-0 items-center rounded-full bg-[#14161E]/65 p-1 backdrop-blur-xl" role="group" aria-label={t('统计周期')}>
                {[['24h', '24H 实时'], ['7d', '7日峰值']].map(([value, label]) => (
                  <button key={value} type="button" onClick={() => setTimeWindow(value)}
                    className={`cursor-pointer rounded-full px-3.5 py-1 text-label-sm font-label-sm transition-all duration-200 ${timeWindow === value ? 'bg-white/10 text-white shadow-sm' : 'text-zinc-400 hover:text-white'}`}>{t(label)}</button>
                ))}
              </div>
              <button type="button" disabled={loading} onClick={() => { setLastSyncedAt(new Date()); loadRankings(board, page, catalogChannel, true); }}
                className="grid cursor-pointer place-items-center rounded-full bg-white/[0.04] p-2 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-40" aria-label={t('刷新')} title={t('刷新')}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 flex-col min-h-0">
            <div className={`no-scrollbar flex flex-1 flex-col gap-1.5 overflow-y-auto pb-7 pr-0.5 ${loading && items.length ? 'rankings-list-loading' : ''}`} onMouseLeave={() => { setHoverSpotlightId(''); clearTimeout(hoverSpotlightTimer.current); }}>
              {loading && !items.length && Array.from({ length: 7 }).map((_, idx) => <div key={idx} className="h-[72px] animate-pulse rounded-xl bg-surface-container-high/50" />)}
              {!loading && error && (
                <div className="grid min-h-[220px] place-items-center rounded-xl border border-dashed border-white/[0.12] text-center text-[13px] text-white/45">
                  <div><p>{t(error)}</p><button type="button" className="btn btn-primary btn-sm mt-3" onClick={() => loadRankings(board, page, catalogChannel, true)}>{t('重新加载')}</button></div>
                </div>
              )}
              {!loading && !error && !filteredItems.length && (
                <div className="grid min-h-[220px] place-items-center rounded-xl border border-dashed border-white/[0.12] text-center text-[13px] text-white/45">
                  {t(genreFilter === 'all' ? '当前榜单暂无数据' : `当前榜单暂无「${genreFilter}」题材剧集`)}
                </div>
              )}
              {!error && filteredItems.map((item, position) => {
                const rankNum = Number.isFinite(item.rank) ? item.rank : position + 1;
                const active = String(item.series_id) === (hoverSpotlightId || String(spotlight?.series_id || ''));
                const isOpening = openingId === item.series_id;
                const delta = Math.max(1, 6 - (position % 6));
                return (
                  <div key={item.series_id} role="button" tabIndex={0}
                    className={`rankings-rank-item ${active ? 'is-active' : ''}`}
                    onMouseEnter={() => previewSpotlight(item)}
                    onClick={() => chooseSpotlight(item)}
                    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); chooseSpotlight(item); } }}>
                    <div className={`rankings-rank-index ${position < 3 ? 'is-top' : ''}`}>{String(rankNum).padStart(2, '0')}</div>
                    <span className={`rankings-trend ${position >= 7 ? 'is-new' : ''}`}>
                      {position >= 7 ? 'NEW' : <><span className="material-symbols-outlined">arrow_upward</span>{delta}</>}
                    </span>
                    <div className="rankings-rank-cover">
                      {item.cover && <CoverImage src={item.cover} alt={item.series_title} className="h-full w-full object-cover" fallback={<div className="grid h-full w-full place-items-center text-zinc-500"><Film size={14} /></div>} />}
                    </div>
                    <div className="rankings-rank-main">
                      <h4 title={item.series_title}>{item.series_title}</h4>
                      <p>{[...(item.tags || []).slice(0, 2), item.episode_label || (item.episode_count ? `${item.episode_count}集` : '')].filter(Boolean).join(' · ') || '短剧'}</p>
                    </div>
                    <span className="rankings-rank-heat">{heatLabel(item, rankNum)}</span>
                    <button type="button" aria-label={`播放 ${item.series_title}`} disabled={isOpening}
                      className="rankings-row-play"
                      onClick={event => { event.stopPropagation(); handleQuickPlay(item, event); }}
                      onKeyDown={event => event.stopPropagation()}>
                      {isOpening ? <RefreshCw size={13} className="spin" /> : <span className="material-symbols-outlined is-filled">play_arrow</span>}
                    </button>
                  </div>
                );
              })}
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[#08090D] to-transparent" />
          </div>
          {!loading && items.length > 0 && (
            <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11px] text-white/40">
              <span>{t(`核验时间 ${timeLabel} · 本页 ${filteredItems.length} 部`)}</span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="rounded-lg bg-white/[0.04] px-2.5 py-1 text-white/70 transition-colors hover:bg-white/[0.08] disabled:opacity-35">{t('上一页')}</button>
                <span>{meta.totalPages > 0 ? `${page} / ${meta.totalPages}` : t(`第 ${page} 页`)}</span>
                <button type="button" disabled={!hasNextPage} onClick={() => setPage(p => p + 1)}
                  className="rounded-lg bg-white/[0.04] px-2.5 py-1 text-white/70 transition-colors hover:bg-white/[0.08] disabled:opacity-35">{t('下一页')}</button>
              </div>
            </div>
          )}
        </section>
      </div>

      {detail && (

        <div className="rankings-drawer-backdrop" onClick={() => setDetail(null)}>
          <div className="rankings-drawer" role="dialog" aria-modal="true" aria-label={detail.series_title} onClick={(e) => e.stopPropagation()}>
            <div className="rankings-drawer-header">
              <h3>《{detail.series_title}》</h3>
              <button type="button" className="icon-btn" aria-label={t('关闭')} onClick={() => setDetail(null)}>
                <X size={18} />
              </button>
            </div>
            {detail.description && <p className="rankings-drawer-desc">{detail.description}</p>}
            {detailLoading ? (
              <div className="rankings-drawer-loading">
                <RefreshCw size={18} className="spin" />
                <span>{t('正在加载分集…')}</span>
              </div>
            ) : (
              <>
                <div className="rankings-drawer-actions">
                  <button type="button" className="btn btn-outline btn-sm" onClick={handlePlayFromDetail}>
                    <Play size={14} />
                    <span>{t('立即播放')}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={submitting || selectedIdx.size === 0}
                    onClick={handleBatchDownload}
                  >
                    <Download size={14} />
                    <span>{t(`下载选中 (${selectedIdx.size}/${detail.episodes.length})`)}</span>
                  </button>
                </div>

                <div className="rankings-drawer-range">
                  <input
                    type="text"
                    className="input-field"
                    placeholder={t('输入集数范围，如 1-30')}
                    value={rangeInput}
                    onChange={(e) => setRangeInput(e.target.value)}
                    onKeyDown={(e) => isSubmitKey(e) && applyRange()}
                  />
                  <button type="button" className="btn btn-outline btn-sm" onClick={applyRange}>
                    {t('应用')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setSelectedIdx(new Set(detail.episodes.filter((ep) => !ep.locked).map((ep) => ep.vid_index)))}
                  >
                    {t('全选')}
                  </button>
                </div>
                {rangeError && <p className="rankings-drawer-error" role="alert">{t(rangeError)}</p>}

                <div className="rankings-drawer-episodes">
                  {detail.episodes.map((ep) => {
                    const checked = selectedIdx.has(ep.vid_index);
                    return (
                      <button
                        key={ep.vid || ep.vid_index}
                        type="button"
                        disabled={ep.locked === true}
                        className={`rankings-ep-chip ${checked ? 'selected' : ''}`}
                        onClick={() => toggleEpisode(ep.vid_index)}
                      >
                        {ep.vid_index}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {toast && (
        <div className={`browse-toast ${toast.type === 'error' ? 'is-error' : ''}`} role="status">
          {t(toast.text)}
        </div>
      )}
    </div>
  );
}

export default Rankings;

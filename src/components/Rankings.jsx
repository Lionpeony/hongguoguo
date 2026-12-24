import { t, useLanguage } from '../i18n';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './Rankings.css';
import './studio-pages.css';
import { ChevronRight, Film, Flame, Play, RefreshCw, X } from './icons';
import CoverImage from './CoverImage';
import AmbientBackdrop from './AmbientBackdrop';
import { PosterTilt } from './ui/PosterTilt';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import useDialogKeyboard from './useDialogKeyboard';
import { withTimeout as baseWithTimeout } from '../lib/requestSignal.mjs';

const withTimeout = (promise, ms = 12000, msg = '排行榜加载超时，请重试') => baseWithTimeout(promise, ms, msg);

const DEFAULT_BOARDS = [
  { slug: 'hot-drama', key: 'all', label: '全部' },
  { slug: 'hot-real-drama', key: 'live', label: '真人剧' },
  { slug: 'hot-comic-drama', key: 'comic', label: '漫剧' },
  { slug: 'hot-ai-drama', key: 'ai', label: 'AI剧' },
];

const RANK_TABS = [
  { id: 'hot', label: '热播榜' },
  { id: 'new', label: '新剧榜' },
  { id: 'recommend', label: '推荐榜' },
];

const BOARD_BY_GENRE = {
  all: 'hot-drama',
  live: 'hot-real-drama',
  comic: 'hot-comic-drama',
  ai: 'hot-ai-drama',
};

const RECOMMEND_TAB_BY_GENRE = {
  all: '16',
  live: '39',
  comic: '36',
  ai: '',
};

const GENRE_LABEL_BY_BOARD = {
  'hot-drama': '综合热播',
  'hot-real-drama': '真人剧',
  'hot-comic-drama': '漫剧',
  'hot-ai-drama': 'AI剧',
};

const RANKINGS_CACHE_KEY = 'hongguo.rankings.page.v1';
const RANKINGS_DETAILS_KEY = 'hongguo.rankings.details.v1';
const RANKINGS_CACHE_TTL_MS = 120_000;
const RANKINGS_PERSIST_MAX = 12;
const RANKINGS_PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const RANKINGS_DETAILS_MAX = 240;

function parseHeatNumber(heatText, fallbackRank = 20) {
  const raw = String(heatText || '').trim();
  const m = /([\d.,]+)\s*([亿万wW])?/.exec(raw);
  if (m) {
    const val = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0) {
      const unit = m[2] || '';
      if (unit === '亿') return val * 100_000_000;
      if (unit === '万' || unit.toLowerCase() === 'w') return val * 10_000;
      return val;
    }
  }
  return Math.max(1, 35 - fallbackRank) * 10_000;
}

function heatLabel(item, rank) {
  const raw = String(item?.heat || '').trim();
  if (/\d/.test(raw)) return raw.replace(/\s*热度\s*$/, '');
  return `#${rank}`;
}

let persistedDetailsMem = null;
let persistedDetailsTimer = null;
let persistedRankingsMem = null;
let persistedRankingsTimer = null;

function readPersistedDetailsRaw() {
  if (persistedDetailsMem) return persistedDetailsMem;
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(RANKINGS_DETAILS_KEY) || '{}');
    persistedDetailsMem = parsed && typeof parsed === 'object' ? parsed : {};
    return persistedDetailsMem;
  } catch (_) {
    return {};
  }
}

function readPersistedDetails() {
  try {
    const parsed = readPersistedDetailsRaw();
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
    const entries = { ...readPersistedDetailsRaw() };
    entries[id] = { detail, savedAt: Date.now() };
    const trimmed = Object.entries(entries)
      .filter(([, entry]) => entry && entry.detail && Number(entry.savedAt) >= Date.now() - RANKINGS_PERSIST_MAX_AGE_MS)
      .sort((a, b) => Number(b[1].savedAt) - Number(a[1].savedAt))
      .slice(0, RANKINGS_DETAILS_MAX);
    persistedDetailsMem = Object.fromEntries(trimmed);
    clearTimeout(persistedDetailsTimer);
    persistedDetailsTimer = setTimeout(() => {
      try {
        localStorage.setItem(RANKINGS_DETAILS_KEY, JSON.stringify(persistedDetailsMem || {}));
      } catch (_) {}
    }, 0);
  } catch (_) {}
}

function readPersistedRankings() {
  if (persistedRankingsMem) return persistedRankingsMem;
  try {
    if (typeof localStorage === 'undefined') return [];
    const parsed = JSON.parse(localStorage.getItem(RANKINGS_CACHE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - RANKINGS_PERSIST_MAX_AGE_MS;
    persistedRankingsMem = parsed.filter(
      (entry) => entry && typeof entry.key === 'string' && Array.isArray(entry.results) && Number(entry.savedAt) >= cutoff,
    ).slice(0, RANKINGS_PERSIST_MAX);
    return persistedRankingsMem;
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
    persistedRankingsMem = entries.slice(0, RANKINGS_PERSIST_MAX);
    clearTimeout(persistedRankingsTimer);
    persistedRankingsTimer = setTimeout(() => {
      try {
        localStorage.setItem(RANKINGS_CACHE_KEY, JSON.stringify(persistedRankingsMem || []));
      } catch (_) {}
    }, 0);
  } catch (_) {}
}

function Rankings({ onNavigate, active = true, liveQuery = '', onClearLiveQuery }) {
  useLanguage();
  const [genreKey, setGenreKey] = useState('all');
  const board = BOARD_BY_GENRE[genreKey] || 'hot-drama';
  const [rankTab, setRankTab] = useState('hot');
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const catalogChannel = 'web';

  const [items, setItems] = useState([]);
  const [allItems, setAllItems] = useState([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0, hasMore: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fallbackNotice, setFallbackNotice] = useState('');
  const [toast, setToast] = useState(null);
  const [fullChartOpen, setFullChartOpen] = useState(false);

  const [favoriteIds, setFavoriteIds] = useState(() => {
    try {
      const library = typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [] };
      return new Set((library.items || []).filter((item) => item?.following).map((item) => String(item.id)));
    } catch (_) { return new Set(); }
  });

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useDialogKeyboard(Boolean(fullChartOpen), () => setFullChartOpen(false), '.rankings-full-chart');
  useDialogKeyboard(Boolean(detail), () => setDetail(null), '.rankings-drawer');
  const [openingId, setOpeningId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const requestRef = useRef(0);
  const moreRequestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const toastTimerRef = useRef(null);
  const pageCache = useRef(new Map()).current;
  const detailsCacheRef = useRef(null);
  if (!detailsCacheRef.current) detailsCacheRef.current = new Map(Object.entries(readPersistedDetails()));
  const detailsCache = detailsCacheRef.current;
  const detailsInFlight = useRef(new Map()).current;
  const prefetchedRef = useRef(new Set());
  const hoverPrefetchTimer = useRef(null);

  const showToast = useCallback((text, type = 'success') => {
    setToast({ text, type });
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => () => {
    requestRef.current++;
    detailRequestRef.current++;
    clearTimeout(toastTimerRef.current);
    clearTimeout(hoverPrefetchTimer.current);
  }, []);

  useEffect(() => {
    if (!active) {
      detailRequestRef.current++;
      setDetail(null);
      setDetailLoading(false);
      setOpeningId('');
      setFullChartOpen(false);
    } else {
      const syncLib = () => {
        try {
          const library = typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [] };
          setFavoriteIds(new Set((library.items || []).filter((item) => item?.following).map((item) => String(item.id))));
        } catch (_) {}
      };
      syncLib();
      return typeof subscribeLocalLibrary === 'function' ? subscribeLocalLibrary(syncLib) : undefined;
    }
  }, [active]);

  const mergeDetailInto = useCallback((item, entry) => {
    if (!entry) return item;
    return {
      ...item,
      description: item.description || entry.description || '',
      episode_count: item.episode_count || entry.episode_count || 0,
      episode_label: item.episode_label || entry.episode_label || '',
      tags: (Array.isArray(item.tags) && item.tags.length ? item.tags : (entry.tags || [])),
      rating: item.rating ?? entry.rating ?? null,
      favorite_count: item.favorite_count ?? entry.favorite_count ?? null,
    };
  }, []);

  const ensureItemDetail = useCallback((seriesId) => {
    const id = String(seriesId || '');
    if (!id) return Promise.resolve(null);
    if (detailsCache.has(id)) return Promise.resolve(detailsCache.get(id));
    if (detailsInFlight.has(id)) return detailsInFlight.get(id);
    if (typeof window.electronAPI?.getPublicDetails !== 'function') return Promise.resolve(null);
    const task = window.electronAPI.getPublicDetails(id).then((res) => {
      const entry = res?.success ? {
        description: typeof res.description === 'string' ? res.description.trim() : '',
        episode_count: Number(res.total) || 0,
        episode_label: res.episode_label || '',
        tags: Array.isArray(res.tags) ? res.tags.slice(0, 4) : [],
        rating: Number.isFinite(Number(res.rating)) && Number(res.rating) > 0 ? Number(res.rating) : null,
        favorite_count: Number.isFinite(Number(res.favorite_count)) && Number(res.favorite_count) > 0 ? Number(res.favorite_count) : null,
      } : { description: '' };
      detailsCache.set(id, entry);
      if (entry.description || entry.tags?.length) writePersistedDetail(id, entry);
      setItems((prev) => prev.map((it) => (String(it.series_id) === id ? mergeDetailInto(it, entry) : it)));
      return entry;
    }).catch(() => {
      // 网络失败不写入 detailsCache，允许后续重新打开或刷新时重试。
      return { description: '' };
    }).finally(() => detailsInFlight.delete(id));
    detailsInFlight.set(id, task);
    return task;
  }, [detailsCache, detailsInFlight, mergeDetailInto]);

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

  const enrichWebItems = useCallback(async (list, nextBoard, token) => {
    if (!Array.isArray(list) || !list.length) return;
    const appLookup = new Map();
    const appCacheKey = JSON.stringify(['app', 'hot', nextBoard, 1]);
    const appCached = pageCache.get(appCacheKey)
      || readPersistedRankingEntry(appCacheKey);
    if (appCached?.results) {
      appCached.results.forEach((it) => appLookup.set(String(it.series_id), it));
    }
    const merged = list.map((item) => {
      const id = String(item.series_id);
      const cachedDetail = detailsCache.get(id);
      const appItem = appLookup.get(id);
      return {
        ...item,
        description: item.description || cachedDetail?.description || appItem?.description || '',
        episode_count: item.episode_count || cachedDetail?.episode_count || appItem?.episode_count || 0,
        episode_label: item.episode_label || cachedDetail?.episode_label || appItem?.episode_label || '',
        tags: (Array.isArray(item.tags) && item.tags.length > 0)
          ? item.tags
          : (cachedDetail?.tags?.length ? cachedDetail.tags : (appItem?.tags || [])),
        rating: item.rating ?? cachedDetail?.rating ?? null,
        favorite_count: item.favorite_count ?? cachedDetail?.favorite_count ?? null,
      };
    });
    if (token === requestRef.current) setItems(merged);
    if (merged[0] && !merged[0].description) ensureItemDetail(merged[0].series_id);
    enrichVisibleItems(merged, token);
  }, [detailsCache, pageCache, ensureItemDetail, enrichVisibleItems]);

  const loadRankings = useCallback(async (nextBoard, forceRefresh = false, nextTab = rankTab) => {
    const token = ++requestRef.current;
    moreRequestRef.current += 1;
    setLoadingMore(false);
    const cacheKey = JSON.stringify([catalogChannel, nextTab, nextBoard, 1]);
    let cached = pageCache.get(cacheKey);
    if (!cached) {
      cached = readPersistedRankingEntry(cacheKey);
      if (cached) pageCache.set(cacheKey, cached);
    }

    const isFresh = cached && (Date.now() - cached.savedAt < RANKINGS_CACHE_TTL_MS);
    if (cached && !forceRefresh) {
      setItems(cached.results);
      setAllItems([]);
      setMeta({
        total: Number(cached.total) || cached.results.length,
        totalPages: Number(cached.totalPages) || 0,
        hasMore: Boolean(cached.hasMore),
      });
      setError('');
      setFallbackNotice('');
      setLoading(false);
      if (nextTab === 'hot') enrichWebItems(cached.results, nextBoard, token);
      if (isFresh) return;
    } else {
      setLoading(true);
    }

    setError('');
    setFallbackNotice('');
    try {
      let res;
      let usedFallback = false;
      const fetchBrowseFallback = () => withTimeout(window.electronAPI.browseList({
        source: 'hongguo',
        category: nextBoard,
        genre: '',
        page: 1,
        forceRefresh,
        catalogChannel,
        catalogScope: 'browse',
      }));
      if (nextTab === 'new') {
        const rawNew = await withTimeout(window.electronAPI.getNewReleases({ pages: 2, forceRefresh })).catch(() => null);
        const newItems = Array.isArray(rawNew?.results) ? rawNew.results : [];
        if (rawNew?.success && newItems.length > 0) {
          res = {
            success: true,
            results: newItems,
            total: newItems.length,
            totalPages: 1,
            hasMore: false,
          };
        } else {
          // 近 7 天新剧接口为空或暂不可用时，回退到对应体裁榜单并明确提示，不伪装成正式新剧榜
          usedFallback = true;
          res = await fetchBrowseFallback();
        }
      } else if (nextTab === 'recommend') {
        const tabType = RECOMMEND_TAB_BY_GENRE[genreKey];
        const rawRec = tabType !== ''
          ? await withTimeout(window.electronAPI.getRecommendFeed({ count: 24, reset: forceRefresh, ...(tabType ? { tabType } : {}) })).catch(() => null)
          : null;
        const recItems = Array.isArray(rawRec?.items) ? rawRec.items : [];
        if (rawRec?.success && recItems.length > 0) {
          res = {
            success: true,
            results: recItems,
            total: recItems.length,
            totalPages: 1,
            hasMore: false,
          };
        } else {
          // 推荐流对应体裁为空（如 AI 剧无独立推荐 tabType 或池耗尽）时，回退到对应体裁榜单并明确提示
          usedFallback = true;
          res = await fetchBrowseFallback();
        }
      } else {
        res = await fetchBrowseFallback();
      }
      if (token !== requestRef.current) return;
      if (!res?.success) {
        if (!cached) {
          setItems([]);
          setMeta({ total: 0, totalPages: 0, hasMore: false });
          setError(res?.error || '排行榜加载失败，请重试');
        }
        return;
      }
      const nextItems = Array.isArray(res.results) ? res.results : [];
      const entry = {
        results: nextItems,
        total: Number(res.total) || nextItems.length,
        totalPages: Number(res.totalPages) || 0,
        hasMore: Boolean(res.hasMore),
        savedAt: Date.now(),
      };
      if (usedFallback) {
        setFallbackNotice(nextTab === 'new' ? '新剧榜暂无独立数据，当前展示对应体裁热播榜' : '推荐榜暂无独立数据，当前展示对应体裁热播榜');
      } else {
        setFallbackNotice('');
        pageCache.set(cacheKey, entry);
        if (nextItems.length > 0) writePersistedRankingEntry(cacheKey, entry);
      }
      setItems(nextItems);
      setAllItems([]);
      setPage(1);
      setMeta({ total: entry.total, totalPages: entry.totalPages, hasMore: entry.hasMore });
      if (nextTab === 'hot') enrichWebItems(nextItems, nextBoard, token);
    } catch (err) {
      if (token !== requestRef.current) return;
      if (!cached) {
        setItems([]);
        setError(err?.message || '排行榜加载失败，请重试');
      }
    } finally {
      if (token === requestRef.current) setLoading(false);
    }
  }, [catalogChannel, enrichWebItems, genreKey, pageCache, rankTab]);

  const prefetchBoard = useCallback(async (slug) => {
    if (!slug || rankTab !== 'hot') return;
    const key = JSON.stringify([catalogChannel, rankTab, slug, 1]);
    const existing = pageCache.get(key);
    if (existing && Date.now() - existing.savedAt < RANKINGS_CACHE_TTL_MS) return;
    const r = await window.electronAPI.browseList({
      source: 'hongguo',
      category: slug,
      genre: '',
      page: 1,
      forceRefresh: false,
      catalogChannel,
      catalogScope: 'browse',
    });
    if (r?.success && Array.isArray(r.results)) {
      const payload = {
        results: r.results,
        total: Number(r.total) || r.results.length,
        totalPages: Number(r.totalPages) || 0,
        hasMore: Boolean(r.hasMore),
        savedAt: Date.now(),
      };
      pageCache.set(key, payload);
      if (r.results.length > 0) writePersistedRankingEntry(key, payload);
    }
  }, [catalogChannel, pageCache, rankTab]);

  useEffect(() => {
    if (!active) return;
    loadRankings(board, false, rankTab);
  }, [active, board, rankTab, loadRankings]);

  useEffect(() => {
    if (!active || !items.length) return undefined;
    const scope = `${catalogChannel}:podium`;
    if (prefetchedRef.current.has(scope)) return undefined;
    const timer = setTimeout(() => {
      prefetchedRef.current.add(scope);
      const others = DEFAULT_BOARDS.map((b) => b.slug).filter((slug) => slug !== board);
      Promise.allSettled(others.map((slug) => prefetchBoard(slug).catch(() => {}))).catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, items.length, catalogChannel, prefetchBoard]);

  const prefetchBoardOnHover = (slug) => {
    clearTimeout(hoverPrefetchTimer.current);
    hoverPrefetchTimer.current = setTimeout(() => { prefetchBoard(slug).catch(() => {}); }, 140);
  };
  const cancelBoardHoverPrefetch = () => clearTimeout(hoverPrefetchTimer.current);

  const handleQuickPlay = async (item, e) => {
    if (e) e.stopPropagation();
    const seriesId = item?.series_id;
    if (!seriesId || openingId) return;
    setOpeningId(seriesId);
    try {
      let opened = await window.electronAPI.playSeries({ seriesId, resume: true });
      if (!opened?.success && opened?.code === 'SERIES_NOT_FOUND' && window.electronAPI?.searchResolve) {
        const resolved = await window.electronAPI.searchResolve(seriesId);
        if (resolved?.success) {
          opened = await window.electronAPI.playSeries({ seriesId, resume: true });
        }
      }
      if (!opened?.success) {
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
    try {
      let data = await window.electronAPI.getSeriesEpisodes(seriesId);
      if (token !== detailRequestRef.current) return;
      if (!data?.success && window.electronAPI?.searchResolve) {
        const resolved = await window.electronAPI.searchResolve(seriesId).catch(() => null);
        if (token !== detailRequestRef.current) return;
        if (resolved?.success) {
          data = await window.electronAPI.getSeriesEpisodes(seriesId);
          if (token !== detailRequestRef.current) return;
        }
      }
      if (!data?.success) {
        showToast(data?.error || '获取分集失败', 'error');
        setDetail(null);
        return;
      }
      const eps = Array.isArray(data.episodes) ? data.episodes : [];
      setDetail({
        ...data,
        series_title: data.series_title || item.series_title,
        cover: data.cover || item.cover,
        description: data.description || item.description || '',
        episodes: eps,
      });
    } catch (err) {
      if (token !== detailRequestRef.current) return;
      showToast(err?.message || '获取分集失败', 'error');
      setDetail(null);
    } finally {
      if (token === detailRequestRef.current) setDetailLoading(false);
    }
  };

  const handlePlayFromDetail = async (vidIndex) => {
    if (!detail || openingId) return;
    const seriesId = detail.series_id;
    const payload = typeof vidIndex === 'number'
      ? { seriesId, vidIndex }
      : { seriesId, resume: true };
    setOpeningId(seriesId);
    try {
      let res = await window.electronAPI.playSeries(payload);
      if (!res?.success && res?.code === 'SERIES_NOT_FOUND' && window.electronAPI?.searchResolve) {
        const resolved = await window.electronAPI.searchResolve(seriesId).catch(() => null);
        if (resolved?.success) {
          res = await window.electronAPI.playSeries(payload);
        }
      }
      if (res?.success) {
        setDetail(null);
      } else {
        showToast(res?.error || '打开播放失败', 'error');
      }
    } catch (err) {
      showToast(err?.message || '打开播放失败', 'error');
    } finally {
      setOpeningId('');
    }
  };

  const toggleFavoriteItem = (item, e) => {
    if (e) e.stopPropagation();
    if (!item?.series_id) return;
    const id = String(item.series_id);
    const has = favoriteIds.has(id);
    try {
      const res = saveLocalSeries({
        id,
        title: item.series_title || '',
        cover: item.cover || '',
        following: !has,
      });
      if (res?.error) {
        showToast(res.error, 'error');
        return;
      }
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (has) next.delete(id); else next.add(id);
        return next;
      });
      showToast(has ? `已取消追剧：《${item.series_title}》` : `已加入追剧：《${item.series_title}》`);
    } catch (err) {
      showToast(err?.message || '追剧状态保存失败', 'error');
    }
  };

  const openFullChart = async () => {
    setFullChartOpen(true);
    const wanted = 30;
    if (allItems.length >= wanted || (!meta.hasMore && items.length > 0)) return;
    const token = requestRef.current;
    const collected = [...items];
    const seen = new Set(collected.map((it) => String(it.series_id)));
    let nextPage = 2;
    let guard = 0;
    let more = meta.hasMore;
    while (collected.length < wanted && more && guard < 3) {
      if (token !== requestRef.current) return;
      guard += 1;
      try {
        const res = await window.electronAPI.browseList({
          source: 'hongguo',
          category: board,
          genre: '',
          page: nextPage,
          catalogChannel,
          catalogScope: 'browse',
        });
        // 榜单已切换/刷新时丢弃旧榜单的翻页结果。
        if (token !== requestRef.current) return;
        if (!res?.success) break;
        const list = Array.isArray(res.results) ? res.results : [];
        if (!list.length) break;
        for (const it of list) {
          const sid = String(it.series_id);
          if (!seen.has(sid)) {
            seen.add(sid);
            collected.push(it);
          }
        }
        more = Boolean(res.hasMore);
        nextPage += 1;
      } catch (_) { break; }
    }
    if (token === requestRef.current) setAllItems(collected.slice(0, wanted));
  };

  useEffect(() => {
    if (!fullChartOpen) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setFullChartOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullChartOpen]);

  const sortedAndFiltered = useMemo(() => {
    const sourceList = allItems.length > items.length ? allItems : items;
    const kw = String(liveQuery || '').trim().toLowerCase();
    const base = sourceList.filter((item) => {
      if (!kw) return true;
      const title = String(item.series_title || '').toLowerCase();
      const desc = String(item.description || '').toLowerCase();
      const tags = (Array.isArray(item.tags) ? item.tags : []).join(' ').toLowerCase();
      return title.includes(kw) || desc.includes(kw) || tags.includes(kw);
    });

    return base;
  }, [items, allItems, liveQuery]);

  const loadMoreRankings = async () => {
    if (rankTab !== 'hot' || loadingMore || !meta.hasMore) return;
    const listToken = requestRef.current;
    const moreToken = ++moreRequestRef.current;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const res = await window.electronAPI.browseList({
        source: 'hongguo',
        category: board,
        genre: '',
        page: nextPage,
        catalogChannel,
        catalogScope: 'browse',
      });
      // 等待期间切榜单/切页签后，旧分页结果不能追加到新榜单。
      if (listToken !== requestRef.current || moreToken !== moreRequestRef.current) return;
      if (!res?.success) throw new Error(res?.error || '加载更多失败，请重试');
      const list = Array.isArray(res.results) ? res.results : [];
      if (list.length) {
        setItems(prev => {
          const seen = new Set(prev.map(x => String(x.series_id)));
          const fresh = list.filter(x => !seen.has(String(x.series_id)));
          return [...prev, ...fresh];
        });
        setPage(nextPage);
        setMeta(prev => ({
          total: Number(res.total) || prev.total,
          totalPages: Number(res.totalPages) || prev.totalPages,
          hasMore: Boolean(res.hasMore),
        }));
      } else {
        setMeta(prev => ({ ...prev, hasMore: false }));
      }
    } catch (err) {
      if (listToken === requestRef.current && moreToken === moreRequestRef.current) {
        showToast(err?.message || '加载更多失败，请重试', 'error');
      }
    } finally {
      if (moreToken === moreRequestRef.current) setLoadingMore(false);
    }
  };

  const displayList = sortedAndFiltered;
  const top1 = displayList[0] || null;
  const top2 = displayList[1] || null;
  const top3 = displayList[2] || null;
  const previewRows = displayList.slice(3);
  const totalShown = displayList.length;
  const boardLabel = GENRE_LABEL_BY_BOARD[board] || '综合热播';

  const rowGenreText = (item) => {
    const parts = [boardLabel];
    const tags = Array.isArray(item?.tags) ? item.tags.slice(0, 2) : [];
    for (const tag of tags) {
      const clean = String(tag || '').trim();
      if (clean && !parts.includes(clean)) parts.push(clean);
    }
    if (item?.episode_label) parts.push(item.episode_label);
    else if (Number(item?.episode_count) > 0) parts.push(`${Number(item.episode_count)}集`);
    return parts.join(' · ');
  };

  const renderRow = (item, idx) => {
    const displayRank = String(idx + 1).padStart(2, '0');
    const isOpening = openingId === item.series_id;
    return (
      <article
        key={item.series_id}
        role="button"
        tabIndex={0}
        className="group grid grid-cols-[28px_32px_minmax(0,1fr)_88px_64px] items-center gap-3 px-3.5 py-2.5 hover:bg-white/[0.04] transition-colors cursor-pointer"
        onClick={(e) => handleQuickPlay(item, e)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleQuickPlay(item, e); } }}
      >
        <div className="text-center font-display text-[13px] font-semibold text-[var(--text-tertiary)] group-hover:text-[var(--text-primary)] tabular-nums">{displayRank}</div>
        <div className="w-8 h-10 rounded-md overflow-hidden shrink-0 shadow-sm bg-white/[0.05]">
          {item.cover && (
            <CoverImage
              src={item.cover}
              alt={item.series_title}
              className="w-full h-full object-cover"
              thumbWidth={240}
              fallback={<div className="grid h-full w-full place-items-center text-white/55"><Film size={13} /></div>}
            />
          )}
        </div>
        <div className="min-w-0">
          <h4 className="font-sans text-xs sm:text-sm font-semibold text-white/90 group-hover:text-white truncate">{item.series_title}</h4>
          <p className="text-[11.5px] text-white/50 truncate">{rowGenreText(item)}</p>
        </div>
        <span className="text-right font-display text-[12.5px] font-semibold text-white/80 group-hover:text-white tabular-nums">
          {heatLabel(item, idx + 1)}
        </span>
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            aria-label={t(`选集 ${item.series_title}`)}
            title={t('选集与下载')}
            className="w-7 h-7 rounded-full bg-white/[0.04] hover:bg-white/[0.12] text-white/55 hover:text-white flex items-center justify-center transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] shrink-0 cursor-pointer opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            onClick={(e) => { e.stopPropagation(); openDetail(item, e); }}
          >
            <Film size={12} />
          </button>
          <button
            type="button"
            aria-label={t(`播放 ${item.series_title}`)}
            disabled={isOpening}
            className="w-7 h-7 rounded-full bg-white/[0.06] group-hover:bg-[var(--cinema-accent)] text-white/75 group-hover:text-[var(--action-on-primary)] flex items-center justify-center transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] shrink-0 cursor-pointer disabled:opacity-50"
            onClick={(e) => handleQuickPlay(item, e)}
          >
            {isOpening ? <RefreshCw size={13} className="spin" /> : <Play size={13} style={{ fill: 'currentColor' }} />}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="stitch-page relative h-full overflow-y-auto sleek-scrollbar px-4 md:px-6 lg:px-7 pb-6 pt-1 max-w-[1760px] w-full mx-auto flex flex-col gap-3">
      {/* 全画幅动态海报环境光 */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        {top1?.cover && (
          <AmbientBackdrop
            cover={top1.cover}
            className="absolute inset-0 w-full h-full scale-110"
            opacity={0.22}
            width={64}
            blur={6}
            saturate={150}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#0b0906]/75 via-[#0b0906]/85 to-[#0b0906]" />
        <div className="absolute -top-40 left-1/3 w-[640px] h-[640px] rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(201, 167, 77, 0.08), rgba(201, 167, 77, 0.03) 55%, transparent)' }} />
        <div className="absolute top-1/4 right-1/4 w-[480px] h-[480px] rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(245, 158, 11, 0.045), rgba(245, 158, 11, 0.015) 55%, transparent)' }} />
      </div>

      {/* 顶部控制条：5 榜单视角 + 4 体裁分类 + 周期/刷新 */}
      <section className="relative z-10 flex flex-col gap-1.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="ws-tabs" role="tablist" aria-label={t('榜单分类')}>
            {RANK_TABS.map((tab) => {
              const on = rankTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  onClick={() => setRankTab(tab.id)}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const tabs = [...event.currentTarget.parentElement.querySelectorAll('[role="tab"]')];
                    const index = tabs.indexOf(event.currentTarget);
                    const next = event.key === 'Home' ? 0
                      : event.key === 'End' ? tabs.length - 1
                        : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                    const target = RANK_TABS[next];
                    if (!target) return;
                    setRankTab(target.id);
                    tabs[next]?.focus();
                  }}
                  className={`ws-tab${on ? ' is-active' : ''}`}
                >
                  {t(tab.label)}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => loadRankings(board, true)}
              className="w-8 h-8 rounded-full bg-white/[0.04] border border-white/[0.08] text-white/60 hover:text-white hover:bg-white/[0.08] grid place-items-center transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer disabled:opacity-40"
              aria-label={t('刷新榜单')}
              title={t('刷新榜单')}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="ws-chips flex-wrap" role="group" aria-label={t('体裁筛选')}>
            <span className="text-xs text-[var(--text-tertiary)] mr-1 shrink-0">{t('体裁')}</span>
            {DEFAULT_BOARDS.map((b) => {
              const on = genreKey === b.key;
              return (
                <button
                  key={b.key}
                  type="button"
                  onMouseEnter={() => prefetchBoardOnHover(b.slug)}
                  onMouseLeave={cancelBoardHoverPrefetch}
                  onFocus={() => prefetchBoardOnHover(b.slug)}
                  onClick={() => setGenreKey(b.key)}
                  className={`ws-chip${on ? ' is-active' : ''}`}
                >
                  {t(b.label)}
                </button>
              );
            })}
          </div>
          <span className="text-xs font-display text-[#B8AFA0] tabular-nums shrink-0">
            {t(`共 ${String(liveQuery || '').trim() ? totalShown : (meta.total > totalShown ? meta.total : totalShown)} 部`)}
          </span>
        </div>
        {fallbackNotice && (
          <div role="status" className="text-xs px-3 py-1.5 rounded-lg border border-[rgba(231,195,101,0.3)] bg-[rgba(201,167,77,0.1)] text-[#e7c365]">
            {t(fallbackNotice)}
          </div>
        )}
      </section>

      {/* 加载与空状态 */}
      {loading && !items.length ? (
        <section className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0">
          <div className="lg:col-span-7 glass-panel animate-pulse min-h-[240px]" />
          <div className="lg:col-span-5 flex flex-col gap-2.5">
            <div className="flex-1 glass-panel animate-pulse" />
            <div className="flex-1 glass-panel animate-pulse" />
          </div>
        </section>
      ) : error && !items.length ? (
        <section className="relative z-10 flex-1 flex flex-col items-center justify-center text-center gap-3 glass-panel">
          <Film size={36} className="text-white/55" />
          <p className="text-sm text-white/75">{t(error)}</p>
          <button
            type="button"
            onClick={() => loadRankings(board, true)}
            className="px-4 py-1.5 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-[var(--action-on-primary)] text-xs font-semibold transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer"
          >
            {t('重新加载')}
          </button>
        </section>
      ) : !displayList.length ? (
        <section className="relative z-10 flex-1 flex flex-col items-center justify-center text-center gap-3 glass-panel">
          <Film size={36} className="text-white/55" />
          <p className="text-sm text-white/75">{t('当前筛选或搜索暂无匹配剧集')}</p>
          <button
            type="button"
            onClick={() => { setGenreKey('all'); setRankTab('hot'); onClearLiveQuery?.(); }}
            className="px-4 py-1.5 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-[var(--action-on-primary)] text-xs font-semibold transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer"
          >
            {t('重置筛选')}
          </button>
        </section>
      ) : (
        <>
          {/* TOP 3 荣耀领奖台 */}
          <section className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-3 shrink-0 h-[clamp(260px,38vh,380px)]" aria-label={t('荣耀领奖台')}>
            {top1 && (
              <PosterTilt maxTilt={4} scale={1.01} className="lg:col-span-7 h-full min-h-[210px] rounded-[14px]">
                <article
                  onClick={(e) => openDetail(top1, e)}
                  className="podium-enter relative overflow-hidden glass-panel border-amber-400/25 h-full min-h-[210px] flex flex-col justify-end p-5 group cursor-pointer hg-cover-skeleton"
                >
                {top1.cover && (
                  <CoverImage
                    src={top1.cover}
                    alt={top1.series_title}
                    loading="eager"
                    fetchPriority="high"
                    className="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-700 group-hover:scale-105"
                    fallback={<div className="absolute inset-0 bg-[var(--surface-panel)]" />}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0b0906] via-[#0b0906]/70 to-black/30" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#0b0906]/85 via-transparent to-transparent" />
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute top-2 right-5 font-display font-bold text-[92px] leading-none tracking-tighter"
                  style={{ WebkitTextStroke: '1.5px rgba(251, 191, 36, 0.35)', color: 'transparent' }}
                >
                  01
                </div>
                <div className="absolute top-3.5 left-5 flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[rgba(11,9,6,0.72)] border border-[var(--action-soft-border)] text-[var(--action-text)] text-xs font-bold">
                    <Flame size={13} filled />
                    {t('TOP 01 · 榜首领跑')}
                  </span>
                </div>

                <div className="relative z-10 flex flex-col gap-1.5 max-w-xl">
                  <div className="flex items-center gap-2 text-xs text-white/75 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded bg-white/10 border border-white/10">{rowGenreText(top1)}</span>
                    <span className="text-amber-300 text-sm">
                      <span className="font-display font-bold tabular-nums">{heatLabel(top1, 1)}</span>{' '}
                      <span className="font-sans text-xs font-normal text-amber-200/80">{t('热度')}</span>
                    </span>
                  </div>
                  <h1 className="font-display text-[26px] md:text-[30px] font-bold text-white tracking-tight leading-tight truncate">
                    {top1.series_title}
                  </h1>
                  <p className="text-xs md:text-sm text-white/70 line-clamp-1 leading-relaxed">
                    {top1.description || t('当前榜单热度领先，点击查看分集或立即播放。')}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={openingId === top1.series_id}
                        onClick={(e) => handleQuickPlay(top1, e)}
                        className="px-5 py-2 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-[var(--action-on-primary)] text-xs sm:text-sm font-semibold flex items-center gap-1.5 shadow-lg shadow-[var(--cinema-accent-glow)] transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer disabled:opacity-50"
                      >
                        {openingId === top1.series_id ? <RefreshCw size={15} className="spin" /> : <Play size={15} style={{ fill: 'currentColor' }} />}
                        <span>{t('立即播放')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => toggleFavoriteItem(top1, e)}
                        className={`px-4 py-2 rounded-full border text-xs sm:text-sm font-medium transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer ${
                          favoriteIds.has(String(top1.series_id))
                            ? 'bg-[rgba(201,167,77,0.14)] border-[rgba(201,167,77,0.48)] text-[#F7F3EA]'
                            : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
                        }`}
                      >
                        {favoriteIds.has(String(top1.series_id)) ? t('✓ 已追剧') : t('+ 追剧')}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => openDetail(top1, e)}
                        className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-medium flex items-center gap-1.5 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer"
                      >
                        <Film size={14} />
                        <span>{t('选集')}</span>
                      </button>
                    </div>
                    <div className="hidden sm:flex flex-col items-end gap-0.5 tabular-nums">
                      <span className="text-[11px] text-[#B8AFA0]">{t('官方榜单实时数据')}</span>
                      <span className="text-xs font-medium text-amber-400">
                        {top1.episode_count > 0 ? t('全 {0} 集', [top1.episode_count]) : t('热播榜首')}
                      </span>
                    </div>
                  </div>
                </div>
              </article>
              </PosterTilt>
            )}

            {(top2 || top3) && (
              <div className="lg:col-span-5 flex flex-col gap-2.5 h-full min-h-0">
                {[
                  { item: top2, idx: 1, rankStr: '02', label: 'TOP 02 · 亚军', textAccent: 'text-slate-200', borderAccent: 'border-slate-300/20', numStroke: 'rgba(226, 232, 240, 0.28)' },
                  { item: top3, idx: 2, rankStr: '03', label: 'TOP 03 · 季军', textAccent: 'text-[var(--cinema-accent-text)]', borderAccent: 'border-[var(--cinema-accent)]/25', numStroke: 'color-mix(in srgb, var(--cinema-accent) 35%, transparent)' },
                ].map(({ item, idx, rankStr, label, textAccent, borderAccent, numStroke }) => {
                  if (!item) return null;
                  const followed = favoriteIds.has(String(item.series_id));
                  const isOpening = openingId === item.series_id;
                  return (
                    <article
                      key={item.series_id}
                      onClick={(e) => handleQuickPlay(item, e)}
                      style={{ animationDelay: `${idx * 60}ms` }}
                      className={`podium-enter relative flex-1 min-h-0 overflow-hidden glass-panel ${borderAccent} p-3 flex items-center gap-3 group cursor-pointer`}
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none select-none absolute top-1.5 right-3.5 font-display font-bold text-[44px] leading-none tracking-tighter"
                        style={{ WebkitTextStroke: `1.2px ${numStroke}`, color: 'transparent' }}
                      >
                        {rankStr}
                      </div>
                      <div className="w-[60px] h-[84px] rounded-lg overflow-hidden shrink-0 shadow-lg bg-white/[0.05]">
                        {item.cover && (
                          <CoverImage
                            src={item.cover}
                            alt={item.series_title}
                            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                            thumbWidth={240}
                            fallback={<div className="grid h-full w-full place-items-center text-white/55"><Film size={16} /></div>}
                          />
                        )}
                      </div>
                      <div className="relative z-10 flex-1 min-w-0 flex flex-col justify-between gap-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`text-[11px] font-semibold ${textAccent}`}>{t(label)}</span>
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-sans text-sm sm:text-base font-semibold text-white truncate">{item.series_title}</h3>
                          <p className="text-[11px] text-white/50 truncate">{rowGenreText(item)}</p>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs sm:text-sm text-white">
                            <span className="font-display font-bold tabular-nums">{heatLabel(item, idx + 1)}</span>{' '}
                            <span className="text-[11px] font-normal text-white/50">{t('热度')}</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => toggleFavoriteItem(item, e)}
                              className={`px-2.5 py-0.5 rounded-full border text-[11px] font-medium transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer ${
                                followed
                                  ? 'bg-[rgba(201,167,77,0.14)] border-[rgba(201,167,77,0.48)] text-[#F7F3EA]'
                                  : 'bg-white/[0.06] hover:bg-white/10 border-white/10 text-white/85'
                              }`}
                            >
                              {followed ? t('✓ 已追') : t('+ 追剧')}
                            </button>
                            <button
                              type="button"
                              disabled={isOpening}
                              aria-label={t(`播放 ${item.series_title}`)}
                              onClick={(e) => handleQuickPlay(item, e)}
                              className="w-7 h-7 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-[var(--action-on-primary)] flex items-center justify-center shadow-md transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer disabled:opacity-50"
                            >
                              {isOpening ? <RefreshCw size={13} className="spin" /> : <Play size={13} style={{ fill: 'currentColor' }} />}
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 完整榜单列表（#04 起直接展开 + 加载更多） */}
          {previewRows.length > 0 && (
            <section className="relative z-10 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-sm font-semibold text-white/90 tracking-wide">{t('完整榜单')}</h2>
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[11px] text-white/70 tabular-nums">
                    {t(`TOP 04 – ${String(totalShown).padStart(2, '0')}`)}
                  </span>
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <button
                    type="button"
                    onClick={openFullChart}
                    className="text-xs font-medium tracking-wide text-white/70 hover:text-white transition-colors inline-flex items-center gap-0.5 group cursor-pointer"
                  >
                    <span>{t(`查看全部 TOP ${Math.min(30, meta.total || totalShown)}`)}</span>
                    <ChevronRight size={15} className="text-white/55 group-hover:text-white group-hover:translate-x-0.5 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200" />
                  </button>
                </div>
              </div>
              <div className="glass-panel overflow-hidden">
                <div className="grid grid-cols-[28px_32px_minmax(0,1fr)_88px_64px] items-center gap-3 px-3.5 py-1.5 border-b border-white/[0.06] text-[11px] tracking-wide text-[var(--text-tertiary)]">
                  <span className="text-center">{t('名次')}</span>
                  <span />
                  <span>{t('剧集')}</span>
                  <span className="text-right">{t('热度')}</span>
                  <span />
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {previewRows.map((item, offset) => renderRow(item, offset + 3))}
                </div>
              </div>
              {rankTab === 'hot' && meta.hasMore && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={loadMoreRankings}
                    className="px-5 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-white/85 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {t(loadingMore ? '正在加载下一页…' : '加载更多榜单')}
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* 完整 TOP 30 弹窗 */}
      {fullChartOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 md:p-6"
          onClick={() => setFullChartOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('完整排行榜')}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="rankings-full-chart relative w-full max-w-5xl max-h-[86vh] flex flex-col glass-panel border border-white/10 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/[0.08] shrink-0">
              <div className="flex items-center gap-3">
                <span className="w-2 h-2 rounded-full bg-[var(--cinema-accent)]" />
                <h3 className="font-display text-base font-bold text-white">{t(`完整排行榜 · ${boardLabel}`)}</h3>
                <span className="text-xs text-white/55 tabular-nums">{t(`共 ${displayList.length} 部`)}</span>
              </div>
              <button
                type="button"
                aria-label={t('关闭完整榜单')}
                onClick={() => setFullChartOpen(false)}
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/15 text-white/70 hover:text-white flex items-center justify-center transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto sleek-scrollbar p-4 md:p-5">
              <div className="glass-panel overflow-hidden">
                <div className="divide-y divide-white/[0.06]">
                  {displayList.map((item, idx) => renderRow(item, idx))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 选集与批量下载抽屉 */}
      {detail && (
        <div className="rankings-drawer-backdrop" onClick={() => setDetail(null)}>
          <div className="rankings-drawer" role="dialog" aria-modal="true" aria-label={detail.series_title} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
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
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => handlePlayFromDetail()}>
                    <Play size={14} />
                    <span>{t('立即播放')}</span>
                  </button>
                </div>

                <div className="rankings-drawer-episodes">
                  {detail.episodes.map((ep) => {
                    return (
                      <button
                        key={ep.vid || ep.vid_index}
                        type="button"
                        disabled={ep.locked === true}
                        className="rankings-ep-chip"
                        onClick={() => handlePlayFromDetail(ep.vid_index)}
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
        <div className="fixed bottom-6 right-6 z-50 pointer-events-none" role="status">
          <div className={`flex items-center gap-2.5 px-4 py-2.5 rounded-full glass-panel shadow-2xl ${toast.type === 'error' ? 'border-[var(--cinema-accent)]/50' : ''}`}>
            <span className="w-2 h-2 rounded-full bg-[var(--cinema-accent)] animate-pulse" />
            <span className="text-xs font-medium text-white">{t(toast.text)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default Rankings;

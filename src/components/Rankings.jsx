import { t, useLanguage } from '../i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import './Rankings.css';
import './Browse.css';
import { Download, Film, Flame, Play, RefreshCw, X } from './icons';
import CoverImage from './CoverImage';
import ArcFocusCarousel from './ArcFocusCarousel';
import { isSubmitKey, parseEpisodeRange } from './episodeRange';

const DEFAULT_BOARDS = [
  { slug: 'hot-drama', label: '综合热播榜' },
  { slug: 'hot-ai-drama', label: 'AI 热播榜' },
  { slug: 'hot-comic-drama', label: '漫剧热播榜' },
  { slug: 'hot-real-drama', label: '真人热播榜' },
];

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
const RANKINGS_CACHE_TTL_MS = 120_000;
const RANKINGS_PERSIST_MAX = 12;
const RANKINGS_PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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
  const catalogChannel = 'web';
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [genreFilter, setGenreFilter] = useState('all');
  const [timeWindow, setTimeWindow] = useState('24h');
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
  const detailsCache = useRef(new Map()).current;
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

    // 2. 对仍缺少简介的条目并发（最多 4 路）调用 getPublicDetails 静默补齐
    const missing = merged.filter((it) => !it.description && !detailsCache.has(String(it.series_id))).slice(0, 20);
    if (!missing.length || typeof window.electronAPI?.getPublicDetails !== 'function') return;

    let cursor = 0;
    const worker = async () => {
      while (cursor < missing.length && token === requestRef.current) {
        const target = missing[cursor++];
        const id = String(target.series_id);
        try {
          const detail = await window.electronAPI.getPublicDetails(id);
          if (detail?.success) {
            detailsCache.set(id, {
              description: typeof detail.description === 'string' ? detail.description.trim() : '',
              episode_count: Number(detail.total) || 0,
              episode_label: detail.episode_label || '',
              tags: Array.isArray(detail.tags) ? detail.tags.slice(0, 4) : [],
              cast: Array.isArray(detail.cast) ? detail.cast.slice(0, 3) : [],
              rating: Number.isFinite(Number(detail.rating)) && Number(detail.rating) > 0 ? Number(detail.rating) : null,
              like_count: Number.isFinite(Number(detail.like_count)) && Number(detail.like_count) > 0 ? Number(detail.like_count) : null,
              favorite_count: Number.isFinite(Number(detail.favorite_count)) && Number(detail.favorite_count) > 0 ? Number(detail.favorite_count) : null,
            });
            if (token === requestRef.current) {
              setItems((prev) => applyDetails(prev));
            }
          } else {
            detailsCache.set(id, { description: '' });
          }
        } catch (_) {
          detailsCache.set(id, { description: '' });
        }
      }
    };
    await Promise.allSettled(Array.from({ length: Math.min(4, missing.length) }, () => worker()));
  }, [detailsCache, pageCache]);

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
    } else if (!cached) {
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

      // 后台静默预取同数据源下第 1 页的其他榜单，切换榜单时可秒开
      if (nextPage === 1 && !forceRefresh) {
        const prefetchScope = `${nextChannel}:v1`;
        if (!prefetchedRef.current.has(prefetchScope)) {
          prefetchedRef.current.add(prefetchScope);
          const others = boards.map((b) => b.slug).filter((slug) => slug !== nextBoard);
          Promise.allSettled(
            others.map(async (slug) => {
              const otherKey = JSON.stringify([nextChannel, slug, 1]);
              const existing = pageCache.get(otherKey);
              if (existing && Date.now() - existing.savedAt < RANKINGS_CACHE_TTL_MS) return;
              const r = await window.electronAPI.browseList({
                source: 'hongguo',
                category: slug,
                genre: '',
                page: 1,
                forceRefresh: false,
                catalogChannel: nextChannel,
                catalogScope: 'browse',
              });
              if (r?.success && Array.isArray(r.results)) {
                const payload = {
                  results: r.results,
                  totalPages: Number(r.totalPages) || 0,
                  hasMore: Boolean(r.hasMore),
                  savedAt: Date.now(),
                };
                pageCache.set(otherKey, payload);
                if (r.results.length > 0) writePersistedRankingEntry(otherKey, payload);
              }
            }),
          ).catch(() => {});
        }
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
  }, [boards, enrichWebItems, pageCache]);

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

  const timeLabel = lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <div className="h-full overflow-y-auto px-4 md:px-6 lg:px-8 pb-10 pt-3 max-w-[1840px] w-full mx-auto flex flex-col gap-5">
      {/* Top Filter Bar: Category Pills & Time Dimension Switcher */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col gap-2 min-w-0">
          <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label={t('榜单分类')}>
            {boards.map((b) => (
              <button
                key={b.slug}
                type="button"
                role="tab"
                aria-selected={board === b.slug}
                className={`px-4 py-1.5 rounded-full text-label-md font-label-md transition-all duration-200 border-0 cursor-pointer shrink-0 ${board === b.slug ? 'bg-primary-container text-on-primary-container shadow-lg' : 'bg-surface-container/80 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'}`}
                onClick={() => switchBoard(b.slug)}
              >
                {t(b.label)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap" role="group" aria-label={t('题材过滤')}>
            <button
              type="button"
              className={`px-3.5 py-1 rounded-full text-label-sm font-label-sm transition-all duration-200 border-0 cursor-pointer shrink-0 ${genreFilter === 'all' ? 'bg-primary-container text-on-primary-container shadow' : 'bg-surface-container/80 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'}`}
              onClick={() => setGenreFilter('all')}
            >
              {t('全部题材')}
            </button>
            {telemetry.topGenres.slice(0, 5).map(g => (
              <button
                key={g.name}
                type="button"
                className={`px-3.5 py-1 rounded-full text-label-sm font-label-sm transition-all duration-200 border-0 cursor-pointer shrink-0 ${genreFilter === g.name ? 'bg-primary-container text-on-primary-container shadow' : 'bg-surface-container/80 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'}`}
                onClick={() => setGenreFilter(prev => prev === g.name ? 'all' : g.name)}
              >
                {g.name}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-start lg:self-auto shrink-0">
          <div className="flex items-center bg-surface-container/90 p-1 rounded-full border border-white/[0.06]" role="group" aria-label={t('统计周期')}>
            <button
              type="button"
              className={`px-3.5 py-1.5 rounded-full text-label-sm font-label-sm transition-all duration-200 border-0 cursor-pointer ${timeWindow === '24h' ? 'bg-surface-container-highest text-on-surface shadow-sm' : 'bg-transparent text-on-surface-variant hover:text-on-surface'}`}
              onClick={() => setTimeWindow('24h')}
            >
              {t('24H 实时')}
            </button>
            <button
              type="button"
              className={`px-3.5 py-1.5 rounded-full text-label-sm font-label-sm transition-all duration-200 border-0 cursor-pointer ${timeWindow === '7d' ? 'bg-surface-container-highest text-on-surface shadow-sm' : 'bg-transparent text-on-surface-variant hover:text-on-surface'}`}
              onClick={() => setTimeWindow('7d')}
            >
              {t('7日峰值')}
            </button>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-surface-container/90 text-on-surface-variant hover:text-on-surface border border-white/[0.08] text-label-sm font-label-sm cursor-pointer transition-colors"
            disabled={loading}
            onClick={() => { setLastSyncedAt(new Date()); loadRankings(board, page, catalogChannel, true); }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>{t('刷新')}</span>
          </button>
        </div>
      </section>

      {/* Bento Dual-Column Layout (12 Columns) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column (8 Cols): TOP 3 Podium + Ranks 4-10 List */}
        <div className="xl:col-span-8 flex flex-col gap-5">
          {!loading && !error && page === 1 && filteredItems.length >= 3 && (
            <section aria-label={t('TOP 3 领奖台')} className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {filteredItems.slice(0, 3).map((item, idx) => {
                const rankNum = Number.isFinite(item.rank) ? item.rank : idx + 1;
                const isOpening = openingId === item.series_id;
                const tags = Array.isArray(item.tags) ? item.tags.slice(0, 1) : [];
                const epLabel = item.episode_label || (item.episode_count > 0 ? `${item.episode_count}集` : '');
                const subMeta = [...tags, epLabel].filter(Boolean).join(' · ');
                return (
                  <article
                    key={item.series_id}
                    className={`podium-card group relative rounded-2xl overflow-hidden p-2.5 transition-all duration-300 hover:scale-[1.02] cursor-pointer bg-[#181818] border ${rankNum === 1 ? 'border-primary-container/50 shadow-[0_12px_36px_rgba(229,9,20,0.16)]' : 'border-white/[0.06] shadow-xl'}`}
                    role="button"
                    tabIndex={0}
                    onClick={(e) => handleQuickPlay(item, e)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleQuickPlay(item, e);
                      }
                    }}
                  >
                    <div className="relative w-full rounded-xl overflow-hidden bg-surface-container-lowest h-48">
                      <CoverImage
                        src={item.cover}
                        alt={item.series_title}
                        className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
                        fallback={<div className="w-full h-full flex items-center justify-center text-tertiary"><Film size={28} /></div>}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-surface-container-lowest via-surface-container-lowest/45 to-transparent" aria-hidden="true" />
                      <div className={`absolute top-2.5 left-2.5 flex items-center gap-1 px-2.5 py-1 rounded-full ${rankNum === 1 ? 'bg-primary-container text-on-primary-container shadow-lg' : 'bg-surface-container-highest/90 backdrop-blur-md text-on-surface'}`}>
                        {rankNum === 1 && <Flame size={12} />}
                        <span className="text-label-sm font-label-sm tracking-wider">TOP 0{rankNum}</span>
                      </div>
                      <div className="absolute bottom-0 inset-x-0 p-3.5 flex flex-col gap-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          {subMeta && <span className="px-2 py-0.5 rounded-lg bg-surface-container-highest/80 backdrop-blur-md text-[11px] text-on-surface-variant">{subMeta}</span>}
                          <span className="text-[11px] text-primary font-bold">{item.heat || `HOT #${rankNum}`}</span>
                        </div>
                        <h2 className="text-[16px] font-bold text-on-surface leading-tight truncate m-0">{item.series_title}</h2>
                        <div className="flex items-center gap-2 mt-1">
                          <button
                            type="button"
                            disabled={isOpening}
                            onClick={(e) => handleQuickPlay(item, e)}
                            className={`flex-1 py-2 rounded-xl font-label-md text-[12.5px] font-bold flex items-center justify-center gap-1.5 transition-all duration-200 border-0 cursor-pointer ${rankNum === 1 ? 'bg-on-primary-container text-surface-container-lowest group-hover:bg-primary-container group-hover:text-on-primary-container' : 'bg-surface-container-high/90 text-on-surface group-hover:bg-primary-container group-hover:text-on-primary-container'}`}
                          >
                            <Play size={14} />
                            <span>{t(isOpening ? '打开中…' : '立即播放')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => openDetail(item, e)}
                            className="px-3 py-2 rounded-xl bg-surface-container-high/80 text-on-surface-variant hover:text-on-surface text-[12px] font-semibold border border-white/10 cursor-pointer"
                          >
                            {t('选集')}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </section>
          )}

          {/* 第 4–10 名紧凑排行列表 */}
          <section aria-label={t('实时飙升排行列表')} className="rounded-2xl p-4 sm:p-5 bg-[#181818] border border-white/[0.06] shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-title-md font-title-md text-on-surface m-0">
                {t(page === 1 ? '第 4 名起实时飙升' : `第 ${page} 页榜单`)}
              </h3>
              <span className="text-label-sm font-label-sm text-on-surface-variant/70">
                {t(`核验时间 ${timeLabel} · 本页 ${filteredItems.length} 部`)}
              </span>
            </div>

            {loading ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div className="h-20 rounded-xl bg-surface-container-high/50 animate-pulse" key={idx} />
                ))}
              </div>
            ) : error ? (
              <div className="rankings-empty" role="alert">
                <p>{t(error)}</p>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => loadRankings(board, page, catalogChannel, true)}>{t('重新加载')}</button>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="rankings-empty">
                <p>{t(genreFilter === 'all' ? '当前榜单暂无数据' : `当前榜单暂无「${genreFilter}」题材剧集`)}</p>
                {genreFilter !== 'all' && (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setGenreFilter('all')}>{t('查看全部题材')}</button>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {(page === 1 && filteredItems.length >= 3 ? filteredItems.slice(3) : filteredItems).map((item, idx) => {
                  const offset = (page === 1 && filteredItems.length >= 3) ? 3 : 0;
                  const rankNum = Number.isFinite(item.rank) ? item.rank : ((page - 1) * 20 + idx + offset + 1);
                  const tags = Array.isArray(item.tags) ? item.tags.slice(0, 2) : [];
                  const epText = item.episode_label || (item.episode_count > 0 ? t(`全 ${item.episode_count} 集`) : '');
                  const subText = [...tags, epText].filter(Boolean).join(' · ');
                  const isOpening = openingId === item.series_id;
                  const heatVal = parseHeatNumber(item.heat, rankNum);
                  const heatPct = Math.max(18, Math.min(100, Math.round((heatVal / telemetry.maxHeat) * 100)));

                  return (
                    <div
                      key={item.series_id}
                      className="rank-row group flex items-center gap-3 sm:gap-4 p-2.5 pl-3 rounded-xl hover:bg-surface-container-high/60 transition-all duration-200 cursor-pointer"
                      role="button"
                      tabIndex={0}
                      onClick={(e) => handleQuickPlay(item, e)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleQuickPlay(item, e);
                        }
                      }}
                    >
                      <div className="w-8 text-center font-headline-sm text-headline-sm text-on-surface-variant font-bold tabular-nums shrink-0">
                        {String(rankNum).padStart(2, '0')}
                      </div>
                      <div className="w-12 h-16 rounded-lg overflow-hidden shrink-0 bg-surface-container-lowest">
                        <CoverImage
                          src={item.cover}
                          alt={item.series_title}
                          className="w-full h-full object-cover"
                          fallback={<div className="w-full h-full flex items-center justify-center text-tertiary"><Film size={18} /></div>}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-[15px] font-semibold text-on-surface truncate m-0">{item.series_title}</h4>
                        {subText && <p className="text-label-sm font-label-sm text-on-surface-variant/75 truncate mt-0.5 m-0">{subText}</p>}
                        {item.description && <p className="text-[12px] text-tertiary truncate mt-0.5 m-0">{item.description}</p>}
                      </div>
                      <div className="hidden sm:flex flex-col items-end gap-1.5 w-32 shrink-0">
                        <span className="text-label-sm font-label-sm text-on-surface font-semibold tabular-nums">{item.heat || `#${rankNum}`}</span>
                        <div className="w-full h-1.5 rounded-full bg-surface-container-highest overflow-hidden">
                          <div className="h-full rounded-full bg-gradient-to-r from-secondary-container to-primary-container" style={{ width: `${heatPct}%` }} />
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label={t('播放')}
                          disabled={isOpening}
                          onClick={(e) => handleQuickPlay(item, e)}
                          className="w-9 h-9 rounded-full bg-surface-container-high group-hover:bg-primary-container text-on-surface group-hover:text-on-primary-container flex items-center justify-center transition-all duration-200 border-0 cursor-pointer"
                        >
                          {isOpening ? <RefreshCw size={14} className="spin" /> : <Play size={15} />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => openDetail(item, e)}
                          className="px-2.5 py-1.5 rounded-full bg-surface-container-high/70 text-on-surface-variant hover:text-on-surface text-[11.5px] font-medium border border-white/10 cursor-pointer"
                        >
                          {t('选集')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!loading && items.length > 0 && (
              <div className="rankings-pagination mt-4">
                <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>{t('上一页')}</button>
                <span className="rankings-page-num">{meta.totalPages > 0 ? `${page} / ${meta.totalPages}` : t(`第 ${page} 页`)}</span>
                <button type="button" className="btn btn-outline btn-sm" disabled={!hasNextPage} onClick={() => setPage((p) => p + 1)}>{t('下一页')}</button>
              </div>
            )}
          </section>
        </div>

        {/* Right Column (4 Cols): Real-Time Heat Pulse & Genre Distribution */}
        <aside className="xl:col-span-4 flex flex-col gap-5" aria-label={t('实时遥测大盘')}>
          <section className="rounded-2xl p-5 bg-[#181818] border border-white/[0.06] shadow-xl flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-primary-container animate-pulse" />
                <h3 className="text-title-md font-title-md text-on-surface m-0">{t('实时热度脉冲')}</h3>
              </div>
              <span className="px-2 py-0.5 rounded bg-primary-container/15 text-primary text-[11px] font-bold">LIVE</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
                <span className="text-[11px] text-tertiary block">{t('榜首热度峰值')}</span>
                <strong className="text-[18px] font-bold text-primary mt-0.5 block">{telemetry.peakHeat}</strong>
              </div>
              <div className="p-3 rounded-xl bg-surface-container-lowest/80 border border-white/[0.05]">
                <span className="text-[11px] text-tertiary block">{t('平均体量 / 样本')}</span>
                <strong className="text-[18px] font-bold text-on-surface mt-0.5 block">{telemetry.avgEpisodes ? `${telemetry.avgEpisodes} 集` : '—'}</strong>
              </div>
            </div>
            <div className="flex items-end gap-2 h-28 pt-2 px-1" role="img" aria-label={t('前10名热度分布柱状图')}>
              {telemetry.bars.map((bar, idx) => (
                <div
                  key={bar.id || idx}
                  className="flex-1 rounded-t-md bg-gradient-to-t from-primary-container/25 to-primary-container transition-all duration-300 hover:brightness-125"
                  title={`#${idx + 1} ${bar.title} (${bar.heat})`}
                  style={{ height: `${Math.max(18, Math.round((bar.val / telemetry.maxHeat) * 100))}%` }}
                />
              ))}
            </div>
          </section>

          <section className="rounded-2xl p-5 bg-[#181818] border border-white/[0.06] shadow-xl flex flex-col gap-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-title-md font-title-md text-on-surface m-0">{t('高潜题材分布')}</h3>
              <span className="text-label-sm text-tertiary">{t('点击可筛选')}</span>
            </div>
            <div className="flex flex-col gap-2.5">
              {telemetry.topGenres.length > 0 ? telemetry.topGenres.map(g => (
                <button
                  key={g.name}
                  type="button"
                  className={`w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer ${genreFilter === g.name ? 'bg-primary-container/15 border-primary-container/50' : 'bg-surface-container-lowest/70 border-white/[0.04] hover:border-white/15'}`}
                  onClick={() => setGenreFilter(prev => prev === g.name ? 'all' : g.name)}
                >
                  <div className="flex items-center justify-between text-[12.5px] font-medium text-on-surface mb-1.5">
                    <span>{g.name}</span>
                    <span className="text-tertiary font-mono text-[11.5px]">{g.pct}% ({g.count})</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-surface-container-highest overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-secondary-container to-primary-container" style={{ width: `${Math.max(8, g.pct)}%` }} />
                  </div>
                </button>
              )) : (
                <p className="text-body-md text-tertiary m-0">{t('正在汇总本页题材标签…')}</p>
              )}
            </div>
          </section>
        </aside>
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

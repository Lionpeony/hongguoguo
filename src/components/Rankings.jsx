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
    <div className="rankings-page">
      <div className="rankings-ambient-glow" aria-hidden="true" />
      <div className="rankings-top-bar">
        <div className="rankings-boards" role="tablist" aria-label={t('榜单分类')}>
          {boards.map((b) => (
            <button
              key={b.slug}
              type="button"
              role="tab"
              aria-selected={board === b.slug}
              className={`rankings-board-pill ${board === b.slug ? 'active' : ''}`}
              onClick={() => switchBoard(b.slug)}
            >
              {board === b.slug && <span className="rankings-pill-dot" aria-hidden="true" />}
              <span>{t(b.label)}</span>
            </button>
          ))}
        </div>

        <div className="rankings-toolbar">
          <div className="rankings-genre-pills" role="group" aria-label={t('题材过滤')}>
            <button
              type="button"
              className={`rankings-genre-chip ${genreFilter === 'all' ? 'active' : ''}`}
              onClick={() => setGenreFilter('all')}
            >
              {t('全部题材')}
            </button>
            {telemetry.topGenres.slice(0, 3).map(g => (
              <button
                key={g.name}
                type="button"
                className={`rankings-genre-chip ${genreFilter === g.name ? 'active' : ''}`}
                onClick={() => setGenreFilter(prev => prev === g.name ? 'all' : g.name)}
              >
                {g.name}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn rankings-refresh-btn"
            disabled={loading}
            onClick={() => { setLastSyncedAt(new Date()); loadRankings(board, page, catalogChannel, true); }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>{t('刷新刻度')}</span>
          </button>
        </div>
      </div>

      <div className="rankings-live-strip">
        <div className="rankings-live-left">
          <span className="rankings-live-badge"><span className="studio-live-dot" />LIVE · {t('实时刻度')}</span>
          <span className="rankings-live-time">{t(`核验时间：${timeLabel}`)}</span>
        </div>
        <span className="rankings-source-hint">{t(`官网热播榜 · 本页 ${filteredItems.length} 部 · 点击行即可播放`)}</span>
      </div>

      {!loading && !error && filteredItems.length > 0 && (
        <ArcFocusCarousel
          items={filteredItems.slice(0, 9)}
          openingId={openingId}
          onPlay={handleQuickPlay}
          onSelectDetail={openDetail}
        />
      )}

      <div className="rankings-workspace">
        <div className="rankings-main-col">
          <div className="rankings-col-head">
            <span>RANK / POSTER</span>
            <span>HEAT TELEMETRY &amp; SYNOPSIS</span>
            <span>ENGAGEMENT &amp; ACTIONS</span>
          </div>

          {loading ? (
            <div className="rankings-list" aria-busy="true">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div className="rankings-skeleton-row" key={idx} />
              ))}
            </div>
          ) : error ? (
            <div className="rankings-empty" role="alert">
              <p>{t(error)}</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => loadRankings(board, page, catalogChannel, true)}>
                {t('重新加载')}
              </button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rankings-empty">
              <p>{t(genreFilter === 'all' ? '当前榜单暂无数据' : `当前榜单暂无「${genreFilter}」题材剧集`)}</p>
              {genreFilter !== 'all' && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setGenreFilter('all')}>
                  {t('查看全部题材')}
                </button>
              )}
            </div>
          ) : (
            <div className="rankings-list">
              {filteredItems.map((item, idx) => {
                const rankNum = Number.isFinite(item.rank) ? item.rank : ((page - 1) * 20 + idx + 1);
                const rankClass = rankNum <= 3 ? `rank-${rankNum}` : '';
                const tags = Array.isArray(item.tags) ? item.tags.slice(0, 3) : [];
                const castNames = Array.isArray(item.cast) ? item.cast.map((c) => c?.name).filter(Boolean).slice(0, 2) : [];
                const epText = item.episode_label || (item.episode_count > 0 ? t(`EP.${item.episode_count}`) : '');
                const metaParts = [epText, ...tags, ...castNames].filter(Boolean);
                const likeText = formatCompactCount(item.like_count);
                const favText = formatCompactCount(item.favorite_count);
                const ratingText = Number.isFinite(Number(item.rating)) && Number(item.rating) > 0
                  ? `${Number(item.rating).toFixed(1)}分`
                  : '';
                const isOpening = openingId === item.series_id;
                const heatVal = parseHeatNumber(item.heat, rankNum);
                const heatRatio = Math.max(0.2, Math.min(1, heatVal / telemetry.maxHeat));
                const activeBars = Math.max(1, Math.round(heatRatio * 5));

                return (
                  <div
                    key={item.series_id}
                    className={`ranking-row${rankNum === 1 ? ' is-top-1' : ''}`}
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
                    <div className="ranking-rank-col">
                      <div className={`ranking-rank ${rankClass}`}>{String(rankNum).padStart(2, '0')}</div>
                      <span className={`ranking-trend-tag${rankNum <= 3 ? ' is-hot' : ''}`}>
                        {rankNum === 1 ? 'TOP PICK' : rankNum <= 3 ? 'HOT' : `#${rankNum}`}
                      </span>
                    </div>

                    <div className="ranking-cover-wrap">
                      <CoverImage
                        src={item.cover}
                        alt={item.series_title}
                        fallback={<Film size={24} />}
                      />
                    </div>

                    <div className="ranking-info">
                      <div className="ranking-title-line">
                        <h3>{item.series_title}</h3>
                        {metaParts.length > 0 && (
                          <span className="ranking-meta-badge">{metaParts.slice(0, 3).join(' · ')}</span>
                        )}
                      </div>

                      <div className="ranking-heat-row">
                        <span className="ranking-heat-big">{item.heat || t(`热度 #${rankNum}`)}</span>
                        <span className="ranking-heat-label">{t('实时热度刻度')}</span>
                        <span className="ranking-heat-bars" aria-hidden="true">
                          {[0, 1, 2, 3, 4].map(barIdx => (
                            <span key={barIdx} className={`ranking-heat-bar${barIdx < activeBars ? ' is-on' : ''}`} style={{ height: `${6 + barIdx * 2}px` }} />
                          ))}
                        </span>
                      </div>

                      {item.description && (
                        <p className="ranking-desc">{item.description}</p>
                      )}
                    </div>

                    <div className="ranking-right-col">
                      <div className="ranking-engagement">
                        {likeText && <span>{likeText}赞</span>}
                        {favText && <span>{favText}藏</span>}
                        {ratingText && <span className="is-rating">{ratingText}</span>}
                      </div>
                      <div className="ranking-actions">
                        <button
                          type="button"
                          className={`ranking-action-play${rankNum === 1 ? ' is-primary' : ''}`}
                          disabled={isOpening}
                          onClick={(e) => handleQuickPlay(item, e)}
                        >
                          {isOpening ? <RefreshCw size={13} className="spin" /> : <Play size={13} />}
                          <span>{t(isOpening ? '打开中…' : rankNum === 1 ? '立即播放' : '播放')}</span>
                        </button>
                        <button
                          type="button"
                          className="ranking-action-more"
                          onClick={(e) => openDetail(item, e)}
                        >
                          <span>{t('选集')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!loading && items.length > 0 && (
            <div className="rankings-pagination">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {t('上一页')}
              </button>
              <span className="rankings-page-num">
                {meta.totalPages > 0 ? `${page} / ${meta.totalPages}` : t(`第 ${page} 页`)}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={!hasNextPage}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('下一页')}
              </button>
            </div>
          )}
        </div>

        <aside className="rankings-telemetry-col" aria-label={t('实时遥测大盘')}>
          <section className="rankings-tele-card">
            <div className="rankings-tele-head">
              <h3><span className="rankings-tele-dot" />{t('短剧热播实时遥测探针')}</h3>
              <span className="rankings-tele-badge">ACTIVE CH</span>
            </div>
            <div className="rankings-tele-kpis">
              <div className="rankings-tele-kpi">
                <span className="rankings-tele-kpi-label">{t('榜首热度峰值')}</span>
                <strong className="rankings-tele-kpi-val is-red">{telemetry.peakHeat}</strong>
              </div>
              <div className="rankings-tele-kpi">
                <span className="rankings-tele-kpi-label">{t('平均体量 / 样本')}</span>
                <strong className="rankings-tele-kpi-val">{telemetry.avgEpisodes ? `${telemetry.avgEpisodes} 集` : '—'}</strong>
              </div>
            </div>
            <div className="rankings-tele-chart-label">
              <span>{t('TOP 10 热度脉冲分布')}</span>
              <span>{t(`第 ${page} 页样本`)}</span>
            </div>
            <div className="rankings-tele-bars" role="img" aria-label={t('前10名热度分布柱状图')}>
              {telemetry.bars.map((bar, idx) => (
                <div
                  key={bar.id || idx}
                  className={`rankings-tele-bar-item${idx >= 6 ? ' is-peak' : ''}`}
                  title={`#${idx + 1} ${bar.title} (${bar.heat})`}
                  style={{ height: `${Math.max(18, Math.round((bar.val / telemetry.maxHeat) * 100))}%` }}
                />
              ))}
            </div>
          </section>

          <section className="rankings-tele-card">
            <div className="rankings-tele-head">
              <h3>{t('高潜题材分布矩阵')}</h3>
              <span className="rankings-tele-sub">{t('点击可筛选')}</span>
            </div>
            <div className="rankings-genre-matrix">
              {telemetry.topGenres.length > 0 ? telemetry.topGenres.map(g => (
                <button
                  key={g.name}
                  type="button"
                  className={`rankings-genre-row${genreFilter === g.name ? ' is-active' : ''}`}
                  onClick={() => setGenreFilter(prev => prev === g.name ? 'all' : g.name)}
                >
                  <div className="rankings-genre-row-head">
                    <span>{g.name}</span>
                    <span>{g.pct}% ({g.count})</span>
                  </div>
                  <div className="rankings-genre-track">
                    <div className="rankings-genre-fill" style={{ width: `${Math.max(8, g.pct)}%` }} />
                  </div>
                </button>
              )) : (
                <p className="rankings-tele-empty">{t('正在汇总本页题材标签…')}</p>
              )}
            </div>
          </section>

          <section className="rankings-tele-card">
            <div className="rankings-tele-head">
              <h3>{t('榜单采集节点状态')}</h3>
              <span className="rankings-tele-ok">ALL NORMAL</span>
            </div>
            <div className="rankings-node-grid">
              <div className="rankings-node-box">
                <span>{t('当前榜单')}</span>
                <strong>{t(boards.find(b => b.slug === board)?.label || board)}</strong>
              </div>
              <div className="rankings-node-box">
                <span>{t('简介补全')}</span>
                <strong>{telemetry.enrichedCount} / {items.length}</strong>
              </div>
              <div className="rankings-node-box">
                <span>{t('数据源')}</span>
                <strong>{t('官网热播直连')}</strong>
              </div>
              <div className="rankings-node-box">
                <span>{t('列表页码')}</span>
                <strong>P.{page}</strong>
              </div>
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

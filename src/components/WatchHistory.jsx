import { t, useLanguage, getLanguage } from '../i18n';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, RefreshCw, Clock, X, Trash2, Search, Check, Filter } from './icons';
import CoverImage from './CoverImage';
import './WatchHistory.css';
import './studio-pages.css';
import { groupHistory } from './historyGroups.mjs';
import { readLocalLibrary } from '../localLibrary';
import { normalizeCover } from './coverUrl.mjs';
import FollowHubHeader from './follow/FollowHubHeader';

const PREFERENCES_KEY = 'hongguo:watch-history-preferences';
const COVER_CACHE_KEY = 'hongguo:history-cover-cache';
const COVER_CACHE_TTL = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SCOPE_OPTIONS = [
  { id: 'all', label: '全部记录' },
  { id: 'latest', label: '仅最高季' },
  { id: 'unfinished', label: '仅未看完' },
  { id: 'skip-completed-low', label: '排除已看完低季' },
];
const FILTER_OPTIONS = [
  ['all', '全部'],
  ['updated', '有更新'],
  ['completed', '已完结'],
];
const memoryCoverCache = new Map();

const rowHasUpdates = row => row?.hasUpdates === true
  || (row?.unreadEpisodes || 0) > 0
  || (Array.isArray(row?.unreadSequelIds) && row.unreadSequelIds.length > 0);

const clockText = seconds => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

function readCoverCache() {
  const result = {};
  const now = Date.now();
  for (const [k, v] of memoryCoverCache.entries()) {
    if (v && v.url && now - v.ts < COVER_CACHE_TTL) result[k] = v.url;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(COVER_CACHE_KEY) || '{}');
    if (saved && typeof saved === 'object') {
      for (const [k, v] of Object.entries(saved)) {
        if (v?.url && now - (v.ts || 0) < COVER_CACHE_TTL && !result[k]) {
          result[k] = v.url;
          memoryCoverCache.set(k, v);
        }
      }
    }
  } catch {}
  return result;
}

function writeCoverCache(entries) {
  const now = Date.now();
  for (const [sid, url] of Object.entries(entries)) {
    if (sid && url) memoryCoverCache.set(sid, { url, ts: now });
  }
  try {
    const out = {};
    for (const [k, v] of memoryCoverCache.entries()) {
      if (v?.url && now - (v.ts || 0) < COVER_CACHE_TTL) out[k] = v;
    }
    localStorage.setItem(COVER_CACHE_KEY, JSON.stringify(out));
  } catch {}
}

export default function WatchHistory({
  active = true,
  hasActivePlayer = false,
  onOpenPlayer,
  onNavigate,
  liveQuery = '',
  onClearLiveQuery,
  followTab = '',
  onFollowTabChange,
}) {
  useLanguage();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState('');
  const [removing, setRemoving] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [expanded] = useState({});
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const searchInputRef = useRef(null);
  const [viewMode, setViewMode] = useState('following');
  useEffect(() => {
    if (followTab === 'following' || followTab === 'history') setViewMode(followTab);
  }, [followTab]);
  const [fallbackCovers, setFallbackCovers] = useState(() => readCoverCache());
  const [failedCovers, setFailedCovers] = useState({});
  const fetchedCoverIds = useRef(new Set());
  const [decisions] = useState(() => {
    try { const value = JSON.parse(localStorage.getItem('hongguo:history-groups')); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
  });
  const [filter, setFilter] = useState('all');
  const [preferences, setPreferences] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(PREFERENCES_KEY));
      return {
        scope: ['all', 'latest', 'unfinished', 'skip-completed-low'].includes(saved?.scope) ? saved.scope : 'all',
        hideLowSeasons: saved?.hideLowSeasons === true,
      };
    } catch { return { scope: 'all', hideLowSeasons: false }; }
  });
  const { scope, hideLowSeasons } = preferences;
  const [progress, setProgress] = useState(null);
  const request = useRef(0);
  const openingRef = useRef(false);
  const openingRequest = useRef(0);
  const memo = (fn, deps) => (typeof useMemo === 'function' ? useMemo(fn, deps) : fn());
  const groups = memo(() => groupHistory(rows, decisions), [rows, decisions]);
  const groupById = memo(() => new Map(groups.flatMap(items => items.map(row => [row.series_id, items]))), [groups]);
  const listedGroups = memo(
    () => groups.map(items => {
      let filtered = items;
      if (scope === 'latest' && !expanded[items[0].series_id]) {
        filtered = items.slice(0, 1);
      } else if (scope === 'unfinished') {
        filtered = items.filter(row => row.completed !== true);
      } else if (scope === 'skip-completed-low') {
        filtered = items.filter((row, idx) => idx === 0 || row.completed !== true);
      }
      if (hideLowSeasons && !expanded[items[0].series_id]) {
        filtered = filtered.slice(0, 1);
      }
      return filtered;
    }).filter(items => items.length > 0),
    [groups, scope, hideLowSeasons, expanded],
  );
  const listedRows = memo(() => listedGroups.flat(), [listedGroups]);
  const watchingRows = memo(() => listedRows.filter(row => row.completed !== true), [listedRows]);
  const completedCount = memo(() => rows.filter(row => row.completed === true).length, [rows]);

  const combinedQuery = (historyQuery || liveQuery || '').trim().toLowerCase();
  const searchedFollowing = combinedQuery
    ? watchingRows.filter(row => String(row.series_title || '').toLowerCase().includes(combinedQuery))
    : watchingRows;
  const visibleRows = searchedFollowing.filter(row => {
    if (filter === 'all') return true;
    if (filter === 'updated') return rowHasUpdates(row);
    return row.completed === true;
  });
  const historyRows = combinedQuery
    ? rows.filter(row => String(row.series_title || '').toLowerCase().includes(combinedQuery))
    : rows;
  const displayedRows = viewMode === 'history' ? historyRows : visibleRows;

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const todayCutoff = dayStart.getTime();
  const yesterdayCutoff = todayCutoff - DAY_MS;
  const historyGroups = [
    { key: 'today', label: '今天', dot: 'bg-primary-container', items: historyRows.filter(row => (row.updatedAt || 0) >= todayCutoff) },
    { key: 'yesterday', label: '昨天', dot: 'bg-white/30', items: historyRows.filter(row => (row.updatedAt || 0) >= yesterdayCutoff && (row.updatedAt || 0) < todayCutoff) },
    { key: 'earlier', label: '更早', dot: 'bg-white/15', items: historyRows.filter(row => (row.updatedAt || 0) < yesterdayCutoff) },
  ].filter(group => group.items.length > 0);
  const todayRows = listedRows.filter(row => (row.updatedAt || 0) >= todayCutoff);
  const quickUpdates = listedRows.filter(rowHasUpdates).slice(0, 3);
  const followingCount = listedRows.length - completedCount;
  const todayUpdateCount = todayRows.filter(rowHasUpdates).length;

  const savePreferences = next => {
    setPreferences(next);
    try { window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next)); }
    catch { setStatus('本次选择已生效，但未能保存；重启后可能恢复默认。'); }
  };

  const load = async () => {
    const version = ++request.current;
    try {
      const result = await window.electronAPI.getWatchHistory();
      if (version !== request.current) return;
      if (!result?.success) throw new Error(result?.error || '观看记录加载失败');
      setRows(result.results || []);
      setError('');
    } catch (failure) {
      if (version === request.current) setError(failure.message || '观看记录加载失败，请重试');
    } finally { if (version === request.current) setLoading(false); }
  };

  useLayoutEffect(() => {
    setOpening(''); openingRef.current = false;
    return () => { openingRequest.current++; openingRef.current = false; };
  }, [active]);
  useEffect(() => {
    if (active) load();
    return () => { request.current++; };
  }, [active]);
  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const map = {};
    try {
      const lib = readLocalLibrary();
      for (const item of lib?.items || []) {
        if (item?.id && item?.cover) map[String(item.id)] = item.cover;
      }
    } catch {}
    if (typeof window !== 'undefined' && typeof window.electronAPI?.getSeriesList === 'function') {
      window.electronAPI.getSeriesList().then(items => {
        if (cancelled || !Array.isArray(items)) return;
        for (const item of items) {
          if (item?.series_id && item?.cover) map[String(item.series_id)] = item.cover;
        }
        if (Object.keys(map).length) setFallbackCovers(prev => ({ ...map, ...prev }));
      }).catch(() => {
        if (!cancelled && Object.keys(map).length) setFallbackCovers(prev => ({ ...map, ...prev }));
      });
    } else if (Object.keys(map).length) {
      setFallbackCovers(prev => ({ ...map, ...prev }));
    }
    return () => { cancelled = true; };
  }, [active]);
  useEffect(() => window.electronAPI.onWatchHistoryUpdated?.(() => { if (active) load(); }), [active]);
  useEffect(() => {
    if (!active || !listedRows.length) return undefined;
    if (typeof window === 'undefined' || typeof window.electronAPI?.getPublicDetails !== 'function') return undefined;
    const queue = listedRows
      .map(row => String(row.series_id))
      .filter(sid => !fallbackCovers[sid] && !fetchedCoverIds.current.has(sid))
      .slice(0, 24);
    if (!queue.length) return undefined;
    let cancelled = false;
    let cursor = 0;
    const updates = {};
    const flushUpdates = () => {
      if (cancelled || !Object.keys(updates).length) return;
      const batch = { ...updates };
      for (const k of Object.keys(batch)) delete updates[k];
      writeCoverCache(batch);
      setFallbackCovers(prev => ({ ...prev, ...batch }));
    };
    const worker = async () => {
      while (cursor < queue.length && !cancelled) {
        const sid = queue[cursor++];
        fetchedCoverIds.current.add(sid);
        try {
          const detail = await window.electronAPI.getPublicDetails(sid);
          const fresh = detail?.cover || detail?.series_cover || detail?.data?.cover || '';
          if (fresh && !cancelled) {
            updates[sid] = fresh;
            flushUpdates();
          }
        } catch {}
      }
    };
    const workers = Array.from({ length: Math.min(4, queue.length) }, () => worker());
    Promise.all(workers).then(flushUpdates);
    return () => { cancelled = true; };
  }, [active, listedRows, fallbackCovers]);
  useEffect(() => window.electronAPI.onWatchHistoryProgress?.(data => { if (active) setProgress(data); }), [active]);
  useEffect(() => {
    if (!toolsOpen || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onPointerDown = event => {
      if (toolsRef.current && !toolsRef.current.contains(event.target)) setToolsOpen(false);
    };
    const onEsc = event => { if (event.key === 'Escape') setToolsOpen(false); };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onEsc);
    };
  }, [toolsOpen]);

  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onKeyDown = event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'f') {
        event.preventDefault();
        setToolsOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select?.();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  const checkUpdates = async () => {
    setChecking(true); setStatus(''); setError(''); setProgress(null);
    try {
      const result = await window.electronAPI.refreshWatchHistory({ scope });
      if (!result?.success) throw new Error(result?.error || '检查失败，请重试');
      await load();
      setStatus(`已检查 ${result.checked} 部${result.failed ? `，${result.failed} 部未完成，可稍后重试` : ''}${result.remaining ? `；本次预算内还有 ${result.remaining} 部，点击继续检查` : ''}`);
    } catch (failure) { setError(failure.message || '检查失败，请重试'); }
    finally { setChecking(false); setProgress(null); }
  };

  const remove = async (row) => {
    setRemoving(row.series_id); setError(''); setStatus('');
    try {
      const result = await window.electronAPI.removeWatchHistory(row.series_id);
      if (!result?.success) throw new Error(result?.error || '移除失败，请重试');
      setRows(current => current.filter(item => item.series_id !== row.series_id));
      setStatus(`已移除《${row.series_title}》的观看记录，视频文件不受影响。`);
      void load();
    } catch (failure) { setError(failure.message || '移除失败，请重试'); }
    finally { setRemoving(''); }
  };

  const resume = async (row, sequel = null, overrideVidIndex = null) => {
    if (!active || openingRef.current) return;
    const version = ++openingRequest.current;
    openingRef.current = true;
    setOpening(row.series_id); setError('');
    try {
      if (sequel) {
        let result = await window.electronAPI.playSeries({ seriesId: sequel.series_id, vidIndex: 1 });
        if (!result?.success && version !== openingRequest.current) return;
        if (!result?.success && result?.code === 'SERIES_NOT_FOUND') {
          const detail = await window.electronAPI.searchResolve(sequel.series_id);
          if (version !== openingRequest.current) return;
          if (!detail?.success) throw new Error(detail?.error || '续作详情暂不可用');
          const episode = detail.data?.episodes?.find(item => !item.locked);
          if (!episode) throw new Error('续作暂时没有可播放的分集');
          result = await window.electronAPI.playSeries({ seriesId: sequel.series_id, vidIndex: episode.vid_index });
        }
        if (!result?.success) throw new Error(result?.error || '打开播放器失败');
      } else if (overrideVidIndex) {
        const result = await window.electronAPI.playSeries({ seriesId: row.series_id, vidIndex: overrideVidIndex });
        if (!result?.success) throw new Error(result?.error || '打开播放器失败');
      } else {
        const result = await window.electronAPI.playSeries({ seriesId: row.series_id, vidIndex: row.vid_index, resume: true });
        if (!result?.success) throw new Error(result?.error || '打开播放器失败');
      }
      if (sequel && row.similarSeries?.some(item => item.series_id === sequel.series_id)) return;
      const group = groupById.get(row.series_id) || [row];
      const acknowledgedRows = sequel || displayedRows.find(item => groupById.get(item.series_id) === group) === row
        ? group.filter(item => item === row || item.sequels?.some(candidate => !sequel || candidate.series_id === sequel.series_id))
        : [row];
      for (const target of acknowledgedRows) {
        const resumedOriginal = !sequel && target === row;
        const snapshot = { total: resumedOriginal ? row.total : 0, sequelIds: sequel ? [sequel.series_id] : (target.sequels || []).map(item => item.series_id) };
        const acknowledged = await window.electronAPI.acknowledgeWatchUpdates(target.series_id, snapshot);
        if (!acknowledged?.success) throw new Error(acknowledged?.error || '更新标记保存失败');
        if (version === openingRequest.current) setRows(current => current.map(item => {
          if (item.series_id !== target.series_id) return item;
          const unreadEpisodes = resumedOriginal ? 0 : item.unreadEpisodes || 0;
          const unreadSequelIds = (item.unreadSequelIds || []).filter(id => !snapshot.sequelIds.includes(id));
          return { ...item, hasUpdates: unreadEpisodes > 0 || unreadSequelIds.length > 0, unreadEpisodes, unreadSequelIds };
        }));
      }
    } catch (failure) { if (version === openingRequest.current) setError(failure.message || '打开失败，请重试'); }
    finally { if (version === openingRequest.current) { setOpening(''); openingRef.current = false; } }
  };

  const ensureFallbackCover = async (seriesId) => {
    const sid = String(seriesId || '');
    if (!sid || fetchedCoverIds.current.has(sid) || typeof window === 'undefined' || typeof window.electronAPI?.getPublicDetails !== 'function') return;
    fetchedCoverIds.current.add(sid);
    try {
      const detail = await window.electronAPI.getPublicDetails(sid);
      const fresh = detail?.cover || detail?.series_cover || detail?.data?.cover || '';
      if (fresh) {
        writeCoverCache({ [sid]: fresh });
        setFallbackCovers(prev => ({ ...prev, [sid]: fresh }));
      }
    } catch {}
  };

  const coverState = (row) => {
    const sid = String(row.series_id);
    const candidateCovers = [fallbackCovers[sid], row.cover].map(u => normalizeCover(u)).filter(Boolean);
    const activeCover = candidateCovers.find(url => !failedCovers[url]) || '';
    const onCoverError = () => {
      if (activeCover) setFailedCovers(prev => ({ ...prev, [activeCover]: true }));
      void ensureFallbackCover(sid);
    };
    return { sid, activeCover, onCoverError };
  };

  const progressOf = (row) => Math.min(100, Math.max(2, Math.round(((row.vid_index || 1) / Math.max(row.total || 1, 1)) * 100)));

  const watchedAtLabel = (timestamp) => {
    const date = new Date(timestamp || Date.now());
    const time = date.toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit' });
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    if (day.getTime() >= todayCutoff) return `${t('今天')} ${time}`;
    if (day.getTime() >= yesterdayCutoff) return `${t('昨天')} ${time}`;
    return `${date.toLocaleDateString(getLanguage(), { month: 'numeric', day: 'numeric' })} ${time}`;
  };

  const renderResumeDeckCard = (row, idx) => {
    const { activeCover, onCoverError } = coverState(row);
    const progressPct = progressOf(row);
    const isRemoving = removing === row.series_id;
    const isOpening = opening === row.series_id;
    const hasUpdate = rowHasUpdates(row);
    const isFirst = idx === 0;
    const go = () => { if (active && !opening && !removing) resume(row); };

    return (
      <article
        key={row.series_id}
        onClick={go}
        className={`drama-card group flex items-center justify-between gap-3.5 rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] ${
          isFirst ? 'ring-1 ring-[var(--cinema-accent)]/70' : ''
        } hover:bg-white/[0.07] hover:border-white/20 transition-all duration-200 p-2.5 cursor-pointer ${
          isRemoving ? 'opacity-0 scale-95' : ''
        }`}
      >
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          <div className="relative w-14 aspect-[3/4] rounded-xl overflow-hidden shrink-0 bg-black/40 border border-white/10">
            <CoverImage
              src={activeCover}
              alt={row.series_title}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Play size={18} /></span>}
              onExhausted={onCoverError}
            />
            {hasUpdate && <span className="w-2 h-2 rounded-full bg-[var(--cinema-accent)] absolute top-1.5 left-1.5 ring-2 ring-black/60" />}
          </div>
          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2 min-w-0">
              <h3 title={row.series_title} className="text-title-md font-title-md text-white leading-snug line-clamp-2 flex-1 min-w-0">{row.series_title}</h3>
              {row.completed ? (
                <span className="shrink-0 mt-0.5 px-2 py-0.5 rounded-full bg-white/[0.08] text-white/70 text-[10px] font-label-sm">{t('已完结')}</span>
              ) : hasUpdate ? (
                <span className="shrink-0 mt-0.5 px-2 py-0.5 rounded-full bg-[var(--cinema-accent)]/15 text-[var(--cinema-accent-text)] text-[10px] font-label-sm tabular-nums">
                  {row.unreadEpisodes > 0 ? t(`新增 ${row.unreadEpisodes} 集`) : t(`更新至 ${row.total || row.vid_index} 集`)}
                </span>
              ) : row.total > 0 ? (
                <span className="shrink-0 mt-0.5 px-2 py-0.5 rounded-full bg-white/[0.06] text-white/60 text-[10px] font-label-sm tabular-nums">
                  {t(`共 ${row.total} 集`)}
                </span>
              ) : null}
            </div>
            <p className="text-label-sm font-label-sm text-white/55 tabular-nums truncate">
              {t(`第 ${String(row.vid_index || 1).padStart(2, '0')} 集`)} · {t(`已看 ${progressPct}%`)}{row.currentTime > 0 ? ` · ${clockText(row.currentTime)}` : ''}
            </p>
            <div className="w-full flex items-center gap-2.5">
              <div className="flex-1 h-[3px] bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-[var(--cinema-accent)] rounded-full" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="text-[11px] font-label-sm text-white/45 tabular-nums shrink-0">{progressPct}%</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 pr-1">
          <button
            type="button"
            className="btn-remove-card opacity-0 group-hover:opacity-100 w-8 h-8 rounded-full bg-white/[0.06] text-white/60 hover:text-white hover:bg-[var(--cinema-accent)] flex items-center justify-center transition-all cursor-pointer"
            title={t('移出观看中')}
            aria-label={t(`移出 ${row.series_title}`)}
            disabled={!!removing || !!opening}
            onClick={e => { e.stopPropagation(); remove(row); }}
          >
            <X size={15} />
          </button>
          <button
            type="button"
            className={`btn-play-card w-9 h-9 rounded-full flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer ${
              isFirst
                ? 'bg-white text-[#0B0D11] hover:bg-[var(--cinema-accent)] hover:text-white'
                : 'bg-white/[0.1] text-white hover:bg-[var(--cinema-accent)]'
            }`}
            title={t('继续播放')}
            aria-label={t(`继续观看 ${row.series_title}`)}
            disabled={!active || !!opening || !!removing}
            onClick={e => { e.stopPropagation(); go(); }}
          >
            {isOpening ? <RefreshCw size={16} className="spin" /> : <Play size={18} style={{ fill: 'currentColor' }} />}
          </button>
        </div>
      </article>
    );
  };

  const renderTimelineRow = (row) => {
    const { activeCover, onCoverError } = coverState(row);
    const group = groupById.get(row.series_id) || [row];
    const progressPct = progressOf(row);
    const isOpening = opening === row.series_id;
    const hasUpdate = rowHasUpdates(row);
    const go = () => { if (active && !opening && !removing) resume(row); };
    return (
      <div key={row.series_id} className="flex flex-col gap-1">
        <div className="wh-history-row group flex items-center justify-between gap-4 rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] hover:bg-white/[0.07] hover:border-white/15 transition-all px-3 py-2.5">
          <div className="flex items-center min-w-0 flex-1 gap-3">
            <div className="relative w-32 aspect-video rounded-xl overflow-hidden shrink-0 border border-white/[0.06] cursor-pointer" onClick={go}>
              <CoverImage
                src={activeCover}
                alt={row.series_title}
                className="w-full h-full object-cover"
                fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Play size={18} /></span>}
                onExhausted={onCoverError}
              />
              <div className="absolute bottom-0 inset-x-0 h-[2px] bg-white/15"><div className="h-full bg-[var(--cinema-accent)]" style={{ width: `${progressPct}%` }} /></div>
            </div>
            <div className="flex flex-col min-w-0">
              <h3 title={row.series_title} className="text-title-md font-title-md text-white leading-snug flex items-start gap-1.5 min-w-0">
                {hasUpdate && <span className="w-1.5 h-1.5 rounded-full bg-[var(--cinema-accent)] shrink-0 mt-1.5" aria-hidden="true" />}
                <span className="line-clamp-2 min-w-0">{row.series_title}</span>
              </h3>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1 text-label-sm font-label-sm text-white/55 tabular-nums">
                <span>{t(`第 ${String(row.vid_index || 1).padStart(2, '0')} 集`)} · {clockText(row.currentTime)}</span>
                <span className="w-1 h-1 rounded-full bg-white/20" />
                <span>{watchedAtLabel(row.updatedAt)}</span>
                {group.length > 1 && <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-white/55">{t(`系列 ${group.length} 部`)}</span>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="btn-resume-history px-4 py-1.5 rounded-full bg-white text-[#131313] text-label-sm font-label-sm font-bold flex items-center gap-1 hover:bg-white/90 transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
              onClick={go}
              disabled={!active || !!opening || !!removing}
            >{isOpening ? <RefreshCw size={15} className="spin" /> : <Play size={15} style={{ fill: 'currentColor' }} />}<span>{t(isOpening ? '打开中…' : '继续观看')}</span></button>
            <button
              type="button"
              className="btn-delete-history w-8 h-8 rounded-full bg-white/[0.06] text-white/60 hover:text-white hover:bg-[var(--cinema-accent)] flex items-center justify-center transition-colors disabled:opacity-50 cursor-pointer"
              title={t('移除')}
              aria-label={t(`移除 ${row.series_title}`)}
              disabled={!!removing || !!opening}
              onClick={() => remove(row)}
            ><Trash2 size={15} /></button>
          </div>
        </div>
        {row.lastEpisodeCheckError && <p className="text-label-sm font-label-sm text-error pl-2">{t('分集更新检查未完成：')}{t(row.lastEpisodeCheckError)}</p>}
      </div>
    );
  };

  const heroRow = listedRows[0] || null;
  const heroCoverState = heroRow ? coverState(heroRow) : null;
  const heroCover = heroCoverState?.activeCover || '';
  const heroPct = heroRow ? progressOf(heroRow) : 0;
  const heroEp = heroRow?.vid_index || 1;
  const heroTotal = heroRow?.total || heroEp;
  const hasNextEp = Boolean(heroRow && heroTotal > heroEp);
  const remainingEps = Math.max(0, heroTotal - heroEp);

  const emptyTitle = combinedQuery
    ? '没有找到匹配的短剧'
    : filter === 'completed'
      ? '还没有已完结的短剧'
      : filter === 'updated'
        ? '暂无更新提醒'
        : hideLowSeasons
          ? '最高季里没有未看完的短剧'
          : '还没有观看记录';

  return (
    <section className="stitch-page wh-page relative w-full max-w-7xl mx-auto px-4 md:px-6 lg:px-7 pt-2 pb-5 flex flex-col gap-4" aria-labelledby="history-title">
      {onFollowTabChange && (
        <FollowHubHeader
          active={followTab === 'history' ? 'history' : 'following'}
          onSelect={onFollowTabChange}
          subtitle={t('接着上次的进度继续看，或翻看完整的观看记录。')}
        />
      )}
      {/* 0. Hero Focus Section: 继续观看焦点横幅 + 剧集更新动态 */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 relative rounded-2xl overflow-hidden bg-white/[0.03] backdrop-blur-xl border border-white/[0.07] flex items-stretch group shadow-[0_20px_50px_rgba(0,0,0,0.55)] p-4 min-h-[192px]">
          {heroCover && (
            <img
              src={heroCover}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-125 blur-[64px] opacity-25 transition-all duration-500"
            />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0e0e0e]/92 via-[#0e0e0e]/65 to-[#0e0e0e]/85" />
          <div className="relative z-10 flex flex-col sm:flex-row items-stretch gap-4 w-full">
            {heroRow && (
              <div className="w-24 sm:w-28 aspect-[2/3] rounded-xl overflow-hidden shrink-0 shadow-2xl relative group/poster">
                <CoverImage
                  src={heroCover}
                  alt={heroRow.series_title}
                  className="w-full h-full object-cover group-hover/poster:scale-105 transition-transform duration-500"
                  fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Play size={24} /></span>}
                  onExhausted={heroCoverState.onCoverError}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" aria-hidden="true" />
              </div>
            )}
            <div className="flex-1 flex flex-col justify-center gap-2 min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="inline-flex items-center gap-2 px-3 py-0.5 rounded-full bg-white/10 self-start whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--cinema-accent)] animate-pulse" />
                  <span className="text-label-sm font-label-sm text-white/95">{t(heroRow ? '继续观看' : '开始观看')}</span>
                </div>
                {heroRow && (
                  <span className="text-label-sm font-label-sm text-white/55 tabular-nums">
                    {t('上次观看')} · {watchedAtLabel(heroRow.updatedAt)}
                  </span>
                )}
              </div>
              {heroRow ? (
                <>
                  <div className="min-w-0">
                    <h1 id="history-title" title={heroRow.series_title} className="text-headline-lg font-headline-lg text-white tracking-tight leading-tight line-clamp-2">{heroRow.series_title}</h1>
                    <p className="text-body-md font-body-md text-white/70 mt-0.5 tabular-nums">
                      {t(`第 ${heroEp} 集`)} · {t(`已看 ${heroPct}%`)}{heroRow.currentTime > 0 ? ` · ${clockText(heroRow.currentTime)}` : ''}
                    </p>
                  </div>
                  <div className="w-full max-w-sm flex items-center gap-3 my-0.5">
                    <div className="flex-1 h-[3px] bg-white/15 rounded-full overflow-hidden">
                      <div className="h-full bg-[var(--cinema-accent)] rounded-full transition-all duration-300" style={{ width: `${heroPct}%` }} />
                    </div>
                    <span className="text-[11px] font-label-sm text-white/55 tabular-nums shrink-0">{heroPct}%</span>
                  </div>
                  <div className="pt-0.5 flex items-center gap-2.5 flex-wrap">
                    <button
                      className="px-5 py-1.5 rounded-full bg-white text-[#0B0D11] font-label-md text-label-md font-bold inline-flex items-center gap-1.5 hover:bg-[var(--cinema-accent)] hover:text-white transition-all duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 disabled:opacity-50 cursor-pointer"
                      id="hero-play-btn"
                      type="button"
                      disabled={!active || !!opening || !!removing}
                      onClick={() => { if (active && !opening && !removing) resume(heroRow); }}
                    >
                      {opening === heroRow.series_id ? <RefreshCw size={18} className="spin" /> : <Play size={18} style={{ fill: 'currentColor' }} />}
                      <span>{t(opening === heroRow.series_id ? '打开中…' : '继续播放')}</span>
                    </button>
                    {hasNextEp && (
                      <button
                        type="button"
                        disabled={!active || !!opening || !!removing}
                        onClick={() => { if (active && !opening && !removing) resume(heroRow, null, heroEp + 1); }}
                        className="px-4 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-label-md font-label-md text-white/90 inline-flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                      >
                        <span className="tabular-nums">{t(`下一集 EP.${String(heroEp + 1).padStart(2, '0')}`)}</span>
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-3">
                  <div>
                    <h1 id="history-title" className="text-headline-lg font-headline-lg text-white tracking-tight">{t('还没有观看记录')}</h1>
                    <p className="text-body-md font-body-md text-white/65 mt-1">{t('真正开始播放后，短剧和进度会出现在这里。')}</p>
                  </div>
                  <div className="pt-1">
                    <button
                      className="px-5 py-1.5 rounded-full bg-white text-[#131313] font-label-md text-label-md font-bold inline-flex items-center gap-1.5 hover:bg-[var(--cinema-accent)] hover:text-white transition-all duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 cursor-pointer"
                      type="button"
                      onClick={() => onNavigate?.('browse')}
                    >
                      <Play size={18} style={{ fill: 'currentColor' }} />
                      <span>{t('去发现短剧')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            {heroRow && (
              <div className="hidden md:flex flex-col justify-between gap-2 pl-5 border-l border-white/[0.06] w-[200px] shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-label-sm font-label-sm text-white/55">{t('接下来看')}</span>
                  <span className="text-[11px] font-label-sm text-[var(--cinema-accent-text)] tabular-nums">
                    {heroRow.completed ? t('已完结') : t(`更新至 ${heroTotal} 集`)}
                  </span>
                </div>
                <div className="flex flex-col gap-1 py-1">
                  <span className="text-[11px] font-label-sm text-white/50 tabular-nums">
                    {hasNextEp ? t(`第 ${heroEp + 1} 集`) : t(`第 ${heroEp} 集`)}
                  </span>
                  <p className="text-title-md font-title-md text-white/95 leading-snug line-clamp-2">
                    {heroRow.sequels?.[0]?.series_title
                      ? t(`续作：《${heroRow.sequels[0].series_title}》`)
                      : hasNextEp
                        ? t(`点击左侧「下一集」即可连播第 ${heroEp + 1} 集`)
                        : t('当前已追至最新一集')}
                  </p>
                </div>
                <div className="flex items-center justify-between text-[11px] font-label-sm text-white/50 tabular-nums">
                  <span>{t(`已看 ${heroEp} / ${heroTotal} 集`)}</span>
                  <span className="text-white/75">{remainingEps > 0 ? t(`还剩 ${remainingEps} 集`) : t('已追平')}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-4 rounded-2xl bg-white/[0.03] backdrop-blur-xl border border-white/[0.07] flex flex-col justify-between shadow-[0_20px_50px_rgba(0,0,0,0.35)] p-4 gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-title-md font-title-md text-white shrink-0">{t('剧集更新动态')}</span>
            <span className="text-[11px] font-label-sm text-white/45 truncate">{t('正在观看的剧集更新状态')}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-white/[0.04] flex items-baseline justify-between px-3 py-1.5">
              <span className="text-label-sm font-label-sm text-white/55">{t('今日新增')}</span>
              <span className="text-headline-md font-headline-md text-white font-bold tabular-nums">{todayUpdateCount} <span className="text-body-md font-normal text-white/55">{t('部')}</span></span>
            </div>
            <div className="rounded-xl bg-white/[0.04] flex items-baseline justify-between px-3 py-1.5">
              <span className="text-label-sm font-label-sm text-white/55">{t('观看中')}</span>
              <span className="text-headline-md font-headline-md text-white font-bold tabular-nums">{followingCount} <span className="text-body-md font-normal text-white/55">{t('部')}</span></span>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            {quickUpdates.length ? quickUpdates.map(item => {
              const { activeCover, onCoverError } = coverState(item);
              return (
                <button
                  key={item.series_id}
                  className="quick-update-item w-full flex items-center justify-between gap-2.5 px-2 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] transition-all group text-left cursor-pointer"
                  type="button"
                  disabled={!active || !!opening || !!removing}
                  onClick={() => { if (active && !opening && !removing) resume(item); }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg overflow-hidden shrink-0 border border-white/10 bg-black/40">
                      <CoverImage
                        src={activeCover}
                        alt={item.series_title}
                        className="w-full h-full object-cover"
                        fallback={<span className="w-full h-full flex items-center justify-center text-white/35"><Play size={12} /></span>}
                        onExhausted={onCoverError}
                      />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="text-body-md font-body-md text-white/90 truncate leading-tight">{item.series_title}</span>
                      <span className="text-[11px] font-label-sm text-[var(--cinema-accent-text)] tabular-nums leading-tight mt-0.5">
                        {item.unreadEpisodes > 0 ? t(`新增 ${item.unreadEpisodes} 集`) : t(`更新至 ${item.total || item.vid_index} 集`)}
                      </span>
                    </div>
                  </div>
                  <span className="w-7 h-7 rounded-full bg-white/[0.07] group-hover:bg-[var(--cinema-accent)] text-white/75 group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                    <Play size={13} style={{ fill: 'currentColor' }} />
                  </span>
                </button>
              );
            }) : (
              <div className="flex items-center justify-between px-2 py-2.5 rounded-xl bg-white/[0.02] text-white/45 text-xs">
                <span>{t('暂无新的更新提醒')}</span>
                <button
                  type="button"
                  onClick={checkUpdates}
                  disabled={checking || loading || !rows.length}
                  className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-white/15 text-white/80 text-[11px] transition-colors cursor-pointer disabled:opacity-40"
                >
                  {t(checking ? '检查中…' : '检查更新')}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 1. Top Control Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {!onFollowTabChange && (
        <div className="inline-flex items-center p-1 rounded-full bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] self-start" role="tablist" aria-label={t('追剧与历史视图')}>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'following'}
            className={`px-5 py-1.5 rounded-full text-label-md font-label-md border transition-all duration-200 whitespace-nowrap tabular-nums cursor-pointer ${viewMode === 'following' ? 'bg-white/[0.12] text-white border-white/10' : 'text-white/55 hover:text-white border-transparent'}`}
            onClick={() => setViewMode('following')}
          >
            {t('追剧中')} ({watchingRows.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'history'}
            className={`px-5 py-1.5 rounded-full text-label-md font-label-md border transition-all duration-200 whitespace-nowrap tabular-nums cursor-pointer ${viewMode === 'history' ? 'bg-white/[0.12] text-white border-white/10' : 'text-white/55 hover:text-white border-transparent'}`}
            onClick={() => setViewMode('history')}
          >
            {t('观看历史')} ({historyRows.length})
          </button>
        </div>
        )}

        <div className="flex items-center flex-wrap gap-2.5">
          {!onFollowTabChange && (
          <button
            type="button"
            onClick={() => onNavigate?.('calendar')}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-full text-label-sm font-label-sm bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] text-white/75 hover:text-white hover:border-white/15 transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Clock size={15} />
            <span>{t('收藏与预约')}</span>
          </button>
          )}
          {viewMode === 'following' && (
            <div className="flex items-center gap-1 bg-white/[0.04] backdrop-blur-xl p-1 rounded-full border border-white/[0.06]" id="filter-group" role="group" aria-label={t('筛选观看中')}>
              {FILTER_OPTIONS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  className={`filter-pill px-3.5 py-1 rounded-full text-label-sm font-label-sm transition-all whitespace-nowrap shrink-0 cursor-pointer ${filter === value ? 'bg-white/10 text-white' : 'text-white/55 hover:text-white'}`}
                  onClick={() => setFilter(value)}
                >{t(label)}</button>
              ))}
            </div>
          )}
          <div className="relative" ref={toolsRef}>
            <button
              type="button"
              className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-label-sm font-label-sm bg-white/[0.04] backdrop-blur-xl border transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer ${toolsOpen ? 'text-white border-white/20' : 'text-white/75 hover:text-white border-white/[0.06] hover:border-white/15'}`}
              aria-haspopup="dialog"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen(value => !value)}
            >
              <Filter size={15} />
              <span>{t('管理')}</span>
            </button>
            {toolsOpen && (
              <div className="wh-tools-panel absolute right-0 top-full mt-2 w-[320px] rounded-2xl bg-[#171616]/95 backdrop-blur-2xl border border-white/10 shadow-[0_24px_64px_rgba(0,0,0,0.8)] p-4 z-50 flex flex-col gap-4" role="dialog" aria-label={t('管理观看记录')}>
                <div className="flex flex-col gap-2">
                  <span className="text-label-sm font-label-sm text-white/45">{t('在记录中筛选')}</span>
                  <div className="relative flex items-center">
                    <Search size={15} className="absolute left-3 text-white/40 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={historyQuery}
                      onChange={e => setHistoryQuery(e.target.value)}
                      placeholder={t('搜索剧名…')}
                      aria-label={t('检索观看记录')}
                      className="w-full bg-white/[0.05] text-white placeholder:text-white/40 font-body-md text-body-md pl-9 pr-3 py-2 rounded-xl border border-white/[0.08] focus:border-white/25 focus:bg-white/[0.07] focus:outline-none transition-all"
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1" role="listbox" aria-label={t('筛选与检测范围')}>
                  <span className="text-label-sm font-label-sm text-white/45 mb-1">{t('筛选与检测范围')}</span>
                  {SCOPE_OPTIONS.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={scope === opt.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-label-md font-label-md transition-colors cursor-pointer ${scope === opt.id ? 'bg-[var(--cinema-accent)]/15 text-[var(--cinema-accent-text)]' : 'text-white/60 hover:text-white hover:bg-white/[0.06]'}`}
                      onClick={() => savePreferences({ ...preferences, scope: opt.id })}
                    >
                      <span>{t(opt.label)}</span>
                      {scope === opt.id && <Check size={14} />}
                    </button>
                  ))}
                </div>
                <label className="flex items-center justify-between gap-3 px-1 py-1 cursor-pointer">
                  <span className="text-body-md font-body-md text-white/75">{t('折叠同剧低季')}</span>
                  <input
                    type="checkbox"
                    checked={hideLowSeasons}
                    onChange={e => savePreferences({ ...preferences, hideLowSeasons: e.target.checked })}
                    className="w-4 h-4 accent-[var(--cinema-accent)]"
                  />
                </label>
                <button
                  type="button"
                  className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[var(--cinema-accent)] text-white text-label-md font-label-md font-bold hover:bg-[var(--cinema-accent-hover)] transition-colors active:scale-95 disabled:opacity-50 cursor-pointer"
                  onClick={checkUpdates}
                  disabled={checking || loading || !rows.length}
                >
                  <RefreshCw size={15} className={checking ? 'spin' : ''} />
                  {t(checking ? '检查中…' : '检查更新')}
                </button>
                {rows.length > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(removing)}
                    onClick={async () => {
                      if (!confirmClearAll) {
                        setConfirmClearAll(true);
                        setTimeout(() => setConfirmClearAll(false), 3500);
                        return;
                      }
                      setConfirmClearAll(false);
                      setRemoving('__all__');
                      try {
                        for (const r of rows) {
                          await window.electronAPI.removeWatchHistory?.(r.series_id).catch(() => {});
                        }
                        setRows([]);
                        setToolsOpen(false);
                      } finally {
                        setRemoving('');
                      }
                    }}
                    className={`flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-label-md font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      confirmClearAll ? 'bg-red-600 text-white' : 'bg-white/[0.06] hover:bg-white/[0.12] text-white/75'
                    }`}
                  >
                    <Trash2 size={14} />
                    <span>{t(confirmClearAll ? '再次点击确认清空全部' : '清空观看记录')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-error-container/25 border border-error/30 text-error text-body-md font-body-md" role="alert">
          <span>{t(error)}</span>
          <button type="button" className="px-4 py-1.5 rounded-full bg-white/10 text-white text-label-sm font-label-sm hover:bg-white/15 transition-colors" onClick={load}>{t('重新加载')}</button>
        </div>
      )}
      {status && <p className="text-body-md font-body-md text-white/55" role="status">{t(status)}</p>}
      {checking && progress?.total > 0 && (
        <p className="text-body-md font-body-md text-white/55" role="status">
          {t('正在检查')} {(progress.checked || 0) + (progress.failed || 0) + (progress.skipped || 0)} / {progress.total}{progress.current ? `：${progress.current}` : ''}
        </p>
      )}

      {loading ? (
        <div className="py-20 text-center text-white/45">
          <Clock size={30} className="mx-auto mb-3 opacity-60" />
          <p>{t('正在读取观看记录…')}</p>
        </div>
      ) : !rows.length ? (
        <div className="py-20 text-center text-white/45">
          <Clock size={34} className="mx-auto mb-3 opacity-60" />
          <h2 className="text-headline-sm font-headline-sm text-white">{t('还没有观看记录')}</h2>
          <p className="mt-1">{t('真正开始播放后，短剧和进度会出现在这里。')}</p>
          <button className="mt-4 px-5 py-2 rounded-full bg-white text-[#131313] font-label-md font-bold cursor-pointer" type="button" onClick={() => onNavigate?.('browse')}>{t('去发现短剧')}</button>
        </div>
      ) : viewMode === 'following' ? (
        visibleRows.length ? (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-3" id="view-following">
            {visibleRows.map((row, idx) => renderResumeDeckCard(row, idx))}
          </section>
        ) : (
          <div className="py-12 text-center rounded-2xl bg-white/[0.02] border border-white/[0.06] text-white/45" role="status">
            <Clock size={30} className="mx-auto mb-2 opacity-60" />
            <h2 className="text-title-md font-title-md text-white/80">{t(emptyTitle)}</h2>
            <button
              className="mt-3 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-medium cursor-pointer"
              type="button"
              onClick={() => { setFilter('all'); setHistoryQuery(''); onClearLiveQuery?.(); }}
            >{t('查看全部')}</button>
          </div>
        )
      ) : historyGroups.length ? (
        <section className="flex flex-col gap-5" id="view-history">
          {historyGroups.map(group => (
            <div key={group.key} className="flex flex-col gap-2">
              <h2 className="text-headline-sm font-headline-sm text-white flex items-center gap-2.5">
                <span className={`w-1.5 h-4 rounded-full ${group.dot}`} />
                {t(group.label)}
              </h2>
              <div className="flex flex-col gap-2.5">
                {group.items.map(row => renderTimelineRow(row))}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <div className="py-12 text-center rounded-2xl bg-white/[0.02] border border-white/[0.06] text-white/45" role="status">
          <Clock size={30} className="mx-auto mb-2 opacity-60" />
          <h2 className="text-title-md font-title-md text-white/80">{t(emptyTitle)}</h2>
          <button
            className="mt-3 px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-medium cursor-pointer"
            type="button"
            onClick={() => { setHistoryQuery(''); onClearLiveQuery?.(); }}
          >{t('查看全部')}</button>
        </div>
      )}
    </section>
  );
}

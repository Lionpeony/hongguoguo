import { t, useLanguage, getLanguage } from '../i18n';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, RefreshCw, Clock, X, Trash2, Search, Check } from './icons';
import CoverImage from './CoverImage';
import './WatchHistory.css';
import { groupHistory } from './historyGroups.mjs';
import { readLocalLibrary } from '../localLibrary';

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

export default function WatchHistory({ active = true, hasActivePlayer = false, onOpenPlayer, onNavigate }) {
  useLanguage();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState('');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [expanded] = useState({});
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const searchInputRef = useRef(null);
  const [viewMode, setViewMode] = useState('following');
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
  const completedCount = memo(() => listedRows.filter(row => row.completed === true).length, [listedRows]);

  const normalizedQuery = historyQuery.trim().toLowerCase();
  const searchedRows = normalizedQuery
    ? listedRows.filter(row => String(row.series_title || '').toLowerCase().includes(normalizedQuery))
    : listedRows;
  const visibleRows = searchedRows.filter(row => {
    if (filter === 'all') return true;
    if (filter === 'updated') return rowHasUpdates(row);
    return row.completed === true;
  });
  const historyRows = searchedRows;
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
  const quickUpdates = listedRows.filter(rowHasUpdates).slice(0, 2);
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

  const resume = async (row, sequel = null) => {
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
      } else {
        const result = await window.electronAPI.playSeries({ seriesId: row.series_id, vidIndex: row.vid_index, resume: true });
        if (!result?.success) throw new Error(result?.error || '打开播放器失败');
      }
      // An unconfirmed title match must not clear the original show's update markers.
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
    const candidateCovers = [fallbackCovers[sid], row.cover].filter(Boolean);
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

  const renderPosterCard = (row) => {
    const { activeCover, onCoverError } = coverState(row);
    const progressPct = progressOf(row);
    const isRemoving = removing === row.series_id;
    const isOpening = opening === row.series_id;
    const hasUpdate = rowHasUpdates(row);
    const go = () => { if (active && !opening && !removing) resume(row); };
    return (
      <article key={row.series_id} className={`wh-poster-card group flex flex-col transition-all duration-300 ${isRemoving ? 'opacity-0 scale-90' : ''}`}>
        <div
          className="relative aspect-[3/4] rounded-2xl overflow-hidden bg-white/[0.04] border border-white/[0.06] hover:border-white/20 hover:scale-[1.03] hover:shadow-[0_20px_40px_rgba(0,0,0,0.75)] transition-all duration-300 cursor-pointer hover:-translate-y-1"
          onClick={go}
        >
          <CoverImage
            src={activeCover}
            alt={row.series_title}
            className="w-full h-full object-cover"
            fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Play size={28} /></span>}
            onExhausted={onCoverError}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/35 to-transparent" aria-hidden="true" />
          <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-white/90 text-[11px] font-label-sm whitespace-nowrap">
            {row.completed ? (
              <span className="text-white/75">{t('已完结')}</span>
            ) : hasUpdate ? (
              <><span className="w-1.5 h-1.5 rounded-full bg-primary-container animate-pulse" /><span>{row.unreadEpisodes > 0 ? t(`新增 ${row.unreadEpisodes} 集`) : t(`更新至 ${row.total || row.vid_index} 集`)}</span></>
            ) : (
              <span className="text-white/75">{t(`更新至 ${row.total || row.vid_index} 集`)}</span>
            )}
          </div>
          <button
            className="btn-remove-card opacity-0 group-hover:opacity-100 absolute top-3 right-3 w-7 h-7 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-white/70 hover:text-white hover:bg-primary-container flex items-center justify-center transition-all duration-200 z-10"
            title={t('取消追剧')}
            aria-label={t(`取消追剧 ${row.series_title}`)}
            type="button"
            disabled={!!removing || !!opening}
            onClick={e => { e.stopPropagation(); remove(row); }}
          ><X size={15} /></button>
          <div className="opacity-0 group-hover:opacity-100 absolute inset-0 flex items-center justify-center bg-black/30 backdrop-blur-[1px] transition-opacity duration-200">
            <button
              className="btn-play-card w-12 h-12 rounded-full flex items-center justify-center shadow-2xl hover:bg-primary-container hover:text-white transition-all duration-200 scale-90 group-hover:scale-100 bg-white/20 backdrop-blur-md border border-white/25 text-white"
              type="button"
              aria-label={t(`继续观看 ${row.series_title}`)}
              disabled={!active || !!opening || !!removing}
              onClick={e => { e.stopPropagation(); go(); }}
            >{isOpening ? <RefreshCw size={22} className="spin" /> : <Play size={24} style={{ fill: 'currentColor' }} />}</button>
          </div>
          <div className="absolute bottom-0 inset-x-0 px-3.5 py-3 bg-black/55 backdrop-blur-md border-t border-white/[0.06] flex flex-col gap-0.5 min-w-0">
            <h3 className="text-title-md font-title-md text-white truncate">{row.series_title}</h3>
            <p className="text-label-sm font-label-sm text-white/60 truncate">{t('第')} {row.vid_index} {t('集')} · {progressPct}%</p>
          </div>
          <div className="absolute bottom-0 inset-x-0 h-[2px] bg-white/15"><div className="h-full bg-primary-container" style={{ width: `${progressPct}%` }} /></div>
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
              <div className="absolute bottom-0 inset-x-0 h-[2px] bg-white/15"><div className="h-full bg-primary-container" style={{ width: `${progressPct}%` }} /></div>
            </div>
            <div className="flex flex-col min-w-0">
              <h3 className="text-title-md font-title-md text-white truncate flex items-center gap-1.5 min-w-0">
                {hasUpdate && <span className="w-1.5 h-1.5 rounded-full bg-primary-container shrink-0" aria-hidden="true" />}
                <span className="truncate">{row.series_title}</span>
              </h3>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1 text-label-sm font-label-sm text-white/55">
                <span>{t('第')} {row.vid_index} {t('集')} · {clockText(row.currentTime)}</span>
                <span className="w-1 h-1 rounded-full bg-white/20" />
                <span>{watchedAtLabel(row.updatedAt)}</span>
                {group.length > 1 && <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-white/55">{t(`系列 ${group.length} 部`)}</span>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="btn-resume-history px-4 py-1.5 rounded-full bg-white text-[#131313] text-label-sm font-label-sm font-bold flex items-center gap-1 hover:bg-white/90 transition-colors active:scale-95 disabled:opacity-50"
              onClick={go}
              disabled={!active || !!opening || !!removing}
            >{isOpening ? <RefreshCw size={16} className="spin" /> : <Play size={16} style={{ fill: 'currentColor' }} />}<span>{t(isOpening ? '打开中…' : '继续观看')}</span></button>
            <button
              type="button"
              className="btn-delete-history w-8 h-8 rounded-full bg-white/[0.06] text-white/60 hover:text-white hover:bg-primary-container flex items-center justify-center transition-colors disabled:opacity-50"
              title={t('移除')}
              aria-label={t(`移除 ${row.series_title}`)}
              disabled={!!removing || !!opening}
              onClick={() => remove(row)}
            ><Trash2 size={16} /></button>
          </div>
        </div>
        {row.lastEpisodeCheckError && <p className="text-label-sm font-label-sm text-error pl-2">{t('分集更新检查未完成：')}{t(row.lastEpisodeCheckError)}</p>}
      </div>
    );
  };

  const heroRow = listedRows[0] || null;
  const recentRows = heroRow ? listedRows.filter(row => row.series_id !== heroRow.series_id).slice(0, 2) : [];
  const heroCoverState = heroRow ? coverState(heroRow) : null;
  const heroCover = heroCoverState?.activeCover || '';
  const heroPct = heroRow ? progressOf(heroRow) : 0;
  const emptyTitle = normalizedQuery
    ? '没有匹配的观看记录'
    : filter === 'completed'
      ? '还没有已完结的短剧'
      : filter === 'updated'
        ? '暂无更新提醒'
        : hideLowSeasons
          ? '最高季里没有未看完的短剧'
          : '还没有观看记录';

  return (
    <section className="wh-page relative w-full max-w-7xl mx-auto px-1 pt-2.5 pb-4 flex flex-col gap-4" aria-labelledby="history-title">
      {/* 0. Hero Focus Section: 继续观看焦点横幅 + 追更动态轻量卡 */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 relative rounded-2xl overflow-hidden bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] flex items-end group shadow-[0_20px_50px_rgba(0,0,0,0.55)] p-5 min-h-[208px]">
          <div className="relative z-10 flex flex-col sm:flex-row items-stretch gap-5 w-full">
            {heroRow && (
              <div className="w-28 sm:w-32 aspect-[2/3] rounded-xl overflow-hidden shrink-0 border border-white/10 shadow-lg relative group/poster">
                <CoverImage
                  src={heroCover}
                  alt={heroRow.series_title}
                  className="w-full h-full object-cover group-hover/poster:scale-105 transition-transform duration-500"
                  fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Play size={24} /></span>}
                  onExhausted={heroCoverState.onCoverError}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" aria-hidden="true" />
              </div>
            )}
            <div className="flex-1 flex flex-col justify-center gap-2 min-w-0">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/10 self-start whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-primary-container animate-pulse" />
                <span className="text-label-sm font-label-sm text-white/90">{t(heroRow ? '继续观看' : '开始观看')}</span>
              </div>
              {heroRow ? (
                <>
                  <div className="min-w-0">
                    <h1 id="history-title" className="text-headline-lg font-headline-lg text-white tracking-tight truncate">{heroRow.series_title}</h1>
                    <p className="text-body-md font-body-md text-white/65 mt-1">{t('第')} {heroRow.vid_index} {t('集')} · {heroPct}%</p>
                  </div>
                  <div className="w-full max-w-xs h-[2px] bg-white/15 rounded-full overflow-hidden my-1">
                    <div className="h-full bg-primary-container rounded-full" style={{ width: `${heroPct}%` }} />
                  </div>
                  <div className="pt-1">
                    <button
                      className="px-6 py-2.5 rounded-full bg-white text-[#131313] font-label-md text-label-md font-bold inline-flex items-center gap-2 hover:bg-white/90 transition-all duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95 disabled:opacity-50"
                      id="hero-play-btn"
                      type="button"
                      disabled={!active || !!opening || !!removing}
                      onClick={() => { if (active && !opening && !removing) resume(heroRow); }}
                    >
                      {opening === heroRow.series_id ? <RefreshCw size={20} className="spin" /> : <Play size={20} style={{ fill: 'currentColor' }} />}
                      <span>{t(opening === heroRow.series_id ? '打开中…' : '继续播放')}</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-3">
                  <div>
                    <h1 id="history-title" className="text-headline-lg font-headline-lg text-white tracking-tight">{t('还没有观看记录')}</h1>
                    <p className="text-body-md font-body-md text-white/65 mt-1">{t('真正开始播放后，短剧和进度会出现在这里。')}</p>
                  </div>
                  <div className="pt-1">
                    <button className="px-6 py-2.5 rounded-full bg-white text-[#131313] font-label-md text-label-md font-bold inline-flex items-center gap-2 hover:bg-white/90 transition-all duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.45)] active:scale-95" type="button" onClick={() => onNavigate?.('browse')}>
                      <Play size={20} style={{ fill: 'currentColor' }} />
                      <span>{t('去发现短剧')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            {heroRow && recentRows.length > 0 && (
              <div className="hidden md:flex flex-col justify-between gap-2.5 pl-5 border-l border-white/[0.06] shrink-0">
                <div className="flex items-center justify-between">
                  <span className="text-label-sm font-label-sm text-white/55">{t('近期观看')}</span>
                </div>
                <div className="flex items-start gap-3">
                  {recentRows.map(item => {
                    const { activeCover: recentCover, onCoverError } = coverState(item);
                    return (
                      <button
                        key={item.series_id}
                        type="button"
                        className="group/recent flex flex-col gap-1.5 w-[84px] text-left disabled:opacity-50"
                        disabled={!active || !!opening || !!removing}
                        onClick={() => { if (active && !opening && !removing) resume(item); }}
                      >
                        <div className="w-full aspect-[2/3] rounded-lg overflow-hidden border border-white/10 bg-white/[0.04] relative">
                          <CoverImage
                            src={recentCover}
                            alt={item.series_title}
                            className="w-full h-full object-cover group-hover/recent:scale-105 transition-transform duration-300"
                            fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Play size={18} /></span>}
                            onExhausted={onCoverError}
                          />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-label-md text-white/90 truncate group-hover/recent:text-white">{item.series_title}</span>
                          <span className="text-[11px] font-label-sm text-white/50 truncate">{t('第')} {item.vid_index} {t('集')}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-4 rounded-2xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] flex flex-col justify-between shadow-[0_20px_50px_rgba(0,0,0,0.35)] p-3.5 gap-2">
          <div className="flex items-center justify-between">
            <span className="text-title-md font-title-md text-white">{t('追更动态')}</span>
            <span className="text-label-sm font-label-sm text-white/45">{t('实时同步')}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-2.5 flex flex-col gap-1">
              <span className="text-label-sm font-label-sm text-white/55">{t('今日更新')}</span>
              <span className="text-headline-md font-headline-md text-white font-bold">{todayUpdateCount} <span className="text-body-md font-normal text-white/55">{t('部')}</span></span>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-2.5 flex flex-col gap-1">
              <span className="text-label-sm font-label-sm text-white/55">{t('正在追')}</span>
              <span className="text-headline-md font-headline-md text-white font-bold">{followingCount} <span className="text-body-md font-normal text-white/55">{t('部')}</span></span>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {quickUpdates.length ? quickUpdates.map(item => (
              <button
                key={item.series_id}
                className="quick-update-item flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-transparent hover:border-white/[0.06] transition-all group"
                type="button"
                disabled={!active || !!opening || !!removing}
                onClick={() => { if (active && !opening && !removing) resume(item); }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary-container/80 shrink-0" />
                  <span className="text-body-md font-body-md text-white/90 truncate">{item.series_title}</span>
                </div>
                <span className="text-label-sm font-label-sm text-white/50 group-hover:text-white/80 shrink-0">{item.unreadEpisodes > 0 ? t(`新增 ${item.unreadEpisodes} 集`) : t(`更新第 ${item.total || item.vid_index} 集`)}</span>
              </button>
            )) : <p className="text-body-md font-body-md text-white/45 px-1 py-3 text-center">{t('暂无新的更新提醒')}</p>}
          </div>
        </div>
      </section>

      {/* 1. Top Control Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 rounded-full bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] self-start" role="tablist" aria-label={t('追剧与历史视图')}>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'following'}
            className={`px-5 py-1.5 rounded-full text-label-md font-label-md border transition-all duration-200 whitespace-nowrap ${viewMode === 'following' ? 'bg-white/[0.12] text-white border-white/10' : 'text-white/55 hover:text-white border-transparent'}`}
            onClick={() => setViewMode('following')}
          >
            {t('正在追')} ({listedRows.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'history'}
            className={`px-5 py-1.5 rounded-full text-label-md font-label-md border transition-all duration-200 whitespace-nowrap ${viewMode === 'history' ? 'bg-white/[0.12] text-white border-white/10' : 'text-white/55 hover:text-white border-transparent'}`}
            onClick={() => setViewMode('history')}
          >
            {t('观看历史')} ({historyRows.length})
          </button>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          {viewMode === 'following' && (
            <div className="flex items-center gap-1 bg-white/[0.04] backdrop-blur-xl p-1 rounded-full border border-white/[0.06]" id="filter-group" role="group" aria-label={t('筛选追剧')}>
              {FILTER_OPTIONS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  className={`filter-pill px-3.5 py-1 rounded-full text-label-sm font-label-sm transition-all whitespace-nowrap shrink-0 ${filter === value ? 'bg-white/10 text-white' : 'text-white/55 hover:text-white'}`}
                  onClick={() => setFilter(value)}
                >{t(label)}</button>
              ))}
            </div>
          )}
          <div className="relative" ref={toolsRef}>
            <button
              type="button"
              className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full text-label-sm font-label-sm bg-white/[0.04] backdrop-blur-xl border transition-all active:scale-95 whitespace-nowrap shrink-0 ${toolsOpen ? 'text-white border-white/20' : 'text-white/60 hover:text-white border-white/[0.06] hover:border-white/15'}`}
              aria-haspopup="dialog"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen(value => !value)}
            >
              <span className="material-symbols-outlined text-[16px]">tune</span>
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
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-label-md font-label-md transition-colors ${scope === opt.id ? 'bg-primary-container/15 text-[#ffb4aa]' : 'text-white/60 hover:text-white hover:bg-white/[0.06]'}`}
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
                    className="w-4 h-4 accent-[#e50914]"
                  />
                </label>
                <button
                  type="button"
                  className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-primary-container text-on-primary-container text-label-md font-label-md font-bold hover:bg-[#ff1e29] transition-colors active:scale-95 disabled:opacity-50"
                  onClick={checkUpdates}
                  disabled={checking || loading || !rows.length}
                >
                  <RefreshCw size={15} className={checking ? 'spin' : ''} />
                  {t(checking ? '检查中…' : '检查更新')}
                </button>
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
          <button className="mt-4 px-5 py-2 rounded-full bg-white text-[#131313] font-label-md font-bold" type="button" onClick={() => onNavigate?.('browse')}>{t('去发现短剧')}</button>
        </div>
      ) : viewMode === 'following' ? (
        visibleRows.length ? (
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-6" id="view-following">
            {visibleRows.map(row => renderPosterCard(row))}
          </section>
        ) : (
          <div className="py-20 text-center text-white/45" role="status">
            <Clock size={30} className="mx-auto mb-3 opacity-60" />
            <h2 className="text-headline-sm font-headline-sm text-white">{t(emptyTitle)}</h2>
            <button className="mt-4 px-5 py-2 rounded-full bg-white/10 text-white font-label-md" type="button" onClick={() => { setFilter('all'); setHistoryQuery(''); }}>{t('查看全部')}</button>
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
        <div className="py-20 text-center text-white/45" role="status">
          <Clock size={30} className="mx-auto mb-3 opacity-60" />
          <h2 className="text-headline-sm font-headline-sm text-white">{t(emptyTitle)}</h2>
          <button className="mt-4 px-5 py-2 rounded-full bg-white/10 text-white font-label-md" type="button" onClick={() => setHistoryQuery('')}>{t('查看全部')}</button>
        </div>
      )}
    </section>
  );
}

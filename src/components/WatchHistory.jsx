import { t, useLanguage, getLanguage } from '../i18n';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, RefreshCw, Clock, Trash2, Check, Bell, Download, Search } from './icons';
import CoverImage from './CoverImage';
import './WatchHistory.css';
import { groupHistory, historyGroupSuggestions } from './historyGroups.mjs';
import { readLocalLibrary } from '../localLibrary';

const PREFERENCES_KEY = 'hongguo:watch-history-preferences';
const COVER_CACHE_KEY = 'hongguo:history-cover-cache';
const COVER_CACHE_TTL = 6 * 60 * 60 * 1000;
const SCOPE_OPTIONS = [
  { id: 'all', label: '全部记录' },
  { id: 'latest', label: '仅最高季' },
  { id: 'unfinished', label: '仅未看完' },
  { id: 'skip-completed-low', label: '排除已看完低季' },
];
const memoryCoverCache = new Map();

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
  const [localLibraryList, setLocalLibraryList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [checkingRow, setCheckingRow] = useState('');
  const [opening, setOpening] = useState('');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [expanded, setExpanded] = useState({});
  const [relatedOpen, setRelatedOpen] = useState({});
  const [scopeOpen, setScopeOpen] = useState(false);
  const scopeRef = useRef(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const searchInputRef = useRef(null);
  const [viewMode, setViewMode] = useState('poster');
  const [fallbackCovers, setFallbackCovers] = useState(() => readCoverCache());
  const [failedCovers, setFailedCovers] = useState({});
  const fetchedCoverIds = useRef(new Set());
  const [decisions, setDecisions] = useState(() => {
    try { const value = JSON.parse(localStorage.getItem('hongguo:history-groups')); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
  });
  const decide = (id, target) => {
    const next = { ...decisions };
    if (target === null) {
      const remaining = groupHistory(rows, decisions).find(items => items.some(row => row.series_id === id))?.filter(row => row.series_id !== id) || [];
      // Keep the new anchor manual so its automatic family cannot absorb other rows.
      for (const row of remaining) if (next[row.series_id] === id) next[row.series_id] = remaining[0].series_id;
    }
    if (target === undefined) delete next[id]; else next[id] = target;
    try { localStorage.setItem('hongguo:history-groups', JSON.stringify(next)); setDecisions(next); }
    catch { setError('分组未能保存，请检查本地存储后重试'); }
  };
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
  const suggestionsByGroup = memo(() => new Map(groups.map(items => [items, historyGroupSuggestions(items)])), [groups]);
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
  const localIds = memo(() => new Set(localLibraryList.map(it => String(it.series_id))), [localLibraryList]);
  const completedCount = memo(() => listedRows.filter(row => row.completed === true).length, [listedRows]);
  const cachedCount = memo(() => listedRows.filter(row => localIds.has(String(row.series_id))).length, [listedRows, localIds]);
  const visibleRows = memo(() => listedGroups.map(items => items
    .filter(row => {
      if (filter === 'all') return true;
      if (filter === 'cached') return localIds.has(String(row.series_id));
      return (row.completed === true) === (filter === 'completed');
    })
    .sort((a, b) => b.updatedAt - a.updatedAt))
    .filter(items => items.length).sort((a, b) => b[0].updatedAt - a[0].updatedAt).flat(), [listedGroups, filter, localIds]);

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
        setLocalLibraryList(items);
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
    if (!active || !visibleRows.length) return undefined;
    if (typeof window === 'undefined' || typeof window.electronAPI?.getPublicDetails !== 'function') return undefined;
    const queue = visibleRows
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
  }, [active, visibleRows, fallbackCovers]);
  useEffect(() => window.electronAPI.onWatchHistoryProgress?.(data => { if (active) setProgress(data); }), [active]);
  useEffect(() => {
    if (!scopeOpen || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onPointerDown = event => {
      if (scopeRef.current && !scopeRef.current.contains(event.target)) setScopeOpen(false);
    };
    const onEsc = event => { if (event.key === 'Escape') setScopeOpen(false); };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onEsc);
    };
  }, [scopeOpen]);

  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onKeyDown = event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'f') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select?.();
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

  const checkRow = async (row) => {
    if (checking || checkingRow) return;
    setCheckingRow(row.series_id); setStatus(''); setError('');
    try {
      const result = await window.electronAPI.checkWatchHistoryItem(row.series_id);
      if (!result?.success) throw new Error(result?.error || '检查失败，请重试');
      await load();
      setStatus(result.error
        ? `《${row.series_title}》分集已检查；续作检查未完成：${result.error}`
        : `《${row.series_title}》${result.checked ? '已检测完成' : '没有可更新的记录'}。`);
    } catch (failure) {
      await load();
      setError(failure.message || '检查失败，请重试');
    }
    finally { setCheckingRow(''); }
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
      const acknowledgedRows = sequel || visibleRows.find(item => groupById.get(item.series_id) === group) === row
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

  const emptyTitle = hideLowSeasons
    ? filter === 'completed' ? '最高季里没有已看完的短剧' : filter === 'cached' ? '最高季里没有本地缓存的短剧' : '最高季里没有未看完的短剧'
    : filter === 'completed' ? '还没有已看完的短剧' : filter === 'cached' ? '还没有本地缓存的短剧' : '没有未看完的短剧';

  const normalizedQuery = historyQuery.trim().toLowerCase();
  const filteredRows = normalizedQuery
    ? visibleRows.filter(row => String(row.series_title || '').toLowerCase().includes(normalizedQuery))
    : visibleRows;

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayCutoff = startOfToday.getTime();
  const todayRows = filteredRows.filter(row => (row.updatedAt || 0) >= todayCutoff);
  const earlierRows = filteredRows.filter(row => (row.updatedAt || 0) < todayCutoff);
  const updatesCount = listedRows.filter(row => (row.unreadEpisodes || 0) > 0 || (row.unreadSequelIds || []).length > 0).length;
  const sections = [];
  if (todayRows.length) sections.push({ key: 'today', title: '今天 · 正在观看', eyebrow: 'CONTINUED SCREENING', countLabel: `${todayRows.length} 部剧集正在监看序列中`, items: todayRows, live: true });
  if (earlierRows.length) sections.push({ key: 'earlier', title: '更早历史记录', eyebrow: 'EARLIER ARCHIVE', countLabel: `${earlierRows.length} 部历史记录`, items: earlierRows, live: false });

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

  const relatedPanel = (row, group, isHead) => {
    const { sequels = [], similarSeries: similar = [], hasUnreadSequels = false } = suggestionsByGroup.get(group) || {};
    const hasGroupControl = group.length > 1 || Object.hasOwn(decisions, row.series_id);
    const hasRelated = hasGroupControl || (isHead && (sequels.length > 0 || similar.length > 0));
    if (!hasRelated) return null;
    const relatedCount = (group.length > 1 ? group.length : 0) + (isHead ? sequels.length + similar.length : 0);
    const isOpen = !!relatedOpen[row.series_id];
    return (
      <div className="mt-1">
        <button
          type="button"
          className="w-full flex items-center justify-between px-2 py-1 text-label-sm font-label-sm text-on-surface-variant hover:text-on-surface transition-colors"
          aria-expanded={isOpen}
          onClick={() => setRelatedOpen(prev => ({ ...prev, [row.series_id]: !prev[row.series_id] }))}
        >
          <span className="flex items-center gap-1.5">
            {isHead && hasUnreadSequels && <span className="w-1.5 h-1.5 rounded-full bg-primary-container" aria-hidden="true" />}
            {t(`同系列与续作 (${relatedCount})`)}
          </span>
          <span aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
        </button>
        {isOpen && (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {group.length > 1 && isHead && (
              <button className="px-2 py-1 rounded-lg bg-white/5 text-label-sm text-on-surface-variant hover:text-on-surface" onClick={() => setExpanded(v => ({ ...v, [group[0].series_id]: !v[group[0].series_id] }))}>{t('展开/折叠低季')}</button>
            )}
            {group.length > 1 && (
              <button className="px-2 py-1 rounded-lg bg-white/5 text-label-sm text-on-surface-variant hover:text-on-surface" onClick={() => decide(row.series_id, null)}>{t('独立显示')}</button>
            )}
            {Object.hasOwn(decisions, row.series_id) && (
              <button className="px-2 py-1 rounded-lg bg-white/5 text-label-sm text-on-surface-variant hover:text-on-surface" onClick={() => decide(row.series_id, undefined)}>{t('恢复自动分组')}</button>
            )}
            {isHead && sequels.map(s => (
              <button key={s.series_id} className="px-2 py-1 rounded-lg bg-primary-container/15 text-label-sm text-primary hover:bg-primary-container/25" title={s.series_title} disabled={!active || !!opening || !!removing} onClick={() => resume(s.origin, s)}>{s.series_title}</button>
            ))}
            {isHead && similar.map(c => (
              <button key={c.series_id} className="px-2 py-1 rounded-lg bg-white/5 text-label-sm text-on-surface-variant hover:text-on-surface" title={c.series_title} disabled={!active || !!opening || !!removing} onClick={() => resume(c.origin, c)}>{c.series_title}</button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderPosterCard = (row) => {
    const { sid, activeCover, onCoverError } = coverState(row);
    const group = groupById.get(row.series_id) || [row];
    const isHead = visibleRows.find(item => groupById.get(item.series_id) === group) === row;
    const progressPct = progressOf(row);
    const isCached = localIds.has(sid);
    const isRemoving = removing === row.series_id;
    const go = () => { if (active && !opening && !removing) resume(row); };
    return (
      <article key={row.series_id} className={`group flex flex-col transition-all duration-300 ${isRemoving ? 'opacity-0 scale-90' : ''}`}>
        <div
          className="relative aspect-[2/3] rounded-2xl overflow-hidden bg-surface-container border border-white/5 hover:border-white/20 hover:shadow-[0_20px_40px_rgba(0,0,0,0.85)] hover:-translate-y-0.5 transition-all duration-300 cursor-pointer"
          onClick={go}
        >
          <CoverImage
            src={activeCover}
            alt={row.series_title}
            className="w-full h-full object-cover"
            fallback={<span className="w-full h-full flex items-center justify-center bg-surface-container-high text-on-surface-variant"><Play size={28} /></span>}
            onExhausted={onCoverError}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/35 to-transparent" aria-hidden="true" />
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-label-sm font-label-sm flex items-center gap-1.5">
            {row.completed ? (
              <span className="text-on-surface-variant">{t('已完结')}</span>
            ) : row.unreadEpisodes > 0 ? (
              <><span className="w-1.5 h-1.5 rounded-full bg-primary-container animate-pulse" /><span className="text-on-surface">{t(`新增 ${row.unreadEpisodes} 集`)}</span></>
            ) : (
              <><span className="w-1.5 h-1.5 rounded-full bg-primary-container animate-pulse" /><span className="text-on-surface">{t(`更新至 ${row.total || row.vid_index || 1} 集`)}</span></>
            )}
          </div>
          <div className="absolute top-3 right-3 flex items-center gap-1.5">
            {group.length > 1 && <span className="px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-on-surface-variant text-label-sm font-label-sm">{group.length}{t('季')}</span>}
            {isCached && <span className="w-7 h-7 rounded-full bg-black/50 backdrop-blur-md border border-white/10 text-on-surface flex items-center justify-center" title={t('已本地缓存')}><Download size={13} /></span>}
          </div>
          <div className="opacity-0 group-hover:opacity-100 absolute inset-0 flex items-center justify-center bg-black/30 backdrop-blur-[1px] transition-opacity duration-200">
            <button
              type="button"
              className="w-12 h-12 rounded-full bg-on-surface text-surface-container-lowest flex items-center justify-center shadow-2xl hover:bg-primary-container hover:text-on-primary-container transition-all duration-200 scale-90 group-hover:scale-100"
              onClick={e => { e.stopPropagation(); go(); }}
              disabled={!active || !!opening || !!removing}
              aria-label={t(`继续观看 ${row.series_title}`)}
            ><Play size={22} /></button>
          </div>
          <div className="opacity-0 group-hover:opacity-100 absolute top-11 right-3 flex flex-col gap-1.5">
            <button
              type="button"
              className="w-7 h-7 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-on-surface-variant hover:text-on-surface flex items-center justify-center transition-colors"
              title={t('检测更新')}
              disabled={checking || !!checkingRow || !!removing || !!opening}
              onClick={e => { e.stopPropagation(); checkRow(row); }}
            ><RefreshCw size={13} className={checkingRow === row.series_id ? 'spin' : ''} /></button>
            <button
              type="button"
              className="w-7 h-7 rounded-full bg-black/55 backdrop-blur-md border border-white/10 text-on-surface-variant hover:text-on-primary-container hover:bg-primary-container flex items-center justify-center transition-colors"
              title={t('移出剧库')}
              disabled={!!removing || !!opening || !!checkingRow}
              onClick={e => { e.stopPropagation(); remove(row); }}
            ><Trash2 size={13} /></button>
          </div>
          <div className="absolute bottom-0 inset-x-0 p-4 flex flex-col gap-0.5">
            <h3 className="text-title-md font-title-md text-on-surface truncate">{row.series_title}</h3>
            <p className="text-label-sm font-label-sm text-on-surface-variant/80">
              {row.completed ? t(`已看完 · ${row.total} 集`) : `${t('第')} ${row.vid_index} ${t('集')} · ${progressPct}%`}
            </p>
          </div>
          <div className="absolute bottom-0 inset-x-0 h-[2px] bg-white/15"><div className={`h-full ${row.completed ? 'bg-on-surface-variant' : 'bg-primary-container'}`} style={{ width: `${progressPct}%` }} /></div>
        </div>
        {isHead && relatedPanel(row, group, isHead)}
      </article>
    );
  };

  const renderTimelineRow = (row) => {
    const { activeCover, onCoverError } = coverState(row);
    const group = groupById.get(row.series_id) || [row];
    const isHead = visibleRows.find(item => groupById.get(item.series_id) === group) === row;
    const progressPct = progressOf(row);
    const watchedAt = new Date(row.updatedAt || Date.now()).toLocaleString(getLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const timeStr = `${Math.floor((row.currentTime || 0) / 60)}:${String(Math.floor((row.currentTime || 0) % 60)).padStart(2, '0')}`;
    const isOpening = opening === row.series_id;
    const go = () => { if (active && !opening && !removing) resume(row); };
    const hasUnread = row.unreadEpisodes > 0 || (isHead && suggestionsByGroup.get(group)?.hasUnreadSequels);
    return (
      <div key={row.series_id} className="flex flex-col gap-1">
        <div className="history-row group flex items-center justify-between gap-4 rounded-2xl bg-surface-container-low/50 backdrop-blur-md border border-white/5 hover:bg-surface-container/70 hover:border-white/15 transition-all px-3 py-2.5">
          <div className="flex items-center min-w-0 flex-1 gap-3">
            <div className="relative w-32 aspect-video rounded-xl overflow-hidden shrink-0 border border-white/5 cursor-pointer" onClick={go}>
              <CoverImage
                src={activeCover}
                alt={row.series_title}
                className="w-full h-full object-cover"
                fallback={<span className="w-full h-full flex items-center justify-center bg-surface-container-high text-on-surface-variant"><Play size={18} /></span>}
                onExhausted={onCoverError}
              />
              <div className="absolute bottom-0 inset-x-0 h-[2px] bg-white/15"><div className={`h-full ${row.completed ? 'bg-on-surface-variant' : 'bg-primary-container'}`} style={{ width: `${progressPct}%` }} /></div>
            </div>
            <div className="flex flex-col min-w-0">
              <h3 className="text-title-md font-title-md text-on-surface flex items-center gap-1.5 min-w-0">
                {hasUnread && <span className="w-1.5 h-1.5 rounded-full bg-primary-container shrink-0" aria-hidden="true" />}
                <span className="truncate">{row.series_title}</span>
              </h3>
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-1 text-label-sm font-label-sm text-on-surface-variant/80">
                <span>{t('第')} {row.vid_index} {t('集')} · {timeStr}</span>
                <span className="w-1 h-1 rounded-full bg-white/20" />
                <span>{watchedAt}</span>
                {row.unreadEpisodes > 0 && <span className="px-1.5 py-0.5 rounded bg-primary-container/20 text-primary">{t(`新增 ${row.unreadEpisodes} 集`)}</span>}
                {group.length > 1 && <span className="px-1.5 py-0.5 rounded bg-white/5 text-on-surface-variant">{t(`系列 ${group.length} 部`)}</span>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="px-4 py-1.5 rounded-full bg-on-surface text-surface-container-lowest text-label-sm font-label-sm font-bold flex items-center gap-1 hover:bg-primary-container hover:text-on-primary-container transition-colors active:scale-95 disabled:opacity-50"
              onClick={go}
              disabled={!active || !!opening || !!removing}
            ><Play size={14} />{t(isOpening ? '打开中…' : row.completed ? '重温' : '继续观看')}</button>
            <button
              type="button"
              className="w-8 h-8 rounded-full bg-white/5 text-on-surface-variant hover:text-on-primary-container hover:bg-primary-container flex items-center justify-center transition-colors"
              title={t('移除')}
              disabled={!!removing || !!opening || !!checkingRow}
              onClick={() => remove(row)}
            ><Trash2 size={15} /></button>
          </div>
        </div>
        {row.lastEpisodeCheckError && <p className="text-label-sm text-error pl-2">{t('分集更新检查未完成：')}{t(row.lastEpisodeCheckError)}</p>}
        {isHead && relatedPanel(row, group, isHead)}
      </div>
    );
  };

  const heroRow = filteredRows[0] || visibleRows[0] || null;
  const heroCover = heroRow ? ([fallbackCovers[String(heroRow.series_id)], heroRow.cover].filter(Boolean)[0] || '') : '';
  const heroProgress = heroRow ? progressOf(heroRow) : 0;
  const followingCount = listedRows.length - completedCount;
  const updateItems = listedRows.filter(row => row.unreadEpisodes > 0).slice(0, 2);
  const filterOptions = [
    ['all', '全部', listedRows.length],
    ['unfinished', '未看完', listedRows.length - completedCount],
    ['completed', '已完结', completedCount],
    ['cached', '本地缓存', cachedCount],
  ];

  return (
    <section className="relative min-h-full" aria-labelledby="history-title">
      <div className="pointer-events-none fixed -top-40 left-1/3 w-[600px] h-[400px] rounded-full bg-primary-container/10 blur-[140px] z-0" aria-hidden="true" />
      <div className="relative z-10 max-w-7xl mx-auto flex flex-col gap-8 pb-10">
        {/* Hero: 继续观看焦点横幅 + 追更动态 */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 relative rounded-2xl overflow-hidden bg-surface-container-lowest border border-white/5 min-h-[220px] flex items-end p-6 sm:p-8 group shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
            {heroCover && (
              <img
                alt={heroRow?.series_title || ''}
                className="absolute inset-0 w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-700"
                src={heroCover}
                onError={e => { e.currentTarget.style.opacity = '0'; }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-surface-container-lowest via-surface-container-lowest/80 to-transparent" aria-hidden="true" />
            <div className="absolute inset-0 bg-gradient-to-t from-surface-container-lowest/90 via-transparent to-transparent" aria-hidden="true" />
            <div className="relative z-10 flex flex-col gap-3 max-w-lg w-full">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/10 self-start whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-primary-container animate-pulse" />
                <span className="text-label-sm font-label-sm text-on-surface">{t(heroRow ? '继续观看' : '开始观看')}</span>
              </div>
              {heroRow ? (
                <>
                  <div>
                    <h1 id="history-title" className="text-headline-lg font-headline-lg text-on-surface tracking-tight">{heroRow.series_title}</h1>
                    <p className="text-body-md font-body-md text-on-surface-variant mt-1">{t('第')} {heroRow.vid_index} {t('集')} · {heroProgress}%</p>
                  </div>
                  <div className="w-full max-w-xs h-[2px] bg-white/15 rounded-full overflow-hidden my-1"><div className="h-full bg-primary-container rounded-full" style={{ width: `${heroProgress}%` }} /></div>
                  <div className="pt-1">
                    <button
                      type="button"
                      className="px-6 py-2.5 rounded-full bg-on-surface text-surface-container-lowest font-label-md text-label-md font-bold inline-flex items-center gap-2 hover:bg-primary-container hover:text-on-primary-container transition-all duration-200 shadow-[0_8px_24px_rgba(0,0,0,0.5)] active:scale-95 disabled:opacity-50"
                      disabled={!active || !!opening || !!removing}
                      onClick={() => { if (active && !opening && !removing) resume(heroRow); }}
                    ><Play size={18} /><span>{t(opening === heroRow.series_id ? '打开中…' : '继续播放')}</span></button>
                  </div>
                </>
              ) : (
                <div>
                  <h1 id="history-title" className="text-headline-lg font-headline-lg text-on-surface tracking-tight">{t('还没有观看记录')}</h1>
                  <p className="text-body-md font-body-md text-on-surface-variant mt-1">{t('真正开始播放后，短剧和进度会出现在这里。')}</p>
                  <div className="pt-2">
                    <button type="button" className="px-6 py-2.5 rounded-full bg-on-surface text-surface-container-lowest font-label-md font-bold inline-flex items-center gap-2 hover:bg-primary-container hover:text-on-primary-container transition-all" onClick={() => onNavigate?.('browse')}>{t('去发现短剧')}</button>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="lg:col-span-4 rounded-2xl bg-surface-container-low/60 backdrop-blur-md border border-white/5 p-6 flex flex-col justify-between gap-4 shadow-[0_20px_50px_rgba(0,0,0,0.4)]">
            <div className="flex items-center justify-between">
              <span className="text-title-md font-title-md text-on-surface">{t('追更动态')}</span>
              <span className="text-label-sm font-label-sm text-on-surface-variant/70">{t('实时同步')}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-white/[0.03] border border-white/5 p-3.5 flex flex-col gap-1">
                <span className="text-label-sm font-label-sm text-on-surface-variant">{t('今日观看')}</span>
                <span className="text-headline-md font-headline-md text-on-surface font-bold">{todayRows.length} <span className="text-body-md font-normal text-on-surface-variant">{t('部')}</span></span>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/5 p-3.5 flex flex-col gap-1">
                <span className="text-label-sm font-label-sm text-on-surface-variant">{t('正在追')}</span>
                <span className="text-headline-md font-headline-md text-on-surface font-bold">{followingCount} <span className="text-body-md font-normal text-on-surface-variant">{t('部')}</span></span>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              {updateItems.length ? updateItems.map(item => (
                <button key={item.series_id} className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.02] hover:bg-white/[0.07] border border-transparent hover:border-white/5 transition-all group" onClick={() => { if (active && !opening && !removing) resume(item); }}>
                  <div className="flex items-center gap-2.5 min-w-0"><span className="w-1.5 h-1.5 rounded-full bg-primary-container shrink-0" /><span className="text-body-md font-body-md text-on-surface truncate">{item.series_title}</span></div>
                  <span className="text-label-sm font-label-sm text-on-surface-variant group-hover:text-on-surface shrink-0">{t(`更新第 ${item.total || item.vid_index} 集`)}</span>
                </button>
              )) : <p className="text-body-md text-on-surface-variant/70 px-1 py-4 text-center">{t('暂无新的更新提醒')}</p>}
            </div>
          </div>
        </section>

        {/* 顶部控制栏：Tab 切换 + 筛选 + 搜索 + 检查 */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="inline-flex items-center p-1 rounded-full bg-surface-container-lowest/80 backdrop-blur-md border border-white/5 self-start">
            <button type="button" className={`px-6 py-2 rounded-full text-label-md font-label-md transition-all duration-200 ${viewMode === 'poster' ? 'bg-primary-container text-on-primary-container shadow-[0_4px_16px_rgba(229,9,20,0.3)]' : 'text-on-surface-variant hover:text-on-surface'}`} onClick={() => setViewMode('poster')}>{t('正在追')} ({listedRows.length})</button>
            <button type="button" className={`px-6 py-2 rounded-full text-label-md font-label-md transition-all duration-200 ${viewMode === 'list' ? 'bg-primary-container text-on-primary-container shadow-[0_4px_16px_rgba(229,9,20,0.3)]' : 'text-on-surface-variant hover:text-on-surface'}`} onClick={() => setViewMode('list')}>{t('观看历史')} ({filteredRows.length})</button>
          </div>
          <div className="flex items-center flex-wrap gap-2.5">
            <div className="flex items-center gap-1 bg-surface-container-low/60 backdrop-blur-md p-1 rounded-full border border-white/5">
              {filterOptions.map(([value, label, count]) => (
                <button key={value} type="button" className={`px-3.5 py-1 rounded-full text-label-sm font-label-sm transition-all whitespace-nowrap ${filter === value ? 'bg-white/10 text-on-surface' : 'text-on-surface-variant hover:text-on-surface'}`} disabled={loading} onClick={() => setFilter(value)}>{t(label)} {count}</button>
              ))}
            </div>
            <div className="relative flex items-center">
              <Search size={15} className="absolute left-3 text-tertiary pointer-events-none" />
              <input ref={searchInputRef} type="search" className="w-44 bg-surface-container-lowest/90 text-on-surface placeholder:text-tertiary font-body-md pl-9 pr-3 py-1.5 rounded-full ring-1 ring-on-surface/10 focus:ring-2 focus:ring-primary-container focus:outline-none transition-all" value={historyQuery} onChange={e => setHistoryQuery(e.target.value)} placeholder={t('搜索剧名…')} aria-label={t('检索观看记录')} />
            </div>
            <div className="history-scope-dropdown" ref={scopeRef}>
              <button type="button" className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-label-sm font-label-sm text-on-surface-variant hover:text-on-surface bg-surface-container-low/60 backdrop-blur-md border border-white/5 hover:border-white/15 transition-all" aria-haspopup="listbox" aria-expanded={scopeOpen} disabled={checking || !!checkingRow || loading} onClick={() => setScopeOpen(v => !v)}>
                <span>{t(SCOPE_OPTIONS.find(o => o.id === scope)?.label || '全部记录')}</span><span aria-hidden="true">{scopeOpen ? '▴' : '▾'}</span>
              </button>
              {scopeOpen && (
                <div className="history-scope-menu" role="listbox" aria-label={t('筛选与检测范围')}>
                  {SCOPE_OPTIONS.map(opt => (
                    <button key={opt.id} type="button" role="option" aria-selected={scope === opt.id} className={`history-scope-option${scope === opt.id ? ' is-active' : ''}`} onClick={() => { savePreferences({ ...preferences, scope: opt.id }); setScopeOpen(false); }}>
                      <span>{t(opt.label)}</span>{scope === opt.id && <span aria-hidden="true">✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="flex items-center gap-1.5 px-4 py-1.5 rounded-full text-label-sm font-label-sm text-on-surface bg-surface-container-low/60 backdrop-blur-md border border-white/5 hover:border-white/15 transition-all active:scale-95 whitespace-nowrap disabled:opacity-50" onClick={checkUpdates} disabled={checking || !!checkingRow || loading || !rows.length}>
              <RefreshCw size={15} className={checking ? 'spin' : ''} />{t(checking ? '检查中…' : '检查更新')}
            </button>
          </div>
        </div>

        {error && <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-error-container/30 border border-error/30 text-error text-body-md" role="alert"><span>{t(error)}</span><button className="btn btn-outline btn-sm" onClick={load}>{t('重新加载')}</button></div>}
        {status && <p className="text-body-md text-on-surface-variant" role="status">{t(status)}</p>}
        {checking && progress?.total > 0 && <p className="text-body-md text-on-surface-variant" role="status">{t('正在检查')} {(progress.checked || 0) + (progress.failed || 0) + (progress.skipped || 0)} / {progress.total}{progress.current ? `：${progress.current}` : ''}</p>}

        {loading ? (
          <div className="py-20 text-center text-on-surface-variant"><Clock size={30} className="mx-auto mb-3 opacity-60" /><p>{t('正在读取观看记录…')}</p></div>
        ) : !rows.length ? (
          <div className="py-20 text-center text-on-surface-variant"><Clock size={34} className="mx-auto mb-3 opacity-60" /><h2 className="text-headline-sm font-headline-sm text-on-surface">{t('还没有观看记录')}</h2><p className="mt-1">{t('真正开始播放后，短剧和进度会出现在这里。')}</p><button className="mt-4 px-5 py-2 rounded-full bg-primary-container text-on-primary-container font-label-md font-bold" onClick={() => onNavigate?.('browse')}>{t('去发现短剧')}</button></div>
        ) : !filteredRows.length ? (
          <div className="py-20 text-center text-on-surface-variant" role="status"><Clock size={30} className="mx-auto mb-3 opacity-60" /><h2 className="text-headline-sm font-headline-sm text-on-surface">{t(normalizedQuery ? '没有匹配的观看记录' : emptyTitle)}</h2><button className="mt-4 px-5 py-2 rounded-full bg-white/10 text-on-surface font-label-md" onClick={() => { setFilter('all'); setHistoryQuery(''); }}>{t('查看全部')}</button></div>
        ) : viewMode === 'poster' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-6">{filteredRows.map(row => renderPosterCard(row))}</div>
        ) : (
          <div className="flex flex-col gap-6">
            {todayRows.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="text-headline-sm font-headline-sm text-on-surface flex items-center gap-2.5"><span className="w-1.5 h-4 rounded-full bg-primary-container" />{t('今天')}</h2>
                <div className="flex flex-col gap-2.5">{todayRows.map(row => renderTimelineRow(row))}</div>
              </section>
            )}
            {earlierRows.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="text-headline-sm font-headline-sm text-on-surface flex items-center gap-2.5"><span className="w-1.5 h-4 rounded-full bg-white/30" />{t('更早')}</h2>
                <div className="flex flex-col gap-2.5">{earlierRows.map(row => renderTimelineRow(row))}</div>
              </section>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

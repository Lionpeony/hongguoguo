import { t, useLanguage, getLanguage } from '../i18n';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, RefreshCw, Clock, Trash2, Check, Bell, Download } from './icons';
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

  const renderRowCard = (row, forcedMode = null) => {
    const mode = forcedMode || viewMode;
    const group = groupById.get(row.series_id);
    const groupHeadId = group[0].series_id;
    const isHead = visibleRows.find(item => groupById.get(item.series_id) === group) === row;
    const { sequels, similarSeries: similar, hasUnreadSequels } = suggestionsByGroup.get(group);
    const hasUpdates = row.unreadEpisodes > 0 || (isHead && hasUnreadSequels);
    const progressPct = Math.min(100, Math.max(2, Math.round(((row.vid_index || 1) / Math.max(row.total || 1, 1)) * 100)));
    const timeStr = `${Math.floor((row.currentTime || 0) / 60)}:${String(Math.floor((row.currentTime || 0) % 60)).padStart(2, '0')}`;
    const watchedAt = new Date(row.updatedAt).toLocaleString(getLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const sid = String(row.series_id);
    const candidateCovers = [fallbackCovers[sid], row.cover].filter(Boolean);
    const activeCover = candidateCovers.find(url => !failedCovers[url]) || '';
    const onCoverError = () => {
      if (activeCover) setFailedCovers(prev => ({ ...prev, [activeCover]: true }));
      void ensureFallbackCover(sid);
    };
    const hasGroupControl = group.length > 1 || Object.hasOwn(decisions, row.series_id);
    const hasRelated = hasGroupControl || (isHead && (sequels.length > 0 || similar.length > 0));
    const relatedCount = (group.length > 1 ? group.length : 0) + (isHead ? sequels.length + similar.length : 0);
    const isRelatedOpen = !!relatedOpen[row.series_id];

    const relatedBlock = hasRelated && (
      <div className="history-card-related">
        <button
          type="button"
          className="history-card-related-toggle"
          aria-expanded={isRelatedOpen}
          onClick={() => setRelatedOpen(prev => ({ ...prev, [row.series_id]: !prev[row.series_id] }))}
        >
          <span className="history-card-related-label">
            {isHead && hasUnreadSequels && <span className="history-dot" aria-hidden="true" />}
            {t(group.length > 1 ? `同系列与续作 (${relatedCount})` : `相关剧集与分组 (${relatedCount})`)}
          </span>
          <span className="history-card-related-arrow">{isRelatedOpen ? '▴' : '▾'}</span>
        </button>
        <div className={`history-card-related-panel${isRelatedOpen ? ' is-open' : ''}`} hidden={!isRelatedOpen}>
          {hasGroupControl && (
            <div className="history-group-actions">
              {group.length > 1 && isHead && <button className="btn btn-outline btn-sm" aria-expanded={!hideLowSeasons || !!expanded[groupHeadId]} onClick={() => { if (!hideLowSeasons) savePreferences({ ...preferences, hideLowSeasons: true }); setExpanded(value => ({ ...value, [groupHeadId]: hideLowSeasons ? !value[groupHeadId] : false })); }}>{t(!hideLowSeasons || expanded[groupHeadId] ? '折叠低季' : '展开全部季')}</button>}
              {group.length > 1 && <button className="btn btn-outline btn-sm" onClick={() => decide(row.series_id, null)}>{t("独立显示")}</button>}
              {Object.hasOwn(decisions, row.series_id) && <button className="btn btn-outline btn-sm" onClick={() => decide(row.series_id, undefined)}>{t("恢复自动分组")}</button>}
            </div>
          )}
          {isHead && !!sequels.length && (
            <div className="history-sequels">
              <span className="history-sequels-label">{t("疑似续作")}</span>
              <div className="history-sequels-list">
                {sequels.map(sequel => <button key={sequel.series_id} className="btn btn-outline btn-sm history-sequel-chip" title={sequel.series_title} disabled={!active || !!opening || !!removing} onClick={() => resume(sequel.origin, sequel)}>{sequel.series_title}</button>)}
              </div>
            </div>
          )}
          {isHead && !!similar.length && (
            <div className="history-sequels" title={t("名称相近，仅供核对；不会用于隐藏低季或批量归组")}>
              <span className="history-sequels-label">{t("疑似同剧")}</span>
              <div className="history-sequels-list">
                {similar.map(candidate => <button key={candidate.series_id} className="btn btn-outline btn-sm history-sequel-chip" title={candidate.series_title} disabled={!active || !!opening || !!removing} onClick={() => resume(candidate.origin, candidate)}>{candidate.series_title}</button>)}
                {similar.filter(candidate => rows.some(item => item.series_id === candidate.series_id)).map(candidate => <button key={`group:${candidate.series_id}`} className="btn btn-outline btn-sm history-sequel-chip" title={t(`确认《${candidate.series_title}》为同剧`)} onClick={() => decide(candidate.series_id, row.series_id)}>{t("归为同剧 · ")}{candidate.series_title}</button>)}
              </div>
            </div>
          )}
        </div>
      </div>
    );

    if (mode === 'list') {
      return <li className={`history-row ${!isHead ? 'history-child' : ''}`} key={row.series_id}>
        <div className="history-archive-row">
          <div className="history-archive-info">
            <span className="history-cover-wrap history-archive-thumb" onClick={() => { if (active && !opening && !removing) resume(row); }}>
              <span className="history-cover history-cover-empty"><Play size={16} /></span>
              {activeCover && <img className="history-cover" src={activeCover} alt="" loading="lazy" onError={onCoverError} />}
            </span>
            <div className="history-copy">
              <div className="history-archive-title-row">
                <span className="history-name" title={row.series_title}>{hasUpdates && <span className="history-dot" role="img" aria-label={t("有更新")} />}{row.series_title}</span>
                {row.completed && <span className="history-completed-pill">{t("已看完")}</span>}
                {row.unreadEpisodes > 0 && <span className="history-update">{t("新增 ")}{t(row.unreadEpisodes)}{t(" 集")}</span>}
                {group.length > 1 && <span className="history-series-mini-pill">{t(`系列 ${group.length} 部`)}</span>}
              </div>
              <span className="history-archive-sub">
                {t(decisions[row.series_id] === null ? '独立显示 · 手动' : group.length > 1 && group.some(item => Object.hasOwn(decisions, item.series_id)) ? '手动分组' : '桌面 Studio 工作台')}
              </span>
            </div>
          </div>

          <div className="history-archive-progress">
            <div className="history-archive-progress-head">
              <span className="history-progress">{t("第 ")}{t(row.vid_index)}{t(" 集 / 共 ")}{t(row.total)}{t(" 集")}</span>
              <span className={`history-archive-pct${row.completed ? ' is-done' : ''}`}>{t(timeStr)} ({progressPct}%)</span>
            </div>
            <span className="history-progress-track" aria-hidden="true">
              <span className={`history-progress-fill${row.completed ? ' is-done' : ''}`} style={{ width: `${progressPct}%` }} />
            </span>
          </div>

          <div className="history-archive-time">
            <span>{t(watchedAt)}</span>
            <span className="history-archive-device">{t("本机记录")}</span>
          </div>

          <div className="history-archive-actions">
            <button className="history-resume" onClick={() => resume(row)} disabled={!active || !!opening || !!removing} aria-label={t(`继续观看 ${row.series_title} 第${row.vid_index}集${hasUpdates ? `，有更新${row.unreadEpisodes ? `，新增${row.unreadEpisodes}集` : '，发现疑似续作'}` : ''}`)}>
              <Play size={13} />{t(opening === row.series_id ? '打开中…' : row.completed ? '重温' : '播放')}
            </button>
            <button type="button" className="btn btn-outline btn-sm history-check" disabled={checking || !!checkingRow || !!removing || !!opening} aria-label={t(`检测《${row.series_title}》的更新`)} title={t("只检测这一条观看记录")} onClick={() => checkRow(row)}>
              <RefreshCw size={13} className={checkingRow === row.series_id ? 'spin' : ''} />
            </button>
            <button type="button" className="btn btn-outline btn-sm history-remove" disabled={!!removing || !!opening || !!checkingRow} aria-label={t(`移除观看记录《${row.series_title}》`)} title={t("仅移除观看记录，不删除视频文件")} onClick={() => remove(row)}>{t(removing === row.series_id ? '移除中…' : '移除')}</button>
          </div>
        </div>
        {relatedBlock}
        {row.lastEpisodeCheckError && <p className="history-check-error">{t("分集更新检查未完成：")}{t(row.lastEpisodeCheckError)}</p>}
        {row.lastSequelCheckError && <p className="history-check-error">{t("续作检查未完成：")}{t(row.lastSequelCheckError)}</p>}
        {!row.lastEpisodeCheckError && !row.lastSequelCheckError && row.lastCheckError && <p className="history-check-error">{t("更新检查未完成：")}{t(row.lastCheckError)}</p>}
      </li>;
    }

    if (mode === 'poster') {
      const isCached = localIds.has(sid);
      const isRemoving = removing === row.series_id;
      return <article className={`history-poster-card ${!isHead ? 'history-child' : ''}${isRemoving ? ' is-removing' : ''}`} key={row.series_id}>
        <div className="history-poster-stage" onClick={() => { if (active && !opening && !removing) resume(row); }}>
          <CoverImage
            src={activeCover}
            alt={row.series_title}
            className="history-poster-img"
            fallback={<span className="history-cover history-cover-empty"><Play size={28} /></span>}
            onExhausted={onCoverError}
          />
          <span className="history-poster-scrim" aria-hidden="true" />
          <div className="history-poster-top">
            {row.unreadEpisodes > 0 ? (
              <span className="history-poster-badge is-red">{t(`新增 ${row.unreadEpisodes} 集`)}</span>
            ) : row.completed ? (
              <span className="history-poster-badge is-done">{t("已完结")}</span>
            ) : (
              <span className="history-poster-badge is-red">{t(`更新至第 ${row.total || row.vid_index || 1} 集`)}</span>
            )}
            <div className="history-poster-top-right">
              {isCached && <span className="history-poster-cached" title={t("已本地缓存")}><Download size={12} /></span>}
              {group.length > 1 && <span className="history-poster-series">{group.length}季</span>}
            </div>
          </div>
          <div className="history-poster-overlay">
            <button
              type="button"
              className="history-poster-play"
              onClick={e => { e.stopPropagation(); if (active && !opening && !removing) resume(row); }}
              disabled={!active || !!opening || !!removing}
              aria-label={t(`继续观看 ${row.series_title} 第${row.vid_index}集${hasUpdates ? `，有更新${row.unreadEpisodes ? `，新增${row.unreadEpisodes}集` : '，发现疑似续作'}` : ''}`)}
            >
              <Play size={15} />
              <span>{t(opening === row.series_id ? '打开中…' : row.completed ? '重新观看' : '继续播放')}</span>
            </button>
            <div className="history-poster-overlay-actions">
              <button
                type="button"
                className="history-poster-hover-btn"
                disabled={checking || !!checkingRow || !!removing || !!opening}
                aria-label={t(`检测《${row.series_title}》的更新`)}
                title={t("检测更新")}
                onClick={e => { e.stopPropagation(); checkRow(row); }}
              >
                <RefreshCw size={14} className={checkingRow === row.series_id ? 'spin' : ''} />
              </button>
              <button
                type="button"
                className="history-poster-hover-btn is-danger"
                disabled={!!removing || !!opening || !!checkingRow}
                aria-label={t(`移除观看记录《${row.series_title}》`)}
                title={t("移出剧库")}
                onClick={e => { e.stopPropagation(); remove(row); }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        </div>
        <div className="history-poster-body">
          <h3 className="history-poster-title" title={row.series_title}>
            {hasUpdates && <span className="history-dot" role="img" aria-label={t("有更新")} />}
            <span>{row.series_title}</span>
          </h3>
          <div className="history-poster-progress-row">
            <span>{t(row.completed ? `已看完 ${row.total} / ${row.total} 集` : `看到第 ${row.vid_index} / ${row.total} 集`)}</span>
            <strong className={row.completed ? 'is-done' : ''}>{progressPct}%</strong>
          </div>
          <span className="history-poster-track" aria-hidden="true">
            <span className={`history-poster-fill${row.completed ? ' is-done' : ''}`} style={{ width: `${progressPct}%` }} />
          </span>
          <div className="history-poster-meta">
            <span>{t(watchedAt)}</span>
            <span>{t(isCached ? '已缓存' : 'Studio')}</span>
          </div>
        </div>
        {relatedBlock}
      </article>;
    }

    return <article className={`history-card ${!isHead ? 'history-child' : ''}`} key={row.series_id}>
      <div className="history-card-top">
        <div className="history-card-stage" onClick={() => { if (active && !opening && !removing) resume(row); }}>
          <span className="history-cover history-cover-empty"><Play size={26} /></span>
          {activeCover && <img className="history-card-img" src={activeCover} alt="" decoding="async" onError={onCoverError} />}
          <span className="history-card-scrim" aria-hidden="true" />
          <div className="history-card-badges">
            <span className="history-ep-badge">EP.{String(row.vid_index || 1).padStart(2, '0')}</span>
            {row.unreadEpisodes > 0 && <span className="history-update">{t("新增 ")}{t(row.unreadEpisodes)}{t(" 集")}</span>}
            {row.completed && <span className="history-completed-badge">{t("已看完")}</span>}
          </div>
          {(group.length > 1 || (isHead && sequels.length > 0)) && (
            <span className="history-card-series-pill">
              {group.length > 1 ? t(`系列 ${group.length} 部`) : t(`续作 ${sequels.length}`)}
            </span>
          )}
          <span className="history-card-timecode">{t(timeStr)}</span>
          <span className="history-card-track" aria-hidden="true"><span className="history-progress-fill" style={{ width: `${progressPct}%` }} /></span>
        </div>
        <div className="history-card-body">
          <div className="history-card-meta">
            <span>{t("最近观看 ")}{t(watchedAt)}</span>
            <span className="history-card-pct">{t("进度")} {progressPct}%</span>
          </div>
          <h3 className="history-name" title={row.series_title}>{hasUpdates && <span className="history-dot" role="img" aria-label={t("有更新")} />}{row.series_title}</h3>
          <div className="history-progress">{t("看到第 ")}{t(row.vid_index)}{t(" 集 / 共 ")}{t(row.total)}{t(" 集")}</div>
          {t(decisions[row.series_id] === null ? <span className="history-group-state">{t("独立显示 · 手动")}</span> : group.length > 1 && group.some(item => Object.hasOwn(decisions, item.series_id)) && <span className="history-group-state">{t("手动分组")}</span>)}
        </div>
      </div>
      <div className="history-card-footer">
        <div className="history-card-actions-main">
          <button className="history-resume" onClick={() => resume(row)} disabled={!active || !!opening || !!removing} aria-label={t(`继续观看 ${row.series_title} 第${row.vid_index}集${hasUpdates ? `，有更新${row.unreadEpisodes ? `，新增${row.unreadEpisodes}集` : '，发现疑似续作'}` : ''}`)}>
            <Play size={14} />{t(opening === row.series_id ? '打开中…' : `继续播放 (EP.${String(row.vid_index || 1).padStart(2, '0')})`)}
          </button>
          <button type="button" className="btn btn-outline btn-sm history-check" disabled={checking || !!checkingRow || !!removing || !!opening} aria-label={t(`检测《${row.series_title}》的更新`)} title={t("只检测这一条观看记录")} onClick={() => checkRow(row)}>
            <RefreshCw size={14} className={checkingRow === row.series_id ? 'spin' : ''} />
          </button>
          <button type="button" className="btn btn-outline btn-sm history-remove" disabled={!!removing || !!opening || !!checkingRow} aria-label={t(`移除观看记录《${row.series_title}》`)} title={t("仅移除观看记录，不删除视频文件")} onClick={() => remove(row)}>{t(removing === row.series_id ? '移除中…' : '移除')}</button>
        </div>
        {relatedBlock}
        {row.lastEpisodeCheckError && <p className="history-check-error">{t("分集更新检查未完成：")}{t(row.lastEpisodeCheckError)}</p>}
        {row.lastSequelCheckError && <p className="history-check-error">{t("续作检查未完成：")}{t(row.lastSequelCheckError)}</p>}
        {!row.lastEpisodeCheckError && !row.lastSequelCheckError && row.lastCheckError && <p className="history-check-error">{t("更新检查未完成：")}{t(row.lastCheckError)}</p>}
      </div>
    </article>;
  };

  return <section className="history-container" aria-labelledby="history-title">
    <div className="history-ambient-glow" aria-hidden="true" />
    <div className="history-header">
      <div className="history-header-main">
        <div className="history-meta-strip">
          <span className="studio-eyebrow is-red">WATCHLIST &amp; HISTORY</span>
          <span className="studio-live-pill">
            <span className="studio-live-dot" />
            <span>{t(`本机存档 · ${rows.length} 部`)}</span>
          </span>
          <span className="studio-station-id">SYNCED · 4K HDR MASTER</span>
        </div>
        <h1 id="history-title">{t("追剧与历史")} <span className="history-title-index">/ WATCHING &amp; HISTORY</span></h1>
        <p>{t("统一管理正在追更的短剧、本地缓存剧库与全端播放历史记录，支持断点续播与时间线回溯。")}</p>
      </div>
      <div className="history-tools">
        {hasActivePlayer && typeof onOpenPlayer === 'function' && (
          <button type="button" className="btn history-player-return-btn" onClick={onOpenPlayer}>
            <Play size={14} /><span>{t("回到剧场")}</span>
          </button>
        )}
        <div className="history-scope-dropdown" ref={scopeRef}>
          <button
            type="button"
            className="history-scope-trigger"
            aria-haspopup="listbox"
            aria-expanded={scopeOpen}
            aria-label={t("筛选与检测范围")}
            disabled={checking || !!checkingRow || loading}
            onClick={() => setScopeOpen(v => !v)}
          >
            <span>{t(SCOPE_OPTIONS.find(o => o.id === scope)?.label || '全部记录')}</span>
            <span className="history-scope-caret" aria-hidden="true">{scopeOpen ? '▴' : '▾'}</span>
          </button>
          {scopeOpen && (
            <div className="history-scope-menu" role="listbox" aria-label={t("筛选与检测范围")}>
              {SCOPE_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={scope === opt.id}
                  className={`history-scope-option${scope === opt.id ? ' is-active' : ''}`}
                  onClick={() => {
                    savePreferences({ ...preferences, scope: opt.id });
                    setScopeOpen(false);
                  }}
                >
                  <span>{t(opt.label)}</span>
                  {scope === opt.id && <span className="history-scope-check">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="btn history-sync-btn" onClick={checkUpdates} disabled={checking || !!checkingRow || loading || !rows.length}>
          <RefreshCw size={15} className={checking ? 'spin' : ''} />{t(checking ? '正在检查更新…' : '检查更新')}
        </button>
      </div>
    </div>

    <div className="history-kpi-grid" aria-label={t("追剧统计")}>
      <div className="history-kpi-card">
        <div className="history-kpi-copy">
          <span>{t("正在追更")}</span>
          <strong>{listedRows.length - completedCount} <small>{t("部未看完")}</small></strong>
        </div>
        <svg className="history-kpi-spark" fill="none" viewBox="0 0 64 32" aria-hidden="true">
          <path d="M2 28 L14 22 L26 24 L38 12 L50 16 L62 4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" />
        </svg>
      </div>
      <div className="history-kpi-card">
        <div className="history-kpi-copy">
          <span>{t("今日观看")}</span>
          <strong>{todayRows.length} <small>{t("部今日记录")}</small></strong>
        </div>
        <span className="history-kpi-icon is-coral" aria-hidden="true"><Check size={22} /></span>
      </div>
      <div className="history-kpi-card">
        <div className="history-kpi-copy">
          <span>{t("本地缓存剧库")}</span>
          <strong>{localLibraryList.length} <small>{t("部离线剧集")}</small></strong>
        </div>
        <span className="history-kpi-icon is-well" aria-hidden="true"><Download size={18} /></span>
      </div>
      <div className="history-kpi-card">
        <div className="history-kpi-copy">
          <span>{t("待看更新提醒")}</span>
          <strong className={updatesCount > 0 ? 'is-red' : ''}>{updatesCount} <small>{t("部有新集/续作")}</small></strong>
        </div>
        <span className={`history-kpi-icon ${updatesCount > 0 ? 'is-crimson' : 'is-well'}`} aria-hidden="true"><Bell size={20} /></span>
      </div>
    </div>

    <div className="history-filter-bar history-toolbar-card">
      <div className="history-filter" role="group" aria-label={t("观看进度筛选")}>
        {[
          ['all', '全部', listedRows.length],
          ['unfinished', '未看完', listedRows.length - completedCount],
          ['completed', '已看完', completedCount],
          ['cached', '本地缓存', cachedCount],
        ].map(([value, label, count]) => <button key={value} type="button" aria-pressed={filter === value} disabled={loading} onClick={() => setFilter(value)}>{t(label)} {t(count)}</button>)}
      </div>
      <div className="history-filter-right">
        <div className="history-search-wrap">
          <input
            ref={searchInputRef}
            type="search"
            className="input-field history-search-input"
            value={historyQuery}
            onChange={event => setHistoryQuery(event.target.value)}
            placeholder={t("检索剧库剧名或标签…")}
            aria-label={t("检索观看记录")}
          />
          <kbd className="history-search-kbd">Ctrl+F</kbd>
        </div>
        <label className="history-display-option" title={t("只调整当前列表；批量检测范围不变，也不会删除记录")}>
          <input type="checkbox" checked={hideLowSeasons} disabled={loading} onChange={event => savePreferences({ ...preferences, hideLowSeasons: event.target.checked })} />
          <span>{t("折叠同剧低季")}</span>
        </label>
        <div className="history-view-switch" role="group" aria-label={t("视图切换")}>
          <button type="button" className={viewMode === 'poster' ? 'active' : ''} onClick={() => setViewMode('poster')}>{t("剧库墙")}</button>
          <button type="button" className={viewMode === 'split' ? 'active' : ''} onClick={() => setViewMode('split')}>{t("工作台")}</button>
          <button type="button" className={viewMode === 'list' ? 'active' : ''} onClick={() => setViewMode('list')}>{t("列表")}</button>
        </div>
        <details className="history-rules-drawer">
          <summary>{t("检测与归组规则")}</summary>
          <div className="history-rules-body">
            <p className="history-hint">{t("运行期间自动检查新集；同一部剧的多个季会共用一次续作搜索，已看完的低季每 24 小时检测一次。不同剧号的新一季标为“疑似续作”。批量检测范围只决定本次检查哪些记录，不会隐藏记录或清除已有红点。同组续作和疑似同剧汇总到组头，子级红点仅表示新增分集。可在设置中关闭检测或开启系统通知。")}</p>
            <p className="history-hint">{t("按最近观看时间排序，检查更新不改变观看顺序。同组提醒汇总到首个可见记录。")}{t("按当前最后一集的片尾进度判断；隐藏低季后，计数仅代表列表中的季，旧记录可能显示未看完。")}</p>
          </div>
        </details>
      </div>
    </div>
    {error && <div className="history-error" role="alert"><span>{t(error)}</span><button className="btn btn-outline btn-sm" onClick={load}>{t("重新加载")}</button></div>}
    {status && <p className="history-hint" role="status">{t(status)}</p>}
    {checking && progress?.total > 0 && <p className="history-hint" role="status">{t("正在检查 ")}{t((progress.checked || 0) + (progress.failed || 0) + (progress.skipped || 0))} / {t(progress.total)}{t(progress.current ? `：${progress.current}` : '')}
    </p>}
    {t(loading ? <p role="status">{t("正在读取观看记录…")}</p> : !rows.length ? <div className="history-empty">
      <Clock size={30} /><h2>{t("还没有观看记录")}</h2><p>{t("真正开始播放后，短剧和进度会出现在这里。")}</p>
      <button className="btn btn-primary" onClick={() => onNavigate?.('browse')}>{t("去发现短剧")}</button>
    </div> : !filteredRows.length ? <div className="history-empty" role="status">
      <Clock size={30} /><h2>{t(normalizedQuery ? '没有匹配的观看记录' : emptyTitle)}</h2>
      <button type="button" className="btn btn-outline" onClick={() => { setFilter('all'); setHistoryQuery(''); }}>{t("查看全部")}</button>
    </div> : viewMode === 'list' ? (
      <ul className="history-list">{filteredRows.map(row => renderRowCard(row, 'list'))}</ul>
    ) : viewMode === 'poster' ? (
      <div className="history-sections">
        <div className="history-poster-grid">
          {filteredRows.map(row => renderRowCard(row, 'poster'))}
        </div>
        <footer className="history-status-footer">
          <div className="history-status-footer-left">
            <span className="history-status-live"><span className="studio-live-dot" />{t("本地监看记录正常")}</span>
            <span>{t(`共 ${rows.length} 部存档`)}</span>
            <span>{t(`已看完 ${completedCount} 部`)}</span>
            <span>{t(`本地缓存 ${localLibraryList.length} 部`)}</span>
          </div>
          <span>{t(`当前显示 ${filteredRows.length} 条记录`)}</span>
        </footer>
      </div>
    ) : (
      <div className="history-sections">
        {sections.map(section => {
          const useArchiveList = viewMode === 'split' && section.key === 'earlier';
          return (
            <section className="history-section" key={section.key}>
              <div className="history-section-head">
                <div className="history-section-title">
                  <span className={`history-section-dot${section.live ? ' live' : ''}`} />
                  <h2>{t(section.title)}</h2>
                  <span className="history-section-eyebrow">{useArchiveList ? 'CHRONOLOGICAL ARCHIVE' : section.eyebrow}</span>
                </div>
                <span className="history-section-count">{t(section.countLabel)}</span>
              </div>
              {useArchiveList ? (
                <div className="history-archive-box">
                  <div className="history-archive-head">
                    <span>{t("剧名与档案信息")}</span>
                    <span>{t("观看进度 / 集数")}</span>
                    <span>{t("最后播放时间")}</span>
                    <span className="history-archive-head-actions">{t("审片操作")}</span>
                  </div>
                  <ul className="history-list history-list-archive">
                    {section.items.map(row => renderRowCard(row, 'list'))}
                  </ul>
                </div>
              ) : (
                <div className="history-card-grid">
                  {section.items.map(row => renderRowCard(row, 'grid'))}
                </div>
              )}
            </section>
          );
        })}
        <footer className="history-status-footer">
          <div className="history-status-footer-left">
            <span className="history-status-live"><span className="studio-live-dot" />{t("本地监看记录正常")}</span>
            <span>{t(`共 ${rows.length} 部存档`)}</span>
            <span>{t(`已看完 ${completedCount} 部`)}</span>
          </div>
          <span>{t(`当前显示 ${filteredRows.length} 条记录`)}</span>
        </footer>
      </div>
    ))}
  </section>;
}

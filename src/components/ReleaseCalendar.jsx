import { t, useLanguage } from '../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { publicDateKey, readLocalLibrary, removeLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { AlertCircle, Bookmark, Check, CheckSquare, Film, Play, Plus, RefreshCw, Trash2 } from './icons';
import CoverImage from './CoverImage';
import FollowHubHeader from './follow/FollowHubHeader';
import './ReleaseCalendar.css';
import './studio-pages.css';

const NEW_RELEASES_CACHE_KEY = 'hongguo:new-releases-cache:v1';
const NEW_RELEASES_CACHE_TTL = 15 * 60 * 1000;
const FAV_BATCH_SIZE = 25;

function readCachedNewReleases() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = JSON.parse(window.localStorage.getItem(NEW_RELEASES_CACHE_KEY) || 'null');
    if (raw && Array.isArray(raw.items) && raw.items.length && Date.now() - (raw.ts || 0) < NEW_RELEASES_CACHE_TTL) {
      return raw.items;
    }
  } catch {}
  return null;
}

export default function ReleaseCalendar({
  onPlay,
  onNavigate,
  opening = '',
  active = true,
  liveQuery = '',
  onClearLiveQuery,
  followTab = '',
  onFollowTabChange,
  hideHubHeader = false,
}) {
  useLanguage();
  const hasCloudApi = typeof window !== 'undefined' && typeof window.electronAPI?.getAccountFavorites === 'function';
  const hasReservationsApi = typeof window !== 'undefined' && typeof window.electronAPI?.getAccountReservations === 'function';
  const hasNewReleasesApi = typeof window !== 'undefined' && typeof window.electronAPI?.getNewReleases === 'function';
  const [library, setLibrary] = useState(readLocalLibrary);
  const [viewMode, setViewMode] = useState(hasCloudApi ? 'favorites' : 'new'); // 'favorites' | 'new' | 'reservations'
  useEffect(() => {
    if (followTab === 'reservations') setViewMode('reservations');
    else if (followTab === 'new') setViewMode('new');
    else if (followTab === 'favorites' && hasCloudApi) setViewMode('favorites');
  }, [followTab, hasCloudApi]);
  const [genreFilter, setGenreFilter] = useState('all');
  const [newGenreFilter, setNewGenreFilter] = useState('all');
  const [batchManage, setBatchManage] = useState(false);
  const [batchSelected, setBatchSelected] = useState(new Set());
  const [batchRemoving, setBatchRemoving] = useState(false);
  const [addingId, setAddingId] = useState('');
  const [toast, setToast] = useState('');
  const [catalogCovers, setCatalogCovers] = useState(() => new Map());
  const [favVisible, setFavVisible] = useState(FAV_BATCH_SIZE);
  const sentinelRef = useRef(null);
  const toastTimerRef = useRef(null);
  const [cloudState, setCloudState] = useState({ signedIn: false, items: [], loading: false, error: '', loaded: false });
  const [resState, setResState] = useState({ signedIn: false, items: [], loading: false, error: '', loaded: false });
  const [newReleases, setNewReleases] = useState(() => {
    const cached = readCachedNewReleases();
    return { items: cached || [], loading: false, error: '', loaded: false, partial: false };
  });
  const cloudRequest = useRef(0);
  const resRequest = useRef(0);
  const newRequest = useRef(0);
  const lastLoadRef = useRef({ fav: 0, res: 0 });

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2400);
  };

  const [confirmClearRes, setConfirmClearRes] = useState(false);
  const confirmClearResTimerRef = useRef(null);
  useEffect(() => () => {
    clearTimeout(toastTimerRef.current);
    clearTimeout(confirmClearResTimerRef.current);
  }, []);

  const handleClearReservations = async () => {
    if (!window.electronAPI?.deleteAccountReservations) return;
    if (!confirmClearRes) {
      setConfirmClearRes(true);
      clearTimeout(confirmClearResTimerRef.current);
      confirmClearResTimerRef.current = setTimeout(() => setConfirmClearRes(false), 3000);
      return;
    }
    setConfirmClearRes(false);
    clearTimeout(confirmClearResTimerRef.current);
    try {
      const ids = filteredResItems.map(item => item.series_id).filter(Boolean);
      const res = await window.electronAPI.deleteAccountReservations(ids);
      if (res?.success === false) showToast(res.error || '取消预约失败');
      else { showToast('已取消全部预约'); loadReservations(true); }
    } catch (err) { showToast(err?.message || '取消预约失败'); }
  };

  const loadReservations = async (refresh = false) => {
    if (!window.electronAPI?.getAccountReservations) return;
    const version = ++resRequest.current;
    setResState(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const result = await window.electronAPI.getAccountReservations(refresh ? { __refresh: true } : undefined);
      if (version !== resRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '我的预约加载失败');
      setResState({
        signedIn: result.signedIn === true,
        items: result.signedIn && Array.isArray(result.results) ? result.results : [],
        loading: false,
        error: '',
        loaded: true,
      });
    } catch (failure) {
      if (version === resRequest.current) {
        setResState(prev => ({ ...prev, loading: false, loaded: true, error: failure.message || '我的预约加载失败' }));
      }
    }
  };

  const loadNewReleases = async (forceRefresh = false) => {
    if (!window.electronAPI?.getNewReleases) return;
    const version = ++newRequest.current;
    setNewReleases(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const result = await window.electronAPI.getNewReleases({ pages: 2, forceRefresh });
      if (version !== newRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '近期上新加载失败');
      const nextItems = Array.isArray(result.results) ? result.results : [];
      if (typeof window !== 'undefined' && window.localStorage && nextItems.length) {
        const snapshot = { ts: Date.now(), items: nextItems };
        setTimeout(() => {
          try {
            window.localStorage.setItem(NEW_RELEASES_CACHE_KEY, JSON.stringify(snapshot));
          } catch {}
        }, 0);
      }
      setNewReleases({
        items: nextItems,
        loading: false,
        error: '',
        loaded: true,
        partial: result.partial === true,
      });
    } catch (failure) {
      if (version === newRequest.current) {
        setNewReleases(prev => ({ ...prev, loading: false, loaded: true, error: failure.message || '近期上新加载失败' }));
      }
    }
  };

  const loadCloudFavorites = async (refresh = false) => {
    if (!window.electronAPI?.getAccountFavorites) return;
    const version = ++cloudRequest.current;
    setCloudState(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const result = await window.electronAPI.getAccountFavorites({ refresh });
      if (version !== cloudRequest.current) return;
      if (!result?.success) throw new Error(result?.error || '官方收藏加载失败');
      setCloudState({
        signedIn: result.signedIn === true,
        items: result.signedIn && Array.isArray(result.results) ? result.results : [],
        loading: false,
        error: '',
        loaded: true,
      });
    } catch (failure) {
      if (version === cloudRequest.current) {
        setCloudState(prev => ({ ...prev, loading: false, loaded: true, error: failure.message || '官方收藏加载失败' }));
      }
    }
  };

  useEffect(() => subscribeLocalLibrary(setLibrary), []);
  useEffect(() => {
    if (!active) return undefined;
    const now = Date.now();
    if (!cloudState.loaded || now - lastLoadRef.current.fav > 60_000) {
      lastLoadRef.current.fav = now;
      loadCloudFavorites(false);
    }
    if (hasReservationsApi && (!resState.loaded || now - lastLoadRef.current.res > 60_000)) {
      lastLoadRef.current.res = now;
      loadReservations();
    }
    return window.electronAPI?.onAccountUpdated?.(() => {
      lastLoadRef.current.fav = Date.now();
      lastLoadRef.current.res = Date.now();
      loadCloudFavorites(true);
      if (hasReservationsApi) loadReservations(true);
    });
  }, [active, hasReservationsApi, cloudState.loaded, resState.loaded]);

  useEffect(() => {
    if (!active || !hasNewReleasesApi) return;
    if (!newReleases.loaded && !newReleases.loading) loadNewReleases(false);
  }, [active, hasNewReleasesApi, newReleases.loaded, newReleases.loading]);

  useEffect(() => {
    if (!library.items.some(item => !item.cover) || !window.electronAPI?.getSeriesList) return;
    let cancelled = false;
    window.electronAPI.getSeriesList().then(items => {
      if (!cancelled && Array.isArray(items)) setCatalogCovers(new Map(items.map(item => [String(item.series_id), item.cover || ''])));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setFavVisible(FAV_BATCH_SIZE);
  }, [viewMode, genreFilter, liveQuery, cloudState.items.length]);

  useEffect(() => {
    if (viewMode !== 'favorites' || typeof IntersectionObserver === 'undefined') return undefined;
    const node = sentinelRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setFavVisible(value => value + FAV_BATCH_SIZE);
    }, { rootMargin: '480px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [viewMode, favVisible, cloudState.items.length, batchManage]);

  const rows = useMemo(() => library.items.map(item => ({ ...item, cover: item.cover || catalogCovers.get(item.id) || '', date: publicDateKey(item.published_at) })), [library.items, catalogCovers]);
  const fallbackRows = useMemo(() => [...rows].sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN')), [rows]);
  const todayNew = useMemo(() => newReleases.items.filter(item => item.released_today), [newReleases.items]);
  const favItems = useMemo(() => {
    const map = new Map();
    for (const item of cloudState.items) {
      const id = String(item?.series_id || item?.id || '');
      if (id) map.set(id, item);
    }
    for (const item of (library?.items || [])) {
      if (!item?.favorite) continue;
      const id = String(item.series_id || item.id || '');
      if (id && !map.has(id)) {
        map.set(id, {
          ...item,
          series_id: id,
          series_title: item.series_title || item.title || '',
          localFavorite: true,
        });
      }
    }
    return [...map.values()];
  }, [cloudState.items, library?.items]);
  const favIdSet = useMemo(() => new Set(favItems.map(it => String(it.series_id || it.id || ''))), [favItems]);

  const availableGenres = useMemo(() => {
    const counts = new Map();
    for (const item of favItems) {
      for (const tag of (Array.isArray(item?.tags) ? item.tags : [])) {
        const clean = String(tag || '').trim();
        if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name]) => name);
  }, [favItems]);

  const normalizedQuery = String(liveQuery || '').trim().toLowerCase();

  const filteredFavItems = useMemo(() => {
    return favItems.filter((item) => {
      if (genreFilter !== 'all') {
        const tags = Array.isArray(item?.tags) ? item.tags.map(v => String(v || '').trim()) : [];
        if (!tags.includes(genreFilter)) return false;
      }
      if (normalizedQuery) {
        const title = String(item?.series_title || item?.title || '').toLowerCase();
        const tags = (Array.isArray(item?.tags) ? item.tags : []).join(' ').toLowerCase();
        if (!title.includes(normalizedQuery) && !tags.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [favItems, genreFilter, normalizedQuery]);

  const visibleFavItems = filteredFavItems.slice(0, favVisible);

  const availableNewGenres = useMemo(() => {
    const counts = new Map();
    for (const item of newReleases.items) {
      for (const tag of (Array.isArray(item?.tags) ? item.tags : [])) {
        const clean = String(tag || '').trim();
        if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name]) => name);
  }, [newReleases.items]);

  const newItems = useMemo(() => {
    return newReleases.items.filter((item) => {
      if (newGenreFilter !== 'all') {
        const tags = Array.isArray(item?.tags) ? item.tags.map(v => String(v || '').trim()) : [];
        if (!tags.includes(newGenreFilter)) return false;
      }
      if (normalizedQuery) {
        const title = String(item?.series_title || item?.title || '').toLowerCase();
        const tags = (Array.isArray(item?.tags) ? item.tags : []).join(' ').toLowerCase();
        if (!title.includes(normalizedQuery) && !tags.includes(normalizedQuery)) return false;
      }
      return true;
    });
  }, [newReleases.items, newGenreFilter, normalizedQuery]);

  const filteredResItems = useMemo(() => {
    if (!normalizedQuery) return resState.items;
    return resState.items.filter((item) => {
      const title = String(item?.series_title || item?.title || '').toLowerCase();
      const tags = (Array.isArray(item?.tags) ? item.tags : []).join(' ').toLowerCase();
      return title.includes(normalizedQuery) || tags.includes(normalizedQuery);
    });
  }, [resState.items, normalizedQuery]);

  const refreshBusy = viewMode === 'favorites' ? cloudState.loading : (hasNewReleasesApi ? newReleases.loading : false);

  const switchView = (mode) => {
    if (mode === viewMode) return;
    setViewMode(mode);
    setBatchManage(false);
    setBatchSelected(new Set());
    setFavVisible(FAV_BATCH_SIZE);
  };

  const refreshCurrent = () => {
    if (viewMode === 'favorites') {
      loadCloudFavorites(true);
      if (hasNewReleasesApi) loadNewReleases(true);
      if (hasReservationsApi) loadReservations(true);
    } else if (hasNewReleasesApi) {
      loadNewReleases(true);
      if (hasReservationsApi) loadReservations(true);
    } else {
      setLibrary(readLocalLibrary());
    }
  };

  const toggleBatch = (sid) => {
    setBatchSelected(prev => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid); else next.add(sid);
      return next;
    });
  };

  const exitBatch = () => {
    setBatchManage(false);
    setBatchSelected(new Set());
  };

  const removeBatchFavorites = async () => {
    if (batchRemoving || !batchSelected.size || typeof window.electronAPI?.setAccountFavorite !== 'function') return;
    setBatchRemoving(true);
    let failed = 0;
    try {
      for (const seriesId of [...batchSelected]) {
        try {
          const result = await window.electronAPI.setAccountFavorite(seriesId, false);
          if (!result?.success) failed += 1;
        } catch {
          failed += 1;
        }
      }
      setBatchSelected(new Set());
      setBatchManage(false);
      await loadCloudFavorites(true);
      if (failed) setCloudState(prev => ({ ...prev, error: `有 ${failed} 部收藏移除失败，请稍后重试` }));
      else showToast('已从我的片单移除选中剧集');
    } finally {
      setBatchRemoving(false);
    }
  };

  const toggleShelfFavorite = async (item, e) => {
    if (e) e.stopPropagation();
    const sid = String(item?.series_id || item?.id || '');
    if (!sid || addingId) return;
    if (!cloudState.signedIn) {
      showToast('请先登录红果账号后再加入云端片单');
      onNavigate?.('account');
      return;
    }
    if (typeof window.electronAPI?.setAccountFavorite !== 'function') return;
    const exists = favIdSet.has(sid);
    setAddingId(sid);
    try {
      const result = await window.electronAPI.setAccountFavorite(sid, !exists);
      if (!result?.success) throw new Error(result?.error || '操作失败');
      await loadCloudFavorites(true);
      showToast(exists ? `已移出片单：《${item.series_title || item.title}》` : `已加入我的片单：《${item.series_title || item.title}》`);
    } catch (failure) {
      showToast(failure?.message || '操作失败，请重试');
    } finally {
      setAddingId('');
    }
  };

  const playItem = (item) => {
    const sid = String(item?.series_id || item?.id || '');
    if (!sid || !onPlay || opening || !active) return;
    onPlay({ seriesId: sid, title: item.series_title || item.title });
  };

  const posterMeta = (item) => {
    const ep = Number(item?.episode_count) || 0;
    const tag = Array.isArray(item?.tags) && item.tags.length ? item.tags[0] : '';
    return [ep > 0 ? `全 ${ep} 集` : '', tag].filter(Boolean).join(' · ');
  };

  const renderAlert = (message, retry) => (
    <div className="flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-[13px]" role="alert">
      <AlertCircle size={17} />
      <p className="flex-1 m-0">{t(message)}</p>
      <button type="button" className="px-3 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white text-xs cursor-pointer" onClick={retry}>{t('重试')}</button>
    </div>
  );

  const renderPosterCard = (item, { batchCapable = false, badge = '', meta = '', onRemove = null, rawImage = false, showAddShelf = false } = {}) => {
    const sid = String(item?.series_id || item?.id || '');
    const title = item?.series_title || item?.title || '';
    const ep = Number(item?.episode_count) || 0;
    const checked = batchSelected.has(sid);
    const inBatch = batchCapable && batchManage;
    const canPlay = !!onPlay && active && !opening && item?.online !== false && item?.playable !== false;
    const inShelf = favIdSet.has(sid);

    const activate = () => {
      if (inBatch) { toggleBatch(sid); return; }
      if (!canPlay) return;
      playItem(item);
    };

    return (
      <article
        key={sid}
        onClick={activate}
        className="rs-poster-card drama-card group flex flex-col gap-2.5 cursor-pointer"
      >
        <div className={`rs-poster-frame relative aspect-[3/4] rounded-2xl overflow-hidden bg-white/[0.04] border ${checked ? 'border-[var(--cinema-accent)]/70 ring-2 ring-[var(--cinema-accent)]/50' : 'border-white/[0.06]'}`}>
          {rawImage ? (
            item?.cover ? (
              <CoverImage
                src={item.cover}
                alt={title}
                thumbWidth={320}
                className="rs-poster-img w-full h-full object-cover"
                fallback={<div className="w-full h-full flex items-center justify-center bg-white/[0.04] text-white/55"><Film size={26} /></div>}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-white/[0.04] text-white/55"><Film size={26} /></div>
            )
          ) : (
            <CoverImage
              src={item?.cover}
              alt={title}
              className="rs-poster-img w-full h-full object-cover"
              fallback={<div className="w-full h-full flex items-center justify-center bg-white/[0.04] text-white/55"><Film size={26} /></div>}
            />
          )}
          <div className="rs-poster-scrim absolute inset-0 bg-gradient-to-t from-[#0B0D11]/45 via-transparent to-black/15" aria-hidden="true" />
          {inBatch && (
            <div className="absolute top-3 right-3 z-20" onClick={(event) => event.stopPropagation()}>
              <input
                type="checkbox"
                className="rs-batch-check w-5 h-5 rounded border border-white/25 accent-[var(--cinema-accent)]"
                checked={checked}
                onChange={() => toggleBatch(sid)}
                aria-label={t(`选择《${title}》`)}
              />
            </div>
          )}
          {showAddShelf && !inBatch && (
            <button
              type="button"
              disabled={addingId === sid}
              onClick={(event) => toggleShelfFavorite(item, event)}
              className={`absolute top-3 right-3 px-2.5 py-1 rounded-full border text-[11px] font-medium transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] z-10 cursor-pointer ${
                inShelf
                  ? 'bg-[var(--cinema-accent)]/85 border-[var(--cinema-accent)] text-[var(--action-on-primary)]'
                  : 'bg-black/60 border-white/15 text-white/90 hover:bg-[var(--cinema-accent)] hover:border-[var(--cinema-accent)] hover:text-[var(--action-on-primary)] md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100'
              }`}
            >
              {inShelf ? t('✓ 已在片单') : t('+ 片单')}
            </button>
          )}
          {onRemove && !inBatch && !showAddShelf && (
            <button
              type="button"
              aria-label={t(`移除《${title}》`)}
              title={t('仅移除日历记录，不删除视频文件')}
              className="rs-remove-btn absolute top-3 right-3 z-20"
              onClick={(event) => { event?.stopPropagation?.(); onRemove(); }}
            >
              <Trash2 size={14} />
            </button>
          )}
          {(badge || ep > 0) && (
            <div className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-black/55 border border-white/10 font-label-sm text-label-sm text-white/90 tabular-nums">
              {badge || `EP.${ep}`}
            </div>
          )}
          {!inBatch && (
            <button
              type="button"
              aria-label={t(`播放《${title}》`)}
              disabled={!canPlay}
              className="studio-press absolute inset-0 m-auto w-12 h-12 rounded-full bg-[var(--action-primary)] text-[var(--text-on-gold)] flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 shadow-2xl border-0 cursor-pointer disabled:opacity-0"
              onClick={(event) => { event?.stopPropagation?.(); playItem(item); }}
            >
              <Play size={20} style={{ fill: 'currentColor' }} />
            </button>
          )}
          {opening === sid && <span className="release-studio-opening">{t('打开中…')}</span>}
        </div>
        <div className="px-1 flex flex-col gap-0.5 min-w-0">
          <h3 title={title} className="font-title-md text-[13px] font-semibold text-white leading-snug line-clamp-2 min-h-[2.6em] m-0">{title}</h3>
          {meta && <p className="font-label-sm text-[11px] font-medium text-white/60 truncate tabular-nums m-0 transition-colors duration-200 group-hover:text-white/75">{meta}</p>}
        </div>
      </article>
    );
  };

  const renderCompactSpotlight = (item, idx) => {
    const sid = String(item.series_id || '');
    const title = item.series_title || '';
    const ep = Number(item.episode_count) || 0;
    const tags = Array.isArray(item.tags) ? item.tags.slice(0, 1).join('') : '';
    const meta = [ep > 0 ? `全 ${ep} 集` : '', tags].filter(Boolean).join(' · ');
    return (
      <div
        key={`spot-${sid}`}
        onClick={() => playItem(item)}
        className="group relative rounded-xl overflow-hidden bg-white/[0.04] border border-white/[0.08] hover:border-white/20 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] h-24 cursor-pointer"
      >
        {item.cover && (
          <CoverImage
            src={item.cover}
            alt={title}
            loading="eager"
            className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            fallback={null}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0D11]/95 via-[#0B0D11]/65 to-transparent" aria-hidden="true" />
        <div className="relative z-10 h-full px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 text-[10px] font-label-sm text-[var(--cinema-accent-text)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--cinema-accent)]" />
              {t('今日首发')}
            </span>
            <h3 title={title} className="text-[13.5px] font-semibold text-white leading-snug line-clamp-2 mt-0.5 m-0">{title}</h3>
            {meta && <p className="text-[11px] text-white/60 tabular-nums truncate m-0">{meta}</p>}
          </div>
          <button
            type="button"
            disabled={!onPlay || !active || !!opening}
            onClick={(event) => { event?.stopPropagation?.(); playItem(item); }}
            title={t('立即播放')}
            aria-label={t(`播放《${title}》`)}
            className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center shadow-lg transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] active:scale-95 cursor-pointer ${
              idx === 0
                ? 'bg-[var(--action-primary)] text-[var(--text-on-gold)] hover:bg-[var(--action-primary-hover)]'
                : 'bg-white/[0.12] text-white hover:bg-[var(--cinema-accent)] hover:text-[var(--action-on-primary)]'
            }`}
          >
            <Play size={16} style={{ fill: 'currentColor' }} />
          </button>
        </div>
      </div>
    );
  };

  const skeletonGrid = (count, colsClass = 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-4') => (
    <div className={`grid ${colsClass}`} aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="aspect-[3/4] rounded-2xl bg-white/[0.04] border border-white/[0.06] animate-pulse" />
      ))}
    </div>
  );

  const emptyState = (title, description, action = null) => (
    <div className="flex flex-col items-center justify-center py-12 text-center rounded-2xl bg-white/[0.02] border border-white/[0.06] px-4">
      <Bookmark size={34} className="text-white/55 mb-2" />
      <h3 className="text-title-md font-title-md text-white/85 m-0">{title}</h3>
      <p className="text-label-sm font-label-sm text-white/50 mt-1 max-w-md m-0">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );

  const railItems = newReleases.items.slice(0, 7);
  const railSpotlights = todayNew.slice(0, 2);
  const railSpotIds = new Set(railSpotlights.map(it => String(it.series_id)));
  const railList = railItems.filter(it => !railSpotIds.has(String(it.series_id))).slice(0, 5);

  return (
    <section className="stitch-page release-studio-page px-4 md:px-6 lg:px-7 pb-6 pt-2 max-w-[1680px] w-full mx-auto flex flex-col gap-4">
      {/* Hub header：桌面端由 App.jsx 共享渲染唯一实例以保证 4-Tab 滑块丝滑；「发现 → 新剧」保持独立无 Tab 页头。 */}
      {onFollowTabChange && followTab !== 'new' && !hideHubHeader ? (
        <FollowHubHeader
          active={followTab === 'reservations' ? 'reservations' : 'favorites'}
          onSelect={onFollowTabChange}
          title="追剧"
          subtitle={t(followTab === 'reservations' ? '查看预约与近 7 天首发短剧。' : '同步红果账号收藏，管理我的片单。')}
          actions={(
            <>
              {viewMode === 'favorites' && cloudState.signedIn && (
                <button
                  type="button"
                  className={`whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-full border font-label-md text-label-md transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${batchManage ? 'bg-[#d80812]/[0.14] border-[#d80812]/45 text-[#f5323b]' : 'bg-[#17140f] border-[#2e281f] text-white/85 hover:border-white/20 hover:text-white'}`}
                  aria-pressed={batchManage}
                  onClick={() => {
                    if (batchManage) { exitBatch(); return; }
                    setBatchSelected(new Set());
                    setBatchManage(true);
                  }}
                >
                  <CheckSquare size={16} />
                  <span>{t('批量管理')}</span>
                </button>
              )}
              <button
                type="button"
                className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#17140f] border border-[#2e281f] text-white/85 font-label-md text-label-md hover:border-white/20 hover:text-white transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                disabled={refreshBusy}
                onClick={refreshCurrent}
              >
                <RefreshCw size={15} className={refreshBusy ? 'spin' : ''} />
                <span>{t(refreshBusy ? '同步中…' : '刷新同步')}</span>
              </button>
            </>
          )}
        />
      ) : onFollowTabChange && followTab !== 'new' && hideHubHeader ? (
        <div className="min-h-[36px] flex flex-wrap items-center justify-end gap-3">
          {viewMode === 'favorites' && cloudState.signedIn && (
            <button
              type="button"
              className={`whitespace-nowrap inline-flex items-center gap-1.5 h-9 px-4 rounded-full border font-label-md text-label-md transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${batchManage ? 'bg-[#d80812]/[0.14] border-[#d80812]/45 text-[#f5323b]' : 'bg-[#17140f] border-[#2e281f] text-white/85 hover:border-white/20 hover:text-white'}`}
              aria-pressed={batchManage}
              onClick={() => {
                if (batchManage) { exitBatch(); return; }
                setBatchSelected(new Set());
                setBatchManage(true);
              }}
            >
              <CheckSquare size={16} />
              <span>{t('批量管理')}</span>
            </button>
          )}
          <button
            type="button"
            className="whitespace-nowrap inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#17140f] border border-[#2e281f] text-white/85 font-label-md text-label-md hover:border-white/20 hover:text-white transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            disabled={refreshBusy}
            onClick={refreshCurrent}
          >
            <RefreshCw size={15} className={refreshBusy ? 'spin' : ''} />
            <span>{t(refreshBusy ? '同步中…' : '刷新同步')}</span>
          </button>
        </div>
      ) : followTab === 'new' ? (
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3 min-w-0">
          <h1 className="font-display text-[22px] leading-none font-bold text-[#f5f5f7] tracking-[-0.02em] m-0">{t('新剧')}</h1>
          <p className="text-xs text-white/50 m-0 truncate">{t('近 7 天首发短剧与近期上新剧单。')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#141418] border border-white/[0.12] text-white/85 font-label-md text-label-md hover:bg-white/[0.10] hover:border-white/[0.20] hover:text-white transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            disabled={refreshBusy}
            onClick={refreshCurrent}
          >
            <RefreshCw size={14} className={refreshBusy ? 'spin' : ''} />
            <span>{t(refreshBusy ? '同步中…' : '刷新同步')}</span>
          </button>
        </div>
      </header>
      ) : (
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight m-0">{t('收藏与上新')}</h1>
          <p className="text-xs md:text-sm text-white/50 mt-1 m-0">{t('同步红果 App 收藏片单与近 7 天首发短剧')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 rounded-full bg-white/[0.04] border border-white/[0.08]" role="group" aria-label={t('视图切换')}>
            <button
              type="button"
              className={`whitespace-nowrap px-5 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 tabular-nums ${viewMode === 'favorites' ? 'bg-white/[0.14] text-white shadow-sm' : 'bg-transparent text-white/55 hover:text-[var(--text-primary)]'}`}
              aria-pressed={viewMode === 'favorites'}
              onClick={() => switchView('favorites')}
            >
              {t('我的片单')}{cloudState.signedIn || favItems.length ? ` ${favItems.length}` : ''}
            </button>
            <button
              type="button"
              className={`whitespace-nowrap px-5 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 tabular-nums ${viewMode === 'new' ? 'bg-white/[0.14] text-white shadow-sm' : 'bg-transparent text-white/55 hover:text-[var(--text-primary)]'}`}
              aria-pressed={viewMode === 'new'}
              onClick={() => switchView('new')}
            >
              {t('近期上新')}{newReleases.items.length ? ` ${newReleases.items.length}` : ''}
            </button>
          </div>
          {viewMode === 'favorites' && cloudState.signedIn && (
            <button
              type="button"
              className={`whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-full border font-label-md text-label-md transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] cursor-pointer ${batchManage ? 'bg-white/[0.14] border-white/[0.24] text-white' : 'bg-[#141418] border-white/[0.12] text-white/85 hover:border-white/20 hover:text-white'}`}
              aria-pressed={batchManage}
              onClick={() => {
                if (batchManage) { exitBatch(); return; }
                setBatchSelected(new Set());
                setBatchManage(true);
              }}
            >
              <CheckSquare size={16} />
              <span>{t('批量管理')}</span>
            </button>
          )}
          <button
            type="button"
            className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#17140f] border border-[#2e281f] text-white/85 font-label-md text-label-md hover:border-white/20 hover:text-white transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            disabled={refreshBusy}
            onClick={refreshCurrent}
          >
            <RefreshCw size={15} className={refreshBusy ? 'spin' : ''} />
            <span>{t(refreshBusy ? '同步中…' : '刷新同步')}</span>
          </button>
        </div>
      </header>
      )}

      {viewMode === 'favorites' ? (
          <section className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-1 h-4 rounded-full bg-[#f5323b]" />
                <h2 className="font-headline-sm text-headline-sm text-[#f5f5f7] m-0">{t('我的收藏片单')}</h2>
                <span className="font-label-sm text-label-sm text-white/50 tabular-nums ml-1">
                  {t(`共 ${filteredFavItems.length} 部精选`)}
                </span>
              </div>
              {availableGenres.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setGenreFilter('all')}
                    className={`px-3 py-1 rounded-full text-[12px] font-medium border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] whitespace-nowrap cursor-pointer ${
                      genreFilter === 'all'
                        ? 'bg-white/[0.14] text-white border-white/[0.24] font-semibold'
                        : 'text-white/60 hover:text-white bg-[#141418] border-white/[0.10] hover:border-white/20'
                    }`}
                  >
                    {t('全部')}
                  </button>
                  {availableGenres.map((genre) => (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => setGenreFilter(genre)}
                      className={`px-3 py-1 rounded-full text-[12px] font-medium border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] whitespace-nowrap cursor-pointer ${
                        genreFilter === genre
                          ? 'bg-white/[0.14] text-white border-white/[0.24] font-semibold'
                          : 'text-white/60 hover:text-white bg-[#141418] border-white/[0.10] hover:border-white/20'
                      }`}
                    >
                      {genre}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {cloudState.error && renderAlert(cloudState.error, () => loadCloudFavorites(true))}
            {!cloudState.signedIn && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-white/75">
                <span>{t('当前展示本机追剧收藏；登录红果账号可自动同步云端书架。')}</span>
                {onNavigate && (
                  <button
                    type="button"
                    className="px-3.5 py-1 rounded-full bg-[var(--cinema-accent)] hover:bg-[var(--cinema-accent-hover)] text-[var(--action-on-primary)] text-[11px] font-semibold transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] cursor-pointer"
                    onClick={() => onNavigate('account')}
                  >
                    {t('去登录同步')}
                  </button>
                )}
              </div>
            )}
            {cloudState.loading && !favItems.length ? (
              skeletonGrid(10)
            ) : !filteredFavItems.length ? (
              cloudState.error && !favItems.length ? null :
              emptyState(
                t(favItems.length ? '没有找到匹配的短剧' : '暂无追剧收藏'),
                t(favItems.length ? '尝试更换搜索关键词或切换题材筛选' : '在发现页或播放页点击「+ 追剧」，或登录红果账号同步云端收藏。'),
                favItems.length ? (
                  <button
                    type="button"
                    className="px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs cursor-pointer"
                    onClick={() => { setGenreFilter('all'); onClearLiveQuery?.(); }}
                  >
                    {t('重置筛选')}
                  </button>
                ) : null,
              )
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-4" id="poster-grid">
                  {visibleFavItems.map(item => renderPosterCard(item, { batchCapable: true, meta: posterMeta(item) }))}
                </div>
                {favVisible < filteredFavItems.length && <div ref={sentinelRef} className="h-px w-full" aria-hidden="true" />}
              </>
            )}
          </section>
      ) : viewMode === 'reservations' ? (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-4 rounded-full bg-[#f5323b]" />
              <h2 className="font-headline-sm text-headline-sm text-[#f5f5f7] m-0">{t('我的预约')}</h2>
              <span className="font-label-sm text-label-sm text-white/50 tabular-nums">
                {t(`共 ${filteredResItems.length} 部`)}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              {window.electronAPI?.deleteAccountReservations && filteredResItems.length > 0 && (
                <button
                  type="button"
                  className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                    confirmClearRes
                      ? 'bg-[var(--action-primary)] border-[var(--action-primary)] text-[var(--action-on-primary)]'
                      : 'bg-white/[0.06] border-white/[0.12] text-white/85 hover:bg-[var(--danger-soft)] hover:border-[var(--danger-soft-border)] hover:text-[var(--text-danger)]'
                  }`}
                  onClick={handleClearReservations}
                >
                  {t(confirmClearRes ? '再次点击确认清空' : '清空预约')}
                </button>
              )}
              <button
                type="button"
                className="whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--surface-panel)] border border-[var(--border-subtle)] text-white/85 text-xs font-medium hover:bg-white/[0.10] hover:border-white/[0.20] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                disabled={resState.loading}
                onClick={() => loadReservations(true)}
              >
                <RefreshCw size={14} className={resState.loading ? 'spin' : ''} />
                <span>{t(resState.loading ? '刷新中…' : '刷新同步')}</span>
              </button>
            </div>
          </div>
          {hasReservationsApi && resState.error && renderAlert(resState.error, () => loadReservations(true))}
          {!resState.signedIn && hasReservationsApi && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-white/75">
              <span>{t('登录红果账号后可同步你在 App 里的预约片单。')}</span>
              {onNavigate && (
                <button
                  type="button"
                  className="px-3.5 py-1 rounded-full bg-[#d80812] hover:bg-[#e50914] text-white text-[11px] font-semibold transition-colors cursor-pointer"
                  onClick={() => onNavigate('account')}
                >
                  {t('去登录同步')}
                </button>
              )}
            </div>
          )}
          {resState.loading && !filteredResItems.length ? (
            skeletonGrid(14, 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-4')
          ) : !filteredResItems.length ? (
            resState.error ? null :
            emptyState(
              t(resState.items.length ? '没有找到匹配的预约' : '暂无预约短剧'),
              t(resState.items.length ? '尝试更换搜索关键词' : '在「新剧」或剧集详情里点击预约，上线后会出现在这里。'),
              onNavigate ? (
                <button
                  type="button"
                  className="px-4 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs cursor-pointer"
                  onClick={() => onNavigate('new')}
                >
                  {t('去逛新剧')}
                </button>
              ) : null,
            )
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-4">
              {filteredResItems.map(item => {
                const badge = item.online
                  ? t('已上线')
                  : (item.publishAt > 0 ? new Date(item.publishAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : t('预约'));
                return renderPosterCard(item, {
                  badge,
                  meta: item.online ? t('已上线可播放') : t('待播预约'),
                });
              })}
            </div>
          )}
        </section>
      ) : hasNewReleasesApi ? (
        <>
          <section className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <span className="w-1 h-4 rounded-full bg-[#f5323b]" />
                <h2 className="font-headline-sm text-headline-sm text-[#f5f5f7] m-0">{t('近 7 天上新剧单')}</h2>
                <span className="font-label-sm text-label-sm text-white/50 tabular-nums">
                  {t(`共 ${newItems.length} 部`)}{todayNew.length > 0 ? ` · ${t(`今日 ${todayNew.length} 部`)}` : ''}
                </span>
              </div>
              {availableNewGenres.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setNewGenreFilter('all')}
                    className={`px-3 py-1 rounded-full text-[12px] font-medium border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] whitespace-nowrap cursor-pointer ${
                      newGenreFilter === 'all'
                        ? 'bg-white/[0.14] text-white border-white/[0.24] font-semibold'
                        : 'text-white/60 hover:text-white bg-[#141418] border-white/[0.10] hover:border-white/20'
                    }`}
                  >
                    {t('全部')}
                  </button>
                  {availableNewGenres.map((genre) => (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => setNewGenreFilter(genre)}
                      className={`px-3 py-1 rounded-full text-[12px] font-medium border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] whitespace-nowrap cursor-pointer ${
                        newGenreFilter === genre
                          ? 'bg-white/[0.14] text-white border-white/[0.24] font-semibold'
                          : 'text-white/60 hover:text-white bg-[#141418] border-white/[0.10] hover:border-white/20'
                      }`}
                    >
                      {genre}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {newReleases.error && renderAlert(newReleases.error, () => loadNewReleases(true))}
            {hasReservationsApi && resState.error && renderAlert(resState.error, () => loadReservations(true))}
            {newReleases.loading && !newItems.length ? skeletonGrid(14, 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-4') : !newItems.length ? (
              newReleases.error ? null :
              emptyState(
                t(newReleases.items.length ? '没有找到匹配的短剧' : '暂无近 7 天上新数据'),
                t(newReleases.items.length ? '尝试更换搜索关键词' : '稍后点击「刷新同步」重新拉取红果最新上线片单。'),
              )
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-4">
                {newItems.map(item => renderPosterCard(item, {
                  badge: item.released_today ? t('今日上架') : (item.episode_count > 0 ? `EP.${item.episode_count}` : ''),
                  meta: posterMeta(item),
                  showAddShelf: true,
                }))}
              </div>
            )}
          </section>
          {hasReservationsApi && filteredResItems.length > 0 && (
            <section className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-1 h-4 rounded-full bg-[var(--cinema-accent)]/80" />
                  <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('我的预约')}</h2>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-label-sm text-label-sm text-white/50">{t(`共 ${filteredResItems.length} 部`)}</span>
                  {window.electronAPI?.deleteAccountReservations && (
                    <button
                      type="button"
                      className={`whitespace-nowrap inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                        confirmClearRes
                          ? 'bg-[var(--action-primary)] border-[var(--action-primary)] text-[var(--action-on-primary)]'
                          : 'bg-white/[0.06] border-white/[0.12] text-white/85 hover:bg-[var(--danger-soft)] hover:border-[var(--danger-soft-border)] hover:text-[var(--text-danger)]'
                      }`}
                      onClick={handleClearReservations}
                    >
                      {t(confirmClearRes ? '再次点击确认清空' : '清空预约')}
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6">
                {filteredResItems.map(item => {
                  const badge = item.online
                    ? t('已上线')
                    : (item.publishAt > 0 ? new Date(item.publishAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : t('预约'));
                  return renderPosterCard(item, {
                    badge,
                    meta: item.online ? t('已上线可播放') : t('待播预约'),
                  });
                })}
              </div>
            </section>
          )}
        </>
      ) : (
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('上新日历')}</h2>
            </div>
            <span className="font-label-sm text-label-sm text-white/50">{t(`共 ${fallbackRows.length} 部`)}</span>
          </div>
          {library.error && renderAlert(library.error, () => setLibrary(readLocalLibrary()))}
          {!library.error && !fallbackRows.length ? (
            emptyState(
              t('还没有上新日历记录'),
              t('在「发现短剧」打开剧集并查看剧评后，该剧的首次公开日期会自动记录到这里。'),
            )
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6">
              {fallbackRows.map(item => renderPosterCard(item, {
                badge: item.date ? item.date.slice(5) : t('待补'),
                meta: item.date ? t(`首次公开 ${item.date}`) : t('公开日期待提供'),
                onRemove: () => setLibrary(removeLocalSeries(item.id)),
                rawImage: true,
              }))}
            </div>
          )}
        </section>
      )}

      {batchManage && viewMode === 'favorites' && (
        <div id="batch-action-bar" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 px-5 py-3 rounded-full bg-[var(--surface-panel)] border border-white/10 shadow-2xl">
          <div className="flex items-center gap-2 pr-2 border-r border-white/10">
            <span className="w-2 h-2 rounded-full bg-[var(--cinema-accent)]" />
            <span className="font-label-md text-label-md text-white whitespace-nowrap tabular-nums">
              {t('已选')} <span className="text-[#ff8b96]">{batchSelected.size}</span> {t('部')}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              id="batch-remove-btn"
              disabled={!batchSelected.size || batchRemoving}
              onClick={removeBatchFavorites}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--cinema-accent)]/85 hover:bg-[var(--cinema-accent)] text-[var(--action-on-primary)] font-label-md text-label-md transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed border-0 cursor-pointer"
            >
              <Trash2 size={15} />
              <span>{batchRemoving ? t('移除中…') : t('移出片单')}</span>
            </button>
            <button
              type="button"
              id="batch-cancel-btn"
              onClick={exitBatch}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white/85 font-label-md text-label-md transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 active:scale-95 cursor-pointer"
            >
              <span>{t('取消管理')}</span>
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-50 pointer-events-none" role="status">
          <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-full glass-panel shadow-2xl">
            <span className="w-2 h-2 rounded-full bg-[var(--cinema-accent)]" />
            <span className="text-xs font-medium text-white">{t(toast)}</span>
          </div>
        </div>
      )}
    </section>
  );
}

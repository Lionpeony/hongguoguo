import { t, useLanguage } from '../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { publicDateKey, readLocalLibrary, removeLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import CoverImage from './CoverImage';
import './ReleaseCalendar.css';

const NEW_RELEASES_CACHE_KEY = 'hongguo:new-releases-cache:v1';
const NEW_RELEASES_CACHE_TTL = 15 * 60 * 1000;
const FAV_BATCH_SIZE = 24;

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

export default function ReleaseCalendar({ onPlay, onNavigate, opening = '', active = true }) {
  useLanguage();
  const hasCloudApi = typeof window !== 'undefined' && typeof window.electronAPI?.getAccountFavorites === 'function';
  const hasReservationsApi = typeof window !== 'undefined' && typeof window.electronAPI?.getAccountReservations === 'function';
  const hasNewReleasesApi = typeof window !== 'undefined' && typeof window.electronAPI?.getNewReleases === 'function';
  const [library, setLibrary] = useState(readLocalLibrary);
  const [viewMode, setViewMode] = useState(hasCloudApi ? 'favorites' : 'new'); // 'favorites' | 'new'
  const [batchManage, setBatchManage] = useState(false);
  const [batchSelected, setBatchSelected] = useState(new Set());
  const [batchRemoving, setBatchRemoving] = useState(false);
  const [catalogCovers, setCatalogCovers] = useState(() => new Map());
  const [favVisible, setFavVisible] = useState(FAV_BATCH_SIZE);
  const sentinelRef = useRef(null);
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

  const loadReservations = async () => {
    if (!window.electronAPI?.getAccountReservations) return;
    const version = ++resRequest.current;
    setResState(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const result = await window.electronAPI.getAccountReservations();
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
      try {
        if (typeof window !== 'undefined' && window.localStorage && nextItems.length) {
          window.localStorage.setItem(NEW_RELEASES_CACHE_KEY, JSON.stringify({ ts: Date.now(), items: nextItems }));
        }
      } catch {}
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
    // 账号收藏/预约在 30 秒内复用已加载结果，避免每次切回都重新请求。
    const now = Date.now();
    if (!cloudState.loaded || now - lastLoadRef.current.fav > 30_000) {
      lastLoadRef.current.fav = now;
      loadCloudFavorites(false);
    }
    if (hasReservationsApi && (!resState.loaded || now - lastLoadRef.current.res > 30_000)) {
      lastLoadRef.current.res = now;
      loadReservations();
    }
    return window.electronAPI?.onAccountUpdated?.(() => {
      lastLoadRef.current.fav = Date.now();
      lastLoadRef.current.res = Date.now();
      loadCloudFavorites(true);
      if (hasReservationsApi) loadReservations();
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
    }).catch(() => {}); // Missing local metadata leaves the poster placeholder available.
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    setFavVisible(FAV_BATCH_SIZE);
  }, [viewMode, cloudState.items.length]);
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
  const favItems = cloudState.items;
  const visibleFavItems = favItems.slice(0, favVisible);
  const newItems = newReleases.items;
  const refreshBusy = viewMode === 'favorites' ? cloudState.loading : (hasNewReleasesApi ? newReleases.loading : false);
  const showSpotlight = hasNewReleasesApi && (todayNew.length > 0 || (!newReleases.loaded && !newReleases.error));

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
      if (hasReservationsApi) loadReservations();
    } else if (hasNewReleasesApi) {
      loadNewReleases(true);
      if (hasReservationsApi) loadReservations();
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
          const result = await window.electronAPI.setAccountFavorite({ seriesId, add: false });
          if (!result?.success) failed += 1;
        } catch {
          failed += 1;
        }
      }
      setBatchSelected(new Set());
      setBatchManage(false);
      await loadCloudFavorites(true);
      if (failed) setCloudState(prev => ({ ...prev, error: `有 ${failed} 部收藏移除失败，请稍后重试` }));
    } finally {
      setBatchRemoving(false);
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
      <span className="material-symbols-outlined text-lg">error</span>
      <p className="flex-1 m-0">{t(message)}</p>
      <button type="button" className="px-3 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white text-xs cursor-pointer" onClick={retry}>{t('重试')}</button>
    </div>
  );

  const renderPoster = (item, { batchCapable = false, badge = '', meta = '', onRemove = null, rawImage = false } = {}) => {
    const sid = String(item?.series_id || item?.id || '');
    const title = item?.series_title || item?.title || '';
    const ep = Number(item?.episode_count) || 0;
    const checked = batchSelected.has(sid);
    const inBatch = batchCapable && batchManage;
    const canPlay = !!onPlay && active && !opening;
    const activate = () => {
      if (inBatch) { toggleBatch(sid); return; }
      playItem(item);
    };
    return (
      <article
        key={sid}
        onClick={activate}
        className={`drama-card group relative aspect-[2/3] rounded-2xl overflow-hidden bg-white/[0.04] border transition-all duration-300 hover:scale-[1.03] hover:border-white/20 hover:shadow-2xl cursor-pointer ${checked ? 'border-rose-500/70 ring-2 ring-rose-500/50' : 'border-white/[0.06]'}`}
      >
        {rawImage ? (
          item?.cover ? (
            <img
              src={item.cover}
              alt={title}
              loading="lazy"
              className="w-full h-full object-cover"
              onError={(event) => { event.currentTarget.style.display = 'none'; }}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-white/[0.04] text-zinc-500"><span className="material-symbols-outlined text-3xl">movie</span></div>
          )
        ) : (
          <CoverImage
            src={item?.cover}
            alt={title}
            className="w-full h-full object-cover"
            fallback={<div className="w-full h-full flex items-center justify-center bg-white/[0.04] text-zinc-500"><span className="material-symbols-outlined text-3xl">movie</span></div>}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d11]/95 via-[#0b0d11]/20 to-transparent" aria-hidden="true" />
        {inBatch && (
          <div className="absolute top-3 right-3 z-20" onClick={(event) => event.stopPropagation()}>
            <input
              type="checkbox"
              className="rs-batch-check w-5 h-5 rounded border border-white/25"
              checked={checked}
              onChange={() => toggleBatch(sid)}
              aria-label={t(`选择《${title}》`)}
            />
          </div>
        )}
        {onRemove && !inBatch && (
          <button
            type="button"
            aria-label={t(`移除《${title}》`)}
            title={t('仅移除日历记录，不删除视频文件')}
            className="rs-remove-btn absolute top-3 right-3 z-20"
            onClick={(event) => { event?.stopPropagation?.(); onRemove(); }}
          >
            <span className="material-symbols-outlined text-base">delete</span>
          </button>
        )}
        {(badge || ep > 0) && (
          <div className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-black/50 backdrop-blur-md border border-white/10 font-label-sm text-label-sm text-zinc-200">
            {badge || `EP.${ep}`}
          </div>
        )}
        {!inBatch && (
          <button
            type="button"
            aria-label={t(`播放《${title}》`)}
            disabled={!canPlay}
            className="absolute inset-0 m-auto w-12 h-12 rounded-full bg-white text-[#0b0d11] flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all duration-200 shadow-2xl border-0 cursor-pointer disabled:opacity-0"
            onClick={(event) => { event?.stopPropagation?.(); playItem(item); }}
          >
            <span className="material-symbols-outlined is-filled text-2xl">play_arrow</span>
          </button>
        )}
        <div className="absolute bottom-3.5 left-3.5 right-3.5">
          <h3 className="font-title-md text-title-md text-white truncate m-0">《{title}》</h3>
          {meta && <p className="font-label-sm text-label-sm text-zinc-400 mt-1 m-0 truncate">{meta}</p>}
        </div>
        {opening === sid && <span className="release-studio-opening">{t('打开中…')}</span>}
      </article>
    );
  };

  const renderSpotlight = (item) => {
    const sid = String(item.series_id || '');
    const title = item.series_title || '';
    const ep = Number(item.episode_count) || 0;
    const tags = Array.isArray(item.tags) ? item.tags.slice(0, 2).join(' · ') : '';
    const meta = [ep > 0 ? `更新至 ${ep} 集` : '', tags].filter(Boolean).join(' · ');
    return (
      <div
        key={`spot-${sid}`}
        onClick={() => playItem(item)}
        className="group relative aspect-video rounded-2xl overflow-hidden bg-white/[0.04] border border-white/[0.08] shadow-2xl transition-all duration-300 hover:border-white/20 cursor-pointer"
      >
        <div className="absolute inset-0 bg-gradient-to-br from-[#2a1114] via-[#141518] to-[#0b0d11]" aria-hidden="true" />
        {item.cover && <CoverImage src={item.cover} alt={title} loading="eager" className="rs-spotlight-cover transform-gpu absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" fallback={null} />}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d11]/95 via-[#0b0d11]/35 to-transparent" aria-hidden="true" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0b0d11]/85 via-[#0b0d11]/25 to-transparent" aria-hidden="true" />
        <div className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/50 backdrop-blur-md border border-white/10 text-zinc-200 font-label-sm text-label-sm">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
          <span>{t('今日首发')}</span>
        </div>
        <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-headline-md text-headline-md text-white truncate m-0">《{title}》</h3>
            {meta && <p className="font-body-md text-body-md text-zinc-300 mt-1 m-0 truncate">{meta}</p>}
          </div>
          <button
            type="button"
            disabled={!onPlay || !active || !!opening}
            onClick={(event) => { event?.stopPropagation?.(); playItem(item); }}
            className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-white/10 backdrop-blur-md border border-white/15 text-white/90 font-label-md text-label-md hover:bg-[#e50914] hover:border-[#e50914] hover:text-white transition-all duration-200 shadow-xl active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <span className="material-symbols-outlined is-filled text-xl">play_arrow</span>
            <span>{opening === sid ? t('打开中…') : t('立即播放')}</span>
          </button>
        </div>
      </div>
    );
  };

  const skeletonGrid = (count) => (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="aspect-[2/3] rounded-2xl bg-white/[0.04] border border-white/[0.06] animate-pulse" />
      ))}
    </div>
  );

  const emptyState = (icon, title, description, action = null) => (
    <div className="release-studio-empty">
      <span className="material-symbols-outlined rs-empty-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );

  return (
    <section className="release-studio-page px-2 pb-14 pt-3 max-w-[1600px] w-full mx-auto flex flex-col gap-10">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div>
          <h1 className="font-headline-lg text-headline-lg text-white tracking-tight m-0">{t('收藏与上新')}</h1>
          <p className="font-body-md text-body-md text-zinc-400 mt-1.5 m-0">{t('同步红果 App 云端书架与近 7 天首发短剧')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 rounded-full bg-white/[0.04] backdrop-blur-xl border border-white/[0.08]" role="group" aria-label={t('视图切换')}>
            <button
              type="button"
              className={`whitespace-nowrap px-5 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-all duration-200 ${viewMode === 'favorites' ? 'bg-white/[0.14] text-white shadow-sm' : 'bg-transparent text-zinc-400 hover:text-white'}`}
              aria-pressed={viewMode === 'favorites'}
              onClick={() => switchView('favorites')}
            >
              {t('官方收藏')}{cloudState.signedIn || favItems.length ? ` ${favItems.length}` : ''}
            </button>
            <button
              type="button"
              className={`whitespace-nowrap px-5 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-all duration-200 ${viewMode === 'new' ? 'bg-white/[0.14] text-white shadow-sm' : 'bg-transparent text-zinc-400 hover:text-white'}`}
              aria-pressed={viewMode === 'new'}
              onClick={() => switchView('new')}
            >
              {t('近期上新')}{newItems.length ? ` ${newItems.length}` : ''}
            </button>
          </div>
          {viewMode === 'favorites' && cloudState.signedIn && (
            <button
              type="button"
              className={`whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-full backdrop-blur-xl border font-label-md text-label-md transition-all duration-200 active:scale-95 cursor-pointer ${batchManage ? 'bg-white/[0.12] border-white/30 text-white' : 'bg-white/[0.04] border-white/[0.08] text-zinc-200 hover:bg-white/[0.09]'}`}
              aria-pressed={batchManage}
              onClick={() => {
                if (batchManage) { exitBatch(); return; }
                setBatchSelected(new Set());
                setBatchManage(true);
              }}
            >
              <span className="material-symbols-outlined text-lg">checklist</span>
              <span>{t('批量管理')}</span>
            </button>
          )}
          <button
            type="button"
            className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] text-zinc-200 font-label-md text-label-md hover:bg-white/[0.09] transition-all duration-200 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            disabled={refreshBusy}
            onClick={refreshCurrent}
          >
            <span className={`material-symbols-outlined text-lg ${refreshBusy ? 'animate-spin' : ''}`}>refresh</span>
            <span>{t(refreshBusy ? '同步中…' : '刷新同步')}</span>
          </button>
        </div>
      </header>

      {showSpotlight && (
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-4 rounded-full bg-rose-500/80" />
              <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('今日上新 · 重点首推')}</h2>
            </div>
            <span className="font-label-sm text-label-sm text-zinc-400">
              {todayNew.length > 0 ? t(`${todayNew.length} 部重磅首发`) : 'SYNCING...'}
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {todayNew.length > 0
              ? todayNew.slice(0, 2).map(renderSpotlight)
              : Array.from({ length: 2 }, (_, index) => (
                <div key={`spot-skeleton-${index}`} className="aspect-video rounded-2xl bg-white/[0.04] border border-white/[0.06] animate-pulse" aria-hidden="true" />
              ))}
          </div>
        </section>
      )}

      {viewMode === 'favorites' ? (
        <section className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-4 rounded-full bg-rose-500/80" />
              <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('云端追剧书架')}</h2>
            </div>
            <span className="font-label-sm text-label-sm text-zinc-400">{t(`共 ${favItems.length} 部精选`)}</span>
          </div>
          {cloudState.error && renderAlert(cloudState.error, () => loadCloudFavorites(true))}
          {cloudState.loading && !favItems.length ? (
            skeletonGrid(10)
          ) : !cloudState.signedIn ? (
            emptyState(
              'bookmark',
              t('登录后同步红果官方收藏'),
              t('红果 App「我的 → 收藏」里的云端书架需要登录红果账号后读取，登录过程只在本机完成。'),
              onNavigate ? <button type="button" className="rs-empty-cta" onClick={() => onNavigate('account')}>{t('前往登录红果账号')}</button> : null,
            )
          ) : !favItems.length ? (
            emptyState(
              'bookmark',
              t('红果账号收藏夹为空'),
              t('在红果 App「我的 → 收藏」添加短剧后，点右上角「刷新同步」即可同步到这里。'),
            )
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6" id="poster-grid">
                {visibleFavItems.map(item => renderPoster(item, { batchCapable: true, meta: posterMeta(item) }))}
              </div>
              {favVisible < favItems.length && <div ref={sentinelRef} className="h-px w-full" aria-hidden="true" />}
            </>
          )}
        </section>
      ) : hasNewReleasesApi ? (
        <>
          <section className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-1 h-4 rounded-full bg-rose-500/80" />
                <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('近 7 天上新')}</h2>
              </div>
              <span className="font-label-sm text-label-sm text-zinc-400">
                {t(`共 ${newItems.length} 部`)}{todayNew.length > 0 ? ` · ${t(`今日 ${todayNew.length} 部`)}` : ''}
              </span>
            </div>
            {newReleases.error && renderAlert(newReleases.error, () => loadNewReleases(true))}
            {newReleases.loading && !newItems.length ? skeletonGrid(10) : !newItems.length ? (
              emptyState(
                'new_releases',
                t('暂无近 7 天上新数据'),
                t('稍后点击「刷新同步」重新拉取红果最新上线片单。'),
              )
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6">
                {newItems.map(item => renderPoster(item, { meta: posterMeta(item) }))}
              </div>
            )}
          </section>
          {hasReservationsApi && resState.items.length > 0 && (
            <section className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-1 h-4 rounded-full bg-rose-500/80" />
                  <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('我的预约')}</h2>
                </div>
                <span className="font-label-sm text-label-sm text-zinc-400">{t(`共 ${resState.items.length} 部`)}</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6">
                {resState.items.map(item => {
                  const badge = item.online
                    ? t('已上线')
                    : (item.publishAt > 0 ? new Date(item.publishAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : t('预约'));
                  return renderPoster(item, {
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
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-4 rounded-full bg-rose-500/80" />
              <h2 className="font-headline-sm text-headline-sm text-white m-0">{t('上新日历')}</h2>
            </div>
            <span className="font-label-sm text-label-sm text-zinc-400">{t(`共 ${fallbackRows.length} 部`)}</span>
          </div>
          {library.error && renderAlert(library.error, () => setLibrary(readLocalLibrary()))}
          {!library.error && !fallbackRows.length ? (
            emptyState(
              'calendar_month',
              t('还没有上新日历记录'),
              t('在「发现短剧」打开剧集并查看剧评后，该剧的首次公开日期会自动记录到这里。'),
            )
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6">
              {fallbackRows.map(item => renderPoster(item, {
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
        <div id="batch-action-bar" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 px-5 py-3 rounded-full bg-[#141518]/90 backdrop-blur-xl border border-white/10 shadow-2xl">
          <div className="flex items-center gap-2 pr-2 border-r border-white/10">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            <span className="font-label-md text-label-md text-white whitespace-nowrap">
              {t('已选')} <span className="text-rose-400">{batchSelected.size}</span> {t('部')}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              id="batch-remove-btn"
              disabled={!batchSelected.size || batchRemoving}
              onClick={removeBatchFavorites}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-rose-600/80 hover:bg-rose-600 text-white font-label-md text-label-md transition-all duration-200 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed border-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-base">delete</span>
              <span>{batchRemoving ? t('移除中…') : t('移除收藏')}</span>
            </button>
            <button
              type="button"
              id="batch-cancel-btn"
              onClick={exitBatch}
              className="whitespace-nowrap inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 font-label-md text-label-md transition-all duration-200 active:scale-95 cursor-pointer"
            >
              <span>{t('取消管理')}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

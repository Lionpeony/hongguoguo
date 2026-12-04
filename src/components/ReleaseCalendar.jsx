import { t, useLanguage } from '../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { publicDateKey, readLocalLibrary, removeLocalSeries, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { Film, Play, RefreshCw, Check } from './icons';
import CoverImage from './CoverImage';
import './ReleaseCalendar.css';

const NEW_RELEASES_CACHE_KEY = 'hongguo:new-releases-cache:v1';
const NEW_RELEASES_CACHE_TTL = 15 * 60 * 1000;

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
  const [viewMode, setViewMode] = useState(hasCloudApi ? 'favorites' : 'calendar'); // 'favorites' | 'calendar' | 'reservations'
  const [favoriteQuery, setFavoriteQuery] = useState('');
  const [favFilter, setFavFilter] = useState('all'); // 'all' | 'today' | tag
  const [favPage, setFavPage] = useState(1);
  const favSearchRef = useRef(null);
  const [chosenMonth, setChosenMonth] = useState('');
  const [batchManage, setBatchManage] = useState(false);
  const [batchSelected, setBatchSelected] = useState(new Set());
  const [catalogCovers, setCatalogCovers] = useState(() => new Map());
  const [cloudState, setCloudState] = useState({ signedIn: false, items: [], loading: false, error: '', loaded: false });
  const [resState, setResState] = useState({ signedIn: false, items: [], loading: false, error: '', loaded: false });
  const [newReleases, setNewReleases] = useState(() => {
    const cached = readCachedNewReleases();
    return { items: cached || [], loading: false, error: '', loaded: false, partial: false };
  });
  const cloudRequest = useRef(0);
  const resRequest = useRef(0);
  const newRequest = useRef(0);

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
    loadCloudFavorites(false);
    if (hasReservationsApi) loadReservations();
    return window.electronAPI?.onAccountUpdated?.(() => {
      loadCloudFavorites(true);
      if (hasReservationsApi) loadReservations();
    });
  }, [active, hasReservationsApi]);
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
  const rows = useMemo(() => library.items.map(item => ({ ...item, cover: item.cover || catalogCovers.get(item.id) || '', date: publicDateKey(item.published_at) })), [library.items, catalogCovers]);
  const dated = rows.filter(item => item.date).sort((a, b) => b.date.localeCompare(a.date));
  const months = [...new Set(rows.filter(item => item.date).map(item => item.date.slice(0, 7)))].sort().reverse();
  const month = months.includes(chosenMonth) ? chosenMonth : months[0] || '';
  const monthItems = rows.filter(item => item.date.startsWith(`${month}-`)).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'zh-CN'));
  const days = [...new Set(monthItems.map(item => item.date))];
  const undated = rows.filter(item => !item.date);
  const todayNew = useMemo(() => newReleases.items.filter(item => item.released_today), [newReleases.items]);
  const recentNew = useMemo(() => newReleases.items.filter(item => !item.released_today), [newReleases.items]);
  const todayIds = useMemo(() => new Set(todayNew.map(it => String(it.series_id))), [todayNew]);
  const favTopTags = useMemo(() => {
    const counts = new Map();
    for (const item of cloudState.items) {
      for (const tag of (Array.isArray(item.tags) ? item.tags : [])) {
        const clean = String(tag || '').trim();
        if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => ({ name, count }));
  }, [cloudState.items]);
  const visibleFavorites = useMemo(() => {
    const q = favoriteQuery.trim().toLowerCase();
    return cloudState.items.filter(item => {
      if (q && !String(item.series_title || '').toLowerCase().includes(q)) return false;
      if (favFilter === 'today') return todayIds.has(String(item.series_id));
      if (favFilter !== 'all') return Array.isArray(item.tags) && item.tags.includes(favFilter);
      return true;
    });
  }, [cloudState.items, favoriteQuery, favFilter, todayIds]);
  const FAV_PAGE_SIZE = 24;
  const totalFavPages = Math.max(1, Math.ceil(visibleFavorites.length / FAV_PAGE_SIZE));
  const safeFavPage = Math.min(favPage, totalFavPages);
  const pagedFavorites = useMemo(() => {
    const start = (safeFavPage - 1) * FAV_PAGE_SIZE;
    return visibleFavorites.slice(start, start + FAV_PAGE_SIZE);
  }, [visibleFavorites, safeFavPage]);
  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onKeyDown = event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'f') {
        event.preventDefault();
        favSearchRef.current?.focus();
        favSearchRef.current?.select?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);
  const releaseCard = item => {
    const sid = String(item.series_id);
    return (
      <button
        key={sid}
        type="button"
        className="release-fav-card"
        disabled={!onPlay || !!opening || !active}
        onClick={() => onPlay?.({ seriesId: sid, title: item.series_title })}
        title={item.series_title}
      >
        <div className="release-fav-cover">
          {item.cover ? (
            <img src={item.cover} alt={item.series_title} loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />
          ) : (
            <span className="release-fav-fallback">{t("暂无海报")}</span>
          )}
          {item.released_today && <span className="release-new-badge">{t("今日上新")}</span>}
          {item.episode_count > 0 && <span className="release-fav-ep">{t(`共 ${item.episode_count} 集`)}</span>}
          {opening === sid && <span className="release-fav-opening">{t("打开中…")}</span>}
        </div>
        <div className="release-fav-title">{item.series_title}</div>
        {item.tags && item.tags.length > 0 && <div className="release-fav-tags">{item.tags.slice(0, 2).join(' · ')}</div>}
      </button>
    );
  };
  const row = item => <li key={item.id} className="release-row">
    <div className="release-poster" aria-hidden="true"><span>{t("暂无海报")}</span>{item.cover && <img key={item.cover} src={item.cover} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />}</div>
    <div className="release-title"><strong>{item.title}</strong><span>{t(item.date ? `首次公开 ${item.date}` : '暂无首次公开时间')}</span></div>
    <div className="release-row-actions">
      <button type="button" className="btn btn-sm btn-outline" aria-label={t(`移除《${item.title}》`)} title={t("仅移除日历记录，不删除视频文件")} onClick={() => setLibrary(removeLocalSeries(item.id))}>{t("移除")}</button>
      <button type="button" className="btn btn-sm" disabled={!onPlay || !!opening || !active} aria-label={t(`播放《${item.title}》`)} onClick={() => onPlay?.({ seriesId: item.id, title: item.title })}>{t(opening === item.id ? '打开中…' : '播放')}</button>
    </div>
  </li>;

  return <section className="h-full overflow-y-auto px-4 md:px-7 pb-10 pt-3 max-w-[1600px] w-full mx-auto flex flex-col gap-6">
    {/* Page Header & Segmented Controls */}
    <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
      <div>
        <h1 className="font-headline-lg text-headline-lg text-on-surface tracking-tight m-0">
          {t(viewMode === 'favorites' ? '收藏与上新' : viewMode === 'reservations' ? '我的预约' : '近期上新')}
        </h1>
        <p className="font-body-md text-body-md text-on-surface-variant mt-1 m-0">
          {t(viewMode === 'favorites'
            ? '同步红果 App 云端书架与近 7 天首发短剧'
            : '同步红果 App 近 7 天新上线短剧，按上线时间倒序排列')}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex p-1 rounded-full bg-surface-container-low border border-white/[0.08]" role="group" aria-label={t("视图切换")}>
          <button
            type="button"
            className={`px-4 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-all duration-200 ${viewMode === 'favorites' ? 'bg-primary-container text-on-primary-container shadow-md shadow-primary-container/25' : 'bg-transparent text-on-surface-variant hover:text-on-surface'}`}
            aria-pressed={viewMode === 'favorites'}
            onClick={() => setViewMode('favorites')}
          >
            {t("官方收藏")}{cloudState.signedIn ? ` ${t(cloudState.items.length)}` : ''}
          </button>
          <button
            type="button"
            className={`px-4 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-all duration-200 flex items-center gap-1.5 ${viewMode === 'calendar' ? 'bg-primary-container text-on-primary-container shadow-md shadow-primary-container/25' : 'bg-transparent text-on-surface-variant hover:text-on-surface'}`}
            aria-pressed={viewMode === 'calendar'}
            onClick={() => setViewMode('calendar')}
          >
            <span>{t("近期上新")}{newReleases.items.length > 0 ? ` ${t(newReleases.items.length)}` : dated.length > 0 ? ` ${t(dated.length)}` : ''}</span>
            {todayNew.length > 0 && <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px] font-bold">{t(`今日+${todayNew.length}`)}</span>}
          </button>
          {hasReservationsApi && (
            <button
              type="button"
              className={`px-4 py-1.5 rounded-full font-label-md text-label-md border-0 cursor-pointer transition-all duration-200 ${viewMode === 'reservations' ? 'bg-primary-container text-on-primary-container shadow-md shadow-primary-container/25' : 'bg-transparent text-on-surface-variant hover:text-on-surface'}`}
              aria-pressed={viewMode === 'reservations'}
              onClick={() => setViewMode('reservations')}
            >
              {t("我的预约")}{resState.signedIn ? ` ${t(resState.items.length)}` : ''}
            </button>
          )}
        </div>
        {viewMode === 'favorites' && cloudState.signedIn && (
          <>
            <button
              type="button"
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full backdrop-blur-md border font-label-md text-label-md cursor-pointer transition-all duration-200 active:scale-95 ${batchManage ? 'bg-primary-container/20 border-primary-container/60 text-primary' : 'bg-surface-container-low/80 border-white/[0.08] text-on-surface hover:bg-surface-container-high'}`}
              onClick={() => { setBatchManage(v => !v); setBatchSelected(new Set()); }}
            >
              <Check size={15} />
              <span>{t(batchManage ? `完成 (${batchSelected.size})` : '批量管理')}</span>
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-surface-container-low/80 backdrop-blur-md border border-white/[0.08] text-on-surface font-label-md text-label-md hover:bg-surface-container-high transition-all duration-200 active:scale-95 cursor-pointer"
              disabled={cloudState.loading}
              onClick={() => loadCloudFavorites(true)}
            >
              <RefreshCw size={15} className={cloudState.loading ? 'spin' : ''} />
              <span>{t(cloudState.loading ? '同步中…' : '刷新同步')}</span>
            </button>
          </>
        )}
      </div>
    </header>

    {/* Today's Premiere Bento Spotlight (今日上新 · 重点首推) */}
    {hasNewReleasesApi && viewMode === 'favorites' && (todayNew.length > 0 || (!newReleases.loaded && !newReleases.error)) && (
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-1.5 h-5 rounded-full bg-primary-container" />
            <h2 className="font-headline-sm text-headline-sm text-on-surface m-0">{t("今日上新 · 重点首推")}</h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-label-sm text-label-sm text-on-surface-variant">
              {todayNew.length > 0 ? t(`${todayNew.length} 部重磅首发`) : 'SYNCING...'}
            </span>
            <button type="button" className="px-3 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-label-md text-on-surface-variant hover:text-on-surface transition-all cursor-pointer" onClick={() => setViewMode('calendar')}>
              {t("查看全部 →")}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {todayNew.length > 0 ? todayNew.slice(0, 2).map(item => {
            const sid = String(item.series_id);
            return (
              <div
                key={`feat:${sid}`}
                onClick={() => onPlay?.({ seriesId: sid, title: item.series_title })}
                className="group relative h-[196px] xl:h-[214px] rounded-xl overflow-hidden bg-[#181818] border border-white/[0.08] shadow-xl transition-all duration-300 hover:border-primary-container/60 cursor-pointer"
              >
                {item.cover && (
                  <>
                    <div className="absolute inset-0 bg-cover bg-center blur-2xl scale-110 opacity-35" style={{ backgroundImage: `url("${item.cover}")` }} aria-hidden="true" />
                    <div
                      className="absolute inset-y-0 right-0 w-[44%] overflow-hidden pointer-events-none"
                      style={{ WebkitMaskImage: 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.85) 38%, black 100%)', maskImage: 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.85) 38%, black 100%)' }}
                      aria-hidden="true"
                    >
                      <CoverImage src={item.cover} alt={item.series_title} className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105" fallback={null} />
                    </div>
                  </>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-surface-container-lowest/95 via-surface-container-lowest/45 to-transparent" aria-hidden="true" />
                <div className="absolute inset-0 bg-gradient-to-r from-surface-container-lowest/95 via-surface-container-lowest/70 to-transparent" aria-hidden="true" />
                <div className="absolute top-3.5 left-4 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary-container/90 backdrop-blur-md text-on-primary-container font-label-sm text-label-sm shadow-lg">
                  <span className="w-1.5 h-1.5 rounded-full bg-on-primary-container animate-ping" />
                  <span>{t("今日首发")}</span>
                </div>
                <div className="absolute bottom-4 left-4 right-4 flex items-end justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="font-headline-md text-[20px] font-bold text-on-surface truncate m-0">《{item.series_title}》</h3>
                    <p className="font-body-md text-[12.5px] text-on-surface-variant mt-1 m-0 truncate">
                      {item.episode_count > 0 ? t(`更新至 ${item.episode_count} 集`) : ''}{item.tags?.length ? ` · ${item.tags.slice(0, 2).join(' · ')}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!onPlay || !!opening || !active}
                    onClick={(e) => { e.stopPropagation(); onPlay?.({ seriesId: sid, title: item.series_title }); }}
                    className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-on-surface text-surface-container-lowest font-label-md text-label-md font-bold hover:bg-primary-container hover:text-on-primary-container transition-all duration-200 shadow-lg active:scale-95 border-0 cursor-pointer"
                  >
                    <Play size={15} />
                    <span>{t(opening === sid ? '打开中…' : '立即播放')}</span>
                  </button>
                </div>
              </div>
            );
          }) : Array.from({ length: 2 }, (_, idx) => (
            <div className="h-[196px] xl:h-[214px] rounded-xl bg-surface-container-low animate-pulse border border-white/[0.06]" key={`feat-skel:${idx}`} aria-hidden="true" />
          ))}
        </div>
      </section>
    )}

    {viewMode === 'favorites' ? (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 py-1">
          <div className="flex items-center gap-2 flex-wrap" role="group" aria-label={t("收藏筛选")}>
            <button
              type="button"
              className={`px-3.5 py-1.5 rounded-full font-label-sm text-label-sm border-0 cursor-pointer transition-all ${favFilter === 'all' ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container-low/80 text-on-surface-variant hover:text-on-surface ring-1 ring-white/5'}`}
              onClick={() => { setFavFilter('all'); setFavPage(1); }}
            >
              {t(`全部 ${cloudState.items.length}`)}
            </button>
            {todayNew.length > 0 && (
              <button
                type="button"
                className={`px-3.5 py-1.5 rounded-full font-label-sm text-label-sm border-0 cursor-pointer transition-all ${favFilter === 'today' ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container-low/80 text-on-surface-variant hover:text-on-surface ring-1 ring-white/5'}`}
                onClick={() => { setFavFilter(prev => prev === 'today' ? 'all' : 'today'); setFavPage(1); }}
              >
                {t(`今日上新 (${todayNew.length})`)}
              </button>
            )}
            {favTopTags.map(tag => (
              <button
                key={tag.name}
                type="button"
                className={`px-3.5 py-1.5 rounded-full font-label-sm text-label-sm border-0 cursor-pointer transition-all ${favFilter === tag.name ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container-low/80 text-on-surface-variant hover:text-on-surface ring-1 ring-white/5'}`}
                onClick={() => { setFavFilter(prev => prev === tag.name ? 'all' : tag.name); setFavPage(1); }}
              >
                {tag.name}
              </button>
            ))}
          </div>
          <div className="relative flex items-center">
            <input
              ref={favSearchRef}
              type="search"
              className="w-56 bg-surface-container-lowest/90 text-on-surface placeholder:text-tertiary font-body-md text-[13px] pl-3.5 pr-12 py-1.5 rounded-full ring-1 ring-white/10 focus:ring-2 focus:ring-primary-container focus:outline-none"
              value={favoriteQuery}
              onChange={event => { setFavoriteQuery(event.target.value); setFavPage(1); }}
              placeholder={t("在官方收藏中检索剧名…")}
              aria-label={t("搜索官方收藏")}
              disabled={!cloudState.signedIn || !cloudState.items.length}
            />
            <kbd className="absolute right-2.5 px-1.5 py-0.5 rounded bg-surface-container-high text-[10px] text-tertiary pointer-events-none">Ctrl+F</kbd>
          </div>
        </div>

        {cloudState.error && <div className="release-error" role="alert"><p>{t(cloudState.error)}</p><button type="button" className="btn btn-sm" onClick={() => loadCloudFavorites(true)}>{t("重试")}</button></div>}
        {cloudState.loading && !cloudState.items.length ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-5" aria-busy="true">
            {Array.from({ length: 10 }, (_, idx) => (
              <div key={idx} className="aspect-[2/3] rounded-xl bg-surface-container-low animate-pulse border border-white/[0.06]" />
            ))}
          </div>
        ) : !cloudState.signedIn ? (
          <div className="release-empty">
            <h3>{t('登录后同步红果官方收藏')}</h3>
            <p>{t("红果 App「我的 → 收藏」里的云端书架需要登录红果账号后读取，登录过程只在本机完成。")}</p>
            {onNavigate && <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => onNavigate('account')}>{t("前往登录红果账号")}</button>}
          </div>
        ) : !cloudState.items.length ? (
          <div className="release-empty">
            <h3>{t("红果账号收藏夹为空")}</h3>
            <p>{t("在红果 App「我的 → 收藏」添加短剧后，点右上角「刷新同步」即可同步到这里。")}</p>
          </div>
        ) : !visibleFavorites.length ? (
          <div className="release-empty">
            <h3>{t("没有找到匹配的收藏")}</h3>
            <p>{t("换个关键词试试，或清空搜索条件查看全部官方收藏。")}</p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-1.5 h-5 rounded-full bg-primary-container" />
                <h2 className="font-headline-sm text-headline-sm text-on-surface m-0">{t("云端追剧书架")}</h2>
              </div>
              <span className="font-label-sm text-label-sm text-on-surface-variant">{t(`共 ${visibleFavorites.length} 部精选`)}</span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-5" id="poster-grid">
              {pagedFavorites.map(item => {
                const sid = String(item.series_id);
                const checked = batchSelected.has(sid);
                return (
                  <article
                    key={sid}
                    onClick={() => {
                      if (batchManage) {
                        setBatchSelected(prev => {
                          const next = new Set(prev);
                          if (next.has(sid)) next.delete(sid); else next.add(sid);
                          return next;
                        });
                        return;
                      }
                      if (onPlay && !opening && active) onPlay({ seriesId: sid, title: item.series_title });
                    }}
                    title={item.series_title}
                    className={`drama-card group relative aspect-[2/3] rounded-xl overflow-hidden bg-surface-container border transition-all duration-300 hover:scale-[1.03] hover:border-primary-container/70 hover:shadow-2xl cursor-pointer ${checked ? 'border-primary-container ring-2 ring-primary-container/50' : 'border-white/[0.06]'}`}
                  >
                    <CoverImage
                      src={item.cover}
                      alt={item.series_title}
                      className="w-full h-full object-cover"
                      fallback={<div className="w-full h-full flex items-center justify-center bg-surface-container-high text-tertiary"><Film size={24} /></div>}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-surface-container-lowest via-surface-container-lowest/20 to-transparent" aria-hidden="true" />
                    {batchManage && (
                      <div className="absolute top-3 right-3 z-20 w-5 h-5 rounded bg-surface-container-lowest/90 border border-white/25 flex items-center justify-center text-white">
                        {checked && <Check size={13} />}
                      </div>
                    )}
                    {item.episode_count > 0 && (
                      <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-surface-container-lowest/80 backdrop-blur-md border border-white/10 font-label-sm text-label-sm text-on-surface">
                        <span className="w-1.5 h-1.5 rounded-full bg-primary-container" />
                        <span>{t(`全 ${item.episode_count} 集`)}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      aria-label={t(`播放 ${item.series_title}`)}
                      className="absolute inset-0 m-auto w-12 h-12 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all duration-200 shadow-xl shadow-primary-container/40 border-0 cursor-pointer"
                      onClick={(e) => { e.stopPropagation(); onPlay?.({ seriesId: sid, title: item.series_title }); }}
                    >
                      <Play size={22} />
                    </button>
                    <div className="absolute bottom-3.5 left-3.5 right-3.5">
                      <h3 className="font-title-md text-title-md text-on-surface truncate m-0">《{item.series_title}》</h3>
                      <p className="font-label-sm text-label-sm text-on-surface-variant mt-0.5 m-0 truncate">
                        {[item.episode_count > 0 ? `全 ${item.episode_count} 集` : '', ...(Array.isArray(item.tags) ? item.tags.slice(0, 1) : [])].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    {opening === sid && <span className="release-fav-opening">{t("打开中…")}</span>}
                  </article>
                );
              })}
            </div>
            <div className="release-pagination-bar">
              <span className="release-pagination-info">
                <span className="release-featured-dot" />
                {t(`当前显示 ${(safeFavPage - 1) * FAV_PAGE_SIZE + 1}-${Math.min(safeFavPage * FAV_PAGE_SIZE, visibleFavorites.length)} · 共 ${visibleFavorites.length} 部`)}
              </span>
              {totalFavPages > 1 && (
                <div className="release-pagination-btns">
                  <button type="button" className="btn btn-outline btn-sm" disabled={safeFavPage <= 1} onClick={() => setFavPage(p => Math.max(1, p - 1))}>{t("上一页")}</button>
                  <span className="release-pagination-num">{safeFavPage} / {totalFavPages}</span>
                  <button type="button" className="btn btn-outline btn-sm" disabled={safeFavPage >= totalFavPages} onClick={() => setFavPage(p => Math.min(totalFavPages, p + 1))}>{t("下一页")}</button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    ) : viewMode === 'reservations' ? (
      <div className="release-cloud-favorites">
        <div className="release-toolbar release-toolbar-card">
          <span className="release-coverage" style={{ marginTop: 0 }}>
            {t(resState.loading && !resState.items.length
              ? '正在读取红果账号预约片单…'
              : `共 ${resState.items.length} 部预约剧集（已上线可直接点击播放）`)}
          </span>
          {resState.signedIn && (
            <button type="button" className="btn btn-outline btn-sm" disabled={resState.loading} onClick={() => loadReservations()}>
              {t(resState.loading ? '刷新中…' : '刷新预约')}
            </button>
          )}
        </div>
        {resState.error && <div className="release-error" role="alert"><p>{t(resState.error)}</p><button type="button" className="btn btn-sm" onClick={() => loadReservations()}>{t("重试")}</button></div>}
        {resState.loading && !resState.items.length ? (
          <div className="release-empty" role="status"><h3>{t('正在同步我的预约…')}</h3></div>
        ) : !resState.signedIn ? (
          <div className="release-empty">
            <h3>{t('登录后同步红果官方预约')}</h3>
            <p>{t("登录红果账号后可同步手机 App 中预约的待播新剧与已上线提醒。")}</p>
            {onNavigate && <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => onNavigate('account')}>{t("前往登录红果账号")}</button>}
          </div>
        ) : !resState.items.length ? (
          <div className="release-empty">
            <h3>{t('暂无预约剧集')}</h3>
            <p>{t("在红果 App 预约待播短剧后，点击右上角「刷新预约」即可同步到这里。")}</p>
          </div>
        ) : (
          <div className="release-fav-grid">
            {resState.items.map(item => {
              const sid = String(item.series_id);
              const dateLabel = item.publishAt > 0
                ? new Date(item.publishAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
                : '';
              return (
                <button
                  key={sid}
                  type="button"
                  className="release-fav-card"
                  disabled={!item.playable || !onPlay || !!opening || !active}
                  onClick={() => item.playable && onPlay?.({ seriesId: sid, title: item.series_title })}
                  title={item.series_title}
                >
                  <div className="release-fav-cover">
                    {item.cover ? (
                      <img src={item.cover} alt={item.series_title} loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />
                    ) : (
                      <span className="release-fav-fallback">{t("暂无海报")}</span>
                    )}
                    <span className="release-new-badge">{item.online ? t('已上线') : (dateLabel ? `${dateLabel} 上线` : t('待播预约'))}</span>
                    {item.episode_count > 0 && <span className="release-fav-ep">{t(`共 ${item.episode_count} 集`)}</span>}
                    {opening === sid && <span className="release-fav-opening">{t("打开中…")}</span>}
                  </div>
                  <div className="release-fav-title">{item.series_title}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    ) : (
      <>
        {hasNewReleasesApi ? (
          <div className="release-new-section">
            <div className="release-toolbar">
              <span className="release-coverage" style={{ marginTop: 0 }}>
                {t(newReleases.loading && !newReleases.items.length
                  ? '正在读取红果近 7 天上新片单…'
                  : `近 7 天共 ${newReleases.items.length} 部新剧（今日上新 ${todayNew.length} 部）`)}
              </span>
              <button type="button" className="btn btn-outline btn-sm" disabled={newReleases.loading} onClick={() => loadNewReleases(true)}>
                {t(newReleases.loading ? '刷新中…' : '刷新上新')}
              </button>
            </div>
            {newReleases.error && <div className="release-error" role="alert"><p>{t(newReleases.error)}</p><button type="button" className="btn btn-sm" onClick={() => loadNewReleases(true)}>{t("重试")}</button></div>}
            {todayNew.length > 0 && (
              <section className="release-new-group">
                <h3>{t("今日上新")} <span>{t(todayNew.length)} {t("部")}</span></h3>
                <div className="release-fav-grid">{todayNew.map(releaseCard)}</div>
              </section>
            )}
            {recentNew.length > 0 && (
              <section className="release-new-group">
                <h3>{t("近 7 天上新")} <span>{t(recentNew.length)} {t("部")}</span></h3>
                <div className="release-fav-grid">{recentNew.map(releaseCard)}</div>
              </section>
            )}
          </div>
        ) : (
          <>
            <p className="release-coverage">{t("已记录 ")}{t(rows.length)}{t(" 部 · 有公开日期 ")}{t(dated.length)}{t(" 部")}{t(dated.length > 0 ? ` · ${dated[dated.length - 1].date} 至 ${dated[0].date}` : '')}</p>
            {library.error && <div className="release-error" role="alert"><p>{t(library.error)}</p><button type="button" className="btn btn-sm" onClick={() => setLibrary(readLocalLibrary())}>{t("重新读取")}</button></div>}
            {months.length > 0 && (
              <div className="release-toolbar">
                <label className="release-month">{t("月份")}<select value={month} onChange={event => setChosenMonth(event.target.value)}>{months.map(value => <option key={value} value={value}>{t(value.slice(0, 4))}{t(" 年 ")}{t(Number(value.slice(5)))}{t(" 月")}</option>)}</select></label>
              </div>
            )}
            {!library.error && !rows.length && <div className="release-empty"><h3>{t('还没有上新日历记录')}</h3><p>{t("在「发现短剧」打开剧集并查看剧评后，该剧的首次公开日期会自动记录到这里。")}</p></div>}
            {days.map(day => <section className="release-day" key={day} aria-label={t(`${day} 首次公开`)}><h3><span>{t(Number(day.slice(8)))}</span><small>{t(Number(day.slice(5, 7)))}{t(" 月")}</small></h3><ul>{monthItems.filter(item => item.date === day).map(row)}</ul></section>)}
            {undated.length > 0 && <section className="release-undated"><h3>{t("公开日期待提供 ")}<span>{t(undated.length)}{t(" 部")}</span></h3><p>{t("这些剧集已浏览，但来源尚未返回首次公开日期。")}</p><ul>{undated.map(row)}</ul></section>}
          </>
        )}
      </>
    )}
  </section>;
}

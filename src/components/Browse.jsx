import { t, useLanguage } from '../i18n';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import useDialogKeyboard from './useDialogKeyboard';
import './Browse.css';
import './DiscoverStudio.css';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { Film, RefreshCw, ExternalLink, Play, Check, X, Search } from './icons';
import CoverImage from './CoverImage';
import { isSubmitKey, parseEpisodeRange } from './episodeRange';
import { rememberCatalogTitles } from '../searchHistory';
import RandomDrama from './RandomDrama';
import DiscoverFilterPopover from './discover/DiscoverFilterPopover';
import useSeriesSeasons, { extractSeasonBadge } from './useSeriesSeasons';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { readWatchAnchor, subscribeWatchAnchor, isFreshWatchAnchor } from './watchAnchor.mjs';

const PAGE_CACHE_TTL_MS = 60_000;
const LIST_TIMEOUT_MS = 25_000;
const PAGE_CACHE_KEY = 'hongguo.catalog.page.v1';
const CATALOG_CHANNEL_KEY = 'hongguo.catalog.channel.v1';
const PAGE_CACHE_MAX = 8;
const PAGE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// 观看历史封面常为 HEIC（Chromium 不解码），换成已验证的 JPEG 对象变体。
function watchCover(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (!/\.heic$/i.test(parsed.pathname)) return url;
    if (!/(^|\.)(fqnovelpic\.com|byteimg\.com)$/i.test(parsed.hostname)
      || !parsed.pathname.startsWith('/novel-pic/') || !parsed.pathname.includes('~')) return '';
    return `https://p3-novel.byteimg.com${parsed.pathname.split('~', 1)[0]}~tplv-shrink:640:0.image`;
  } catch (_) { return url; }
}

function readPageCacheFile() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const parsed = JSON.parse(localStorage.getItem(PAGE_CACHE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - PAGE_CACHE_MAX_AGE_MS;
    return parsed.filter(entry => entry && typeof entry.key === 'string' && Array.isArray(entry.results)
      && Number(entry.savedAt) >= cutoff).slice(0, PAGE_CACHE_MAX);
  } catch (_) { return []; }
}

function readPersistedPage(key) {
  return readPageCacheFile().find(entry => entry.key === key) || null;
}

function writePersistedPage(key, page) {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = readPageCacheFile().filter(entry => entry.key !== key);
    entries.unshift({ key, ...page });
    localStorage.setItem(PAGE_CACHE_KEY, JSON.stringify(entries.slice(0, PAGE_CACHE_MAX)));
  } catch (_) { /* quota or disabled storage: memory cache still works */ }
}

/**
 * Browse —— 分类淘剧
 *
 * 数据链路：
 *   独立来源目录 -> 卡片(series_id/剧名/封面/集数/标签)
 *   点卡片 -> 复用 search-resolve 拉全集并写入短剧档案
 *         -> 复用 get-series-episodes 拿到每集「已下载/下载中/未下载」状态
 *         -> 跳播放器 或 走既有批量下载
 */
const prewarmedSeriesIds = new Set();
function prewarmSeriesEpisodes(seriesId) {
  const sid = String(seriesId || '');
  if (!sid || prewarmedSeriesIds.has(sid) || typeof window.electronAPI?.getSeriesEpisodes !== 'function') return;
  prewarmedSeriesIds.add(sid);
  window.electronAPI.getSeriesEpisodes(sid).catch(() => { prewarmedSeriesIds.delete(sid); });
}

function PosterCard({ item, className = '', onOpen, onOpenDetail }) {
  const hoverTimer = useRef(null);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  return (
    <article
      className={`poster-card group relative aspect-[3/4] overflow-hidden bg-surface-container-low transition-all duration-300 ease-out hover:scale-[1.03] hover:ring-1 hover:ring-primary-container/70 hover:shadow-[0_6px_20px_var(--cinema-accent-glow)] cursor-pointer rounded-xl border border-white/[0.06] ${className}`}
      onMouseEnter={() => {
        clearTimeout(hoverTimer.current);
        hoverTimer.current = setTimeout(() => prewarmSeriesEpisodes(item.series_id), 180);
      }}
      onMouseLeave={() => clearTimeout(hoverTimer.current)}
      onClick={() => onOpen(item, true)}
      title={item.series_title}
    >
      <CoverImage
        src={item.cover}
        alt={item.series_title}
        className="w-full h-full object-cover object-top transition-transform duration-500 ease-out group-hover:scale-105"
        fallback={<div className="w-full h-full flex items-center justify-center bg-surface-container-high text-tertiary"><Film size={24} /></div>}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-surface-container-lowest via-surface-container-lowest/20 to-transparent" aria-hidden="true" />
      <button
        type="button"
        aria-label={t(`播放 ${item.series_title}`)}
        className="absolute bottom-14 right-3 w-10 h-10 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-300 ease-out hover:scale-110 shadow-xl shadow-primary-container/40 border-0 cursor-pointer"
        onClick={(e) => { e.stopPropagation(); onOpen(item, true); }}
      >
        <Play size={18} />
      </button>
      <div className="absolute bottom-0 inset-x-0 px-3.5 py-2.5 flex items-center justify-between gap-2 bg-gradient-to-t from-black/70 to-transparent backdrop-blur-sm">
        <h3 className="text-sm font-semibold text-white truncate m-0">{item.series_title}</h3>
        <span className="text-[11px] text-white/55 shrink-0">{item.episode_count > 0 ? t(`全 ${item.episode_count} 集`) : t(item.episode_label || '短剧')}</span>
      </div>
    </article>
  );
}

function Browse({ onNavigate, onSearchKeyword, active = true, liveQuery = '', onClearLiveQuery, onResumeEntry }) {
  useLanguage();
  const mobile = window.electronAPI.platform === 'android';
  const FilterContainer = mobile ? 'details' : 'div';
  const [selectingDownloads, setSelectingDownloads] = useState(false);
  const [source, setSource] = useState('hongguo');
  const [catalogChannel, setCatalogChannel] = useState(() => {
    try { return localStorage.getItem(CATALOG_CHANNEL_KEY) === 'web' ? 'web' : 'app'; }
    catch (_) { return 'app'; }
  });
  const appCatalog = source === 'hongguo' && catalogChannel === 'app';
  const { sources: mediaSources, revision: sourceRevision, loading: sourcesLoading, error: sourcesError } = useMediaSources();
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState(() => {
    if (window.electronAPI?.platform === 'android') return 'comic-drama';
    try { return localStorage.getItem(CATALOG_CHANNEL_KEY) === 'web' ? 'comic-drama' : 'all'; }
    catch (_) { return 'all'; }
  });
  const [genre, setGenre] = useState('');
  const [genresExpanded, setGenresExpanded] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [randomOpen, setRandomOpen] = useState(false);
  const [allLibraryOpen, setAllLibraryOpen] = useState(false);
  const [allLibraryClosing, setAllLibraryClosing] = useState(false);
  const [modalQuery, setModalQuery] = useState('');
  const [modalSort, setModalSort] = useState('default');
  const [modalGenresExpanded, setModalGenresExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const [completion, setCompletion] = useState('all');

  const [results, setResults] = useState([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 0, genres: [] });
  // 片库「加载更多」：在首屏批次之后追加的后续页。
  const [extraResults, setExtraResults] = useState([]);
  const [extraMeta, setExtraMeta] = useState(null);
  const [moreLoading, setMoreLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshNotice, setRefreshNotice] = useState('');
  const [unsupported, setUnsupported] = useState(false);
  const [sourceUrl, setSourceUrl] = useState('');

  // 详情抽屉 & 右侧常驻检视器
  const [detail, setDetail] = useState(null); // { series_id, series_title, cover, episodes: [...] }
  const [detailLoading, setDetailLoading] = useState(false);
  const [inspectedItem, setInspectedItem] = useState(null);
  const [inspectorData, setInspectorData] = useState(null);
  const { seasons: inspectedSeasons, loading: inspectedSeasonsLoading, reload: reloadInspectedSeasons } = useSeriesSeasons(inspectedItem?.series_id, { autoRemote: true });
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [inspectorSelected, setInspectorSelected] = useState(new Set());
  const [inspectorRange, setInspectorRange] = useState('');
  const [inspectorRangeError, setInspectorRangeError] = useState('');
  const [inspectorSubmitting, setInspectorSubmitting] = useState(false);
  const [inspectorEpPage, setInspectorEpPage] = useState(0);
  const [localLibrary, setLocalLibrary] = useState(() => {
    try { return readLocalLibrary(); } catch { return { items: [] }; }
  });
  const [continueList, setContinueList] = useState([]);
  const [continueTotal, setContinueTotal] = useState(0);
  const [feedAnchor, setFeedAnchor] = useState(() => { try { return readWatchAnchor(); } catch { return null; } });
  useEffect(() => subscribeWatchAnchor(setFeedAnchor), []);
  useEffect(() => { if (active) setFeedAnchor(readWatchAnchor()); }, [active]);
  useEffect(() => {
    try { return subscribeLocalLibrary(setLocalLibrary); } catch { return undefined; }
  }, []);
  useEffect(() => {
    if (mobile || !window.electronAPI?.getWatchHistory) return;
    let alive = true;
    const syncHistory = async () => {
      try {
        const res = await window.electronAPI.getWatchHistory();
        const list = Array.isArray(res) ? res : (Array.isArray(res?.results) ? res.results : (Array.isArray(res?.items) ? res.items : []));
        if (!alive) return;
        setContinueTotal(list.length);
        let top3 = list.slice(0, 3).map((item) => ({ ...item }));
        if (top3.length && window.electronAPI?.getSeriesList) {
          try {
            // 剧库封面缓存 60 秒，避免每次切回发现页都重新拉完整剧库。
            const cached = seriesCoverCache.current;
            if (!cached.map || Date.now() - cached.at > 60_000) {
              const sList = await window.electronAPI.getSeriesList();
              cached.map = new Map(Array.isArray(sList)
                ? sList.filter((s) => s?.series_id && s?.cover).map((s) => [String(s.series_id), s.cover])
                : []);
              cached.at = Date.now();
            }
            top3 = top3.map((row) => ({ ...row, cover: cached.map.get(String(row.series_id)) || row.cover }));
          } catch {}
        }
        if (alive) setContinueList(top3);
      } catch {}
    };
    syncHistory();
    const off = window.electronAPI.onWatchHistoryUpdated?.(syncHistory);
    return () => { alive = false; off?.(); };
  }, [mobile, active]);
  const inspectorRequest = useRef(0);
  const inspectorCache = useRef(new Map()).current;
  const [openingId, setOpeningId] = useState('');
  const [rangeInput, setRangeInput] = useState('');
  const [rangeError, setRangeError] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(new Set());
  const [submitting, setSubmitting] = useState(false);
  const detailRequest = useRef(0);
  const listRequest = useRef(0);
  const loadingRequest = useRef(0);
  const pageCache = useRef(new Map()).current;
  const discoveryPages = useRef(new Map()).current;
  const refreshFirstPage = useRef(false);
  const refreshToFirstPage = useRef(false);
  const viewRef = useRef({ source: '', category: '', channel: '', genre: '', page: 0 });
  const resultsRef = useRef(results);
  const seriesCoverCache = useRef({ at: 0, map: null });
  const listTimer = useRef(null);
  const toastTimer = useRef(null);
  resultsRef.current = results;

  const invalidateList = useCallback(() => {
    if (mobile) { detailRequest.current++; setOpeningId(''); }
    listRequest.current++;
    loadingRequest.current = 0;
    clearTimeout(listTimer.current);
    // A cleanup can invalidate a request without starting a replacement. Clear the
    // skeleton here; a subsequent loadList immediately claims the token and shows it again.
    setLoading(false);
  }, []);

  const cancelList = () => {
    invalidateList();
    loadingRequest.current = 0;
    setLoading(false);
    setError('已取消加载，可重新加载或切换分类。');
  };

  const closeDetail = useCallback(() => {
    detailRequest.current++;
    setDetail(null);
    setDetailLoading(false);
    setOpeningId('');
  }, []);

  const allLibraryTimer = useRef(null);
  const closeAllLibrary = useCallback(() => {
    setAllLibraryClosing(true);
    clearTimeout(allLibraryTimer.current);
    allLibraryTimer.current = setTimeout(() => {
      setAllLibraryOpen(false);
      setAllLibraryClosing(false);
    }, 240);
  }, []);
  const openAllLibrary = useCallback(() => {
    clearTimeout(allLibraryTimer.current);
    setAllLibraryClosing(false);
    setAllLibraryOpen(true);
  }, []);

  useEffect(() => { if (!active) { closeDetail(); setRandomOpen(false); } }, [active, closeDetail]);

  useEffect(() => () => {
    detailRequest.current++;
    invalidateList();
    clearTimeout(toastTimer.current);
    clearTimeout(allLibraryTimer.current);
  }, [invalidateList]);

  // 已下载统计（按 series_id -> 已下载集数）
  const [downloadedMap, setDownloadedMap] = useState({});
  const [toast, setToast] = useState(null);

  const showToast = useCallback((text, type = 'success') => {
    setToast({ text, type });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2500);
  }, []);

  const progressRequest = useRef(0);
  const loadDownloadedMap = useCallback(async (visibleIds) => {
    const requestId = ++progressRequest.current;
    try {
      const res = await window.electronAPI.getSeriesProgress();
      if (requestId !== progressRequest.current || !res?.success) return;
      const map = { ...(res.progress || {}) };
      setDownloadedMap(map);
      const known = new Set(visibleIds.map(String));
      const pendingVisible = (Array.isArray(res.pending) ? res.pending : [])
        .map(String)
        .filter((seriesId) => known.has(seriesId))
        .slice(0, 12);
      let cursor = 0;
      const worker = async () => {
        while (cursor < pendingVisible.length && requestId === progressRequest.current) {
          const seriesId = pendingVisible[cursor++];
          const warmed = await window.electronAPI.warmSeriesProgress(seriesId);
          if (requestId !== progressRequest.current || !warmed?.success) continue;
          map[String(seriesId)] = warmed.progress;
          setDownloadedMap({ ...map });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    } catch (_) {}
  }, []);

  const loadCategories = useCallback(async () => {
    try {
      const list = await window.electronAPI.browseCategories();
      if (Array.isArray(list) && list.length) {
        setCategories(list);
      }
    } catch (_) {}
  }, []);

  const loadList = useCallback(
    async (cat, gen, pg, forceRefresh = false) => {
      invalidateList();
      const request = listRequest.current;
      const channel = source === 'hongguo' ? catalogChannel : '';
      const key = JSON.stringify([sourceRevision, source, channel, cat, gen, pg]);
      const persistedKey = JSON.stringify([source, channel, cat, gen, pg]);
      const queryKey = JSON.stringify([source, channel, cat, gen]);
      const previousBatch = discoveryPages.get(queryKey);
      // First-page App cards are safe to show as a stale preview; page 2+ depends on a live cursor.
      const canPersist = !source.startsWith('custom:') && (!appCatalog || pg === 1);
      let cached = pageCache.get(key);
      if (!cached && canPersist) {
        cached = readPersistedPage(persistedKey);
        if (cached) pageCache.set(key, cached);
      }
      const sameView = viewRef.current.source === source && viewRef.current.category === cat && viewRef.current.channel === channel;
      const sameQuery = sameView && viewRef.current.genre === gen;
      const samePage = viewRef.current.page === pg;
      const resettingToFirstPage = forceRefresh && refreshToFirstPage.current;
      viewRef.current = { source, category: cat, channel, genre: gen, page: pg };
      // A stale App first page is a useful cold-start preview, but must not replace the
      // page the user is already on when refreshing another page or after an expired back.
      const useCached = cached && (!appCatalog || !sameView || samePage);
      const fallbackUrl = source === 'hongguo' && catalogChannel === 'web'
        ? `https://hongguoduanju.com/${cat.startsWith('hot-') ? 'rank' : 'category'}/${encodeURIComponent(cat)}${gen ? `/${encodeURIComponent(gen)}` : ''}${pg > 1 ? `?page=${pg}` : ''}` : '';
      setUnsupported(false);
      setError('');
      setRefreshNotice('');
      const previousResults = forceRefresh && !resettingToFirstPage && sameQuery && samePage && resultsRef.current.length
        ? resultsRef.current : null;
      // Keep the current grid during a genre/page refresh instead of replacing it with skeletons.
      if (useCached) {
        setResults(cached.results);
        setMeta({ ...cached.meta, page: pg });
        setSourceUrl(cached.sourceUrl || fallbackUrl);
      } else {
        setResults(prev => previousBatch?.results || (sameView ? prev : []));
        setMeta(prev => previousBatch?.meta || (sameView ? prev : { total: 0, totalPages: 0, genres: [] }));
        setSourceUrl(prev => sameView ? prev : fallbackUrl);
      }
      if (!forceRefresh && cached && !appCatalog && Date.now() - cached.savedAt < PAGE_CACHE_TTL_MS) {
        setLoading(false);
        return;
      }
      setLoading(true);
      // A new query or App first-page request may replace the old cursor chain even without forceRefresh.
      if ((!sameQuery && !previousBatch) || (appCatalog && (forceRefresh || pg === 1))) setMeta(prev => ({ ...prev, cursorExpired: true }));
      loadingRequest.current = request;
      listTimer.current = setTimeout(() => {
        // A cleanup can invalidate the request without starting another load (e.g. while
        // source metadata is still loading). Never leave the skeleton spinning forever.
        if (loadingRequest.current !== request) return;
        loadingRequest.current = 0;
        invalidateList();
        setLoading(false);
        setError(cached ? '刷新超时，仍显示上次片单；可重试或切换分类。' : '加载超时，请重试或切换分类。');
      }, LIST_TIMEOUT_MS);
      try {
        const res = await window.electronAPI.browseList({ source, category: cat, genre: gen, page: pg, forceRefresh,
          ...(source === 'hongguo' ? { catalogChannel } : {}), ...(appCatalog ? { catalogScope: 'browse' } : {}) });
        if (request !== listRequest.current) return;
        setSourceUrl(res?.sourceUrl || fallbackUrl);
        if (appCatalog && res?.code === 'APP_CURSOR') {
          setMeta(prev => ({ ...prev, cursorExpired: true }));
          throw new Error('分页记录已失效，请点击“刷新片单”返回第一页。');
        }
        if (!res?.success) throw new Error(res?.error || '来源暂时不可用');
        let combined = Array.isArray(res.results) ? res.results : [];
        let lastRes = res;
        let fetchedPg = pg;
        // 若单页返回片量过少（常见于 App 线路每页 7-12 部），自动补拉后续页凑足 20 部以上以铺满 5 列网格
        while (
          combined.length > 0
          && combined.length < 20
          && (lastRes.hasMore === true || (Number(lastRes.totalPages) > 0 && fetchedPg < Number(lastRes.totalPages)))
          && fetchedPg - pg < 2
        ) {
          fetchedPg += 1;
          try {
            const extra = await window.electronAPI.browseList({
              source, category: cat, genre: gen, page: fetchedPg, forceRefresh,
              ...(source === 'hongguo' ? { catalogChannel } : {}), ...(appCatalog ? { catalogScope: 'browse' } : {}),
            });
            if (request !== listRequest.current) return;
            if (!extra?.success || !Array.isArray(extra.results) || !extra.results.length) break;
            const seen = new Set(combined.map(it => String(it.series_id)));
            const fresh = extra.results.filter(it => !seen.has(String(it.series_id)));
            if (!fresh.length) break;
            combined = [...combined, ...fresh];
            lastRes = extra;
          } catch {
            break;
          }
        }
        const next = {
          results: combined,
          meta: {
            page: pg,
            lastPage: fetchedPg,
            total: lastRes.total || res.total || 0,
            totalPages: lastRes.totalPages || res.totalPages || 0,
            genres: (res.genres && res.genres.length) ? res.genres : (lastRes.genres || []),
            hasMore: lastRes.hasMore === true,
          },
          sourceUrl: res.sourceUrl || fallbackUrl,
          savedAt: Date.now(),
        };
        if (!next.results.length && (cached || previousBatch) && res.unsupported !== true) {
          throw new Error(res.emptyMessage || '来源这次没有返回片单，请稍后重试。');
        }
        rememberCatalogTitles(next.results);
        setResults(next.results);
        setMeta(next.meta);
        setSourceUrl(next.sourceUrl);
        if (next.results.length) {
          if (!cat.startsWith('hot-')) {
            discoveryPages.delete(queryKey);
            discoveryPages.set(queryKey, next);
            if (discoveryPages.size > 24) discoveryPages.delete(discoveryPages.keys().next().value);
          }
          refreshToFirstPage.current = false;
          if (resettingToFirstPage) {
            setRefreshNotice(`已重新获取 ${next.results.length} 部短剧，已返回第一页。`);
          } else if (forceRefresh && previousResults) {
            const sameOrder = previousResults.length === next.results.length
              && previousResults.every((item, index) => String(item.series_id) === String(next.results[index]?.series_id));
            setRefreshNotice(sameOrder
              ? cat.startsWith('hot-')
                ? `刷新完成：来源榜单顺序未变化（${next.results.length} 部）。`
                : `刷新完成：来源返回的短剧及顺序未变化（${next.results.length} 部）。`
              : `刷新完成：片单已更新（${next.results.length} 部）。`);
          }
          if (!appCatalog || pg === 1) {
            pageCache.delete(key);
            pageCache.set(key, next);
            if (canPersist) writePersistedPage(persistedKey, next);
            if (pageCache.size > 24) pageCache.delete(pageCache.keys().next().value);
          }
        } else {
          if (!appCatalog) pageCache.delete(key);
          setUnsupported(res.unsupported === true);
          setError(res.emptyMessage || '这一页没有取到内容，可重新加载或换分类。');
        }
      } catch (e) {
        if (request !== listRequest.current) return;
        setError(`${sameView && !sameQuery ? '加载失败，仍显示切换前片单' : cached ? '刷新失败，仍显示上次片单' : '加载失败'}：${e.message || '请重试'}`);
      } finally {
        if (loadingRequest.current === request) {
          loadingRequest.current = 0;
          clearTimeout(listTimer.current);
          setLoading(false);
        }
      }
    },
    [invalidateList, source, sourceRevision, catalogChannel, appCatalog, pageCache, discoveryPages]
  );

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    if (!active) return;
    void loadDownloadedMap(results.map(item => item.series_id));
    return () => { progressRequest.current++; };
  }, [active, results, loadDownloadedMap]);

  useEffect(() => {
    invalidateList(); closeDetail(); pageCache.clear(); discoveryPages.clear();
    refreshFirstPage.current = false;
    refreshToFirstPage.current = false;
    setGenre(''); setPage(1); setResults([]); setMeta({ total: 0, totalPages: 0, genres: [] });
    setRefreshNotice('');
    if (!mediaSources.some(item => item.id === source)) { setSource('hongguo'); setCategory('comic-drama'); }
  }, [sourceRevision, mediaSources, invalidateList, closeDetail, discoveryPages]);

  useEffect(() => {
    if (active && !sourcesLoading && mediaSources.some(item => item.id === source)) {
      const forceRefresh = refreshFirstPage.current;
      refreshFirstPage.current = false;
      loadList(category, genre, page, forceRefresh);
    }
    return invalidateList;
  }, [active, category, genre, page, loadList, sourcesLoading, mediaSources, invalidateList]);

  const refreshList = () => {
    if (appCatalog && page > 1) {
      invalidateList();
      refreshFirstPage.current = true;
      refreshToFirstPage.current = true;
      setPage(1);
    } else {
      return loadList(category, genre, page, true);
    }
  };

  const retryList = () => meta.cursorExpired
    ? refreshList()
    : loadList(category, genre, page, !appCatalog);

  const switchCatalogChannel = (next) => {
    if (!['app', 'web'].includes(next) || next === catalogChannel) return;
    invalidateList(); closeDetail();
    refreshFirstPage.current = false;
    refreshToFirstPage.current = false;
    setCatalogChannel(next);
    if (next === 'web' && category === 'all') setCategory('comic-drama');
    setGenre(''); setPage(1); setCompletion('all');
    setResults([]); setMeta({ total: 0, totalPages: 0, genres: [] });
    setSourceUrl(''); setError(''); setRefreshNotice(''); setUnsupported(false);
    try { localStorage.setItem(CATALOG_CHANNEL_KEY, next); } catch (_) { /* selection still works for this launch */ }
  };

  const switchSource = (next) => {
    if (next === source) return;
    invalidateList();
    closeDetail();
    refreshFirstPage.current = false;
    refreshToFirstPage.current = false;
    setSource(next);
    setCategory('comic-drama');
    setGenre('');
    setPage(1);
    setResults([]);
    setMeta({ total: 0, totalPages: 0, genres: [] });
    setSourceUrl('');
    setError('');
    setRefreshNotice('');
  };

  const selectDiscoveryBatch = (cat, gen) => {
    const sameQuery = cat === category && gen === genre;
    if (sameQuery && loading) return;
    const previous = discoveryPages.get(JSON.stringify([source, source === 'hongguo' ? catalogChannel : '', cat, gen]))?.meta;
    const hasMore = previous && (previous.totalPages ? previous.page < previous.totalPages : previous.hasMore);
    const next = sameQuery ? (meta.cursorExpired ? 1 : hasMore ? previous.page + 1 : 1) : 1;
    refreshToFirstPage.current = false;
    if (sameQuery && next === page) return loadList(cat, gen, next, next === 1 || !appCatalog);
    invalidateList();
    refreshFirstPage.current = sameQuery && next === 1;
    setError(''); setRefreshNotice('');
    if (cat !== category) {
      setGenresExpanded(false);
      setResults([]); setMeta({ total: 0, totalPages: 0, genres: [] });
    }
    setCategory(cat); setGenre(gen); setPage(next);
  };

  const switchCategory = (slug) => {
    if (!slug.startsWith('hot-') && slug !== 'comic') return selectDiscoveryBatch(slug, '');
    if (slug === category) return;
    invalidateList();
    refreshFirstPage.current = false;
    refreshToFirstPage.current = false;
    setError('');
    setRefreshNotice('');
    setMeta({ total: 0, totalPages: 0, genres: [] });
    setCategory(slug);
    setGenre('');
    setPage(1);
    setResults([]);
  };

  const switchGenre = (slug) => {
    if (!category.startsWith('hot-') && category !== 'comic') return selectDiscoveryBatch(category, slug);
    if (slug === genre) return;
    invalidateList();
    refreshToFirstPage.current = false;
    setError('');
    setRefreshNotice('');
    setGenre(slug);
    setPage(1);
    // loadList keeps the previous grid visible until the new genre arrives.
  };

  const gotoPage = (p) => {
    if (meta.cursorExpired) return;
    const max = meta.totalPages || (meta.page || page) + (meta.hasMore ? 1 : 0);
    const next = Math.min(Math.max(1, p), max);
    if (next === page) {
      if (error) loadList(category, genre, next);
      return;
    }
    invalidateList();
    setError('');
    setRefreshNotice('');
    setPage(next);
    document.querySelector('.main-content:not([hidden])')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 追加下一批片单，保留当前已展示的海报（Stitch「加载更多」交互）。
  const loadMore = async () => {
    if (moreLoading || loading || !hasNextBatch) return;
    const nextPage = displayedPage + 1;
    setMoreLoading(true);
    try {
      const res = await window.electronAPI.browseList({ source, category, genre, page: nextPage,
        ...(source === 'hongguo' ? { catalogChannel } : {}), ...(appCatalog ? { catalogScope: 'browse' } : {}) });
      if (res?.code === 'APP_CURSOR') throw new Error('分页记录已失效，请刷新片单后重试。');
      if (!res?.success) throw new Error(res?.error || '加载更多失败，请重试。');
      const fresh = Array.isArray(res.results) ? res.results : [];
      rememberCatalogTitles(fresh);
      setExtraResults((prev) => {
        const seen = new Set([...results, ...prev].map((item) => String(item.series_id)));
        return [...prev, ...fresh.filter((item) => !seen.has(String(item.series_id)))];
      });
      setExtraMeta({
        page: nextPage,
        total: res.total || 0,
        totalPages: res.totalPages || 0,
        hasMore: res.hasMore === true,
      });
    } catch (error) {
      showToast(error.message || '加载更多失败，请重试', 'error');
    } finally {
      setMoreLoading(false);
    }
  };

  const inspectSeries = useCallback(async (item) => {
    if (!item?.series_id) return;
    setInspectedItem(item);
    setInspectorRange('');
    setInspectorRangeError('');
    setInspectorEpPage(0);
    const cached = inspectorCache.get(String(item.series_id));
    if (cached) {
      setInspectorData(cached);
      setInspectorLoading(false);
      const firstEp = cached.episodes.find((e) => !e.locked && e.status !== 'completed') || cached.episodes.find((e) => !e.locked);
      setInspectorSelected(firstEp ? new Set([firstEp.vid_index]) : new Set());
      return;
    }
    const token = ++inspectorRequest.current;
    setInspectorData(null);
    setInspectorLoading(true);
    setInspectorSelected(new Set());
    try {
      const res = await window.electronAPI.searchResolve(item.series_id, { contentType: item.content_type });
      if (token !== inspectorRequest.current) return;
      if (!res?.success || !res.data) {
        setInspectorLoading(false);
        return;
      }
      const data = res.data;
      let statusMap = {};
      try {
        const epRes = await window.electronAPI.getSeriesEpisodes(item.series_id);
        if (token !== inspectorRequest.current) return;
        if (epRes?.success && Array.isArray(epRes.data?.episodes)) {
          for (const e of epRes.data.episodes) statusMap[e.vid_index] = e;
        }
      } catch (_) {}
      const episodes = data.episodes.map((ep) => ({
        ...ep,
        status: statusMap[ep.vid_index]?.status || 'missing',
        progress: statusMap[ep.vid_index]?.progress || 0,
        fileUrl: statusMap[ep.vid_index]?.fileUrl || null,
      }));
      const merged = {
        ...data,
        description: data.description || item.description || '',
        episodes,
        completedCount: episodes.filter((e) => e.status === 'completed').length,
      };
      inspectorCache.set(String(item.series_id), merged);
      setInspectorData(merged);
      const firstEp = episodes.find((e) => !e.locked && e.status !== 'completed') || episodes.find((e) => !e.locked);
      setInspectorSelected(firstEp ? new Set([firstEp.vid_index]) : new Set());
    } catch (_) {
    } finally {
      if (token === inspectorRequest.current) setInspectorLoading(false);
    }
  }, [inspectorCache]);

  // 自动检视当前列表首部剧集
  useEffect(() => {
    if (mobile || !active || results.length === 0) return;
    if (!inspectedItem || !results.some((r) => String(r.series_id) === String(inspectedItem.series_id))) {
      inspectSeries(results[0]);
    }
  }, [mobile, active, results, inspectedItem, inspectSeries]);

  const toggleInspectorIdx = (idx) => {
    if (!inspectorData?.episodes.some((ep) => ep.vid_index === idx && !ep.locked)) return;
    setInspectorSelected((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const applyInspectorRange = (expr) => {
    if (!inspectorData) return;
    try {
      const nums = parseEpisodeRange(expr, inspectorData.episodes.length);
      setInspectorSelected(new Set(inspectorData.episodes.filter((e) => !e.locked && nums.has(e.vid_index)).map((e) => e.vid_index)));
      setInspectorRangeError('');
    } catch (err) {
      setInspectorRangeError(err.message);
    }
  };

  const downloadInspectorSelected = async () => {
    if (!inspectorData || inspectorSelected.size === 0 || inspectorSubmitting) return;
    setInspectorSubmitting(true);
    try {
      const eps = inspectorData.episodes.filter((e) => !e.locked && inspectorSelected.has(e.vid_index));
      const res = await window.electronAPI.hongguoDownloadBatch({
        seriesId: inspectorData.series_id,
        seriesTitle: inspectorData.series_title,
        episodes: eps,
      });
      if (res?.success) {
        showToast(`已加入下载队列：${res.count} 集`);
        if (onNavigate) onNavigate('manager');
      } else {
        showToast(res?.error || '提交下载失败', 'error');
      }
    } catch (e) {
      showToast('提交异常: ' + e.message, 'error');
    } finally {
      setInspectorSubmitting(false);
    }
  };

  const playInspectorNow = async (vidIndex) => {
    const target = inspectorData || inspectedItem;
    if (!target) return;
    if (inspectorData?.episodes?.length) {
      const first = inspectorData.episodes.find((e) => !e.locked && (typeof vidIndex !== 'number' || e.vid_index === vidIndex));
      if (!first) return;
      const res = await window.electronAPI.playSeries({ seriesId: inspectorData.series_id, vidIndex: first.vid_index });
      if (res?.success) onNavigate?.('player');
      else showToast(res?.error || '打开播放器失败，请重试', 'error');
      return;
    }
    openSeries(target, true);
  };

  // ===== 打开某部剧 =====
  const openSeries = async (item, play = mobile) => {
    setSelectingDownloads(false);
    const request = ++detailRequest.current;
    setDetailLoading(!play);
    setOpeningId(play ? item.series_id : '');
    setDetail(null);
    setSelectedIdx(new Set());
    setRangeInput('');
    setRangeError('');
    try {
      const res = await window.electronAPI.searchResolve(item.series_id, { contentType: item.content_type });
      if (request !== detailRequest.current) return;
      if (!res || !res.success) {
        showToast((res && res.error) || '拉取分集失败', 'error');
        return;
      }
      const data = res.data;
      if (play) {
        const first = data.episodes.find(ep => !ep.locked);
        if (!first) throw new Error('来源尚未开放可播放集数');
        const opened = await window.electronAPI.playSeries({ seriesId: data.series_id, resume: true });
        if (request !== detailRequest.current) return;
        if (!opened?.success) throw new Error(opened?.error || '打开播放器失败，请重试');
        return;
      }
      // 合并下载状态
      const epRes = await window.electronAPI.getSeriesEpisodes(item.series_id);
      if (request !== detailRequest.current) return;
      const statusMap = {};
      if (epRes && epRes.success) {
        for (const e of epRes.data.episodes) statusMap[e.vid_index] = e;
      }
      const episodes = data.episodes.map((ep) => ({
        ...ep,
        status: statusMap[ep.vid_index] ? statusMap[ep.vid_index].status : 'missing',
        progress: statusMap[ep.vid_index] ? statusMap[ep.vid_index].progress : 0,
        fileUrl: statusMap[ep.vid_index] ? statusMap[ep.vid_index].fileUrl : null,
      }));
      setDetail({ ...data, episodes, completedCount: episodes.filter((e) => e.status === 'completed').length });
      // 默认全选未下载的
      setSelectedIdx(new Set(episodes.filter((e) => !e.locked && e.status !== 'completed').map((e) => e.vid_index)));
    } catch (e) {
      if (request === detailRequest.current) showToast('打开失败: ' + e.message, 'error');
    } finally {
      if (request === detailRequest.current) { setDetailLoading(false); setOpeningId(''); }
    }
  };

  const toggleIdx = (idx) => {
    if (!detail?.episodes.some((ep) => ep.vid_index === idx && !ep.locked)) return;
    const next = new Set(selectedIdx);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    setSelectedIdx(next);
  };

  // 区间快选：1-50 / 前10 / 后30 / 全选 / 清空
  const applyRange = (expr) => {
    if (!detail) return;
    try {
      const nums = parseEpisodeRange(expr, detail.episodes.length);
      setSelectedIdx(new Set(detail.episodes.filter((e) => !e.locked && nums.has(e.vid_index)).map((e) => e.vid_index)));
      setRangeError('');
    } catch (error) { setRangeError(error.message); }
  };

  const downloadSelected = async () => {
    if (!detail || selectedIdx.size === 0) return;
    const request = detailRequest.current;
    setSubmitting(true);
    try {
      const eps = detail.episodes.filter((e) => !e.locked && selectedIdx.has(e.vid_index));
      const res = await window.electronAPI.hongguoDownloadBatch({
        seriesId: detail.series_id,
        seriesTitle: detail.series_title,
        episodes: eps,
      });
      if (res && res.success) {
        showToast(`已加入下载队列：${res.count} 集`);
        // A stale success must not close a newer drawer or force navigation after the
        // user closed the detail, opened another series, or left the page.
        if (request === detailRequest.current) {
          setDetail(null);
          if (onNavigate) onNavigate('manager');
        }
      } else {
        showToast((res && res.error) || '提交下载失败', 'error');
      }
    } catch (e) {
      showToast('提交异常: ' + e.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // 从第一集开始；播放器按实际状态选择本地或在线片源。
  const playNow = async (vidIndex) => {
    if (!detail) return;
    const first = detail.episodes.find((e) => !e.locked && (typeof vidIndex !== 'number' || e.vid_index === vidIndex));
    if (!first) return;
    try {
      const res = await window.electronAPI.playSeries({ seriesId: detail.series_id, vidIndex: first.vid_index });
      if (res?.success) closeDetail();
      else showToast(res?.error || '打开播放器失败，请重试', 'error');
    } catch (e) {
      showToast('打开播放器失败: ' + e.message, 'error');
    }
  };

  const showBrowser = async () => {
    if (source !== 'hongguo' || !sourceUrl) return;
    try {
      const res = await window.electronAPI.searchWindowShow(true, sourceUrl);
      if (res?.success === false) throw new Error(res.error || '来源页面打开失败');
      showToast('已打开当前来源页面');
    } catch (e) { showToast(e.message || '来源页面打开失败', 'error'); }
  };

  useDialogKeyboard(active && (!!detail || detailLoading), closeDetail, '.browse-drawer');
  useDialogKeyboard(active && allLibraryOpen, closeAllLibrary, '.hg-modal-panel');

  useEffect(() => {
    setExtraResults([]);
    setExtraMeta(null);
  }, [results]);

  const allResults = useMemo(() => {
    if (!extraResults.length) return results;
    const seen = new Set(results.map((item) => String(item.series_id)));
    return [...results, ...extraResults.filter((item) => !seen.has(String(item.series_id)))];
  }, [results, extraResults]);

  const visibleResults = completion === 'all' ? allResults : allResults.filter((item) => item.completion_status === completion);
  // Keep the label and navigation anchored to the cards that actually loaded.
  const displayedPage = extraMeta?.page || meta.lastPage || meta.page || page;
  const totalPages = extraMeta?.totalPages || meta.totalPages || 0;
  const lastHasMore = extraMeta ? extraMeta.hasMore : meta.hasMore;
  const hasNextBatch = allResults.length > 0 && (totalPages ? displayedPage < totalPages : Boolean(lastHasMore));
  const pageNumbers = useMemo(() => {
    if (!totalPages) return [];
    const out = [];
    const cur = displayedPage;
    const push = (n) => {
      if (n >= 1 && n <= totalPages && !out.includes(n)) out.push(n);
    };
    out.push(1);
    for (let i = cur - 1; i <= cur + 1; i++) push(i);
    push(totalPages);
    return out.sort((a, b) => a - b);
  }, [totalPages, displayedPage]);

  const renderPager = () => {
    if (!(totalPages > 1 || displayedPage > 1 || meta.hasMore)) return null;
    const isFirstPage = displayedPage <= 1;
    const isLastPage = totalPages ? displayedPage >= totalPages : !meta.hasMore;
    const navDisabled = loading || meta.cursorExpired;
    return (
      <nav className="browse-pager" aria-label={t('分页导航')}>
        <button
          type="button"
          className="pager-nav-btn pager-home-btn"
          disabled={isFirstPage || navDisabled}
          onClick={() => gotoPage(1)}
          title={t('返回第 1 页')}
        >
          <span aria-hidden="true">«</span>
          <span>{t('首页')}</span>
        </button>
        <button
          type="button"
          className="pager-nav-btn"
          disabled={isFirstPage || navDisabled}
          onClick={() => gotoPage(displayedPage - 1)}
        >
          <span aria-hidden="true">‹</span>
          <span>{t('上一页')}</span>
        </button>
        <div className="pager-pages">
          {totalPages > 1 ? (
            pageNumbers.map((n, i) => (
              <React.Fragment key={n}>
                {i > 0 && n - pageNumbers[i - 1] > 1 && <span className="pager-gap">…</span>}
                <button
                  type="button"
                  className={`pager-item ${n === displayedPage ? 'active' : ''}`}
                  disabled={navDisabled}
                  onClick={() => gotoPage(n)}
                >
                  {t(n)}
                </button>
              </React.Fragment>
            ))
          ) : (
            <span className="pager-current-pill">
              {t('第 {0} 页', [displayedPage])}
            </span>
          )}
        </div>
        <button
          type="button"
          className="pager-nav-btn"
          disabled={isLastPage || navDisabled}
          onClick={() => gotoPage(displayedPage + 1)}
        >
          <span>{t('下一页')}</span>
          <span aria-hidden="true">›</span>
        </button>
      </nav>
    );
  };

  const activeSourceLabel = mediaSources.find(item => item.id === source)?.label || '红果';
  const activeChannelLabel = catalogChannel === 'web' ? '官网' : 'App';
  const filterSummary = source === 'hongguo'
    ? `${t(activeSourceLabel)} · ${t(activeChannelLabel)}${completion !== 'all' ? ` · ${t(completion === 'completed' ? '已完结' : '更新中')}` : ''}`
    : `${source.startsWith('custom:') ? activeSourceLabel : t(activeSourceLabel)}${completion !== 'all' ? ` · ${t(completion === 'completed' ? '已完结' : '更新中')}` : ''}`;

  const CATEGORY_ORDER = { 'real-drama': 0, 'comic-drama': 1, 'ai-drama': 2 };
  const orderedCategories = [
    // 定稿稿的「全部」只在真实 App 片库可用：三分类合并，官网/自建源仍用各自分类。
    ...(appCatalog ? [{ slug: 'all', label: '全部' }] : []),
    ...(categories.length ? categories : [
      { slug: 'comic-drama', label: '漫剧' },
      { slug: 'ai-drama', label: 'AI剧' },
      { slug: 'real-drama', label: '真人剧' },
    ])
      .filter(c => c.slug !== 'comic' && !c.slug.startsWith('hot-')),
  ].filter((c, index, list) => list.findIndex(item => item.slug === c.slug) === index)
    .sort((a, b) => (a.slug === 'all' ? -1 : b.slug === 'all' ? 1 : (CATEGORY_ORDER[a.slug] ?? 99) - (CATEGORY_ORDER[b.slug] ?? 99)));

  const inspectedId = inspectedItem?.series_id ? String(inspectedItem.series_id) : '';
  const inspectorEpisodes = inspectorData?.episodes || [];
  const spotlightDrama = inspectedItem || visibleResults[0] || results[0] || null;
  const spotlightInLibrary = Boolean(
    spotlightDrama && (localLibrary?.items || []).some((entry) => entry.id === String(spotlightDrama.series_id) && entry.favorite)
  );
  const modalFilteredResults = useMemo(() => {
    const q = modalQuery.trim().toLowerCase();
    let list = visibleResults.filter((it) => !q || String(it.series_title || '').toLowerCase().includes(q) || (it.tags || []).some((tg) => String(tg).toLowerCase().includes(q)));
    if (modalSort === 'episodes') {
      list = [...list].sort((a, b) => (Number(b.episode_count) || 0) - (Number(a.episode_count) || 0));
    } else if (modalSort === 'title') {
      list = [...list].sort((a, b) => String(a.series_title || '').localeCompare(String(b.series_title || ''), 'zh-Hans-CN'));
    } else if (modalSort === 'heat') {
      list = [...list].sort((a, b) => parseFloat(String(b.heat || '0')) - parseFloat(String(a.heat || '0')));
    }
    return list;
  }, [visibleResults, modalQuery, modalSort]);

  // 主推台已经展示了首部剧，网格中移除它，避免同一部剧连续出现两次。
  const heroId = spotlightDrama ? String(spotlightDrama.series_id) : '';
  const gridCandidates = heroId ? visibleResults.filter(item => String(item.series_id) !== heroId) : visibleResults;
  const sideItems = gridCandidates.slice(0, 2);
  // 顶栏搜索实时过滤海报墙（主推台保持不动，与原稿一致）；支持剧名与标签。
  const liveKeyword = String(liveQuery || '').trim().toLowerCase();
  const gridResults = liveKeyword
    ? gridCandidates.slice(2).filter((item) => [item.series_title, ...(Array.isArray(item.tags) ? item.tags : [])]
      .join(' ').toLowerCase().includes(liveKeyword))
    : gridCandidates.slice(2);
  const libraryTotal = Math.max(extraMeta?.total || 0, meta.total || 0, allResults.length);
  const shownTotal = allResults.length;
  const hasMoreThanShown = libraryTotal <= 0 || shownTotal < libraryTotal;

  // 左栏底部续播卡与「继续观看」用同一条真实记录：优先刚看的一集，其次最近观看。
  useEffect(() => {
    if (!onResumeEntry) return;
    const anchor = isFreshWatchAnchor(feedAnchor) ? feedAnchor : null;
    if (anchor) {
      onResumeEntry({ series_id: anchor.seriesId, series_title: anchor.title || '', vid_index: anchor.vidIndex || 1,
        total: anchor.total || 0, position: anchor.position || 0, cover: watchCover(anchor.cover) });
      return;
    }
    const row = continueList[0];
    if (row) {
      onResumeEntry({ series_id: row.series_id, series_title: row.series_title || '', vid_index: row.vid_index || row.episodeIndex || 1,
        total: row.total || row.episode_count || 0, position: row.position || 0, cover: watchCover(row.cover) });
      return;
    }
    onResumeEntry(null);
  }, [feedAnchor, continueList, onResumeEntry]);

  if (!mobile) {
    const detailText = (item) => (item?.episode_count > 0
      ? t(`全 ${item.episode_count} 集`)
      : t(item?.episode_label || '短剧'));
    const heroEpisode = spotlightDrama ? detailText(spotlightDrama) : '';
    const heroRating = Number(spotlightDrama?.rating) > 0 ? `${spotlightDrama.rating} 分` : '';
    const heroBadge = ['本期主推', heroRating, heroEpisode].filter(Boolean).join(' · ');
    const heroDescription = (inspectorData && String(inspectorData.series_id) === String(spotlightDrama?.series_id) ? inspectorData.description : '')
      || spotlightDrama?.description
      || t('雨夜、霓虹与秘密交织，一段被尘封的故事正在重新开始。');
    const genrePills = (meta.genres || []).filter((item) => item && item.slug);
    const genrePillsVisible = genresExpanded ? genrePills : genrePills.slice(0, 6);
    const modalGenrePillsVisible = modalGenresExpanded ? genrePills : genrePills.slice(0, 6);
    const loadingSkeleton = loading && results.length === 0;
    const sideTag = (item) => {
      const tags = Array.isArray(item?.tags) ? item.tags : [];
      return tags.find((tag) => tag
        && !/^第.{1,8}季$/.test(String(tag))
        && !/^EP\.?\d+$/i.test(String(tag))
        && !/^全?\s*\d+\s*集$/.test(String(tag))
        && !/^[\d.,]+\s*[万亿]?$/.test(String(tag))
        && !/^\d{4}$/.test(String(tag))
        && !/^\d+(\.\d+)?\s*分$/.test(String(tag))) || t('精选剧场');
    };
    const toggleSpotlightWatchlist = () => {
      if (!spotlightDrama) return;
      const next = saveLocalSeries({
        id: String(spotlightDrama.series_id),
        title: spotlightDrama.series_title || '',
        cover: spotlightDrama.cover || '',
        favorite: !spotlightInLibrary,
      });
      setLocalLibrary(next);
      showToast(spotlightInLibrary ? '已取消追剧' : '已加入追剧片单');
    };
    const feedAnchorRow = isFreshWatchAnchor(feedAnchor) ? feedAnchor : null;
    const feedAnchorPct = feedAnchorRow
      ? (feedAnchorRow.duration > 0
        ? Math.min(100, Math.max(8, Math.round((feedAnchorRow.position / feedAnchorRow.duration) * 100)))
        : (feedAnchorRow.total > 0 ? Math.min(100, Math.max(8, Math.round((feedAnchorRow.vidIndex / feedAnchorRow.total) * 100))) : 45))
      : 0;
    const continueRows = continueList
      .filter((row) => !feedAnchorRow || String(row.series_id) !== String(feedAnchorRow.seriesId))
      .slice(0, feedAnchorRow ? 2 : 3);

    return (
      <div className="hg-discover h-full overflow-y-auto">
        <div className="hg-discover-inner">
          {/* 1. 主推台：左侧双卡 / 中央主视觉 / 右侧热门题材 + 继续观看 */}
          <section className="hg-bento" aria-label={t('本期主推')}>
            <div className="hg-bento-side">
              {sideItems.map((item) => (
                <article
                  key={item.series_id}
                  className="hg-side-card"
                  onClick={() => openSeries(item, true)}
                  title={item.series_title}
                >
                  <CoverImage
                    src={item.cover}
                    alt={item.series_title}
                    className="hg-side-img"
                    fallback={<span className="hg-img-fallback"><Film size={22} /></span>}
                  />
                  <div className="hg-side-scrim" aria-hidden="true" />
                  <button
                    type="button"
                    className="hg-side-play"
                    aria-label={t(`播放 ${item.series_title}`)}
                    onClick={(event) => { event.stopPropagation(); openSeries(item, true); }}
                  >
                    <span className="material-symbols-outlined is-filled">play_arrow</span>
                  </button>
                  <div className="hg-side-info">
                    <div className="hg-side-copy">
                      <span className="hg-side-tag">{sideTag(item)}</span>
                      <h3>{item.series_title}</h3>
                    </div>
                    <span className="hg-side-ep">{detailText(item)}</span>
                  </div>
                </article>
              ))}
              {loadingSkeleton && Array.from({ length: 2 }, (_, index) => (
                <div className="hg-side-card hg-skeleton" key={`side-skeleton-${index}`} aria-hidden="true" />
              ))}
            </div>

            <section className="hg-hero" aria-label={t('本期主推')}>
              {spotlightDrama?.cover && (
                <CoverImage
                  src={spotlightDrama.cover}
                  alt={spotlightDrama.series_title}
                  className="hg-hero-img"
                  loading="eager"
                  fallback={<span className="hg-img-fallback"><Film size={28} /></span>}
                />
              )}
              <div className="hg-hero-bottom-shade" aria-hidden="true" />
              <div className="hg-hero-left-shade" aria-hidden="true" />
              {spotlightDrama ? (
                <div className="hg-hero-content">
                  <span className="hg-hero-badge">{heroBadge}</span>
                  <h1>{spotlightDrama.series_title}</h1>
                  <p>{heroDescription}</p>
                  <div className="hg-hero-actions">
                    <button
                      type="button"
                      className="hg-btn-primary"
                      disabled={openingId === spotlightDrama.series_id}
                      onClick={() => openSeries(spotlightDrama, true)}
                    >
                      <span className="material-symbols-outlined is-filled">play_arrow</span>
                      {t('立即播放')}
                    </button>
                    <button
                      type="button"
                      className="hg-btn-ghost"
                      onClick={toggleSpotlightWatchlist}
                    >
                      <span className="material-symbols-outlined">{spotlightInLibrary ? 'check' : 'add'}</span>
                      <span>{t(spotlightInLibrary ? '已在追剧' : '加入追剧')}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="hg-hero-content hg-skeleton-copy" aria-hidden="true">
                  <span className="hg-skeleton hg-skeleton-pill" />
                  <span className="hg-skeleton hg-skeleton-title" />
                  <span className="hg-skeleton hg-skeleton-line" />
                  <span className="hg-skeleton hg-skeleton-line short" />
                </div>
              )}
            </section>

            <aside className="hg-bento-rail">
              <div className="hg-hot">
                <div className="hg-panel-head">
                  <span>{t('热门题材')}</span>
                  <span className="hg-panel-note">{t('快捷筛选')}</span>
                </div>
                <div className="hg-hot-tags">
                  {genrePills.slice(0, 6).map((item) => (
                    <button
                      key={item.slug}
                      type="button"
                      className={`hg-hot-tag ${genre === item.slug ? 'is-active' : ''}`}
                      onClick={() => switchGenre(item.slug)}
                    >
                      {t(item.label)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="hg-continue">
                <div className="hg-panel-head">
                  <span>{t('继续观看')}</span>
                  <button type="button" className="hg-link" onClick={() => onNavigate?.('history')}>
                    {t('全部历史')}
                    <span className="material-symbols-outlined">chevron_right</span>
                  </button>
                </div>
                <div className="hg-continue-list">
                  {feedAnchorRow && (
                    <button
                      type="button"
                      className="hg-continue-row is-feed-anchor"
                      title={t('继续观看《{0}》', [feedAnchorRow.title || feedAnchorRow.seriesId])}
                      onClick={() => window.electronAPI?.playSeries?.({
                        seriesId: feedAnchorRow.seriesId,
                        vidIndex: feedAnchorRow.vidIndex,
                        resume: true,
                        startTime: feedAnchorRow.position > 5 ? feedAnchorRow.position : 0,
                      })}
                    >
                      <span className="hg-continue-thumb">
                        <CoverImage
                          src={watchCover(feedAnchorRow.cover)}
                          alt={feedAnchorRow.title || ''}
                          className="hg-continue-img"
                          fallback={<span className="hg-img-fallback"><Film size={12} /></span>}
                        />
                      </span>
                      <span className="hg-continue-copy">
                        <span className="hg-continue-top">
                          <span className="hg-continue-title">{feedAnchorRow.title || t('刚刚在推荐流')}</span>
                          <span className="hg-continue-tag">{t('推荐流')}</span>
                          <span className="hg-continue-ep">EP.{String(feedAnchorRow.vidIndex).padStart(2, '0')}</span>
                        </span>
                        <span className="hg-continue-bar"><span style={{ width: `${feedAnchorPct}%` }} /></span>
                      </span>
                      <span className="material-symbols-outlined is-filled hg-continue-play">play_arrow</span>
                    </button>
                  )}
                  {continueRows.map((row) => {
                    const epNum = row.vid_index || row.episodeIndex || 1;
                    const totalEp = row.total || row.episode_count || 0;
                    const pct = totalEp > 0 ? Math.min(100, Math.max(8, Math.round((epNum / totalEp) * 100))) : 45;
                    return (
                      <button
                        key={row.series_id}
                        type="button"
                        className="hg-continue-row"
                        onClick={() => window.electronAPI?.playSeries?.({ seriesId: row.series_id, resume: true })}
                      >
                        <span className="hg-continue-thumb">
                          <CoverImage
                            src={watchCover(row.cover)}
                            alt={row.series_title}
                            className="hg-continue-img"
                            fallback={<span className="hg-img-fallback"><Film size={12} /></span>}
                          />
                        </span>
                        <span className="hg-continue-copy">
                          <span className="hg-continue-top">
                            <span className="hg-continue-title">{row.series_title}</span>
                            <span className="hg-continue-ep">EP.{String(epNum).padStart(2, '0')}</span>
                          </span>
                          <span className="hg-continue-bar"><span style={{ width: `${pct}%` }} /></span>
                        </span>
                        <span className="material-symbols-outlined is-filled hg-continue-play">play_arrow</span>
                      </button>
                    );
                  })}
                  {continueList.length === 0 && !feedAnchorRow && (
                    <p className="hg-continue-empty">{t('暂无最近观看记录')}</p>
                  )}
                </div>
              </div>
            </aside>
          </section>

          {/* 2. 体裁 / 题材筛选（行尾「筛选」浮层收纳片源、线路、完结状态等） */}
          <section className="hg-filters" aria-label={t('多维筛选')}>
            <div className="hg-filter-row" role="group" aria-label={t('短剧分类')}>
              <span className="hg-filter-label">{t('体裁')}</span>
              {orderedCategories.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  className={`hg-pill ${category === c.slug ? 'is-active' : ''}`}
                  aria-pressed={category === c.slug}
                  onClick={() => switchCategory(c.slug)}
                >
                  {t(c.label)}
                </button>
              ))}
            </div>
            <div className="hg-filter-row" role="group" aria-label={t('题材刻度')}>
              <span className="hg-filter-label">{t('题材')}</span>
              <button
                type="button"
                className={`hg-pill ${genre === '' ? 'is-active' : ''}`}
                onClick={() => switchGenre('')}
              >
                {t(source === 'xifan' ? '默认分类' : '全部')}
              </button>
              {genrePillsVisible.map((g) => (
                <button
                  key={g.slug}
                  type="button"
                  className={`hg-pill ${genre === g.slug ? 'is-active' : ''}`}
                  onClick={() => switchGenre(g.slug)}
                >
                  {t(g.label)}
                </button>
              ))}
              <button
                type="button"
                className="hg-filter-more"
                onClick={() => setGenresExpanded((value) => !value)}
              >
                {t(genresExpanded ? '收起 ▴' : '更多 ▾')}
              </button>
              <DiscoverFilterPopover
                open={filterOpen}
                onToggle={() => setFilterOpen((value) => !value)}
                onClose={() => setFilterOpen(false)}
                completion={completion}
                onCompletion={setCompletion}
                mediaSources={mediaSources}
                source={source}
                onSource={switchSource}
                catalogChannel={catalogChannel}
                onChannel={switchCatalogChannel}
                showChannel={source === 'hongguo'}
                showSourcePage={source === 'hongguo' && catalogChannel === 'web' && !!sourceUrl}
                onRandom={() => { setFilterOpen(false); setRandomOpen(true); }}
                onRefresh={() => { setFilterOpen(false); refreshList(); }}
                onShowSource={() => { setFilterOpen(false); showBrowser(); }}
                busy={loading || sourcesLoading}
              />
            </div>
          </section>

          {/* 3. 片库精选海报墙 */}
          <section className="hg-library" aria-label={t('片库网格')}>
            <div className="hg-library-head">
              <div className="hg-library-title">
                <h2>{t('片库精选')}</h2>
                <span id="poster-count">{liveKeyword ? t(`已筛选 ${gridResults.length} 部`) : t(`共 ${libraryTotal} 部`)}</span>
              </div>
              <button type="button" id="view-all-btn" className="hg-link" onClick={openAllLibrary}>
                {t('查看全部')}
                <span className="material-symbols-outlined">chevron_right</span>
              </button>
            </div>

            {refreshNotice && <p className="hg-note" role="status">{t(refreshNotice)}</p>}
            {sourcesError && <p className="hg-note" role="status">{t('来源列表更新失败，暂用上次列表。')}</p>}
            {!loading && !error && results.length > 0 && visibleResults.length === 0 && (
              <div className="hg-empty" role="status">
                <p>{t('本页没有明确标记为')}{t(completion === 'completed' ? '已完结' : '更新中')}{t('的剧集。')}</p>
                <button type="button" className="hg-adv-pill" onClick={() => setCompletion('all')}>{t('显示本页全部')}</button>
              </div>
            )}
            {!loading && !error && results.length > 0 && liveKeyword && gridResults.length === 0 && (
              <div className="hg-empty" role="status">
                <p>{t('没有找到与')}「{liveQuery.trim()}」{t('匹配的剧集。')}</p>
                <button type="button" className="hg-adv-pill" onClick={() => onClearLiveQuery?.()}>{t('清除搜索')}</button>
              </div>
            )}
            {error && results.length > 0 && (
              <p className="hg-note is-error" role="alert">
                <span>{t(error)}</span>
                <button type="button" className="hg-link" onClick={retryList}>{t('重试')}</button>
              </p>
            )}
            {error && results.length === 0 && !loading && (
              <div className="hg-error-state" role={unsupported ? 'status' : 'alert'}>
                <Film size={34} />
                <h3>{t(unsupported ? '这里是图文漫画' : '暂时没能加载剧集')}</h3>
                <p>{t(error)}</p>
                <button type="button" className="hg-adv-pill is-active" onClick={unsupported ? () => switchCategory('comic-drama') : retryList}>
                  {t(unsupported ? '查看漫剧' : '重新加载')}
                </button>
              </div>
            )}

            {loadingSkeleton ? (
              <div className="hg-poster-grid" aria-busy="true">
                {Array.from({ length: 12 }, (_, index) => (
                  <div className="hg-poster-card hg-skeleton" key={index} aria-hidden="true" />
                ))}
              </div>
            ) : (
              <div id="poster-grid" className={`hg-poster-grid ${loading ? 'is-loading' : ''}`}>
                {gridResults.map((item, index) => (
                  <article
                    key={item.series_id}
                    className="hg-poster-card hg-poster-enter"
                    style={{ animationDelay: `${(index % 10) * 30}ms` }}
                    onClick={() => openSeries(item, true)}
                    title={item.series_title}
                  >
                    <CoverImage
                      src={item.cover}
                      alt={item.series_title}
                      className="hg-poster-img"
                      fallback={<span className="hg-img-fallback"><Film size={24} /></span>}
                    />
                    <div className="hg-poster-vignette" aria-hidden="true" />
                    <button
                      type="button"
                      className="hg-poster-play"
                      aria-label={t(`播放 ${item.series_title}`)}
                      title={t('立即播放')}
                      onClick={(event) => { event.stopPropagation(); openSeries(item, true); }}
                    >
                      <span className="material-symbols-outlined is-filled">play_arrow</span>
                    </button>
                    <div className="hg-poster-info">
                      <h3>{item.series_title}</h3>
                      <span>{detailText(item)}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {hasNextBatch && !loadingSkeleton && (
              <div className="hg-load-more-wrap">
                <button type="button" className="hg-load-more" onClick={loadMore} disabled={moreLoading || loading}>
                  {t(moreLoading ? '加载中…' : hasMoreThanShown
                    ? `加载更多（已展示 ${shownTotal} / ${libraryTotal} 部）`
                    : `加载更多（已展示 ${shownTotal} 部）`)}
                </button>
              </div>
            )}
          </section>
        </div>

            {/* 右栏：保留隐藏节点以兼容快捷键或按需抽屉，主画廊全宽铺开 */}
            <aside className="studio-inspector-pane is-hidden" aria-hidden="true" aria-label={t('剧集检视器')}>
          {inspectedItem ? (() => {
            const isFav = (localLibrary?.items || []).some((entry) => entry.id === String(inspectedItem.series_id) && entry.favorite);
            const toggleInspectorFav = () => {
              const next = saveLocalSeries({
                id: String(inspectedItem.series_id),
                title: inspectedItem.series_title || '',
                cover: inspectedItem.cover || '',
                favorite: !isFav,
              });
              setLocalLibrary(next);
              showToast(isFav ? '已取消追剧' : '已加入追剧');
            };
            return (
            <>
              <div className="inspector-head">
                <span className="inspector-id">INSPECTOR · {t('详情检视')}</span>
                <span className="inspector-dl-stat">4K HDR</span>
              </div>

              <div className="inspector-preview">
                <div className="inspector-poster">
                  <CoverImage
                    src={inspectedItem.cover}
                    alt={inspectedItem.series_title}
                    loading="eager"
                    fallback={<div className="cover-placeholder"><Film size={20} /></div>}
                  />
                </div>
                <div className="inspector-summary">
                  <h3 className="inspector-title">{inspectedItem.series_title}</h3>
                  <div className="inspector-meta-tags">
                    {(inspectedItem.episode_label || inspectedItem.episode_count > 0 || inspectorData?.total > 0) && (
                      <span>{inspectedItem.episode_label || `${inspectorData?.total || inspectedItem.episode_count} 集`}</span>
                    )}
                    {inspectedItem.completion_status === 'completed' && <span>{t('已完结')}</span>}
                    {inspectedItem.completion_status === 'ongoing' && <span>{t('更新中')}</span>}
                    {inspectedItem.heat && <span>{inspectedItem.heat}</span>}
                  </div>
                  {(inspectedItem.author || inspectorData?.author) && (
                    <div className="inspector-tags-row">
                      <button
                        type="button"
                        className="inspector-tag"
                        title={t('查看同制作方 / 厂牌全部短剧')}
                        onClick={() => onSearchKeyword?.(inspectedItem.author || inspectorData?.author)}
                      >
                        {t('厂牌：')}{inspectedItem.author || inspectorData?.author}
                      </button>
                    </div>
                  )}
                  {Array.isArray(inspectedItem.tags) && inspectedItem.tags.length > 0 && (
                    <div className="inspector-tags-row">
                      {inspectedItem.tags.slice(0, 3).map((tag) => (
                        <button
                          type="button"
                          key={tag}
                          className="inspector-tag"
                          title={t(`搜索「${tag}」相关短剧`)}
                          onClick={() => onSearchKeyword?.(tag)}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="inspector-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => playInspectorNow()}>
                      <Play size={13} /><span>{t('立即播放')}</span>
                    </button>
                    <button
                      type="button"
                      className={`btn btn-outline btn-sm ${isFav ? 'is-fav' : ''}`}
                      aria-pressed={isFav}
                      onClick={toggleInspectorFav}
                    >
                      <span>{t(isFav ? '✓ 已在追剧' : '+ 加入追剧')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {(inspectorData?.description || inspectedItem.description) && (
                <div className="inspector-synopsis">
                  <div className="inspector-label">SYNOPSIS · {t('剧情简介')}</div>
                  <p>{inspectorData?.description || inspectedItem.description}</p>
                </div>
              )}

              {(inspectedSeasons.length > 1 || inspectedSeasonsLoading) && (
                <div className="inspector-seasons-wrap">
                  <div className="inspector-ep-header">
                    <span className="inspector-label">{t('系列季集')}</span>
                    <button
                      type="button"
                      className="inspector-seasons-refresh"
                      disabled={inspectedSeasonsLoading}
                      onClick={reloadInspectedSeasons}
                    >
                      {t(inspectedSeasonsLoading ? '检索中…' : '更多季')}
                    </button>
                  </div>
                  {inspectedSeasons.length > 0 && (
                    <div
                      className="inspector-seasons-list"
                      onWheel={(e) => {
                        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                          e.preventDefault();
                          e.currentTarget.scrollLeft += e.deltaY;
                        }
                      }}
                    >
                      {inspectedSeasons.map((season, idx) => {
                        const isCur = String(season.series_id) === String(inspectedItem.series_id);
                        return (
                          <button
                            key={season.series_id}
                            type="button"
                            className={`inspector-season-pill ${isCur ? 'is-active' : ''}`}
                            title={season.series_title}
                            onClick={() => !isCur && inspectSeries(season)}
                          >
                            {extractSeasonBadge(season.series_title, idx)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="inspector-episodes-wrap">
                {inspectorLoading ? (
                  <div className="inspector-loading">
                    <RefreshCw size={15} className="spin" />
                    <span>{t('正在解析分集…')}</span>
                  </div>
                ) : inspectorEpisodes.length > 0 ? (() => {
                  const PAGE_SIZE = 50;
                  const totalEpPages = Math.ceil(inspectorEpisodes.length / PAGE_SIZE);
                  const safeEpPage = Math.min(inspectorEpPage, Math.max(0, totalEpPages - 1));
                  const sliceStart = safeEpPage * PAGE_SIZE;
                  const visibleEps = inspectorEpisodes.slice(sliceStart, sliceStart + PAGE_SIZE);
                  return (
                    <>
                      <div className="inspector-ep-header">
                        <span className="inspector-label">{t('选集快速跳转')}</span>
                        {totalEpPages > 1 && (
                          <div
                            className="inspector-ep-ranges"
                            onWheel={(e) => {
                              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                                e.preventDefault();
                                e.currentTarget.scrollLeft += e.deltaY;
                              }
                            }}
                          >
                            {Array.from({ length: totalEpPages }, (_, idx) => {
                              const startNum = idx * PAGE_SIZE + 1;
                              const endNum = Math.min((idx + 1) * PAGE_SIZE, inspectorEpisodes.length);
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  className={safeEpPage === idx ? 'active' : ''}
                                  onClick={() => setInspectorEpPage(idx)}
                                >
                                  {startNum}-{endNum}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <div className="inspector-ep-matrix">
                        {visibleEps.map((ep) => {
                          const isSel = inspectorSelected.has(ep.vid_index);
                          return (
                            <button
                              key={ep.vid || ep.vid_index}
                              type="button"
                              disabled={ep.locked === true}
                              className={`inspector-ep-chip ${isSel ? 'selected' : ''}`}
                              title={t(`播放第 ${ep.vid_index} 集`)}
                              onClick={() => {
                                setInspectorSelected(new Set([ep.vid_index]));
                                playInspectorNow(ep.vid_index);
                              }}
                            >
                              {ep.vid_index}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  );
                })() : (
                  <div className="inspector-loading">
                    <span>{t('点击左侧剧集查看分集')}</span>
                  </div>
                )}
              </div>
            </>
                );
              })() : (
            <div className="inspector-empty">
              <Film size={28} />
              <span>{t('选择任意短剧查看详情与选集')}</span>
            </div>
          )}
        </aside>

        {(detail || detailLoading) && (
          <div className="browse-drawer-mask" onClick={closeDetail}>
            <div className="browse-drawer" role="dialog" aria-modal="true" aria-label={t("剧集详情")} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
              <div className="browse-drawer-head">
                <div className="browse-drawer-title">
                  <Film size={18} />
                  <span>{detail ? `《${detail.series_title}》` : t("加载中…")}</span>
                </div>
                <button className="icon-btn" onClick={closeDetail} title={t("关闭")}>
                  <X size={16} />
                </button>
              </div>
              {detailLoading && (
                <div className="browse-loading">
                  <RefreshCw size={18} className="spin" />
                  <span>{t("正在拉取全集…")}</span>
                </div>
              )}
              {detail && (
                <div className="browse-drawer-body">
                  <div className="browse-drawer-info">
                    {detail.cover && <CoverImage src={detail.cover} alt="" className="browse-drawer-cover" fallback={null} />}
                    <div className="browse-drawer-meta">
                      <div className="browse-drawer-count">{mediaSourceLabel(detail.series_id, mediaSources)}{t(" · 共 ")}{t(detail.total)}{t(" 集 · 已下载 ")}<b>{t(detail.completedCount)}</b>{t(" 集")}</div>
                      <div className="browse-range-row">
                        <input type="text" className="input-field" placeholder={t("输入范围，如 1-50 或 1,3,5")} value={rangeInput} onChange={(e) => { setRangeInput(e.target.value); setRangeError(''); }} onKeyDown={(e) => isSubmitKey(e) && applyRange(rangeInput)} />
                        <button className="btn btn-outline btn-sm" onClick={() => applyRange(rangeInput)}>{t("应用")}</button>
                      </div>
                      {rangeError && <p className="browse-range-error" role="alert">{t(rangeError)}</p>}
                      <div className="browse-quick-row">
                        <button className="btn-chip" onClick={() => setSelectedIdx(new Set(detail.episodes.filter((e) => !e.locked).map((e) => e.vid_index)))}>{t("全选")}</button>
                        <button className="btn-chip" onClick={() => setSelectedIdx(new Set())}>{t("清空")}</button>
                      </div>
                    </div>
                  </div>
                  <div className="browse-drawer-eps">
                    {detail.episodes.map((ep) => {
                      const activeEp = selectedIdx.has(ep.vid_index);
                      return (
                        <button key={ep.vid || ep.vid_index} type="button" disabled={ep.locked === true} className={`browse-ep-item ${activeEp ? 'selected' : ''} ${ep.status === 'completed' ? 'done' : ''}`} onClick={() => toggleIdx(ep.vid_index)}>
                          {ep.vid_index}
                        </button>
                      );
                    })}
                  </div>
                  <div className="browse-drawer-foot">
                    <button className="btn btn-primary" onClick={() => playNow()}>{t("立即播放")}</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        {allLibraryOpen && (
          <div
            className={`hg-modal ${allLibraryClosing ? 'is-closing' : ''}`}
            id="all-library-modal"
            role="dialog"
            aria-modal="true"
            aria-label={t('全部片库')}
            onClick={closeAllLibrary}
          >
            <div className="hg-modal-backdrop" aria-hidden="true" />
            <div className="hg-modal-panel" role="document" onClick={(e) => e.stopPropagation()}>
              <div className="hg-modal-scroll">
                <div className="hg-modal-head">
                  <div className="hg-modal-head-row">
                    <div className="hg-modal-title">
                      <h2>{t('全部片库')}</h2>
                      <p>{t(`共 ${modalFilteredResults.length} 部精选`)}</p>
                    </div>
                    <div className="hg-modal-controls">
                      <div className="hg-modal-sorts" role="group" aria-label={t('排序')}>
                        {[
                          ['default', '综合热度'],
                          ['episodes', '集数最多'],
                          ['title', '片名 A–Z'],
                        ].map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            className={`hg-modal-pill ${modalSort === val ? 'is-active' : ''}`}
                            aria-pressed={modalSort === val}
                            onClick={() => setModalSort(val)}
                          >
                            {t(label)}
                          </button>
                        ))}
                      </div>
                      <div className="hg-modal-search">
                        <span className="material-symbols-outlined" aria-hidden="true">search</span>
                        <input
                          type="text"
                          value={modalQuery}
                          onChange={(e) => setModalQuery(e.target.value)}
                          placeholder={t('搜索剧名、体裁或题材...')}
                          aria-label={t('搜索剧名、体裁或题材...')}
                        />
                        {modalQuery && (
                          <button
                            type="button"
                            className="hg-modal-clear"
                            aria-label={t('清空搜索')}
                            onClick={() => setModalQuery('')}
                          >
                            <span className="material-symbols-outlined" aria-hidden="true">close</span>
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="hg-modal-close"
                        aria-label={t('关闭全部片库')}
                        title={t('关闭')}
                        onClick={closeAllLibrary}
                      >
                        <span className="material-symbols-outlined" aria-hidden="true">close</span>
                      </button>
                    </div>
                  </div>
                  <div className="hg-modal-filters">
                    <div className="hg-modal-filter-group" role="group" aria-label={t('体裁')}>
                      <span className="hg-filter-label">{t('体裁')}</span>
                      {orderedCategories.map((c) => (
                        <button
                          key={c.slug}
                          type="button"
                          className={`hg-modal-pill ${category === c.slug ? 'is-active' : ''}`}
                          aria-pressed={category === c.slug}
                          onClick={() => switchCategory(c.slug)}
                        >
                          {t(c.label)}
                        </button>
                      ))}
                    </div>
                    <div className="hg-modal-sep" aria-hidden="true" />
                    <div className="hg-modal-filter-group" role="group" aria-label={t('题材')}>
                      <span className="hg-filter-label">{t('题材')}</span>
                      <button
                        type="button"
                        className={`hg-modal-pill ${genre === '' ? 'is-active' : ''}`}
                        aria-pressed={genre === ''}
                        onClick={() => switchGenre('')}
                      >
                        {t('全部')}
                      </button>
                      {modalGenrePillsVisible.map((g) => (
                        <button
                          key={g.slug}
                          type="button"
                          className={`hg-modal-pill ${genre === g.slug ? 'is-active' : ''}`}
                          aria-pressed={genre === g.slug}
                          onClick={() => switchGenre(g.slug)}
                        >
                          {t(g.label)}
                        </button>
                      ))}
                      {genrePills.length > 6 && (
                        <button
                          type="button"
                          className="hg-filter-more hg-modal-more"
                          onClick={() => setModalGenresExpanded((value) => !value)}
                        >
                          {t(modalGenresExpanded ? '收起 ▴' : '更多 ▾')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div className="hg-modal-body">
                  {modalFilteredResults.length === 0 ? (
                    <div className="hg-modal-empty">
                      <span className="material-symbols-outlined" aria-hidden="true">movie_off</span>
                      <p>{t('未找到匹配的短剧')}</p>
                      <p className="hg-modal-empty-hint">{t('尝试更换搜索关键词或筛选条件')}</p>
                      <button
                        type="button"
                        className="hg-modal-clear-filters"
                        onClick={() => { setModalQuery(''); setModalSort('default'); switchGenre(''); }}
                      >
                        {t('清除筛选')}
                      </button>
                    </div>
                  ) : (
                    <div className="hg-modal-grid">
                      {modalFilteredResults.map((item, index) => (
                        <article
                          key={item.series_id}
                          className="hg-poster-card hg-poster-enter"
                          style={{ animationDelay: `${(index % 10) * 30}ms` }}
                          onClick={() => { closeAllLibrary(); openSeries(item, true); }}
                          title={item.series_title}
                        >
                          <CoverImage
                            src={item.cover}
                            alt={item.series_title}
                            className="hg-poster-img"
                            fallback={<span className="hg-img-fallback"><Film size={24} /></span>}
                          />
                          <div className="hg-poster-vignette" aria-hidden="true" />
                          <button
                            type="button"
                            className="hg-poster-play"
                            aria-label={t(`播放 ${item.series_title}`)}
                            title={t('立即播放')}
                            onClick={(event) => { event.stopPropagation(); closeAllLibrary(); openSeries(item, true); }}
                          >
                            <span className="material-symbols-outlined is-filled" aria-hidden="true">play_arrow</span>
                          </button>
                          <div className="hg-poster-info">
                            <h3>{item.series_title}</h3>
                            <span>{detailText(item)}</span>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        {randomOpen && (
          <div className="browse-drawer-mask" onClick={() => setRandomOpen(false)}>
            <div className="browse-drawer browse-random-modal" role="dialog" aria-modal="true" aria-label={t('摇一摇随机抽剧')} onClick={(e) => e.stopPropagation()}>
              <div className="browse-drawer-head">
                <div className="browse-drawer-title">
                  <Film size={17} />
                  <span>{t('摇一摇 · 随机抽剧')}</span>
                </div>
                <button type="button" className="icon-btn" onClick={() => setRandomOpen(false)} title={t('关闭')}>
                  <X size={16} />
                </button>
              </div>
              <RandomDrama active={randomOpen} onNavigate={(target) => { setRandomOpen(false); onNavigate?.(target); }} />
            </div>
          </div>
        )}
        {toast && <div className={`browse-toast ${toast.type}`} role="status">{t(toast.text)}</div>}
      </div>
    );
  }

  return (
    <div className="browse-container">
      {/* 移动端或加载前无数据时保留顶部刷新操作 */}
      {(mobile || results.length === 0) && (
        <div className="browse-header">
          <div className="browse-title" hidden={mobile}>
            <h2>{t("发现短剧")}</h2>
          </div>
          <div className="browse-header-right">
            <button className="btn btn-outline btn-sm" disabled={loading || sourcesLoading || meta.cursorExpired || page !== displayedPage || !hasNextBatch} onClick={() => gotoPage(displayedPage + 1)}><RefreshCw size={14} />{t("换一批")}</button>
            <button className="btn btn-outline btn-sm" aria-label={t("刷新片单")} disabled={loading || sourcesLoading} onClick={refreshList}><RefreshCw size={14} />{t(!mobile && '刷新片单')}</button>
          </div>
        </div>
      )}

      {/* 原生分段导航 + 毛玻璃聚合筛选浮层置顶（先选分类/题材，再浏览下方内容） */}
      <div className="browse-nav-bar">
        {source === 'hongguo' && (() => {
          const CATEGORY_ORDER = { 'real-drama': 0, 'comic-drama': 1, 'ai-drama': 2 };
          const group = (categories.length ? categories : [
            { slug: 'comic-drama', label: '漫剧' },
            { slug: 'ai-drama', label: 'AI剧' },
            { slug: 'real-drama', label: '真人剧' },
          ])
            .filter(c => c.slug !== 'comic' && !c.slug.startsWith('hot-'))
            .sort((a, b) => (CATEGORY_ORDER[a.slug] ?? 99) - (CATEGORY_ORDER[b.slug] ?? 99));
          return group.length > 0 && (
            <div className="browse-nav-groups">
              <div className="browse-cats" role="group" aria-label={t('短剧分类')}>
                {group.map((c) => (
                  <button
                    key={c.slug}
                    className={`browse-cat ${category === c.slug ? 'active' : ''}`}
                    aria-pressed={category === c.slug}
                    onClick={() => switchCategory(c.slug)}
                  >
                    {t(c.label)}
                  </button>
                ))}
              </div>
            </div>
          );
        })()}
        {!mobile && (
          <div className="browse-inline-controls">
            {completion !== 'all' && <span className="browse-filter-count" role="status">{t("本页 ")}{t(visibleResults.length)}/{t(results.length)}</span>}
            <button type="button" className="browse-ctrl-btn is-accent" onClick={() => setRandomOpen(true)} title={t("不知道看什么？摇一摇随机抽一部")}>
              <Film size={12} /><span>{t("摇一摇")}</span>
            </button>
            <button type="button" className="browse-ctrl-btn" disabled={loading || sourcesLoading || meta.cursorExpired || page !== displayedPage || !hasNextBatch} onClick={() => gotoPage(displayedPage + 1)} title={t("换一批")}>
              <RefreshCw size={12} /><span>{t("换一批")}</span>
            </button>
            <button type="button" className="browse-ctrl-btn is-icon" aria-label={t("刷新片单")} title={t("刷新片单")} disabled={loading || sourcesLoading} onClick={refreshList}>
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
            </button>
            <details className="browse-filter-menu">
              <summary className="browse-filter-trigger">
                <span>{filterSummary}</span>
                <span className="browse-filter-caret" aria-hidden="true">▾</span>
              </summary>
              <div className="browse-filter-panel">
                {mediaSources.length > 1 && (
                  <div className="filter-section">
                    <div className="filter-section-label">{t("短剧来源")}</div>
                    <div className="filter-segmented" role="group" aria-label={t("短剧来源")}>
                      {mediaSources.map(({ id, label }) => (
                        <button key={id} type="button" className={source === id ? 'active' : ''} aria-pressed={source === id} onClick={() => switchSource(id)}>
                          {id.startsWith('custom:') ? label : t(label)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {source === 'hongguo' && (
                  <div className="filter-section">
                    <div className="filter-section-label">{t("目录线路")}</div>
                    <div className="filter-segmented" role="group" aria-label={t("红果目录线路")}>
                      <button type="button" className={catalogChannel === 'app' ? 'active' : ''} aria-pressed={catalogChannel === 'app'} onClick={() => switchCatalogChannel('app')}>{t("App 快速")}</button>
                      <button type="button" className={catalogChannel === 'web' ? 'active' : ''} aria-pressed={catalogChannel === 'web'} onClick={() => switchCatalogChannel('web')}>{t("官网完整")}</button>
                    </div>
                  </div>
                )}
                <div className="filter-section">
                  <div className="filter-section-label">{t("剧集状态")}</div>
                  <div className="filter-segmented" role="group" aria-label={t("剧集状态")}>
                    {[
                      ['all', '全部'],
                      ['completed', '已完结'],
                      ['ongoing', '更新中'],
                    ].map(([val, label]) => (
                      <button key={val} type="button" className={completion === val ? 'active' : ''} aria-pressed={completion === val} onClick={() => setCompletion(val)}>
                        {t(label)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="filter-panel-foot">
                  <p className="filter-panel-tip">{t("再点当前分类或题材即可换一批；状态仅筛选当前页。")}</p>
                  {source === 'hongguo' && catalogChannel === 'web' && sourceUrl && (
                    <button type="button" className="browse-text-link" onClick={showBrowser}>
                      <ExternalLink size={12} />{t("打开来源页面")}
                    </button>
                  )}
                </div>
              </div>
            </details>
          </div>
        )}
      </div>

      {sourcesError && <p className="browse-source-note" role="status">{t("来源列表更新失败，暂用上次列表。可在设置重新保存来源后重试。")}</p>}
      {source.startsWith('custom:') && <p className="browse-source-note">{t("来自 ")}{mediaSourceLabel(source, mediaSources)}{t(" 的接口目录，按来源顺序显示，不代表热播榜。")}</p>}
      {source === 'xifan' && <p className="browse-source-note">{t("当前提供题材分类，西饭热播榜暂未接入。")}</p>}
      {source === 'reelshort' && <p className="browse-source-note">{t("官网公开片单，按原顺序显示，每类最多 12 部；当前只提供首页快照，无后续分页。受地区限制，付费集请在官方平台确认权限。")}</p>}

      {/* 题材 chips */}
      <FilterContainer className={mobile ? 'mobile-browse-filters' : undefined}>
      {mobile && <summary>{t("筛选题材与状态")}{genre && <> · {t(meta.genres.find(item => item.slug === genre)?.label || '')}</>}{completion !== 'all' && <> · {t(completion === 'completed' ? '已完结' : '更新中')}</>}</summary>}
      {meta.genres.length > 0 && (
        <div className={`browse-genres-wrap ${!mobile && !genresExpanded && meta.genres.length > 10 ? 'is-collapsed' : ''}`}>
          <div className="browse-genres">
            <button
              className={`genre-chip ${genre === '' ? 'active' : ''}`}
              onClick={() => switchGenre('')}
            >
              {t(source === 'xifan' ? '默认分类' : '全部')}
            </button>
            {meta.genres.map((g) => (
              <button
                key={g.slug}
                className={`genre-chip ${genre === g.slug ? 'active' : ''}`}
                onClick={() => switchGenre(g.slug)}
              >
                {t(g.label)}
              </button>
            ))}
          </div>
          {!mobile && meta.genres.length > 10 && (
            <button
              type="button"
              className="browse-genres-toggle"
              aria-expanded={genresExpanded}
              onClick={() => setGenresExpanded(v => !v)}
            >
              {t(genresExpanded ? '收起题材' : `更多题材 (${meta.genres.length})`)}
            </button>
          )}
        </div>
      )}

      {mobile && (
        <div className="browse-completion-filter">
          <label htmlFor="browse-completion">{t("剧集状态")}</label>
          <select id="browse-completion" className="input-field" value={completion} onChange={(event) => setCompletion(event.target.value)} aria-describedby="browse-completion-hint">
            <option value="all">{t("全部")}</option>
            <option value="completed">{t("已完结")}</option>
            <option value="ongoing">{t("更新中")}</option>
          </select>
          <span id="browse-completion-hint">{t("仅筛选当前页；状态未注明的剧集只在“全部”显示。")}</span>
          {completion !== 'all' && <span role="status">{t("本页 ")}{t(visibleResults.length)} / {t(results.length)}{t(" 部")}</span>}
        </div>
      )}
      {mobile && <p className="browse-source-note">{t("再点分类或题材可换一批；热播榜保持来源热度顺序。App与官网片单可能不同。")}</p>}
      </FilterContainer>
      {refreshNotice && <p className="browse-source-note" role="status">{t(refreshNotice)}</p>}
      {!loading && !error && results.length > 0 && visibleResults.length === 0 && <div className="browse-filter-empty" role="status"><p>{t("本页没有明确标记为")}{t(completion === 'completed' ? '已完结' : '更新中')}{t("的剧集。")}</p><button className="btn btn-outline" onClick={() => setCompletion('all')}>{t("显示本页全部")}</button></div>}

      {error && results.length > 0 && <div className="alert alert-error browse-update-error" role="alert">
        <span>{t(error)}</span><button className="btn btn-outline btn-sm" disabled={loading || sourcesLoading} onClick={retryList}>{t("重试")}</button>
      </div>}
      {error && results.length === 0 && <div className="browse-error-state" role={unsupported ? 'status' : 'alert'}><Film size={36} /><h3>{t(unsupported ? '这里是图文漫画' : '暂时没能加载剧集')}</h3><p>{t(error)}</p><div className="search-empty-actions">{unsupported ? <button className="btn btn-primary" onClick={() => switchCategory('comic-drama')}>{t("查看漫剧")}</button> : <button className="btn btn-primary" onClick={retryList}><RefreshCw size={15} />{t("重新加载")}</button>}<button className="btn btn-outline" onClick={() => onNavigate('download')}>{t("按剧名搜索")}</button></div></div>}

      {loading && results.length === 0 ? (
        <div className="browse-loading-state" role="status"><div className="browse-loading"><RefreshCw size={18} className="spin" /><span>{t("正在加载")}{t(categories.find((item) => item.slug === category)?.label || '短剧')}…</span><button className="btn btn-outline btn-sm" onClick={cancelList}>{t("取消加载")}</button></div><div className="poster-skeletons" aria-hidden="true">{t(Array.from({ length: 5 }, (_, i) => <div className="poster-skeleton" key={i}><div /><span /><span /></div>))}</div></div>
      ) : (
        <div className={`browse-grid-stage ${loading ? 'is-refreshing' : ''}`}>
          {loading && results.length > 0 && (
            <div className="browse-refresh-pill" role="status">
              <RefreshCw size={13} className="spin" />
              <span>{t("正在更新片单…")}</span>
              <button type="button" className="browse-refresh-cancel" onClick={cancelList}>{t("取消")}</button>
            </div>
          )}
          {heroItem && (
            <section className="browse-bento-spotlight" aria-label={t('今日精选')}>
              <div className="bento-feature-card">
                {heroItem.cover && (
                  <div className="bento-feature-ambient" style={{ backgroundImage: `url("${heroItem.cover}")` }} />
                )}
                <div className="bento-feature-poster" onClick={() => openSeries(heroItem, true)}>
                  <CoverImage
                    src={heroItem.cover}
                    alt={heroItem.series_title}
                    loading="eager"
                    fallback={<div className="cover-placeholder"><Film size={24} /></div>}
                  />
                </div>
                <div className="bento-feature-content">
                  <div className="bento-feature-badges">
                    <span className="bento-badge-accent">{t('今日精选')}</span>
                    {meta.total > 0 && <span className="bento-badge-muted">{t("共 ")}{t(meta.total)}{t(" 部")}</span>}
                  </div>
                  <h2 className="bento-feature-title">{heroItem.series_title}</h2>
                  <div className="bento-feature-meta">
                    {[
                      heroItem.episode_label || (heroItem.episode_count > 0 ? t(`${heroItem.episode_count} 集`) : ''),
                      heroItem.completion_status === 'completed' ? t('已完结') : heroItem.completion_status === 'ongoing' ? t('更新中') : '',
                      ...(Array.isArray(heroItem.tags) ? heroItem.tags.slice(0, 3) : []),
                    ].filter(Boolean).join(' · ')}
                  </div>
                  {heroItem.description && (
                    <p className="bento-feature-desc">{heroItem.description}</p>
                  )}
                  <div className="bento-feature-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => openSeries(heroItem, true)}>
                      <Play size={14} /><span>{t('立即播放')}</span>
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => openSeries(heroItem, false)}>
                      <Download size={14} /><span>{t('选集与下载')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {quickPicks.length > 0 && (
                <div className="bento-quick-list" aria-label={t('本页热选')}>
                  <div className="bento-quick-heading">{t('本页热选')}</div>
                  {quickPicks.map((pick) => (
                    <button
                      key={pick.series_id}
                      type="button"
                      className="bento-quick-item"
                      onClick={() => openSeries(pick, true)}
                    >
                      <div className="bento-quick-thumb">
                        {pick.cover ? <img src={pick.cover} alt="" loading="lazy" /> : <Film size={16} />}
                      </div>
                      <div className="bento-quick-info">
                        <span className="bento-quick-title">{pick.series_title}</span>
                        <span className="bento-quick-sub">
                          {[
                            pick.episode_label || (pick.episode_count > 0 ? `${pick.episode_count}集` : ''),
                            ...(Array.isArray(pick.tags) ? pick.tags.slice(0, 2) : []),
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                      <span className="bento-quick-play"><Play size={12} /></span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
          <div className="browse-grid" key={`${source}:${catalogChannel}:${category}:${genre}:${displayedPage}:${results[0]?.series_id || ''}`}>
          {visibleResults.map((item, idx) => {
            const dl = downloadedMap[String(item.series_id)];
            return (
              <div className="browse-card-item" key={item.series_id} style={{ '--card-delay': `${Math.min(idx, 12) * 22}ms` }}>
              <button
                type="button"
                className="browse-card"
                disabled={openingId === item.series_id}
                onClick={() => openSeries(item, true)}
                title={`${mobile ? t('播放：') : ''}${item.series_title}`}
              >
                <div className="browse-cover">
                  {item.rank > 0 && <span className="browse-rank-badge">{t("榜单第 {0} 名", [item.rank])}</span>}
                  {!item.rank && item.completion_status === 'completed' && <span className="browse-status-pill">{t("已完结")}</span>}
                  {!item.rank && item.completion_status === 'ongoing' && <span className="browse-status-pill is-ongoing">{t("更新中")}</span>}
                  {item.cover ? (
                    <img src={item.cover} alt={item.series_title} loading="lazy" />
                  ) : (
                    <div className="cover-placeholder"><Film size={22} /></div>
                  )}
                  {(item.episode_label || item.episode_count > 0) && (
                    <span className="browse-ep-badge">{t(item.episode_label || `${item.episode_count} 集`)}</span>
                  )}
                  {dl && dl.completed > 0 && (
                    <span className="browse-dl-badge">
                      <Check size={11} /> {t(dl.completed)}/{t(dl.total)}
                    </span>
                  )}
                  {!mobile && (
                    <div className="browse-hover">
                      <span className="browse-hover-play">
                        <Play size={14} /> {t('播放')}
                      </span>
                      <span
                        className="browse-quick-dl"
                        role="button"
                        tabIndex={0}
                        title={t('选集 / 下载')}
                        onClick={(e) => { e.stopPropagation(); openSeries(item, false); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openSeries(item, false); } }}
                      >
                        <Download size={14} />
                      </span>
                    </div>
                  )}
                </div>
                <div className="browse-card-title">{item.series_title}</div>
                {(item.heat || (item.tags && item.tags.length > 0)) && (
                  <div className="browse-card-meta">
                    {[
                      item.heat || '',
                      ...(item.tags ? item.tags.slice(0, 2) : []),
                    ].filter(Boolean).join(' · ')}
                  </div>
                )}
              </button>
              {mobile && <button className="mobile-drama-details" aria-label={t(`详情与下载：${item.series_title}`)} onClick={() => openSeries(item, false)}>{t(openingId === item.series_id ? '正在打开…' : '详情与下载')}</button>}
              </div>
            );
          })}
          </div>
        </div>
      )}

      {/* 分页 */}
      {renderPager()}

      {/* ===== 剧集详情抽屉 ===== */}
      {(detail || detailLoading) && (
        <div className="browse-drawer-mask" onClick={closeDetail}>
          <div className="browse-drawer" role="dialog" aria-modal="true" aria-label={t("剧集详情")} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="browse-drawer-head">
              <div className="browse-drawer-title">
                <Film size={18} />
                <span>{detail ? `《${detail.series_title}》` : t("加载中…")}</span>
              </div>
              <button className="icon-btn" onClick={closeDetail} title={t("关闭")}>
                <X size={16} />
              </button>
            </div>

            {detailLoading && (
              <div className="browse-loading">
                <RefreshCw size={18} className="spin" />
                <span>{t("正在拉取全集…")}</span>
              </div>
            )}

            {detail && (
              <>
                <div className="browse-drawer-body">
                  <div className="browse-drawer-info">
                    {detail.cover && <CoverImage src={detail.cover} alt="" className="browse-drawer-cover" fallback={null} />}
                    <div className="browse-drawer-meta">
                      <div className="browse-drawer-count">
                        {mediaSourceLabel(detail.series_id, mediaSources)}{t(" · 共 ")}{t(detail.total)}{t(" 集 · 已下载 ")}<b>{t(detail.completedCount)}</b>{t(" 集")}</div>
                      {detail.web_accessible_episodes != null && detail.web_accessible_episodes < detail.total && (
                        <div className="browse-drawer-sub">{t("网页源提供前 ")}{t(detail.web_accessible_episodes)}{t(" 集，后续集数自动尝试 App 片源。")}</div>
                      )}
                      {detail.episodes.some((ep) => ep.locked) && <div className="browse-drawer-sub">{t("标记“锁定”的集数需在来源平台解锁，本应用不提供解锁。")}</div>}
                      {(!mobile || selectingDownloads) && <>
                      <div className="browse-drawer-sub">{t("选中 ")}{t(selectedIdx.size)}{t(" 集待下载")}</div>
                      <div className="browse-range-row">
                        <input
                          type="text"
                          className="input-field"
                          aria-label={t("选择集数范围")}
                          placeholder={t("区间，如 1-50 或 1,3,5")}
                          value={rangeInput}
                          onChange={(e) => { setRangeInput(e.target.value); setRangeError(''); }}
                          onKeyDown={(e) => isSubmitKey(e) && applyRange(rangeInput)}
                        />
                        <button className="btn btn-outline btn-sm" onClick={() => applyRange(rangeInput)}>{t("应用")}</button>
                      </div>
                      {rangeError && <p className="alert alert-error" role="alert">{t(rangeError)}</p>}
                      <div className="preset-row mt8">
                        <button className="btn-chip" onClick={() => applyRange(`1-${Math.min(10, detail.total)}`)}>{t("前10集")}</button>
                        <button className="btn-chip" onClick={() => applyRange(`1-${Math.min(30, detail.total)}`)}>{t("前30集")}</button>
                        <button className="btn-chip" onClick={() => applyRange(`${Math.max(1, detail.total - 29)}-${detail.total}`)}>{t("后30集")}</button>
                        <button className="btn-chip" onClick={() => setSelectedIdx(new Set(detail.episodes.filter((e) => !e.locked).map((e) => e.vid_index)))}>{t("全选")}</button>
                        <button className="btn-chip" onClick={() => setSelectedIdx(new Set())}>{t("清空")}</button>
                      </div>
                      </>}
                    </div>
                  </div>

                  {mobile && detail.description && <details className="mobile-drama-description"><summary>{t("剧情简介")}</summary><p>{detail.description}</p></details>}
                  {mobile && <p className="browse-drawer-sub">{t(selectingDownloads ? '点选需要下载的集数' : '点选集数直接播放，已下载视频优先从本机播放')}</p>}

                  <div className="browse-eps">
                    {detail.episodes.map((ep) => (
                      <button
                        disabled={ep.locked === true}
                        aria-pressed={(!mobile || selectingDownloads) && selectedIdx.has(ep.vid_index)}
                        key={ep.vid_index}
                        className={`ep-chip ep-${ep.status} ${(!mobile || selectingDownloads) && selectedIdx.has(ep.vid_index) ? 'ep-picked' : ''}`}
                        onClick={() => mobile && !selectingDownloads ? playNow(ep.vid_index) : toggleIdx(ep.vid_index)}
                        title={(ep.locked ? t('需在来源平台解锁') : ep.title || t(`第 ${ep.vid_index} 集`))}
                      >
                        <span className="ep-num">{t(ep.vid_index)}</span>{ep.locked && <span className="ep-lock-label">{t("锁定")}</span>}
                        {ep.status === 'completed' && <Check size={11} className="ep-badge" />}
                        {(!mobile || selectingDownloads) && selectedIdx.has(ep.vid_index) && <span className="ep-pick-dot" />}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="browse-drawer-foot">
                  <button className={`btn ${mobile && !selectingDownloads ? 'btn-primary' : 'btn-outline'}`} disabled={!detail.episodes.some((ep) => !ep.locked)} onClick={mobile && selectingDownloads ? () => setSelectingDownloads(false) : playNow}>
                    <Play size={15} />
                    {t(mobile && selectingDownloads ? '返回播放' : '立即播放')}
                  </button>
                  <div className="browse-foot-right">
                    <button
                      className={`btn ${mobile && !selectingDownloads ? 'btn-outline' : 'btn-primary'}`}
                      disabled={submitting || (!mobile || selectingDownloads) && selectedIdx.size === 0}
                      onClick={mobile && !selectingDownloads ? () => { setSelectedIdx(new Set()); setSelectingDownloads(true); } : downloadSelected}
                    >
                      <Download size={15} />
                      {t(mobile && !selectingDownloads ? '选集下载' : `下载选中 (${selectedIdx.size})`)}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ===== 摇一摇随机抽剧弹窗 ===== */}
      {randomOpen && (
        <div className="browse-drawer-mask" onClick={() => setRandomOpen(false)}>
          <div className="browse-drawer browse-random-modal" role="dialog" aria-modal="true" aria-label={t("摇一摇抽剧")} tabIndex={-1} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && setRandomOpen(false)}>
            <div className="browse-drawer-head">
              <div className="browse-drawer-title">
                <Film size={17} />
                <span>{t("剧荒摇一摇")}</span>
              </div>
              <button className="icon-btn" onClick={() => setRandomOpen(false)} title={t("关闭")} aria-label={t("关闭")}>
                <X size={16} />
              </button>
            </div>
            <div className="browse-random-body">
              <RandomDrama active={active && randomOpen} onNavigate={(next) => { setRandomOpen(false); onNavigate?.(next); }} />
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`dm-toast dm-toast-${toast.type}`} onClick={() => setToast(null)}>
          {t(toast.text)}
        </div>
      )}
    </div>
  );
}

export default Browse;

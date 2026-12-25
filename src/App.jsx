import { t, useLanguage } from './i18n';
// 红果短剧：版本及发行状态见 package.json 和 docs/release-6.4.md。
import React, { Suspense, lazy, useState, useEffect, useLayoutEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';
import { Toaster } from 'sonner';
import { Film, Settings, Play, Home, Search, Clock, User, BarChart3, X } from './components/icons';
import { initializeTheme } from './theme';
import useStealthWindow from './components/useStealthWindow';
import './components/StealthWindow.css';
const AppUpdateNotice = lazy(() => import('./components/AppUpdateNotice'));
const AnnouncementNotice = lazy(() => import('./components/AnnouncementNotice'));
const ComplianceModal = lazy(() => import('./components/ComplianceModal'));
import DiscoverRail from './components/discover/DiscoverRail';
import DiscoverTopBar from './components/discover/DiscoverTopBar';
import { StudioWindowControls } from './components/studio/StudioUi';
import FollowHubHeader from './components/follow/FollowHubHeader';
import ErrorBoundary from './components/ErrorBoundary';
import useDialogKeyboard from './components/useDialogKeyboard';
import { pauseHiddenMedia, updateVisitedPages } from './pageLifecycle.mjs';
import { startAccountSync, subscribeAccountSync, getAccountSync, invalidateAccountSync } from './account-sync';
// 默认首屏 = 推荐页：静态导入，避免首帧命中 Suspense 骨架屏。
import RecommendFeed from './components/RecommendFeed';

const HongguoDownload = lazy(() => import('./components/HongguoDownload'));
const SettingsPage = lazy(() => import('./components/Settings'));
const Browse = lazy(() => import('./components/Browse'));
const Rankings = lazy(() => import('./components/Rankings'));
const WatchHistory = lazy(() => import('./components/WatchHistory'));
const SeriesDetail = lazy(() => import('./components/SeriesDetail'));
const ReleaseCalendar = lazy(() => import('./components/ReleaseCalendar'));
const AccountManagement = lazy(() => import('./components/AccountManagement'));
const DiscoverSearchSheet = lazy(() => import('./components/DiscoverSearchSheet'));
const GravityField = lazy(() => import('./components/gravity/GravityField'));

// 隐藏常驻页面在 inactive 期间跳过 React 子树调和；切走时仍渲染一次以接收 active=false 并暂停副作用。
const KeepAliveSlot = React.memo(
  function KeepAliveSlot({ active: _active, children }) {
    return children;
  },
  (prev, next) => !prev.active && !next.active
);

const MENU = [
  { id: 'recommend', label: '推荐', icon: Film, group: '发现' },
  { id: 'gravity', label: '漫游', icon: Home, group: '发现' },
  { id: 'detail', label: '剧集详情', icon: Film, group: '发现' },
  { id: 'browse', label: '片库', icon: Home, group: '发现' },
  { id: 'rankings', label: '榜单', icon: BarChart3, group: '发现' },
  { id: 'history', label: '追剧', icon: Clock, group: '我的' },
  { id: 'calendar', label: '收藏与预约', icon: Clock, group: '我的' },
  { id: 'player', label: '剧场', icon: Play, group: '我的' },
  { id: 'account', label: '账号', icon: User, group: '我的' },
  { id: 'settings', label: '设置', icon: Settings, group: '设置' },
];

export default function App({ platformPages = {} }) {
  useLanguage();
  const mobile = window.electronAPI?.platform === 'android';
  // 启动即同步一次账号数据（本地无数据或超 24h 才真正请求），状态供全局提示与账号页共用。
  const accountSync = useSyncExternalStore(subscribeAccountSync, getAccountSync, getAccountSync);
  useEffect(() => { startAccountSync(); }, []);
  // 记住被用户关闭过的错误文案；同步错误一旦变化会重新提示。
  const [accountSyncErrorDismissed, setAccountSyncErrorDismissed] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const navigationHistory = useRef(['recommend']);
  const backNavigation = useRef(false);
  useEffect(() => { if (mobile) console.info('HG:shared-react:ready'); }, [mobile]);
  const { stealthMode, toggleStealth, stealthError } = useStealthWindow();
  const [wakeRegionFocus, setWakeRegionFocus] = useState(0);
  const [wakeSettingsOpening, setWakeSettingsOpening] = useState(false);
  const [toolbarQuery, setToolbarQuery] = useState('');
  const toolbarQueryRef = useRef('');
  toolbarQueryRef.current = toolbarQuery;
  const searchInputRef = useRef(null);
  const [searchOverlayOpen, setSearchOverlayOpen] = useState(false);
  const [searchOverlayPayload, setSearchOverlayPayload] = useState(null);
  useLayoutEffect(() => initializeTheme(), []);
  const [actionsHidden, setActionsHidden] = useState(false);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [page, setPage] = useState('recommend');
  const [followTab, setFollowTab] = useState('following');
  const pageRef = useRef('recommend');
  const pagePrefetchTimer = useRef(null);
  const prefetchedPages = useRef(new Set());
  const prefetchPage = (id) => {
    clearTimeout(pagePrefetchTimer.current);
    if (mobile || prefetchedPages.current.has(id)) return;
    pagePrefetchTimer.current = setTimeout(() => {
      // 悬停导航时预热目标页的主数据（主进程带短缓存），点开即可直接出内容。
      if (id === 'calendar' && window.electronAPI?.getNewReleases) {
        prefetchedPages.current.add(id);
        window.electronAPI.getNewReleases({ pages: 2 }).catch(() => {});
      } else if (id === 'rankings' && window.electronAPI?.browseList) {
        prefetchedPages.current.add(id);
        window.electronAPI.browseList({
          source: 'hongguo', category: 'hot-drama', genre: '', page: 1,
          forceRefresh: false, catalogChannel: 'web', catalogScope: 'browse',
        }).catch(() => {});
      }
    }, 120);
  };
  const cancelPagePrefetch = () => clearTimeout(pagePrefetchTimer.current);
  const calendarRequest = useRef(0);
  const calendarOpeningRef = useRef(false);
  const [calendarOpening, setCalendarOpening] = useState('');
  const [visited, setVisited] = useState(['recommend']);
  const [storageError, setStorageError] = useState('');
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [appInfo, setAppInfo] = useState(null); // { version, brand, appName }
  const [playerMounted, setPlayerMounted] = useState(false);
  const [playerBackTo, setPlayerBackTo] = useState('history'); // 播放页返回来源：recommend / detail / browse / rankings / history / calendar
  const [feedTheaterMode, setFeedTheaterMode] = useState(false); // 推荐流原地窗口全集模式（唯一播放页）
  const inTheater = page === 'recommend' && feedTheaterMode;
  const [feedTheaterTarget, setFeedTheaterTarget] = useState(null); // 外部（历史记录/片库等）点播传入的剧集目标
  const feedTheaterTargetRef = useRef(null);
  feedTheaterTargetRef.current = feedTheaterTarget;
  const playerBackToRef = useRef('history');
  playerBackToRef.current = playerBackTo;
  const navigateRef = useRef(null);
  const [dissolveFrame, setDissolveFrame] = useState(null); // 沉浸播放页 → 工作台：离场定格收拢画面
  const [pageEntering, setPageEntering] = useState(''); // 进入沉浸页：画面淡入而不是硬切
  const transitionTimers = useRef({ dissolve: null, enter: null });
  const [detailTarget, setDetailTarget] = useState(null); // 推荐流/卡片 -> 剧集详情选中
  const [detailBackTo, setDetailBackTo] = useState('recommend'); // 详情页返回来源：recommend / browse / rankings / history / calendar 等
  const rememberPlayerSeries = useCallback(() => {}, []);

  const [noticesReady, setNoticesReady] = useState(false);

  useEffect(() => {
    window.electronAPI?.getAlwaysOnTop?.()?.then(setAlwaysOnTop)?.catch?.(() => {});
    window.electronAPI?.getAppInfo?.()?.then((info) => {
      setAppInfo(info);
    })?.catch?.(() => {});
    const timer = setTimeout(() => setNoticesReady(true), 1200);
    // 推荐流首屏首帧渲染完成（或 8s 兜底）后再错峰预热「新剧 / 榜单 / 片库」，
    // 避免与首屏视频解析、解码争抢带宽和主线程。
    let cancelled = false;
    let warmed = false;
    let warmTimer = null;
    const runWarm = async () => {
      if (cancelled || warmed) return;
      warmed = true;
      clearTimeout(warmTimer);
      window.removeEventListener('hg:first-frame', onFirstFrame);
      try { await window.electronAPI?.getNewReleases?.({ pages: 2 }); } catch {}
      if (cancelled) return;
      try { await window.electronAPI?.browseList?.({ source: 'hongguo', category: 'hot-drama', page: 1, catalogScope: 'browse' }); } catch {}
      if (cancelled) return;
      try { await window.electronAPI?.browseList?.({ source: 'hongguo', category: 'real-drama', page: 1, catalogScope: 'browse' }); } catch {}
    };
    const onFirstFrame = () => {
      clearTimeout(warmTimer);
      warmTimer = setTimeout(runWarm, 600);
    };
    window.addEventListener('hg:first-frame', onFirstFrame, { once: true });
    warmTimer = setTimeout(runWarm, 8000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(warmTimer);
      window.removeEventListener('hg:first-frame', onFirstFrame);
    };
  }, []);

  useEffect(() => {
    window.electronAPI?.setWindowChrome?.('dark')?.catch?.(() => {});
  }, []);

  // 离线时保留本机缓存内容，并给出明确的恢复路径；恢复后各页面自己的重试逻辑继续工作。
  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (mobile || typeof window.addEventListener !== 'function') return undefined;
    const onGlobalKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select?.();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [mobile]);

  useEffect(() => {
    if (!inTheater || mobile || typeof window.addEventListener !== 'function') return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
      if ((event.code === 'KeyH' || String(event.key || '').toLowerCase() === 'h')) {
        event.preventDefault();
        setActionsHidden((hidden) => !hidden);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inTheater, mobile]);

  useEffect(() => window.electronAPI?.onStorageError?.((data) => {
    setStorageError(data === null ? '' : data?.error || '数据保存失败，请检查磁盘空间和目录权限后重试。');
  }), []);

  // 主进程发来的导航指令（例如浏览页点「立即播放」）
  useEffect(() => {
    if (!window.electronAPI?.onNavigate) return undefined;
    return window.electronAPI.onNavigate((data) => {
      if (!data || !data.page) return;
      navigate(data.page, data.payload);
    });
  }, []);

  // 沉浸播放页离场时直接复用现有封面图做淡出，避免在主线程同步 drawImage + toDataURL('image/jpeg') 阻塞切页帧。
  const captureStageFrame = (sourcePage) => {
    try {
      const poster = document.querySelector(`.main-content[data-page="${sourcePage}"] .feed-poster`);
      const background = poster ? window.getComputedStyle(poster).backgroundImage : '';
      const match = background && background.match(/url\(["']?(.*?)["']?\)/);
      return match ? match[1] : '';
    } catch {
      return '';
    }
  };

  const playPageTransition = (from, nextPage) => {
    const timers = transitionTimers.current;
    const isStudioTarget = !['player', 'recommend', 'detail'].includes(nextPage);
    const isFollowSwitch = (from === 'history' && nextPage === 'calendar') || (from === 'calendar' && nextPage === 'history');
    if (from === 'player' && isStudioTarget) {
      const frame = captureStageFrame('player');
      if (frame) {
        clearTimeout(timers.dissolve);
        setDissolveFrame({ src: frame, id: Date.now() });
        timers.dissolve = setTimeout(() => setDissolveFrame(null), 460);
      }
    } else if (nextPage === 'player') {
      clearTimeout(timers.enter);
      setPageEntering('player');
      timers.enter = setTimeout(() => setPageEntering(''), 260);
    } else if (from !== nextPage && nextPage !== 'detail' && !isFollowSwitch) {
      clearTimeout(timers.enter);
      setPageEntering(nextPage);
      timers.enter = setTimeout(() => setPageEntering(''), 180);
    }
  };

  useEffect(() => () => {
    Object.values(transitionTimers.current).forEach(timer => clearTimeout(timer));
  }, []);

  const navigate = (nextPage, payload) => {
    if (nextPage === 'detail') {
      if (payload?.fromPage) {
        setDetailBackTo(payload.fromPage);
      } else if (pageRef.current && pageRef.current !== 'detail') {
        setDetailBackTo(pageRef.current);
      }
      setDetailTarget(payload && (payload.seriesId || payload.id) ? payload : null);
    }
    if (nextPage === 'history') {
      setFollowTab(payload?.followTab === 'history' ? 'history' : 'following');
    } else if (nextPage === 'calendar') {
      setFollowTab(payload?.followTab === 'new' ? 'new' : payload?.followTab === 'reservations' ? 'reservations' : 'favorites');
    }
    // 统一播放页：所有进入 player 的请求（含历史记录/片库/榜单）均复用推荐流图 1 播放页
    if (nextPage === 'player') {
      if (pageRef.current && pageRef.current !== 'player') {
        setPlayerBackTo(pageRef.current);
      }
      if (payload && (payload.seriesId || payload.id)) {
        setFeedTheaterTarget({ ...payload, ts: Date.now() });
      }
      setFeedTheaterMode(true);
      setPlayerMounted(true);
      setActionsHidden(false);
      nextPage = 'recommend';
    } else if (nextPage !== 'recommend') {
      setFeedTheaterMode(false);
      setFeedTheaterTarget(null);
      setPlayerMounted(false);
      setActionsHidden(false);
    }
    setMoreOpen(false);
    if (nextPage !== pageRef.current) playPageTransition(pageRef.current, nextPage);
    if (mobile && nextPage !== pageRef.current) {
      if (!backNavigation.current) navigationHistory.current.push(nextPage);
      backNavigation.current = false;
    }
    if (nextPage !== pageRef.current) {
      if (typeof performance !== 'undefined' && performance.mark) {
        try {
          performance.mark(`hg:nav-start:${nextPage}`);
        } catch {}
      }
      calendarRequest.current++;
      calendarOpeningRef.current = false;
      setCalendarOpening('');
      // 工具栏搜索词只作用于当前页：切页时清空，避免其他 TAB 继续用旧关键词过滤。
      setToolbarQuery('');
      pageRef.current = nextPage;
    }
    setVisited((pages) => updateVisitedPages(pages, nextPage, { max: 4, pinned: ['recommend'] }));
    setPage(nextPage);
  };
  navigateRef.current = navigate;

  // 页面切换完成后记录一次耗时（仅 dev 或开启 localStorage.hg_perf='1' 时输出控制台）。
  useEffect(() => {
    if (typeof performance === 'undefined' || !performance.mark || !performance.measure) return;
    const startMark = `hg:nav-start:${page}`;
    if (!performance.getEntriesByName(startMark).length) return;
    const rafId = requestAnimationFrame(() => {
      try {
        const measure = performance.measure(`hg:nav:${page}`, startMark);
        const debugPerf = import.meta.env.DEV || localStorage.getItem('hg_perf') === '1';
        if (debugPerf && measure) {
          console.info(`[HG-Perf] 切换至 ${page}: ${measure.duration.toFixed(1)}ms`);
        }
        performance.clearMarks(startMark);
        performance.clearMeasures(`hg:nav:${page}`);
      } catch {}
    });
    return () => cancelAnimationFrame(rafId);
  }, [page]);

  const clearToolbarQuery = useCallback(() => setToolbarQuery(''), []);

  const handleOpenPlayer = useCallback(() => {
    navigateRef.current?.('player');
  }, []);

  const handleBrowseSearchKeyword = useCallback((keyword) => {
    const q = String(keyword || '').trim();
    if (!q) return;
    setToolbarQuery(q);
    setSearchOverlayPayload({ keyword: q, ts: Date.now() });
    setSearchOverlayOpen(true);
  }, []);

  const handleTheaterModeChange = useCallback((next) => {
    setFeedTheaterMode(next);
    if (!next) {
      setPlayerMounted(false);
      if (feedTheaterTargetRef.current) {
        const prevBack = playerBackToRef.current;
        const back = prevBack && prevBack !== 'player' && prevBack !== 'recommend' ? prevBack : 'history';
        setFeedTheaterTarget(null);
        navigateRef.current?.(back);
      }
    }
  }, []);

  const handleStealthMode = useCallback(() => {
    setEpisodesOpen(false);
    void toggleStealth(true);
  }, [toggleStealth]);

  const handleCalendarPlay = useCallback(async ({ seriesId }) => {
    if (pageRef.current !== 'calendar' || calendarOpeningRef.current) return;
    const version = ++calendarRequest.current;
    calendarOpeningRef.current = true;
    setCalendarOpening(seriesId);
    try {
      const payload = { seriesId, resume: true };
      let result = await window.electronAPI.playSeries(payload);
      if (version !== calendarRequest.current) return;
      if (!result?.success && result?.code === 'SERIES_NOT_FOUND') {
        const resolved = await window.electronAPI.searchResolve(seriesId);
        if (version !== calendarRequest.current) return;
        if (!resolved?.success) throw new Error(resolved?.error || '加载剧集失败，请重试');
        result = await window.electronAPI.playSeries(payload);
      }
      if (!result?.success) throw new Error(result?.error || '打开播放失败，请重试');
    } catch (error) {
      if (version === calendarRequest.current) setStorageError(error.message);
    } finally {
      if (version === calendarRequest.current) { calendarOpeningRef.current = false; setCalendarOpening(''); }
    }
  }, []);

  // 追剧枢纽的四个视图分布在两个页面：继续观看/观看历史在 history，收藏/预约在 calendar。
  const openFollowTab = useCallback((tab) => {
    navigateRef.current?.(tab === 'favorites' || tab === 'reservations' ? 'calendar' : 'history', { followTab: tab });
  }, []);

  useEffect(() => {
    if (!mobile) return;
    window.appBack = () => {
      if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
      if (moreOpen) { setMoreOpen(false); return true; }
      if (episodesOpen) { setEpisodesOpen(false); return true; }
      if ([...document.querySelectorAll('[role="dialog"], .browse-drawer, .proxy-modal, .player-confirm')].some(element => element.getClientRects().length)) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true;
      }
      if (navigationHistory.current.length > 1) {
        navigationHistory.current.pop(); backNavigation.current = true;
        navigate(navigationHistory.current.at(-1)); return true;
      }
      return false;
    };
    return () => { delete window.appBack; };
  }, [mobile, moreOpen, episodesOpen]);

  const renderPage = (id) => {
    const isActive = page === id;
    const activeLiveQuery = isActive ? toolbarQuery : '';
    switch (id) {
      case 'browse':
        // 片库检索统一走顶栏 DiscoverSearchSheet 弹层，不再绑定 liveQuery。
        return <Browse active={isActive} liveQuery="" onClearLiveQuery={clearToolbarQuery} onNavigate={navigate} onSearchKeyword={handleBrowseSearchKeyword} />;
      case 'gravity':
        return <GravityField active={isActive} onNavigate={navigate} onOpenSearch={handleOpenSearch} />;
      case 'rankings':
        return <Rankings active={isActive} onNavigate={navigate} liveQuery={activeLiveQuery} onClearLiveQuery={clearToolbarQuery} />;
      case 'recommend':
        return (
          <RecommendFeed
            active={isActive}
            theaterMode={feedTheaterMode}
            theaterTarget={feedTheaterTarget}
            onTheaterModeChange={handleTheaterModeChange}
            onNavigate={navigate}
            onOpenSearch={handleOpenSearch}
            onStealthMode={mobile ? undefined : handleStealthMode}
            actionsHidden={actionsHidden}
          />
        );
      case 'detail':
        return isActive ? <SeriesDetail onNavigate={navigate} target={detailTarget} backTo={detailBackTo} onBack={() => navigate(detailBackTo || 'recommend')} /> : null;
      case 'calendar':
        return <ReleaseCalendar hideHubHeader opening={calendarOpening} active={isActive} onNavigate={navigate} liveQuery={activeLiveQuery} onClearLiveQuery={clearToolbarQuery} followTab={followTab} onFollowTabChange={openFollowTab} onPlay={handleCalendarPlay} />;
      case 'history':
        return <WatchHistory hideHubHeader active={isActive} hasActivePlayer={playerMounted} onOpenPlayer={handleOpenPlayer} onNavigate={navigate} liveQuery={activeLiveQuery} onClearLiveQuery={clearToolbarQuery} followTab={followTab} onFollowTabChange={openFollowTab} />;
      case 'account':
        if (mobile && platformPages.mine) return React.createElement(platformPages.mine, { active: isActive, onNavigate: navigate, appInfo });
        return <AccountManagement active={isActive} onNavigate={navigate} accountSync={accountSync} onSync={startAccountSync} onInvalidateSync={invalidateAccountSync} appInfo={appInfo} />;
      case 'settings':
        if (platformPages.settings) return React.createElement(platformPages.settings, { active: isActive, appInfo });
        return <SettingsPage active={isActive} preview={appInfo?.preview} appInfo={appInfo} wakeRegionFocus={wakeRegionFocus} />;
      case 'download':
      default:
        return <HongguoDownload active={isActive} onNavigate={navigate} />;
    }
  };

  const isMac = appInfo?.platform === 'darwin' || (!appInfo?.platform && /Mac/.test(navigator.platform));
  const isWin = appInfo?.platform === 'win32' || (!appInfo?.platform && /Win/.test(navigator.platform));
  const currentPage = MENU.find((item) => item.id === page);
  const PRIMARY_TABS = MENU.filter((item) => ['recommend', 'browse', 'rankings', 'history'].includes(item.id));
  const UTILITY_TABS = MENU.filter((item) => ['settings'].includes(item.id));
  const PAGE_SUBTITLES = {
    gravity: '漫游 / 翻卡发现',
    browse: '片库 / 精选剧场',
    rankings: '榜单 / 热播刻度',
    account: '账号 / 云端同步与观影画像',
    settings: '设置 / 偏好与线路',
  };
  const pageSubtitle = (id) => {
    if (id === 'history') return followTab === 'history' ? '追剧 / 观看历史' : '追剧 / 继续观看';
    if (id === 'calendar') {
      if (followTab === 'new') return '新剧 / 近 7 天上新';
      return followTab === 'reservations' ? '追剧 / 预约' : '追剧 / 收藏';
    }
    return PAGE_SUBTITLES[id] || currentPage?.label || '发现片库 / 精选剧场';
  };
  const showDesktopRail = !mobile && page !== 'player' && page !== 'detail' && page !== 'recommend';
  const glassDiscover = !mobile && page !== 'player' && page !== 'recommend' && page !== 'detail';
  const versionBadge = appInfo?.version ? `v${String(appInfo.version).replace(/^(\d+\.\d+).*/, '$1')} PRO` : 'v1.0 PRO';

  const searchDebounceRef = useRef(null);
  const closeSearchOverlay = useCallback(() => {
    clearTimeout(searchDebounceRef.current);
    setSearchOverlayOpen(false);
  }, []);

  useEffect(() => () => clearTimeout(searchDebounceRef.current), []);

  // 搜索是 modal：初始焦点进入弹层，Tab 在弹层内循环，Escape 关闭并把焦点还给触发元素。
  useDialogKeyboard(searchOverlayOpen, closeSearchOverlay, '.search-sheet');

  useEffect(() => {
    if (page === 'player' || page === 'recommend') {
      clearTimeout(searchDebounceRef.current);
      setSearchOverlayOpen(false);
    }
  }, [page]);

  // visited 页面保持挂载；切页或窗口最小化/隐藏时停掉非画中画媒体，避免后台出声。
  useEffect(() => { pauseHiddenMedia(document, page); }, [page]);
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) return;
      for (const video of document.querySelectorAll('video')) {
        if (video === document.pictureInPictureElement || video.paused) continue;
        video.pause();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const openSearchOverlayWith = useCallback((rawValue) => {
    const q = String(rawValue || '').trim();
    const isLinkOrId = /^https?:\/\//i.test(q) || /hongguoduanju\.com/i.test(q) || /^\d{6,30}$/.test(q);
    setSearchOverlayPayload({
      mode: isLinkOrId ? 'input' : 'search',
      query: q,
      nonce: Date.now(),
    });
    setSearchOverlayOpen(true);
  }, []);

  const handleOpenSearch = useCallback(() => {
    openSearchOverlayWith(toolbarQueryRef.current);
  }, [openSearchOverlayWith]);

  const handleToolbarSearchChange = (nextValue) => {
    // 输入过程只更新输入框，不触发搜索；用户提交（回车/点击搜索）时才打开搜索弹层。
    clearTimeout(searchDebounceRef.current);
    setToolbarQuery(nextValue);
  };

  const handleToolbarSearchSubmit = (e) => {
    e.preventDefault();
    clearTimeout(searchDebounceRef.current);
    openSearchOverlayWith(toolbarQuery);
  };

  const handleWindowControl = (action) => {
    window.electronAPI?.windowControl?.(action)?.catch?.(() => {});
  };

  return (
    <MotionConfig reducedMotion="user">
    <LazyMotion features={domAnimation}>
    <div className={`app-layout ${mobile ? 'platform-android' : ''} ${stealthMode ? 'stealth-mode' : ''} ${isMac ? 'platform-mac' : ''} ${isWin ? 'platform-win' : ''} layout-landscape ${page === 'player' ? 'player-focused' : ''} ${page === 'recommend' ? 'recommend-focused' : ''} ${glassDiscover ? 'glass-discover-mode' : ''}`} data-surface={page === 'player' || page === 'recommend' ? 'cinema' : 'workstation'}>
      {Boolean(pageEntering) && <div className="hg-nav-progress" aria-hidden="true" />}
      {!mobile && isWin && <StudioWindowControls />}
      <div className="main-wrapper">
        {glassDiscover && (
          <>
            <div className="glass-ambient-glow-1" aria-hidden="true" />
            <div className="glass-ambient-glow-2" aria-hidden="true" />
          </>
        )}
        {!glassDiscover && page !== 'recommend' && page !== 'detail' && (
        <header className="window-toolbar">
          {mobile ? (
            <div className="toolbar-left-cluster">
              <button className="mobile-back btn btn-outline btn-sm" aria-label={t("返回上一页")} onClick={() => window.appBack?.()}>{t("返回")}</button>
              <h1 className="toolbar-location">{t(currentPage?.label)}</h1>
            </div>
          ) : (
            <div className="toolbar-left-cluster">
              <div className="atelier-brand">
                <span className="studio-brand-dot" aria-hidden="true" />
                <span className="atelier-brand-name">
                  {t('红果')} <span className="studio-brand-sep">·</span> STUDIO
                </span>
                <span className="studio-version-badge">{versionBadge}</span>
              </div>
              <nav className="atelier-nav" aria-label={t("主导航")}>
                {PRIMARY_TABS.map((item) => {
                  const isActive = page === item.id || (item.id === 'history' && page === 'calendar');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`atelier-nav-tab ${isActive ? 'active' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                      onMouseEnter={() => prefetchPage(item.id)}
                      onMouseLeave={cancelPagePrefetch}
                      onFocus={() => prefetchPage(item.id)}
                      onClick={() => navigate(item.id)}
                    >
                      <span>{t(item.label)}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          )}
          {!mobile && (
            <form
              className="toolbar-search-bar"
              onSubmit={handleToolbarSearchSubmit}
            >
              <Search size={15} className="toolbar-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                className="toolbar-search-input"
                aria-label={t("检索母带片源、剧名或 ID")}
                placeholder={t("Ctrl+K 检索母带片源、剧名或ID...")}
                value={toolbarQuery}
                onChange={(e) => handleToolbarSearchChange(e.target.value)}
              />
              {toolbarQuery ? (
                <>
                  <button
                    type="button"
                    className="toolbar-search-clear"
                    aria-label={t("清空搜索")}
                    onClick={() => setToolbarQuery('')}
                  >
                    <X size={12} />
                  </button>
                  <button type="submit" className="toolbar-search-submit">
                    {t("搜索")}
                  </button>
                </>
              ) : (
                <kbd className="toolbar-search-kbd">Ctrl+K</kbd>
              )}
            </form>
          )}
          <div className="toolbar-actions">
            {!mobile && inTheater && <button className="btn btn-outline btn-sm" onClick={() => { setEpisodesOpen(false); toggleStealth(true); }} title={t("小窗置顶播放并在支持的系统上跨虚拟桌面可见；鼠标移开时暂停隐藏，移回继续；Esc 退出")}>{t("小窗模式")}</button>}
            {inTheater && <button className="btn btn-outline btn-sm player-actions-toggle" aria-pressed={actionsHidden}
              onClick={() => setActionsHidden(hidden => !hidden)}>{t(actionsHidden ? '显示按钮' : '隐藏按钮')}</button>}
            {!mobile && (
              <div className="atelier-utility-dock" role="group" aria-label={t("工具与设置")}>
                {UTILITY_TABS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`atelier-util-btn ${page === item.id ? 'active' : ''}`}
                      aria-label={t(item.label)}
                      title={t(item.label)}
                      aria-current={page === item.id ? 'page' : undefined}
                      onClick={() => navigate(item.id)}
                    >
                      <Icon size={16} />
                    </button>
                  );
                })}
                <button
                  type="button"
                  className={`atelier-util-btn pin-toggle ${alwaysOnTop ? 'active' : ''}`}
                  aria-pressed={alwaysOnTop}
                  disabled={pinBusy}
                  aria-label={t(alwaysOnTop ? '取消置顶' : '置顶')}
                  title={t(alwaysOnTop ? '取消置顶' : '置顶')}
                  onClick={async () => {
                    setPinBusy(true);
                    try { setAlwaysOnTop(await window.electronAPI.setAlwaysOnTop(!alwaysOnTop)); }
                    catch { setStorageError('置顶切换失败，请重试。'); }
                    finally { setPinBusy(false); }
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill={alwaysOnTop ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3h8l-1 6 4 4v2H5v-2l4-4-1-6Z" /><path d="M12 15v6" /></svg>
                </button>
              </div>
            )}
            {!mobile && <span className="studio-toolbar-divider" aria-hidden="true" />}
            {!mobile && (
              <button
                type="button"
                className={`studio-account-btn ${page === 'account' ? 'active' : ''}`}
                aria-label={t("红果账号")}
                title={t("工作站账户与偏好")}
                aria-current={page === 'account' ? 'page' : undefined}
                onClick={() => navigate('account')}
              >
                <span className="studio-account-avatar">
                  <User size={16} />
                </span>
              </button>
            )}
            {isWin && !mobile && (
              <>
                <span className="studio-toolbar-divider" aria-hidden="true" />
                <div className="toolbar-win-controls">
                  <button type="button" className="atelier-util-btn" aria-label={t('最小化')} title={t('最小化')} onClick={() => handleWindowControl('minimize')}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                  </button>
                  <button type="button" className="atelier-util-btn" aria-label={t('最大化')} title={t('最大化')} onClick={() => handleWindowControl('maximize')}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /></svg>
                  </button>
                  <button type="button" className="atelier-util-btn toolbar-win-close" aria-label={t('关闭')} title={t('关闭')} onClick={() => handleWindowControl('close')}>
                    <X size={14} />
                  </button>
                </div>
              </>
            )}
          </div>
        </header>
        )}
        <div className={showDesktopRail ? 'glass-app-shell' : 'standard-app-shell'}>
          {showDesktopRail && (
            <DiscoverRail
              page={page}
              followTab={followTab}
              onNavigate={navigate}
              onPrefetch={prefetchPage}
              onCancelPrefetch={cancelPagePrefetch}
            />
          )}
          <div className={showDesktopRail ? 'glass-main-window' : 'standard-main-window'}>
            {glassDiscover && (
              <DiscoverTopBar
                subtitle={pageSubtitle(page)}
                searchInputRef={searchInputRef}
                query={toolbarQuery}
                onQueryChange={handleToolbarSearchChange}
                onSearchSubmit={handleToolbarSearchSubmit}
                onClearQuery={() => { clearTimeout(searchDebounceRef.current); setToolbarQuery(''); }}
                onNavigate={navigate}
                placeholder={page === 'calendar' ? '搜索我的收藏、预约或今日上新...' : '搜索短剧、导演、演员或题材...'}
                isMac={isMac}
                isWin={isWin}
                onWindowControl={handleWindowControl}
              />
            )}
        {noticesReady && !mobile && !appInfo?.preview && (
          <Suspense fallback={null}>
            <AppUpdateNotice />
            <AnnouncementNotice />
          </Suspense>
        )}
        {stealthMode && <div className="stealth-toolbar"><span>{t("移开暂停隐藏 · 移回继续")}</span><div className="stealth-toolbar-actions">
          <button className="btn btn-outline btn-sm" disabled={wakeSettingsOpening} onClick={async () => {
            if (wakeSettingsOpening) return;
            setWakeSettingsOpening(true);
            try {
              const result = await window.electronAPI.setStealthMode(false);
              if (!result?.success) throw new Error(result?.error || '小窗切换失败，请重试');
              setWakeRegionFocus(value => value + 1);
              navigate('settings');
            } catch (error) { setStorageError(error.message || '小窗切换失败，请重试'); }
            finally { setWakeSettingsOpening(false); }
          }}>{t('设置唤醒区域')}</button>
          <button className="btn btn-outline btn-sm" disabled={wakeSettingsOpening} onClick={() => toggleStealth(false)}>{t("退出小窗")}</button>
        </div></div>}
        {stealthError && <div className="app-storage-error" role="alert">{t(stealthError)}</div>}
        {storageError && <div className="app-storage-error" role="alert"><span>{t(storageError)}</span><button className="btn btn-outline btn-sm" onClick={() => setStorageError('')}>{t("关闭提示")}</button></div>}
        {accountSync.status === 'loading' && <div className="app-offline-banner" role="status"><span className="app-offline-dot" aria-hidden="true" /><span>{t('正在同步账号观看记录与收藏…')}</span></div>}
        {accountSync.status === 'error' && accountSyncErrorDismissed !== accountSync.error && <div className="app-storage-error" role="alert"><span>{accountSync.error || '账号数据同步失败，已保留本地数据'}</span><button className="btn btn-outline btn-sm" onClick={() => setAccountSyncErrorDismissed(accountSync.error || '账号数据同步失败，已保留本地数据')}>{t("关闭提示")}</button></div>}
        {!online && <div className="app-offline-banner" role="status"><span className="app-offline-dot" aria-hidden="true" /><span>{t('网络连接已断开，当前展示本机缓存内容；恢复后推荐流与详情会自动重试。')}</span></div>}
        {(page === 'history' || (page === 'calendar' && followTab !== 'new')) && !mobile && (
          <div className="w-full max-w-[1680px] mx-auto px-4 md:px-6 lg:px-7 pt-2 pb-2 shrink-0">
            <FollowHubHeader
              active={page === 'history' ? (followTab === 'history' ? 'history' : 'following') : (followTab === 'reservations' ? 'reservations' : 'favorites')}
              onSelect={openFollowTab}
              title="追剧"
              subtitle={t(
                page === 'history'
                  ? '接着上次的进度继续看，或翻看完整的观看记录。'
                  : (followTab === 'reservations' ? '查看预约与近 7 天首发短剧。' : '同步红果账号收藏，管理我的片单。')
              )}
            />
          </div>
        )}
        {visited.map((id) => (
          <main className={`main-content ${pageEntering === id ? 'page-enter' : ''}`} data-page={id} hidden={page !== id} key={id}>
            <ErrorBoundary
              key={`eb-${id}`}
              resetLabel="重试本页"
              onHome={id !== 'recommend' ? () => navigate('recommend') : undefined}
            >
              <Suspense fallback={
                <>
                  <div className="hg-nav-progress" aria-hidden="true" />
                  <div className="h-full w-full p-6 space-y-4" role="status" aria-label={t('正在加载页面…')}>
                    <div className="h-8 w-48 rounded-lg hg-skeleton" />
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div className="aspect-[3/4] rounded-xl hg-skeleton" />
                      <div className="aspect-[3/4] rounded-xl hg-skeleton" />
                      <div className="aspect-[3/4] rounded-xl hg-skeleton hidden sm:block" />
                      <div className="aspect-[3/4] rounded-xl hg-skeleton hidden sm:block" />
                    </div>
                  </div>
                </>
              }>
                <KeepAliveSlot active={page === id}>
                  {renderPage(id)}
                </KeepAliveSlot>
              </Suspense>
            </ErrorBoundary>
          </main>
        ))}
        {mobile && <nav className="mobile-navigation" aria-label={t("手机主导航")}>
          {[
            { key: 'browse', label: '发现', Icon: Home, onSelect: () => navigate('browse') },
            { key: 'search', label: '搜索', Icon: Search, onSelect: () => openSearchOverlayWith('') },
            { key: 'player', label: '剧库', Icon: Play, onSelect: () => navigate('player') },
            { key: 'history', label: '记录', Icon: Clock, onSelect: () => navigate('history') },
          ].map(item => (
            <button key={item.key} aria-current={page === item.key ? 'page' : undefined} onClick={item.onSelect}><item.Icon size={21} /><span>{t(item.label)}</span></button>
          ))}
          <button aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)}><Settings size={21} /><span>{t("更多")}</span></button>
        </nav>}
        {mobile && moreOpen && <div className="mobile-more-mask" onClick={() => setMoreOpen(false)}><section className="mobile-more" role="dialog" aria-modal="true" aria-label={t("更多功能")} onClick={event => event.stopPropagation()}>
          <h2>{t("更多功能")}</h2>
          {MENU.filter(item => !['browse','download','player','history'].includes(item.id)).map(item => {
            const Icon = item.icon; return <button key={item.id} onClick={() => navigate(item.id)}><Icon size={21} /><span>{t(item.label)}</span></button>;
          })}
          <button className="btn btn-outline" onClick={() => setMoreOpen(false)}>{t("关闭")}</button>
        </section></div>}
          </div>
        </div>
      </div>
      {searchOverlayOpen && (
        <div
          className="search-sheet-backdrop"
          onClick={closeSearchOverlay}
          onKeyDown={(e) => { if (e.key === 'Escape') closeSearchOverlay(); }}
        >
          <div className="search-sheet" role="dialog" aria-modal="true" aria-label={t("全网搜索")} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="search-sheet-head">
              <div className="search-sheet-title">
                <Search size={15} />
                <span>{t(searchOverlayPayload?.mode === 'input' ? '链接 / ID 解析' : '全网搜索短剧')}</span>
              </div>
              <button type="button" className="icon-btn" aria-label={t("关闭")} onClick={closeSearchOverlay}>
                <X size={16} />
              </button>
            </div>
            <div className="search-sheet-body">
              <Suspense fallback={<div className="py-12 text-center text-white/45 text-xs">{t('正在加载搜索…')}</div>}>
                {searchOverlayPayload?.mode === 'input' ? (
                  <HongguoDownload
                    embedded
                    active={searchOverlayOpen}
                    externalQuery={searchOverlayPayload}
                    onNavigate={(target, payload) => {
                      clearTimeout(searchDebounceRef.current);
                      setSearchOverlayOpen(false);
                      navigate(target, payload);
                    }}
                  />
                ) : (
                  <DiscoverSearchSheet
                    active={searchOverlayOpen}
                    query={searchOverlayPayload?.query ?? toolbarQuery}
                    nonce={searchOverlayPayload?.nonce || 0}
                    onSelectQuery={(term) => {
                      setToolbarQuery(term);
                      openSearchOverlayWith(term);
                    }}
                    onClose={() => {
                      clearTimeout(searchDebounceRef.current);
                      setSearchOverlayOpen(false);
                    }}
                    onNavigate={(target, payload) => {
                      clearTimeout(searchDebounceRef.current);
                      setSearchOverlayOpen(false);
                      navigate(target, payload);
                    }}
                  />
                )}
              </Suspense>
            </div>
          </div>
        </div>
      )}
      {dissolveFrame && (
        <div
          key={dissolveFrame.id}
          className="page-dissolve"
          aria-hidden="true"
          style={{ backgroundImage: `url("${dissolveFrame.src}")` }}
          onAnimationEnd={() => setDissolveFrame(null)}
        />
      )}
      <Suspense fallback={null}>
        <ComplianceModal />
      </Suspense>
      <Toaster
        theme="dark"
        position="top-center"
        offset={68}
        toastOptions={{
          style: {
            background: 'rgba(18, 18, 21, 0.95)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            color: '#f5f5f7',
            borderRadius: '12px',
            fontSize: '13px',
          },
        }}
      />
    </div>
    </LazyMotion>
    </MotionConfig>
  );
}

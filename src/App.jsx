import { t, useLanguage } from './i18n';
// 红果短剧：版本及发行状态见 package.json 和 docs/release-6.4.md。
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Film, Download, Settings, Play, Home, LayoutGrid, Flame, Heart, Bell, Search, Clock, User, BarChart3, X, NavExplore, NavRecommend, NavHistory, NavBookmark } from './components/icons';
import HongguoDownload from './components/HongguoDownload';
import DownloadManager from './components/DownloadManager';
import SettingsPage from './components/Settings';
import Player from './components/Player';
import Browse from './components/Browse';
import Rankings from './components/Rankings';
import WatchHistory from './components/WatchHistory';
import RecommendFeed from './components/RecommendFeed';
import SeriesDetail from './components/SeriesDetail';
import { initializeTheme } from './theme';
import useStealthWindow from './components/useStealthWindow';
import './components/StealthWindow.css';
import AppUpdateNotice from './components/AppUpdateNotice';
import AnnouncementNotice from './components/AnnouncementNotice';
import DramaFeed from './components/DramaFeed';
import ReleaseCalendar from './components/ReleaseCalendar';
import AccountManagement from './components/AccountManagement';
import CoverImage from './components/CoverImage';

const MENU = [
  { id: 'recommend', label: '推荐流', icon: Film, group: '发现' },
  { id: 'detail', label: '剧集详情', icon: Film, group: '发现' },
  { id: 'browse', label: '发现片库', icon: Home, group: '发现' },
  { id: 'rankings', label: '热播刻度', icon: BarChart3, group: '发现' },
  { id: 'history', label: '追剧与历史', icon: Clock, group: '我的' },
  { id: 'calendar', label: '收藏与上新', icon: Clock, group: '我的' },
  { id: 'player', label: '剧场播放', icon: Play, group: '我的' },
  { id: 'manager', label: '下载管理', icon: Download, group: '我的' },
  { id: 'account', label: '账号中心', icon: User, group: '我的' },
  { id: 'settings', label: '设置', icon: Settings, group: '设置' },
];

export default function App({ platformPages = {} }) {
  useLanguage();
  const mobile = window.electronAPI.platform === 'android';
  const [moreOpen, setMoreOpen] = useState(false);
  const navigationHistory = useRef(['recommend']);
  const backNavigation = useRef(false);
  useEffect(() => { if (mobile) console.info('HG:shared-react:ready'); }, [mobile]);
  const { stealthMode, toggleStealth, stealthError } = useStealthWindow();
  const [wakeRegionFocus, setWakeRegionFocus] = useState(0);
  const [wakeSettingsOpening, setWakeSettingsOpening] = useState(false);
  const [toolbarQuery, setToolbarQuery] = useState('');
  const searchInputRef = useRef(null);
  const [searchOverlayOpen, setSearchOverlayOpen] = useState(false);
  const [searchOverlayPayload, setSearchOverlayPayload] = useState(null);
  useLayoutEffect(() => initializeTheme(), []);
  const [actionsHidden, setActionsHidden] = useState(false);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [latestResume, setLatestResume] = useState(null);
  const [page, setPage] = useState('recommend');
  const pageRef = useRef('recommend');
  const seriesCoverCache = useRef({ at: 0, map: null });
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
  const [appInfo, setAppInfo] = useState(null); // { version, brand, appName }
  const [playerMounted, setPlayerMounted] = useState(false);
  const floatingPlayer = useRef(false);
  const setFloatingPlayer = useCallback(value => { floatingPlayer.current = value; }, []);
  const [playerTarget, setPlayerTarget] = useState(null); // 浏览页点播 -> 播放页选中
  const [playerBackTo, setPlayerBackTo] = useState('browse'); // 播放页返回来源：recommend / detail / browse
  const [dissolveFrame, setDissolveFrame] = useState(null); // 推荐流 → 发现页：离场定格画面
  const [feedReturn, setFeedReturn] = useState(false); // 从推荐流返回：左侧导航晚一步淡入
  const [pageEntering, setPageEntering] = useState(''); // 进入推荐流：画面淡入而不是硬切
  const transitionTimers = useRef({ dissolve: null, feedReturn: null, enter: null });
  const [detailTarget, setDetailTarget] = useState(null); // 推荐流/卡片 -> 剧集详情选中
  const rememberPlayerSeries = useCallback((seriesId) => {
    // 保留命令时间戳避免重复初始化；重新挂载时只按当前系列的最新断点恢复。
    setPlayerTarget(target => ({ seriesId, resume: true, autoplay: false, ts: target?.ts }));
  }, []);

  useEffect(() => {
    window.electronAPI.getAlwaysOnTop?.().then(setAlwaysOnTop);
    window.electronAPI.getAppInfo().then((info) => {
      setAppInfo(info);
    });
  }, []);

  useEffect(() => {
    if (mobile || !window.electronAPI?.getWatchHistory) return;
    let alive = true;
    const syncLatestResume = async () => {
      try {
        const res = await window.electronAPI.getWatchHistory();
        const list = Array.isArray(res) ? res : (Array.isArray(res?.results) ? res.results : (Array.isArray(res?.items) ? res.items : []));
        if (!alive || !list.length) return;
        const candidate = { ...(list.find((item) => !item?.completed) || list[0]) };
        const sid = String(candidate.series_id || candidate.seriesId || '');
        if (sid && window.electronAPI?.getSeriesList) {
          try {
            // 剧库封面缓存 60 秒，避免每次切换页面都重新拉完整剧库。
            const cached = seriesCoverCache.current;
            if (!cached.map || Date.now() - cached.at > 60_000) {
              const sList = await window.electronAPI.getSeriesList();
              cached.map = new Map(Array.isArray(sList)
                ? sList.filter((it) => it?.series_id && it?.cover).map((it) => [String(it.series_id), it.cover])
                : []);
              cached.at = Date.now();
            }
            const found = cached.map.get(sid);
            if (found) candidate.cover = found;
          } catch {}
        }
        if (alive) setLatestResume(candidate);
      } catch {}
    };
    syncLatestResume();
    const off = window.electronAPI.onWatchHistoryUpdated?.(syncLatestResume);
    return () => { alive = false; off?.(); };
  }, [mobile, page]);

  useEffect(() => {
    window.electronAPI.setWindowChrome?.('dark')?.catch?.(() => {});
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
    if (page !== 'player' || mobile || typeof window.addEventListener !== 'function') return undefined;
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
  }, [page, mobile]);

  useEffect(() => window.electronAPI.onStorageError?.((data) => {
    setStorageError(data === null ? '' : data?.error || '数据保存失败，请检查磁盘空间和目录权限后重试。');
  }), []);

  // 主进程发来的导航指令（例如浏览页点「立即播放」）
  useEffect(() => {
    if (!window.electronAPI.onNavigate) return undefined;
    return window.electronAPI.onNavigate((data) => {
      if (!data || !data.page) return;
      if (data.payload) setPlayerTarget({ ...data.payload, ts: Date.now() });
      navigate(data.page);
    });
  }, []);

  // 推荐流离场时抓一帧当前画面：先在原地定格，再溶解到发现页，避免整页硬切。
  const captureRecommendFrame = () => {
    try {
      const video = document.querySelector('.main-content[data-page="recommend"] video');
      if (video && video.videoWidth && video.readyState >= 2) {
        const scale = Math.min(1, 1280 / video.videoWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.82);
        if (data && data.length > 2048) return data;
      }
    } catch { /* 抓帧失败时退回封面 */ }
    const poster = document.querySelector('.main-content[data-page="recommend"] .feed-poster');
    const background = poster ? window.getComputedStyle(poster).backgroundImage : '';
    const match = background && background.match(/url\(["']?(.*?)["']?\)/);
    return match ? match[1] : '';
  };

  const playPageTransition = (from, nextPage) => {
    const timers = transitionTimers.current;
    if (from === 'recommend' && nextPage === 'browse') {
      const frame = captureRecommendFrame();
      if (frame) {
        clearTimeout(timers.dissolve);
        setDissolveFrame({ src: frame, id: Date.now() });
        timers.dissolve = setTimeout(() => setDissolveFrame(null), 460);
      }
      clearTimeout(timers.feedReturn);
      setFeedReturn(true);
      timers.feedReturn = setTimeout(() => setFeedReturn(false), 520);
    } else if (from === 'browse' && nextPage === 'recommend') {
      clearTimeout(timers.enter);
      setPageEntering('recommend');
      timers.enter = setTimeout(() => setPageEntering(''), 320);
    }
  };

  useEffect(() => () => {
    Object.values(transitionTimers.current).forEach(timer => clearTimeout(timer));
  }, []);

  const navigate = (nextPage, payload) => {
    if (nextPage === 'detail') {
      setDetailTarget(payload && (payload.seriesId || payload.id) ? payload : null);
    }
    if (nextPage === 'player' && pageRef.current && pageRef.current !== 'player') {
      setPlayerBackTo(pageRef.current);
    }
    setMoreOpen(false);
    if (nextPage !== pageRef.current) playPageTransition(pageRef.current, nextPage);
    if (mobile && nextPage !== pageRef.current) {
      if (!backNavigation.current) navigationHistory.current.push(nextPage);
      backNavigation.current = false;
    }
    if (nextPage !== pageRef.current) {
      calendarRequest.current++;
      calendarOpeningRef.current = false;
      setCalendarOpening('');
      pageRef.current = nextPage;
    }
    if (nextPage === 'player' || (nextPage === 'feed' && !floatingPlayer.current)) setPlayerMounted(nextPage === 'player');
    setVisited((pages) => pages.includes(nextPage) ? pages : [...pages, nextPage]);
    setPage(nextPage);
  };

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
    switch (id) {
      case 'browse':
        return <Browse active={page === id} onNavigate={navigate} onSearchKeyword={(keyword) => {
          const q = String(keyword || '').trim();
          if (!q) return;
          setToolbarQuery(q);
          setSearchOverlayPayload({ keyword: q, ts: Date.now() });
          setSearchOverlayOpen(true);
        }} />;
      case 'rankings':
        return <Rankings active={page === id} onNavigate={navigate} />;
      case 'recommend':
        return <RecommendFeed active={page === id} onNavigate={navigate} />;
      case 'detail':
        return page === id ? <SeriesDetail onNavigate={navigate} target={detailTarget} /> : null;
      case 'player':
        return playerMounted ? <Player portrait={false} episodesOpen={episodesOpen} setEpisodesOpen={setEpisodesOpen} actionsHidden={actionsHidden} active={page === id} target={playerTarget} backTo={playerBackTo} onSeriesSelected={rememberPlayerSeries} onFloatingChange={setFloatingPlayer} onNavigate={navigate} /> : null;
      case 'feed':
        return page === 'feed' ? <DramaFeed onNavigate={navigate} /> : null;
      case 'calendar':
        return <ReleaseCalendar opening={calendarOpening} active={page === id} onNavigate={navigate} onPlay={async ({ seriesId }) => {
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
        }} />;
      case 'history':
        return <WatchHistory active={page === id} hasActivePlayer={playerMounted} onOpenPlayer={() => navigate('player')} onNavigate={navigate} />;
      case 'account':
        return <AccountManagement active={page === id} />;
      case 'manager':
        return <DownloadManager active={page === id} onNavigate={navigate} />;
      case 'settings':
        if (platformPages.settings) return React.createElement(platformPages.settings, { active: page === id, appInfo });
        return <SettingsPage active={page === id} preview={appInfo?.preview} appInfo={appInfo} wakeRegionFocus={wakeRegionFocus} />;
      case 'download':
      default:
        return <HongguoDownload active={page === id} onNavigate={navigate} />;
    }
  };

  const isMac = appInfo?.platform === 'darwin' || (!appInfo?.platform && /Mac/.test(navigator.platform));
  const isWin = appInfo?.platform === 'win32' || (!appInfo?.platform && /Win/.test(navigator.platform));
  const currentPage = MENU.find((item) => item.id === page);
  const PRIMARY_TABS = MENU.filter((item) => ['recommend', 'browse', 'rankings', 'history', 'calendar'].includes(item.id));
  const UTILITY_TABS = MENU.filter((item) => ['settings'].includes(item.id));
  const DISCOVER_SIDEBAR = [
    { id: 'recommend', label: '推荐流', icon: NavRecommend },
    { id: 'browse', label: '发现片库', icon: NavExplore },
    { id: 'rankings', label: '热播刻度', icon: Flame },
    { id: 'history', label: '追剧与历史', icon: NavHistory },
    { id: 'calendar', label: '收藏与上新', icon: NavBookmark },
    { id: 'account', label: '账号中心', icon: User },
    { id: 'settings', label: '设置', icon: Settings },
  ];
  const PAGE_SUBTITLES = {
    browse: '发现片库 / 精选剧场',
    rankings: '热播刻度 / 聚光灯榜单台',
    history: '追剧与历史 / WATCHING & HISTORY',
    calendar: '收藏与上新 / COLLECTION & RELEASES',
    account: '账号中心 / 多端同步',
    manager: '下载管理 / 离线缓存',
    settings: '工作站设置 / 偏好与线路',
  };
  const glassDiscover = !mobile && page !== 'player' && page !== 'recommend' && page !== 'detail';
  const resumePercent = (latestResume?.total || latestResume?.totalEpisodes)
    ? Math.min(100, Math.max(8, Math.round((((latestResume.vid_index || latestResume.episodeIndex) || 1) / (latestResume.total || latestResume.totalEpisodes)) * 100)))
    : 45;
  const versionBadge = appInfo?.version ? `v${String(appInfo.version).replace(/^(\d+\.\d+).*/, '$1')} PRO` : 'v8.5 PRO';

  const handleToolbarSearchSubmit = (e) => {
    e.preventDefault();
    const q = toolbarQuery.trim();
    const isLinkOrId = /^https?:\/\//i.test(q) || /hongguoduanju\.com/i.test(q) || /^\d{6,30}$/.test(q);
    setSearchOverlayPayload({
      mode: isLinkOrId ? 'input' : 'search',
      query: q,
      nonce: Date.now(),
    });
    setSearchOverlayOpen(true);
  };

  const handleWindowControl = (action) => {
    window.electronAPI?.windowControl?.(action)?.catch?.(() => {});
  };

  return (
    <div className={`app-layout ${mobile ? 'platform-android' : ''} ${stealthMode ? 'stealth-mode' : ''} ${isMac ? 'platform-mac' : ''} ${isWin ? 'platform-win' : ''} layout-landscape ${page === 'player' ? 'player-focused' : ''} ${page === 'recommend' ? 'recommend-focused' : ''} ${feedReturn ? 'enter-from-feed' : ''} ${glassDiscover ? 'glass-discover-mode' : ''}`}>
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
                  const isActive = page === item.id;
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
                onChange={(e) => setToolbarQuery(e.target.value)}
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
            {!mobile && page === 'player' && <button className="btn btn-outline btn-sm" onClick={() => { setEpisodesOpen(false); toggleStealth(true); }} title={t("小窗置顶播放并在支持的系统上跨虚拟桌面可见；鼠标移开时暂停隐藏，移回继续；Esc 退出")}>{t("小窗模式")}</button>}
            {page === 'player' && <button className="btn btn-outline btn-sm player-actions-toggle" aria-pressed={actionsHidden}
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
        <div className={glassDiscover ? 'glass-app-shell' : 'standard-app-shell'}>
          {glassDiscover && (
            <aside className="floating-sidebar-pill glass-panel" aria-label={t('主导航栏')}>
              <div className="sidebar-top-stack">
                <div className="sidebar-logo-wrap">
                  <span className="sidebar-logo-glow" aria-hidden="true" />
                  <button
                    type="button"
                    className="sidebar-logo-btn"
                    aria-label="红果 · STUDIO"
                    onClick={() => navigate('browse')}
                  >
                    <Film size={20} />
                  </button>
                  <span className="sidebar-tooltip">红果 · STUDIO</span>
                </div>
                <span className="sidebar-divider" aria-hidden="true" />
                <nav className="sidebar-group" aria-label={t('主导航')}>
                  {DISCOVER_SIDEBAR.slice(0, 6).map((item) => {
                    const Icon = item.icon;
                    const isActive = page === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`floating-sidebar-btn ${isActive ? 'active' : ''}`}
                        aria-label={t(item.label)}
                        aria-current={isActive ? 'page' : undefined}
                        onMouseEnter={() => prefetchPage(item.id)}
                        onMouseLeave={cancelPagePrefetch}
                        onFocus={() => prefetchPage(item.id)}
                        onClick={() => navigate(item.id)}
                      >
                        <Icon size={20} strokeWidth={2} filled={isActive} />
                        <span className="sidebar-tooltip">{t(item.label)}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
              <div className="sidebar-bottom-stack">
                {(latestResume?.series_id || latestResume?.seriesId) && (
                  <button
                    type="button"
                    id="mini-continue-btn"
                    className="sidebar-mini-continue"
                    aria-label={t('继续观看')}
                    onClick={() => window.electronAPI?.playSeries?.({ seriesId: latestResume.series_id || latestResume.seriesId, resume: true })}
                  >
                    <span className="sidebar-mini-continue-thumb">
                      <CoverImage
                        src={latestResume.cover}
                        alt={latestResume.series_title || latestResume.title || ''}
                        className="sidebar-mini-continue-img"
                        fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><Film size={16} /></span>}
                        onExhausted={() => {
                          const sid = String(latestResume.series_id || latestResume.seriesId || '');
                          if (!sid || !window.electronAPI?.getPublicDetails) return;
                          window.electronAPI.getPublicDetails(sid).then((d) => {
                            const fresh = d?.cover || d?.series_cover || d?.data?.cover || '';
                            if (fresh) setLatestResume((prev) => prev ? { ...prev, cover: fresh } : prev);
                          }).catch(() => {});
                        }}
                      />
                      <span className="sidebar-mini-continue-play" aria-hidden="true">
                        <span className="sidebar-mini-continue-play-ring">
                          <Play size={13} fill="currentColor" strokeWidth={0} />
                        </span>
                      </span>
                    </span>
                    <span className="sidebar-mini-continue-info">
                      <span className="sidebar-mini-continue-title">{latestResume.series_title || latestResume.title || ''}</span>
                      <span className="sidebar-mini-continue-ep">EP.{String((latestResume.vid_index || latestResume.episodeIndex) || 1).padStart(2, '0')}</span>
                      <span className="sidebar-mini-continue-bar"><span style={{ width: `${resumePercent}%` }} /></span>
                    </span>
                    <span className="sidebar-tooltip">{t('继续观看')}《{latestResume.series_title || latestResume.title || latestResume.series_id || latestResume.seriesId}》</span>
                  </button>
                )}
              </div>
            </aside>
          )}
          <div className={glassDiscover ? 'glass-main-window glass-panel' : 'standard-main-window'}>
            {glassDiscover && (
              <header className="glass-top-bar">
                <div className="glass-top-left">
                  {(() => {
                    const subtitle = t(PAGE_SUBTITLES[page] || currentPage?.label || '发现片库 / 精选剧场');
                    const [section, ...rest] = String(subtitle).split(' / ');
                    return (
                      <span className="glass-top-crumb">
                        <span className="glass-top-crumb-section">{section}</span>
                        {rest.length > 0 && (
                          <>
                            <span className="glass-top-crumb-sep">/</span>
                            <span className="glass-top-crumb-sub">{rest.join(' / ')}</span>
                          </>
                        )}
                      </span>
                    );
                  })()}
                </div>
                <form className="glass-search-pill" onSubmit={handleToolbarSearchSubmit}>
                  <Search size={15} className="glass-search-icon" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    className="glass-search-input"
                    aria-label={t(page === 'calendar' ? '搜索我的收藏或今日上新...' : '搜索短剧、导演、演员或题材...')}
                    placeholder={t(page === 'calendar' ? '搜索我的收藏或今日上新...' : '搜索短剧、导演、演员或题材...')}
                    value={toolbarQuery}
                    onChange={(e) => setToolbarQuery(e.target.value)}
                  />
                  {toolbarQuery ? (
                    <button
                      type="button"
                      className="toolbar-search-clear"
                      aria-label={t('清空搜索')}
                      onClick={() => setToolbarQuery('')}
                    >
                      <X size={12} />
                    </button>
                  ) : (
                    <kbd className="glass-search-kbd">{isMac ? '⌘K' : 'Ctrl+K'}</kbd>
                  )}
                </form>
                <div className="glass-top-right">
                  <button
                    type="button"
                    className="glass-circle-btn-standalone has-dot"
                    title={t('通知')}
                    aria-label={t('通知')}
                    onClick={() => navigate('calendar')}
                  >
                    <Bell size={17} />
                    <span className="glass-bell-dot" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`glass-circle-btn-standalone ${page === 'settings' ? 'active' : ''}`}
                    title={t('设置')}
                    aria-label={t('设置')}
                    onClick={() => navigate('settings')}
                  >
                    <Settings size={17} />
                  </button>
                  {isWin && (
                    <>
                      <span className="glass-top-divider" aria-hidden="true" />
                      <div className="glass-win-controls is-minimal" data-purpose="window-controls">
                        <button
                          type="button"
                          className="glass-win-btn"
                          aria-label={t('最小化')}
                          title={t('最小化')}
                          onClick={() => handleWindowControl('minimize')}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                        </button>
                        <button
                          type="button"
                          className="glass-win-btn"
                          aria-label={t('最大化')}
                          title={t('最大化')}
                          onClick={() => handleWindowControl('maximize')}
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5" /></svg>
                        </button>
                        <button
                          type="button"
                          className="glass-win-btn is-close"
                          aria-label={t('关闭')}
                          title={t('关闭')}
                          onClick={() => handleWindowControl('close')}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </header>
            )}
        {!mobile && !appInfo?.preview && <AppUpdateNotice />}
        {!mobile && !appInfo?.preview && <AnnouncementNotice />}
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
        {visited.map((id) => <main className={`main-content ${pageEntering === id ? 'page-enter' : ''}`} data-page={id} hidden={page !== id} key={id}>{renderPage(id)}</main>)}
        {mobile && <nav className="mobile-navigation" aria-label={t("手机主导航")}>
          {MENU.filter(item => ['browse','download','player','history'].includes(item.id)).map(item => {
            const Icon = item.icon;
            return <button key={item.id} aria-current={page === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><Icon size={21} /><span>{t(({ browse: '发现', download: '搜索', player: '剧库', history: '记录' })[item.id])}</span></button>;
          })}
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
          onClick={() => setSearchOverlayOpen(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') setSearchOverlayOpen(false); }}
        >
          <div className="search-sheet" role="dialog" aria-modal="true" aria-label={t("搜索与解析")} onClick={(e) => e.stopPropagation()}>
            <div className="search-sheet-head">
              <div className="search-sheet-title">
                <Search size={15} />
                <span>{t("搜索短剧与链接解析")}</span>
              </div>
              <button type="button" className="icon-btn" aria-label={t("关闭")} onClick={() => setSearchOverlayOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="search-sheet-body">
              <HongguoDownload
                embedded
                active={searchOverlayOpen}
                externalQuery={searchOverlayPayload}
                onNavigate={(target) => {
                  setSearchOverlayOpen(false);
                  navigate(target);
                }}
              />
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
    </div>
  );
}

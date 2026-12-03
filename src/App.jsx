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
import { initializeTheme } from './theme';
import useStealthWindow from './components/useStealthWindow';
import './components/StealthWindow.css';
import AppUpdateNotice from './components/AppUpdateNotice';
import AnnouncementNotice from './components/AnnouncementNotice';
import DramaFeed from './components/DramaFeed';
import ReleaseCalendar from './components/ReleaseCalendar';
import AccountManagement from './components/AccountManagement';

const MENU = [
  { id: 'recommend', label: '推荐流', icon: Film, group: '发现' },
  { id: 'browse', label: '发现短剧', icon: Home, group: '发现' },
  { id: 'rankings', label: '热播刻度', icon: BarChart3, group: '发现' },
  { id: 'history', label: '追剧与历史', icon: Clock, group: '我的' },
  { id: 'calendar', label: '收藏与上新', icon: Clock, group: '我的' },
  { id: 'player', label: '剧场播放', icon: Play, group: '我的' },
  { id: 'manager', label: '下载管理', icon: Download, group: '我的' },
  { id: 'account', label: '红果账号', icon: User, group: '我的' },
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
  const [page, setPage] = useState('recommend');
  const pageRef = useRef('recommend');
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

  const navigate = (nextPage) => {
    setMoreOpen(false);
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
        return page === id ? <RecommendFeed active onNavigate={navigate} /> : null;
      case 'player':
        return playerMounted ? <Player portrait={false} episodesOpen={episodesOpen} setEpisodesOpen={setEpisodesOpen} actionsHidden={actionsHidden} active={page === id} target={playerTarget} onSeriesSelected={rememberPlayerSeries} onFloatingChange={setFloatingPlayer} onNavigate={navigate} /> : null;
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
    { id: 'browse', label: '发现短剧', icon: NavExplore },
    { id: 'rankings', label: '热播刻度', icon: Flame },
    { id: 'history', label: '追剧与历史', icon: NavHistory },
    { id: 'calendar', label: '收藏与上新', icon: NavBookmark },
    { id: 'account', label: '账号中心', icon: User },
    { id: 'settings', label: '设置', icon: Settings },
  ];
  const glassDiscover = !mobile && page !== 'player';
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
    <div className={`app-layout ${mobile ? 'platform-android' : ''} ${stealthMode ? 'stealth-mode' : ''} ${isMac ? 'platform-mac' : ''} ${isWin ? 'platform-win' : ''} layout-landscape ${page === 'player' ? 'player-focused' : ''} ${page === 'recommend' ? 'recommend-focused' : ''} ${glassDiscover ? 'glass-discover-mode' : ''}`}>
      <div className="main-wrapper">
        {glassDiscover && (
          <>
            <div className="glass-ambient-glow-1" aria-hidden="true" />
            <div className="glass-ambient-glow-2" aria-hidden="true" />
          </>
        )}
        {!glassDiscover && (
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
              <div className="sidebar-group">
                {DISCOVER_SIDEBAR.slice(0, 5).map((item) => {
                  const Icon = item.icon;
                  const isActive = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`floating-sidebar-btn ${isActive ? 'active' : ''}`}
                      title={t(item.label)}
                      aria-label={t(item.label)}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => navigate(item.id)}
                    >
                      <Icon size={21} strokeWidth={2} filled={isActive} />
                    </button>
                  );
                })}
              </div>
              <span className="sidebar-divider" aria-hidden="true" />
              <div className="sidebar-group sidebar-group-util">
                {DISCOVER_SIDEBAR.slice(5).map((item) => {
                  const Icon = item.icon;
                  const isActive = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`floating-sidebar-btn ${isActive ? 'active' : ''}`}
                      title={t(item.label)}
                      aria-label={t(item.label)}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => navigate(item.id)}
                    >
                      <Icon size={21} strokeWidth={2} filled={isActive} />
                    </button>
                  );
                })}
              </div>
            </aside>
          )}
          <div className={glassDiscover ? 'glass-main-window glass-panel' : 'standard-main-window'}>
            {glassDiscover && (
              <header className="glass-top-bar">
                <div className="glass-top-left">
                  <div className="glass-brand">
                    <span className="glass-brand-dot" aria-hidden="true" />
                    <span className="glass-brand-name">{t('红果')} · STUDIO</span>
                  </div>
                  <form className="glass-search-pill" onSubmit={handleToolbarSearchSubmit}>
                    <Search size={15} className="glass-search-icon" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      className="glass-search-input"
                      aria-label={t('搜索剧名、题材...')}
                      placeholder={t('搜索剧名、题材...')}
                      value={toolbarQuery}
                      onChange={(e) => setToolbarQuery(e.target.value)}
                    />
                    {toolbarQuery && (
                      <button
                        type="button"
                        className="toolbar-search-clear"
                        aria-label={t('清空搜索')}
                        onClick={() => setToolbarQuery('')}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </form>
                </div>
                <div className="glass-top-right">
                  <div className="glass-utility-dock" role="group" aria-label={t('快捷工具')}>
                    <button
                      type="button"
                      className={`glass-circle-btn ${alwaysOnTop ? 'active' : ''}`}
                      aria-pressed={alwaysOnTop}
                      disabled={pinBusy}
                      title={t(alwaysOnTop ? '取消置顶' : '置顶')}
                      aria-label={t(alwaysOnTop ? '取消置顶' : '置顶')}
                      onClick={async () => {
                        setPinBusy(true);
                        try { setAlwaysOnTop(await window.electronAPI.setAlwaysOnTop(!alwaysOnTop)); }
                        catch { setStorageError('置顶切换失败，请重试。'); }
                        finally { setPinBusy(false); }
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill={alwaysOnTop ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3h8l-1 6 4 4v2H5v-2l4-4-1-6Z" /><path d="M12 15v6" /></svg>
                    </button>
                    <button
                      type="button"
                      className="glass-circle-btn has-dot"
                      title={t('通知')}
                      aria-label={t('通知')}
                      onClick={() => navigate('calendar')}
                    >
                      <Bell size={16} />
                      <span className="glass-bell-dot" aria-hidden="true" />
                    </button>
                  </div>
                  {isWin && (
                    <div className="glass-win-controls" data-purpose="window-controls">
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
        {visited.map((id) => <main className="main-content" data-page={id} hidden={page !== id} key={id}>{renderPage(id)}</main>)}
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
    </div>
  );
}

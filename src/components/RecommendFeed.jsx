import { Msi } from "./msi";
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { m } from 'motion/react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';
import { useFeedGesture } from './playback/useFeedGesture';
import { usePlayerHotkeys } from './playback/usePlayerHotkeys';
import { t, useLanguage } from '../i18n';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { SHORTCUT_ACTIONS, adjustPlaybackRate, ignoresPlaybackShortcut, readShortcuts, shortcutKey, subscribeShortcuts } from '../shortcuts';
import {
  FEED_TABS, filterDismissed, collapseSeriesFamilies, formatCount, formatTime, guessFeed, mergeFeedItems,
  normalizeFeedItem, rankRecommendedFeed, tabLabel,
} from './feed/feedModel.mjs';
const FeedComments = lazy(() => import('./feed/FeedComments'));
const SoftwareVideo = lazy(() => import('./SoftwareVideo'));
import { FeedQualityPanel, FeedSkipPanel, FeedSpeedPanel } from './feed/FeedPlaybackPanels';
import { FeedQuickSettingsPanel } from './feed/FeedQuickSettingsPanel';
import { FeedDanmakuPanel } from './feed/FeedDanmakuPanel';
import { FeedEpisodeDock } from './feed/FeedEpisodeDock';
import { FeedFilmstrip } from './feed/FeedFilmstrip';
import { FeedSeekBar } from './feed/FeedSeekBar';
import { FeedInfoOverlay } from './feed/FeedInfoOverlay';
import { FeedActionRail } from './feed/FeedActionRail';
import { FeedAmbientBackdrop } from './feed/FeedAmbientBackdrop';
import { captureHoldFrame } from './feed/feedStageUtils';
import CommentDanmaku, { useCommentDanmaku } from './CommentDanmaku';
import { useDanmakuSource, writeDanmakuSource } from './danmakuSource.mjs';
import { normalizeCover } from './coverUrl.mjs';
import PlayerHint, { HintProvider } from './PlayerHint';
import { CONTROLS_IDLE_MS } from './controlsIdle.mjs';
import { writeWatchAnchor } from './watchAnchor.mjs';
import { track } from '../lib/telemetry.mjs';
import { readJsonPreference, readStringPreference, writeJsonPreference, writeStringPreference } from '../lib/preferences.mjs';
import { shouldPersistQualityFallback } from '../playbackQualityPolicy.mjs';
import { recordDecoderFailure, shouldPreferSoftware } from '../lib/decoderLessons.mjs';
import useFeedPrepare from './feed/useFeedPrepare';
import FeedStatusOverlay from './feed/FeedStatusOverlay';
import { FEED_INACTIVE_RELEASE_MS } from './feed/feedLifecycle.mjs';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import useSeriesSeasons, { extractSeasonNumber } from './useSeriesSeasons';
import { normalizeSeriesSkipSettings, readSeriesSkipSettings, saveSeriesSkipSettings, seriesIntroSeekTime, shouldTriggerSeriesOutro } from './feed/seriesSkip.mjs';
import VideoEnhancement, { useVideoFps } from './VideoEnhancement';
import useAudioLoudness from './useAudioLoudness';
import usePlaybackBuffering from './playback/usePlaybackBuffering';
import useAnimatedPresence from './playback/useAnimatedPresence';
import { createPlaybackTimeStore } from './playback/playbackTimeStore';
import { PLAYBACK_BUDGET_MS, resolveEpisodeNavigation, resolveErrorAction } from './playback/playbackStateMachine.mjs';
import { createStallTracker } from './playback/weakNetworkPolicy.mjs';
import useExternalSubtitle from './playback/useExternalSubtitle';
import { normalizePlaybackPrefs } from './playback/playbackPrefs.mjs';
import { isPipShortcut, toggleNativePictureInPicture, PIP_SHORTCUT_LABEL } from './playback/pipShortcut.mjs';
import SubtitleOverlay from './playback/SubtitleOverlay';
import PlayerStatsOverlay from './PlayerStatsOverlay';
import TheaterDock, { StudioToast } from './studio/StudioUi';
import useAlwaysOnTop from '../hooks/useAlwaysOnTop';
import PinWindowButton from './common/PinWindowButton';
import './RecommendFeed.css';
import './feed/feed-ui.css';
import './studio/studio.css';
import './feed-cinema.css';

import {
  PREF_KEY,
  SERIES_LOCK_KEY,
  QUALITY_KEY,
  FIT_KEY,
  DISMISS_KEY,
  LIKE_KEY,
  readJson,
  writeJson,
  readEpCache,
  writeEpCache,
  readSeenIds,
  recordSeenId,
  readBadFeedIds,
  markBadFeedId,
  QUALITY_OPTIONS,
  RATE_OPTIONS,
  formatRateLabel,
  volumeIcon,
  QUALITY_MENU,
  QUALITY_DESC,
  FIT_OPTIONS,
  readPrefs,
  readQuality,
  readFit,
  withTimeout,
  itemKey,
  playable,
  readFeedCache,
  writeFeedCache,
  readChannelCache,
  writeChannelCache,
} from './feed/feedStorage.mjs';

// 数据源熔断：命中限流/拒绝后 60s 内不再请求，避免并发扇出继续打
const blockedSources = new Map();
const SOURCE_BLOCK_MS = 60 * 1000;

// 剧名完整展示：按阶梯降字号直到不超行，绝不出现省略号。
const FEED_TITLE_SIZES = [28, 26, 24, 22];
const CRUMB_TITLE_SIZES = [20, 18, 16, 15];
function useFitTitle(ref, { maxLines = 3, sizes = FEED_TITLE_SIZES, fitKey = '' } = {}) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let lastWidth = -1;
    const apply = () => {
      const width = el.parentElement?.getBoundingClientRect().width || 0;
      if (width <= 0) return;
      for (const size of sizes) {
        el.style.fontSize = `${size}px`;
        if (el.getBoundingClientRect().height <= size * 1.34 * maxLines + 2) return;
      }
    };
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (Math.abs(width - lastWidth) < 1) return;
      lastWidth = width;
      apply();
    });
    if (observer && el.parentElement) observer.observe(el.parentElement);
    return () => observer?.disconnect();
  }, [ref, maxLines, sizes, fitKey]);
}

// 隔离高频播放时钟：仅直接写 DOM ref，避免 RecommendFeed 随 onTimeUpdate 整树重渲染。
const HiddenProgressBar = React.memo(function HiddenProgressBar({ timeStore, duration }) {
  const barRef = useRef(null);
  useEffect(() => {
    const apply = (sec) => {
      if (!barRef.current) return;
      const ratio = duration > 0 ? Math.min(1, Math.max(0, (Number(sec) || 0) / duration)) : 0;
      barRef.current.style.transform = `scaleX(${ratio})`;
    };
    apply(timeStore.get());
    return timeStore.subscribe(apply);
  }, [timeStore, duration]);
  return (
    <div className="feed-cinema-hidden-progress pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2px]" style={{ background: 'rgba(247, 243, 234, 0.16)' }}>
      <div
        ref={barRef}
        className="h-full origin-left transition-transform duration-150"
        style={{ transform: 'scaleX(0)', background: 'linear-gradient(90deg, #b80710, #e50914, #ff3b45)' }}
      />
    </div>
  );
});

const LiveTimeText = React.memo(function LiveTimeText({ timeStore }) {
  const spanRef = useRef(null);
  useEffect(() => {
    const apply = (sec) => {
      if (spanRef.current) spanRef.current.textContent = formatTime(sec);
    };
    apply(timeStore.get());
    return timeStore.subscribe(apply);
  }, [timeStore]);
  return <span ref={spanRef}>{formatTime(timeStore.get())}</span>;
});

export default function RecommendFeed({ active = true, theaterMode = false, theaterTarget = null, onTheaterModeChange, onNavigate, onOpenSearch, onStealthMode, actionsHidden = false, inactiveReleaseMs = FEED_INACTIVE_RELEASE_MS }) {
  const language = useLanguage();
  const { sources, revision, loading: sourcesLoading } = useMediaSources();
  const [library, setLibrary] = useState(() => {
    try { return typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [], error: '' }; }
    catch { return { items: [], error: '' }; }
  });
  const [dismissed, setDismissed] = useState(() => new Set(readJson(DISMISS_KEY, [])));
  const [tab, setTab] = useState('recommended');
  const OFFICIAL_TABS_KEY = 'hongguo:official-tabs:v1';
  const DEFAULT_OFFICIAL_TABS = [
    { tab_type: 16, title: '推荐' },
    { tab_type: 39, title: '真人剧' },
    { tab_type: 36, title: '漫剧' },
    { tab_type: 45, title: '关注' },
  ];
  const [officialTabs, setOfficialTabs] = useState(() => {
    const saved = readJson(OFFICIAL_TABS_KEY, null);
    return Array.isArray(saved) && saved.length >= 2 ? saved : DEFAULT_OFFICIAL_TABS;
  });
  // 顶部推荐类型始终与官方 feed 返回的真实频道一致；未返回前使用最近缓存或官方 4 频道默认值。
  const feedTabs = useMemo(() => {
    const sourceTabs = officialTabs.length >= 2 ? officialTabs : DEFAULT_OFFICIAL_TABS;
    // 官方返回顺序不一定等于展示顺序：推荐(16)固定首位，其次真人剧(39)/漫剧(36)/关注(45)。
    const rank = { 16: 0, 39: 1, 36: 2, 45: 3 };
    return [...sourceTabs]
      .sort((a, b) => (rank[a.tab_type] ?? 99) - (rank[b.tab_type] ?? 99))
      .map(entry => ({ id: entry.tab_type === 16 ? 'recommended' : `official:${entry.tab_type}`, label: entry.title }));
  }, [officialTabs]);
  const tabNavRef = useRef(null);
  const WATCHED_VIDS_KEY = 'hongguo:watched-vids:v1';
function readWatchedVids() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(WATCHED_VIDS_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw.slice(-500).map(String) : []);
  } catch { return new Set(); }
}
  const [tabIndicator, setTabIndicator] = useState({ left: 0, width: 0 });
  const [initialFeed] = useState(() => {
    // 冷启动先展示上次片单，但过滤掉已知取不到流的剧，避免每次打开首条都是同一部坏剧。
    const bad = readBadFeedIds();
    const cached = readFeedCache() || null;
    if (!cached) return null;
    const filtered = Array.isArray(cached) ? cached.filter(item => !bad.has(String(item?.series_id))) : [];
    return filtered.length ? filtered : null;
  });
  const [items, setItems] = useState(() => initialFeed || []);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(() => !initialFeed);
  const [error, setError] = useState('');
  const [activeState, setActiveState] = useState({ status: 'idle', error: '' });
  const [showPreparing, setShowPreparing] = useState(false);
  const [showBottomLoader, setShowBottomLoader] = useState(false);
  const [preparePhase, setPreparePhase] = useState('');
  const [slideAnim, setSlideAnim] = useState({ dir: 0, key: 0 });
  const slideResetTimerRef = useRef(null);
  const slideTrackRef = useRef(null);
  const dragSwipeRef = useRef({ active: false, pointerId: null, startY: 0, startX: 0, dy: 0, moved: false });
  useEffect(() => {
    const el = slideTrackRef.current;
    if (!el || !slideAnim.dir || !slideAnim.key) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const fromY = slideAnim.dir > 0 ? '100%' : '-100%';
    let anim;
    try {
      anim = el.animate(
        [
          { transform: `translate3d(0, ${fromY}, 0)` },
          { transform: 'translate3d(0, 0%, 0)' },
        ],
        { duration: 320, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
      );
    } catch {}
    return () => { anim?.cancel?.(); };
  }, [slideAnim.dir, slideAnim.key]);
  const isPreparingOrLoading = (loading || activeState.status === 'preparing') && !error;
  useEffect(() => {
    if (!isPreparingOrLoading) {
      setShowPreparing(false);
      setShowBottomLoader(false);
      return undefined;
    }
    // 抖音式无感加载：仅首屏完全无内容时显示居中加载提示；
    // 刷剧/切集期间取消 180ms 居中大遮罩，改用新剧封面占位 + 400ms 底部 2px 金色流光条。
    if (loading && !items.length) {
      setShowPreparing(true);
      setShowBottomLoader(false);
      return undefined;
    }
    setShowPreparing(false);
    const timer = setTimeout(() => setShowBottomLoader(true), 400);
    return () => clearTimeout(timer);
  }, [isPreparingOrLoading, loading, items.length]);
  useEffect(() => () => { clearTimeout(slideResetTimerRef.current); }, []);

  const [detail, setDetail] = useState(null);
  const [episode, setEpisode] = useState(null);
  const episodeRef = useRef(null);
  useEffect(() => { episodeRef.current = episode; }, [episode]);
  const [publicInfo, setPublicInfo] = useState(null);
  const [selectedVid, setSelectedVid] = useState('');
  const [introExpanded, setIntroExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const { buffering, bufferingRef, clearBuffering, scheduleBuffering } = usePlaybackBuffering();
  const [stallTracker] = useState(() => createStallTracker());
  const stallTrackerRef = useRef(stallTracker);
  const seekChaseRef = useRef({ target: null, at: 0, timer: null });
  useEffect(() => {
    const chase = seekChaseRef.current;
    return () => { clearTimeout(chase.timer); };
  }, []);
  const [dmText, setDmText] = useState('');
  const [dmSending, setDmSending] = useState(false);
  const [epSortDesc, setEpSortDesc] = useState(false);
  const [seasonTab, setSeasonTab] = useState('');
  const [seasonEpisodes, setSeasonEpisodes] = useState([]);
  const [seasonLoading, setSeasonLoading] = useState(false);
  const [timeStore] = useState(() => createPlaybackTimeStore(0));
  const seekingRef = useRef(false);
  const [duration, setDuration] = useState(0);
  const commitSeek = useCallback((targetSec, { immediate = false, playAfter = false } = {}) => {
    const video = videoRef.current;
    if (!video) return;
    const limit = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (duration || Infinity);
    const clamped = Math.max(0, Math.min(limit, Number(targetSec) || 0));
    const chase = seekChaseRef.current;
    chase.target = clamped;
    chase.at = Date.now();
    timeStore.set(clamped);
    clearTimeout(chase.timer);
    const apply = () => {
      chase.timer = null;
      const v = videoRef.current;
      if (!v) return;
      try { v.currentTime = chase.target; } catch {}
      if (playAfter) v.play().catch(() => {});
    };
    if (immediate) apply();
    else chase.timer = setTimeout(apply, 90);
  }, [duration, timeStore]);
  const seekByDelta = useCallback((deltaSec) => {
    const video = videoRef.current;
    if (!video) return;
    const chase = seekChaseRef.current;
    const base = (chase.target != null && Date.now() - chase.at < 1500)
      ? chase.target
      : (video.currentTime || 0);
    commitSeek(base + deltaSec, { immediate: false });
  }, [commitSeek]);
  const prefs = useMemo(readPrefs, []);
  const [volume, setVolume] = useState(prefs.volume);
  const [muted, setMuted] = useState(prefs.muted);
  const [rate, setRate] = useState(prefs.rate);
  const prefWriteTimer = useRef(null);
  const [quality, setQuality] = useState(readQuality);
  const [fit] = useState(readFit);
  const [videoAspect, setVideoAspect] = useState(0);
  const [liked, setLiked] = useState(() => new Set(readJson(LIKE_KEY, [])));
  const [likeBurst, setLikeBurst] = useState(0);
  const [notice, setNotice] = useState(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTab, setCommentsTab] = useState('episode');
  const [dockCommentCount, setDockCommentCount] = useState(0);
  const [dockReviewCount, setDockReviewCount] = useState(0);
  const [dockDanmakuCount, setDockDanmakuCount] = useState(0);
  const [hotComment, setHotComment] = useState({ status: 'idle', item: null, error: '' });
  const [episodesOpen, setEpisodesOpen] = useState(false);
  // 侧栏（选集/评论）展开时强制 contain 完整展示画面，关闭后恢复用户画质适配偏好。
  const dockOpen = episodesOpen || commentsOpen;
  const effectiveFit = dockOpen ? 'contain' : fit;
  const [epDockRange, setEpDockRange] = useState(0);
  const [epJump, setEpJump] = useState('');
  const [epJumpError, setEpJumpError] = useState('');
  const epRangesRef = useRef(null);
  const tabBtnRefs = useRef({});
  const keyNavAtRef = useRef(0);
  const [watchedVids, setWatchedVids] = useState(readWatchedVids);
  const [softwareSrc, setSoftwareSrc] = useState('');
  const [streamExtension, setStreamExtension] = useState('mp4');
  const softwareFallbackRef = useRef('');
  const [hud, setHud] = useState(null);
  const [danmakuSettingsOpen, setDanmakuSettingsOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  const quickBtnRef = useRef(null);
  const qualityPresence = useAnimatedPresence(qualityOpen, 130);
  const ratePresence = useAnimatedPresence(rateOpen, 130);
  const danmakuPresence = useAnimatedPresence(danmakuSettingsOpen, 130);
  const quickPresence = useAnimatedPresence(quickSettingsOpen, 130);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [cleanScreen, setCleanScreen] = useState(false);
  const { alwaysOnTop, pending: pinPending, toggleAlwaysOnTop } = useAlwaysOnTop();
  const [retryTick, setRetryTick] = useState(0);
  const forceRetryRef = useRef(false);
  const [cloudFav, setCloudFav] = useState({ signedIn: false, ids: new Set(), busy: false });
  const [holdSpeeding, setHoldSpeeding] = useState(false);
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  useEffect(() => subscribeShortcuts(setShortcuts), []);

  // 顶部频道红线：测量当前项的位置与宽度，让一根 2px 红线滑过去，而不是每项自己画底。
  useLayoutEffect(() => {
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const button = tabBtnRefs.current[tab];
      if (!button) return;
      setTabIndicator({ left: button.offsetLeft + 8, width: Math.max(12, button.offsetWidth - 16) });
    };
    measure();
    const raf = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    document.fonts?.ready?.then(measure).catch(() => {});
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [tab, theaterMode, fullscreen, language]);
  const [videoEnhance, setVideoEnhance] = useState(() => readStringPreference('hongguo:feed-enhance:v1', '0') === '1');
  const [statsOpen, setStatsOpen] = useState(false);
  const [streamMeta, setStreamMeta] = useState({});
  const feedEnhancement = useMemo(() => ({
    mode: videoEnhance ? 'sharpen' : 'original',
    strength: 50,
    update: patch => {
      if (patch?.mode) {
        const next = patch.mode !== 'original';
        setVideoEnhance(next);
        writeStringPreference('hongguo:feed-enhance:v1', next ? '1' : '0');
      }
    },
    setStatus: () => {},
  }), [videoEnhance]);
  const [autoNext, setAutoNext] = useState(() => readStringPreference('hongguo:feed-autonext:v1', '1') !== '0');
  const [episodeLock, setEpisodeLock] = useState(() => readStringPreference(SERIES_LOCK_KEY, '0') === '1');
  const [seriesSkip, setSeriesSkip] = useState({ intro: 0, outro: 0 });
  const [skipOpen, setSkipOpen] = useState(false);
  const skipPresence = useAnimatedPresence(skipOpen, 130);
  const dockPresence = useAnimatedPresence(dockOpen, 145);
  const lastDockKindRef = useRef('comments');
  if (episodesOpen && !commentsOpen) lastDockKindRef.current = 'episodes';
  else if (commentsOpen) lastDockKindRef.current = 'comments';
  const [skipDraft, setSkipDraft] = useState({ intro: '', outro: '' });
  const loadingMoreRef = useRef(false);
  const wheelLockRef = useRef(0);
  const wheelAccumRef = useRef(0);
  const scrollAnimUntilRef = useRef(0);
  const autoSkipCountRef = useRef(0);
  const holdTimerRef = useRef(null);
  const holdSpeedTriggeredRef = useRef(false);
  const videoClickTimerRef = useRef(null);
  const keyHoldRef = useRef(false);

  const scrollRef = useRef(null);
  const videoRef = useRef(null);
  const slot0Ref = useRef(null);
  const slot1Ref = useRef(null);
  const [activeSlot, setActiveSlot] = useState(0);
  const activeSlotRef = useRef(0);
  const slotUrlsRef = useRef(['', '']);
  const clusterVolumeRef = useRef(null);
  const loudness = useAudioLoudness(videoRef, active, statsOpen);
  const liveFps = useVideoFps(videoRef, statsOpen && active && activeState.status === 'ready');
  const preloadVideoRef = useRef(null);
  const preloadUrlRef = useRef('');
  const lastProgressRef = useRef({ key: '', at: 0 });
  const errorFallbackRef = useRef('');
  const feedRef = useRef(null);
  const feedStageRef = useRef(null);
  const [stageBox, setStageBox] = useState({ w: 0, h: 0 });
  // 切集持帧（方案 A）：旧画面冻结在画布上，新集首帧呈现后画布淡出。
  const holdCanvasRef = useRef(null);
  const holdFrameRef = useRef({ active: false, phase: 'idle', hasFrame: false, token: 0, hideTimer: null });
  const holdRevealRafRef = useRef(0);
  const holdRevealTimerRef = useRef(null);
  const [holdPhase, setHoldPhase] = useState('idle');
  const effectiveFitRef = useRef('contain');
  const detailCache = useRef(new Map());
  const pendingDetailRef = useRef(new Map());
  const streamCache = useRef(new Map());
  const pendingPrepareRef = useRef(new Map());
  const prepareRequestRef = useRef('');
  const publicCache = useRef(new Map());
  const tabCache = useRef(new Map());
  const tabRef = useRef('recommended');
  const loadVersion = useRef(0);
  const loadedRevision = useRef(revision);
  const indexRef = useRef(0);
  const itemsRef = useRef([]);
  // 当前 items 属于哪个频道：切换频道时必须先丢弃旧列表，不能拿上个频道的内容兜底。
  const itemsTabRef = useRef(initialFeed && initialFeed.length ? 'recommended' : '');
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const rateRef = useRef(rate);
  const qualityRef = useRef(quality);
  // 最近一次成功准备的清晰度：0:00 切清晰度时不能因 currentTime=0 被提前返回拦掉。
  const preparedQualityRef = useRef('');
  const resumeRef = useRef({ time: 0, playing: false });
  const lastLoadedEpKeyRef = useRef('');
  const selectedVidRef = useRef('');
  const preparedFromRef = useRef('');
  const startupResumeCheckedRef = useRef(false);
  const seriesSkipRef = useRef({ seriesId: '', value: { intro: 0, outro: 0 } });
  const pendingSeekRef = useRef(0);
  const outroTriggeredRef = useRef(new Set());
  const completionHandledRef = useRef('');
  const noticeTimer = useRef(null);
  const hudTimer = useRef(null);
  const hideTimer = useRef(null);
  const likeBurstTimer = useRef(null);
  const publicVersion = useRef(0);
  const mounted = useRef(true);
  const activeRef = useRef(active);
  const activeStateRef = useRef(activeState);
  const errorRef = useRef(error);
  const retryRef = useRef(null);
  const suspendTimerRef = useRef(null);
  const [suspended, setSuspended] = useState(false);
  const prevActiveRef = useRef(true);
  const loadedTabRef = useRef('');
  const wasPlayingRef = useRef(false);
  const pausedByUserRef = useRef(false);
  // 内部切集/连播（自动下一集、切清晰度重载）标记：期间保持播控原有显隐，
  // 不把内部暂停当成用户暂停而唤出控制栏。
  const internalSwitchRef = useRef(false);
  indexRef.current = index;
  itemsRef.current = items;
  selectedVidRef.current = selectedVid;
  activeRef.current = active;
  activeStateRef.current = activeState;
  errorRef.current = error;
  tabRef.current = tab;

  const clearHoldWait = useCallback(() => {
    cancelAnimationFrame(holdRevealRafRef.current);
    clearTimeout(holdRevealTimerRef.current);
    holdRevealRafRef.current = 0;
    holdRevealTimerRef.current = null;
    const hold = holdFrameRef.current;
    clearTimeout(hold.hideTimer);
    hold.hideTimer = null;
  }, []);

  const hideHoldFrame = useCallback(() => {
    clearHoldWait();
    const hold = holdFrameRef.current;
    hold.token += 1;
    hold.active = false;
    hold.phase = 'idle';
    hold.hasFrame = false;
    const canvas = holdCanvasRef.current;
    if (canvas) {
      canvas.style.transition = 'none';
      canvas.style.opacity = '0';
      canvas.style.visibility = 'hidden';
    }
    if (mounted.current) setHoldPhase(current => (current === 'idle' ? current : 'idle'));
  }, [clearHoldWait]);

  // 切集开始时抓取上一集画面；若连续切集期间抓取失败，则保留上一张持帧继续遮挡。
  const engageHoldFrame = useCallback(() => {
    clearHoldWait();
    const hold = holdFrameRef.current;
    hold.token += 1;
    const canvas = holdCanvasRef.current;
    const wasHeld = hold.active && hold.hasFrame;
    const drawn = canvas ? captureHoldFrame(canvas, videoRef.current, effectiveFitRef.current) : false;
    if (!drawn && !wasHeld) {
      hold.active = false;
      hold.phase = 'idle';
      hold.hasFrame = false;
      if (canvas) {
        canvas.style.transition = 'none';
        canvas.style.opacity = '0';
        canvas.style.visibility = 'hidden';
      }
      if (mounted.current) setHoldPhase(current => (current === 'idle' ? current : 'idle'));
      return false;
    }
    hold.active = true;
    hold.phase = 'holding';
    hold.hasFrame = true;
    if (canvas) {
      if (drawn) canvas.style.objectFit = effectiveFitRef.current || 'contain';
      canvas.style.transition = 'none';
      canvas.style.opacity = '1';
      canvas.style.visibility = 'visible';
    }
    if (mounted.current) setHoldPhase(current => (current === 'holding' ? current : 'holding'));
    return true;
  }, [clearHoldWait]);

  // 新集画面已呈现：画布 200ms 强缓出淡出；减少动态偏好下改为瞬时切换。
  const revealHoldFrame = useCallback(() => {
    clearHoldWait();
    const hold = holdFrameRef.current;
    if (!hold.active || !hold.hasFrame || hold.phase !== 'holding') return;
    hold.token += 1;
    const token = hold.token;
    const canvas = holdCanvasRef.current;
    if (!canvas) {
      hold.active = false;
      hold.phase = 'idle';
      hold.hasFrame = false;
      if (mounted.current) setHoldPhase(current => (current === 'idle' ? current : 'idle'));
      return;
    }
    let reduceMotion = false;
    try {
      reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    } catch { reduceMotion = false; }
    const duration = reduceMotion ? 0 : 200;
    hold.phase = 'revealing';
    if (mounted.current) setHoldPhase(current => (current === 'revealing' ? current : 'revealing'));
    if (duration > 0) {
      canvas.style.transition = `opacity ${duration}ms cubic-bezier(0.23, 1, 0.32, 1)`;
      canvas.style.opacity = '1';
      holdRevealRafRef.current = requestAnimationFrame(() => {
        holdRevealRafRef.current = 0;
        if (holdFrameRef.current !== hold || hold.token !== token) return;
        canvas.style.opacity = '0';
      });
    } else {
      canvas.style.transition = 'none';
      canvas.style.opacity = '0';
    }
    hold.hideTimer = setTimeout(() => {
      hold.hideTimer = null;
      if (holdFrameRef.current !== hold || hold.token !== token) return;
      hold.active = false;
      hold.phase = 'idle';
      hold.hasFrame = false;
      canvas.style.transition = 'none';
      canvas.style.opacity = '0';
      canvas.style.visibility = 'hidden';
      if (mounted.current) setHoldPhase(current => (current === 'idle' ? current : 'idle'));
    }, duration + 50);
  }, [clearHoldWait]);

  // 等新集首帧真正提交到屏幕上（rVFC + 双 rAF），再启动淡出；带兜底计时防止画布永久遮挡。
  const scheduleHoldReveal = useCallback(() => {
    const hold = holdFrameRef.current;
    if (!hold.active || !hold.hasFrame || hold.phase !== 'holding') return;
    clearHoldWait();
    hold.token += 1;
    const token = hold.token;
    const finish = () => {
      if (holdFrameRef.current !== hold || hold.token !== token) return;
      if (!hold.active || hold.phase !== 'holding') return;
      revealHoldFrame();
    };
    const afterPaint = () => {
      if (holdFrameRef.current !== hold || hold.token !== token) return;
      holdRevealRafRef.current = requestAnimationFrame(() => {
        holdRevealRafRef.current = requestAnimationFrame(() => {
          holdRevealRafRef.current = 0;
          finish();
        });
      });
    };
    let waitingFrame = false;
    const video = videoRef.current;
    if (video && typeof video.requestVideoFrameCallback === 'function') {
      try {
        video.requestVideoFrameCallback(() => {
          if (holdFrameRef.current !== hold || hold.token !== token) return;
          afterPaint();
        });
        waitingFrame = true;
      } catch { waitingFrame = false; }
    }
    if (!waitingFrame || (video && video.paused)) afterPaint();
    holdRevealTimerRef.current = setTimeout(finish, 500);
  }, [clearHoldWait, revealHoldFrame]);

  const [externalItem, setExternalItem] = useState(null);
  const current = (theaterMode && theaterTarget && externalItem) ? externalItem : (items[index] || null);
  const currentCover = normalizeCover(current?.cover || (publicInfo && String(publicInfo.series_id) === String(current?.series_id) ? publicInfo.cover : ''));
  const prevCover = (!theaterMode && index > 0) ? normalizeCover(items[index - 1]?.cover || '') : '';
  const nextCover = (!theaterMode && index + 1 < items.length) ? normalizeCover(items[index + 1]?.cover || '') : '';
  const currentId = current ? String(current.series_id) : '';
  const extSubtitle = useExternalSubtitle(`${currentId}:${episode?.vid || ''}`);
  // 只在打开选集面板时才拉分季，避免每换一部剧就打一次搜索（444 放大源）
  const { seasons: rawSeasons } = useSeriesSeasons(episodesOpen ? currentId : '', { autoRemote: true, seriesTitle: current?.series_title || '' });
  const seasons = useMemo(
    () => (Array.isArray(rawSeasons) ? rawSeasons : [])
      .filter(item => item?.series_id && String(item.series_id) !== currentId)
      .slice(0, 8),
    [rawSeasons, currentId]
  );
  const localFavorite = (library.items || []).some(item => item.id === currentId && item.favorite);
  const favorite = cloudFav.signedIn ? cloudFav.ids.has(currentId) : localFavorite;
  const likedNow = liked.has(currentId);
  useEffect(() => { clearTimeout(likeBurstTimer.current); setLikeBurst(0); }, [currentId]);
  // 本集评论与全剧剧评是两套独立数据：本集范围只用本集计数，
  // 全剧的剧评数不能跨口径兜底，否则会出现"标题 211 / 列表为空"
  const commentCount = commentsTab === 'reviews'
    ? (dockReviewCount || publicInfo?.reviews?.total || 0)
    : dockCommentCount;
  // 右轨是"这部剧有多少讨论"，与面板内当前范围无关
  const railCommentCount = dockCommentCount || publicInfo?.episode_reviews?.total || 0;
  const baseLikes = episode?.like_count || publicInfo?.episode_like_count || publicInfo?.like_count || detail?.like_count || current?.like_count || 0;
  const likeCount = baseLikes > 0 ? baseLikes + (likedNow ? 1 : 0) : 0;
  const baseFavorites = publicInfo?.favorite_count || detail?.favorite_count || current?.favorite_count || 0;
  const favoriteCount = baseFavorites > 0 ? baseFavorites + (favorite ? 1 : 0) : 0;
  const total = Number(detail?.total) || Number(current?.episode_count) || 0;
  const sourceLabel = current ? mediaSourceLabel(current.source || current.series_id, sources) : '';
  const tags = publicInfo?.tags || current?.tags || [];
  const introText = String(publicInfo?.intro || publicInfo?.series_intro || detail?.intro || current?.intro || '').trim();
  const tabState = tabCache.current.get(tab) || null;

  const showNotice = useCallback((text, action) => {
    clearTimeout(noticeTimer.current);
    setNotice(null);
    const label = t(text);
    if (action && typeof action === 'object' && action.label && typeof action.onClick === 'function') {
      toast(label, {
        duration: 6000,
        action: { label: t(action.label), onClick: action.onClick },
      });
    } else {
      toast(label, { duration: 3000 });
    }
  }, []);
  const showHud = useCallback((icon, text) => {
    setHud({ icon, text, id: Date.now() });
    clearTimeout(hudTimer.current);
    hudTimer.current = setTimeout(() => setHud(null), 1200);
  }, []);
  const toggleAutoNext = useCallback(() => {
    setAutoNext(prev => {
      const next = !prev;
      writeStringPreference('hongguo:feed-autonext:v1', next ? '1' : '0');
      showNotice(next ? '已开启完播自动连播' : '已切换为单集循环');
      return next;
    });
  }, [showNotice]);

  const toggleEpisodeLock = useCallback(() => {
    setEpisodeLock(prev => {
      const next = !prev;
      writeStringPreference(SERIES_LOCK_KEY, next ? '1' : '0');
      showNotice(next ? '已锁定本剧：滚轮和方向键切换上下集' : '已解锁：滚轮和方向键恢复切换短剧');
      return next;
    });
  }, [showNotice]);

  const copyShareLink = useCallback(async () => {
    if (!currentId) return;
    try {
      await navigator.clipboard.writeText(`https://hongguoduanju.com/detail?series_id=${encodeURIComponent(currentId)}`);
      showNotice('分享链接已复制');
    } catch {
      showNotice('复制分享链接失败');
    }
  }, [currentId, showNotice]);

  useEffect(() => () => {
    clearTimeout(noticeTimer.current);
    clearTimeout(hudTimer.current);
    clearTimeout(hideTimer.current);
    clearTimeout(likeBurstTimer.current);
  }, []);

  const anyPop = qualityOpen || rateOpen || moreOpen || danmakuSettingsOpen || skipOpen || quickSettingsOpen;
  const anyOverlayOpen = anyPop || episodesOpen || commentsOpen;
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = anyOverlayOpen;
  const playingRef = useRef(false);
  playingRef.current = playing;
  const clearHideTimer = useCallback(() => { clearTimeout(hideTimer.current); hideTimer.current = null; }, []);
  const showChrome = useCallback(() => {
    clearHideTimer();
    setChromeVisible(true);
  }, [clearHideTimer]);
  const hideChrome = useCallback(() => {
    if (anyOverlayOpen) return;
    clearHideTimer();
    setChromeVisible(false);
  }, [anyOverlayOpen, clearHideTimer]);
  // 播放中静止 3 秒后收起播控（首页与沉浸态一致）；暂停/悬停控件/菜单打开时不收起
  const hideChromeSoon = useCallback((ms = CONTROLS_IDLE_MS) => {
    clearHideTimer();
    if (!playingRef.current) return;
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      if (overlayOpenRef.current || !playingRef.current) return;
      if (seekingRef.current) return; // 拖动进度条时不收起
      const active = document.activeElement;
      if (active?.matches?.(':focus-visible') && active.closest?.('.feed-cinema-footer, .feed-cinema-top, .feed-actions, [role="dialog"], .feed-pop')) return;
      if (document.querySelector('.feed-cinema-footer:hover, .feed-cinema-top:hover, .feed-actions:hover')) return;
      setChromeVisible(false);
    }, ms);
  }, [clearHideTimer]);

  useEffect(() => () => {
    clearHideTimer();
    clearTimeout(noticeTimer.current);
    clearTimeout(hudTimer.current);
    clearTimeout(likeBurstTimer.current);
    clearTimeout(videoClickTimerRef.current);
    videoClickTimerRef.current = null;
  }, [clearHideTimer]);
  // 场景变化（打开/关闭浮层、切换剧院/全屏、回到推荐流）时唤出播控；播放中恢复常规自动收起。
  useEffect(() => {
    showChrome();
    hideChromeSoon();
  }, [active, anyOverlayOpen, fullscreen, theaterMode, showChrome, hideChromeSoon]);

  // 播控显隐只响应用户可感知的暂停/恢复：内部切集期间 status/playing 的瞬时变化
  // 不改变显隐；恢复播放只续上收起计时，不强制显示隐藏中的播控。
  useEffect(() => {
    if (activeState.status !== 'ready') return;
    if (!playing) {
      if (internalSwitchRef.current) return;
      // 自然播完时 Chromium 会先发 pause 再发 ended；此时马上进入自动连播/重播，不唤出播控。
      if (videoRef.current?.ended) return;
      showChrome();
      return;
    }
    hideChromeSoon();
  }, [playing, activeState.status, showChrome, hideChromeSoon]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // 换剧/切换频道/离开推荐流时收起持帧画布，避免旧画面残留在新内容上。
  useEffect(() => { hideHoldFrame(); }, [currentId, hideHoldFrame]);
  useEffect(() => { if (!active) hideHoldFrame(); }, [active, hideHoldFrame]);
  // 软件解码（MediaStream）不保证触发原生 loadeddata：持帧期间轮询到首帧后淡出，并设最长兜底。
  useEffect(() => {
    if (!softwareSrc || !holdFrameRef.current.active) return undefined;
    let done = false;
    let poll = null;
    const tryReveal = () => {
      if (done) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2) {
        done = true;
        clearInterval(poll);
        scheduleHoldReveal();
      }
    };
    poll = setInterval(tryReveal, 100);
    const guard = setTimeout(() => {
      if (done) return;
      done = true;
      clearInterval(poll);
      if (holdFrameRef.current.active) revealHoldFrame();
    }, 2500);
    tryReveal();
    return () => { done = true; clearInterval(poll); clearTimeout(guard); };
  }, [softwareSrc, scheduleHoldReveal, revealHoldFrame]);
  // 诊断：打印首屏数据/片源就绪时间（[BootR] 会被主进程转发到终端）。
  useEffect(() => {
    try { if (import.meta.env?.DEV) console.log('[BootR] feed items', items.length, 'status', activeState.status, Math.round(performance.now()), 'index', index, 'id', currentId); } catch (_) {}
  }, [items.length, activeState.status]);
  // 离开推荐流时暂停播放（不清空片源/进度），返回时恢复原播放状态，避免重建刷新。
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!active) {
      wasPlayingRef.current = !video.paused;
      video.pause();
    } else if (wasPlayingRef.current) {
      video.play().catch(() => {});
    }
  }, [active]);
  // 记住离开推荐流时正在看的那一集，发现页据此在「继续观看」置顶。
  useEffect(() => {
    if (active || !currentId) return;
    const video = videoRef.current;
    writeWatchAnchor({
      seriesId: currentId,
      title: current?.series_title || '',
      cover: currentCover || '',
      vidIndex: episode?.vid_index || 1,
      total,
      position: Number(video?.currentTime) || 0,
      duration: Number(video?.duration) || 0,
    });
    if (video && episode?.vid) {
      reportProgress(video, episode, true);
    }
  }, [active]);
  useEffect(() => () => { clearTimeout(noticeTimer.current); }, []);

  useEffect(() => {
    if (typeof subscribeLocalLibrary !== 'function') return undefined;
    return subscribeLocalLibrary(setLibrary);
  }, []);

  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof window.electronAPI?.getAccountFavorites !== 'function') return undefined;
    let cancelled = false;
    const syncCloud = async (refresh = false) => {
      try {
        const [res, likesRes] = await Promise.all([
          window.electronAPI?.getAccountFavorites?.({ refresh }),
          window.electronAPI?.getAccountLikes?.({ refresh })?.catch?.(() => null) || Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (res?.success && res.signedIn) {
          setCloudFav({
            signedIn: true,
            ids: new Set((res.results || []).map(row => String(row.series_id))),
            busy: false,
          });
        } else {
          setCloudFav({ signedIn: false, ids: new Set(), busy: false });
        }
        if (likesRes?.success && likesRes.signedIn && Array.isArray(likesRes.results)) {
          const cloudLikeIds = likesRes.results.map(row => String(row.series_id || '')).filter(Boolean);
          if (cloudLikeIds.length) {
            setLiked(prev => {
              const next = new Set(prev);
              let changed = false;
              for (const id of cloudLikeIds) {
                if (!next.has(id)) { next.add(id); changed = true; }
              }
              if (changed) writeJson(LIKE_KEY, [...next]);
              return changed ? next : prev;
            });
          }
        }
      } catch {}
    };
    syncCloud(false);
    const unsub = window.electronAPI?.onAccountUpdated?.(() => { void syncCloud(true); });

    return () => { cancelled = true; unsub?.(); };
  }, [active]);

  useEffect(() => {
    const onChange = () => {
      const on = Boolean(document.fullscreenElement);
      setFullscreen(on);
      setChromeVisible(true);
      if (on) hideChromeSoon();
    };
    document.addEventListener('fullscreenchange', onChange);

    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [hideChromeSoon]);

  useEffect(() => {
    volumeRef.current = volume;
    mutedRef.current = muted;
    rateRef.current = rate;
    qualityRef.current = quality;
    // 拖动音量/倍速时状态变化很频繁，合并成一次本地写入即可。
    clearTimeout(prefWriteTimer.current);
    prefWriteTimer.current = setTimeout(() => writeJson(PREF_KEY, { volume, muted, rate }), 250);
  }, [volume, muted, rate, quality]);

  // 舞台尺寸用于给竖屏/横屏 content rect 画 1px 边线，避免黑底硬切。
  useEffect(() => {
    const el = feedStageRef.current;
    if (!el) return undefined;
    const update = () => {
      setStageBox({ w: el.clientWidth, h: el.clientHeight });
      // 尺寸变化后按当前索引重新对齐竖向分页，避免索引与可见画面错位。
      const sc = scrollRef.current;
      if (sc && itemsRef.current.length) sc.scrollTo({ top: indexRef.current * sc.clientHeight });
    };
    update();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => {
    clearTimeout(prefWriteTimer.current);
    writeJson(PREF_KEY, { volume: volumeRef.current, muted: mutedRef.current, rate: rateRef.current });
  }, []);

  // 自动降级只在解码类错误时写入偏好；网络抖动只做本次会话降级。
  const qualityPersistRef = useRef(true);
  useEffect(() => {
    if (!qualityPersistRef.current) { qualityPersistRef.current = true; return; }
    writeStringPreference(QUALITY_KEY, quality);
  }, [quality]);
  useEffect(() => {
    writeStringPreference(FIT_KEY, fit);
    if (videoRef.current) videoRef.current.style.objectFit = episodesOpen || commentsOpen ? 'contain' : fit;
  }, [fit, episodesOpen, commentsOpen]);
  useEffect(() => { writeJson(DISMISS_KEY, [...dismissed]); }, [dismissed]);
  useEffect(() => { writeJson(LIKE_KEY, [...liked]); }, [liked]);
  useEffect(() => {
    const timer = setTimeout(() => {
      try { window.localStorage.setItem(WATCHED_VIDS_KEY, JSON.stringify([...watchedVids].slice(-500))); } catch {}
    }, 800);
    return () => clearTimeout(timer);
  }, [watchedVids]);

  const releaseEntry = useCallback(entry => {
    if (!entry) return;
    window.electronAPI.releaseOnlinePlay?.({ requestId: entry.requestId, streamId: entry.streamId }).catch?.(() => {});
  }, []);

  const warmVideoUrl = useCallback(url => {
    const standbyIdx = 1 - activeSlotRef.current;
    const pv = (standbyIdx === 0 ? slot0Ref.current : slot1Ref.current) || preloadVideoRef.current;
    if (!pv || !url || slotUrlsRef.current[standbyIdx] === url) return;
    preloadUrlRef.current = url;
    slotUrlsRef.current[standbyIdx] = url;
    try {
      pv.muted = true;
      pv.preload = 'auto';
      pv.src = url;
      pv.load();
    } catch {}
  }, []);

  const abortPreloadOnly = useCallback(() => {
    preloadUrlRef.current = '';
    const standbyIdx = 1 - activeSlotRef.current;
    slotUrlsRef.current[standbyIdx] = '';
    const pv = (standbyIdx === 0 ? slot0Ref.current : slot1Ref.current) || preloadVideoRef.current;
    if (pv) {
      try { pv.removeAttribute('src'); pv.load(); } catch {}
    }
  }, []);

  const releaseAll = useCallback(() => {
    for (const entry of streamCache.current.values()) releaseEntry(entry);
    streamCache.current.clear();
    abortPreloadOnly();
  }, [releaseEntry, abortPreloadOnly]);

  useEffect(() => () => { releaseAll(); hideHoldFrame(); }, [releaseAll, hideHoldFrame]);

  const ensureDetail = useCallback(async item => {
    const id = itemKey(item);
    if (detailCache.current.has(id)) {
      const hit = detailCache.current.get(id);
      detailCache.current.delete(id);
      detailCache.current.set(id, hit);
      return hit;
    }
    if (pendingDetailRef.current.has(id)) return pendingDetailRef.current.get(id);
    const task = (async () => {
      const resolved = await withTimeout(
        window.electronAPI.searchResolve(id, { contentType: item.content_type }),
        20000, '加载分集超时',
      );
      if (!resolved?.success) throw new Error(resolved?.error || '加载分集失败');
      const data = resolved.data;
      if (!data) throw new Error('分集数据为空');
      detailCache.current.set(id, data);
      if (detailCache.current.size > 40) {
        const oldestKey = detailCache.current.keys().next().value;
        if (oldestKey && oldestKey !== id) detailCache.current.delete(oldestKey);
      }
      const firstEp = (data.episodes || []).find(playable);
      if (firstEp) writeEpCache(id, firstEp, item.content_type);
      return data;
    })().finally(() => {
      pendingDetailRef.current.delete(id);
    });
    pendingDetailRef.current.set(id, task);
    return task;
  }, []);

  const firstPlayable = useCallback(data => (data?.episodes || []).find(playable) || null, []);

  const prepare = useFeedPrepare({
    qualityRef,
    detailCache,
    streamCache,
    pendingPrepareRef,
    prepareRequestRef,
    ensureDetail,
    firstPlayable,
    itemKey,
    playable,
    readEpCache,
    withTimeout,
  });

  // 准备阶段文案：主进程在真正取源前会先发 resolving，避免首屏一直停在“正在准备片源”。
  useEffect(() => {
    if (!window.electronAPI?.onOnlinePlayProgress) return undefined;
    return window.electronAPI.onOnlinePlayProgress(d => {
      if (!d?.requestId || d.requestId !== prepareRequestRef.current) return;
      const phase = typeof d.phase === 'string' ? d.phase : '';
      setPreparePhase(prev => prev === phase ? prev : phase);
    });
  }, []);

  const trimStreams = useCallback(keepKeys => {
    for (const [key, entry] of streamCache.current) {
      if (keepKeys.includes(key)) continue;
      releaseEntry(entry);
      streamCache.current.delete(key);
    }
  }, [releaseEntry]);

  // 离开推荐页时释放预取：清空预加载视频与非当前集的在线流，保留当前集以便返回续播。
  useEffect(() => {
    if (active) return;
    preloadUrlRef.current = '';
    const pv = preloadVideoRef.current;
    if (pv) { try { pv.removeAttribute('src'); pv.load(); } catch {} }
    const keep = currentId && episode ? `${currentId}:${episode.vid}:${qualityRef.current}` : '';
    trimStreams(keep ? [keep] : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const detailStatsCooldownRef = useRef(new Map());
  const detailStatsGlobalBreakerRef = useRef({ fails: 0, until: 0 });
  const loadPublic = useCallback(async (item, ep) => {
    if (!item) return;
    const id = itemKey(item);
    const key = `${id}:series`;
    const cached = publicCache.current.get(key);
    const version = ++publicVersion.current;
    const syncDetailStats = () => {
      const now = Date.now();
      const coolUntil = detailStatsCooldownRef.current.get(id) || 0;
      if (coolUntil > now || detailStatsGlobalBreakerRef.current.until > now) return;
      setTimeout(() => {
        const ts = Date.now();
        if (!mounted.current || version !== publicVersion.current || detailStatsGlobalBreakerRef.current.until > ts) return;
        ensureDetail(item).then(d => {
          detailStatsGlobalBreakerRef.current.fails = 0;
          detailStatsGlobalBreakerRef.current.until = 0;
          if (!mounted.current || version !== publicVersion.current || !d) return;
          setDetail(prev => prev || d);
        }).catch(() => {
          const failTs = Date.now();
          detailStatsCooldownRef.current.set(id, failTs + 60 * 1000);
          detailStatsGlobalBreakerRef.current.fails += 1;
          if (detailStatsGlobalBreakerRef.current.fails >= 2) {
            detailStatsGlobalBreakerRef.current.until = failTs + 60 * 1000;
            detailStatsGlobalBreakerRef.current.fails = 0;
          }
        });
      }, 600);
    };
    if (cached && cached.expires > Date.now()) {
      setPublicInfo(cached.value);
      if (cached.value?.like_count == null || cached.value?.favorite_count == null) syncDetailStats();
      return;
    }
    try {
      const value = await window.electronAPI.getPublicDetails(id);
      if (!mounted.current || version !== publicVersion.current) return;
      if (value?.success) {
        publicCache.current.set(key, { expires: Date.now() + 5 * 60 * 1000, value });
        if (publicCache.current.size > 60) publicCache.current.delete(publicCache.current.keys().next().value);
        setPublicInfo(value);
        if (value.like_count == null || value.favorite_count == null) syncDetailStats();
      } else {
        setPublicInfo(prev => prev || {});
        syncDetailStats();
      }
    } catch {
      if (mounted.current && version === publicVersion.current) {
        setPublicInfo(prev => prev || {});
        syncDetailStats();
      }
    }
  }, [ensureDetail]);

  // 预取下一部剧的公开数据（只写缓存，不改当前展示），切换时计数立即命中
  const prefetchPublic = useCallback(async (item) => {
    const id = itemKey(item);
    if (!id) return;
    const key = `${id}:series`;
    const cached = publicCache.current.get(key);
    if (cached && cached.expires > Date.now()) return;
    try {
      const value = await window.electronAPI.getPublicDetails(id);
      if (value?.success) {
        publicCache.current.set(key, { expires: Date.now() + 5 * 60 * 1000, value });
        if (publicCache.current.size > 60) publicCache.current.delete(publicCache.current.keys().next().value);
      }
    } catch {}
  }, []);

  const fetchBrowse = useCallback(async (source, categories, page, force = false, timeoutMs = 9000) => {
    if ((blockedSources.get(source.id) || 0) > Date.now()) return [];
    for (const category of categories) {
      try {
        const result = await withTimeout(window.electronAPI.browseList({
          source: source.id, category, page, forceRefresh: Boolean(force),
        }), timeoutMs, '推荐加载超时');
        if (result?.success && Array.isArray(result.results) && result.results.length) {
          return result.results.map(item => normalizeFeedItem({ ...item, source: source.id }, source.id)).filter(Boolean);
        }
        if (result?.success === false && /444|429|频繁|限流/.test(String(result.error || ''))) {
          blockedSources.set(source.id, Date.now() + SOURCE_BLOCK_MS);
          break;
        }
      } catch { /* try the next category/source */ }
    }
    return [];
  }, []);

  // 官方「猜你喜欢」流：App 书城 tab/v1 + cell/change/v1，服务端负责个性化与游标续刷。
  const fetchOfficialFeed = useCallback(async (count, reset = false, tabType = '') => {
    try {
      const result = await withTimeout(
        window.electronAPI?.getRecommendFeed?.({ count, reset: Boolean(reset), ...(tabType ? { tabType } : {}) }),
        15000,
        '推荐加载超时',
      );
      const tabs = Array.isArray(result?.tabs) ? result.tabs : [];
      try { if (import.meta.env?.DEV && tabs.length) console.log('[BootR] official tabs', tabs.length, tabs.map(t => t.title).join('/')); } catch {}
      // 频道元数据与条目独立：即使本批暂无条目，也先把官方真实频道交给顶部 tab。
      if (tabs.length >= 2) setOfficialTabs(tabs);
      if (!result?.success || !Array.isArray(result.items) || !result.items.length) return null;
      return {
        items: result.items.map(item => normalizeFeedItem({ ...item, source: 'hongguo' }, 'hongguo')).filter(Boolean),
        personalized: result.personalized === true,
        tabs,
      };
    } catch { return null; }
  }, []);

  const loadTab = useCallback(async (nextTab, options = {}) => {
    try { if (import.meta.env?.DEV) console.log('[BootR] loadTab', nextTab, 'force', Boolean(options.force), 'items', itemsRef.current.length, 'index', indexRef.current); } catch (_) {}
    const officialTabType = nextTab.startsWith('official:') ? nextTab.slice('official:'.length) : '';
    // 旧列表只有在属于同一个频道时才能参与合并或继续展示，否则会串频道。
    let switching = itemsTabRef.current !== nextTab;
    const cached = tabCache.current.get(nextTab);
    // 空列表不参与“秒回缓存”：否则一次失败/空结果会永久占住该频道标签，点进去只剩空白且没有重试入口。
    const cachedReady = Array.isArray(cached?.items) && cached.items.length > 0;
    if (!cachedReady && !options.force && !options.advance) {
      const channelBad = readBadFeedIds();
      const channelCached = (readChannelCache(nextTab) || []).filter(item => !channelBad.has(String(item?.series_id)));
      if (channelCached && channelCached.length) {
        if (!tabCache.current.has(nextTab)) {
          tabCache.current.set(nextTab, { revision, items: channelCached, page: 1, done: false, tab: nextTab });
        }
        itemsTabRef.current = nextTab;
        itemsRef.current = channelCached;
        setItems(channelCached);
        setIndex(0);
        indexRef.current = 0;
        hideHoldFrame();
        setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
        setActiveState({ status: 'idle', error: '' });
        setError('');
        scrollRef.current?.scrollTo({ top: 0 });
        switching = false;
      }
    }
    if (!options.force && !options.advance && cachedReady && cached.revision === revision) {
      if (!switching && indexRef.current === 0 && itemsRef.current.length
        && itemKey(itemsRef.current[0]) === itemKey(cached.items[0])) {
        return cached.items;
      }
      videoRef.current?.pause();
      videoRef.current?.removeAttribute('src');
      videoRef.current?.load();
      preparedFromRef.current = '';
      // 切回已缓存频道时只停止后台隐藏预加载，保留已完成的热缓存条目（参考 hongguoTV 90s 保留策略）。
      abortPreloadOnly();
      itemsTabRef.current = nextTab;
      setItems(cached.items);
      setIndex(0);
      indexRef.current = 0;
      hideHoldFrame();
      setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
      setActiveState({ status: 'idle', error: '' });
      setError('');
      setLoading(false);
      setRetryTick(value => value + 1);
      scrollRef.current?.scrollTo({ top: 0 });
      return cached.items;
    }
    const seenIds = readSeenIds();
    const localWatchedIds = (library.items || []).map(item => String(item.id || item.series_id || ''));
    const preferredTags = (library.items || []).flatMap(item => Array.isArray(item.tags) ? item.tags : []);
    const version = ++loadVersion.current;
    const preserveCurrentPlayback = !switching && !options.force && !options.advance && itemsRef.current.length > 0;
    if (!(nextTab === 'recommended' && initialFeed && initialFeed.length)) setLoading(true);
    setError('');
    if (!preserveCurrentPlayback) {
      hideHoldFrame();
      setActiveState({ status: 'idle', error: '' });
      const video = videoRef.current;
      video?.pause();
      video?.removeAttribute('src');
      video?.load();
      preparedFromRef.current = '';
      // 切频道时保留已完成的 streamCache LRU 热缓存，仅停掉隐藏预加载，回切频道可秒开。
      abortPreloadOnly();
    }
    if (switching) {
      // 频道切换是原子操作：新频道数据到达前不再展示旧频道的封面、标题或进度。
      itemsRef.current = [];
      setItems([]);
      setIndex(0);
      indexRef.current = 0;
      hideHoldFrame();
      setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
      setRetryTick(value => value + 1);
      scrollRef.current?.scrollTo({ top: 0 });
    }
    itemsTabRef.current = nextTab;
    const list = sources.length ? sources : [{ id: 'hongguo', label: '红果短剧' }];
    const localItems = mergeFeedItems(library.items || []);
    let personalizedFeed = false;
    try {
      let next = [];
      if (nextTab === 'following') {
        let account = [];
        try {
          const result = await withTimeout(window.electronAPI.getAccountFavorites?.(), 15000, '云端收藏超时');
          if (result?.success && Array.isArray(result.results)) account = mergeFeedItems(result.results);
        } catch {}
        next = mergeFeedItems(account, localItems);
      } else if (nextTab === 'guess') {
        const [history, favorites, pages] = await Promise.all([
          window.electronAPI?.getWatchHistory?.().catch?.(() => null) || null,
          window.electronAPI.getAccountFavorites?.().catch?.(() => null) || null,
          Promise.all(list.map(source => fetchBrowse(source, ['real-drama', 'comic-drama'], 1))),
        ]);
        const historyItems = mergeFeedItems(history?.results || []);
        const favoriteItems = mergeFeedItems(favorites?.success ? favorites.results : []);
        next = guessFeed({ history: historyItems, favorites: favoriteItems, local: localItems, browsePages: pages });
      } else {
        if (nextTab === 'recommended' || officialTabType) {
          // 优先走官方「猜你喜欢」流：服务端个性化排序，会话游标跨批次续刷。
          // 10% 探索：跳过官方游标，用分类池换一批新内容（避免长期只看同质推荐）
          const exploreBatch = !options.force && Math.random() < 0.1;
          let official = null;
          let officialStalled = false;
          if (!exploreBatch) {
            // 官方流 4s 无结果就不再干等：先让分类池顶上，避免弱网首屏被 15s 超时拖死。
            let hedgeTimer;
            const outcome = await Promise.race([
              fetchOfficialFeed(12, Boolean(options.resetFeed), officialTabType).then(result => ({ result }), () => ({ result: null })),
              new Promise(resolve => { hedgeTimer = setTimeout(() => resolve({ stalled: true }), 4000); }),
            ]);
            clearTimeout(hedgeTimer);
            official = outcome.result?.items || null;
            personalizedFeed = outcome.result?.personalized === true;
            officialStalled = outcome.stalled === true;
            if (outcome.result?.tabs?.length >= 2) {
              setOfficialTabs(outcome.result.tabs);
              try { window.localStorage.setItem(OFFICIAL_TABS_KEY, JSON.stringify(outcome.result.tabs)); } catch {}
            }
          }
          if (version !== loadVersion.current) return [];
          if (official && official.length) {
            // 直接采用官方推荐接口返回顺序，不再由前端二次重排
            next = official;
          } else if (officialTabType === '45') {
            // 关注频道官方流无数据时定向回退到云端收藏 + 本机收藏，不混回推荐池。
            let account = [];
            try {
              const result = await withTimeout(window.electronAPI.getAccountFavorites?.(), 15000, '云端收藏超时');
              if (result?.success && Array.isArray(result.results)) account = mergeFeedItems(result.results);
            } catch {}
            next = mergeFeedItems(account, localItems);
          } else if (officialTabType === '39' || officialTabType === '36') {
            // 真人剧(39)/漫剧(36) 官方流失败或空结果时定向回退对应分类池，禁止串回混合推荐池。
            const categories = officialTabType === '36'
              ? ['comic-drama', 'hot-comic-drama']
              : ['real-drama', 'hot-real-drama'];
            const pages = await Promise.all(list.map(source => fetchBrowse(source, categories, 1, options.force, 6000)));
            const merged = mergeFeedItems(...pages);
            const seenSet = new Set(seenIds);
            const unseen = merged.filter(item => !seenSet.has(itemKey(item)));
            next = unseen.length ? mergeFeedItems(unseen, merged) : merged;
          } else if (officialStalled) {
            // 官方流已等 4s，不再串行等主源；直接全源并行、每源三类目并行，首屏最坏约 10s。
            const [historyRes, fallbackPages] = await Promise.all([
              window.electronAPI?.getWatchHistory?.().catch?.(() => null) || null,
              Promise.all(list.map(source => Promise.all(
                ['hot-drama', 'real-drama', 'comic-drama'].map(category => fetchBrowse(source, [category], 1, options.force, 6000)),
              ))),
            ]);
            const watchedIds = [
              ...localWatchedIds,
              ...((historyRes?.results || []).map(row => String(row.series_id))),
            ];
            next = rankRecommendedFeed({ pools: fallbackPages.flat(), seenIds, watchedIds, preferredTags });
          } else {
            // 官方流不可用（网络/接口变化）时回退到分类逛片池排序，首屏始终有内容。
            const primarySource = list.find(source => source.id === 'hongguo') || list[0];
            const hotPage = 1 + Math.floor(Math.random() * 2);
            const realPage = 1 + Math.floor(Math.random() * 3);
            const comicPage = 1 + Math.floor(Math.random() * 2);
            const [historyRes, ...primaryPages] = await Promise.all([
              window.electronAPI?.getWatchHistory?.().catch?.(() => null) || null,
              fetchBrowse(primarySource, ['hot-drama'], hotPage, options.force, 6000),
              fetchBrowse(primarySource, ['real-drama'], realPage, options.force, 6000),
              fetchBrowse(primarySource, ['comic-drama'], comicPage, options.force, 6000),
            ]);
            const watchedIds = [
              ...localWatchedIds,
              ...((historyRes?.results || []).map(row => String(row.series_id))),
            ];
            next = rankRecommendedFeed({
              pools: primaryPages,
              seenIds,
              watchedIds,
              preferredTags,
            });
            if (!next.length) {
              const fallbackPages = await Promise.all(list.map(source => fetchBrowse(source, ['hot-drama', 'real-drama', 'comic-drama'], 1, options.force, 6000)));
              next = rankRecommendedFeed({ pools: fallbackPages, seenIds, watchedIds, preferredTags });
            }
          }
        } else {
          const categories = nextTab === 'comic'
            ? ['comic-drama', 'hot-comic-drama']
            : nextTab === 'ai'
              ? ['ai-drama', 'hot-ai-drama']
              : ['real-drama', 'hot-real-drama'];
          const pages = await Promise.all(list.map(source => fetchBrowse(source, categories, 1, options.force)));
          const merged = mergeFeedItems(...pages);
          const seenSet = new Set(seenIds);
          const unseen = merged.filter(item => !seenSet.has(itemKey(item)));
          next = unseen.length ? mergeFeedItems(unseen, merged) : merged;
        }
      }
      if (version !== loadVersion.current) return [];
      // 同标签刷新时不允许"越刷越少"：源失败导致的缩水用旧列表补齐。
      // 频道切换时旧列表属于别的频道，绝不能拿来补，否则会永久串频道。
      if (!switching && next.length < itemsRef.current.length) {
        next = mergeFeedItems(next, itemsRef.current);
      }
      const badFeed = readBadFeedIds();
      next = collapseSeriesFamilies(filterDismissed(next, dismissed))
        .filter(item => !badFeed.has(String(item?.series_id))).slice(0, 30);
      // 频道缓存已先展示时，网络失败/空结果不要把它清空。
      if (!next.length && itemsRef.current.length && itemsTabRef.current === nextTab) {
        setLoading(false);
        setError('');
        return itemsRef.current;
      }
      const keepPlaying = preserveCurrentPlayback && itemsTabRef.current === nextTab && next.length > 0;
      const finalItems = keepPlaying
        ? mergeFeedItems(itemsRef.current.slice(0, indexRef.current + 1), next).slice(0, 30)
        : next;
      const state = {
        revision, items: finalItems, page: 1, personalized: personalizedFeed,
        done: (nextTab === 'recommended' || officialTabType) ? false : finalItems.length === 0 || nextTab === 'following' || nextTab === 'guess',
        tab: nextTab,
      };
      if (finalItems.length) tabCache.current.set(nextTab, state);
      else tabCache.current.delete(nextTab);
      itemsTabRef.current = nextTab;
      itemsRef.current = finalItems;
      setItems(finalItems);
      if (nextTab === 'recommended' && finalItems.length && !personalizedFeed) writeFeedCache(finalItems);
      writeChannelCache(nextTab, finalItems, personalizedFeed);
      if (!keepPlaying) {
        setIndex(0);
        indexRef.current = 0;
        hideHoldFrame();
        setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
        setActiveState({ status: 'idle', error: '' });
        scrollRef.current?.scrollTo({ top: 0 });
      }
      if (!finalItems.length) setError(nextTab === 'following' ? '还没有关注或本机收藏的剧集。' : '暂时没有拿到推荐片单，请刷新重试。');
      return finalItems;
    } catch (cause) {
      if (version === loadVersion.current && !itemsRef.current.length) setError(cause.message || '推荐加载失败');
      return itemsRef.current.length ? itemsRef.current : [];
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [dismissed, fetchBrowse, fetchOfficialFeed, hideHoldFrame, library.items, revision, sources]);

  // 本地指标：曝光 / 起播耗时 / 失败 / 切换 / 收藏（只落 localStorage，不上报）
  const impressionAtRef = useRef(0);
  const trackedStatusRef = useRef('');
  useEffect(() => {
    const next = activeState.status;
    if (next === trackedStatusRef.current) return;
    trackedStatusRef.current = next;
    if (next === 'preparing') {
      impressionAtRef.current = performance.now();
      track('feed_impression', { id: currentId, index });
    } else if (next === 'ready') {
      if (!window.__hgFirstFrameEmitted) {
        window.__hgFirstFrameEmitted = true;
        try {
          performance.mark('hg:first_frame');
          performance.measure('hg:mount_to_first_frame', 'hg:react_mounted', 'hg:first_frame');
          if (import.meta.env?.DEV) console.log('[Perf] first_frame', Math.round(performance.now()), 'ms');
        } catch (_) {}
        try { window.dispatchEvent(new Event('hg:first-frame')); } catch (_) {}
      }
      track('play_start', {
        id: currentId, index, ms: Math.round(performance.now() - impressionAtRef.current),
        codec: streamMeta.codec || '', streaming: streamMeta.streaming === true,
      });
    } else if (next === 'error') {
      track('play_fail', { id: currentId, index, error: String(activeState.error || '').slice(0, 80) });
    }
  }, [activeState.status, activeState.error, currentId, index, streamMeta]);

  // 离开推荐页时预取下一批并写入快照：下次打开快照本身已是新内容，不用"先旧后新"闪一次
  const prevActiveForPrefetch = useRef(active);
  useEffect(() => {
    if (prevActiveForPrefetch.current && !active) {
      prevActiveForPrefetch.current = active;
      // 延后到切页动画与目标页自身首屏请求之后再预热，避免刚切页时同时压入推荐流刷新造成卡顿。
      const timer = setTimeout(() => { loadTab('recommended', { advance: true }).catch(() => {}); }, 5000);
      return () => clearTimeout(timer);
    }
    prevActiveForPrefetch.current = active;
    return undefined;
  }, [active, loadTab]);

  const loadMore = useCallback(async () => {
    const state = tabCache.current.get(tab);
    const officialTabType = tab.startsWith('official:') ? tab.slice('official:'.length) : '';
    if (loadingMoreRef.current || !state || state.done
      || !(['comic', 'real', 'ai', 'recommended'].includes(tab) || officialTabType)) return;
    loadingMoreRef.current = true;
    const ver = loadVersion.current;
    try {
      if (tab === 'recommended' || officialTabType) {
        // 官方流续刷：会话游标 + filter_ids 由主进程负责，若本批全重复则自动回退分类逛片池，绝不提前锁死 done。
        const officialOutcome = await fetchOfficialFeed(10, false, officialTabType);
        if (tabRef.current !== tab || ver !== loadVersion.current) return;
        if (officialOutcome?.personalized) state.personalized = true;
        const official = officialOutcome?.items || null;
        if (official && official.length) {
          const merged = filterDismissed(mergeFeedItems(state.items, official), dismissed);
          const added = merged.length - state.items.length;
          if (added > 0) {
            tabCache.current.set(tab, { ...state, items: merged, done: false });
            setItems(merged);
            writeChannelCache(tab, merged, Boolean(state.personalized));
            return;
          }
        }
      }
      const list = sources.length ? sources : [{ id: 'hongguo', label: '红果短剧' }];
      const page = (state.page || 1) + 1;
      const categories = tab === 'comic'
        ? ['comic-drama', 'hot-comic-drama']
        : tab === 'ai'
          ? ['ai-drama', 'hot-ai-drama']
          : ['real-drama', 'hot-real-drama'];
      const pages = tab === 'recommended'
        ? await Promise.all(list.map(source => Promise.all(
          ['hot-drama', 'real-drama', 'comic-drama'].map(category => fetchBrowse(source, [category], page)),
        )))
        : await Promise.all(list.map(source => fetchBrowse(source, categories, page)));
      // 用户可能在分页请求期间切走或刷新：不要把旧列表写进当前画面。
      if (tabRef.current !== tab || ver !== loadVersion.current) return;
      const freshItems = tab === 'recommended' ? pages.flat(2) : pages.flat();
      const fresh = filterDismissed(mergeFeedItems(freshItems), dismissed);
      const merged = filterDismissed(mergeFeedItems(state.items, fresh), dismissed);
      const added = merged.length - state.items.length;
      const emptyStreak = added === 0 ? (state.emptyStreak || 0) + 1 : 0;
      const nextState = { ...state, items: merged, page, emptyStreak, done: emptyStreak >= 3 };
      tabCache.current.set(tab, nextState);
      if (added > 0) {
        setItems(merged);
        writeChannelCache(tab, merged, Boolean(state.personalized));
      }
    } finally {
      loadingMoreRef.current = false;
    }
  }, [dismissed, fetchBrowse, fetchOfficialFeed, sources, tab]);

  const sourceSig = useMemo(() => sources.map(s => s.id).join(','), [sources]);
  const loadedSourceSig = useRef(sourceSig);
  // 用 layout effect 保证切频道时旧列表在下一帧绘制前就被清掉，不会出现“新频道标题 + 上个频道内容”的闪现。
  useLayoutEffect(() => {
    if (!active) { prevActiveRef.current = false; return; }
    // 切换频道即便媒体源列表仍在加载也照常放行：loadTab 会回退到默认红果源，
    // 否则点「真人剧/漫剧/AI剧」会因 sourcesLoading 直接 return 而毫无反应。
    // 唯一硬规则：同一标签且已有内容时，本 effect 永不重载。
    // 重载只允许三种来源：切换标签、首次无内容、显式刷新(force)。
    if (loadedTabRef.current === tab && itemsRef.current.length > 0) {
      prevActiveRef.current = true;
      return;
    }
    const switchingTab = loadedTabRef.current !== tab;
    const wasInactive = !prevActiveRef.current;
    prevActiveRef.current = true;
    // 从详情页返回时：仅在同一标签且已有列表时保持原样，切换了新标签必须放行加载。
    if (wasInactive && !switchingTab && itemsRef.current.length) return;
    if (loadedRevision.current !== revision) {
      loadedRevision.current = revision;
      const sigChanged = loadedSourceSig.current !== sourceSig;
      loadedSourceSig.current = sourceSig;
      if (sigChanged) {
        tabCache.current.clear();
        // 只有未切换标签且已有内容时，才跳过数据源变化引发的重载，避免看剧中途换列表。
        if (!switchingTab && itemsRef.current.length) return;
        loadedTabRef.current = tab;
        // 切换频道时允许先命中本地 CHANNEL_CACHE 秒开，再后台拉取远端更新；仅无缓存时走远端。
        loadTab(tab);
        return;
      }
    }
    if (wasInactive) {
      const cached = tabCache.current.get(tab);
      if (cached && Array.isArray(cached.items) && cached.items.length) return;
    }
    // 同一标签且已有内容时已在函数开头拦截，这里只需记录已加载的标签
    loadedTabRef.current = tab;
    // 仍显示"原始快照"（10 分钟内）时，直接稳定播放本批首屏，不再在后台静默替换当前视频（对齐 hongguoTV）。
    if (tab === 'recommended' && initialFeed && itemsRef.current.length === initialFeed.length
      && itemKey(itemsRef.current[0]) === itemKey(initialFeed[0])) {
      // 用快照初始化分页缓存，保证滚动续刷(loadMore)能工作（否则没有 state 会被跳过）。
      if (!tabCache.current.has('recommended')) {
        tabCache.current.set('recommended', { revision, items: initialFeed, page: 1, done: false, tab: 'recommended' });
      }
      return undefined;
    }
    loadTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sourcesLoading, revision, sourceSig, tab]);

  useEffect(() => {
    const sid = theaterTarget ? String(theaterTarget.seriesId || theaterTarget.id || '').trim() : '';
    if (!sid) { setExternalItem(null); return undefined; }
    let cancelled = false;
    (async () => {
      try {
        let info = null;
        try {
          const epRes = await window.electronAPI?.getSeriesEpisodes?.(sid);
          if (epRes?.success && epRes.data) info = epRes.data;
        } catch {}
        if (!info || !Array.isArray(info.episodes) || !info.episodes.length) {
          try {
            const resolved = await window.electronAPI?.searchResolve?.(
              sid,
              theaterTarget.contentType ? { contentType: theaterTarget.contentType } : undefined,
            );
            if (resolved?.success && resolved.data) info = resolved.data;
          } catch {}
        }
        if (cancelled) return;
        const eps = Array.isArray(info?.episodes) ? info.episodes : [];
        if (eps.length && info) {
          detailCache.current.set(sid, { ...info, episodes: eps });
        }
        let saved = null;
        if (theaterTarget.resume && window.electronAPI?.getPlaybackPosition) {
          try { saved = await window.electronAPI.getPlaybackPosition(sid); } catch {}
        }
        if (cancelled) return;
        const wantIdx = Number(theaterTarget.vidIndex) || Number(saved?.vid_index) || 1;
        const sameSavedEp = Number(saved?.vid_index) === wantIdx;
        const seekSec = Number(theaterTarget.startTime) > 0
          ? Number(theaterTarget.startTime)
          : (theaterTarget.resume && sameSavedEp && Number(saved?.currentTime) > 0 ? Number(saved.currentTime) : 0);
        const targetEp = eps.find(e => Number(e.vid_index) === wantIdx && playable(e)) || eps.find(playable) || null;
        const targetVid = targetEp?.vid ? String(targetEp.vid) : '';
        if (targetVid) {
          selectedVidRef.current = targetVid;
          setSelectedVid(targetVid);
        }
        resumeRef.current = { time: seekSec, playing: true };
        setExternalItem({
          series_id: sid,
          series_title: info?.series_title || '',
          cover: info?.cover || '',
          episode_count: info?.total || eps.length || 0,
          content_type: info?.content_type || '',
          source: info?.source || '',
          target_vid: targetVid,
          target_vid_index: targetEp?.vid_index || wantIdx,
        });
      } catch {
        if (!cancelled) setActiveState({ status: 'error', error: '加载剧集失败，请重试' });
      }
    })();
    return () => { cancelled = true; };
  }, [theaterTarget]);

  useEffect(() => {
    if (!activeRef.current || !current) return undefined;
    const sameItem = preparedFromRef.current === currentId;
    const sameEp = !selectedVidRef.current || lastLoadedEpKeyRef.current === `${currentId}:${selectedVidRef.current}`;
    const existingVideo = videoRef.current;
    const epSnap = episodeRef.current;
    // 从其他页切回推荐流且同一剧集已在播放载体上就绪时，保留进度不重新拉源归零，并恢复非用户主动暂停的播放
    if (sameItem && sameEp && existingVideo?.src && !softwareSrc && !resumeRef.current?.time && !retryTick
      && preparedQualityRef.current === quality) {
      if (existingVideo.paused && !pausedByUserRef.current) {
        existingVideo.play().catch(() => {});
      }
      return () => {
        if (existingVideo && epSnap) reportProgress(existingVideo, epSnap, true);
        existingVideo?.pause();
      };
    }
    pausedByUserRef.current = false;
    internalSwitchRef.current = true;
    let cancelled = false;
    let cleanupListeners = null;
    let prefetchTimer = null;
    const abortController = new AbortController();
    const video = videoRef.current;
    const chase = seekChaseRef.current;
    const livePos = (chase.target != null && Date.now() - chase.at < 5000)
      ? Number(chase.target)
      : Number(video?.currentTime || 0);
    if (sameItem && !(Number(resumeRef.current?.time) > 0) && Number.isFinite(livePos) && livePos > 1) {
      resumeRef.current = { time: livePos, playing: video ? !video.paused : true };
    }
    if (!sameItem) {
      // 推荐流首页切新剧由 3 槽 .feed-slide-track 完整承接过渡，不再冻结旧剧竖屏 holdCanvas 盖在新剧中央导致竖横切换撕裂
      if (theaterMode) engageHoldFrame();
      else hideHoldFrame();
      pendingSeekRef.current = 0;
    }
    if (video && episodeRef.current && sameItem) {
      reportProgress(video, episodeRef.current, true);
    }
    video?.pause();
    setSoftwareSrc('');
    setPlaying(false);
    timeStore.set(0);
    setDuration(0);
    if (!sameItem) {
      const preloadedDetail = detailCache.current.get(currentId) || null;
      setDetail(preloadedDetail?.episodes?.length ? preloadedDetail : null);
      setEpisode(null);
      setPublicInfo(null);
      setDockCommentCount(0);
      setDockReviewCount(0);
      setDockDanmakuCount(0);
    }
    setActiveState({ status: 'preparing', error: '' });
    setPreparePhase('');
    errorFallbackRef.current = '';
    softwareFallbackRef.current = '';
    // 首条命中慢源（官网取流常见 7s+）时，超过阈值自动切到下一条，避免首屏一直停在“正在准备片源”。
    let settledForSkip = false;
    const autoSkipTimer = (!theaterMode && index + 1 < items.length && autoSkipCountRef.current < 3)
      ? setTimeout(() => {
          if (cancelled || settledForSkip || indexRef.current !== index) return;
          const element = scrollRef.current;
          if (!element) return;
          autoSkipCountRef.current += 1;
          const slowId = String(current?.series_id || currentId || '');
          if (slowId) { recordSeenId(slowId); markBadFeedId(slowId); }
          showNotice('当前剧来源较慢，已自动切到下一条');
          scrollAnimUntilRef.current = Date.now() + 450;
          element.scrollTo({ top: (index + 1) * element.clientHeight, behavior: 'smooth' });
          setSlideAnim(prev => ({ dir: 1, key: prev.key + 1 }));
          clearTimeout(slideResetTimerRef.current);
          slideResetTimerRef.current = setTimeout(() => setSlideAnim(prev => (prev.dir === 0 ? prev : { ...prev, dir: 0 })), 360);
          setIndex(index + 1);
          indexRef.current = index + 1;
        }, 8000)
      : null;
    let wantedVid = sameItem
      ? selectedVidRef.current
      : (theaterMode && current?.target_vid ? String(current.target_vid) : '');
    if (!sameItem && !wantedVid) setSelectedVid('');
    preparedFromRef.current = currentId;
    if (!sameItem) loadPublic(current);
    const next = theaterMode ? null : items[index + 1];
    if (next) prefetchPublic(next);
    let resume = resumeRef.current;
    (async () => {
      try {
        // 推荐流首屏统一从本条起点秒开，不再冷启动自动续播或弹出续播提示（续播仅保留在追剧/历史/详情页入口）。
        const isForceRetry = forceRetryRef.current;
        forceRetryRef.current = false;
        const prepared = await prepare(current, {
          quality: qualityRef.current,
          vid: wantedVid || undefined,
          hintVid: !wantedVid ? current?.first_vid : '',
          hintVidIndex: current?.first_vid_index,
          force: isForceRetry,
          signal: abortController.signal,
        });
        if (cancelled) return;
        settledForSkip = true;
        autoSkipCountRef.current = 0;
        setDetail(prev => (prepared.detail?.episodes?.length ? prepared.detail : (prev?.episodes?.length ? prev : prepared.detail)));
        setEpisode(prepared.episode);
        setSelectedVid(String(prepared.episode.vid));
        if (prepared.detailPromise) {
          prepared.detailPromise.then(data => {
            if (cancelled || !data) return;
            setDetail(data);
            const actual = (data.episodes || []).find(item => String(item.vid) === String(prepared.episode.vid));
            if (actual) setEpisode(prev => (prev && String(prev.vid) === String(actual.vid) ? { ...prev, ...actual } : prev));
          }).catch(() => {});
        }
        setStreamMeta({
          codec: prepared.entry.codec || '',
          sourceProvider: prepared.entry.sourceProvider || '',
          quality: prepared.entry.resolvedQuality || prepared.entry.quality || '',
          width: prepared.entry.width || 0,
          height: prepared.entry.height || 0,
          cached: prepared.entry.cached === true,
          streaming: prepared.entry.streaming === true,
        });
        preparedQualityRef.current = prepared.entry.quality || qualityRef.current;
        lastLoadedEpKeyRef.current = `${currentId}:${prepared.episode.vid}`;
        recordSeenId(current.series_id);
        const seek = Number.isFinite(resume.time) && resume.time > 0 ? resume.time : 0;
        if (
          prepared.entry.stream
          || shouldPreferSoftware({ codec: prepared.entry.codec, quality: prepared.entry.quality || qualityRef.current })
        ) {
          // 非 MP4/HLS 自定义源或已知反复硬解失败的组合：交给软件播放器流式解码，减少黑屏等待。
          resumeRef.current = { time: seek, playing: true };
          setStreamExtension(prepared.entry.extension || 'mp4');
          setSoftwareSrc(prepared.entry.url);
          setActiveState({ status: 'ready', error: '' });
        } else {
          setStreamExtension('');
          setSoftwareSrc('');
          const applyNative = () => {
            const curIdx = activeSlotRef.current;
            const standbyIdx = 1 - curIdx;
            const curEl = (curIdx === 0 ? slot0Ref.current : slot1Ref.current) || videoRef.current;
            const standbyEl = (standbyIdx === 0 ? slot0Ref.current : slot1Ref.current) || null;
            const targetUrl = prepared.entry.url;

            // 命中双槽乒乓预解码池：零 removeAttribute('src')、零 load()，直接原子交换前台槽位实现秒切！
            if (
              !softwareSrc
              && standbyEl
              && slotUrlsRef.current[standbyIdx] === targetUrl
              && standbyEl.readyState >= 2
            ) {
              try { curEl?.pause(); } catch {}
              standbyEl.muted = mutedRef.current || volumeRef.current === 0;
              standbyEl.volume = volumeRef.current;
              standbyEl.playbackRate = rateRef.current;
              standbyEl.style.objectFit = effectiveFitRef.current || fit;
              if (seek > 0 && Number.isFinite(standbyEl.duration) && seek < standbyEl.duration - 3) {
                try { standbyEl.currentTime = seek; } catch {}
                pendingSeekRef.current = 0;
              } else {
                pendingSeekRef.current = seek;
              }
              activeSlotRef.current = standbyIdx;
              videoRef.current = standbyEl;
              preloadVideoRef.current = curEl;
              preloadUrlRef.current = slotUrlsRef.current[curIdx] || '';
              setActiveSlot(standbyIdx);
              if (Number.isFinite(standbyEl.duration) && standbyEl.duration > 0) setDuration(standbyEl.duration);
              setActiveState({ status: 'ready', error: '' });
              standbyEl.play().catch(() => {});
              scheduleHoldReveal();
              return;
            }

            const v = curEl;
            if (v) {
              slotUrlsRef.current[curIdx] = targetUrl;
              v.poster = '';
              v.src = targetUrl;
              v.muted = mutedRef.current || volumeRef.current === 0;
              v.volume = volumeRef.current;
              v.playbackRate = rateRef.current;
              v.style.objectFit = effectiveFitRef.current || fit;
              pendingSeekRef.current = seek;
              const markReady = () => {
                if (cancelled) return;
                setActiveState({ status: 'ready', error: '' });
                scheduleHoldReveal();
              };
              const onLoadedData = () => {
                v.removeEventListener('loadeddata', onLoadedData);
                markReady();
              };
              cleanupListeners = () => {
                v.removeEventListener('loadeddata', onLoadedData);
              };
              v.addEventListener('loadeddata', onLoadedData);
              v.load();
              v.play().catch(() => {});
              if (v.readyState >= 2) markReady();
            } else {
              setActiveState({ status: 'ready', error: '' });
            }
          };
          // 从软件播放器切回原生 <video> 时，等 React 完成挂载后再写 src。
          if (softwareSrc) setTimeout(() => { if (!cancelled) applyNative(); }, 0);
          else applyNative();
        }
        loadPublic(current, prepared.episode);
        // 剧院模式播放的是当前剧的分集：等当前集进入可播放态后再预热下一集，避免抢占首帧带宽。
        const theaterEpisodes = theaterMode ? (prepared.detail?.episodes || []) : [];
        const theaterPos = theaterEpisodes.findIndex(item => String(item.vid) === String(prepared.episode.vid));
        const theaterQueue = theaterPos >= 0 ? theaterEpisodes.slice(theaterPos + 1).filter(playable) : [];
        const theaterNext = theaterQueue[0] || null;
        if (theaterNext) {
          const runTheaterPrefetch = () => {
            if (cancelled || bufferingRef.current) return;
            prepare(current, { vid: theaterNext.vid, quality: qualityRef.current, prefetch: true,
              batchVids: theaterQueue.slice(1, 3).map(item => String(item.vid)) })
              .then(res => { if (!cancelled && res?.entry?.url && !res.entry.stream) warmVideoUrl(res.entry.url); })
              .catch(() => {});
          };
          if (videoRef.current && videoRef.current.readyState < 3) {
            const el = videoRef.current;
            const onTheaterReady = () => {
              el.removeEventListener('canplay', onTheaterReady);
              el.removeEventListener('playing', onTheaterReady);
              runTheaterPrefetch();
            };
            const prevCleanup = cleanupListeners;
            cleanupListeners = () => {
              prevCleanup?.();
              el.removeEventListener('canplay', onTheaterReady);
              el.removeEventListener('playing', onTheaterReady);
            };
            el.addEventListener('canplay', onTheaterReady, { once: true });
            el.addEventListener('playing', onTheaterReady, { once: true });
          } else {
            runTheaterPrefetch();
          }
        }
        // 只即时预热紧邻 +1 封面；避免起播阶段多张封面与视频流争抢带宽（对齐 MyDouyin 单路优先策略）。
        const nextOne = theaterMode ? null : items[index + 1];
        if (nextOne) {
          const src = normalizeCover(nextOne.cover);
          if (src) {
            const image = new Image();
            image.decoding = 'async';
            image.src = src;
          }
          const cachedEntry = streamCache.current.get(`${itemKey(nextOne)}:${firstPlayable(detailCache.current.get(itemKey(nextOne)) || { episodes: [] })?.vid || ''}:${qualityRef.current}`);
          if (cachedEntry?.url && (!videoRef.current || videoRef.current.readyState >= 3)) warmVideoUrl(cachedEntry.url);
        }
        // 收紧预取阶梯（对齐 MyDouyin）：
        // +1 仅在当前视频 readyState >= 3 后才预取并喂给 standby 槽位；
        // +2 仅预取轻量公开元数据，不再后台无条件创建视频流争抢带宽。
        if (!theaterMode && items[index + 1]) {
          const nextItem = items[index + 1];
          const secondItem = items[index + 2] || null;
          let prefetched = false;
          const runPrefetch = () => {
            if (cancelled || prefetched || bufferingRef.current) return;
            if (videoRef.current && videoRef.current.readyState < 3) return;
            prefetched = true;
            prepare(nextItem, { quality: qualityRef.current, prefetch: true, hintVid: nextItem.first_vid, hintVidIndex: nextItem.first_vid_index })
              .then(res => {
                if (!cancelled && res?.entry?.url && !res.entry.stream) warmVideoUrl(res.entry.url);
                if (!cancelled && !bufferingRef.current && secondItem) prefetchPublic(secondItem);
              })
              .catch(() => {});
          };
          prefetchTimer = setTimeout(() => {
            if (cancelled || prefetched) return;
            if (videoRef.current && videoRef.current.readyState < 3) {
              const el = videoRef.current;
              const onReady = () => {
                el.removeEventListener('canplay', onReady);
                el.removeEventListener('playing', onReady);
                runPrefetch();
              };
              const prevCleanup = cleanupListeners;
              cleanupListeners = () => {
                prevCleanup?.();
                el.removeEventListener('canplay', onReady);
                el.removeEventListener('playing', onReady);
              };
              el.addEventListener('canplay', onReady, { once: true });
              el.addEventListener('playing', onReady, { once: true });
              return;
            }
            runPrefetch();
          }, 250);
        }
        const keep = [`${currentId}:${prepared.episode.vid}:${prepared.entry.quality}`];
        if (theaterNext) keep.push(`${currentId}:${theaterNext.vid}:${qualityRef.current}`);
        const neighborItems = theaterMode ? [] : [items[index - 1], nextOne].filter(Boolean);
        for (const neighbor of neighborItems) {
          const nKey = itemKey(neighbor);
          const nextDetail = detailCache.current.get(nKey);
          const nextEp = nextDetail ? firstPlayable(nextDetail) : null;
          if (nextEp) keep.push(`${nKey}:${nextEp.vid}:${qualityRef.current}`);
          if (neighbor.first_vid) keep.push(`${nKey}:${neighbor.first_vid}:${qualityRef.current}`);
        }
        trimStreams(keep);
      } catch (cause) {
        if (!cancelled && cause?.name !== 'AbortError') {
          internalSwitchRef.current = false;
          hideHoldFrame();
          const isCodeBug = cause instanceof ReferenceError || cause instanceof TypeError || cause instanceof SyntaxError;
          setActiveState({ status: 'error', error: cause?.message || '准备失败' });
          if (isCodeBug) {
            console.error('[RecommendFeed] prepare runtime error:', cause);
            showNotice(`播放初始化异常：${cause.message}`);
            return;
          }
          // 仅对真实来源失败记入坏剧名单（24h），且最多连续自动跳过 3 条，避免断网时无限循环。
          const failedId = String(current?.series_id || currentId || '');
          if (failedId) { recordSeenId(failedId); markBadFeedId(failedId); }
          if (!theaterMode && index + 1 < items.length && indexRef.current === index && autoSkipCountRef.current < 3) {
            autoSkipCountRef.current += 1;
            showNotice('该剧来源不可用，已自动跳过');
            const el = scrollRef.current;
            if (el) {
              scrollAnimUntilRef.current = Date.now() + 450;
              el.scrollTo({ top: (index + 1) * el.clientHeight, behavior: 'smooth' });
              setIndex(index + 1);
              indexRef.current = index + 1;
            }
          } else if (autoSkipCountRef.current >= 3) {
            showNotice('连续多部来源不可用，请检查网络或切换频道后重试');
          }
        }
      }
    })();
    return () => {
      cancelled = true;
      internalSwitchRef.current = false;
      if (autoSkipTimer) clearTimeout(autoSkipTimer);
      if (prefetchTimer) clearTimeout(prefetchTimer);
      abortController.abort();
      cleanupListeners?.();
      if (existingVideo && epSnap) {
        reportProgress(existingVideo, epSnap, true);
      }
      existingVideo?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, currentId, index, retryTick, quality]);

  useEffect(() => {
    if (!active || !current || !selectedVid || !detail) return undefined;
    const eps = detail.episodes || [];
    const epIdx = eps.findIndex(item => String(item.vid) === String(selectedVid));
    const ep = epIdx >= 0 ? eps[epIdx] : null;
    if (!ep || !playable(ep) || String(episode?.vid || '') === String(ep.vid)) {
      // 切集准备途中又切回当前集：上一次切集被取消并清空了画面，需要重新加载当前集。
      if (ep && playable(ep) && holdFrameRef.current.active
        && activeStateRef.current?.status === 'preparing'
        && (!videoRef.current || !videoRef.current.currentSrc || videoRef.current.readyState === 0)) {
        internalSwitchRef.current = true;
        setRetryTick(tick => tick + 1);
      }
      return undefined;
    }
    internalSwitchRef.current = true;
    clearTimeout(videoClickTimerRef.current);
    videoClickTimerRef.current = null;
    let cancelled = false;
    let cleanupListeners = null;
    let prefetchTimer = null;
    const abortController = new AbortController();
    const prevVideo = videoRef.current;
    if (prevVideo && episodeRef.current) reportProgress(prevVideo, episodeRef.current, true);
    // 持帧：先冻结上一集当前画面，再清空旧 src 开始准备新集。
    engageHoldFrame();
    prevVideo?.pause();
    prevVideo?.removeAttribute('src');
    prevVideo?.load();
    setSoftwareSrc('');
    setActiveState({ status: 'preparing', error: '' });
    setPreparePhase('');
    errorFallbackRef.current = '';
    softwareFallbackRef.current = '';
    // 目标集之后的几集一起交给批量取源，App 竞速返回的后续 model 会写入缓存。
    const batchVids = eps.slice(epIdx + 1).filter(playable).slice(0, 3).map(item => String(item.vid));
    (async () => {
      try {
        let prepared;
        try {
          prepared = await prepare(current, {
            vid: ep.vid,
            quality: qualityRef.current,
            batchVids,
            signal: abortController.signal,
          });
        } catch (firstCause) {
          if (cancelled || firstCause?.name === 'AbortError' || ep.locked === true) throw firstCause;
          const cacheKey = `${currentId}:${ep.vid}:${qualityRef.current}`;
          const staleEntry = streamCache.current.get(cacheKey);
          if (staleEntry) {
            releaseEntry(staleEntry);
            streamCache.current.delete(cacheKey);
          }
          await new Promise(resolve => {
            const timer = setTimeout(resolve, PLAYBACK_BUDGET_MS.SWITCH_RETRY_DELAY);
            abortController.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
          });
          if (cancelled || abortController.signal.aborted) return;
          prepared = await prepare(current, {
            vid: ep.vid,
            quality: qualityRef.current,
            force: true,
            batchVids,
            signal: abortController.signal,
          });
        }
        if (cancelled) {
          // 用户在准备期间已切到别的集：释放这次过期准备，避免并发请求与流堆积。
          if (streamCache.current.get(prepared.entry.key) === prepared.entry) {
            releaseEntry(prepared.entry);
            streamCache.current.delete(prepared.entry.key);
          }
          return;
        }
        setEpisode(prepared.episode);
        setStreamMeta({
          codec: prepared.entry.codec || '',
          sourceProvider: prepared.entry.sourceProvider || '',
          quality: prepared.entry.resolvedQuality || prepared.entry.quality || '',
          width: prepared.entry.width || 0,
          height: prepared.entry.height || 0,
          cached: prepared.entry.cached === true,
          streaming: prepared.entry.streaming === true,
        });
        preparedQualityRef.current = prepared.entry.quality || qualityRef.current;
        const epKey = `${currentId}:${prepared.episode.vid}`;
        const sameEp = lastLoadedEpKeyRef.current === epKey;
        lastLoadedEpKeyRef.current = epKey;
        const keepSeek = sameEp || Number(resumeRef.current?.time) > 0
          ? Math.max(0, Number(resumeRef.current?.time) || Number(pendingSeekRef.current) || 0)
          : 0;
        if (
          prepared.entry.stream
          || shouldPreferSoftware({ codec: prepared.entry.codec, quality: prepared.entry.quality || qualityRef.current })
        ) {
          resumeRef.current = { time: keepSeek, playing: true };
          pendingSeekRef.current = 0;
          setStreamExtension(prepared.entry.extension || 'mp4');
          setSoftwareSrc(prepared.entry.url);
          setActiveState({ status: 'ready', error: '' });
        } else {
          setStreamExtension('');
          setSoftwareSrc('');
          const applyNative = () => {
            const v = videoRef.current;
            if (v) {
              v.pause();
              pendingSeekRef.current = keepSeek;
              v.src = prepared.entry.url;
              v.muted = mutedRef.current || volumeRef.current === 0;
              v.volume = volumeRef.current;
              v.playbackRate = rateRef.current;
              v.style.objectFit = effectiveFitRef.current || fit;
              const markReady = () => {
                if (cancelled) return;
                setActiveState({ status: 'ready', error: '' });
                scheduleHoldReveal();
              };
              const onLoadedData = () => { v.removeEventListener('loadeddata', onLoadedData); markReady(); };
              cleanupListeners = () => { v.removeEventListener('loadeddata', onLoadedData); };
              v.addEventListener('loadeddata', onLoadedData);
              v.load();
              v.play().catch(() => {});
              if (v.readyState >= 2) markReady();
            } else {
              setActiveState({ status: 'ready', error: '' });
            }
          };
          if (softwareSrc) setTimeout(() => { if (!cancelled) applyNative(); }, 0);
          else applyNative();
        }
        loadPublic(current, prepared.episode);
        // 下一集预取由独立的 ready/playing 副作用触发；v.load() 之后同步读 readyState 恒为 0，不能在这里判断。
      } catch (cause) {
        if (!cancelled && cause?.name !== 'AbortError') {
          internalSwitchRef.current = false;
          hideHoldFrame();
          setActiveState({ status: 'error', error: cause.message || '切换分集失败' });
        }
      }
    })();
    return () => {
      cancelled = true;
      internalSwitchRef.current = false;
      abortController.abort();
      cleanupListeners?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVid, detail, currentId, active]);

  const reportProgress = useCallback((video, ep, force = false, ended = false) => {
    if (!currentId || !ep?.vid || !video) return;
    const currentSec = Number(video.currentTime) || 0;
    if (!force && currentSec < 3) return;
    if (force && currentSec < 1 && !ended) return;
    const key = `${currentId}:${ep.vid}`;
    setWatchedVids(prev => (prev.has(key) ? prev : new Set(prev).add(key)));
    const now = Date.now();
    if (!force && lastProgressRef.current.key === key && now - lastProgressRef.current.at < 12000) return;
    lastProgressRef.current = { key, at: now };
    const epIndex = ep.vid_index || 1;
    const dur = Number(video.duration) || 0;
    const isEnded = ended || video.ended === true;
    if (window.electronAPI?.savePlaybackPosition) {
      window.electronAPI.savePlaybackPosition(currentId, epIndex, currentSec, {
        duration: dur,
        ended: isEnded,
        vid: ep.vid,
        series: {
          series_id: currentId,
          series_title: current?.series_title || '',
          cover: currentCover || '',
          total,
          content_type: current?.content_type || '',
          episodes: Array.isArray(detail?.episodes) && detail.episodes.length
            ? detail.episodes
            : (ep.vid ? [{ vid: ep.vid, vid_index: ep.vid_index, title: '', series_id: currentId, series_title: current?.series_title || '' }] : []),
        },
      }).catch?.(() => {});
      return;
    }
    window.electronAPI?.uploadAccountProgress?.({
      seriesId: currentId,
      vid: ep.vid,
      vidIndex: epIndex,
      currentTime: currentSec,
      duration: dur,
      episodeCount: total,
    }).catch?.(() => {});
  }, [currentId, current, currentCover, total, detail]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      pausedByUserRef.current = false;
      video.play().catch(() => showNotice('暂时无法播放，请在剧库打开'));
    } else {
      pausedByUserRef.current = true;
      video.pause();
    }
  }, [showNotice]);

  // 真实发送：走 accountHost 的 publish-social（kind=danmaku），与评论区同一通道
  const sendDanmaku = useCallback(async () => {
    const text = dmText.trim();
    if (!text || !currentId || dmSending) return;
    setDmSending(true);
    try {
      const result = await window.electronAPI?.publishSocial?.({
        kind: 'danmaku',
        seriesId: currentId,
        videoId: episode?.vid || '',
        text,
        offsetMs: Math.max(0, Math.round(((Number(videoRef.current?.currentTime) || timeStore.get()) || 0) * 1000)),
        durationMs: Math.max(1, Math.round((duration || 0) * 1000)),
        requestId: `dm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      if (result?.success) {
        setDmText('');
        showNotice(result.message || '弹幕已提交，公开展示可能稍有延迟');
      } else if (result?.state === 'unknown') {
        showNotice(result.message || '发送结果未确认，请先在手机红果检查');
      } else {
        showNotice(result?.error || result?.message || '弹幕发送失败，请稍后重试');
      }
    } catch {
      showNotice('弹幕发送失败，请稍后重试');
    } finally {
      setDmSending(false);
    }
  }, [dmText, dmSending, currentId, episode?.vid, duration, showNotice, timeStore]);

  // 按需加载完整分集：仅当用户打开选集侧栏或进入完整剧场模式且尚未有分集数据时才请求 searchResolve，
  // 避免推荐流起播/预加载时并发狂打分集接口触发匿名设备限流。
  useEffect(() => {
    if ((!episodesOpen && !theaterMode) || !currentId || !current || detail?.episodes?.length) return undefined;
    let cancelled = false;
    ensureDetail(current).then(data => {
      if (cancelled || !data) return;
      setDetail(data);
      const actual = (data.episodes || []).find(item => String(item.vid) === String(selectedVidRef.current));
      if (actual) setEpisode(prev => (prev && String(prev.vid) === String(actual.vid) ? { ...prev, ...actual } : prev));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [episodesOpen, theaterMode, currentId, current, detail, ensureDetail]);

  const episodesList = detail?.episodes || [];
  const {
    currentPos: currentEpPos,
    nextEpisode,
    prevEpisode,
    headerEpisode,
    errorNextEpisode,
  } = resolveEpisodeNavigation({
    episodes: episodesList,
    currentEpisode: episode,
    selectedVid,
    status: activeState.status,
    isPlayable: playable,
  });
  const errorAction = resolveErrorAction({
    theaterMode,
    errorNextEpisode,
    hasNextItem: index < items.length - 1,
  });

  // 下一集预取：等当前集真正就绪（loadeddata/playing 之后）再准备下一集。
  // 切集时在 v.load() 之后同步判断 readyState 恒为 0，那会让预取永远不触发；
  // 放在这里后，上一集播放期间就能完成下一集取源，切集/自动连播直接命中缓存。
  const nextEpisodeVid = nextEpisode?.vid ? String(nextEpisode.vid) : '';
  useEffect(() => {
    if (!active || !current || !nextEpisodeVid || activeState.status !== 'ready' || buffering) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled || bufferingRef.current) return;
      if (!softwareSrc && videoRef.current && videoRef.current.readyState < 2) return;
      const nextPos = episodesList.findIndex(item => String(item.vid) === nextEpisodeVid);
      const queue = nextPos >= 0 ? episodesList.slice(nextPos + 1).filter(playable) : [];
      const batchVids = queue.slice(0, 3).map(item => String(item.vid));
      prepare(current, { vid: nextEpisodeVid, quality: qualityRef.current, prefetch: true, batchVids })
        .then(res => { if (!cancelled && res?.entry?.url && !res.entry.stream) warmVideoUrl(res.entry.url); })
        .catch(() => {});
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, current, nextEpisodeVid, activeState.status, buffering, softwareSrc, detail, prepare, warmVideoUrl]);

  useEffect(() => {
    setIntroExpanded(false);
    if (currentEpPos >= 0) setEpDockRange(Math.floor(currentEpPos / 20));
  }, [currentId, episode?.vid, currentEpPos]);

  // 分季：复用详情页/搜索同源的 useSeriesSeasons（含缓存与网络兜底）

  // 分季 tab 与片头片尾跳过设置：切剧时一次性重置，避免多次级联 effect
  useEffect(() => {
    setSeasonTab('');
    const next = readSeriesSkipSettings(currentId);
    seriesSkipRef.current = { seriesId: String(currentId), value: next };
    setSeriesSkip(next);
    setSkipOpen(false);
  }, [currentId]);
  useEffect(() => { completionHandledRef.current = ''; }, [currentId, episode?.vid_index]);
  useEffect(() => {
    if (!seasonTab || seasonTab === currentId) {
      setSeasonEpisodes([]);
      setSeasonLoading(false);
      return undefined;
    }
    let cancelled = false;
    setSeasonEpisodes([]);
    setSeasonLoading(true);
    (async () => {
      let list = [];
      try {
        const resolved = await window.electronAPI?.searchResolve?.(
          seasonTab,
          current?.content_type ? { contentType: current.content_type } : undefined,
        );
        list = resolved?.data?.episodes || [];
      } catch { list = []; }
      if ((!Array.isArray(list) || !list.length)) {
        try {
          const fallback = await window.electronAPI?.getSeriesEpisodes?.(seasonTab);
          list = fallback?.data?.episodes || (Array.isArray(fallback?.data) ? fallback.data : []);
        } catch { list = []; }
      }
      if (cancelled) return;
      setSeasonEpisodes(Array.isArray(list) ? list : []);
      setSeasonLoading(false);
    })();
    return () => { cancelled = true; };
  }, [seasonTab, currentId, current?.content_type]);

  const enterTheaterMode = useCallback(() => {
    onTheaterModeChange?.(true);
    if (nextEpisode && current) {
      const nextPos = episodesList.findIndex(item => String(item.vid) === String(nextEpisode.vid));
      const batchVids = nextPos >= 0 ? episodesList.slice(nextPos + 1).filter(playable).slice(0, 3).map(item => String(item.vid)) : [];
      prepare(current, { vid: nextEpisode.vid, quality: qualityRef.current, prefetch: true, batchVids }).catch(() => {});
    }
  }, [onTheaterModeChange, nextEpisode, current, prepare, episodesList]);

  const exitTheaterMode = useCallback(() => {
    if (videoRef.current && episodeRef.current) reportProgress(videoRef.current, episodeRef.current, true);
    setEpisodesOpen(false);
    onTheaterModeChange?.(false);
  }, [onTheaterModeChange, reportProgress]);

  const playNextEpisode = useCallback(() => {
    if (!nextEpisode) {
      showNotice('已是最后一集');
      return;
    }
    setSelectedVid(String(nextEpisode.vid));
    showHud('skip_next', t('第 {0} 集', [String(nextEpisode.vid_index).padStart(2, '0')]));
  }, [nextEpisode, showNotice, showHud]);

  const playPrevEpisode = useCallback(() => {
    if (!prevEpisode) {
      showNotice('已是第一集');
      return;
    }
    setSelectedVid(String(prevEpisode.vid));
    showHud('skip_previous', t('第 {0} 集', [String(prevEpisode.vid_index).padStart(2, '0')]));
  }, [prevEpisode, showNotice, showHud]);

  const goTo = useCallback(next => {
    if (theaterMode) return;
    const element = scrollRef.current;
    if (!element || !items.length) return;
    if (next >= items.length) {
      loadMore();
      showNotice(loadingMoreRef.current ? '正在加载更多推荐…' : '已刷到当前最后一条');
      return;
    }
    const target = Math.max(0, Math.min(items.length - 1, next));
    if (target === indexRef.current) return;
    const prevIdx = indexRef.current;
    const dir = target > prevIdx ? 1 : -1;
    // 连刷跳剧或回翻时，立即中止旧的后台预加载，避免残留请求抢占当前集首帧带宽
    if (target !== prevIdx + 1) abortPreloadOnly();
    track('switch', { from: prevIdx, to: target });
    scrollAnimUntilRef.current = Date.now() + 260;
    setSlideAnim(prev => ({ dir, key: prev.key + 1 }));
    clearTimeout(slideResetTimerRef.current);
    slideResetTimerRef.current = setTimeout(() => setSlideAnim(prev => (prev.dir === 0 ? prev : { ...prev, dir: 0 })), 360);
    // 视觉滑切由 3 槽 .feed-slide-track 承担，隐藏 scrollRef 瞬时对齐，避免 smooth 未完成时被 handleScroll 回写旧索引
    element.scrollTo({ top: target * element.clientHeight, behavior: 'auto' });
    setIndex(target);
    indexRef.current = target;
    if (target >= items.length - 4) loadMore();
  }, [abortPreloadOnly, items.length, loadMore, showNotice, theaterMode]);

  const handleScroll = useCallback(() => {
    if (Date.now() < scrollAnimUntilRef.current) return;
    // 弹层打开会改变布局并触发 scroll 事件，那不是用户在切条，不能当成换集
    if (overlayOpenRef.current) return;
    const element = scrollRef.current;
    if (!element || !items.length) return;
    const next = Math.round(element.scrollTop / Math.max(1, element.clientHeight));
    if (next !== indexRef.current && next >= 0 && next < items.length) {
      setIndex(next);
      indexRef.current = next;
    }
  }, [items.length]);

  // 滚轮切条：必须用原生非 passive 监听，React 的 onWheel 是 passive，preventDefault 无效
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return undefined;
    const onWheel = event => {
      if (anyOverlayOpen) return;
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      // 放宽到 #feed-stage 区域，避免鼠标移到左下文案区/底栏空白处时丢失滚轮；仍避开交互控件与弹层。
      if (!target.closest('#feed-stage')) return;
      if (target.closest('button, input, textarea, select, a, label, [role="dialog"], [role="slider"], [role="switch"], [contenteditable="true"], .feed-pop, .feed-comments, .theater-dock, .feed-cinema-nav')) return;
      const rawDy = event.deltaY;
      if (!Number.isFinite(rawDy) || rawDy === 0) return;
      // 兼容精密触控板/平滑滚轮的小幅 deltaY，反向滚动时清零累计。
      if ((wheelAccumRef.current > 0 && rawDy < 0) || (wheelAccumRef.current < 0 && rawDy > 0)) {
        wheelAccumRef.current = 0;
      }
      wheelAccumRef.current += rawDy;
      if (Math.abs(wheelAccumRef.current) < 12) return;
      const dy = wheelAccumRef.current;
      wheelAccumRef.current = 0;
      event.preventDefault();
      const now = Date.now();
      if (now - wheelLockRef.current < 220) return;
      wheelLockRef.current = now;
      if (theaterMode || episodeLock) {
        if (dy > 0) playNextEpisode();
        else playPrevEpisode();
      } else {
        goTo(indexRef.current + (dy > 0 ? 1 : -1));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [anyOverlayOpen, theaterMode, episodeLock, playNextEpisode, playPrevEpisode, goTo]);

  useEffect(() => {
    if (items.length && index >= items.length - 4) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items.length]);

  const changeVolume = useCallback(value => {
    const next = Math.max(0, Math.min(1, Number(value) / 100));
    // 同步 ref，连续滚轮/拖动时以最新值为基准，不必等下一次渲染。
    volumeRef.current = next;
    mutedRef.current = next === 0;
    setVolume(next);
    setMuted(next === 0);
    const video = videoRef.current;
    if (video) { video.volume = next; video.muted = next === 0; }
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    try { await toggleNativePictureInPicture(videoRef.current); }
    catch { showNotice('当前片源不支持画中画'); }
  }, [showNotice]);

  useEffect(() => {
    if (!active) return undefined;
    const onPipShortcut = (event) => {
      if (event.defaultPrevented || !isPipShortcut(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void togglePictureInPicture();
    };
    window.addEventListener('keydown', onPipShortcut, true);
    return () => window.removeEventListener('keydown', onPipShortcut, true);
  }, [active, togglePictureInPicture]);

  const toggleMuted = useCallback(() => {
    const video = videoRef.current;
    const currentlyMuted = video ? video.muted || video.volume === 0 : muted || volumeRef.current === 0;
    const nextMuted = !currentlyMuted;
    if (nextMuted) {
      mutedRef.current = true;
      setMuted(true);
      if (video) video.muted = true;
    } else {
      // 从 0 恢复时给一个可听见的默认音量，而不是停在 0%。
      const restored = volumeRef.current > 0 ? volumeRef.current : 0.5;
      volumeRef.current = restored;
      mutedRef.current = false;
      setVolume(restored);
      setMuted(false);
      if (video) { video.volume = restored; video.muted = false; }
    }
    showHud(nextMuted ? 'volume_off' : volumeIcon(volumeRef.current, false), nextMuted ? t('已静音') : `${Math.round(volumeRef.current * 100)}%`);
  }, [muted, showHud]);

  const changeRate = useCallback(value => {
    const next = Number(value);
    if (!RATE_OPTIONS.includes(next)) return;
    setRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
    setRateOpen(false);
    showHud('speed', formatRateLabel(next));
  }, [showHud]);

  const changeQuality = useCallback(next => {
    if (!QUALITY_OPTIONS.some(option => option.id === next) || next === quality) { setQualityOpen(false); return; }
    const video = videoRef.current;
    if (video && episodeRef.current) reportProgress(video, episodeRef.current, true);
    resumeRef.current = { time: video && Number.isFinite(video.currentTime) ? video.currentTime : 0, playing: video ? !video.paused : false };
    engageHoldFrame();
    setQuality(next);
    setQualityOpen(false);
  }, [quality, reportProgress, engageHoldFrame]);

  const openSkipSettings = useCallback(() => {
    setSkipDraft({
      intro: seriesSkip.intro ? String(seriesSkip.intro) : '',
      outro: seriesSkip.outro ? String(seriesSkip.outro) : '',
    });
    setSkipOpen(true);
    setQualityOpen(false);
    setRateOpen(false);
    setDanmakuSettingsOpen(false);
  }, [seriesSkip]);

  const saveSkipSettings = useCallback(() => {
    const next = normalizeSeriesSkipSettings({ intro: skipDraft.intro, outro: skipDraft.outro });
    const saved = saveSeriesSkipSettings(currentId, next);
    seriesSkipRef.current = { seriesId: String(currentId), value: next };
    setSeriesSkip(next);
    setSkipOpen(false);
    showNotice(saved ? '已保存本剧跳过设置' : '设置已生效，但未能保存');
  }, [skipDraft, currentId, showNotice]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await feedRef.current?.requestFullscreen();
    } catch { showNotice('全屏切换失败'); }
  }, [showNotice]);

  const toggleFavorite = async () => {
    track('favorite', { id: currentId, on: !favorite });
    if (!current || !currentId) return;
    const wantAdd = !favorite;
    if (cloudFav.signedIn && typeof window.electronAPI?.setAccountFavorite === 'function') {
      if (cloudFav.busy) return;
      setCloudFav(prev => ({ ...prev, busy: true }));
      try {
        const res = await window.electronAPI.setAccountFavorite(currentId, wantAdd);
        if (!res?.success) throw new Error(res?.error || '红果云端收藏操作失败');
        setCloudFav(prev => {
          if (Array.isArray(res.results)) {
            return { signedIn: true, ids: new Set(res.results.map(row => String(row.series_id))), busy: false };
          }
          const nextIds = new Set(prev.ids);
          if (wantAdd) nextIds.add(currentId);
          else nextIds.delete(currentId);
          return { signedIn: true, ids: nextIds, busy: false };
        });
        if (typeof saveLocalSeries === 'function') {
          const next = saveLocalSeries({
            id: currentId,
            title: current.series_title || '',
            cover: current.cover || '',
            favorite: wantAdd,
          });
          setLibrary(next);
          if (next?.error) showNotice(next.error);
        }
        showNotice(wantAdd ? '已同步到红果官方收藏' : '已从红果官方收藏移除');
      } catch (err) {
        setCloudFav(prev => ({ ...prev, busy: false }));
        showNotice(err?.message || '红果云端收藏失败，请重试');
      }
      return;
    }
    if (typeof saveLocalSeries !== 'function') return;
    const next = saveLocalSeries({
      id: currentId,
      title: current.series_title || '',
      cover: current.cover || '',
      favorite: wantAdd,
    });
    setLibrary(next);
    if (next.error) showNotice(next.error);
    else showNotice(wantAdd ? '已收藏到本机（登录红果账号可同步云端）' : '已取消本机收藏');
  };

  useEffect(() => {
    if (!active) return undefined;
    const onKey = event => {
      if (event.defaultPrevented || ignoresPlaybackShortcut(event.target, event.key)) return;
      if ((event.code === 'KeyC' || String(event.key || '').toLowerCase() === 'c') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setCleanScreen(v => !v);
        return;
      }
      if (event.key === 'Escape' && cleanScreen) {
        event.preventDefault();
        setCleanScreen(false);
        return;
      }
      if ((event.code === 'KeyH' || String(event.key || '').toLowerCase() === 'h') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setChromeVisible(v => {
          if (v) { clearHideTimer(); return false; }
          if (playing && !anyOverlayOpen) hideChromeSoon();
          return true;
        });
        return;
      }
      showChrome();
      if (playing && !anyOverlayOpen) hideChromeSoon();
      if (danmakuSettingsOpen) return;
      const key = shortcutKey(event);
      const action = key ? SHORTCUT_ACTIONS.find(item => shortcuts[item.id] === key) : null;
      if (action) {
        if (event.repeat && !action.repeat && action.id !== 'forward') return;
        event.preventDefault();
        if (action.id === 'next' || action.id === 'previous') {
          const now = Date.now();
          if (now - keyNavAtRef.current < 300) return;
          keyNavAtRef.current = now;
          if (action.id === 'next') {
            if (theaterMode || episodeLock) playNextEpisode();
            else goTo(indexRef.current + 1);
          } else {
            if (theaterMode || episodeLock) playPrevEpisode();
            else goTo(indexRef.current - 1);
          }
          return;
        }
        if (action.id === 'autoNext') { toggleAutoNext(); return; }
        if (action.id === 'play') { togglePlay(); return; }
        if (action.id === 'fullscreen') { toggleFullscreen(); return; }
        if (action.id === 'slower' || action.id === 'faster') {
          changeRate(adjustPlaybackRate(rateRef.current, action.id, shortcuts.speedStep));
          return;
        }
        const video = videoRef.current;
        if (action.id === 'forward') {
          if (event.repeat) {
            if (!keyHoldRef.current && video) {
              keyHoldRef.current = true;
              setHoldSpeeding(true);
              video.playbackRate = 2.5;
            }
          } else if (video && Number.isFinite(video.duration)) {
            seekByDelta(5);
          }
          return;
        }
        if (action.id === 'backward') {
          if (video) {
            seekByDelta(-5);
          }
          return;
        }
      }
    };
    const onKeyUp = event => {
      const key = shortcutKey(event);
      const isForwardKey = key && shortcuts.forward === key;
      if ((isForwardKey || event.key === 'ArrowRight') && keyHoldRef.current) {
        keyHoldRef.current = false;
        setHoldSpeeding(false);
        const video = videoRef.current;
        if (video) video.playbackRate = rateRef.current;
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    active, cleanScreen, commentsOpen, episodesOpen, playing, anyOverlayOpen, theaterMode, episodeLock,
    qualityOpen, rateOpen, moreOpen, danmakuSettingsOpen, shortcuts, goTo, togglePlay,
    toggleMuted, toggleFullscreen, toggleAutoNext, changeRate, exitTheaterMode,
    playNextEpisode, playPrevEpisode, showChrome, hideChromeSoon, clearHideTimer, seekByDelta,
  ]);

  // 标准基础快捷键收口到 usePlayerHotkeys（自动忽略输入框焦点态）。
  const handleHotkeyEscape = useCallback(() => {
    if (qualityOpen || rateOpen || moreOpen || danmakuSettingsOpen || skipOpen || quickSettingsOpen) {
      setQualityOpen(false);
      setRateOpen(false);
      setMoreOpen(false);
      setDanmakuSettingsOpen(false);
      setSkipOpen(false);
      setQuickSettingsOpen(false);
      return;
    }
    if (episodesOpen || commentsOpen) {
      setEpisodesOpen(false);
      setCommentsOpen(false);
      return;
    }
    if (theaterMode && !document.fullscreenElement) {
      exitTheaterMode();
    }
  }, [qualityOpen, rateOpen, moreOpen, danmakuSettingsOpen, skipOpen, quickSettingsOpen, episodesOpen, commentsOpen, theaterMode, exitTheaterMode]);

  usePlayerHotkeys({
    enabled: active,
    onToggleMute: toggleMuted,
    onEscape: handleHotkeyEscape,
  });

  // 触控/拖拽上下滑切剧（跟手 GPU transform 偏移 + 边界橡皮筋阻尼 + 未达阈值平滑回弹）。
  const handleFeedDragOffset = useCallback((offsetPx, dragging, shouldSpringBack) => {
    const track = slideTrackRef.current;
    if (!track) return;
    if (dragging) {
      track.style.transition = 'none';
      track.style.transform = `translate3d(0, ${offsetPx.toFixed(1)}px, 0)`;
    } else if (shouldSpringBack) {
      track.style.transition = 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';
      track.style.transform = 'translate3d(0, 0, 0)';
    } else {
      track.style.transition = '';
      track.style.transform = '';
    }
  }, []);
  const bindFeedGesture = useFeedGesture({
    enabled: active && !theaterMode && !episodeLock && !anyOverlayOpen,
    canPrev: index > 0,
    canNext: index < items.length - 1,
    onDragOffset: handleFeedDragOffset,
    onPrev: () => goTo(indexRef.current - 1),
    onNext: () => goTo(indexRef.current + 1),
  });
  const feedGestureHandlers = bindFeedGesture();

  const toggleLike = () => {
    if (!currentId) return;
    const nextLiked = !likedNow;
    setLiked(prev => {
      const next = new Set(prev);
      if (nextLiked) next.add(currentId);
      else next.delete(currentId);
      return next;
    });
    if (nextLiked) {
      setLikeBurst(value => value + 1);
      clearTimeout(likeBurstTimer.current);
      likeBurstTimer.current = setTimeout(() => setLikeBurst(0), 700);
    }
    void Promise.resolve(window.electronAPI?.setSeriesLike?.({
      seriesId: String(current?.series_id || currentId),
      videoId: String(episode?.vid || current?.vid || ''),
      liked: nextLiked,
    })).then(res => {
      if (res && res.success === false) throw new Error(res.error || '点赞失败');
    }).catch(err => {
      setLiked(prev => {
        const reverted = new Set(prev);
        if (nextLiked) reverted.delete(currentId);
        else reverted.add(currentId);
        return reverted;
      });
      showNotice(err?.message || '点赞失败，请重试');
    });
  };

  const dismissCurrent = () => {
    if (!current) return;
    const removed = { item: current, index };
    const sid = String(current.series_id || currentId);
    setDismissed(prev => new Set(prev).add(currentId));
    void window.electronAPI?.dislikeSeries?.(sid, true).catch(() => {});
    const next = items.filter(item => itemKey(item) !== currentId);
    const target = Math.max(0, Math.min(index, next.length - 1));
    setItems(next);
    setIndex(target);
    const element = scrollRef.current;
    if (element) element.scrollTo({ top: target * element.clientHeight });
    const state = tabCache.current.get(tab);
    if (state) tabCache.current.set(tab, { ...state, items: next });
    showNotice('已减少此类推荐', {
      label: '撤销',
      run: () => {
        void window.electronAPI?.dislikeSeries?.(sid, false).catch(() => {});
        setDismissed(prev => { const copy = new Set(prev); copy.delete(removed.item.series_id); return copy; });
        setItems(prev => {
          if (prev.some(item => itemKey(item) === itemKey(removed.item))) return prev;
          const copy = [...prev];
          copy.splice(Math.min(removed.index, copy.length), 0, removed.item);
          const cache = tabCache.current.get(tab);
          if (cache) tabCache.current.set(tab, { ...cache, items: copy });
          return copy;
        });
        setIndex(Math.min(removed.index, next.length));
        const element = scrollRef.current;
        if (element) element.scrollTo({ top: Math.min(removed.index, next.length) * element.clientHeight });
        setNotice(null);
      },
    });
  };

  const openComments = nextTab => {
    const resolved = nextTab || 'episode';
    if (commentsOpen && commentsTab === resolved) {
      setCommentsOpen(false);
      return;
    }
    setEpisodesOpen(false);
    setCommentsTab(resolved);
    setCommentsOpen(true);
  };

  // 右下热评预览：通过 React Query 缓存本集第一条公开评论（5 分钟新鲜期，切回秒开）。
  const hotCommentQuery = useQuery({
    queryKey: ['hot-comment', currentId, episode?.vid, episode?.vid_index || 1],
    enabled: Boolean(active && currentId && episode?.vid),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const seriesId = currentId;
      const videoId = episode.vid;
      const episodeIndex = episode.vid_index || 1;
      const pc = await window.electronAPI?.getPcComments?.({ seriesId, groupId: videoId, scope: 'episode', offset: 0, count: 1, episodeIndex });
      if (pc?.success && pc.items?.length) {
        return { status: 'ready', total: Number(pc.total) || 0, item: pc.items[0], error: '' };
      }
      const fallback = await window.electronAPI?.getEpisodeComments?.({ seriesId, episodeId: videoId, cursor: null, limit: 1, episodeIndex });
      if (fallback?.success && fallback.items?.length) {
        const item = fallback.items[0];
        return {
          status: 'ready',
          total: Number(fallback.total) || 0,
          item: { id: item.id, content: item.content, author: item.author || '红果用户', avatar: '', likes: item.likes || 0 },
          error: '',
        };
      }
      if (pc?.source_limited || fallback?.source_limited) {
        return { status: 'empty', total: 0, item: null, error: '' };
      }
      return { status: 'error', total: 0, item: null, error: pc?.error || fallback?.error || '热评加载失败' };
    },
  });

  useEffect(() => {
    if (!active || !currentId || !episode?.vid) {
      setHotComment({ status: 'idle', item: null, error: '' });
      return;
    }
    if (hotCommentQuery.isPending) {
      setHotComment({ status: 'loading', item: null, error: '' });
      return;
    }
    if (hotCommentQuery.isError) {
      setHotComment({ status: 'error', item: null, error: '热评加载失败' });
      return;
    }
    const data = hotCommentQuery.data;
    if (data?.status === 'ready') {
      if (data.total > 0) setDockCommentCount(data.total);
      setHotComment({ status: 'ready', item: data.item, error: '' });
    } else if (data?.status === 'empty') {
      setHotComment({ status: 'empty', item: null, error: '' });
    } else if (data?.status === 'error') {
      setHotComment({ status: 'error', item: null, error: data.error || '热评加载失败' });
    }
  }, [active, currentId, episode?.vid, hotCommentQuery.isPending, hotCommentQuery.isError, hotCommentQuery.data]);

  const openInLibrary = useCallback(async () => {
    if (!current || !currentId) return;
    const watched = Number(videoRef.current?.currentTime) || 0;
    const payload = {
      seriesId: currentId,
      vidIndex: episode?.vid_index || 1,
      resume: false,
      startTime: watched >= 5 ? watched : 0,
    };
    try {
      let result = await window.electronAPI.playSeries(payload);
      if (!result?.success && result?.code === 'SERIES_NOT_FOUND' && window.electronAPI?.searchResolve) {
        const resolved = await window.electronAPI.searchResolve(currentId, { contentType: current?.content_type });
        if (!resolved?.success) throw new Error(resolved?.error || '打开剧库失败');
        result = await window.electronAPI.playSeries(payload);
      }
      if (!result?.success) throw new Error(result?.error || '打开剧库失败');
    } catch (cause) { showNotice(cause.message || '打开剧库失败'); }
  }, [current, currentId, episode, showNotice]);

  const retry = () => {
    const targetVid = selectedVidRef.current || episode?.vid || '';
    const key = `${currentId}:${targetVid}:${qualityRef.current}`;
    const entry = streamCache.current.get(key);
    if (entry) { releaseEntry(entry); streamCache.current.delete(key); }
    forceRetryRef.current = true;
    setRetryTick(value => value + 1);
  };
  retryRef.current = retry;

  // 恢复网络：当前页轻量恢复——列表为空时整页重载，播放失败时只重试本集。
  useEffect(() => {
    if (!active) return undefined;
    const onOnline = () => {
      if (!itemsRef.current.length || errorRef.current) {
        loadTab(tabRef.current, { force: true }).catch(() => {});
        return;
      }
      if (activeStateRef.current?.status === 'error') retryRef.current?.();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [active, loadTab]);

  // 隐藏页资源释放：离开推荐页超过该时长后停掉解码、释放流会话与分集缓存，
  // 保留列表与滚动状态；返回时由准备逻辑按需重新取源并续到原位置。
  useEffect(() => {
    setSuspended(false);
    clearTimeout(suspendTimerRef.current);
    if (active) return undefined;
    suspendTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (v && episodeRef.current) reportProgress(v, episodeRef.current, true);
      if (v && Number.isFinite(v.currentTime) && v.currentTime > 0) {
        resumeRef.current = { time: v.currentTime, playing: false };
      }
      try { v?.pause(); v?.removeAttribute('src'); v?.load(); } catch {}
      releaseAll();
      hideHoldFrame();
      detailCache.current.clear();
      setActiveState({ status: 'idle', error: '' });
      setSuspended(true);
    }, inactiveReleaseMs);
    return () => clearTimeout(suspendTimerRef.current);
  }, [active, hideHoldFrame, inactiveReleaseMs, releaseAll, reportProgress]);

  const danmakuSource = useDanmakuSource();
  const episodeDanmaku = useCommentDanmaku({
    seriesId: currentId,
    episodeId: episode?.vid || '',
    active: active && Boolean(episode?.vid) && danmakuSource === 'comments',
  });
  const officialDanmaku = useOfficialDanmaku({
    seriesId: currentId,
    vid: episode?.vid || '',
    active: active && Boolean(episode?.vid) && danmakuSource === 'official',
    preferences: episodeDanmaku,
  });
  const danmaku = danmakuSource === 'official' ? officialDanmaku : episodeDanmaku;
  const settingsDanmaku = {
    ...episodeDanmaku,
    sourceKind: danmakuSource,
    setSource: writeDanmakuSource,
    status: danmaku.status,
    error: danmaku.error,
    retry: danmaku.retry,
  };

  const tabKeyboard = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const at = feedTabs.findIndex(item => item.id === tab);
    const next = (at + (event.key === 'ArrowRight' ? 1 : -1) + feedTabs.length) % feedTabs.length;
    const nextId = feedTabs[next]?.id;
    setTab(nextId);
    requestAnimationFrame(() => tabBtnRefs.current[nextId]?.focus?.());
  };

  const stopHoldSpeed = () => {
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    if (holdSpeeding && !keyHoldRef.current) {
      setHoldSpeeding(false);
      const video = videoRef.current;
      if (video) video.playbackRate = rateRef.current;
    }
  };

  const immersiveView = theaterMode || fullscreen;
  // 剧场内“隐藏按钮/H 键”与自动渐隐统一走一个判定，避免两套显隐逻辑打架。
  const chromeHidden = immersiveView && (!chromeVisible || actionsHidden);
  // 预览控制簇的音量：滚轮直接调节，并阻止触发推荐流上下切条。
  useEffect(() => {
    if (immersiveView) return undefined;
    const element = clusterVolumeRef.current;
    if (!element) return undefined;
    const onWheel = event => {
      if (!event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      let pct;
      if (mutedRef.current) {
        if (event.deltaY > 0) return;
        // 静音状态下向上滚先恢复上次音量，而不是从 0 开始一格格加。
        pct = Math.round((volumeRef.current > 0 ? volumeRef.current : 0.5) * 100);
      } else {
        pct = Math.max(0, Math.min(100, Math.round(volumeRef.current * 100) + (event.deltaY < 0 ? 5 : -5)));
      }
      changeVolume(pct);
      showHud(volumeIcon(pct / 100, false), `${pct}%`);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [immersiveView, changeVolume, showHud]);
  const copyTitleRef = useRef(null);
  const crumbTitleRef = useRef(null);
  const copyTitleText = current?.series_title || '';
  useFitTitle(copyTitleRef, { maxLines: 3, fitKey: copyTitleText });
  useFitTitle(crumbTitleRef, { maxLines: 2, sizes: CRUMB_TITLE_SIZES, fitKey: copyTitleText });
  effectiveFitRef.current = effectiveFit;
  useEffect(() => {
    if (holdCanvasRef.current) holdCanvasRef.current.style.objectFit = effectiveFit;
  }, [effectiveFit]);
  const qualityLabel = QUALITY_OPTIONS.find(option => option.id === quality)?.label || t('自动');
  const epRangesCount = Math.max(1, Math.ceil(episodesList.length / 20));

  // HEVC 黑屏有声检测：播放超过 0.3s 但 videoWidth 仍为 0 时自动切换软解
  useEffect(() => {
    if (!active || !playing || softwareSrc || activeState.status !== 'ready') return undefined;
    const epKey = `${currentId}:${episode?.vid || ''}`;
    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (!v || v.paused || v.videoWidth > 0 || v.currentTime <= 0.3) return;
      if (!v.src || softwareFallbackRef.current === epKey) return;
      softwareFallbackRef.current = epKey;
      recordDecoderFailure({ codec: streamMeta?.codec, quality: preparedQualityRef.current || qualityRef.current });
      resumeRef.current = { time: v.currentTime || 0, playing: true };
      setSoftwareSrc(v.src);
      showNotice('检测到硬解画面异常，已自动切换软解播放');
    }, 2600);
    return () => clearTimeout(timer);
  }, [active, playing, softwareSrc, activeState.status, currentId, episode?.vid, streamMeta?.codec, showNotice]);

  // 播放结束只处理一次：end/pause/片尾跳过可能在同一时刻重复触发。
  const handleMediaEnded = useCallback(() => {
    const key = `${currentId}:${episode?.vid_index || ''}`;
    if (completionHandledRef.current === key) return;
    completionHandledRef.current = key;
    // 无论切下一集还是原地重播，都属于内部播放衔接，不把结束时的 pause 当成用户暂停。
    internalSwitchRef.current = true;
    try { if (import.meta.env?.DEV) console.log('[BootR] ended', key, 'theater', theaterMode, 'lock', episodeLock, 'autoNext', autoNext, 'nextEp', nextEpisode?.vid_index || 0); } catch {}
    if (theaterMode || episodeLock) {
      if (autoNext && nextEpisode) {
        resumeRef.current = { time: 0, playing: true };
        pendingSeekRef.current = 0;
        setSelectedVid(String(nextEpisode.vid));
      } else {
        const v = videoRef.current;
        if (v) { completionHandledRef.current = ''; outroTriggeredRef.current.delete(key); v.currentTime = 0; v.play().catch(() => {}); }
      }
    } else if (autoNext && index < items.length - 1) {
      goTo(index + 1);
    } else {
      const v = videoRef.current;
      if (v) { completionHandledRef.current = ''; outroTriggeredRef.current.delete(key); v.currentTime = 0; v.play().catch(() => {}); }
    }
  }, [currentId, episode?.vid_index, theaterMode, episodeLock, autoNext, nextEpisode, index, items.length, goTo]);

  const holdFrameActive = holdPhase !== 'idle';
  const videoSharedProps = {
    crossOrigin: 'anonymous',
    preload: 'auto',
    className: `feed-video${videoEnhance ? ' is-enhanced' : ''} transition-opacity duration-200 ${
      activeState.status === 'ready'
        ? 'opacity-100'
        : holdFrameActive && activeState.status !== 'error'
          ? 'opacity-100'
          : theaterMode && activeState.status !== 'error'
            ? 'opacity-45'
            : 'opacity-0'
    }`,
    style: { objectFit: effectiveFit },
    playsInline: true,
    muted,
    onPlay: () => { internalSwitchRef.current = false; setPlaying(true); clearBuffering(); scheduleHoldReveal(); },
    onWaiting: () => {
      scheduleBuffering();
      if (activeState.status !== 'ready' || seekingRef.current) return;
      const v = videoRef.current;
      const epKey = `${currentId}:${episode?.vid || ''}`;
      const decision = stallTrackerRef.current.recordStall({
        epKey,
        quality: qualityRef.current,
        resolvedQuality: streamMeta?.quality || '',
        softwareDecode: Boolean(softwareSrc),
      });
      if (decision.shouldDowngrade) {
        resumeRef.current = { time: v?.currentTime || 0, playing: !v?.paused };
        qualityPersistRef.current = false;
        setQuality(decision.nextQuality);
        showNotice('检测到网络连续卡顿，已临时切换 720P 保障流畅');
      }
    },
    onPlaying: () => { internalSwitchRef.current = false; clearBuffering(); scheduleHoldReveal(); },
    onCanPlay: () => { clearBuffering(); scheduleHoldReveal(); },
    onPause: event => {
      const pausedVideo = event?.currentTarget || videoRef.current;
      // 自然播完时浏览器先触发 pause（ending），在 ended/自动连播处理之前就标记为内部衔接，
      // 防止这一瞬间被当成用户暂停而唤出控制栏。
      const atEnd = Boolean(pausedVideo?.ended)
        || (Number.isFinite(pausedVideo?.duration) && pausedVideo.duration > 0
          && pausedVideo.currentTime >= pausedVideo.duration - 0.2);
      if (atEnd) internalSwitchRef.current = true;
      setPlaying(false);
      clearBuffering();
      reportProgress(videoRef.current, episode, true);
    },
    onTimeUpdate: event => {
      const video = event.currentTarget;
      if (!seekingRef.current) timeStore.set(video.currentTime || 0);
      reportProgress(video, episode, false);
      const skip = seriesSkipRef.current.seriesId === String(currentId)
        ? seriesSkipRef.current.value
        : readSeriesSkipSettings(currentId);
      const key = `${currentId}:${episode?.vid_index || ''}`;
      if (shouldTriggerSeriesOutro({ seriesId: currentId, vidIndex: episode?.vid_index, skip, outroTriggered: outroTriggeredRef.current.has(key) },
        video.currentTime, video.duration, completionHandledRef.current)) {
        outroTriggeredRef.current.add(key);
        reportProgress(video, episode, true, true);
        video.pause();
        try { video.currentTime = Math.max(0, (video.duration || 0) - 0.1); } catch {}
        handleMediaEnded();
      }
    },
    onDurationChange: event => {
      const video = event.currentTarget;
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      if (dur > 0) setDuration(dur);
      const pending = Math.max(0, Number(pendingSeekRef.current) || 0);
      if (pending > 0 && dur > 0 && pending < dur - 3) {
        try { video.currentTime = pending; } catch {}
        pendingSeekRef.current = 0;
        resumeRef.current = { time: 0, playing: false };
      }
    },
    onLoadedMetadata: event => {
      const video = event.currentTarget;
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      setDuration(dur);
      const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 0;
      setVideoAspect(aspect);
      video.volume = volumeRef.current;
      video.muted = mutedRef.current || volumeRef.current === 0;
      video.playbackRate = rateRef.current;
      video.style.objectFit = episodesOpen || commentsOpen ? 'contain' : fit;
      const skip = seriesSkipRef.current.seriesId === String(currentId)
        ? seriesSkipRef.current.value
        : readSeriesSkipSettings(currentId);
      const requested = softwareSrc
        ? Math.max(0, Number(resumeRef.current?.time) || 0)
        : Math.max(0, Number(pendingSeekRef.current || resumeRef.current?.time) || 0);
      const seekTo = seriesIntroSeekTime(requested, video.duration, skip.intro);
      if (seekTo > 0) {
        if (!Number.isFinite(video.duration) || video.duration <= 0) {
          if (!softwareSrc) pendingSeekRef.current = seekTo;
          return;
        }
        if (seekTo < video.duration - 3) {
          try { video.currentTime = seekTo; } catch {}
          if (seekTo > requested) showNotice(`已跳过片头 ${Math.round(seekTo)} 秒`);
        }
      }
      pendingSeekRef.current = 0;
      resumeRef.current = { time: 0, playing: false };
    },
    onEnded: () => {
      reportProgress(videoRef.current, episode, true, true);
      handleMediaEnded();
    },
    onClick: () => {
      // 长按 2.5x 快进松手后的 click 只用于结束快进，不能当成暂停/播放点击。
      if (holdSpeedTriggeredRef.current) {
        holdSpeedTriggeredRef.current = false;
        return;
      }
      // 延迟 170ms 执行单击动作，兼顾单击跟手度与双击全屏/点赞判定窗口。
      clearTimeout(videoClickTimerRef.current);
      videoClickTimerRef.current = setTimeout(() => {
        videoClickTimerRef.current = null;
        togglePlay();
      }, 170);
    },
    onDoubleClick: () => {
      clearTimeout(videoClickTimerRef.current);
      videoClickTimerRef.current = null;
      if (theaterMode || fullscreen) {
        toggleFullscreen();
      } else {
        if (!likedNow) toggleLike();
        showHud('favorite', t('已点赞'));
      }
    },
    onError: (event) => {
      const epKey = `${currentId}:${episode?.vid || ''}`;
      if (qualityRef.current !== '720p' && errorFallbackRef.current !== epKey && !softwareSrc) {
        errorFallbackRef.current = epKey;
        const v = videoRef.current;
        resumeRef.current = { time: v?.currentTime || 0, playing: true };
        const vError = event?.currentTarget?.error?.code;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        // 只有解码失败/格式不支持才记住 720P；网络错误只在本次会话降级，断网恢复后仍是用户原清晰度。
        const persist = shouldPersistQualityFallback(vError, { offline });
        qualityPersistRef.current = persist;
        setQuality('720p');
        showNotice(persist
          ? '当前清晰度解码异常，已切换 720P 并记住该偏好'
          : '当前清晰度播放异常，已临时切换 720P 重试');
        return;
      }
      const v = videoRef.current;
      if (!softwareSrc && v?.src && softwareFallbackRef.current !== epKey) {
        softwareFallbackRef.current = epKey;
        recordDecoderFailure({ codec: streamMeta?.codec, quality: preparedQualityRef.current || qualityRef.current });
        resumeRef.current = { time: v.currentTime || 0, playing: true };
        setSoftwareSrc(v.src);
        showNotice('硬件解码失败，已自动切换软解重试');
        return;
      }
      internalSwitchRef.current = false;
      hideHoldFrame();
      setActiveState({ status: 'error', error: '播放失败，请重试本集' });
    },
  };
  const epInRange = episodesList.slice(epDockRange * 20, epDockRange * 20 + 20);
  const epVisible = epSortDesc ? [...epInRange].reverse() : epInRange;
  const isOtherSeason = Boolean(seasonTab) && seasonTab !== currentId;

  // 集数很多时：单行区间条自动滚到当前区间，保持可见。
  useEffect(() => {
    if (!episodesOpen || isOtherSeason) return;
    const strip = epRangesRef.current;
    if (!strip) return;
    const chip = strip.querySelector('[aria-selected="true"]');
    if (!chip) return;
    const left = chip.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
    const target = left - (strip.clientWidth - chip.offsetWidth) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [episodesOpen, epDockRange, isOtherSeason, episodesList.length]);

  const submitEpJump = event => {
    event.preventDefault();
    const n = Number(epJump);
    const maxIndex = episodesList.reduce((max, ep) => Math.max(max, Number(ep?.vid_index) || 0), episodesList.length);
    if (!Number.isInteger(n) || n < 1 || n > maxIndex) {
      setEpJumpError(t('请输入 1-{0} 之间的整数', [String(maxIndex)]));
      return;
    }
    const targetPos = episodesList.findIndex(ep => Number(ep.vid_index) === n);
    if (targetPos < 0) {
      setEpJumpError(t('未找到第 {0} 集', [String(n)]));
      return;
    }
    const target = episodesList[targetPos];
    setEpDockRange(Math.floor(targetPos / 20));
    if (target.locked === true) {
      setEpJumpError(t('来源未开放本集'));
      return;
    }
    setEpJumpError('');
    setEpJump('');
    setSelectedVid(String(target.vid));
  };
  const activeEpisodes = isOtherSeason
    ? (epSortDesc ? [...seasonEpisodes].reverse() : seasonEpisodes)
    : epVisible;
  // 当前剧季徽标：没有季号就留空，不编造
  const currentSeasonNumber = extractSeasonNumber(current?.series_title) || 0;
  const currentSeasonShort = currentSeasonNumber > 0 ? `第${currentSeasonNumber}季` : '';
  const showAmbientBackdrop = Boolean(currentCover && videoAspect > 0 && videoAspect < 1.15 && effectiveFit === 'contain');
  const videoFrame = useMemo(() => {
    const availH = stageBox.h;
    if (effectiveFit !== 'contain' || !videoAspect || !stageBox.w || !availH) return null;
    const stageAspect = stageBox.w / availH;
    if (videoAspect >= stageAspect) {
      const height = stageBox.w / videoAspect;
      return { left: 0, top: (availH - height) / 2, width: stageBox.w, height };
    }
    const width = availH * videoAspect;
    return { left: (stageBox.w - width) / 2, top: 0, width, height: availH };
  }, [effectiveFit, videoAspect, stageBox]);

  return (
    <HintProvider>
    <div
      ref={feedRef}
      className={`recommend-feed studio-feed ${fullscreen ? 'is-fullscreen' : ''} ${immersiveView ? 'is-immersive' : ''} ${chromeHidden ? 'is-chrome-hidden' : ''} ${chromeHidden ? 'cursor-none' : ''}`}
      data-feed-suspended={suspended ? 'true' : undefined}
      aria-label={t('推荐视频')}
      onPointerDownCapture={() => {
        clearTimeout(videoClickTimerRef.current);
        videoClickTimerRef.current = null;
      }}
      onPointerEnter={event => {
        showChrome();
        if (event.pointerType !== 'touch' && !event.target.closest?.('.feed-cinema-top, .feed-cinema-footer, .feed-actions, .feed-cinema-nav, [role="dialog"], .feed-pop')) hideChromeSoon();
      }}
      onPointerMove={event => {
        if (event.pointerType === 'touch') return;
        showChrome();
        if (!event.target.closest?.('.feed-cinema-top, .feed-cinema-footer, .feed-actions, .feed-cinema-nav, [role="dialog"], .feed-pop')) hideChromeSoon();
      }}
      onPointerLeave={() => hideChromeSoon(600)}
    >
      <div
        className="relative flex-1 h-full min-w-0 overflow-hidden transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(.23,1,.32,1)]"
        id="feed-stage"
        ref={feedStageRef}
        data-clean-screen={cleanScreen ? 'true' : undefined}
        onPointerLeave={event => {
          stopHoldSpeed();
          if (dragSwipeRef.current.active && dragSwipeRef.current.pointerId === event.pointerId) {
            const track = slideTrackRef.current;
            if (track) {
              track.style.transition = 'transform 280ms cubic-bezier(0.32, 0.72, 0, 1)';
              track.style.transform = 'translate3d(0, 0, 0)';
            }
            dragSwipeRef.current.active = false;
            dragSwipeRef.current.moved = false;
          }
        }}
        onPointerMove={event => {
          feedGestureHandlers.onPointerMove?.(event);
          const drag = dragSwipeRef.current;
          if (!drag.active || drag.pointerId !== event.pointerId || theaterMode || anyOverlayOpen) return;
          const dy = event.clientY - drag.startY;
          const dx = event.clientX - drag.startX;
          if (!drag.moved) {
            if (Math.abs(dy) < 10 || Math.abs(dy) < Math.abs(dx)) return;
            drag.moved = true;
            clearTimeout(holdTimerRef.current);
          }
          // 边界阻尼，避免滑出首尾露出空黑边
          const atTop = indexRef.current <= 0 && dy > 0;
          const atBottom = indexRef.current >= items.length - 1 && dy < 0;
          const dampedDy = (atTop || atBottom) ? dy * 0.28 : dy;
          drag.dy = dampedDy;
          const track = slideTrackRef.current;
          if (track) {
            track.style.transition = 'none';
            track.style.transform = `translate3d(0, ${dampedDy}px, 0)`;
          }
        }}
        onPointerDown={event => {
          if (event.target.closest?.('button, input, a, [role="dialog"], [role="slider"], header, footer, .feed-cinema-footer, .feed-cinema-seek-wrap, .feed-cinema-top, .feed-actions')) {
            return;
          }
          feedGestureHandlers.onPointerDown?.(event);
          if (event.button !== 0) return;
          if (!theaterMode && !anyOverlayOpen && items.length > 1) {
            dragSwipeRef.current = {
              active: true,
              pointerId: event.pointerId,
              startY: event.clientY,
              startX: event.clientX,
              dy: 0,
              moved: false,
            };
          }
          holdSpeedTriggeredRef.current = false;
          clearTimeout(holdTimerRef.current);
          holdTimerRef.current = setTimeout(() => {
            const video = videoRef.current;
            if (video && !video.paused) {
              holdSpeedTriggeredRef.current = true;
              setHoldSpeeding(true);
              video.playbackRate = 2.5;
            }
          }, 320);
        }}
        onPointerUp={event => {
          feedGestureHandlers.onPointerUp?.(event);
          stopHoldSpeed();
          const drag = dragSwipeRef.current;
          if (!drag.active || drag.pointerId !== event.pointerId) return;
          drag.active = false;
          const track = slideTrackRef.current;
          const stageH = feedStageRef.current?.clientHeight || 600;
          const threshold = Math.max(72, stageH * 0.14);
          if (drag.moved && Math.abs(drag.dy) >= threshold) {
            const nextIdx = indexRef.current + (drag.dy < 0 ? 1 : -1);
            if (track) {
              track.style.transition = 'none';
              track.style.transform = 'translate3d(0, 0, 0)';
            }
            drag.moved = false;
            drag.dy = 0;
            goTo(nextIdx);
          } else if (track) {
            track.style.transition = 'transform 280ms cubic-bezier(0.32, 0.72, 0, 1)';
            track.style.transform = 'translate3d(0, 0, 0)';
            drag.moved = false;
            drag.dy = 0;
          }
        }}
        onPointerCancel={event => {
          feedGestureHandlers.onPointerCancel?.(event);
          stopHoldSpeed();
          const drag = dragSwipeRef.current;
          if (drag.active && drag.pointerId === event.pointerId) {
            const track = slideTrackRef.current;
            if (track) {
              track.style.transition = 'transform 280ms cubic-bezier(0.32, 0.72, 0, 1)';
              track.style.transform = 'translate3d(0, 0, 0)';
            }
            drag.active = false;
            drag.moved = false;
            drag.dy = 0;
          }
        }}
      >
        {/* 顶部悬浮渐变栏：无边框自然融入画面，沉浸态静止自动渐隐（悬停顶部时不隐藏） */}
        <header
          onPointerEnter={showChrome}
          onPointerMove={showChrome}
          className={`feed-cinema-top ${immersiveView ? 'is-immersive' : 'is-home'} studio-drag-region absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-4 transition-[opacity,transform] duration-200 ease-[cubic-bezier(.22,1,.36,1)] ${chromeHidden ? 'opacity-0 -translate-y-2 pointer-events-none' : 'opacity-100 translate-y-0'}`}>
          {immersiveView ? (
            <div className="feed-cinema-left min-w-0">
              <PlayerHint label={t(theaterMode ? '返回' : '退出全屏')}>
                <button
                  type="button"
                  aria-label={t(theaterMode ? '退出窗口全集' : '退出全屏')}
                  title={t(theaterMode ? '退出窗口全集' : '退出全屏')}
                  onClick={() => (fullscreen ? toggleFullscreen() : exitTheaterMode())}
                  className="feed-cinema-back studio-no-drag"
                >
                  <Msi className="material-symbols-outlined" aria-hidden="true">{fullscreen ? 'fullscreen_exit' : 'arrow_back'}</Msi>
                </button>
              </PlayerHint>
            </div>
          ) : (
            <div className="feed-cinema-brand" aria-label={t('红果短剧')}>
              <svg className="feed-cinema-brand-dots" viewBox="0 0 18 16" fill="none" aria-hidden="true">
                <circle cx="4" cy="3.5" r="2" fill="#d80812" fillOpacity="0.7" />
                <circle cx="4" cy="12.5" r="2" fill="#d80812" fillOpacity="0.7" />
                <circle cx="13" cy="8" r="2.5" fill="#f5323b" />
              </svg>
            </div>
          )}

          {immersiveView ? (
            <div className="feed-cinema-crumb feed-cinema-crumb-center studio-no-drag">
              <strong ref={crumbTitleRef} title={current?.series_title || ''}>{current?.series_title || t('正在播放')}</strong>
              <span className="feed-cinema-sep-dot" aria-hidden="true" />
              <span className="feed-cinema-ep">
                {t('第 {0} 集', [String(headerEpisode?.vid_index || 1)])}
              </span>
            </div>
          ) : (
            <nav ref={tabNavRef} aria-label={t('推荐分类')} className="feed-tab-line feed-cinema-tabs studio-no-drag" onKeyDown={tabKeyboard}>
              {feedTabs.map(entry => (
                <button key={entry.id} type="button"
                  ref={el => { tabBtnRefs.current[entry.id] = el; }}
                  aria-current={tab === entry.id ? 'true' : undefined}
                  className="channel-tab cursor-pointer"
                  style={{ position: 'relative' }}
                  onClick={() => setTab(entry.id)}>
                  {t(entry.label)}
                  {tab === entry.id && (
                    <m.span
                      layoutId="feed-channel-gold-line"
                      className="feed-tab-indicator-bar"
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: '50%',
                        marginLeft: -9,
                        width: 18,
                        bottom: 0,
                        height: 2,
                        borderRadius: 999,
                        background: '#f5323b',
                        boxShadow: 'none',
                      }}
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    />
                  )}
                </button>
              ))}
            </nav>
          )}

          <div className="feed-cinema-actions shrink-0 studio-no-drag">
            {!immersiveView && (
              <PinWindowButton
                alwaysOnTop={alwaysOnTop}
                disabled={pinPending}
                onToggle={toggleAlwaysOnTop}
                className="feed-cinema-icon"
              />
            )}
            {!immersiveView && onOpenSearch && (
              <button type="button" aria-label={t('全局搜索 (Ctrl+K)')} title={t('全局搜索 (Ctrl+K)')}
                className="feed-cinema-icon"
                onClick={() => onOpenSearch()}>
                <Msi className="material-symbols-outlined" aria-hidden="true">search</Msi>
              </button>
            )}
            {!immersiveView && (
              <button type="button" aria-label={t('刷新推荐')} title={t('刷新推荐')}
                className="feed-cinema-icon"
                onClick={() => loadTab(tab, { force: true })}>
                <Msi className={`material-symbols-outlined${loading ? ' animate-spin' : ''}`} aria-hidden="true">refresh</Msi>
              </button>
            )}
            {!immersiveView && <span className="feed-cinema-divider" aria-hidden="true" />}
            {immersiveView && (
              <PlayerHint label={t('快捷播放设置')}>
                <button
                  ref={quickBtnRef}
                  type="button"
                  aria-label={t('快捷播放设置')}
                  aria-haspopup="dialog"
                  aria-expanded={quickSettingsOpen}
                  className={`feed-cinema-icon${quickSettingsOpen ? ' is-on' : ''}`}
                  onClick={() => {
                    setQuickSettingsOpen(v => !v);
                    setQualityOpen(false);
                    setRateOpen(false);
                    setDanmakuSettingsOpen(false);
                    setSkipOpen(false);
                    setMoreOpen(false);
                  }}
                >
                  <Msi className="material-symbols-outlined" aria-hidden="true">tune</Msi>
                </button>
              </PlayerHint>
            )}
            {immersiveView && (
              <DropdownMenu.Root open={moreOpen} onOpenChange={setMoreOpen}>
                <DropdownMenu.Trigger asChild>
                  <button type="button" aria-label={t('更多功能')} title={t('更多功能')}
                    className={`feed-cinema-icon${moreOpen ? ' is-on' : ''}`}>
                    <Msi className="material-symbols-outlined" aria-hidden="true">more_horiz</Msi>
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="feed-cinema-menu" side="bottom" align="end" sideOffset={10} aria-label={t('更多功能')}>
                    <div className="feed-cinema-menu-group">
                      <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={() => onNavigate?.('detail', { seriesId: currentId, title: current?.series_title || '', cover: current?.cover || '' })}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">info</Msi>
                          <span>{t('剧集详情')}</span>
                        </span>
                        <Msi className="material-symbols-outlined feed-cinema-menu-arrow" aria-hidden="true">chevron_right</Msi>
                      </DropdownMenu.Item>
                      {onStealthMode && (
                        <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={() => onStealthMode()}>
                          <span className="feed-cinema-menu-left">
                            <Msi className="material-symbols-outlined" aria-hidden="true">picture_in_picture_alt</Msi>
                            <span>{t('小窗模式')}</span>
                          </span>
                        </DropdownMenu.Item>
                      )}
                      <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={() => onNavigate?.('settings')}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">settings</Msi>
                          <span>{t('播放设置')}</span>
                        </span>
                        <Msi className="material-symbols-outlined feed-cinema-menu-arrow" aria-hidden="true">chevron_right</Msi>
                      </DropdownMenu.Item>
                    </div>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
          </div>
        </header>

        {/* 左栏仅在推荐流首页展示；进入播放页（窗口全集 / 全屏）后不再渲染 */}
        {!immersiveView && (
          <aside aria-label={t('主导航')} className="feed-cinema-nav studio-no-drag">
            <div className="feed-cinema-nav-group">
              <span className="feed-cinema-nav-label">{t('发现')}</span>
              <button type="button" className="feed-cinema-nav-item is-active" aria-current="page" aria-label={t('推荐')} title={t('推荐')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">explore</Msi>
                <span className="feed-cinema-nav-text">{t('推荐')}</span>
              </button>
              <button type="button" className="feed-cinema-nav-item" aria-label={t('漫游')} title={t('漫游')} onClick={() => onNavigate?.('gravity')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">casino</Msi>
                <span className="feed-cinema-nav-text">{t('漫游')}</span>
              </button>
              <button type="button" className="feed-cinema-nav-item" aria-label={t('片库')} title={t('片库')} onClick={() => onNavigate?.('browse')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">movie_filter</Msi>
                <span className="feed-cinema-nav-text">{t('片库')}</span>
              </button>
              <button type="button" className="feed-cinema-nav-item" aria-label={t('榜单')} title={t('榜单')} onClick={() => onNavigate?.('rankings')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">leaderboard</Msi>
                <span className="feed-cinema-nav-text">{t('榜单')}</span>
              </button>
              <button type="button" className="feed-cinema-nav-item" aria-label={t('新剧')} title={t('新剧')} onClick={() => onNavigate?.('calendar', { followTab: 'new' })}>
                <Msi className="material-symbols-outlined" aria-hidden="true">new_releases</Msi>
                <span className="feed-cinema-nav-text">{t('新剧')}</span>
              </button>
            </div>
            <span className="feed-cinema-nav-divider" aria-hidden="true" />
            <div className="feed-cinema-nav-group">
              <span className="feed-cinema-nav-label">{t('我的')}</span>
              <button type="button" className="feed-cinema-nav-item" aria-label={t('追剧')} title={t('追剧')} onClick={() => onNavigate?.('history', { followTab: 'following' })}>
                <Msi className="material-symbols-outlined" aria-hidden="true">bookmark</Msi>
                <span className="feed-cinema-nav-text">{t('追剧')}</span>
              </button>
            </div>
            <div className="feed-cinema-nav-group feed-cinema-nav-foot">
              <button type="button" className="feed-cinema-nav-item" aria-label={t('账号')} title={t('账号')} onClick={() => onNavigate?.('account')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">person</Msi>
                <span className="feed-cinema-nav-text">{t('账号')}</span>
              </button>
              <button type="button" className="feed-cinema-nav-item" aria-label={t('设置')} title={t('设置')} onClick={() => onNavigate?.('settings')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">settings</Msi>
                <span className="feed-cinema-nav-text">{t('设置')}</span>
              </button>
            </div>
          </aside>
        )}

        {/* 满屏无边框视频舞台 */}
        <div className="feed-media bg-[#0b0b0d]">
          {showAmbientBackdrop && <FeedAmbientBackdrop cover={currentCover} />}
          {/* 真·同轨滑切容器：3 槽封面与双 <video> 乒乓池共用同一 translate3d 合成层，拖拽与滚轮切条时视频帧与封面 100% 同帧位移 */}
          <div ref={!theaterMode ? slideTrackRef : undefined} className={!theaterMode ? 'feed-slide-track' : 'contents'}>
            {!theaterMode ? (
              <>
                <div
                  className="feed-slide-slot is-prev"
                  style={prevCover ? { '--slot-cover': `url("${prevCover}")` } : undefined}
                  aria-hidden="true"
                />
                <div
                  className={`feed-slide-slot is-curr${activeState.status === 'ready' ? ' is-video-ready' : ''}`}
                  style={currentCover ? { '--slot-cover': `url("${currentCover}")` } : undefined}
                  aria-hidden="true"
                />
                <div
                  className="feed-slide-slot is-next"
                  style={nextCover ? { '--slot-cover': `url("${nextCover}")` } : undefined}
                  aria-hidden="true"
                />
              </>
            ) : (
              currentCover && activeState.status === 'error' && (
                <div
                  className="feed-poster"
                  style={{ backgroundImage: `url("${currentCover}")` }}
                  aria-hidden="true"
                />
              )
            )}
            {softwareSrc ? (
              <Suspense fallback={null}>
                <SoftwareVideo videoRef={videoRef} src={softwareSrc} extension={streamExtension || 'mp4'} {...videoSharedProps} />
              </Suspense>
            ) : (
              <>
                <video
                  ref={el => {
                    slot0Ref.current = el;
                    if (activeSlotRef.current === 0) videoRef.current = el;
                    else preloadVideoRef.current = el;
                  }}
                  {...(activeSlot === 0
                    ? videoSharedProps
                    : {
                        crossOrigin: 'anonymous',
                        muted: true,
                        playsInline: true,
                        preload: 'auto',
                        'aria-hidden': true,
                        className: 'feed-video opacity-0 pointer-events-none',
                        style: { objectFit: effectiveFit, zIndex: 0 },
                      })}
                />
                <video
                  ref={el => {
                    slot1Ref.current = el;
                    if (activeSlotRef.current === 1) videoRef.current = el;
                    else preloadVideoRef.current = el;
                  }}
                  {...(activeSlot === 1
                    ? videoSharedProps
                    : {
                        crossOrigin: 'anonymous',
                        muted: true,
                        playsInline: true,
                        preload: 'auto',
                        'aria-hidden': true,
                        className: 'feed-video opacity-0 pointer-events-none',
                        style: { objectFit: effectiveFit, zIndex: 0 },
                      })}
                />
              </>
            )}
            <canvas
              ref={holdCanvasRef}
              className={`feed-hold-frame${videoEnhance ? ' is-enhanced' : ''}${theaterMode && slideAnim.dir === 1 ? ' is-hold-out-up' : ''}${theaterMode && slideAnim.dir === -1 ? ' is-hold-out-down' : ''}`}
              aria-hidden="true"
            />
          </div>
          <div className="feed-side-scrim" aria-hidden="true" />
          <div className="feed-cinema-edge-scrim" aria-hidden="true" />
          {activeState.status === 'ready' && !playing && !loading && !anyOverlayOpen && (
            <div className="feed-cinema-paused">
              <button
                type="button"
                className="feed-cinema-paused-play"
                aria-label={t('继续播放')}
                title={t('继续播放')}
                onClick={togglePlay}
              >
                <Msi className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1, 'wght' 400" }} aria-hidden="true">play_arrow</Msi>
              </button>
            </div>
          )}
          {videoFrame && <div className="feed-cinema-frame" style={videoFrame} aria-hidden="true" />}
          {buffering && activeState.status === 'ready' && (
            <div className="feed-cinema-buffering" role="status" aria-label={t('缓冲中')}>
              <i aria-hidden="true" />
            </div>
          )}
          <div className="feed-copy-scrim" aria-hidden="true" />
          <VideoEnhancement
            videoRef={videoRef}
            source={activeState.status === 'ready' ? `${currentId}:${episode?.vid || ''}` : ''}
            available={active && activeState.status === 'ready'}
            fit={fit}
            enhancement={feedEnhancement}
          />
          <div className="feed-danmaku" aria-hidden="true">
            {danmakuSource === 'official'
              ? <OfficialDanmaku videoRef={videoRef} source={`official:${currentId}:${episode?.vid || ''}`} available={Boolean(episode?.vid)} danmaku={danmaku} />
              : <CommentDanmaku videoRef={videoRef} source={`comments:${currentId}:${episode?.vid || ''}`} available={Boolean(episode?.vid)} danmaku={danmaku} />}
            <SubtitleOverlay cues={extSubtitle.cues} videoRef={videoRef} bottomOffset={chromeHidden ? 32 : 96} />
            <input
              ref={extSubtitle.inputRef}
              type="file"
              accept=".srt,.vtt"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const res = await extSubtitle.loadFile(file);
                showNotice(res.ok ? `已加载字幕：${res.name}` : (res.error || '加载字幕失败'));
              }}
            />
          </div>
        </div>

        {/* 竖向切换用的滚动容器：只负责过渡与定位，不拦截指针。 */}
        <div className="feed-scroll" ref={scrollRef} onScroll={handleScroll} style={{ pointerEvents: 'none' }}>
          {items.map((item, itemIndex) => (
            <section
              className={`feed-slide${itemIndex === index ? ' is-active' : ''}`}
              key={`${item.source}:${item.series_id}`}
              aria-hidden={itemIndex !== index}
              style={{ pointerEvents: 'none' }}
            />
          ))}
        </div>

        {/* 左下剧集信息：推荐流刷剧态不提供选集，点击「观看完整剧情」进入窗口全集沉浸观看 */}
        {!immersiveView && (
          <FeedInfoOverlay
            copyTitleText={copyTitleText}
            loading={loading}
            episodeVidIndex={episode?.vid_index}
            seriesTitle={current?.series_title}
            currentId={currentId}
            cover={current?.cover}
            tags={tags}
            introText={introText}
            introExpanded={introExpanded}
            total={total}
            copyTitleRef={copyTitleRef}
            onToggleIntro={() => setIntroExpanded(v => !v)}
            onOpenDetail={payload => onNavigate?.('detail', payload)}
            onEnterTheater={() => { setCommentsOpen(false); setEpisodesOpen(false); enterTheaterMode(); }}
          />
        )}

        {/* 右侧互动栏：推荐流与全集播放态统一保留在右侧（仅在展开右侧抽屉或空闲渐隐时收起） */}
        {!episodesOpen && !commentsOpen && (
          <FeedActionRail
            chromeHidden={chromeHidden}
            likedNow={likedNow}
            likeBurst={likeBurst}
            likeCount={likeCount}
            commentsOpen={commentsOpen}
            railCommentCount={railCommentCount}
            favorite={favorite}
            favoriteCount={favoriteCount}
            favoriteBusy={cloudFav.busy}
            publicInfoReady={Boolean(publicInfo)}
            currentId={currentId}
            onToggleLike={toggleLike}
            onOpenComments={openComments}
            onToggleFavorite={toggleFavorite}
            onCopyShareLink={copyShareLink}
          />
        )}

        {/* 沉浸态隐藏底栏时的极细底部进度提示 */}
        {chromeHidden && duration > 0 && (
          <HiddenProgressBar timeStore={timeStore} duration={duration} />
        )}

        {/* 右下预览控制簇：弹幕开关 · 音量 · 全屏 · 锁剧 · 上下滑 */}
        {!immersiveView && (
          <aside aria-label={t('预览控制')} className="feed-cinema-bottom-cluster absolute right-7 bottom-7 z-30 flex items-center gap-2.5">
            {danmaku && (
              <PlayerHint label={t(danmaku.enabled ? '关闭弹幕' : '开启弹幕')}>
                <button type="button" role="switch" aria-checked={Boolean(danmaku.enabled)}
                  aria-label={t(danmaku.enabled ? '关闭弹幕' : '开启弹幕')} title={t('弹幕开关')}
                  className={`feed-cinema-danmaku-toggle${danmaku.enabled ? ' is-on' : ''}`}
                  onClick={() => { if (danmaku.toggle) danmaku.toggle(); else danmaku.setEnabled?.(!danmaku.enabled); }}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">subtitles</Msi>
                </button>
              </PlayerHint>
            )}
            <div className="feed-cinema-cluster-volume" ref={clusterVolumeRef}>
              <PlayerHint label={t(muted ? '取消静音' : '静音')}>
              <button type="button" className="feed-cinema-cluster-icon" aria-label={t(muted ? '取消静音' : '静音')} onClick={toggleMuted}>
                <Msi className="material-symbols-outlined" aria-hidden="true">{volumeIcon(volume, muted)}</Msi>
              </button>
              </PlayerHint>
              <input
                type="range" min="0" max="100" step="1"
                className="feed-cinema-cluster-volume-slider"
                aria-label={t('音量')}
                aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
                title={`${t('音量')} ${Math.round((muted ? 0 : volume) * 100)}%`}
                value={Math.round((muted ? 0 : volume) * 100)}
                style={{ '--feed-volume': `${Math.round((muted ? 0 : volume) * 100)}%` }}
                onChange={event => {
                  const pct = Math.round(Number(event.target.value) || 0);
                  changeVolume(pct);
                  showHud(volumeIcon(pct / 100, pct === 0), pct === 0 ? t('已静音') : `${pct}%`);
                }}
              />
            </div>
            <PlayerHint label={t(fullscreen ? '退出全屏' : '全屏')}>
            <button type="button" className="feed-cinema-cluster-icon" aria-label={t(fullscreen ? '退出全屏' : '全屏')} onClick={toggleFullscreen}>
              <Msi className="material-symbols-outlined" aria-hidden="true">{fullscreen ? 'fullscreen_exit' : 'fullscreen'}</Msi>
            </button>
            </PlayerHint>
            <PlayerHint label={t(episodeLock ? '解锁：恢复切换短剧' : '锁定本剧：切换上下集')}>
              <button
                type="button"
                className={`feed-cinema-cluster-icon${episodeLock ? ' is-lock-active' : ''}`}
                aria-pressed={episodeLock}
                aria-label={t(episodeLock ? '解锁本剧' : '锁定本剧')}
                onClick={toggleEpisodeLock}
                style={episodeLock ? { color: 'var(--cinema-accent-text)', width: 'auto', paddingInline: 10, gap: 4, borderRadius: 999, background: 'var(--cinema-accent-soft)', border: '1px solid rgba(245, 50, 59, .42)', fontSize: 12, fontWeight: 500 } : undefined}
              >
                <Msi className="material-symbols-outlined" aria-hidden="true">{episodeLock ? 'lock' : 'lock_open'}</Msi>
                {episodeLock && <span className="whitespace-nowrap">{t('已锁本剧')}</span>}
              </button>
            </PlayerHint>
            <div className="feed-cinema-step-group">
              <PlayerHint label={t('上一条推荐')}>
              <button type="button" className="feed-cinema-cluster-icon" aria-label={t('上一条推荐')} onClick={() => goTo(Math.max(0, index - 1))}>
                <Msi className="material-symbols-outlined" aria-hidden="true">keyboard_arrow_up</Msi>
              </button>
              </PlayerHint>
              <PlayerHint label={t('下一条推荐')}>
              <button type="button" className="feed-cinema-cluster-icon" aria-label={t('下一条推荐')} onClick={() => goTo(index + 1)}>
                <Msi className="material-symbols-outlined" aria-hidden="true">keyboard_arrow_down</Msi>
              </button>
              </PlayerHint>
              <span className="feed-cinema-step-label">{t('上下滑')}</span>
            </div>
          </aside>
        )}

        {/* 底部悬浮渐变播控台：无边框自然融入画面，悬停底栏时不自动隐藏 */}
        <footer
          aria-label={t('播控栏')}
          onPointerEnter={showChrome}
          onPointerMove={showChrome}
          onPointerLeave={() => hideChromeSoon(700)}
          className={`feed-footer feed-cinema-footer${immersiveView ? ' is-immersive' : ''} absolute inset-x-0 bottom-0 z-20 flex flex-col${immersiveView ? '' : ' gap-3'} transition-[opacity,transform] duration-200 ease-[cubic-bezier(.22,1,.36,1)] ${chromeHidden ? 'opacity-0 translate-y-3 pointer-events-none' : 'opacity-100 translate-y-0'}`}>
          {(qualityOpen || rateOpen || moreOpen || danmakuSettingsOpen || skipOpen || quickSettingsOpen) && (
            <div className="fixed inset-0 z-30" aria-hidden="true"
              onPointerDown={() => { setQualityOpen(false); setRateOpen(false); setMoreOpen(false); setDanmakuSettingsOpen(false); setSkipOpen(false); setQuickSettingsOpen(false); }} />
          )}
          <FeedSeekBar
            immersiveView={immersiveView}
            duration={duration}
            timeStore={timeStore}
            seekingRef={seekingRef}
            videoRef={videoRef}
            commitSeek={commitSeek}
            seekByDelta={seekByDelta}
          />

          {immersiveView && (
          <div className="feed-cinema-row is-immersive">
            <div className="feed-cinema-left-cluster">
              <div className="feed-cinema-transport">
                {theaterMode && (
                  <button type="button" aria-label={t('上一集')}
                    title={prevEpisode ? t(`上一集：第 ${String(prevEpisode.vid_index).padStart(2, '0')} 集`) : t('已是第一集')}
                    disabled={!prevEpisode}
                    className="feed-cinema-skip"
                    onClick={playPrevEpisode}>
                    <Msi className="material-symbols-outlined" aria-hidden="true">skip_previous</Msi>
                  </button>
                )}
                <button type="button" aria-label={t(playing ? '暂停' : '播放')}
                  className="feed-cinema-play"
                  onClick={togglePlay}>
                  <Msi key={playing ? 'pause' : 'play'} className="feed-play-glyph material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1, 'wght' 400, 'GRAD' 0" }} aria-hidden="true">{playing ? 'pause' : 'play_arrow'}</Msi>
                </button>
                {theaterMode && (
                  <button type="button" aria-label={t('下一集')}
                    title={nextEpisode ? t(`下一集：第 ${String(nextEpisode.vid_index).padStart(2, '0')} 集`) : t('已是最后一集')}
                    disabled={!nextEpisode}
                    className="feed-cinema-skip"
                    onClick={playNextEpisode}>
                    <Msi className="material-symbols-outlined" aria-hidden="true">skip_next</Msi>
                  </button>
                )}
              </div>

              <div className="feed-cinema-time" aria-label={t('播放进度')}>
                <LiveTimeText timeStore={timeStore} />
                <span className="feed-cinema-sep">/</span>
                <span>{formatTime(duration)}</span>
              </div>

              <div className="feed-cinema-divider" aria-hidden="true" />

              <PlayerHint label={t(danmaku?.enabled ? '关闭弹幕' : '开启弹幕')}>
                <button type="button" role="switch" aria-checked={Boolean(danmaku?.enabled)}
                  aria-label={t(danmaku?.enabled ? '关闭弹幕' : '开启弹幕')} title={t('弹幕开关')}
                  className={`feed-cinema-danmaku-toggle${danmaku?.enabled ? ' is-on' : ''}`}
                  onClick={() => { if (danmaku?.toggle) danmaku.toggle(); else danmaku?.setEnabled?.(!danmaku?.enabled); }}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">subtitles</Msi>
                </button>
              </PlayerHint>
              <div className="relative feed-danmaku-settings">
                <PlayerHint label={t('弹幕设置')}>
                <button type="button" aria-label={t('弹幕设置')} aria-haspopup="dialog" aria-expanded={danmakuSettingsOpen}
                  className="feed-cinema-icon" onClick={() => { setDanmakuSettingsOpen(open => !open); setQualityOpen(false); setRateOpen(false); }}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">settings</Msi>
                </button>
                </PlayerHint>
                {danmakuSettingsOpen && (
                  <span className="feed-cinema-panel-anchor" aria-hidden="true" />
                )}
              </div>
            </div>

            <div className="feed-cinema-tools">
              {theaterMode && (
                <PlayerHint label={t('选集')}>
                  <button type="button" className={`feed-cinema-icon feed-cinema-episodes-toggle${episodesOpen ? ' is-active' : ''}`} aria-label={t('选集')} title={t('选集')} aria-expanded={episodesOpen}
                    onClick={() => { setCommentsOpen(false); setEpisodesOpen(v => !v); setQualityOpen(false); setRateOpen(false); setDanmakuSettingsOpen(false); }}>
                    <Msi className="material-symbols-outlined" aria-hidden="true">video_library</Msi>
                  </button>
                </PlayerHint>
              )}
              <button type="button" title={t('清晰度')} aria-expanded={qualityOpen}
                className={`feed-cinema-text feed-cinema-quality${qualityOpen ? ' is-active' : ''}`}
                onClick={() => { setQualityOpen(v => !v); setRateOpen(false); }}>
                {t(qualityLabel)}
              </button>
              <button type="button" title={t('播放速度')} aria-expanded={rateOpen}
                className={`feed-cinema-text feed-cinema-rate${rateOpen ? ' is-active' : ''}`}
                onClick={() => { setRateOpen(v => !v); setQualityOpen(false); }}>
                {formatRateLabel(rate).replace('x', '×')}
              </button>
              <PlayerHint label={t(autoNext ? '自动连播：已开启' : '自动连播：已关闭')}>
                <button type="button" role="switch" aria-checked={autoNext} aria-label={t('自动连播')} title={t('自动连播')}
                  className={`feed-cinema-autonext-btn${autoNext ? ' is-on' : ''}`}
                  onClick={() => toggleAutoNext()}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">repeat</Msi>
                </button>
              </PlayerHint>
              <div className="feed-cinema-divider" aria-hidden="true" />
              <div className="feed-cinema-volume group/vol">
                <PlayerHint label={t(muted ? '取消静音' : '静音')}>
                <button type="button" aria-label={t(muted ? '取消静音' : '静音')}
                  className="feed-cinema-icon"
                  onClick={toggleMuted}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">{volumeIcon(volume, muted)}</Msi>
                </button>
                </PlayerHint>
                <input
                  type="range" min="0" max="100" step="1"
                  aria-label={t('音量')} aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
                  title={`${t('音量')} ${Math.round((muted ? 0 : volume) * 100)}%`}
                  value={Math.round((muted ? 0 : volume) * 100)}
                  className="feed-cinema-volume-slider"
                  style={{ background: `linear-gradient(to right, #d80812 0%, #f5323b ${Math.round((muted ? 0 : volume) * 100)}%, rgba(255,255,255,.20) ${Math.round((muted ? 0 : volume) * 100)}%)` }}
                  onChange={event => {
                    const pct = Math.round(Number(event.target.value) || 0);
                    changeVolume(pct);
                    showHud(volumeIcon(pct / 100, pct === 0), pct === 0 ? t('已静音') : `${pct}%`);
                  }}
                />
              </div>
              <PlayerHint label={t(cleanScreen ? '退出清屏' : '清屏')} shortcut="C">
              <button type="button" aria-label={t(cleanScreen ? '退出清屏' : '清屏')}
                aria-pressed={cleanScreen}
                className={`feed-cinema-icon feed-cinema-cleanscreen${cleanScreen ? ' is-on' : ''}`}
                onClick={() => setCleanScreen(v => !v)}>
                <Msi className="material-symbols-outlined" aria-hidden="true">{cleanScreen ? 'visibility' : 'visibility_off'}</Msi>
              </button>
              </PlayerHint>
              <PlayerHint label={t('画中画')} shortcut={PIP_SHORTCUT_LABEL(navigator.platform)}>
              <button type="button" aria-label={t('画中画')}
                className="feed-cinema-icon feed-cinema-pip"
                onClick={togglePictureInPicture}>
                <Msi className="material-symbols-outlined" aria-hidden="true">picture_in_picture_alt</Msi>
              </button>
              </PlayerHint>
              <PlayerHint label={t(fullscreen ? '退出全屏' : '全屏')}>
              <button type="button" aria-label={t(fullscreen ? '退出全屏' : '全屏')}
                className="feed-cinema-icon feed-cinema-fullscreen"
                onClick={toggleFullscreen}>
                <Msi className="material-symbols-outlined" aria-hidden="true">{fullscreen ? 'fullscreen_exit' : 'fullscreen'}</Msi>
              </button>
              </PlayerHint>
            </div>
          </div>
          )}

          {immersiveView && (
            <FeedFilmstrip
              episodesList={episodesList}
              currentId={currentId}
              currentVid={episode?.vid}
              watchedVids={watchedVids}
              onSelectVid={vid => setSelectedVid(vid)}
            />
          )}
        </footer>

        {cleanScreen && (
          <button
            type="button"
            className="feed-cleanscreen-exit"
            onClick={() => setCleanScreen(false)}
            aria-label={t('退出清屏')}
            title={t('退出清屏 (C / Esc)')}
          >
            {t('退出清屏')} · C
          </button>
        )}

        <div className="feed-cinema-min-window" role="status">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <span style={{ fontFamily: '"Noto Serif SC", serif', fontSize: 20, color: '#f5323b' }}>{t('红果短剧')}</span>
            <p style={{ fontSize: 14, color: '#b8afa0', margin: 0 }}>{t('请放大窗口以获得最佳观看体验（建议 ≥ 960×540）')}</p>
          </div>
        </div>

        <PlayerStatsOverlay
          open={statsOpen}
          onClose={() => setStatsOpen(false)}
          videoRef={videoRef}
          stats={{ ...streamMeta, software: Boolean(softwareSrc) }}
          fps={liveFps}
          loudness={loudness}
        />

        {(holdSpeeding || hud) && (
          <div
            className={`feed-cinema-hud pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9999px] bg-[#121215]/95 border border-white/15 text-xs font-medium text-[#f5f5f7] shadow-xl${notice?.text ? ' is-toast-open' : ''}`}
            role="status"
          >
            <Msi className="material-symbols-outlined text-[15px] text-white/90">{holdSpeeding ? 'fast_forward' : hud.icon}</Msi>
            <span className="tabular-nums">{holdSpeeding ? t('2.5x 快进中') : hud.text}</span>
          </div>
        )}

        {/* 抖音式极简底部 2px 金色呼吸流光加载条（替代 180ms 居中转圈大遮罩） */}
        {showBottomLoader && (
          <div className="feed-bottom-loader pointer-events-none" role="status" aria-label={t('正在准备片源')}>
            <i aria-hidden="true" />
          </div>
        )}

        <FeedStatusOverlay
          showPreparing={showPreparing}
          loading={loading}
          itemsLength={items.length}
          preparePhase={preparePhase}
          tabLabelText={feedTabs.find(entry => entry.id === tab)?.label || tabLabel(tab)}
          activeStatus={activeState.status}
          activeError={activeState.error}
          listError={error}
          errorAction={errorAction}
          onRetry={retry}
          onOpenInLibrary={openInLibrary}
          onErrorNext={() => {
            if (errorAction.kind === 'next-episode') {
              if (errorAction.targetVid) setSelectedVid(errorAction.targetVid);
            } else {
              goTo(index + 1);
            }
          }}
          onReloadTab={() => loadTab(tab, { force: true })}
          onNavigateBrowse={() => onNavigate?.('browse')}
        />
      </div>

      {/* IINA 式播放快捷设置浮层 */}
      {quickPresence.mounted && (
        <div className="feed-presence-layer" data-state={quickPresence.state}>
          <FeedQuickSettingsPanel
            quality={quality}
            qualityLabel={qualityLabel}
            qualityMenu={QUALITY_MENU}
            onSelectQuality={changeQuality}
            rate={rate}
            formatRateLabel={formatRateLabel}
            onSelectRate={changeRate}
            autoNext={autoNext}
            onToggleAutoNext={toggleAutoNext}
            loudnessEnabled={loudness.enabled}
            onToggleLoudness={() => loudness.toggle()}
            videoEnhance={videoEnhance}
            onToggleEnhance={() => {
              const next = !videoEnhance;
              setVideoEnhance(next);
              writeStringPreference('hongguo:feed-enhance:v1', next ? '1' : '0');
            }}
            danmakuEnabled={Boolean(danmaku?.enabled)}
            onToggleDanmaku={() => { if (danmaku?.toggle) danmaku.toggle(); else danmaku?.setEnabled?.(!danmaku?.enabled); }}
            statsOpen={statsOpen}
            onToggleStats={() => setStatsOpen(v => !v)}
            hasSubtitle={extSubtitle.hasSubtitle}
            subtitleEnabled={extSubtitle.enabled}
            onToggleSubtitle={extSubtitle.toggle}
            onOpenSkip={openSkipSettings}
            onOpenDanmakuSettings={() => setDanmakuSettingsOpen(true)}
            onClose={() => setQuickSettingsOpen(false)}
            returnFocusRef={quickBtnRef}
          />
        </div>
      )}

      {/* 画质浮层 */}
      {qualityPresence.mounted && (
        <div className="feed-presence-layer" data-state={qualityPresence.state}>
          <FeedQualityPanel
            quality={quality}
            qualityLabel={qualityLabel}
            qualityMenu={QUALITY_MENU}
            qualityDesc={QUALITY_DESC}
            onSelectQuality={changeQuality}
            onClose={() => setQualityOpen(false)}
          />
        </div>
      )}

      {/* 片头片尾跳过 */}
      {skipPresence.mounted && (
        <div className="feed-presence-layer" data-state={skipPresence.state}>
          <FeedSkipPanel
            seriesTitle={current?.series_title || ''}
            skipDraft={skipDraft}
            setSkipDraft={setSkipDraft}
            onSave={saveSkipSettings}
            onClose={() => setSkipOpen(false)}
          />
        </div>
      )}

      {/* 倍速浮层 */}
      {ratePresence.mounted && (
        <div className="feed-presence-layer" data-state={ratePresence.state}>
          <FeedSpeedPanel
            rate={rate}
            formatRateLabel={formatRateLabel}
            onSelectRate={changeRate}
            onClose={() => setRateOpen(false)}
          />
        </div>
      )}

      {/* 弹幕设置浮层 */}
      {danmakuPresence.mounted && (
        <div className="feed-presence-layer" data-state={danmakuPresence.state}>
          <FeedDanmakuPanel
            settingsDanmaku={settingsDanmaku}
            dmText={dmText}
            setDmText={setDmText}
            dmSending={dmSending}
            onSend={sendDanmaku}
            onClose={() => setDanmakuSettingsOpen(false)}
          />
        </div>
      )}

      {dockPresence.mounted && (
      <div
        className={`feed-cinema-dock-float${lastDockKindRef.current === 'episodes' ? ' is-episodes' : ' is-comments'}`}
        data-state={dockPresence.state}
      >
      <TheaterDock open={dockPresence.mounted} label={t('选集与评论侧栏')} className="player-cinema-dock">

        {lastDockKindRef.current === 'episodes' ? (
          <FeedEpisodeDock
            currentId={currentId}
            current={current}
            episode={episode}
            episodesList={episodesList}
            activeEpisodes={activeEpisodes}
            watchedVids={watchedVids}
            epSortDesc={epSortDesc}
            setEpSortDesc={setEpSortDesc}
            onClose={() => setEpisodesOpen(false)}
            seasons={seasons}
            rawSeasons={rawSeasons}
            seasonTab={seasonTab}
            setSeasonTab={setSeasonTab}
            isOtherSeason={isOtherSeason}
            currentSeasonShort={currentSeasonShort}
            seasonLoading={seasonLoading}
            epRangesCount={epRangesCount}
            epDockRange={epDockRange}
            setEpDockRange={setEpDockRange}
            epRangesRef={epRangesRef}
            epJump={epJump}
            setEpJump={setEpJump}
            epJumpError={epJumpError}
            setEpJumpError={setEpJumpError}
            submitEpJump={submitEpJump}
            formatCount={formatCount}
            onSelectEpisode={(ep) => setSelectedVid(String(ep.vid))}
            onSelectOtherSeasonEpisode={(ep) => {
              // 其他季直接进播放页播这一集，不再跳详情页
              setEpisodesOpen(false);
              setCommentsOpen(false);
              setSeasonEpisodes([]);
              onNavigate?.('player', { seriesId: seasonTab, vidIndex: ep.vid_index, autoplay: true, resume: false, contentType: current?.content_type || '' });
            }}
          />
        ) : (
          <div className="feed-cm-panel">
            <div className="feed-cm-head">
              <div className="feed-cm-head-left">
                <h2 className="feed-cm-title">
                  {commentsTab === 'danmaku'
                    ? `${t('弹幕')} · ${dockDanmakuCount > 0 ? formatCount(dockDanmakuCount) : 0}`
                    : `${t('评论')} · ${commentCount > 0 ? formatCount(commentCount) : 0}`}
                </h2>
                <span className="feed-cm-badge">{t('第 {0} 集', [String(episode?.vid_index || 1)])}</span>
              </div>
              <button type="button" className="feed-cm-close" aria-label={t('关闭评论')} onClick={() => setCommentsOpen(false)}>
                <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
              </button>
            </div>
            <div className="feed-cm-scope" role="tablist" aria-label={t('评论范围')}>
              <button type="button" role="tab" aria-selected={commentsTab === 'episode'}
                className={`feed-cm-scope-btn${commentsTab === 'episode' ? ' is-active' : ''}`}
                onClick={() => setCommentsTab('episode')}>{t('仅看本集')}</button>
              <button type="button" role="tab" aria-selected={commentsTab === 'reviews'}
                className={`feed-cm-scope-btn${commentsTab === 'reviews' ? ' is-active' : ''}`}
                onClick={() => setCommentsTab('reviews')}>{t('全剧')}</button>
              <button type="button" role="tab" aria-selected={commentsTab === 'danmaku'}
                className={`feed-cm-scope-btn${commentsTab === 'danmaku' ? ' is-active' : ''}`}
                onClick={() => setCommentsTab('danmaku')}>{t('弹幕')}</button>
            </div>
            <div className="feed-cm-body">
              <Suspense fallback={null}>
              <FeedComments
                docked
                hideHeader
                hideTabs
                variant="studio"
                open={commentsOpen}
                initialTab={commentsTab}
                onClose={() => setCommentsOpen(false)}
                seriesId={currentId}
                videoId={episode?.vid || headerEpisode?.vid || selectedVid || current?.target_vid || ''}
                episodeIndex={episode?.vid_index || headerEpisode?.vid_index || current?.target_vid_index || 1}
                title={current?.series_title || ''}
                duration={duration}
                currentTime={timeStore.get()}
                danmaku={danmaku}
                onSeek={value => commitSeek(value, { immediate: false, playAfter: true })}
                onNotice={showNotice}
                onCounts={counts => {
                  if (counts.episode != null) setDockCommentCount(counts.episode);
                  if (counts.reviews != null) setDockReviewCount(counts.reviews);
                  if (counts.danmaku != null) setDockDanmakuCount(counts.danmaku);
                }}
              />
              </Suspense>
            </div>
          </div>
        )}
      </TheaterDock>
      </div>
      )}

      <StudioToast
        visible={Boolean(notice)}
        text={notice?.text || ''}
        action={notice?.action ? (
          <button type="button" className="studio-no-drag pointer-events-auto ml-2 text-[11px] font-semibold text-[var(--cinema-accent-text)] hover:text-white"
            onClick={event => { event.stopPropagation(); notice.action.run(); }}>
            {notice.action.label}
          </button>
        ) : null}
      />
    </div>
    </HintProvider>
  );
}

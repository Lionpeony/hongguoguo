import { Msi } from "./msi";
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import CommentDanmaku, { useCommentDanmaku } from './CommentDanmaku';
import { useDanmakuSource, writeDanmakuSource } from './danmakuSource.mjs';
import { normalizeCover } from './coverUrl.mjs';
import PlayerHint, { HintProvider } from './PlayerHint';
import { CONTROLS_IDLE_MS } from './controlsIdle.mjs';
import { writeWatchAnchor } from './watchAnchor.mjs';
import { track } from '../lib/telemetry.mjs';
import { readJsonPreference, readStringPreference, writeJsonPreference, writeStringPreference } from '../lib/preferences.mjs';
import { shouldPersistQualityFallback } from '../playbackQualityPolicy.mjs';
import useFeedPrepare from './feed/useFeedPrepare';
import FeedStatusOverlay from './feed/FeedStatusOverlay';
import { FEED_INACTIVE_RELEASE_MS } from './feed/feedLifecycle.mjs';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import useSeriesSeasons, { extractSeasonNumber } from './useSeriesSeasons';
import { normalizeSeriesSkipSettings, readSeriesSkipSettings, saveSeriesSkipSettings, seriesIntroSeekTime, shouldTriggerSeriesOutro } from './feed/seriesSkip.mjs';
import VideoEnhancement, { useVideoFps } from './VideoEnhancement';
import useAudioLoudness from './useAudioLoudness';
import usePlaybackBuffering from './playback/usePlaybackBuffering';
import { PLAYBACK_BUDGET_MS, resolveEpisodeNavigation, resolveErrorAction } from './playback/playbackStateMachine.mjs';
import { createStallTracker } from './playback/weakNetworkPolicy.mjs';
import useExternalSubtitle from './playback/useExternalSubtitle';
import { normalizePlaybackPrefs } from './playback/playbackPrefs.mjs';
import { isPipShortcut, toggleNativePictureInPicture, PIP_SHORTCUT_LABEL } from './playback/pipShortcut.mjs';
import SubtitleOverlay from './playback/SubtitleOverlay';
import PlayerStatsOverlay from './PlayerStatsOverlay';
import TheaterDock, { StudioWindowControls, StudioToast } from './studio/StudioUi';
import './RecommendFeed.css';
import './feed/feed-ui.css';
import './studio/studio.css';
import './feed-cinema.css';

const PREF_KEY = 'hongguo:playback-preferences';
const SERIES_LOCK_KEY = 'hongguo:immersive-lock-series:v1';
const QUALITY_KEY = 'hongguo:online-quality';
const FIT_KEY = 'hongguo:feed-fit';
const DISMISS_KEY = 'hongguo:recommend-dismissed:v1';
const SEEN_KEY = 'hongguo:recommend-seen:v1';
const EP_CACHE_KEY = 'hongguo:recommend-ep-cache:v1';
const LIKE_KEY = 'hongguo:feed-liked:v1';

// 首页每滑一条都会记 seen / 分集快照，合并到内存后定时落盘，避免逐条同步写 localStorage。
const DEFERRED_WRITE_MS = 1000;
let epCacheMem = null;
let epWriteTimer = null;
let seenIdsCache = null;
let seenWriteTimer = null;

const readEpCache = () => {
  if (!epCacheMem) {
    const saved = readJson(EP_CACHE_KEY, {});
    epCacheMem = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  }
  return epCacheMem;
};
const writeEpCache = (seriesId, ep, contentType = '') => {
  const id = String(seriesId || '').trim();
  if (!id || !ep?.vid || !ep?.vid_index) return;
  try {
    const cache = readEpCache();
    cache[id] = { vid: ep.vid, vid_index: ep.vid_index, content_type: contentType || '', ts: Date.now() };
    const keys = Object.keys(cache);
    if (keys.length > 60) {
      keys.sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0));
      for (const k of keys.slice(0, keys.length - 60)) delete cache[k];
    }
    if (epWriteTimer) return;
    epWriteTimer = setTimeout(() => {
      epWriteTimer = null;
      writeJson(EP_CACHE_KEY, epCacheMem || {});
    }, DEFERRED_WRITE_MS);
  } catch {}
};

const readSeenIds = () => {
  if (!seenIdsCache) {
    const list = readJson(SEEN_KEY, []);
    seenIdsCache = Array.isArray(list) ? list.map(String) : [];
  }
  return seenIdsCache;
};
const recordSeenId = (seriesId) => {
  const id = String(seriesId || '').trim();
  if (!id) return;
  seenIdsCache = [id, ...readSeenIds().filter(item => item !== id)].slice(0, 80);
  if (seenWriteTimer) return;
  seenWriteTimer = setTimeout(() => {
    seenWriteTimer = null;
    writeJson(SEEN_KEY, seenIdsCache || []);
  }, DEFERRED_WRITE_MS);
};

// 取不到流的剧本地拉黑（24h）：冷启动片单与刷新结果都过滤，避免反复首推同一部坏剧。
const BAD_FEED_KEY = 'hongguo:feed-bad:v1';
const BAD_FEED_TTL = 24 * 60 * 60 * 1000;
let badFeedCache = null;
const readBadFeedIds = () => {
  if (badFeedCache) return badFeedCache;
  const map = readJson(BAD_FEED_KEY, {});
  const now = Date.now();
  const set = new Set();
  if (map && typeof map === 'object') {
    for (const [id, ts] of Object.entries(map)) if (now - Number(ts) < BAD_FEED_TTL) set.add(id);
  }
  badFeedCache = set;
  return set;
};
const markBadFeedId = seriesId => {
  const id = String(seriesId || '').trim();
  if (!id) return;
  const set = readBadFeedIds();
  set.add(id);
  const now = Date.now();
  const map = {};
  for (const key of set) map[key] = now;
  writeJson(BAD_FEED_KEY, map);
};
const QUALITY_OPTIONS = [
  { id: 'auto', label: '自动' },
  { id: '1080p', label: '1080P' },
  { id: '720p', label: '720P' },
  { id: '540p', label: '540P' },
  { id: '360p', label: '360P' },
  { id: 'compat', label: '兼容' },
];
const RATE_OPTIONS = Array.from({ length: 11 }, (_, index) => 0.5 + index * 0.25);
const formatRateLabel = value => `${Number(value).toFixed(2).replace(/0$/, '')}x`;
// 音量图标：0 为关闭，低于一半为低音量，其余为正常音量。
const volumeIcon = (value, isMuted) => isMuted || value <= 0 ? 'volume_off' : value < 0.5 ? 'volume_down' : 'volume_up';
const QUALITY_MENU = ['auto', 'compat', '1080p', '720p', '540p', '360p']
  .map(id => QUALITY_OPTIONS.find(option => option.id === id))
  .filter(Boolean);
// 画质浮层的标题与副标题（设计稿）
const QUALITY_DESC = {
  '1080p': ['1080P 臻彩高清', '高码率 · 影院级画质'],
  '720p': ['720P 高清', '均衡清晰 · 流畅播放'],
  '540p': ['540P 标清', '省流 · 稳定播放'],
  '360p': ['360P 流畅', '弱网极速'],
  auto: ['自动', '根据网络智能切换'],
  compat: ['兼容', '弱网兜底'],
};
const FIT_OPTIONS = [
  { id: 'contain', label: '适应' },
  { id: 'cover', label: '填充' },
  { id: 'fill', label: '拉伸' },
];

const readJson = (key, fallback) => readJsonPreference(key, fallback);
const writeJson = (key, value) => writeJsonPreference(key, value);
const readPrefs = () => normalizePlaybackPrefs(readJson(PREF_KEY, {}), { rateMin: 0.5, rateMax: 3 });
const readQuality = () => {
  const value = readStringPreference(QUALITY_KEY, 'auto');
  return QUALITY_OPTIONS.some(option => option.id === value) ? value : 'auto';
};
const readFit = () => {
  const value = readStringPreference(FIT_KEY, 'contain');
  return FIT_OPTIONS.some(option => option.id === value) ? value : 'contain';
};
const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
};
const itemKey = item => String(item?.series_id || '');
// 数据源熔断：命中限流/拒绝后 60s 内不再请求，避免并发扇出继续打
const blockedSources = new Map();
const SOURCE_BLOCK_MS = 60 * 1000;
const playable = episode => episode && !episode.locked && episode.vid
  && Number.isSafeInteger(episode.vid_index) && episode.vid_index > 0;

// 秒开快照：对齐 hongguoTV FeedStartupSnapshot（10 分钟有效期）——
// 有效期内直接作为首屏稳定播放，不再后台静默替换正在播放的首条视频；下滑或过期后才拉取真实接口。
const FEED_CACHE_KEY = 'hongguo:official-feed-cache:v2';
const FEED_CACHE_TTL = 10 * 60 * 1000;
const readFeedCache = () => {
  const raw = readJson(FEED_CACHE_KEY, null);
  if (raw && Array.isArray(raw.items) && raw.items.length && Date.now() - (raw.ts || 0) < FEED_CACHE_TTL) return raw.items;
  return null;
};
const writeFeedCache = (value) => {
  if (Array.isArray(value) && value.length) writeJson(FEED_CACHE_KEY, { ts: Date.now(), items: value });
};

// 按频道磁盘 SWR（参考 MyDouyin）：仅缓存游客结果，24h 内冷启动先出旧卡再后台刷新。
const CHANNEL_CACHE_KEY = 'hongguo:feed-channel-cache:v1';
const CHANNEL_CACHE_TTL = 24 * 60 * 60 * 1000;
const CHANNEL_CACHE_LIMIT = 6;
const CHANNEL_CACHE_SKIP = new Set(['following', 'guess']);
const readChannelCache = tab => {
  const all = readJson(CHANNEL_CACHE_KEY, {});
  const row = all && typeof all === 'object' && !Array.isArray(all) ? all[tab] : null;
  if (!row || !Array.isArray(row.items) || !row.items.length) return null;
  if (Date.now() - (Number(row.ts) || 0) >= CHANNEL_CACHE_TTL) return null;
  return row.items.filter(item => item && item.series_id && item.series_title);
};
const writeChannelCache = (tab, items, personalized) => {
  if (personalized || CHANNEL_CACHE_SKIP.has(tab) || !Array.isArray(items) || !items.length) return;
  const all = readJson(CHANNEL_CACHE_KEY, {});
  const next = all && typeof all === 'object' && !Array.isArray(all) ? { ...all } : {};
  next[tab] = { ts: Date.now(), items: items.slice(0, 30) };
  const keys = Object.keys(next);
  if (keys.length > CHANNEL_CACHE_LIMIT) {
    keys.sort((a, b) => (next[a]?.ts || 0) - (next[b]?.ts || 0));
    for (const key of keys.slice(0, keys.length - CHANNEL_CACHE_LIMIT)) delete next[key];
  }
  writeJson(CHANNEL_CACHE_KEY, next);
};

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

// 切集持帧：把上一集当前画面冻结到画布，新集首帧就绪后再淡出画布露出新画面，
// 避免清空 src 到下一帧之间整屏回到黑底、亮度和画面突兀跳变。
function captureHoldFrame(canvas, video, fitMode) {
  if (!canvas || !video) return false;
  const width = Number(video.videoWidth) || 0;
  const height = Number(video.videoHeight) || 0;
  if (!width || !height || video.readyState < 2) return false;
  const maxSide = 1920;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const pixelWidth = Math.max(1, Math.round(width * scale));
  const pixelHeight = Math.max(1, Math.round(height * scale));
  try {
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(video, 0, 0, pixelWidth, pixelHeight);
    canvas.style.objectFit = fitMode || 'contain';
    return true;
  } catch {
    return false;
  }
}

export default function RecommendFeed({ active = true, theaterMode = false, theaterTarget = null, onTheaterModeChange, onNavigate, onOpenSearch, actionsHidden = false, inactiveReleaseMs = FEED_INACTIVE_RELEASE_MS }) {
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
  const [preparePhase, setPreparePhase] = useState('');
  const isPreparingOrLoading = (loading || activeState.status === 'preparing') && !error;
  useEffect(() => {
    if (!isPreparingOrLoading) {
      setShowPreparing(false);
      return undefined;
    }
    // 首屏无内容加载时立即显示；切集/切滑命中预加载缓存（< 180ms）时不闪烁“正在准备片源”遮罩。
    if (loading && !items.length) {
      setShowPreparing(true);
      return undefined;
    }
    const timer = setTimeout(() => setShowPreparing(true), 180);
    return () => clearTimeout(timer);
  }, [isPreparingOrLoading, loading, items.length]);

  const [detail, setDetail] = useState(null);
  const [episode, setEpisode] = useState(null);
  const episodeRef = useRef(null);
  episodeRef.current = episode;
  const [publicInfo, setPublicInfo] = useState(null);
  const [selectedVid, setSelectedVid] = useState('');
  const [introExpanded, setIntroExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const { buffering, bufferingRef, clearBuffering, scheduleBuffering } = usePlaybackBuffering();
  const stallTrackerRef = useRef(null);
  if (!stallTrackerRef.current) stallTrackerRef.current = createStallTracker();
  const seekChaseRef = useRef({ target: null, at: 0, timer: null });
  useEffect(() => () => {
    clearTimeout(seekChaseRef.current.timer);
  }, []);
  const [dmText, setDmText] = useState('');
  const [dmSending, setDmSending] = useState(false);
  const [epSortDesc, setEpSortDesc] = useState(false);
  const [seasonTab, setSeasonTab] = useState('');
  const [seasonEpisodes, setSeasonEpisodes] = useState([]);
  const [seasonLoading, setSeasonLoading] = useState(false);
  const [time, setTime] = useState(0);
  const seekingRef = useRef(false);
  const [seeking, setSeeking] = useState(false);
  const [duration, setDuration] = useState(0);
  const commitSeek = useCallback((targetSec, { immediate = false, playAfter = false } = {}) => {
    const video = videoRef.current;
    if (!video) return;
    const limit = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (duration || Infinity);
    const clamped = Math.max(0, Math.min(limit, Number(targetSec) || 0));
    const chase = seekChaseRef.current;
    chase.target = clamped;
    chase.at = Date.now();
    setTime(clamped);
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
  }, [duration]);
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
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [hoverProgress, setHoverProgress] = useState(null);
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
  const [skipDraft, setSkipDraft] = useState({ intro: '', outro: '' });
  const loadingMoreRef = useRef(false);
  const wheelLockRef = useRef(0);
  const scrollAnimUntilRef = useRef(0);
  const autoSkipCountRef = useRef(0);
  const holdTimerRef = useRef(null);
  const holdSpeedTriggeredRef = useRef(false);
  const videoClickTimerRef = useRef(null);
  const keyHoldRef = useRef(false);

  const scrollRef = useRef(null);
  const videoRef = useRef(null);
  const clusterVolumeRef = useRef(null);
  const loudness = useAudioLoudness(videoRef, active);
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
  const displayTime = time;
  const seekPercent = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const tags = publicInfo?.tags || current?.tags || [];
  const introText = String(publicInfo?.intro || publicInfo?.series_intro || detail?.intro || current?.intro || '').trim();
  const tabState = tabCache.current.get(tab) || null;

  const showNotice = useCallback((text, action) => {
    setNotice({ text, action: action || null, id: Date.now() });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), action ? 6000 : 3000);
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

  const downloadCurrent = useCallback(async () => {
    if (!currentId || !episode?.vid_index) { showNotice('播放后可下载当前集'); return; }
    try {
      const result = await window.electronAPI?.downloadSingleEpisode?.(currentId, episode.vid_index, 'auto');
      showNotice(result?.success ? `第 ${episode.vid_index} 集已加入下载队列` : (result?.error || '加入下载失败'));
    } catch (cause) {
      showNotice(cause?.message || '加入下载失败');
    }
  }, [currentId, episode?.vid_index, showNotice]);

  useEffect(() => () => {
    clearTimeout(noticeTimer.current);
    clearTimeout(hudTimer.current);
    clearTimeout(hideTimer.current);
    clearTimeout(likeBurstTimer.current);
  }, []);

  const anyPop = qualityOpen || rateOpen || moreOpen || danmakuSettingsOpen || skipOpen;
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
    try { console.log('[BootR] feed items', items.length, 'status', activeState.status, Math.round(performance.now()), 'index', index, 'id', currentId); } catch (_) {}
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
          window.electronAPI.getAccountFavorites({ refresh }),
          window.electronAPI.getAccountLikes?.({ refresh })?.catch?.(() => null) || Promise.resolve(null),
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
    const unsub = window.electronAPI.onAccountUpdated?.(() => { void syncCloud(true); });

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
    const pv = preloadVideoRef.current;
    if (!pv || !url || preloadUrlRef.current === url) return;
    preloadUrlRef.current = url;
    try {
      pv.muted = true;
      pv.preload = 'auto';
      pv.src = url;
      pv.load();
    } catch {}
  }, []);

  const releaseAll = useCallback(() => {
    for (const entry of streamCache.current.values()) releaseEntry(entry);
    streamCache.current.clear();
    preloadUrlRef.current = '';
    const pv = preloadVideoRef.current;
    if (pv) {
      try { pv.removeAttribute('src'); pv.load(); } catch {}
    }
  }, [releaseEntry]);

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
    if (!window.electronAPI.onOnlinePlayProgress) return undefined;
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
        window.electronAPI.getRecommendFeed?.({ count, reset: Boolean(reset), ...(tabType ? { tabType } : {}) }),
        15000,
        '推荐加载超时',
      );
      const tabs = Array.isArray(result?.tabs) ? result.tabs : [];
      try { if (tabs.length) console.log('[BootR] official tabs', tabs.length, tabs.map(t => t.title).join('/')); } catch {}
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
    try { console.log('[BootR] loadTab', nextTab, 'force', Boolean(options.force), 'items', itemsRef.current.length, 'index', indexRef.current); } catch (_) {}
    const officialTabType = nextTab.startsWith('official:') ? nextTab.slice('official:'.length) : '';
    // 旧列表只有在属于同一个频道时才能参与合并或继续展示，否则会串频道。
    let switching = itemsTabRef.current !== nextTab;
    const cached = tabCache.current.get(nextTab);
    if (!cached && !options.force && !options.advance) {
      const channelBad = readBadFeedIds();
      const channelCached = (readChannelCache(nextTab) || []).filter(item => !channelBad.has(String(item?.series_id)));
      if (channelCached && channelCached.length) {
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
    if (!options.force && !options.advance && cached && cached.revision === revision) {
      if (!switching && indexRef.current === 0 && itemsRef.current.length
        && itemKey(itemsRef.current[0]) === itemKey(cached.items[0])) {
        return cached.items;
      }
      videoRef.current?.pause();
      videoRef.current?.removeAttribute('src');
      videoRef.current?.load();
      preparedFromRef.current = '';
      releaseAll();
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
      releaseAll();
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
          window.electronAPI.getWatchHistory?.().catch?.(() => null) || null,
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
          } else if (officialStalled) {
            // 官方流已等 4s，不再串行等主源；直接全源并行、每源三类目并行，首屏最坏约 10s。
            const [historyRes, fallbackPages] = await Promise.all([
              window.electronAPI.getWatchHistory?.().catch?.(() => null) || null,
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
              window.electronAPI.getWatchHistory?.().catch?.(() => null) || null,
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
      tabCache.current.set(nextTab, state);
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
  }, [dismissed, fetchBrowse, fetchOfficialFeed, hideHoldFrame, library.items, releaseAll, revision, sources]);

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
      const timer = setTimeout(() => { loadTab('recommended', { advance: true }).catch(() => {}); }, 800);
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
    const wasInactive = !prevActiveRef.current;
    prevActiveRef.current = true;
    // 从详情页返回时：已有列表就保持原样，不重新拉取、不重置位置
    if (wasInactive && itemsRef.current.length) return;
    if (loadedRevision.current !== revision) {
      loadedRevision.current = revision;
      const sigChanged = loadedSourceSig.current !== sourceSig;
      loadedSourceSig.current = sourceSig;
      if (sigChanged) {
        // 已有内容时，数据源列表变化也不重载，避免看剧中途换列表
        if (itemsRef.current.length) return;
        tabCache.current.clear();
        loadTab(tab, { force: true });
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
        let saved = null;
        if (theaterTarget.resume && window.electronAPI?.getPlaybackPosition) {
          try { saved = await window.electronAPI.getPlaybackPosition(sid); } catch {}
        }
        if (cancelled) return;
        const wantIdx = Number(theaterTarget.vidIndex) || Number(saved?.vid_index) || 1;
        const seekSec = Number(theaterTarget.startTime) > 0
          ? Number(theaterTarget.startTime)
          : (theaterTarget.resume && Number(saved?.currentTime) > 0 ? Number(saved.currentTime) : 0);
        const targetEp = eps.find(e => Number(e.vid_index) === wantIdx) || eps[0] || null;
        if (targetEp?.vid) {
          preparedFromRef.current = sid;
          selectedVidRef.current = String(targetEp.vid);
          setSelectedVid(String(targetEp.vid));
        }
        resumeRef.current = { time: seekSec, playing: true };
        setExternalItem({
          series_id: sid,
          series_title: info?.series_title || '',
          cover: info?.cover || '',
          episode_count: info?.total || eps.length || 0,
          content_type: info?.content_type || '',
          source: info?.source || '',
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
    const existingVideo = videoRef.current;
    // 从其他页切回推荐流且同一剧集已在播放载体上就绪时，保留进度不重新拉源归零，并恢复非用户主动暂停的播放
    if (sameItem && existingVideo?.src && !softwareSrc && !resumeRef.current?.time && !retryTick
      && preparedQualityRef.current === quality) {
      if (existingVideo.paused && !pausedByUserRef.current) {
        existingVideo.play().catch(() => {});
      }
      return () => {
        if (videoRef.current && episodeRef.current) reportProgress(videoRef.current, episodeRef.current, true);
        videoRef.current?.pause();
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
      hideHoldFrame();
      pendingSeekRef.current = 0;
    }
    if (video && episodeRef.current && sameItem) {
      reportProgress(video, episodeRef.current, true);
    }
    video?.pause();
    video?.removeAttribute('src');
    video?.load();
    setSoftwareSrc('');
    setPlaying(false);
    setTime(0);
    setDuration(0);
    if (!sameItem) {
      setDetail(null);
      setEpisode(null);
      setPublicInfo(null);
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
          showNotice('当前剧来源较慢，已自动切到下一条');
          scrollAnimUntilRef.current = Date.now() + 450;
          element.scrollTo({ top: (index + 1) * element.clientHeight, behavior: 'smooth' });
          setIndex(index + 1);
          indexRef.current = index + 1;
        }, 6000)
      : null;
    let wantedVid = sameItem ? selectedVidRef.current : '';
    if (!sameItem) setSelectedVid('');
    preparedFromRef.current = currentId;
    if (!sameItem) loadPublic(current);
    const next = theaterMode ? null : items[index + 1];
    if (next) prefetchPublic(next);
    let resume = resumeRef.current;
    (async () => {
      try {
        // 冷启动首条：若该剧有最近的观看进度，直接续播而不是从头开始。
        let resumedFromColdStart = false;
        if (!sameItem && index === 0 && !theaterMode && !startupResumeCheckedRef.current) {
          startupResumeCheckedRef.current = true;
          try {
            const saved = await window.electronAPI?.getPlaybackPosition?.(currentId);
            if (cancelled) return;
            const updatedAt = Number(saved?.updatedAt) || 0;
            const totalKnown = Number(saved?.knownTotal) || 0;
            const completed = totalKnown > 0 && Number(saved?.completedEpisode) >= totalKnown;
            const recent = updatedAt > Date.now() - 7 * 24 * 60 * 60 * 1000;
            if (recent && !completed && Number(saved?.vid_index) > 0 && Number(saved?.currentTime) >= 5) {
              const data = await ensureDetail(current);
              if (cancelled) return;
              const target = (data.episodes || []).find(item =>
                Number(item.vid_index) === Number(saved.vid_index) && playable(item));
              if (target) {
                wantedVid = String(target.vid);
                resume = { time: Number(saved.currentTime), playing: true };
                resumedFromColdStart = true;
              }
            }
          } catch { /* 查询失败就按本集开头播放 */ }
        }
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
        setDetail(prepared.detail);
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
        if (resumedFromColdStart) showNotice('已从上次观看进度续播');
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
        if (prepared.entry.stream) {
          // 非 MP4/HLS 自定义源：交给软件播放器按扩展名流式解码，不再先整集下载。
          resumeRef.current = { time: seek, playing: true };
          setStreamExtension(prepared.entry.extension || 'mp4');
          setSoftwareSrc(prepared.entry.url);
          setActiveState({ status: 'ready', error: '' });
        } else {
          setStreamExtension('');
          setSoftwareSrc('');
          const applyNative = () => {
            const v = videoRef.current;
            if (v) {
              v.poster = '';
              v.src = prepared.entry.url;
              v.muted = mutedRef.current || volumeRef.current === 0;
              v.volume = volumeRef.current;
              v.playbackRate = rateRef.current;
              v.style.objectFit = fit;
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
        // 剧院模式播放的是当前剧的分集，不是推荐流条目：预取下一集而不是下一部剧。
        const theaterEpisodes = theaterMode ? (prepared.detail?.episodes || []) : [];
        const theaterPos = theaterEpisodes.findIndex(item => String(item.vid) === String(prepared.episode.vid));
        const theaterQueue = theaterPos >= 0 ? theaterEpisodes.slice(theaterPos + 1).filter(playable) : [];
        const theaterNext = theaterQueue[0] || null;
        if (theaterNext) {
          prepare(current, { vid: theaterNext.vid, quality: qualityRef.current, prefetch: true,
            batchVids: theaterQueue.slice(1, 4).map(item => String(item.vid)) })
            .then(res => { if (!cancelled && res?.entry?.url && !res.entry.stream) warmVideoUrl(res.entry.url); })
            .catch(() => {});
        }
        const nextTwo = theaterMode ? [] : [items[index + 1], items[index + 2]].filter(Boolean);
        // 顺带预热下一部封面，滑动时海报不再等图片请求。
        nextTwo.forEach(item => {
          const src = normalizeCover(item.cover);
          if (!src) return;
          const image = new Image();
          image.decoding = 'async';
          image.src = src;
        });
        nextTwo.forEach((upcoming, offset) => {
          if (offset === 0) {
            const cachedEntry = streamCache.current.get(`${itemKey(upcoming)}:${firstPlayable(detailCache.current.get(itemKey(upcoming)) || { episodes: [] })?.vid || ''}:${qualityRef.current}`);
            if (cachedEntry?.url) warmVideoUrl(cachedEntry.url);
          }
        });
        // 当前集优先抢占带宽，延后 450ms 且当前未缓冲卡顿时再预取下一条流式元信息
        if (!theaterMode && items[index + 1]) {
          const nextItem = items[index + 1];
          prefetchTimer = setTimeout(() => {
            if (cancelled || bufferingRef.current || (videoRef.current && videoRef.current.readyState < 3)) return;
            prepare(nextItem, { quality: qualityRef.current, prefetch: true, hintVid: nextItem.first_vid, hintVidIndex: nextItem.first_vid_index }).catch(() => {});
          }, 450);
        }
        const keep = [`${currentId}:${prepared.episode.vid}:${prepared.entry.quality}`];
        if (theaterNext) keep.push(`${currentId}:${theaterNext.vid}:${qualityRef.current}`);
        const neighborItems = theaterMode ? [] : [items[index - 1], ...nextTwo].filter(Boolean);
        for (const neighbor of neighborItems) {
          const nextDetail = detailCache.current.get(itemKey(neighbor));
          const nextEp = nextDetail ? firstPlayable(nextDetail) : null;
          if (nextEp) keep.push(`${itemKey(neighbor)}:${nextEp.vid}:${qualityRef.current}`);
        }
        trimStreams(keep);
      } catch (cause) {
        if (!cancelled && cause?.name !== 'AbortError') {
          internalSwitchRef.current = false;
          hideHoldFrame();
          setActiveState({ status: 'error', error: cause.message || '准备失败' });
          // 该剧取不到流：记入坏剧名单（24h）并立即跳下一条，避免每次冷启动都卡在同一部。
          const failedId = String(current?.series_id || currentId || '');
          if (failedId) { recordSeenId(failedId); markBadFeedId(failedId); }
          if (!theaterMode && index + 1 < items.length && indexRef.current === index) {
            autoSkipCountRef.current += 1;
            showNotice('该剧来源不可用，已自动跳过');
            const el = scrollRef.current;
            if (el) {
              scrollAnimUntilRef.current = Date.now() + 450;
              el.scrollTo({ top: (index + 1) * el.clientHeight, behavior: 'smooth' });
              setIndex(index + 1);
              indexRef.current = index + 1;
            }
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
      if (videoRef.current && episodeRef.current) {
        reportProgress(videoRef.current, episodeRef.current, true);
      }
      videoRef.current?.pause();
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
        if (prepared.entry.stream) {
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
              v.style.objectFit = fit;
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
        offsetMs: Math.max(0, Math.round((displayTime || 0) * 1000)),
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
  }, [dmText, dmSending, currentId, episode?.vid, displayTime, duration, showNotice]);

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

  // 分季 tab：切到其他季时按详情页同一路径拉分集（searchResolve 不依赖本地剧档）
  useEffect(() => { setSeasonTab(''); }, [currentId]);
  useEffect(() => {
    const next = readSeriesSkipSettings(currentId);
    seriesSkipRef.current = { seriesId: String(currentId), value: next };
    setSeriesSkip(next);
    setSkipOpen(false);
  }, [currentId]);
  useEffect(() => { completionHandledRef.current = ''; }, [currentId, episode?.vid_index]);
  useEffect(() => {
    if (!seasonTab || seasonTab === currentId) { setSeasonEpisodes([]); return undefined; }
    let cancelled = false;
    setSeasonLoading(true);
    (async () => {
      let list = [];
      try {
        const resolved = await window.electronAPI?.searchResolve?.(seasonTab);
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
  }, [seasonTab, currentId]);

  const enterTheaterMode = useCallback(() => {
    onTheaterModeChange?.(true);
    if (nextEpisode && current) {
      const nextPos = episodesList.findIndex(item => String(item.vid) === String(nextEpisode.vid));
      const batchVids = nextPos >= 0 ? episodesList.slice(nextPos + 1).filter(playable).slice(0, 3).map(item => String(item.vid)) : [];
      prepare(current, { vid: nextEpisode.vid, quality: qualityRef.current, prefetch: true, batchVids }).catch(() => {});
    }
  }, [onTheaterModeChange, nextEpisode, current, prepare, detail]);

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
    const target = Math.max(0, Math.min(items.length - 1, next));
    track('switch', { from: indexRef.current, to: target });
    scrollAnimUntilRef.current = Date.now() + 450;
    element.scrollTo({ top: target * element.clientHeight, behavior: 'smooth' });
    setIndex(target);
    indexRef.current = target;
    if (target >= items.length - 4) loadMore();
  }, [items.length, loadMore, theaterMode]);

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
      // 滚轮切条只在画面（.feed-media）上生效：顶栏、底栏、互动轨、剧集信息、导航与码头等界面区域不触发切集，交还给控件自身处理。
      if (!target.closest('.feed-media')) return;
      if (target.closest('button, input, textarea, select, a, label, [role="dialog"], [role="slider"], [role="switch"], [contenteditable="true"], .feed-pop, .feed-comments, .theater-dock')) return;
      const dy = event.deltaY;
      if (Math.abs(dy) < 12) return;
      event.preventDefault();
      const now = Date.now();
      if (now - wheelLockRef.current < 360) return;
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
    setQuality(next);
    setQualityOpen(false);
  }, [quality, reportProgress]);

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
        const res = await window.electronAPI.setAccountFavorite({ seriesId: currentId, add: wantAdd });
        if (!res?.success) throw new Error(res?.error || '红果云端收藏操作失败');
        const nextIds = new Set((res.results || []).map(row => String(row.series_id)));
        setCloudFav({ signedIn: true, ids: nextIds, busy: false });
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
      if (event.key === 'Escape') {
        if (qualityOpen || rateOpen || moreOpen || danmakuSettingsOpen || skipOpen) {
          event.preventDefault();
          setQualityOpen(false);
          setRateOpen(false);
          setMoreOpen(false);
          setDanmakuSettingsOpen(false);
          setSkipOpen(false);
          return;
        }
        if (episodesOpen || commentsOpen) {
          event.preventDefault();
          setEpisodesOpen(false);
          setCommentsOpen(false);
          return;
        }
        if (theaterMode && !document.fullscreenElement) {
          event.preventDefault();
          exitTheaterMode();
          return;
        }
      }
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
      if (String(event.key || '').toLowerCase() === 'm' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        toggleMuted();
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
    active, commentsOpen, episodesOpen, playing, anyOverlayOpen, theaterMode, episodeLock,
    qualityOpen, rateOpen, moreOpen, danmakuSettingsOpen, shortcuts, goTo, togglePlay,
    toggleMuted, toggleFullscreen, toggleAutoNext, changeRate, exitTheaterMode,
    playNextEpisode, playPrevEpisode, showChrome, hideChromeSoon, clearHideTimer,
  ]);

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
    void window.electronAPI?.setSeriesLike?.({
      seriesId: String(current?.series_id || currentId),
      videoId: String(current?.vid || ''),
      liked: nextLiked,
    }).catch(() => {});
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

  // 右下热评预览：取本集第一条公开评论；无公开数据时进入明确空态，不伪造内容。
  useEffect(() => {
    if (!active || !currentId || !episode?.vid) {
      setHotComment({ status: 'idle', item: null, error: '' });
      return undefined;
    }
    let cancelled = false;
    setHotComment({ status: 'loading', item: null, error: '' });
    (async () => {
      const seriesId = currentId;
      const videoId = episode.vid;
      const episodeIndex = episode.vid_index || 1;
      const pc = await window.electronAPI.getPcComments?.({ seriesId, groupId: videoId, scope: 'episode', offset: 0, count: 1, episodeIndex });
      if (cancelled) return;
      if (pc?.success && pc.items?.length) {
        if (Number(pc.total) > 0) setDockCommentCount(Number(pc.total));
        setHotComment({ status: 'ready', item: pc.items[0], error: '' });
        return;
      }
      const fallback = await window.electronAPI.getEpisodeComments?.({ seriesId, episodeId: videoId, cursor: null, limit: 1, episodeIndex });
      if (cancelled) return;
      if (fallback?.success && fallback.items?.length) {
        if (Number(fallback.total) > 0) setDockCommentCount(Number(fallback.total));
        const item = fallback.items[0];
        setHotComment({ status: 'ready', item: { id: item.id, content: item.content, author: item.author || '红果用户', avatar: '', likes: item.likes || 0 }, error: '' });
        return;
      }
      if (pc?.source_limited || fallback?.source_limited) {
        setHotComment({ status: 'empty', item: null, error: '' });
        return;
      }
      setHotComment({ status: 'error', item: null, error: pc?.error || fallback?.error || '热评加载失败' });
    })().catch(() => {
      if (!cancelled) setHotComment({ status: 'error', item: null, error: '热评加载失败' });
    });
    return () => { cancelled = true; };
  }, [active, currentId, episode?.vid, episode?.vid_index]);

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
      resumeRef.current = { time: v.currentTime || 0, playing: true };
      setSoftwareSrc(v.src);
      showNotice('检测到硬解画面异常，已自动切换软解播放');
    }, 2600);
    return () => clearTimeout(timer);
  }, [active, playing, softwareSrc, activeState.status, currentId, episode?.vid, showNotice]);

  // 播放结束只处理一次：end/pause/片尾跳过可能在同一时刻重复触发。
  const handleMediaEnded = useCallback(() => {
    const key = `${currentId}:${episode?.vid_index || ''}`;
    if (completionHandledRef.current === key) return;
    completionHandledRef.current = key;
    // 无论切下一集还是原地重播，都属于内部播放衔接，不把结束时的 pause 当成用户暂停。
    internalSwitchRef.current = true;
    if (theaterMode) {
      if (autoNext && nextEpisode) {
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
  }, [currentId, episode?.vid_index, theaterMode, autoNext, nextEpisode, index, items.length, goTo]);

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
      if (!seekingRef.current) setTime(video.currentTime || 0);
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
      // 延迟 200ms 执行单击动作，给双击（全屏/点赞）留出判定窗口，避免中途闪一下暂停。
      clearTimeout(videoClickTimerRef.current);
      videoClickTimerRef.current = setTimeout(() => {
        videoClickTimerRef.current = null;
        togglePlay();
      }, 200);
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
    if (!Number.isInteger(n) || n < 1 || n > episodesList.length) {
      setEpJumpError(t('请输入 1-{0} 之间的整数', [String(episodesList.length)]));
      return;
    }
    setEpJumpError('');
    setEpJump('');
    setEpDockRange(Math.floor((n - 1) / 20));
    const target = episodesList.find(ep => Number(ep.vid_index) === n);
    if (target && target.locked !== true) setSelectedVid(String(target.vid));
  };
  const activeEpisodes = isOtherSeason ? seasonEpisodes : epVisible;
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
        if (event.pointerType !== 'touch' && !event.target.closest?.('.feed-cinema-top, .feed-cinema-footer, .feed-actions, [role="dialog"], .feed-pop')) hideChromeSoon();
      }}
      onPointerMove={event => {
        if (event.pointerType === 'touch') return;
        showChrome();
        if (!event.target.closest?.('.feed-cinema-top, .feed-cinema-footer, .feed-actions, [role="dialog"], .feed-pop')) hideChromeSoon();
      }}
      onPointerLeave={() => hideChromeSoon(600)}
    >
      <div
        className="relative flex-1 h-full min-w-0 overflow-hidden transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(.23,1,.32,1)]"
        id="feed-stage"
        ref={feedStageRef}
        onPointerLeave={stopHoldSpeed}
        onPointerDown={event => {
          if (event.button !== 0) return;
          holdSpeedTriggeredRef.current = false;
          if (!event.target.closest?.('button, input, a, [role="dialog"], header, footer')) {
            clearTimeout(holdTimerRef.current);
            holdTimerRef.current = setTimeout(() => {
              const video = videoRef.current;
              if (video && !video.paused) {
                holdSpeedTriggeredRef.current = true;
                setHoldSpeeding(true);
                video.playbackRate = 2.5;
              }
            }, 320);
          }
        }}
        onPointerUp={stopHoldSpeed}
        onPointerCancel={stopHoldSpeed}
      >
        {/* 顶部悬浮渐变栏：无边框自然融入画面，沉浸态静止自动渐隐（悬停顶部时不隐藏） */}
        <header
          onPointerEnter={showChrome}
          onPointerMove={showChrome}
          className={`feed-cinema-top ${immersiveView ? 'is-immersive' : 'is-home'} studio-drag-region absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-4 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(.23,1,.32,1)] ${chromeHidden ? 'opacity-0 -translate-y-2 pointer-events-none' : 'opacity-100 translate-y-0'}`}>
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
                  <Msi className="material-symbols-outlined" aria-hidden="true">arrow_back</Msi>
                </button>
              </PlayerHint>
            </div>
          ) : (
            <div className="feed-cinema-brand" aria-label={t('红果短剧')}>
              <svg className="feed-cinema-brand-dots" viewBox="0 0 18 16" fill="none" aria-hidden="true">
                <circle cx="4" cy="3.5" r="2" fill="#C9A74D" fillOpacity="0.65" />
                <circle cx="4" cy="12.5" r="2" fill="#C9A74D" fillOpacity="0.65" />
                <circle cx="13" cy="8" r="2.5" fill="#E7C365" />
              </svg>
              <span className="feed-cinema-brand-name">{t('红果短剧')}</span>
              <i className="feed-cinema-brand-sep" aria-hidden="true" />
              <span className="feed-cinema-brand-sub">CINE</span>
            </div>
          )}

          {immersiveView ? (
            <div className="feed-cinema-crumb feed-cinema-crumb-center studio-no-drag">
              <strong ref={crumbTitleRef} title={current?.series_title || ''}>{current?.series_title || t('正在播放')}</strong>
              <span className="feed-cinema-sep-dot" aria-hidden="true" />
              <span className="feed-cinema-ep">
                {t('第 {0} 集', [String(headerEpisode?.vid_index || 1).padStart(2, '0')])}
              </span>
            </div>
          ) : (
            <nav ref={tabNavRef} aria-label={t('推荐分类')} className="feed-tab-line feed-cinema-tabs studio-no-drag" onKeyDown={tabKeyboard}>
              {feedTabs.map(entry => (
                <button key={entry.id} type="button"
                  ref={el => { tabBtnRefs.current[entry.id] = el; }}
                  aria-current={tab === entry.id ? 'true' : undefined}
                  className="channel-tab cursor-pointer"
                  onClick={() => setTab(entry.id)}>
                  {t(entry.label)}
                </button>
              ))}
              <span className="feed-tab-indicator" style={{ transform: `translateX(${tabIndicator.left}px)`, width: `${tabIndicator.width}px` }} aria-hidden="true">
                <span key={tab} className="feed-tab-indicator-bar" />
              </span>
            </nav>
          )}

          <div className="feed-cinema-actions shrink-0 studio-no-drag">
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
                      <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={() => onNavigate?.('calendar', { followTab: 'favorites' })}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">bookmark</Msi>
                          <span>{t('我的收藏')}</span>
                        </span>
                        <Msi className="material-symbols-outlined feed-cinema-menu-arrow" aria-hidden="true">chevron_right</Msi>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={() => onNavigate?.('history', { followTab: 'history' })}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">history</Msi>
                          <span>{t('观看历史')}</span>
                        </span>
                        <Msi className="material-symbols-outlined feed-cinema-menu-arrow" aria-hidden="true">chevron_right</Msi>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={() => onNavigate?.('settings')}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">settings</Msi>
                          <span>{t('播放设置')}</span>
                        </span>
                        <Msi className="material-symbols-outlined feed-cinema-menu-arrow" aria-hidden="true">chevron_right</Msi>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item className="feed-cinema-menu-item" onSelect={openSkipSettings}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">skip_next</Msi>
                          <span>{t('跳过片头片尾')}</span>
                        </span>
                        <Msi className="material-symbols-outlined feed-cinema-menu-arrow" aria-hidden="true">chevron_right</Msi>
                      </DropdownMenu.Item>
                    </div>
                    <DropdownMenu.Separator className="feed-cinema-menu-sep" />
                    <div className="feed-cinema-menu-group">
                      <DropdownMenu.CheckboxItem className={`feed-cinema-menu-item${loudness.enabled ? ' is-active' : ''}`}
                        checked={loudness.enabled} onCheckedChange={() => loudness.toggle()}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">graphic_eq</Msi>
                          <span>{t('响度均衡')}</span>
                        </span>
                        <span className="feed-cinema-menu-state">{t(loudness.enabled ? '已开启' : '关闭')}</span>
                      </DropdownMenu.CheckboxItem>
                      <DropdownMenu.CheckboxItem className={`feed-cinema-menu-item${statsOpen ? ' is-active' : ''}`}
                        checked={statsOpen} onCheckedChange={(v) => setStatsOpen(Boolean(v))}>
                        <span className="feed-cinema-menu-left">
                          <Msi className="material-symbols-outlined" aria-hidden="true">monitoring</Msi>
                          <span>{t('媒体诊断')}</span>
                        </span>
                        <span className="feed-cinema-menu-state">{t(statsOpen ? '已开启' : '关闭')}</span>
                      </DropdownMenu.CheckboxItem>
                    </div>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            <StudioWindowControls />
          </div>
        </header>

        {!immersiveView && (
          <aside aria-label={t('主导航')} className="feed-cinema-nav studio-no-drag">
            <div className="feed-cinema-nav-group">
              <span className="feed-cinema-nav-label">{t('发现')}</span>
              <button type="button" className="feed-cinema-nav-item is-active" aria-current="page" aria-label={t('推荐')} title={t('推荐')}>
                <Msi className="material-symbols-outlined" aria-hidden="true">explore</Msi>
                <span className="feed-cinema-nav-text">{t('推荐')}</span>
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
        <div className="feed-media bg-[#09090b]">
          {showAmbientBackdrop && (
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.12] blur-2xl scale-105 saturate-50 bg-center bg-cover transition-opacity duration-500"
              style={{ backgroundImage: `url("${currentCover}")` }}
              aria-hidden="true"
            />
          )}
          {activeState.status === 'error' && currentCover && (
            <div className="feed-poster" style={{ backgroundImage: `url("${currentCover}")` }} aria-hidden="true" />
          )}
          <div className="feed-side-scrim" aria-hidden="true" />
          <div className="feed-cinema-edge-scrim" aria-hidden="true" />
          <video
            ref={preloadVideoRef}
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            className="pointer-events-none fixed w-0 h-0 opacity-0"
          />
          {softwareSrc ? (
            <Suspense fallback={null}>
              <SoftwareVideo videoRef={videoRef} src={softwareSrc} extension={streamExtension || 'mp4'} {...videoSharedProps} />
            </Suspense>
          ) : (
            <video ref={videoRef} {...videoSharedProps} />
          )}
          <canvas
            ref={holdCanvasRef}
            className={`feed-hold-frame${videoEnhance ? ' is-enhanced' : ''}`}
            aria-hidden="true"
          />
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
            <SubtitleOverlay cues={extSubtitle.cues} videoRef={videoRef} currentTime={displayTime} bottomOffset={96} />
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
        <section aria-label={t('剧集信息')} className="feed-copy absolute left-9 bottom-32 z-20 max-w-md">
          {!copyTitleText && loading ? (
            <div className="feed-copy-skeleton" aria-hidden="true"><span /><span /><span /></div>
          ) : (
          <>
          <div className="feed-cinema-kicker">
            <span>{t('短剧')}</span>
            <span className="feed-cinema-kicker-dot" aria-hidden="true" />
            <span>{t('第 {0} 集', [String(episode?.vid_index || 1)])}</span>
          </div>
          <h1 title={current?.series_title || ''} className="feed-copy-title">
            <button
              type="button"
              ref={copyTitleRef}
              className="feed-copy-title-btn"
              onClick={() => onNavigate?.('detail', { seriesId: currentId, title: current?.series_title || '', cover: current?.cover || '' })}
            >
              {current?.series_title || '—'}
            </button>
          </h1>
          <div className="feed-copy-meta">
            {tags.slice(0, 4).map(tag => String(tag).replace(/^#/, '')).join(' · ')}
          </div>
          {introText && (
            <div className="feed-copy-intro">
              <p className={introExpanded ? 'line-clamp-3' : 'line-clamp-1'}>{introText}</p>
              <button
                type="button"
                className="feed-copy-more"
                onClick={() => setIntroExpanded(v => !v)}
              >
                {t(introExpanded ? '收起' : '展开')}
              </button>
            </div>
          )}
          {!immersiveView && (
          <button type="button"
            className="feed-cta-link feed-copy-cta"
            onMouseEnter={() => { if (currentId) window.electronAPI?.getSeriesEpisodes?.(currentId)?.catch?.(() => {}); }}
            onClick={() => { setCommentsOpen(false); setEpisodesOpen(false); enterTheaterMode(); }}>
            <span>{t(total > 0 ? `观看完整剧情　全 ${total} 集` : '观看完整剧情')}</span>
            <Msi className="material-symbols-outlined" aria-hidden="true">arrow_forward</Msi>
          </button>
          )}
          </>
          )}
        </section>
        )}

        {/* 右侧互动栏：推荐流与全集播放态统一保留在右侧（仅在展开右侧抽屉或空闲渐隐时收起） */}
        {!episodesOpen && !commentsOpen && (
        <aside aria-label={t('推荐操作')} className={`feed-actions feed-cinema-rail absolute right-9 bottom-24 z-20 flex flex-col items-center gap-0.5 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(.23,1,.32,1)] ${chromeHidden ? 'opacity-0 translate-x-3 pointer-events-none' : 'opacity-100 translate-x-0'}`}>
          <div className="feed-cinema-rail-actions">
          <button type="button" className={`feed-action-btn group ${likedNow ? 'is-active' : ''}`} aria-pressed={likedNow}
            aria-label={t('点赞')} title={t('点赞')} onClick={toggleLike}>
            <span className="feed-like-glyph">
              {likeBurst > 0 && (
                <>
                  <span key={`ring-${likeBurst}`} className="feed-like-ring" aria-hidden="true" />
                  <span key={`sparks-${likeBurst}`} className="feed-like-sparks" aria-hidden="true">
                    {Array.from({ length: 6 }, (_, i) => {
                      const angle = (i / 6) * Math.PI * 2 + 0.3;
                      const distance = i % 2 ? 24 : 30;
                      return <i key={i} style={{ '--dx': `${Math.cos(angle) * distance}px`, '--dy': `${Math.sin(angle) * distance}px` }} />;
                    })}
                  </span>
                </>
              )}
              <Msi key={likeBurst} className={`material-symbols-outlined ${likeBurst > 0 ? 'is-bursting' : 'studio-etch'}`} style={{ fontVariationSettings: likedNow ? "'FILL' 1, 'wght' 400, 'GRAD' 0" : undefined }}>favorite</Msi>
            </span>
            {publicInfo
              ? <span key={likeCount} className={`feed-action-count${likeBurst > 0 ? ' feed-count-roll' : ''}`}>{likeCount > 0 ? formatCount(likeCount) : t(likedNow ? '已赞' : '点赞')}</span>
              : <span className="feed-action-count is-skeleton" aria-hidden="true" />}
          </button>

          <button type="button" className={`feed-action-btn group ${commentsOpen ? 'is-open' : ''}`} aria-pressed={commentsOpen}
            aria-label={t('评论')} title={t('评论')} onClick={() => openComments('episode')}>
            <Msi className="material-symbols-outlined studio-etch">comment</Msi>
            {railCommentCount > 0 && <span className="feed-action-count">{formatCount(railCommentCount)}</span>}
          </button>

          <button type="button" className={`feed-action-btn group ${favorite ? 'is-saved' : ''}`} aria-pressed={favorite}
            aria-label={t('收藏')} title={t('收藏')} onClick={toggleFavorite} disabled={cloudFav.busy}>
            <Msi className="material-symbols-outlined studio-etch" style={{ fontVariationSettings: favorite ? "'FILL' 1, 'wght' 400, 'GRAD' 0" : undefined }}>bookmark</Msi>
            {publicInfo
              ? <span className="feed-action-count">{favoriteCount > 0 ? formatCount(favoriteCount) : t(favorite ? '已收藏' : '收藏')}</span>
              : <span className="feed-action-count is-skeleton" aria-hidden="true" />}
          </button>
          <button type="button" className="feed-action-btn group" aria-label={t('下载')} title={t('下载当前集')}
            onClick={downloadCurrent} disabled={!currentId || !episode?.vid_index}>
            <Msi className="material-symbols-outlined studio-etch">download</Msi>
          </button>
          <button type="button" className="feed-action-btn group" aria-label={t('分享')} title={t('复制分享链接')}
            onClick={copyShareLink} disabled={!currentId}>
            <Msi className="material-symbols-outlined studio-etch">share</Msi>
          </button>
          </div>

          {/* 设计稿右轨只保留赞/评/藏；上下滑与不感兴趣移到右下角控制簇 */}
        </aside>
        )}

        {/* 沉浸态隐藏底栏时的极细底部进度提示 */}
        {chromeHidden && duration > 0 && (
          <div className="feed-cinema-hidden-progress pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2px] bg-white/10">
            <div className="h-full bg-white/70 transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-150" style={{ width: `${seekPercent}%` }} />
          </div>
        )}

        {/* 右下预览控制簇：弹幕开关 · 音量 · 全屏 · 上下滑（设计稿从右轨移出） */}
        {!immersiveView && (
          <aside aria-label={t('预览控制')} className="feed-cinema-bottom-cluster absolute right-7 bottom-14 z-30 flex items-center gap-2.5">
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
                onChange={event => changeVolume(event.target.value)}
              />
            </div>
            <PlayerHint label={t(fullscreen ? '退出全屏' : '全屏')}>
            <button type="button" className="feed-cinema-cluster-icon" aria-label={t(fullscreen ? '退出全屏' : '全屏')} onClick={toggleFullscreen}>
              <Msi className="material-symbols-outlined" aria-hidden="true">{fullscreen ? 'fullscreen_exit' : 'fullscreen'}</Msi>
            </button>
            </PlayerHint>
            <PlayerHint label={t(episodeLock ? '解锁：恢复切换短剧' : '锁定本剧：切换上下集')}>
              <button type="button" className="feed-cinema-cluster-icon" aria-pressed={episodeLock}
                aria-label={t(episodeLock ? '解锁本剧' : '锁定本剧')} onClick={toggleEpisodeLock}
                style={episodeLock ? { color: 'var(--cinema-accent)' } : undefined}>
                <Msi className="material-symbols-outlined" aria-hidden="true">{episodeLock ? 'lock' : 'lock_open'}</Msi>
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
          className={`feed-footer feed-cinema-footer${immersiveView ? ' is-immersive' : ''} absolute inset-x-0 bottom-0 z-20 flex flex-col${immersiveView ? '' : ' gap-3'} transition-[background-color,border-color,color,opacity,transform,box-shadow,filter] duration-200 ease-[cubic-bezier(.23,1,.32,1)] ${chromeHidden ? 'opacity-0 translate-y-3 pointer-events-none' : 'opacity-100 translate-y-0'}`}>
          {(qualityOpen || rateOpen || moreOpen || danmakuSettingsOpen || skipOpen) && (
            <div className="fixed inset-0 z-30" aria-hidden="true"
              onPointerDown={() => { setQualityOpen(false); setRateOpen(false); setMoreOpen(false); setDanmakuSettingsOpen(false); setSkipOpen(false); }} />
          )}
          <div className={`feed-cinema-seek-main${immersiveView ? ' is-immersive' : ''}`}>
            {immersiveView && <span className="feed-cinema-seek-time">{formatTime(displayTime)}</span>}
            <div
              className={`feed-cinema-seek-wrap relative w-full py-1.5 -my-1.5 cursor-pointer group select-none${seeking ? ' is-seeking' : ''}`}
            role="slider" tabIndex={0} aria-label={t('播放进度')} aria-valuemin={0} aria-valuemax={Math.round(duration) || 0} aria-valuenow={Math.round(displayTime) || 0}
            aria-valuetext={`${formatTime(displayTime)} / ${formatTime(duration)}`}
            onKeyDown={event => {
              const { key } = event;
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
              event.preventDefault();
              const video = videoRef.current;
              if (!video) return;
              const step = event.shiftKey ? 15 : 5;
              if (key === 'Home') commitSeek(0, { immediate: true });
              else if (key === 'End') commitSeek(duration || 0, { immediate: true });
              else seekByDelta(key === 'ArrowRight' ? step : -step);
            }}
            onPointerMove={event => {
              if (!duration) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
              setHoverProgress({ pct: ratio * 100, sec: ratio * duration });
            }}
            onPointerLeave={() => { if (!seekingRef.current) setHoverProgress(null); }}
            onPointerDown={event => {
              if (!duration) return;
              const track = event.currentTarget;
              seekingRef.current = true;
              setSeeking(true);
              const calcRatio = clientX => {
                const rect = track.getBoundingClientRect();
                return Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
              };
              let ratio = calcRatio(event.clientX);
              let targetTime = ratio * duration;
              setTime(targetTime);
              setHoverProgress({ pct: ratio * 100, sec: targetTime });
              const move = moveEvent => {
                ratio = calcRatio(moveEvent.clientX);
                targetTime = ratio * duration;
                setTime(targetTime);
                setHoverProgress({ pct: ratio * 100, sec: targetTime });
              };
              const up = upEvent => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                ratio = calcRatio(upEvent.clientX);
                targetTime = ratio * duration;
                commitSeek(targetTime, { immediate: true });
                seekingRef.current = false;
                setSeeking(false);
                setHoverProgress(null);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
              window.addEventListener('pointercancel', up);
            }}
          >
            {hoverProgress && duration > 0 && (
              <div
                className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#17140f]/95 border border-[#2e281f] text-[11px] font-display tabular-nums text-[#f7f3ea] shadow-lg"
                style={{ left: `${Math.min(97, Math.max(3, hoverProgress.pct))}%` }}
              >
                {formatTime(hoverProgress.sec)}
              </div>
            )}
            <div className="studio-track feed-cinema-seek relative w-full rounded-[9999px] transition-transform duration-150">
              <div className="feed-cinema-seek-fill absolute inset-0 rounded-[9999px] pointer-events-none" style={{ transform: `scaleX(${Math.max(0, Math.min(1, seekPercent / 100))})`, transformOrigin: 'left center' }} />
              <div
                className="studio-thumb feed-cinema-thumb absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-[9999px] pointer-events-none transition-transform duration-150"
                style={{ left: `${seekPercent}%` }}
              />
            </div>
          </div>
            {immersiveView && <span className="feed-cinema-seek-time is-total">{formatTime(duration)}</span>}
          </div>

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

              <div className="feed-cinema-time">
                <span>{formatTime(displayTime)}</span>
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
                  <Msi className="material-symbols-outlined" aria-hidden="true">tune</Msi>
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
              <PlayerHint label={t(extSubtitle.hasSubtitle ? (extSubtitle.enabled ? '关闭外挂字幕' : '开启外挂字幕') : '加载外挂字幕')}>
                <button
                  type="button"
                  title={t(extSubtitle.hasSubtitle ? '点击切换字幕显示，右键重新选择文件' : '加载外挂字幕（SRT / VTT）')}
                  aria-label={t('外挂字幕')}
                  aria-pressed={extSubtitle.enabled}
                  className={`feed-cinema-text${extSubtitle.enabled ? ' is-active' : ''}`}
                  onClick={extSubtitle.toggle}
                  onContextMenu={(e) => { e.preventDefault(); extSubtitle.openPicker(); }}
                >
                  {t('字幕')}
                </button>
              </PlayerHint>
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
                  value={Math.round((muted ? 0 : volume) * 100)}
                  className="feed-cinema-volume-slider"
                  style={{ background: `linear-gradient(to right, rgba(244,239,230,.85) ${Math.round((muted ? 0 : volume) * 100)}%, rgba(244,239,230,.18) ${Math.round((muted ? 0 : volume) * 100)}%)` }}
                  onChange={event => changeVolume(event.target.value)}
                />
              </div>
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

          {immersiveView && episodesList.length > 0 && (
            <div className="feed-cinema-filmstrip">
              <div className="feed-cinema-filmstrip-band" role="group" aria-label={t('剧集索引')}>
                {episodesList.map(item => {
                  const isCurrent = String(item.vid) === String(episode?.vid || '');
                  const isWatched = watchedVids.has(`${currentId}:${item.vid}`);
                  return (
                    <button
                      key={item.vid || item.vid_index}
                      type="button"
                      disabled={item.locked === true}
                      className={`feed-cinema-tick${isWatched ? ' is-watched' : ''}${isCurrent ? ' is-current' : ''}`}
                      aria-label={t('播放第 {0} 集', [String(item.vid_index)])}
                      aria-current={isCurrent ? 'true' : undefined}
                      title={t(item.locked === true ? '来源未开放本集' : '第 {0} 集', [String(item.vid_index)])}
                      onClick={() => setSelectedVid(String(item.vid))}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </footer>

        <div className="feed-cinema-min-window" role="status">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <span style={{ fontFamily: '"Noto Serif SC", serif', fontSize: 20, color: '#e7c365' }}>{t('红果短剧')}</span>
            <p style={{ fontSize: 14, color: '#b8afa0', margin: 0 }}>{t('请放大窗口以获得最佳观看体验（建议 ≥ 1200×675）')}</p>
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
            className={`feed-cinema-hud pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9999px] bg-[#17140f]/95 border border-[#2e281f] text-xs font-medium text-[#f7f3ea] shadow-xl${notice?.text ? ' is-toast-open' : ''}`}
            role="status"
          >
            <Msi className="material-symbols-outlined text-[15px] text-white/90">{holdSpeeding ? 'fast_forward' : hud.icon}</Msi>
            <span className="tabular-nums">{holdSpeeding ? t('2.5x 快进中') : hud.text}</span>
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

      {/* 画质浮层 */}
      {qualityOpen && (
        <div className="feed-panel feed-panel--quality" role="dialog" aria-label={t('画质选择')}>
          <div className="feed-panel-head">
            <div className="feed-panel-title">
              {t('画质选择')}<span className="feed-panel-badge">{t(qualityLabel)}</span>
            </div>
            <button type="button" className="feed-panel-close" aria-label={t('关闭画质面板')} onClick={() => setQualityOpen(false)}>
              <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
            </button>
          </div>
          <div className="feed-panel-body">
            {QUALITY_MENU.map(option => {
              const activeOpt = quality === option.id;
              return (
              <button key={option.id} type="button"
                className={`feed-panel-opt${activeOpt ? ' is-active' : ''}`}
                onClick={() => { changeQuality(option.id); setQualityOpen(false); }}>
                <div className="feed-panel-opt-main">
                  <span className="feed-panel-opt-title">{t(QUALITY_DESC[option.id]?.[0] || option.label)}</span>
                  <span className="feed-panel-opt-desc">{t(QUALITY_DESC[option.id]?.[1] || '')}</span>
                </div>
                {activeOpt && (
                  <svg className="feed-panel-opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>
              );
            })}
          </div>
          <div className="feed-panel-foot"><span>{t('暖黑影院调色')}</span><span>HDR10</span></div>
        </div>
      )}

      {/* 片头片尾跳过 */}
      {skipOpen && (
        <div className="feed-panel feed-panel--skip" role="dialog" aria-label={t('跳过片头片尾')}>
          <div className="feed-panel-head">
            <div className="feed-panel-title">
              {t('跳过片头片尾')}<span className="feed-panel-badge">{current?.series_title || ''}</span>
            </div>
            <button type="button" className="feed-panel-close" aria-label={t('关闭跳过设置')} onClick={() => setSkipOpen(false)}>
              <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
            </button>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('片头跳过（秒）')}</span>
            <input className="feed-panel-input" type="number" min="0" max="600" inputMode="numeric"
              aria-label={t('片头跳过秒数')} placeholder="0"
              value={skipDraft.intro}
              onChange={event => setSkipDraft(draft => ({ ...draft, intro: event.target.value }))} />
            <div className="feed-panel-chips">
              {[0, 30, 60, 90].map(value => (
                <button key={`intro-${value}`} type="button"
                  className={`feed-panel-chip${String(value) === skipDraft.intro ? ' is-active' : ''}`}
                  onClick={() => setSkipDraft(draft => ({ ...draft, intro: String(value) }))}>
                  {value === 0 ? t('关闭') : `${value}s`}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('片尾跳过（秒）')}</span>
            <input className="feed-panel-input" type="number" min="0" max="600" inputMode="numeric"
              aria-label={t('片尾跳过秒数')} placeholder="0"
              value={skipDraft.outro}
              onChange={event => setSkipDraft(draft => ({ ...draft, outro: event.target.value }))} />
            <div className="feed-panel-chips">
              {[0, 30, 60, 90].map(value => (
                <button key={`outro-${value}`} type="button"
                  className={`feed-panel-chip${String(value) === skipDraft.outro ? ' is-active' : ''}`}
                  onClick={() => setSkipDraft(draft => ({ ...draft, outro: String(value) }))}>
                  {value === 0 ? t('关闭') : `${value}s`}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-foot">
            <span>{t('0 为关闭，最多 600 秒')}</span>
            <button type="button" className="feed-panel-send" onClick={saveSkipSettings}>{t('保存')}</button>
          </div>
        </div>
      )}

      {/* 倍速浮层 */}
      {rateOpen && (
        <div className="feed-panel feed-panel--speed" role="dialog" aria-label={t('播放倍速')}>
          <div className="feed-panel-head">
            <div className="feed-panel-title">
              {t('播放倍速')}<span className="feed-panel-badge">{formatRateLabel(rate).replace('x', '×')}</span>
            </div>
            <button type="button" className="feed-panel-close" aria-label={t('关闭倍速面板')} onClick={() => setRateOpen(false)}>
              <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
            </button>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('常规节奏')}</span>
            <div className="feed-panel-grid is-4">
              {[0.75, 1, 1.25, 1.5].map(value => (
                <button key={value} type="button"
                  className={`feed-panel-chip${rate === value ? ' is-active' : ''}`}
                  onClick={() => changeRate(value)}>
                  {formatRateLabel(value).replace('x', '×')}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-group">
            <div className="feed-panel-group-row"><span>{t('极速追剧')}</span><span>{t('高能快刷')}</span></div>
            <div className="feed-panel-grid is-3">
              {[2, 2.5, 3].map(value => (
                <button key={value} type="button"
                  className={`feed-panel-chip${rate === value ? ' is-active' : ''}`}
                  onClick={() => changeRate(value)}>
                  {formatRateLabel(value).replace('x', '×')}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-foot"><span>{t('支持长按 2.5× 快进')}</span><span>{t('7 档')}</span></div>
        </div>
      )}

      {/* 弹幕设置浮层 */}
      {danmakuSettingsOpen && (
        <div className="feed-panel feed-panel--danmaku" role="dialog" aria-label={t('弹幕设置与发送')}>
          <div className="feed-panel-head">
            <div className="feed-panel-title">
              {t('弹幕设置与发送')}<span className="feed-panel-badge">{settingsDanmaku.settings.opacity}%</span>
            </div>
            <button type="button" className="feed-panel-close" aria-label={t('关闭弹幕面板')} onClick={() => setDanmakuSettingsOpen(false)}>
              <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
            </button>
          </div>
          <div className="feed-panel-group">
            <div className="feed-panel-group-row"><span>{t('快捷发弹幕')}</span><span>{t('滚动')}</span></div>
            <div className="feed-panel-compose">
              <input className="feed-panel-input" aria-label={t('发条弹幕')} value={dmText} maxLength={60}
                placeholder={t('发条弹幕一起追剧…')}
                onChange={event => setDmText(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') sendDanmaku(); }} />
              <button type="button" className="feed-panel-send" disabled={!dmText.trim() || dmSending} onClick={sendDanmaku}>
                {t(dmSending ? '发送中' : '发送')}
              </button>
            </div>
            <div className="feed-panel-chips">
              {['第62集封神！', '这段太解气了', '前方高能预警'].map(text => (
                <button key={text} type="button" className="feed-panel-chip" onClick={() => setDmText(text)}>{t(text)}</button>
              ))}
            </div>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('不透明度')}</span>
            <div className="feed-panel-grid is-3">
              {[50, 85, 100].map(value => (
                <button key={value} type="button"
                  className={`feed-panel-chip${Math.round(settingsDanmaku.settings.opacity) === value ? ' is-active' : ''}`}
                  onClick={() => settingsDanmaku.update({ opacity: value })}>
                  {value}%
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('显示区域')}</span>
            <div className="feed-panel-grid is-3">
              {[['quarter', '顶部 1/4'], ['half', '半屏'], ['full', '全屏']].map(([value, label]) => (
                <button key={value} type="button"
                  className={`feed-panel-chip${settingsDanmaku.settings.area === value ? ' is-active' : ''}`}
                  onClick={() => settingsDanmaku.update({ area: value })}>
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-split">
            <div className="feed-panel-group">
              <span className="feed-panel-group-label">{t('字体大小')}</span>
              <div className="feed-panel-grid is-3">
                {[[16, '小'], [22, '标准'], [28, '大']].map(([value, label]) => (
                  <button key={value} type="button"
                    className={`feed-panel-chip${settingsDanmaku.settings.fontSize === value ? ' is-active' : ''}`}
                    onClick={() => settingsDanmaku.update({ fontSize: value })}>
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
            <div className="feed-panel-group">
              <span className="feed-panel-group-label">{t('弹幕速度')}</span>
              <div className="feed-panel-grid is-3">
                {[[0.5, '慢'], [1, '标准'], [2, '快']].map(([value, label]) => (
                  <button key={value} type="button"
                    className={`feed-panel-chip${settingsDanmaku.settings.speed === value ? ' is-active' : ''}`}
                    onClick={() => settingsDanmaku.update({ speed: value })}>
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('弹幕密度')}</span>
            <div className="feed-panel-grid is-3">
              {[['sparse', '稀疏'], ['normal', '适中'], ['dense', '密集']].map(([value, label]) => (
                <button key={value} type="button"
                  className={`feed-panel-chip${settingsDanmaku.settings.density === value ? ' is-active' : ''}`}
                  onClick={() => settingsDanmaku.update({ density: value })}>
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-group">
            <span className="feed-panel-group-label">{t('弹幕来源')}</span>
            <div className="feed-panel-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              {[['official', '时间轴弹幕'], ['comments', '本集评论']].map(([value, label]) => (
                <button key={value} type="button"
                  className={`feed-panel-chip${settingsDanmaku.sourceKind === value ? ' is-active' : ''}`}
                  onClick={() => settingsDanmaku.setSource?.(value)}>
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
          <div className="feed-panel-group">
            <button type="button"
              className={`feed-panel-chip${settingsDanmaku.settings.sensitiveFilter ? ' is-active' : ''}`}
              onClick={() => settingsDanmaku.update({ sensitiveFilter: !settingsDanmaku.settings.sensitiveFilter })}>
              {t('内置敏感词过滤')}
            </button>
            <input className="feed-panel-input" aria-label={t('自定义屏蔽词')}
              value={settingsDanmaku.settings.blockedWords}
              placeholder={t('自定义屏蔽词，每行一个')}
              onChange={event => settingsDanmaku.update({ blockedWords: event.target.value })} />
          </div>
        </div>
      )}

      {(episodesOpen || commentsOpen) && (
      <div className={`feed-cinema-dock-float${episodesOpen && !commentsOpen ? ' is-episodes' : ' is-comments'}`}>
      <TheaterDock open={episodesOpen || commentsOpen} label={t('选集与评论侧栏')} className="player-cinema-dock">

        {episodesOpen && !commentsOpen ? (
          <div className="feed-ep-panel">
            <div className="feed-ep-head">
              <div className="feed-ep-head-left">
                <h2 className="feed-ep-title">{t('选集 · 全 {0} 集', [String(episodesList.length || current?.episode_count || 0)])}</h2>
                <span className="feed-ep-badge">{t('当前第 {0} 集', [String(episode?.vid_index || 1)])}</span>
              </div>
              <div className="feed-ep-head-right">
                <button type="button" className="feed-ep-sort" aria-pressed={epSortDesc}
                  onClick={() => setEpSortDesc(v => !v)}>{t(epSortDesc ? '倒序' : '正序')}</button>
                <button type="button" className="feed-ep-close" aria-label={t('关闭选集')} onClick={() => setEpisodesOpen(false)}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
                </button>
              </div>
            </div>

            {seasons.length > 0 && (
              <div className="feed-ep-group">
                <div className="feed-ep-group-row">
                  <span>{t('系列剧')}</span>
                  <span>{t('共 {0} 季', [String(Math.max(rawSeasons.length, seasons.length) + 1)])}</span>
                </div>
                <div className="feed-ep-series" role="list">
                  <button type="button" role="listitem"
                    className={`feed-ep-series-row${!isOtherSeason ? ' is-active' : ''}`}
                    onClick={() => setSeasonTab('')}>
                    {currentSeasonShort && <span className="feed-ep-series-badge">{currentSeasonShort}</span>}
                    <span className="feed-ep-series-main">
                      <span className="feed-ep-series-title">{current?.series_title || ''}</span>
                      <span className="feed-ep-series-meta">{t('全 {0} 集', [String(episodesList.length || current?.episode_count || 0)])}</span>
                    </span>
                  </button>
                  {seasons.map((item) => {
                    const fullLabel = item.series_title || item.title || '';
                    const seasonNum = Number(item.seasonNumber) || extractSeasonNumber(fullLabel);
                    const badge = seasonNum > 0 ? (item.seasonBadge || `第${seasonNum}季`) : '';
                    const active = seasonTab === item.series_id;
                    const meta = item.upcoming
                      ? t('即将上线')
                      : [
                        item.episode_count ? t('全 {0} 集', [String(item.episode_count)]) : '',
                        Number(item.play_count) > 0 ? t('{0} 次播放', [formatCount(Number(item.play_count))]) : '',
                      ].filter(Boolean).join(' · ');
                    return (
                      <button key={item.series_id} type="button" role="listitem"
                        className={`feed-ep-series-row${active ? ' is-active' : ''}${item.upcoming ? ' is-upcoming' : ''}`}
                        title={fullLabel}
                        onClick={() => { if (!item.upcoming) setSeasonTab(item.series_id); }}>
                        {badge && <span className="feed-ep-series-badge">{badge}</span>}
                        <span className="feed-ep-series-main">
                          <span className="feed-ep-series-title">{fullLabel}</span>
                          <span className="feed-ep-series-meta">{meta}</span>
                        </span>
                        {item.upcoming && <span className="feed-ep-series-pill">{t('待上线')}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {!isOtherSeason && epRangesCount > 1 && (
              <div className="feed-ep-range-bar">
                <button type="button" className="feed-ep-range-step" aria-label={t('上一组集数')}
                  disabled={epDockRange <= 0}
                  onClick={() => setEpDockRange(v => Math.max(0, v - 1))}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">chevron_left</Msi>
                </button>
                <div className="feed-ep-ranges" role="tablist" aria-label={t('选集区间')} ref={epRangesRef}>
                  {Array.from({ length: epRangesCount }, (_, i) => {
                    const start = i * 20 + 1;
                    const end = Math.min((i + 1) * 20, episodesList.length);
                    return (
                      <button key={start} type="button" role="tab" aria-selected={epDockRange === i}
                        onClick={() => setEpDockRange(i)}
                        className={`feed-ep-range${epDockRange === i ? ' is-active' : ''}`}>
                        {start === end ? start : `${start}-${end}`}
                      </button>
                    );
                  })}
                </div>
                <button type="button" className="feed-ep-range-step" aria-label={t('下一组集数')}
                  disabled={epDockRange >= epRangesCount - 1}
                  onClick={() => setEpDockRange(v => Math.min(epRangesCount - 1, v + 1))}>
                  <Msi className="material-symbols-outlined" aria-hidden="true">chevron_right</Msi>
                </button>
              </div>
            )}

            {!isOtherSeason && episodesList.length > 20 && (
              <form className="feed-ep-jump" onSubmit={submitEpJump}>
                <label htmlFor="feed-ep-jump-input">{t('跳至第')}</label>
                <input id="feed-ep-jump-input" type="text" inputMode="numeric" autoComplete="off"
                  value={epJump} placeholder={t('集数')} aria-label={t('跳转到指定集数')}
                  onChange={event => {
                    setEpJump(String(event.target.value || '').replace(/[^\d]/g, '').slice(0, 5));
                    if (epJumpError) setEpJumpError('');
                  }} />
                <span>{t('集')}</span>
                <button type="submit">{t('跳转')}</button>
                {epJumpError && <span className="feed-ep-jump-error" role="alert">{epJumpError}</span>}
              </form>
            )}

            <div className="feed-ep-grid">
              {seasonLoading && isOtherSeason && (
                <p className="feed-ep-state">{t('加载中…')}</p>
              )}
              {!seasonLoading && isOtherSeason && !activeEpisodes.length && (
                <p className="feed-ep-state">{t('该季暂无分集数据')}</p>
              )}
              {activeEpisodes.map((ep) => {
                const isCurrent = !isOtherSeason && String(ep.vid) === String(episode?.vid || '');
                const isWatched = !isOtherSeason && watchedVids.has(`${currentId}:${ep.vid}`);
                return (
                  <button key={ep.vid || ep.vid_index} type="button" disabled={ep.locked === true}
                    onClick={() => {
                      if (isOtherSeason) {
                        // 其他季直接进播放页播这一集，不再跳详情页
                        setEpisodesOpen(false);
                        setCommentsOpen(false);
                        setSeasonEpisodes([]);
                        onNavigate?.('player', { seriesId: seasonTab, vidIndex: ep.vid_index, autoplay: true, resume: false, contentType: current?.content_type || '' });
                        return;
                      }
                      setSelectedVid(String(ep.vid));
                    }}
                    className={`feed-ep-cell${isCurrent ? ' is-current' : ''}${isWatched ? ' is-watched' : ''}${ep.locked === true ? ' is-locked' : ''}`}
                    aria-current={isCurrent ? 'true' : undefined}
                    aria-label={t('第 {0} 集', [String(ep.vid_index)])}>
                    {String(ep.vid_index).padStart(2, '0')}
                  </button>
                );
              })}
            </div>

            <div className="feed-ep-foot">
              <span>{current?.series_title || ''}</span>
              <span>{t('已更新全 {0} 集', [String(episodesList.length || 0)])}</span>
            </div>
          </div>
        ) : (
          <div className="feed-cm-panel">
            <div className="feed-cm-head">
              <div className="feed-cm-head-left">
                <h2 className="feed-cm-title">{t('评论')} · {commentCount > 0 ? formatCount(commentCount) : 0}</h2>
                <span className="feed-cm-badge">{t('第 {0} 集', [String(episode?.vid_index || 1)])}</span>
              </div>
              <button type="button" className="feed-cm-close" aria-label={t('关闭评论')} onClick={() => setCommentsOpen(false)}>
                <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
              </button>
            </div>
            <div className="feed-cm-scope" role="tablist" aria-label={t('评论范围')}>
              <button type="button" role="tab" aria-selected={commentsTab !== 'reviews'}
                className={`feed-cm-scope-btn${commentsTab !== 'reviews' ? ' is-active' : ''}`}
                onClick={() => setCommentsTab('episode')}>{t('仅看本集')}</button>
              <button type="button" role="tab" aria-selected={commentsTab === 'reviews'}
                className={`feed-cm-scope-btn${commentsTab === 'reviews' ? ' is-active' : ''}`}
                onClick={() => setCommentsTab('reviews')}>{t('全剧')}</button>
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
                videoId={episode?.vid || ''}
                episodeIndex={episode?.vid_index || 1}
                title={current?.series_title || ''}
                duration={duration}
                currentTime={time}
                danmaku={danmaku}
                onSeek={value => commitSeek(value, { immediate: false, playAfter: true })}
                onNotice={showNotice}
                onCounts={counts => { setDockCommentCount(counts.episode || 0); setDockReviewCount(counts.reviews || 0); }}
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

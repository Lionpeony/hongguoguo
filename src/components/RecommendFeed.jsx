import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { SHORTCUT_ACTIONS, adjustPlaybackRate, ignoresPlaybackShortcut, readShortcuts, shortcutKey, subscribeShortcuts } from '../shortcuts';
import {
  FEED_TABS, filterDismissed, formatCount, formatTime, guessFeed, mergeFeedItems,
  normalizeFeedItem, rankRecommendedFeed, tabLabel,
} from './feed/feedModel.mjs';
const FeedComments = lazy(() => import('./feed/FeedComments'));
import CommentDanmaku, { useCommentDanmaku, DanmakuSettings } from './CommentDanmaku';
import { useDanmakuSource, writeDanmakuSource } from './danmakuSource.mjs';
import { normalizeCover } from './coverUrl.mjs';
import { CONTROLS_IDLE_MS } from './controlsIdle.mjs';
import { writeWatchAnchor } from './watchAnchor.mjs';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import VideoEnhancement, { useVideoFps } from './VideoEnhancement';
import useAudioLoudness from './useAudioLoudness';
import PlayerStatsOverlay from './PlayerStatsOverlay';
import { detectHevcSupport } from './mediaCapabilities';
import TheaterDock, { StudioWindowControls, StudioToast } from './studio/StudioUi';
import './RecommendFeed.css';
import './feed/feed-ui.css';
import './studio/studio.css';

const PREF_KEY = 'hongguo:playback-preferences';
const QUALITY_KEY = 'hongguo:online-quality';
const FIT_KEY = 'hongguo:feed-fit';
const DISMISS_KEY = 'hongguo:recommend-dismissed:v1';
const SEEN_KEY = 'hongguo:recommend-seen:v1';
const EP_CACHE_KEY = 'hongguo:recommend-ep-cache:v1';
const LIKE_KEY = 'hongguo:feed-liked:v1';

const readEpCache = () => readJson(EP_CACHE_KEY, {});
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
    window.localStorage.setItem(EP_CACHE_KEY, JSON.stringify(cache));
  } catch {}
};

const readSeenIds = () => {
  try {
    const list = JSON.parse(window.localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch { return []; }
};
const recordSeenId = (seriesId) => {
  const id = String(seriesId || '').trim();
  if (!id) return;
  try {
    const next = [id, ...readSeenIds().filter(item => item !== id)].slice(0, 80);
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(next));
  } catch {}
};
const QUALITY_OPTIONS = [
  { id: 'auto', label: '自动' },
  { id: '1080p', label: '1080P' },
  { id: '720p', label: '720P' },
  { id: 'compat', label: '兼容' },
];
const RATE_OPTIONS = Array.from({ length: 11 }, (_, index) => 0.5 + index * 0.25);
const formatRateLabel = value => `${Number(value).toFixed(2).replace(/0$/, '')}x`;
const QUALITY_MENU = ['auto', '720p', '1080p']
  .map(id => QUALITY_OPTIONS.find(option => option.id === id))
  .filter(Boolean);
const FIT_OPTIONS = [
  { id: 'contain', label: '适应' },
  { id: 'cover', label: '填充' },
  { id: 'fill', label: '拉伸' },
];

const readJson = (key, fallback) => {
  try {
    const value = JSON.parse(window.localStorage.getItem(key));
    return value ?? fallback;
  } catch { return fallback; }
};
const writeJson = (key, value) => {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch {}
};
const readPrefs = () => {
  const saved = readJson(PREF_KEY, {});
  return {
    volume: Number.isFinite(saved?.volume) && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 0.5,
    muted: saved?.muted === true,
    rate: Number.isFinite(saved?.rate) && saved.rate >= 0.5 && saved.rate <= 3 ? saved.rate : 1,
  };
};
const readQuality = () => {
  try {
    const value = window.localStorage.getItem(QUALITY_KEY);
    return QUALITY_OPTIONS.some(option => option.id === value) ? value : 'auto';
  } catch { return 'auto'; }
};
const readFit = () => {
  try {
    const value = window.localStorage.getItem(FIT_KEY);
    return FIT_OPTIONS.some(option => option.id === value) ? value : 'contain';
  } catch { return 'contain'; }
};
const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
};
const itemKey = item => String(item?.series_id || '');
const playable = episode => episode && !episode.locked && episode.vid
  && Number.isSafeInteger(episode.vid_index) && episode.vid_index > 0;

// 秒开快照：参考 hongguoTV 的 FeedStartupSnapshot —— 开屏先用上次结果秒显，
// 后台拉新再替换（后端已持久化游标/seen，刷新出来的是新内容，不会固定同一部）。
const FEED_CACHE_KEY = 'hongguo:official-feed-cache:v2';
const FEED_CACHE_TTL = 6 * 60 * 60 * 1000;
const readFeedCache = () => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(FEED_CACHE_KEY) || 'null');
    if (raw && Array.isArray(raw.items) && raw.items.length && Date.now() - (raw.ts || 0) < FEED_CACHE_TTL) return raw.items;
  } catch {}
  return null;
};
const writeFeedCache = (value) => {
  try {
    if (Array.isArray(value) && value.length) window.localStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ ts: Date.now(), items: value }));
  } catch {}
};

export default function RecommendFeed({ active = true, theaterMode = false, onTheaterModeChange, onNavigate, onOpenSearch }) {
  useLanguage();
  const { sources, revision, loading: sourcesLoading } = useMediaSources();
  const [library, setLibrary] = useState(() => {
    try { return typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [], error: '' }; }
    catch { return { items: [], error: '' }; }
  });
  const [dismissed, setDismissed] = useState(() => new Set(readJson(DISMISS_KEY, [])));
  const [tab, setTab] = useState('recommended');
  const [initialFeed] = useState(readFeedCache);
  const [items, setItems] = useState(() => initialFeed || []);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(() => !initialFeed);
  const [error, setError] = useState('');
  const [activeState, setActiveState] = useState({ status: 'idle', error: '' });
  const [detail, setDetail] = useState(null);
  const [episode, setEpisode] = useState(null);
  const [publicInfo, setPublicInfo] = useState(null);
  const [selectedVid, setSelectedVid] = useState('');
  const [introExpanded, setIntroExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const seekingRef = useRef(false);
  const [duration, setDuration] = useState(0);
  const prefs = useMemo(readPrefs, []);
  const [volume, setVolume] = useState(prefs.volume);
  const [muted, setMuted] = useState(prefs.muted);
  const [rate, setRate] = useState(prefs.rate);
  const prefWriteTimer = useRef(null);
  const [quality, setQuality] = useState(readQuality);
  const [fit] = useState(readFit);
  const [videoAspect, setVideoAspect] = useState(0);
  const [liked, setLiked] = useState(() => new Set(readJson(LIKE_KEY, [])));
  const [notice, setNotice] = useState(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTab, setCommentsTab] = useState('episode');
  const [dockCommentCount, setDockCommentCount] = useState(0);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [epDockRange, setEpDockRange] = useState(0);
  const [watchedVids, setWatchedVids] = useState(() => new Set());
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [hud, setHud] = useState(null);
  const [danmakuSettingsOpen, setDanmakuSettingsOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [hoverProgress, setHoverProgress] = useState(null);
  const [retryTick, setRetryTick] = useState(0);
  const [cloudFav, setCloudFav] = useState({ signedIn: false, ids: new Set(), busy: false });
  const [holdSpeeding, setHoldSpeeding] = useState(false);
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  useEffect(() => subscribeShortcuts(setShortcuts), []);
  const [videoEnhance, setVideoEnhance] = useState(() => {
    try { return window.localStorage.getItem('hongguo:feed-enhance:v1') === '1'; } catch { return false; }
  });
  const [statsOpen, setStatsOpen] = useState(false);
  const [streamMeta, setStreamMeta] = useState({});
  const feedEnhancement = useMemo(() => ({
    mode: videoEnhance ? 'sharpen' : 'original',
    strength: 50,
    update: patch => {
      if (patch?.mode) {
        const next = patch.mode !== 'original';
        setVideoEnhance(next);
        try { window.localStorage.setItem('hongguo:feed-enhance:v1', next ? '1' : '0'); } catch {}
      }
    },
    setStatus: () => {},
  }), [videoEnhance]);
  const [autoNext, setAutoNext] = useState(() => {
    try { return window.localStorage.getItem('hongguo:feed-autonext:v1') !== '0'; } catch { return true; }
  });
  const loadingMoreRef = useRef(false);
  const wheelLockRef = useRef(0);
  const scrollAnimUntilRef = useRef(0);
  const holdTimerRef = useRef(null);
  const keyHoldRef = useRef(false);

  const scrollRef = useRef(null);
  const videoRef = useRef(null);
  const loudness = useAudioLoudness(videoRef, active);
  const liveFps = useVideoFps(videoRef, statsOpen && active && activeState.status === 'ready');
  const preloadVideoRef = useRef(null);
  const preloadUrlRef = useRef('');
  const lastProgressRef = useRef({ key: '', at: 0 });
  const errorFallbackRef = useRef('');
  const feedRef = useRef(null);
  const detailCache = useRef(new Map());
  const pendingDetailRef = useRef(new Map());
  const streamCache = useRef(new Map());
  const pendingPrepareRef = useRef(new Map());
  const publicCache = useRef(new Map());
  const tabCache = useRef(new Map());
  const tabRef = useRef('recommended');
  const loadVersion = useRef(0);
  const loadedRevision = useRef(revision);
  const indexRef = useRef(0);
  const itemsRef = useRef([]);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const rateRef = useRef(rate);
  const qualityRef = useRef(quality);
  const resumeRef = useRef({ time: 0, playing: false });
  const selectedVidRef = useRef('');
  const preparedFromRef = useRef('');
  const noticeTimer = useRef(null);
  const hudTimer = useRef(null);
  const hideTimer = useRef(null);
  const publicVersion = useRef(0);
  const mounted = useRef(true);
  const activeRef = useRef(active);
  const prevActiveRef = useRef(false);
  const wasPlayingRef = useRef(false);
  indexRef.current = index;
  itemsRef.current = items;
  selectedVidRef.current = selectedVid;
  activeRef.current = active;
  tabRef.current = tab;

  const current = items[index] || null;
  const currentCover = normalizeCover(current?.cover || (publicInfo && String(publicInfo.series_id) === String(current?.series_id) ? publicInfo.cover : ''));
  const currentId = current ? String(current.series_id) : '';
  const localFavorite = (library.items || []).some(item => item.id === currentId && item.favorite);
  const favorite = cloudFav.signedIn ? cloudFav.ids.has(currentId) : localFavorite;
  const likedNow = liked.has(currentId);
  const commentCount = dockCommentCount || publicInfo?.reviews?.total || 0;
  const likeCount = (publicInfo?.like_count || 0) + (likedNow ? 1 : 0);
  const favoriteCount = (publicInfo?.favorite_count || 0) + (favorite ? 1 : 0);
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
      try { window.localStorage.setItem('hongguo:feed-autonext:v1', next ? '1' : '0'); } catch {}
      showNotice(next ? '已开启完播自动连播' : '已切换为单集循环');
      return next;
    });
  }, [showNotice]);

  const anyPop = qualityOpen || rateOpen || danmakuSettingsOpen;
  const anyOverlayOpen = anyPop || episodesOpen || commentsOpen;
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = anyOverlayOpen;
  const playingRef = useRef(false);
  playingRef.current = playing;
  const fullscreenRef = useRef(false);
  fullscreenRef.current = fullscreen;
  const immersiveViewRef = useRef(false);
  immersiveViewRef.current = Boolean(theaterMode || fullscreen);
  const clearHideTimer = useCallback(() => { clearTimeout(hideTimer.current); hideTimer.current = null; }, []);
  const showChrome = useCallback(() => {
    clearHideTimer();
    setChromeVisible(true);
  }, [clearHideTimer]);
  const hideChrome = useCallback(() => {
    if (anyOverlayOpen) return;
    clearHideTimer();
    if (immersiveViewRef.current) setChromeVisible(false);
  }, [anyOverlayOpen, clearHideTimer]);
  // 沉浸模式（窗口全集或系统全屏）下鼠标静止自动隐藏顶/底栏，避免遮挡字幕
  const hideChromeSoon = useCallback((ms = CONTROLS_IDLE_MS) => {
    clearHideTimer();
    if (!immersiveViewRef.current) return;
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      if (overlayOpenRef.current || !playingRef.current || !immersiveViewRef.current) return;
      setChromeVisible(false);
    }, ms);
  }, [clearHideTimer]);

  useEffect(() => () => {
    clearHideTimer();
    clearTimeout(noticeTimer.current);
    clearTimeout(hudTimer.current);
  }, [clearHideTimer]);
  useEffect(() => {
    clearHideTimer();
    setChromeVisible(true);
    if ((theaterMode || fullscreen) && playing && !anyOverlayOpen) hideChromeSoon();
  }, [anyOverlayOpen, loading, activeState.status, playing, fullscreen, theaterMode, clearHideTimer, hideChromeSoon]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // 诊断：打印首屏数据/片源就绪时间（[BootR] 会被主进程转发到终端）。
  useEffect(() => {
    try { console.log('[BootR] feed items', items.length, 'status', activeState.status, Math.round(performance.now())); } catch (_) {}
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
        const res = await window.electronAPI.getAccountFavorites({ refresh });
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
      } catch {}
    };
    syncCloud(false);
    const unsub = window.electronAPI.onAccountUpdated?.(() => { void syncCloud(true); });
    const immersiveView = theaterMode || fullscreen;
  const qualityLabel = QUALITY_OPTIONS.find(option => option.id === quality)?.label || t('自动');
  const epRangesCount = Math.max(1, Math.ceil(episodesList.length / 20));
  const upNextRemain = theaterMode && autoNext && nextEpisode && !upNextDismissed && activeState.status === 'ready' && duration >= 15 && duration - displayTime > 0 && duration - displayTime <= 5
    ? Math.max(1, Math.ceil(duration - displayTime))
    : null;
  const showAmbientBackdrop = Boolean(currentCover && videoAspect > 0 && videoAspect < 1.15 && fit === 'contain');

  return () => { cancelled = true; unsub?.(); };
  }, [active]);

  useEffect(() => {
    const onChange = () => {
      const on = Boolean(document.fullscreenElement);
      fullscreenRef.current = on;
      setFullscreen(on);
      setChromeVisible(true);
      if (on) hideChromeSoon();
    };
    document.addEventListener('fullscreenchange', onChange);
    const immersiveView = theaterMode || fullscreen;
  const qualityLabel = QUALITY_OPTIONS.find(option => option.id === quality)?.label || t('自动');
  const epRangesCount = Math.max(1, Math.ceil(episodesList.length / 20));
  const upNextRemain = theaterMode && autoNext && nextEpisode && !upNextDismissed && activeState.status === 'ready' && duration >= 15 && duration - displayTime > 0 && duration - displayTime <= 5
    ? Math.max(1, Math.ceil(duration - displayTime))
    : null;
  const showAmbientBackdrop = Boolean(currentCover && videoAspect > 0 && videoAspect < 1.15 && fit === 'contain');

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
  useEffect(() => () => {
    clearTimeout(prefWriteTimer.current);
    writeJson(PREF_KEY, { volume: volumeRef.current, muted: mutedRef.current, rate: rateRef.current });
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(QUALITY_KEY, quality); } catch {}
  }, [quality]);
  useEffect(() => {
    try { window.localStorage.setItem(FIT_KEY, fit); } catch {}
    const cinematic = commentsOpen && videoAspect >= 1.2 && fit === 'contain';
    if (videoRef.current) videoRef.current.style.objectFit = cinematic ? 'cover' : fit;
  }, [fit, commentsOpen, videoAspect]);
  useEffect(() => { writeJson(DISMISS_KEY, [...dismissed]); }, [dismissed]);
  useEffect(() => { writeJson(LIKE_KEY, [...liked]); }, [liked]);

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

  useEffect(() => () => { releaseAll(); }, [releaseAll]);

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

  const prepare = useCallback(async (item, options = {}) => {
    const id = itemKey(item);
    const chosenQuality = options.quality || qualityRef.current;
    const cachedEp = !options.vid && !options.episode && !detailCache.current.has(id) ? readEpCache()[id] : null;

    if (cachedEp?.vid && cachedEp?.vid_index) {
      const fastKey = `${id}:${cachedEp.vid}:${chosenQuality}`;
      const existingFast = streamCache.current.get(fastKey);
      if (existingFast && detailCache.current.has(id)) {
        const data = detailCache.current.get(id);
        const chosen = (data.episodes || []).find(ep => String(ep.vid) === String(cachedEp.vid)) || cachedEp;
        return { detail: data, episode: chosen, entry: existingFast };
      }
      if (!pendingPrepareRef.current.has(fastKey)) {
        const fastTask = (async () => {
          const requestId = crypto.randomUUID();
          const detailPromise = ensureDetail(item);
          const playPromise = withTimeout(window.electronAPI.prepareOnlinePlay({
            requestId,
            vid: cachedEp.vid,
            seriesId: id,
            vidIndex: cachedEp.vid_index,
            contentType: item.content_type || cachedEp.content_type || '',
            quality: chosenQuality,
            allowLowerQuality: true,
            hevcSupported: detectHevcSupport(),
            prefetch: options.prefetch === true,
          }), 60000, '准备片源超时');
          try {
            const [data, prepared] = await Promise.all([detailPromise, playPromise]);
            if (prepared?.success) {
              const chosen = (data.episodes || []).find(ep => String(ep.vid) === String(cachedEp.vid)) || firstPlayable(data) || cachedEp;
              const entry = {
                requestId, streamId: prepared.streamId, url: prepared.url, key: fastKey, quality: chosenQuality, vid: cachedEp.vid,
                codec: prepared.codec || '', sourceProvider: prepared.sourceProvider || '',
                resolvedQuality: prepared.quality || '', width: Number(prepared.width) || 0, height: Number(prepared.height) || 0,
                cached: prepared.cached === true, streaming: prepared.streaming === true,
              };
              streamCache.current.set(fastKey, entry);
              return { detail: data, episode: chosen, entry };
            }
          } catch {}
          // Fallback to normal serial resolution if cached vid failed
          const data = await detailPromise;
          const chosen = firstPlayable(data);
          if (!playable(chosen)) throw new Error('暂无可播放分集');
          const fallbackReqId = crypto.randomUUID();
          const prepared = await withTimeout(window.electronAPI.prepareOnlinePlay({
            requestId: fallbackReqId,
            vid: chosen.vid,
            seriesId: id,
            vidIndex: chosen.vid_index,
            contentType: item.content_type || chosen.content_type || '',
            quality: chosenQuality,
            allowLowerQuality: true,
            hevcSupported: detectHevcSupport(),
            prefetch: options.prefetch === true,
          }), 60000, '准备片源超时');
          if (!prepared?.success) throw new Error(prepared?.error || '准备片源失败');
          const fbKey = `${id}:${chosen.vid}:${chosenQuality}`;
          const entry = {
            requestId: fallbackReqId, streamId: prepared.streamId, url: prepared.url, key: fbKey, quality: chosenQuality, vid: chosen.vid,
            codec: prepared.codec || '', sourceProvider: prepared.sourceProvider || '',
            resolvedQuality: prepared.quality || '', width: Number(prepared.width) || 0, height: Number(prepared.height) || 0,
            cached: prepared.cached === true, streaming: prepared.streaming === true,
          };
          streamCache.current.set(fbKey, entry);
          return { detail: data, episode: chosen, entry };
        })().finally(() => {
          pendingPrepareRef.current.delete(fastKey);
        });
        pendingPrepareRef.current.set(fastKey, fastTask);
      }
      return pendingPrepareRef.current.get(fastKey);
    }

    const data = await ensureDetail(item);
    let chosen = options.vid
      ? (data.episodes || []).find(ep => String(ep.vid) === String(options.vid))
      : (options.episode || firstPlayable(data));
    if (!playable(chosen) && options.vid) chosen = options.episode || firstPlayable(data);
    if (!playable(chosen)) throw new Error('暂无可播放分集');
    const key = `${id}:${chosen.vid}:${chosenQuality}`;
    const existing = streamCache.current.get(key);
    if (existing) return { detail: data, episode: chosen, entry: existing };
    if (pendingPrepareRef.current.has(key)) return pendingPrepareRef.current.get(key);
    const task = (async () => {
      const requestId = crypto.randomUUID();
      const prepared = await withTimeout(window.electronAPI.prepareOnlinePlay({
        requestId,
        vid: chosen.vid,
        seriesId: id,
        vidIndex: chosen.vid_index,
        contentType: item.content_type || chosen.content_type || '',
        quality: chosenQuality,
        allowLowerQuality: true,
        hevcSupported: detectHevcSupport(),
        prefetch: options.prefetch === true,
      }), 60000, '准备片源超时');
      if (!prepared?.success) throw new Error(prepared?.error || '准备片源失败');
      const entry = {
        requestId, streamId: prepared.streamId, url: prepared.url, key, quality: chosenQuality, vid: chosen.vid,
        codec: prepared.codec || '', sourceProvider: prepared.sourceProvider || '',
        resolvedQuality: prepared.quality || '', width: Number(prepared.width) || 0, height: Number(prepared.height) || 0,
        cached: prepared.cached === true, streaming: prepared.streaming === true,
      };
      streamCache.current.set(key, entry);
      return { detail: data, episode: chosen, entry };
    })().finally(() => {
      pendingPrepareRef.current.delete(key);
    });
    pendingPrepareRef.current.set(key, task);
    return task;
  }, [ensureDetail, firstPlayable]);

  const trimStreams = useCallback(keepKeys => {
    for (const [key, entry] of streamCache.current) {
      if (keepKeys.includes(key)) continue;
      releaseEntry(entry);
      streamCache.current.delete(key);
    }
  }, [releaseEntry]);

  const loadPublic = useCallback(async (item, ep) => {
    if (!item) return;
    const id = itemKey(item);
    const key = `${id}:series`;
    const cached = publicCache.current.get(key);
    if (cached && cached.expires > Date.now()) { setPublicInfo(cached.value); return; }
    const version = ++publicVersion.current;
    try {
      const value = await window.electronAPI.getPublicDetails(id);
      if (!mounted.current || version !== publicVersion.current) return;
      if (value?.success) {
        publicCache.current.set(key, { expires: Date.now() + 30000, value });
        if (publicCache.current.size > 60) publicCache.current.delete(publicCache.current.keys().next().value);
        setPublicInfo(value);
      }
    } catch {}
  }, []);

  const fetchBrowse = useCallback(async (source, categories, page, force = false) => {
    for (const category of categories) {
      try {
        const result = await withTimeout(window.electronAPI.browseList({
          source: source.id, category, page, forceRefresh: Boolean(force),
        }), 9000, '推荐加载超时');
        if (result?.success && Array.isArray(result.results) && result.results.length) {
          return result.results.map(item => normalizeFeedItem({ ...item, source: source.id }, source.id)).filter(Boolean);
        }
      } catch { /* try the next category/source */ }
    }
    return [];
  }, []);

  // 官方「猜你喜欢」流：App 书城 tab/v1 + cell/change/v1，服务端负责个性化与游标续刷。
  const fetchOfficialFeed = useCallback(async (count, reset = false) => {
    try {
      const result = await withTimeout(
        window.electronAPI.getRecommendFeed?.({ count, reset: Boolean(reset) }),
        15000,
        '推荐加载超时',
      );
      if (!result?.success || !Array.isArray(result.items) || !result.items.length) return null;
      return result.items.map(item => normalizeFeedItem({ ...item, source: 'hongguo' }, 'hongguo')).filter(Boolean);
    } catch { return null; }
  }, []);

  const loadTab = useCallback(async (nextTab, options = {}) => {
    const cached = tabCache.current.get(nextTab);
    if (!options.force && cached && cached.revision === revision) {
      if (indexRef.current === 0 && items.length && items[0]?.series_id === cached.items[0]?.series_id) {
        return cached.items;
      }
      videoRef.current?.pause();
      videoRef.current?.removeAttribute('src');
      videoRef.current?.load();
      releaseAll();
      setItems(cached.items);
      setIndex(0);
      indexRef.current = 0;
      setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
      setActiveState({ status: 'idle', error: '' });
      setLoading(false);
      scrollRef.current?.scrollTo({ top: 0 });
      return cached.items;
    }
    const seenIds = readSeenIds();
    const localWatchedIds = (library.items || []).map(item => String(item.id || item.series_id || ''));
    const preferredTags = (library.items || []).flatMap(item => Array.isArray(item.tags) ? item.tags : []);
    const version = ++loadVersion.current;
    if (!(nextTab === 'recommended' && initialFeed && initialFeed.length)) setLoading(true);
    setError('');
    setActiveState({ status: 'idle', error: '' });
    const video = videoRef.current;
    video?.pause();
    video?.removeAttribute('src');
    video?.load();
    releaseAll();
    const list = sources.length ? sources : [{ id: 'hongguo', label: '红果短剧' }];
    const localItems = mergeFeedItems(library.items || []);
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
        if (nextTab === 'recommended') {
          // 优先走官方「猜你喜欢」流：服务端个性化排序，会话游标跨批次续刷。
          const official = await fetchOfficialFeed(12, Boolean(options.force));
          if (version !== loadVersion.current) return [];
          if (official && official.length) {
            // 看过的排后面：首屏优先显示没看过的，避免每次打开都是同一部。
            const seenSet = new Set(seenIds);
            const unseen = official.filter(item => !seenSet.has(itemKey(item)));
            next = unseen.length ? mergeFeedItems(unseen, official) : official;
          } else {
            // 官方流不可用（网络/接口变化）时回退到分类逛片池排序，首屏始终有内容。
            const primarySource = list.find(source => source.id === 'hongguo') || list[0];
            const hotPage = 1 + Math.floor(Math.random() * 2);
            const realPage = 1 + Math.floor(Math.random() * 3);
            const comicPage = 1 + Math.floor(Math.random() * 2);
            const [historyRes, ...primaryPages] = await Promise.all([
              window.electronAPI.getWatchHistory?.().catch?.(() => null) || null,
              fetchBrowse(primarySource, ['hot-drama'], hotPage, options.force),
              fetchBrowse(primarySource, ['real-drama'], realPage, options.force),
              fetchBrowse(primarySource, ['comic-drama'], comicPage, options.force),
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
              const fallbackPages = await Promise.all(list.map(source => fetchBrowse(source, ['hot-drama', 'real-drama', 'comic-drama'], 1, options.force)));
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
      next = filterDismissed(next, dismissed).slice(0, 30);
      const state = {
        revision, items: next, page: 1,
        done: nextTab === 'recommended' ? false : next.length === 0 || nextTab === 'following' || nextTab === 'guess',
        tab: nextTab,
      };
      tabCache.current.set(nextTab, state);
      setItems(next);
      if (nextTab === 'recommended' && next.length) writeFeedCache(next);
      setIndex(0);
      indexRef.current = 0;
      setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
      setActiveState({ status: 'idle', error: '' });
      scrollRef.current?.scrollTo({ top: 0 });
      if (!next.length) setError(nextTab === 'following' ? '还没有关注或本机收藏的剧集。' : '暂时没有拿到推荐片单，请刷新重试。');
      return next;
    } catch (cause) {
      if (version === loadVersion.current) setError(cause.message || '推荐加载失败');
      return [];
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [dismissed, fetchBrowse, fetchOfficialFeed, library.items, releaseAll, revision, sources]);

  const loadMore = useCallback(async () => {
    const state = tabCache.current.get(tab);
    if (loadingMoreRef.current || !state || state.done || !['comic', 'real', 'ai', 'recommended'].includes(tab)) return;
    loadingMoreRef.current = true;
    try {
      if (tab === 'recommended') {
        // 官方流续刷：会话游标 + filter_ids 由主进程负责，若本批全重复则自动回退分类逛片池，绝不提前锁死 done。
        const official = await fetchOfficialFeed(10);
        if (tabRef.current !== tab) return;
        if (official && official.length) {
          const merged = filterDismissed(mergeFeedItems(state.items, official), dismissed);
          const added = merged.length - state.items.length;
          if (added > 0) {
            tabCache.current.set(tab, { ...state, items: merged, done: false });
            setItems(merged);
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
      // 用户可能在分页请求期间切走：不要把旧 tab 的列表写进当前画面。
      if (tabRef.current !== tab) return;
      const freshItems = tab === 'recommended' ? pages.flat(2) : pages.flat();
      const fresh = filterDismissed(mergeFeedItems(freshItems), dismissed);
      const merged = filterDismissed(mergeFeedItems(state.items, fresh), dismissed);
      const added = merged.length - state.items.length;
      const emptyStreak = added === 0 ? (state.emptyStreak || 0) + 1 : 0;
      const nextState = { ...state, items: merged, page, emptyStreak, done: emptyStreak >= 3 };
      tabCache.current.set(tab, nextState);
      if (added > 0) setItems(merged);
    } finally {
      loadingMoreRef.current = false;
    }
  }, [dismissed, fetchBrowse, fetchOfficialFeed, sources, tab]);

  const sourceSig = useMemo(() => sources.map(s => s.id).join(','), [sources]);
  const loadedSourceSig = useRef(sourceSig);
  useEffect(() => {
    if (!active) { prevActiveRef.current = false; return; }
    if (sourcesLoading) return;
    const wasInactive = !prevActiveRef.current;
    prevActiveRef.current = true;
    if (loadedRevision.current !== revision) {
      loadedRevision.current = revision;
      const sigChanged = loadedSourceSig.current !== sourceSig;
      loadedSourceSig.current = sourceSig;
      if (sigChanged) {
        tabCache.current.clear();
        loadTab(tab, { force: true });
        return;
      }
    }
    if (wasInactive) {
      const cached = tabCache.current.get(tab);
      if (cached && Array.isArray(cached.items) && cached.items.length) return;
    }
    // 仍显示"原始快照"时，挂载/返回不自动替换，避免刷新回更少条目造成跳动；新内容走滚动续刷或点「刷新」。
    if (tab === 'recommended' && initialFeed && itemsRef.current === initialFeed) {
      // 用快照初始化分页缓存，保证滚动续刷(loadMore)能工作（否则没有 state 会被跳过）。
      if (!tabCache.current.has('recommended')) {
        tabCache.current.set('recommended', { revision, items: initialFeed, page: 1, done: false, tab: 'recommended' });
      }
      return;
    }
    loadTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sourcesLoading, revision, sourceSig, tab]);

  useEffect(() => {
    if (!activeRef.current || !current) return undefined;
    let cancelled = false;
    const video = videoRef.current;
    video?.pause();
    video?.removeAttribute('src');
    video?.load();
    setPlaying(false);
    setTime(0);
    setDuration(0);
    setDetail(null);
    setEpisode(null);
    setPublicInfo(null);
    setActiveState({ status: 'preparing', error: '' });
    errorFallbackRef.current = '';
    const sameItem = preparedFromRef.current === currentId;
    const wantedVid = sameItem ? selectedVidRef.current : '';
    if (!sameItem) setSelectedVid('');
    preparedFromRef.current = currentId;
    const next = items[index + 1];
    const resume = resumeRef.current;
    resumeRef.current = { time: 0, playing: false };
    (async () => {
      try {
        const prepared = await prepare(current, { quality: qualityRef.current, vid: wantedVid || undefined });
        if (cancelled) return;
        setDetail(prepared.detail);
        setEpisode(prepared.episode);
        setSelectedVid(String(prepared.episode.vid));
        setStreamMeta({
          codec: prepared.entry.codec || '',
          sourceProvider: prepared.entry.sourceProvider || '',
          quality: prepared.entry.resolvedQuality || prepared.entry.quality || '',
          width: prepared.entry.width || 0,
          height: prepared.entry.height || 0,
          cached: prepared.entry.cached === true,
          streaming: prepared.entry.streaming === true,
        });
        recordSeenId(current.series_id);
        const v = videoRef.current;
        if (v) {
          v.poster = '';
          v.src = prepared.entry.url;
          v.muted = mutedRef.current || volumeRef.current === 0;
          v.volume = volumeRef.current;
          v.playbackRate = rateRef.current;
          v.style.objectFit = fit;
          const seek = Number.isFinite(resume.time) && resume.time > 0 ? resume.time : 0;
          const markReady = () => {
            if (!cancelled) setActiveState({ status: 'ready', error: '' });
          };
          const onLoadedMeta = () => {
            v.removeEventListener('loadedmetadata', onLoadedMeta);
            if (seek > 0) { try { v.currentTime = seek; } catch {} }
          };
          const onLoadedData = () => {
            v.removeEventListener('loadeddata', onLoadedData);
            markReady();
          };
          v.addEventListener('loadedmetadata', onLoadedMeta);
          v.addEventListener('loadeddata', onLoadedData);
          v.load();
          v.play().catch(() => {});
          if (v.readyState >= 2) markReady();
        } else {
          setActiveState({ status: 'ready', error: '' });
        }
        loadPublic(current, prepared.episode);
        const nextTwo = [items[index + 1], items[index + 2]].filter(Boolean);
        // 顺带预热下一部封面，滑动时海报不再等图片请求。
        nextTwo.forEach(item => {
          const src = normalizeCover(item.cover);
          if (!src) return;
          const image = new Image();
          image.decoding = 'async';
          image.src = src;
        });
        nextTwo.forEach((upcoming, offset) => {
          prepare(upcoming, { quality: qualityRef.current, prefetch: offset === 0 })
            .then(res => { if (offset === 0 && !cancelled && res?.entry?.url) warmVideoUrl(res.entry.url); })
            .catch(() => {});
        });
        const keep = [`${currentId}:${prepared.episode.vid}:${prepared.entry.quality}`];
        const neighborItems = [items[index - 1], ...nextTwo].filter(Boolean);
        for (const neighbor of neighborItems) {
          const nextDetail = detailCache.current.get(itemKey(neighbor));
          const nextEp = nextDetail ? firstPlayable(nextDetail) : null;
          if (nextEp) keep.push(`${itemKey(neighbor)}:${nextEp.vid}:${qualityRef.current}`);
        }
        trimStreams(keep);
      } catch (cause) {
        if (!cancelled) setActiveState({ status: 'error', error: cause.message || '准备失败' });
      }
    })();
    return () => {
      cancelled = true;
      videoRef.current?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, index, retryTick, quality]);

  useEffect(() => {
    if (!active || !current || !selectedVid || !detail) return undefined;
    const eps = detail.episodes || [];
    const epIdx = eps.findIndex(item => String(item.vid) === String(selectedVid));
    const ep = epIdx >= 0 ? eps[epIdx] : null;
    if (!ep || !playable(ep) || String(episode?.vid || '') === String(ep.vid)) return undefined;
    let cancelled = false;
    setActiveState({ status: 'preparing', error: '' });
    errorFallbackRef.current = '';
    (async () => {
      try {
        const prepared = await prepare(current, { vid: ep.vid, quality: qualityRef.current });
        if (cancelled) return;
        setEpisode(prepared.episode);
        const v = videoRef.current;
        if (v) {
          v.pause();
          v.src = prepared.entry.url;
          v.muted = mutedRef.current || volumeRef.current === 0;
          v.volume = volumeRef.current;
          v.playbackRate = rateRef.current;
          v.style.objectFit = fit;
          const markReady = () => { if (!cancelled) setActiveState({ status: 'ready', error: '' }); };
          const onLoadedData = () => { v.removeEventListener('loadeddata', onLoadedData); markReady(); };
          v.addEventListener('loadeddata', onLoadedData);
          v.load();
          v.play().catch(() => {});
          if (v.readyState >= 2) markReady();
        } else {
          setActiveState({ status: 'ready', error: '' });
        }
        loadPublic(current, prepared.episode);
        const nextEp = eps.slice(epIdx + 1).find(playable);
        if (nextEp) {
          prepare(current, { vid: nextEp.vid, quality: qualityRef.current, prefetch: true })
            .then(res => { if (!cancelled && res?.entry?.url) warmVideoUrl(res.entry.url); })
            .catch(() => {});
        }
      } catch (cause) {
        if (!cancelled) setActiveState({ status: 'error', error: cause.message || '切换分集失败' });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVid, detail, currentId, active]);

  const reportProgress = useCallback((video, ep, force = false) => {
    if (!currentId || !ep?.vid || !video || video.currentTime < 3) return;
    const key = `${currentId}:${ep.vid}`;
    setWatchedVids(prev => (prev.has(key) ? prev : new Set(prev).add(key)));
    const now = Date.now();
    if (!force && lastProgressRef.current.key === key && now - lastProgressRef.current.at < 12000) return;
    lastProgressRef.current = { key, at: now };
    window.electronAPI?.uploadAccountProgress?.({
      seriesId: currentId,
      vid: ep.vid,
      vidIndex: ep.vid_index || 1,
      currentTime: video.currentTime,
      duration: video.duration || 0,
      episodeCount: total,
    }).catch?.(() => {});
  }, [currentId, total]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => showNotice('暂时无法播放，请在剧库打开'));
    else video.pause();
  }, [showNotice]);

  const episodesList = detail?.episodes || [];
  const currentEpPos = episodesList.findIndex(ep => String(ep.vid) === String(episode?.vid || ''));
  const nextEpisode = currentEpPos >= 0 ? episodesList.slice(currentEpPos + 1).find(playable) : null;
  const prevEpisode = currentEpPos > 0 ? [...episodesList.slice(0, currentEpPos)].reverse().find(playable) : null;

  useEffect(() => {
    setUpNextDismissed(false);
    setIntroExpanded(false);
    if (currentEpPos >= 0) setEpDockRange(Math.floor(currentEpPos / 20));
  }, [currentId, episode?.vid, currentEpPos]);

  const enterTheaterMode = useCallback(() => {
    onTheaterModeChange?.(true);
    if (nextEpisode && current) {
      prepare(current, { vid: nextEpisode.vid, quality: qualityRef.current, prefetch: true }).catch(() => {});
    }
  }, [onTheaterModeChange, nextEpisode, current, prepare]);

  const exitTheaterMode = useCallback(() => {
    setEpisodesOpen(false);
    onTheaterModeChange?.(false);
  }, [onTheaterModeChange]);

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
    scrollAnimUntilRef.current = Date.now() + 450;
    element.scrollTo({ top: target * element.clientHeight, behavior: 'smooth' });
    setIndex(target);
    indexRef.current = target;
    if (target >= items.length - 4) loadMore();
  }, [items.length, loadMore, theaterMode]);

  const handleScroll = useCallback(() => {
    if (Date.now() < scrollAnimUntilRef.current) return;
    const element = scrollRef.current;
    if (!element || !items.length) return;
    const next = Math.round(element.scrollTop / Math.max(1, element.clientHeight));
    if (next !== indexRef.current && next >= 0 && next < items.length) {
      setIndex(next);
      indexRef.current = next;
    }
  }, [items.length]);

  useEffect(() => {
    if (items.length && index >= items.length - 4) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, items.length]);

  const changeVolume = useCallback(value => {
    const next = Math.max(0, Math.min(1, Number(value) / 100));
    setVolume(next);
    setMuted(next === 0);
    const video = videoRef.current;
    if (video) { video.volume = next; video.muted = next === 0; }
  }, []);

  const toggleMuted = useCallback(() => {
    const video = videoRef.current;
    const next = video ? !video.muted : !muted;
    if (video) {
      if (!next && video.volume === 0) { video.volume = 0.5; setVolume(0.5); }
      video.muted = next;
    }
    setMuted(next);
    showHud(next ? 'volume_off' : 'volume_up', next ? t('已静音') : `${Math.round((video?.volume ?? volumeRef.current) * 100)}%`);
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
    resumeRef.current = { time: video && Number.isFinite(video.currentTime) ? video.currentTime : 0, playing: video ? !video.paused : false };
    setQuality(next);
    setQualityOpen(false);
  }, [quality]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await feedRef.current?.requestFullscreen();
    } catch { showNotice('全屏切换失败'); }
  }, [showNotice]);

  const toggleFavorite = async () => {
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
        if (qualityOpen || rateOpen || danmakuSettingsOpen) {
          event.preventDefault();
          setQualityOpen(false);
          setRateOpen(false);
          setDanmakuSettingsOpen(false);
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
        if (action.id === 'next') {
          if (theaterMode) playNextEpisode();
          else goTo(indexRef.current + 1);
          return;
        }
        if (action.id === 'previous') {
          if (theaterMode) playPrevEpisode();
          else goTo(indexRef.current - 1);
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
            const next = Math.min(video.duration, (video.currentTime || 0) + 5);
            video.currentTime = next;
            setTime(next);
          }
          return;
        }
        if (action.id === 'backward') {
          if (video) {
            const next = Math.max(0, (video.currentTime || 0) - 5);
            video.currentTime = next;
            setTime(next);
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
    active, commentsOpen, episodesOpen, playing, anyOverlayOpen, theaterMode,
    qualityOpen, rateOpen, danmakuSettingsOpen, shortcuts, goTo, togglePlay,
    toggleMuted, toggleFullscreen, toggleAutoNext, changeRate, exitTheaterMode,
    playNextEpisode, playPrevEpisode, showChrome, hideChromeSoon, clearHideTimer,
  ]);

  const toggleLike = () => {
    if (!currentId) return;
    setLiked(prev => {
      const next = new Set(prev);
      if (next.has(currentId)) next.delete(currentId);
      else next.add(currentId);
      return next;
    });
  };

  const dismissCurrent = () => {
    if (!current) return;
    const removed = { item: current, index };
    setDismissed(prev => new Set(prev).add(currentId));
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

  const openInLibrary = useCallback(async () => {
    if (!current) return;
    const watched = Number(videoRef.current?.currentTime) || 0;
    try {
      const result = await window.electronAPI.playSeries({
        seriesId: currentId,
        vidIndex: episode?.vid_index || 1,
        resume: false,
        startTime: watched >= 5 ? watched : 0,
      });
      if (!result?.success) throw new Error(result?.error || '打开剧库失败');
    } catch (cause) { showNotice(cause.message || '打开剧库失败'); }
  }, [current, currentId, episode, showNotice]);

  const retry = () => {
    const key = `${currentId}:${episode?.vid || ''}:${qualityRef.current}`;
    const entry = streamCache.current.get(key);
    if (entry) { releaseEntry(entry); streamCache.current.delete(key); }
    setRetryTick(value => value + 1);
  };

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
    const at = FEED_TABS.findIndex(item => item.id === tab);
    const next = (at + (event.key === 'ArrowRight' ? 1 : -1) + FEED_TABS.length) % FEED_TABS.length;
    setTab(FEED_TABS[next].id);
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
  const qualityLabel = QUALITY_OPTIONS.find(option => option.id === quality)?.label || t('自动');
  const epRangesCount = Math.max(1, Math.ceil(episodesList.length / 20));
  const upNextRemain = theaterMode && autoNext && nextEpisode && !upNextDismissed && activeState.status === 'ready' && duration >= 15 && duration - displayTime > 0 && duration - displayTime <= 5
    ? Math.max(1, Math.ceil(duration - displayTime))
    : null;
  const showAmbientBackdrop = Boolean(currentCover && videoAspect > 0 && videoAspect < 1.15 && fit === 'contain');

  return (
    <div
      ref={feedRef}
      className={`recommend-feed studio-feed ${fullscreen ? 'is-fullscreen' : ''} ${chromeVisible ? '' : 'is-chrome-hidden'} ${immersiveView && !chromeVisible ? 'cursor-none' : ''}`}
      aria-label={t('推荐视频')}
      onPointerEnter={event => { showChrome(); if (event.pointerType !== 'touch') hideChromeSoon(); }}
      onPointerMove={event => { if (event.pointerType !== 'touch') { showChrome(); hideChromeSoon(); } }}
      onPointerLeave={() => { if (fullscreenRef.current) hideChromeSoon(600); }}
      onWheel={event => {
        if (anyOverlayOpen) return;
        if (event.target.closest?.('input, textarea, [role="dialog"], .feed-pop, .feed-comments, .theater-dock')) return;
        const dy = event.deltaY;
        if (Math.abs(dy) < 12) return;
        event.preventDefault();
        const now = Date.now();
        if (now - wheelLockRef.current < 360) return;
        wheelLockRef.current = now;
        if (theaterMode) {
          if (dy > 0) playNextEpisode();
          else playPrevEpisode();
        } else {
          goTo(indexRef.current + (dy > 0 ? 1 : -1));
        }
      }}
    >
      <div
        className="relative flex-1 h-full min-w-0 overflow-hidden transition-all duration-300 ease-out"
        id="feed-stage"
        onPointerLeave={stopHoldSpeed}
        onPointerDown={event => {
          if (event.button === 0 && !event.target.closest?.('button, input, a, [role="dialog"], header, footer')) {
            clearTimeout(holdTimerRef.current);
            holdTimerRef.current = setTimeout(() => {
              const video = videoRef.current;
              if (video && !video.paused) {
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
          className={`studio-drag-region absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-4 bg-gradient-to-b from-black/75 via-black/30 to-transparent pt-3.5 pb-8 px-6 transition-all duration-300 ${immersiveView && !chromeVisible ? 'opacity-0 -translate-y-2 pointer-events-none' : 'opacity-100 translate-y-0'}`}>
          {immersiveView ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                aria-label={t(theaterMode ? '退出窗口全集' : '退出全屏')}
                title={t(theaterMode ? '退出窗口全集' : '退出全屏')}
                onClick={() => (fullscreen ? toggleFullscreen() : exitTheaterMode())}
                className="studio-no-drag w-8 h-8 rounded-[9999px] bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.06] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[17px]">arrow_back</span>
              </button>
            </div>
          ) : (
            <nav aria-label={t('推荐分类')} className="studio-no-drag inline-flex items-center gap-1 p-1 rounded-[9999px] bg-white/[0.05] border border-white/[0.06]" onKeyDown={tabKeyboard}>
              {FEED_TABS.map(entry => (
                <button key={entry.id} type="button" aria-current={tab === entry.id ? 'true' : undefined}
                  className={`channel-tab px-3.5 py-1 rounded-[9999px] text-xs transition-colors cursor-pointer ${tab === entry.id
                    ? 'font-semibold bg-white text-[#111113]'
                    : 'font-medium text-white/60 hover:text-white'}`}
                  onClick={() => setTab(entry.id)}>
                  {t(entry.label)}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-2.5 shrink-0 studio-no-drag">
            <button type="button" aria-label={t('刷新推荐')} title={t('刷新推荐')}
              className="inline-flex items-center justify-center w-7 h-7 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
              onClick={() => loadTab(tab, { force: true })}>
              <span className={`material-symbols-outlined text-[18px]${loading ? ' animate-spin' : ''}`}>refresh</span>
            </button>
            <button type="button" role="switch" aria-checked={autoNext} aria-label={t('自动连播')}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[9999px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] text-xs text-white/80 transition-colors cursor-pointer"
              onClick={toggleAutoNext}>
              <span className="text-[11px] text-white/65">{t('连播')}</span>
              <span className={`relative inline-flex items-center w-7 h-4 rounded-[9999px] transition-colors ${autoNext ? 'bg-white/90' : 'bg-white/20'}`}>
                <span className={`inline-block w-3 h-3 rounded-[9999px] transition-transform ${autoNext ? 'bg-[#111113] translate-x-3.5' : 'bg-white translate-x-0.5'}`} />
              </span>
            </button>
            <div className="w-px h-4 bg-white/10 mx-0.5" />
            <StudioWindowControls />
          </div>
        </header>

        {/* 满屏无边框视频舞台 */}
        <div className="feed-media bg-[#09090b]">
          {showAmbientBackdrop && (
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.07] blur-3xl scale-105 saturate-50 bg-center bg-cover transition-opacity duration-500"
              style={{ backgroundImage: `url("${currentCover}")` }}
              aria-hidden="true"
            />
          )}
          {activeState.status === 'error' && currentCover && (
            <div className="feed-poster" style={{ backgroundImage: `url("${currentCover}")` }} aria-hidden="true" />
          )}
          <div className="feed-side-scrim" aria-hidden="true" />
          <video
            ref={preloadVideoRef}
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            className="pointer-events-none fixed w-0 h-0 opacity-0"
          />
          <video
            ref={videoRef}
            crossOrigin="anonymous"
            className={`feed-video${videoEnhance ? ' is-enhanced' : ''} transition-opacity duration-200 ${activeState.status === 'ready' ? 'opacity-100' : theaterMode && activeState.status !== 'error' ? 'opacity-45' : 'opacity-0'}`}
            style={{ objectFit: commentsOpen && videoAspect >= 1.2 && fit === 'contain' ? 'cover' : fit }}
            playsInline
            muted={muted}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false);
              reportProgress(videoRef.current, episode, true);
            }}
            onTimeUpdate={event => {
              const video = event.currentTarget;
              if (!seekingRef.current) setTime(video.currentTime || 0);
              reportProgress(video, episode, false);
            }}
            onLoadedMetadata={event => {
              const video = event.currentTarget;
              setDuration(Number.isFinite(video.duration) ? video.duration : 0);
              const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 0;
              setVideoAspect(aspect);
              video.volume = volumeRef.current;
              video.muted = mutedRef.current || volumeRef.current === 0;
              video.playbackRate = rateRef.current;
              video.style.objectFit = commentsOpen && aspect >= 1.2 && fit === 'contain' ? 'cover' : fit;
            }}
            onEnded={() => {
              reportProgress(videoRef.current, episode, true);
              if (theaterMode) {
                if (autoNext && nextEpisode) {
                  setSelectedVid(String(nextEpisode.vid));
                } else {
                  const v = videoRef.current;
                  if (v) { v.currentTime = 0; v.play().catch(() => {}); }
                }
              } else if (autoNext && index < items.length - 1) {
                goTo(index + 1);
              } else {
                const v = videoRef.current;
                if (v) { v.currentTime = 0; v.play().catch(() => {}); }
              }
            }}
            onClick={() => togglePlay()}
            onDoubleClick={() => {
              if (theaterMode || fullscreen) {
                toggleFullscreen();
              } else {
                if (!likedNow) toggleLike();
                showHud('favorite', likedNow ? t('已点赞') : t('已点赞'));
              }
            }}
            onError={() => {
              const epKey = `${currentId}:${episode?.vid || ''}`;
              if (qualityRef.current !== '720p' && errorFallbackRef.current !== epKey) {
                errorFallbackRef.current = epKey;
                const v = videoRef.current;
                resumeRef.current = { time: v?.currentTime || 0, playing: true };
                setQuality('720p');
                try { window.localStorage.setItem(QUALITY_KEY, '720p'); } catch {}
                showNotice('当前清晰度播放异常，已自动切换 720P 重试');
                return;
              }
              setActiveState({ status: 'error', error: '播放失败，请重试本集' });
            }}
          />
          <div className="feed-copy-scrim" aria-hidden="true" />
          <VideoEnhancement
            videoRef={videoRef}
            source={activeState.status === 'ready' ? `${currentId}:${episode?.vid || ''}` : ''}
            available={active && activeState.status === 'ready'}
            fit={fit}
            enhancement={feedEnhancement}
          />
          <PlayerStatsOverlay
            open={statsOpen}
            onClose={() => setStatsOpen(false)}
            videoRef={videoRef}
            stats={{ ...streamMeta, software: false }}
            fps={liveFps}
            loudness={loudness}
          />
          <div className="feed-danmaku">
            {danmakuSource === 'official'
              ? <OfficialDanmaku videoRef={videoRef} source={`official:${currentId}:${episode?.vid || ''}`} available={Boolean(episode?.vid)} danmaku={danmaku} />
              : <CommentDanmaku videoRef={videoRef} source={`comments:${currentId}:${episode?.vid || ''}`} available={Boolean(episode?.vid)} danmaku={danmaku} />}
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
        <section aria-label={t('剧集信息')} className="feed-copy absolute left-6 bottom-24 z-20 max-w-sm">
          <div className="flex items-center gap-2 mb-2 text-xs text-white/80 drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)] tabular-nums">
            <h1 className="text-[16px] font-semibold text-white tracking-tight truncate max-w-[230px] cursor-pointer hover:underline underline-offset-4"
              onClick={() => onNavigate?.('detail', { seriesId: currentId, title: current?.series_title || '', cover: current?.cover || '' })}>
              《{current?.series_title || '—'}》
            </h1>
            <span className="text-white/40">·</span>
            <span>{t('第 {0} 集', [String(episode?.vid_index || 1).padStart(2, '0')])}</span>
            {tags[0] && (
              <>
                <span className="text-white/30">·</span>
                <span className="text-[11px] text-white/65">#{tags[0]}</span>
              </>
            )}
          </div>
          {introText && (
            <div className="mb-2 flex items-end gap-1.5 text-xs text-white/75 drop-shadow-[0_1px_5px_rgba(0,0,0,0.85)] leading-relaxed">
              <p className={introExpanded ? 'line-clamp-3' : 'line-clamp-1'}>{introText}</p>
              <button
                type="button"
                className="shrink-0 text-white/95 hover:text-white font-medium cursor-pointer"
                onClick={() => setIntroExpanded(v => !v)}
              >
                {t(introExpanded ? '收起' : '展开')}
              </button>
            </div>
          )}
          <button type="button"
            className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-xl bg-white/[0.12] hover:bg-white/[0.2] backdrop-blur-xl border border-white/[0.1] text-xs font-medium text-white transition-colors cursor-pointer"
            onMouseEnter={() => { if (currentId) window.electronAPI?.getSeriesEpisodes?.(currentId)?.catch?.(() => {}); }}
            onClick={() => { setCommentsOpen(false); setEpisodesOpen(false); enterTheaterMode(); }}>
            {currentCover ? (
              <img src={currentCover} alt="" className="w-5 h-5 rounded-md object-cover shrink-0" />
            ) : (
              <span className="material-symbols-outlined text-[15px] text-white/85">play_circle</span>
            )}
            <span>{t(total > 0 ? `观看完整剧情 · 全 ${total} 集` : '观看完整剧情')}</span>
            <span className="material-symbols-outlined text-[14px] text-white/70">chevron_right</span>
          </button>
        </section>
        )}

        {/* 右侧互动栏：推荐流与全集播放态统一保留在右侧（仅在展开右侧抽屉或空闲渐隐时收起） */}
        {!episodesOpen && !commentsOpen && (
        <aside aria-label={t('推荐操作')} className={`feed-actions absolute right-6 bottom-24 z-20 flex flex-col items-center gap-3 transition-all duration-300 ${immersiveView && !chromeVisible ? 'opacity-0 translate-x-3 pointer-events-none' : 'opacity-100 translate-x-0'}`}>
          {!immersiveView && (
            <div className="flex flex-col items-center p-0.5 rounded-[9999px] bg-black/35 backdrop-blur-md gap-0.5 mb-1">
              <button type="button" aria-label={t('上一条推荐')} title={t('上一条推荐')}
                className="w-7 h-7 rounded-[9999px] hover:bg-white/[0.14] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                onClick={() => goTo(Math.max(0, index - 1))}>
                <span className="material-symbols-outlined text-[17px]">keyboard_arrow_up</span>
              </button>
              <button type="button" aria-label={t('下一条推荐')} title={t('下一条推荐')}
                className="w-7 h-7 rounded-[9999px] hover:bg-white/[0.14] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                onClick={() => goTo(index + 1)}>
                <span className="material-symbols-outlined text-[17px]">keyboard_arrow_down</span>
              </button>
            </div>
          )}

          <button type="button" className="group flex flex-col items-center gap-0.5 cursor-pointer" aria-pressed={likedNow}
            aria-label={t('点赞')} title={t('点赞')} onClick={toggleLike}>
            <span className={`flex items-center justify-center w-9 h-9 rounded-[9999px] backdrop-blur-md transition-colors ${likedNow ? 'bg-white text-[#e50914]' : 'bg-black/35 text-white/90 group-hover:bg-black/55'}`}>
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: likedNow ? "'FILL' 1" : undefined }}>favorite</span>
            </span>
            {likeCount > 0 && <span className="text-[11px] font-display font-medium tabular-nums text-white/85 drop-shadow">{formatCount(likeCount)}</span>}
          </button>

          <button type="button" className="group flex flex-col items-center gap-0.5 cursor-pointer" aria-pressed={commentsOpen}
            aria-label={t('评论')} title={t('评论')} onClick={() => openComments('episode')}>
            <span className={`flex items-center justify-center w-9 h-9 rounded-[9999px] backdrop-blur-md transition-colors ${commentsOpen ? 'bg-white text-[#111113]' : 'bg-black/35 text-white/90 group-hover:bg-black/55'}`}>
              <span className="material-symbols-outlined text-[20px]">comment</span>
            </span>
            {commentCount > 0 && <span className="text-[11px] font-display font-medium tabular-nums text-white/85 drop-shadow">{formatCount(commentCount)}</span>}
          </button>

          <button type="button" className="group flex flex-col items-center gap-0.5 cursor-pointer" aria-pressed={favorite}
            aria-label={t('收藏')} title={t('收藏')} onClick={toggleFavorite} disabled={cloudFav.busy}>
            <span className={`flex items-center justify-center w-9 h-9 rounded-[9999px] backdrop-blur-md transition-colors ${favorite ? 'bg-amber-400/25 text-amber-300' : 'bg-black/35 text-white/90 group-hover:bg-black/55'}`}>
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: favorite ? "'FILL' 1" : undefined }}>bookmark</span>
            </span>
            {favoriteCount > 0 && <span className="text-[11px] font-display font-medium tabular-nums text-white/85 drop-shadow">{formatCount(favoriteCount)}</span>}
          </button>

          {!immersiveView && (
            <button type="button" className="group flex flex-col items-center gap-0.5 cursor-pointer" aria-label={t('不感兴趣')} title={t('不感兴趣')} onClick={dismissCurrent}>
              <span className="flex items-center justify-center w-9 h-9 rounded-[9999px] bg-black/35 group-hover:bg-black/55 backdrop-blur-md text-white/75 group-hover:text-white transition-colors">
                <span className="material-symbols-outlined text-[18px]">heart_broken</span>
              </span>
            </button>
          )}
        </aside>
        )}

        {/* 沉浸态隐藏底栏时的极细底部进度提示 */}
        {immersiveView && !chromeVisible && duration > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2px] bg-white/10">
            <div className="h-full bg-white/70 transition-all duration-150" style={{ width: `${seekPercent}%` }} />
          </div>
        )}

        {/* 底部悬浮渐变播控台：无边框自然融入画面，悬停底栏时不自动隐藏 */}
        <footer
          aria-label={t('播控栏')}
          onPointerEnter={showChrome}
          onPointerMove={showChrome}
          className={`feed-footer absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 bg-gradient-to-t from-black/90 via-black/60 to-transparent pt-12 pb-3.5 px-6 transition-all duration-300 ${immersiveView && !chromeVisible ? 'opacity-0 translate-y-3 pointer-events-none' : 'opacity-100 translate-y-0'}`}>
          {(qualityOpen || rateOpen || danmakuSettingsOpen) && (
            <div className="fixed inset-0 z-30" aria-hidden="true"
              onPointerDown={() => { setQualityOpen(false); setRateOpen(false); setDanmakuSettingsOpen(false); }} />
          )}
          <div
            className="relative w-full py-1.5 -my-1.5 cursor-pointer group select-none"
            role="slider" tabIndex={0} aria-label={t('播放进度')} aria-valuemin={0} aria-valuemax={Math.round(duration) || 0} aria-valuenow={Math.round(displayTime) || 0}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const video = videoRef.current;
              if (!video) return;
              video.currentTime = Math.max(0, Math.min(duration || 0, video.currentTime + (event.key === 'ArrowRight' ? 5 : -5)));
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
                ratio = calcRatio(upEvent.clientX);
                targetTime = ratio * duration;
                const video = videoRef.current;
                if (video) video.currentTime = targetTime;
                setTime(targetTime);
                seekingRef.current = false;
                setHoverProgress(null);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up, { once: true });
            }}
          >
            {hoverProgress && duration > 0 && (
              <div
                className="pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/85 backdrop-blur-md border border-white/15 text-[11px] font-display tabular-nums text-white shadow-lg"
                style={{ left: `${Math.min(97, Math.max(3, hoverProgress.pct))}%` }}
              >
                {formatTime(hoverProgress.sec)}
              </div>
            )}
            <div className="relative w-full h-1 group-hover:h-1.5 bg-white/20 rounded-[9999px] transition-all duration-150">
              <div className="absolute inset-y-0 left-0 bg-white/90 rounded-[9999px] pointer-events-none transition-all duration-100" style={{ width: `${seekPercent}%` }} />
              <div
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-[9999px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)] pointer-events-none transition-all duration-150 ${hoverProgress ? 'opacity-100 scale-100' : 'opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100'}`}
                style={{ left: `${seekPercent}%` }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 shrink-0">
              {theaterMode && (
                <button type="button" aria-label={t('上一集')}
                  title={prevEpisode ? t(`上一集：第 ${String(prevEpisode.vid_index).padStart(2, '0')} 集`) : t('已是第一集')}
                  disabled={!prevEpisode}
                  className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.14] text-white/90 hover:text-white flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-35"
                  onClick={playPrevEpisode}>
                  <span className="material-symbols-outlined text-[20px]">skip_previous</span>
                </button>
              )}
              <button type="button" aria-label={t(playing ? '暂停' : '播放')}
                className="w-9 h-9 rounded-[9999px] bg-white/[0.14] hover:bg-white/[0.24] backdrop-blur-md text-white flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                onClick={togglePlay}>
                <span className="material-symbols-outlined text-[21px]" style={{ fontVariationSettings: "'FILL' 1" }}>{playing ? 'pause' : 'play_arrow'}</span>
              </button>
              {theaterMode && (
                <button type="button" aria-label={t('下一集')}
                  title={nextEpisode ? t(`下一集：第 ${String(nextEpisode.vid_index).padStart(2, '0')} 集`) : t('已是最后一集')}
                  disabled={!nextEpisode}
                  className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.14] text-white/90 hover:text-white flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-35"
                  onClick={playNextEpisode}>
                  <span className="material-symbols-outlined text-[20px]">skip_next</span>
                </button>
              )}
              <div className="text-xs font-display font-medium tabular-nums text-white/90 select-none">
                <span>{formatTime(displayTime)}</span>
                <span className="text-white/40 mx-1">/</span>
                <span className="text-white/55">{formatTime(duration)}</span>
              </div>
              <div className="hidden sm:flex items-center gap-2 pl-2 group/vol">
                <button type="button" aria-label={t(muted ? '取消静音' : '静音')}
                  className="w-7 h-7 rounded-[9999px] hover:bg-white/[0.12] text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  onClick={toggleMuted}>
                  <span className="material-symbols-outlined text-[18px]">{muted || volume === 0 ? 'volume_off' : 'volume_up'}</span>
                </button>
                <input
                  type="range" min="0" max="100" step="1"
                  aria-label={t('音量')} aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
                  value={Math.round((muted ? 0 : volume) * 100)}
                  className="studio-volume w-16 h-1 rounded-[9999px] cursor-pointer appearance-none"
                  style={{ background: `linear-gradient(to right, rgba(255,255,255,.85) ${Math.round((muted ? 0 : volume) * 100)}%, rgba(255,255,255,.2) ${Math.round((muted ? 0 : volume) * 100)}%)` }}
                  onChange={event => changeVolume(event.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button type="button" aria-pressed={Boolean(danmaku?.enabled)} aria-label={t(danmaku?.enabled ? '关闭弹幕' : '开启弹幕')} title={t(danmaku?.enabled ? '关闭弹幕' : '开启弹幕')}
                className={`relative w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] flex items-center justify-center transition-colors cursor-pointer ${danmaku?.enabled ? 'text-white' : 'text-white/55 hover:text-white'}`}
                onClick={() => { if (danmaku?.toggle) danmaku.toggle(); else danmaku?.setEnabled?.(!danmaku?.enabled); }}>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">subtitles</span>
                <span className={`feed-danmaku-state ${danmaku?.enabled ? 'is-on' : ''}`} aria-hidden="true" />
              </button>
              <div className="relative feed-danmaku-settings">
                <button type="button" aria-label={t('弹幕设置')} title={t('弹幕设置')} aria-haspopup="dialog" aria-expanded={danmakuSettingsOpen}
                  className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  onClick={() => { setDanmakuSettingsOpen(open => !open); setQualityOpen(false); setRateOpen(false); }}>
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">tune</span>
                </button>
                {danmakuSettingsOpen && (
                  <DanmakuSettings danmaku={settingsDanmaku} onClose={() => setDanmakuSettingsOpen(false)} maxHeight="min(70vh, 560px)" />
                )}
              </div>
              {theaterMode && (
                <button type="button" aria-label={t('选集')} title={t('选集')} aria-expanded={episodesOpen}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[9999px] hover:bg-white/[0.12] text-xs font-medium transition-all cursor-pointer ${episodesOpen ? 'bg-white/15 text-white' : 'text-white/90 hover:text-white'}`}
                  onClick={() => { setCommentsOpen(false); setEpisodesOpen(v => !v); setQualityOpen(false); setRateOpen(false); setDanmakuSettingsOpen(false); }}>
                  <span className="material-symbols-outlined text-[16px]">video_library</span>
                  <span>{t('选集')}</span>
                </button>
              )}
              <div className="relative">
                <button type="button" aria-haspopup="menu" aria-expanded={rateOpen} title={t('播放速度')}
                  className="px-2.5 py-1.5 rounded-[9999px] hover:bg-white/[0.12] text-xs font-medium text-white/90 hover:text-white transition-all cursor-pointer"
                  onClick={() => { setRateOpen(open => !open); setQualityOpen(false); }}>
                  {formatRateLabel(rate)}
                </button>
                {rateOpen && (
                  <div className="feed-popover" role="menu" aria-label={t('播放速度')}>
                    {RATE_OPTIONS.map(value => (
                      <button key={value} type="button" role="menuitemradio" aria-checked={rate === value}
                        className={`feed-popover-option${rate === value ? ' is-active' : ''}`}
                        onClick={() => changeRate(value)}>
                        <span>{formatRateLabel(value)}</span>
                        {rate === value && <span className="material-symbols-outlined text-[16px]" aria-hidden="true">check</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                <button type="button" aria-haspopup="menu" aria-expanded={qualityOpen} title={t('清晰度')}
                  className="px-2.5 py-1.5 rounded-[9999px] hover:bg-white/[0.12] text-xs font-medium text-white/90 hover:text-white transition-all cursor-pointer"
                  onClick={() => { setQualityOpen(open => !open); setRateOpen(false); }}>
                  {t(qualityLabel)}
                </button>
                {qualityOpen && (
                  <div className="feed-popover" role="menu" aria-label={t('清晰度')}>
                    {QUALITY_MENU.map(option => (
                      <button key={option.id} type="button" role="menuitemradio" aria-checked={quality === option.id}
                        className={`feed-popover-option${quality === option.id ? ' is-active' : ''}`}
                        onClick={() => changeQuality(option.id)}>
                        <span>{t(option.label)}</span>
                        {quality === option.id && <span className="material-symbols-outlined text-[16px]" aria-hidden="true">check</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" aria-pressed={loudness.enabled} aria-label={t('响度均衡')} title={t(loudness.enabled ? '响度均衡：开启' : '响度均衡：关闭')}
                className={`w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] flex items-center justify-center transition-colors cursor-pointer ${loudness.enabled ? 'text-white' : 'text-white/55 hover:text-white'}`}
                onClick={loudness.toggle}>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">graphic_eq</span>
              </button>
              <button type="button" aria-pressed={statsOpen} aria-label={t('媒体诊断')} title={t('媒体诊断 (Stats)')}
                className={`w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] flex items-center justify-center transition-colors cursor-pointer ${statsOpen ? 'text-[#e50914]' : 'text-white/55 hover:text-white'}`}
                onClick={() => setStatsOpen(v => !v)}>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">monitoring</span>
              </button>
              <button type="button" aria-label={t(fullscreen ? '退出全屏' : '全屏')} title={t(fullscreen ? '退出全屏' : '全屏')}
                className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-all cursor-pointer"
                onClick={toggleFullscreen}>
                <span className="material-symbols-outlined text-[19px]">{fullscreen ? 'fullscreen_exit' : 'fullscreen'}</span>
              </button>
            </div>
          </div>
        </footer>

        {upNextRemain !== null && (
          <div className="studio-no-drag absolute bottom-24 right-6 z-20 flex items-center gap-2 pl-3 pr-2 py-1.5 rounded-[9999px] bg-[#141418]/90 backdrop-blur-xl border border-white/12 shadow-2xl">
            <span className="text-xs text-white/85 tabular-nums">
              {t('即将播放 第 {0} 集', [String(nextEpisode.vid_index).padStart(2, '0')])}
              <span className="text-white/50 ml-1">({upNextRemain}s)</span>
            </span>
            <button
              type="button"
              onClick={playNextEpisode}
              className="px-2.5 py-0.5 rounded-[9999px] bg-white hover:bg-white/90 text-[11px] font-semibold text-[#111113] transition-colors cursor-pointer"
            >
              {t('立即播放')}
            </button>
            <button
              type="button"
              aria-label={t('取消提示')}
              onClick={() => setUpNextDismissed(true)}
              className="w-5 h-5 rounded-[9999px] hover:bg-white/10 text-white/55 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <span className="material-symbols-outlined text-[14px]">close</span>
            </button>
          </div>
        )}

        {(holdSpeeding || hud) && (
          <div
            className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9999px] bg-black/75 backdrop-blur-xl border border-white/12 text-xs font-medium text-white shadow-xl"
            role="status"
          >
            <span className="material-symbols-outlined text-[15px] text-white/90">{holdSpeeding ? 'fast_forward' : hud.icon}</span>
            <span className="tabular-nums">{holdSpeeding ? t('2.5x 快进中') : hud.text}</span>
          </div>
        )}

        {(loading || activeState.status === 'preparing') && !error && (
          <div className="feed-preparing" role="status">
            <div className="feed-preparing-ring"><span /></div>
            <strong>{t(loading && !items.length ? '正在加载推荐' : '正在准备片源')}</strong>
            <span>{t(loading && !items.length ? tabLabel(tab) : '稍候，马上播放')}</span>
          </div>
        )}
        {activeState.status === 'error' && !loading && (
          <div className="feed-status" role="alert">
            <div className="feed-status-card">
              <strong>{t('暂时无法播放本集')}</strong>
              <span>{activeState.error}</span>
              <div className="feed-status-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={retry}>{t('重试本集')}</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={openInLibrary}>{t('在剧库打开')}</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => goTo(index + 1)} disabled={index >= items.length - 1}>{t('下一条')}</button>
              </div>
            </div>
          </div>
        )}
        {!loading && error && (
          <div className="feed-status" role="alert">
            <div className="feed-status-card">
              <strong>{error}</strong>
              <div className="feed-status-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => loadTab(tab, { force: true })}>{t('重新加载')}</button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigate?.('browse')}>{t('返回发现')}</button>
              </div>
            </div>
          </div>
        )}
      </div>

      <TheaterDock open={episodesOpen || commentsOpen} label={t('选集与评论侧栏')}>
        <div className="px-4 pt-4 pb-3 border-b border-white/[0.07] flex items-center justify-between gap-3 shrink-0">
          <div className="inline-flex items-center p-1 rounded-[9999px] bg-white/[0.06]">
            <button
              type="button"
              onClick={() => { setCommentsOpen(false); setEpisodesOpen(true); }}
              className={`px-3.5 py-1 rounded-[9999px] text-xs transition-colors cursor-pointer ${episodesOpen && !commentsOpen ? 'bg-white text-[#111113] font-semibold' : 'text-white/60 hover:text-white font-medium'}`}
            >
              {t('选集')} {episodesList.length > 0 && <span className="font-display opacity-75 ml-0.5">{episodesList.length}</span>}
            </button>
            <button
              type="button"
              onClick={() => { setEpisodesOpen(false); setCommentsOpen(true); }}
              className={`px-3.5 py-1 rounded-[9999px] text-xs transition-colors cursor-pointer ${commentsOpen ? 'bg-white text-[#111113] font-semibold' : 'text-white/60 hover:text-white font-medium'}`}
            >
              {t('评论')} {commentCount > 0 && <span className="font-display opacity-75 ml-0.5">{formatCount(commentCount)}</span>}
            </button>
          </div>
          <button type="button" aria-label={t('收起侧栏')} title={t('收起侧栏')}
            className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.08] text-white/55 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            onClick={() => { setEpisodesOpen(false); setCommentsOpen(false); }}>
            <span className="material-symbols-outlined text-[18px]">chevron_right</span>
          </button>
        </div>

        {episodesOpen && !commentsOpen ? (
          <div className="flex-1 flex flex-col min-h-0 p-4 gap-3">
            <div className="flex items-center justify-between gap-2 text-xs text-white/50">
              <span>{t('共 {0} 集', [String(episodesList.length || 0)])}</span>
              <span className="text-white/85 font-medium tabular-nums">{t('当前：第 {0} 集', [String(episode?.vid_index || 1).padStart(2, '0')])}</span>
            </div>
            {epRangesCount > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto studio-x-scroll pb-1 shrink-0 text-[11px] font-display tabular-nums">
                {Array.from({ length: epRangesCount }, (_, i) => {
                  const start = i * 20 + 1;
                  const end = Math.min((i + 1) * 20, episodesList.length);
                  const isActiveRange = epDockRange === i;
                  return (
                    <button
                      key={start}
                      type="button"
                      onClick={() => setEpDockRange(i)}
                      className={`px-2.5 py-1 rounded-[9999px] transition-colors cursor-pointer shrink-0 ${
                        isActiveRange ? 'bg-white/[0.16] text-white font-semibold' : 'text-white/50 hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      {start}-{end}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="grid grid-cols-4 gap-2 overflow-y-auto pr-1 flex-1 content-start studio-artboard-scroll">
              {episodesList.slice(epDockRange * 20, epDockRange * 20 + 20).map((ep) => {
                const isCurrent = String(ep.vid) === String(episode?.vid || '');
                const isWatched = watchedVids.has(`${currentId}:${ep.vid}`);
                return (
                  <button
                    key={ep.vid || ep.vid_index}
                    type="button"
                    disabled={ep.locked === true}
                    onClick={() => {
                      setSelectedVid(String(ep.vid));
                    }}
                    className={`relative py-2.5 rounded-[10px] text-xs font-display font-medium tabular-nums transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                      isCurrent
                        ? 'bg-[#e50914] text-white font-bold'
                        : isWatched
                          ? 'bg-white/[0.03] text-white/40 hover:bg-white/[0.12] hover:text-white'
                          : 'bg-white/[0.06] text-white/85 hover:bg-white/[0.14] hover:text-white'
                    }`}
                  >
                    {String(ep.vid_index).padStart(2, '0')}
                    {isCurrent && <span className="absolute top-1.5 right-1.5 w-1 h-1 rounded-full bg-white/90" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between text-xs shrink-0">
              <span className="text-white/70">{t('自动连播下一集')}</span>
              <button type="button" role="switch" aria-checked={autoNext} aria-label={t('自动连播下一集')}
                onClick={toggleAutoNext}
                className={`relative w-9 h-5 rounded-[9999px] transition-colors cursor-pointer ${autoNext ? 'bg-white/90' : 'bg-white/20'}`}>
                <span className={`block w-3.5 h-3.5 rounded-[9999px] transition-transform ${autoNext ? 'bg-[#111113] translate-x-[18px]' : 'bg-white translate-x-[2px]'}`} />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            <Suspense fallback={null}>
            <FeedComments
              docked
              hideHeader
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
              onSeek={value => { const video = videoRef.current; if (video) { video.currentTime = value; video.play().catch(() => {}); } }}
              onNotice={showNotice}
              onCounts={counts => setDockCommentCount(counts.episode || 0)}
            />
            </Suspense>
          </div>
        )}
      </TheaterDock>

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
  );
}

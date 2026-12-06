import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { SHORTCUT_ACTIONS, adjustPlaybackRate, ignoresPlaybackShortcut, readShortcuts, shortcutKey, subscribeShortcuts } from '../shortcuts';
import {
  FEED_TABS, filterDismissed, formatCount, formatTime, guessFeed, mergeFeedItems,
  normalizeFeedItem, rankRecommendedFeed, tabLabel,
} from './feed/feedModel.mjs';
import FeedComments from './feed/FeedComments';
import { RefreshCw } from './icons';
import CommentDanmaku, { useCommentDanmaku, DanmakuSettings } from './CommentDanmaku';
import { useDanmakuSource, writeDanmakuSource } from './danmakuSource.mjs';
import { normalizeCover } from './coverUrl.mjs';
import { CONTROLS_IDLE_MS } from './controlsIdle.mjs';
import { writeWatchAnchor } from './watchAnchor.mjs';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import VideoEnhancement from './VideoEnhancement';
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

export default function RecommendFeed({ active = true, onNavigate }) {
  useLanguage();
  const { sources, revision, loading: sourcesLoading } = useMediaSources();
  const [library, setLibrary] = useState(() => {
    try { return typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [], error: '' }; }
    catch { return { items: [], error: '' }; }
  });
  const [dismissed, setDismissed] = useState(() => new Set(readJson(DISMISS_KEY, [])));
  const [tab, setTab] = useState('recommended');
  const [initialSeed] = useState(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem('hongguo:recommend-feed-cache') || 'null');
      if (raw && Array.isArray(raw.items) && raw.items.length && Date.now() - (raw.ts || 0) < 15 * 60 * 1000) {
        const seenIds = readSeenIds();
        const watchedIds = (library.items || []).map(item => String(item.id || item.series_id || ''));
        const preferredTags = (library.items || []).flatMap(item => Array.isArray(item.tags) ? item.tags : []);
        const ranked = rankRecommendedFeed({
          pools: [filterDismissed(raw.items, dismissed)],
          seenIds,
          watchedIds,
          preferredTags,
        }).slice(0, 30);
        if (ranked.length) return ranked;
      }
    } catch {}
    return null;
  });
  const [items, setItems] = useState(() => initialSeed || []);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(() => !initialSeed);
  const [error, setError] = useState('');
  const [activeState, setActiveState] = useState({ status: 'idle', error: '' });
  const [detail, setDetail] = useState(null);
  const [episode, setEpisode] = useState(null);
  const [publicInfo, setPublicInfo] = useState(null);
  const [selectedVid, setSelectedVid] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [seekDraft, setSeekDraft] = useState(null);
  const seekingRef = useRef(false);
  const seekDraftRef = useRef(null);
  const [duration, setDuration] = useState(0);
  const prefs = useMemo(readPrefs, []);
  const [volume, setVolume] = useState(prefs.volume);
  const [muted, setMuted] = useState(prefs.muted);
  const [rate, setRate] = useState(prefs.rate);
  const [quality, setQuality] = useState(readQuality);
  const [fit, setFit] = useState(readFit);
  const [videoAspect, setVideoAspect] = useState(0);
  const [liked, setLiked] = useState(() => new Set(readJson(LIKE_KEY, [])));
  const [notice, setNotice] = useState(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTab, setCommentsTab] = useState('episode');
  const [dockCommentCount, setDockCommentCount] = useState(0);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [episodeRange, setEpisodeRange] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [danmakuSettingsOpen, setDanmakuSettingsOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [fitOpen, setFitOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [descOpen, setDescOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [downloads, setDownloads] = useState(() => new Set());
  const [cloudFav, setCloudFav] = useState({ signedIn: false, ids: new Set(), busy: false });
  const [holdSpeeding, setHoldSpeeding] = useState(false);
  const [hoverSeek, setHoverSeek] = useState(null);
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  useEffect(() => subscribeShortcuts(setShortcuts), []);
  const [videoEnhance, setVideoEnhance] = useState(() => {
    try { return window.localStorage.getItem('hongguo:feed-enhance:v1') === '1'; } catch { return false; }
  });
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
  const holdTimerRef = useRef(null);
  const keyHoldRef = useRef(false);
  const toggleEnhance = () => {
    setVideoEnhance(prev => {
      const next = !prev;
      try { window.localStorage.setItem('hongguo:feed-enhance:v1', next ? '1' : '0'); } catch {}
      showNotice(next ? '已开启画质增强（锐化与对比度优化）' : '已关闭画质增强');
      return next;
    });
  };

  const scrollRef = useRef(null);
  const videoRef = useRef(null);
  const feedRef = useRef(null);
  const detailCache = useRef(new Map());
  const pendingDetailRef = useRef(new Map());
  const streamCache = useRef(new Map());
  const pendingPrepareRef = useRef(new Map());
  const publicCache = useRef(new Map());
  const tabCache = useRef(new Map(initialSeed ? [['recommended', { revision, items: initialSeed, page: 1, done: false, tab: 'recommended' }]] : []));
  const loadVersion = useRef(0);
  const loadedRevision = useRef(revision);
  const indexRef = useRef(0);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const rateRef = useRef(rate);
  const qualityRef = useRef(quality);
  const resumeRef = useRef({ time: 0, playing: false });
  const selectedVidRef = useRef('');
  const preparedFromRef = useRef('');
  const noticeTimer = useRef(null);
  const hideTimer = useRef(null);
  const publicVersion = useRef(0);
  const mounted = useRef(true);
  const activeRef = useRef(active);
  const prevActiveRef = useRef(false);
  const wasPlayingRef = useRef(false);
  indexRef.current = index;
  selectedVidRef.current = selectedVid;
  activeRef.current = active;

  const current = items[index] || null;
  const currentCover = normalizeCover(current?.cover || (publicInfo && String(publicInfo.series_id) === String(current?.series_id) ? publicInfo.cover : ''));
  const currentId = current ? String(current.series_id) : '';
  const localFavorite = (library.items || []).some(item => item.id === currentId && item.favorite);
  const favorite = cloudFav.signedIn ? cloudFav.ids.has(currentId) : localFavorite;
  const likedNow = liked.has(currentId);
  const commentCount = dockCommentCount || publicInfo?.reviews?.total || 0;
  const likeCount = (publicInfo?.like_count || 0) + (likedNow ? 1 : 0);
  const favoriteCount = (publicInfo?.favorite_count || 0) + (favorite ? 1 : 0);
  const description = detail?.description || publicInfo?.description || current?.intro || '';
  const total = Number(detail?.total) || Number(current?.episode_count) || 0;
  const sourceLabel = current ? mediaSourceLabel(current.source || current.series_id, sources) : '';
  const displayTime = seekDraft !== null ? seekDraft : time;
  const seekPercent = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;
  const tags = publicInfo?.tags || current?.tags || [];
  const cast = Array.isArray(publicInfo?.cast) ? publicInfo.cast : [];
  const tabState = tabCache.current.get(tab) || null;
  const morePages = tabState ? !tabState.done : false;

  const showNotice = useCallback((text, action) => {
    setNotice({ text, action: action || null, id: Date.now() });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), action ? 6000 : 3000);
  }, []);
  const toggleAutoNext = useCallback(() => {
    setAutoNext(prev => {
      const next = !prev;
      try { window.localStorage.setItem('hongguo:feed-autonext:v1', next ? '1' : '0'); } catch {}
      showNotice(next ? '已开启完播自动连播' : '已切换为单集循环');
      return next;
    });
  }, [showNotice]);

  const anyPop = qualityOpen || rateOpen || fitOpen || settingsOpen || danmakuSettingsOpen || episodesOpen || moreOpen;
  const anyOverlayOpen = anyPop;
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = anyOverlayOpen;
  const playingRef = useRef(false);
  playingRef.current = playing;
  const fullscreenRef = useRef(false);
  fullscreenRef.current = fullscreen;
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
  // 仅全屏使用静止隐藏：窗口态只看鼠标是否在窗口内。
  const hideChromeSoon = useCallback((ms = CONTROLS_IDLE_MS) => {
    clearHideTimer();
    if (!fullscreenRef.current) return;
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      if (overlayOpenRef.current || !playingRef.current) return;
      setChromeVisible(false);
    }, ms);
  }, [clearHideTimer]);

  useEffect(() => () => clearHideTimer(), [clearHideTimer]);
  useEffect(() => {
    clearHideTimer();
    setChromeVisible(true);
    if (fullscreen && playing && !anyOverlayOpen) hideChromeSoon();
  }, [anyOverlayOpen, loading, activeState.status, playing, fullscreen, clearHideTimer, hideChromeSoon]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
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
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [hideChromeSoon]);

  useEffect(() => {
    volumeRef.current = volume;
    mutedRef.current = muted;
    rateRef.current = rate;
    qualityRef.current = quality;
    writeJson(PREF_KEY, { volume, muted, rate });
  }, [volume, muted, rate, quality]);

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

  const releaseAll = useCallback(() => {
    for (const entry of streamCache.current.values()) releaseEntry(entry);
    streamCache.current.clear();
  }, [releaseEntry]);

  useEffect(() => () => { releaseAll(); }, [releaseAll]);

  const ensureDetail = useCallback(async item => {
    const id = itemKey(item);
    if (detailCache.current.has(id)) return detailCache.current.get(id);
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
            prefetch: options.prefetch === true,
          }), 60000, '准备片源超时');
          try {
            const [data, prepared] = await Promise.all([detailPromise, playPromise]);
            if (prepared?.success) {
              const chosen = (data.episodes || []).find(ep => String(ep.vid) === String(cachedEp.vid)) || firstPlayable(data) || cachedEp;
              const entry = { requestId, streamId: prepared.streamId, url: prepared.url, key: fastKey, quality: chosenQuality, vid: cachedEp.vid };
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
            prefetch: options.prefetch === true,
          }), 60000, '准备片源超时');
          if (!prepared?.success) throw new Error(prepared?.error || '准备片源失败');
          const fbKey = `${id}:${chosen.vid}:${chosenQuality}`;
          const entry = { requestId: fallbackReqId, streamId: prepared.streamId, url: prepared.url, key: fbKey, quality: chosenQuality, vid: chosen.vid };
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
        prefetch: options.prefetch === true,
      }), 60000, '准备片源超时');
      if (!prepared?.success) throw new Error(prepared?.error || '准备片源失败');
      const entry = { requestId, streamId: prepared.streamId, url: prepared.url, key, quality: chosenQuality, vid: chosen.vid };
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
    let seededFromStorage = false;
    const seenIds = readSeenIds();
    const localWatchedIds = (library.items || []).map(item => String(item.id || item.series_id || ''));
    const preferredTags = (library.items || []).flatMap(item => Array.isArray(item.tags) ? item.tags : []);
    if (!options.force && nextTab === 'recommended') {
      try {
        const raw = JSON.parse(localStorage.getItem('hongguo:recommend-feed-cache') || 'null');
        if (raw && Array.isArray(raw.items) && raw.items.length && Date.now() - (raw.ts || 0) < 15 * 60 * 1000) {
          const rankedSeed = rankRecommendedFeed({
            pools: [filterDismissed(raw.items, dismissed)],
            seenIds,
            watchedIds: localWatchedIds,
            preferredTags,
          }).slice(0, 30);
          if (rankedSeed.length) {
            seededFromStorage = true;
            tabCache.current.set(nextTab, { revision, items: rankedSeed, page: 1, done: false, tab: nextTab });
            setItems(rankedSeed);
            setIndex(0);
            indexRef.current = 0;
            setLoading(false);
            if (Date.now() - (raw.ts || 0) < 2 * 60 * 1000) return rankedSeed;
          }
        }
      } catch {}
    }
    const version = ++loadVersion.current;
    if (!seededFromStorage) {
      setLoading(true);
      setError('');
      setActiveState({ status: 'idle', error: '' });
      const video = videoRef.current;
      video?.pause();
      video?.removeAttribute('src');
      video?.load();
      releaseAll();
    }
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
        } else {
          const categories = nextTab === 'comic' ? ['comic-drama', 'hot-comic-drama'] : ['real-drama', 'hot-real-drama'];
          const pages = await Promise.all(list.map(source => fetchBrowse(source, categories, 1, options.force)));
          next = mergeFeedItems(...pages);
        }
      }
      if (version !== loadVersion.current) return [];
      next = filterDismissed(next, dismissed).slice(0, 30);
      const state = {
        revision, items: next, page: 1,
        done: next.length < 30 || nextTab === 'following' || nextTab === 'guess', tab: nextTab,
      };
      tabCache.current.set(nextTab, state);
      if (nextTab === 'recommended' && next.length) {
        try { localStorage.setItem('hongguo:recommend-feed-cache', JSON.stringify({ ts: Date.now(), items: next })); } catch {}
      }
      if (!seededFromStorage) {
        setItems(next);
        setIndex(0);
        indexRef.current = 0;
        setDetail(null); setEpisode(null); setPublicInfo(null); setSelectedVid('');
        setActiveState({ status: 'idle', error: '' });
        scrollRef.current?.scrollTo({ top: 0 });
      }
      if (!next.length) setError(nextTab === 'following' ? '还没有关注或本机收藏的剧集。' : '暂时没有拿到推荐片单，请刷新重试。');
      return next;
    } catch (cause) {
      if (version === loadVersion.current) setError(cause.message || '推荐加载失败');
      return [];
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [dismissed, fetchBrowse, library.items, releaseAll, revision, sources]);

  const loadMore = useCallback(async () => {
    const state = tabCache.current.get(tab);
    if (loadingMoreRef.current || !state || state.done || !['comic', 'real', 'recommended'].includes(tab)) return;
    loadingMoreRef.current = true;
    try {
      const list = sources.length ? sources : [{ id: 'hongguo', label: '红果短剧' }];
      const page = (state.page || 1) + 1;
      const pages = tab === 'recommended'
        ? await Promise.all(list.map(source => Promise.all(
          ['hot-drama', 'real-drama', 'comic-drama'].map(category => fetchBrowse(source, [category], page)),
        )))
        : await Promise.all(list.map(source => fetchBrowse(source, tab === 'comic' ? ['comic-drama', 'hot-comic-drama'] : ['real-drama', 'hot-real-drama'], page)));
      const freshItems = tab === 'recommended' ? pages.flat(2) : pages.flat();
      const fresh = filterDismissed(mergeFeedItems(freshItems), dismissed);
      const merged = filterDismissed(mergeFeedItems(state.items, fresh), dismissed);
      const nextState = { ...state, items: merged, page, done: fresh.length < 3 };
      tabCache.current.set(tab, nextState);
      setItems(merged);
    } finally {
      loadingMoreRef.current = false;
    }
  }, [dismissed, fetchBrowse, sources, tab]);

  useEffect(() => {
    if (!active) { prevActiveRef.current = false; return; }
    if (sourcesLoading) return;
    const wasInactive = !prevActiveRef.current;
    prevActiveRef.current = true;
    if (loadedRevision.current !== revision) {
      loadedRevision.current = revision;
      tabCache.current.clear();
      loadTab(tab, { force: true });
      return;
    }
    if (wasInactive) {
      const cached = tabCache.current.get(tab);
      if (cached && Array.isArray(cached.items) && cached.items.length) return;
    }
    loadTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sourcesLoading, revision, tab]);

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
        setActiveState({ status: 'ready', error: '' });
        recordSeenId(current.series_id);
        const v = videoRef.current;
        if (v) {
          v.poster = normalizeCover(current.cover || '');
          v.src = prepared.entry.url;
          v.muted = mutedRef.current || volumeRef.current === 0;
          v.volume = volumeRef.current;
          v.playbackRate = rateRef.current;
          v.style.objectFit = fit;
          const seek = Number.isFinite(resume.time) && resume.time > 0 ? resume.time : 0;
          const play = resume.playing;
          const onLoaded = () => {
            v.removeEventListener('loadedmetadata', onLoaded);
            if (seek > 0) { try { v.currentTime = seek; } catch {} }
            if (play) v.play().catch(() => {});
          };
          v.addEventListener('loadedmetadata', onLoaded);
          v.load();
          v.play().catch(() => {});
        }
        loadPublic(current, prepared.episode);
        const nextTwo = [items[index + 1], items[index + 2]].filter(Boolean);
        for (const upcoming of nextTwo) {
          prepare(upcoming, { quality: qualityRef.current, prefetch: false }).catch(() => {});
        }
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
    const ep = (detail.episodes || []).find(item => String(item.vid) === String(selectedVid));
    if (!ep || !playable(ep) || String(episode?.vid || '') === String(ep.vid)) return undefined;
    let cancelled = false;
    setActiveState({ status: 'preparing', error: '' });
    (async () => {
      try {
        const prepared = await prepare(current, { vid: ep.vid, quality: qualityRef.current });
        if (cancelled) return;
        setEpisode(prepared.episode);
        setActiveState({ status: 'ready', error: '' });
        const v = videoRef.current;
        if (v) {
          v.pause();
          v.src = prepared.entry.url;
          v.muted = mutedRef.current || volumeRef.current === 0;
          v.volume = volumeRef.current;
          v.playbackRate = rateRef.current;
          v.style.objectFit = fit;
          v.load();
          v.play().catch(() => {});
        }
        loadPublic(current, prepared.episode);
      } catch (cause) {
        if (!cancelled) setActiveState({ status: 'error', error: cause.message || '切换分集失败' });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVid, detail, currentId, active]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => showNotice('暂时无法播放，请在剧库打开'));
    else video.pause();
  }, [showNotice]);

  const goTo = useCallback(next => {
    const element = scrollRef.current;
    if (!element || !items.length) return;
    const target = Math.max(0, Math.min(items.length - 1, next));
    element.scrollTo({ top: target * element.clientHeight, behavior: 'smooth' });
    setIndex(target);
    indexRef.current = target;
  }, [items.length]);

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element || !items.length) return;
    const next = Math.round(element.scrollTop / Math.max(1, element.clientHeight));
    if (next !== indexRef.current && next >= 0 && next < items.length) {
      setIndex(next);
      indexRef.current = next;
    }
  }, [items.length]);

  useEffect(() => {
    if (index >= items.length - 5 && items.length >= 5) loadMore();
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
  }, [muted]);

  const changeRate = useCallback(value => {
    const next = Number(value);
    if (!RATE_OPTIONS.includes(next)) return;
    setRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
    setRateOpen(false);
  }, []);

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
      if (episodesOpen || settingsOpen || danmakuSettingsOpen) return;
      const key = shortcutKey(event);
      const action = key ? SHORTCUT_ACTIONS.find(item => shortcuts[item.id] === key) : null;
      if (action) {
        if (event.repeat && !action.repeat && action.id !== 'forward') return;
        event.preventDefault();
        if (action.id === 'next') { goTo(indexRef.current + 1); return; }
        if (action.id === 'previous') { goTo(indexRef.current - 1); return; }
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
  }, [active, commentsOpen, episodesOpen, settingsOpen, playing, anyOverlayOpen, shortcuts, goTo, togglePlay, toggleMuted, toggleFullscreen, changeRate, showChrome, hideChromeSoon, clearHideTimer]);

  const toggleLike = () => {
    if (!currentId) return;
    setLiked(prev => {
      const next = new Set(prev);
      if (next.has(currentId)) next.delete(currentId);
      else next.add(currentId);
      return next;
    });
  };

  const share = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(`https://hongguoduanju.com/detail?series_id=${encodeURIComponent(currentId)}`);
      showNotice('官方分享链接已复制');
    } catch { showNotice('复制失败，请重试'); }
  };

  const downloadCurrent = async () => {
    if (!current || !episode) return;
    try {
      const result = await window.electronAPI.downloadSingleEpisode?.(currentId, episode.vid_index, quality);
      if (result?.success === false) throw new Error(result.error || '加入下载失败');
      setDownloads(prev => new Set(prev).add(currentId));
      showNotice('已加入下载队列');
    } catch (cause) { showNotice(cause.message || '加入下载失败'); }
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

  const closePops = () => { setQualityOpen(false); setRateOpen(false); setFitOpen(false); setSettingsOpen(false); setDanmakuSettingsOpen(false); setEpisodesOpen(false); setMoreOpen(false); };

  const stopHoldSpeed = () => {
    clearTimeout(holdTimerRef.current);
    holdTimerRef.current = null;
    if (holdSpeeding && !keyHoldRef.current) {
      setHoldSpeeding(false);
      const video = videoRef.current;
      if (video) video.playbackRate = rateRef.current;
    }
  };

  return (
    <div
      ref={feedRef}
      className={`recommend-feed studio-feed ${fullscreen ? 'is-fullscreen' : ''} ${chromeVisible ? '' : 'is-chrome-hidden'}`}
      aria-label={t('推荐视频')}
      onPointerEnter={event => { showChrome(); if (event.pointerType !== 'touch') hideChromeSoon(); }}
      onPointerMove={event => { if (event.pointerType !== 'touch') { showChrome(); hideChromeSoon(); } }}
      onPointerLeave={hideChrome}
      onWheel={event => {
        if (anyOverlayOpen) return;
        if (event.target.closest?.('input, textarea, [role="dialog"], .feed-pop, .feed-comments')) return;
        const dy = event.deltaY;
        if (Math.abs(dy) < 12) return;
        event.preventDefault();
        const now = Date.now();
        if (now - wheelLockRef.current < 360) return;
        wheelLockRef.current = now;
        goTo(indexRef.current + (dy > 0 ? 1 : -1));
      }}
    >
      <div
        className="relative flex-1 h-full min-w-0 overflow-hidden transition-all duration-300 ease-out"
        id="feed-stage"
        onPointerLeave={stopHoldSpeed}
        onPointerDown={event => {
          if (event.button === 0 && !event.target.closest?.('button, input, a, [role="dialog"]')) {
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
        <div className={`feed-media${currentCover ? ' has-poster' : ''}`}>
          {currentCover && <div className="feed-poster" style={{ backgroundImage: `url("${currentCover}")` }} aria-hidden="true" />}
          <div className="feed-side-scrim" aria-hidden="true" />
          <video
            ref={videoRef}
            crossOrigin="anonymous"
            className={`feed-video${videoEnhance ? ' is-enhanced' : ''}`}
            style={{ objectFit: commentsOpen && videoAspect >= 1.2 && fit === 'contain' ? 'cover' : fit }}
            playsInline
            muted={muted}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false);
              const v = videoRef.current;
              if (currentId && episode?.vid && v && v.currentTime >= 3) {
                window.electronAPI?.uploadAccountProgress?.({
                  seriesId: currentId,
                  vid: episode.vid,
                  vidIndex: episode.vid_index || 1,
                  currentTime: v.currentTime,
                  duration: v.duration || 0,
                  episodeCount: total,
                }).catch?.(() => {});
              }
            }}
            onTimeUpdate={event => { if (!seekingRef.current) setTime(event.currentTarget.currentTime || 0); }}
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
              if (autoNext && index < items.length - 1) {
                goTo(index + 1);
              } else {
                const v = videoRef.current;
                if (v) { v.currentTime = 0; v.play().catch(() => {}); }
              }
            }}
            onClick={() => togglePlay()}
            onDoubleClick={() => toggleFullscreen()}
            onError={() => setActiveState({ status: 'error', error: '播放失败，请重试本集' })}
          />
          <div className="feed-copy-scrim" aria-hidden="true" />
          <VideoEnhancement
            videoRef={videoRef}
            source={activeState.status === 'ready' ? `${currentId}:${episode?.vid || ''}` : ''}
            available={active && activeState.status === 'ready'}
            fit={fit}
            enhancement={feedEnhancement}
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

        {/* 顶部渐变顶栏 */}
        <header className="studio-drag-region absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/80 via-black/35 to-transparent pt-4 pb-12 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <button type="button" aria-label={t('返回')}
              className="group studio-no-drag inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9999px] bg-white/[0.08] hover:bg-white/[0.16] backdrop-blur-md text-xs font-medium text-white/90 transition-all active:scale-95 cursor-pointer"
              onClick={() => onNavigate?.('browse')}>
              <span className="material-symbols-outlined text-[16px] transition-transform group-hover:-translate-x-0.5">arrow_back</span>
              <span>{t('返回')}</span>
            </button>
            <span className="font-display text-base font-bold tracking-tight text-white select-none">红果 · STUDIO</span>
          </div>

          <nav aria-label={t('推荐分类')} className="flex items-center gap-1 p-1 rounded-[9999px] bg-white/[0.08] backdrop-blur-xl border border-white/[0.08]" onKeyDown={tabKeyboard}>
            {FEED_TABS.map(entry => (
              <button key={entry.id} type="button" aria-current={tab === entry.id ? 'true' : undefined}
                className={`channel-tab px-3.5 py-1 rounded-[9999px] text-xs transition-colors cursor-pointer ${tab === entry.id
                  ? 'font-semibold bg-[#E50914] text-white shadow-sm'
                  : 'font-medium text-white/65 hover:text-white'}`}
                onClick={() => setTab(entry.id)}>
                {t(entry.label)}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0 studio-no-drag">
            <span className="px-2.5 py-1 rounded-[9999px] bg-white/[0.06] text-xs font-display font-medium tabular-nums text-white/80 tracking-wider">
              {items.length ? `${String(index + 1).padStart(2, '0')} / ${String(items.length).padStart(2, '0')}` : '— / —'}
            </span>
            <button type="button" role="switch" aria-checked={autoNext} aria-label={t('自动连播')}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[9999px] bg-white/[0.08] hover:bg-white/[0.14] backdrop-blur-md text-xs text-white/85 transition-colors cursor-pointer"
              onClick={toggleAutoNext}>
              <span className="text-[11px] text-white/70">{t('连播')}</span>
              <span className={`relative inline-flex items-center w-7 h-4 rounded-[9999px] transition-colors ${autoNext ? 'bg-[#E50914]' : 'bg-white/20'}`}>
                <span className={`inline-block w-3 h-3 rounded-[9999px] bg-white transition-transform ${autoNext ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
              </span>
            </button>
            <div className="w-px h-4 bg-white/15 mx-0.5" />
            <StudioWindowControls />
          </div>
        </header>

        {/* 中央暂停徽标 */}
        <button type="button" aria-label={t(playing ? '暂停' : '播放')}
          className="feed-stage-toggle absolute inset-0 z-10 flex items-center justify-center cursor-pointer"
          onClick={togglePlay}>
          <span className={`w-16 h-16 rounded-[9999px] bg-black/55 backdrop-blur-md border border-white/15 flex items-center justify-center text-white transition-all duration-200 shadow-2xl ${playing ? 'opacity-0 scale-90' : 'opacity-100 scale-100'}`}>
            <span className="material-symbols-outlined text-[34px]" style={{ fontVariationSettings: "'FILL' 1" }}>play_arrow</span>
          </span>
        </button>

        {/* 左下剧集信息 */}
        <section aria-label={t('剧集信息')} className="feed-copy absolute left-6 bottom-28 z-20 max-w-lg">
          <div className="flex items-center gap-2 mb-2 text-xs font-display tracking-wide tabular-nums">
            {publicInfo?.rating ? (
              <span className="px-2 py-0.5 rounded-[4px] bg-amber-400/15 text-amber-300 font-semibold border border-amber-400/20">{publicInfo.rating} 分</span>
            ) : null}
            <span className="text-white/75">
              {t('第 {0} 集', [String(episode?.vid_index || 1).padStart(2, '0')])}{total > 0 ? ` / ${t('共 {0} 集', [String(total)])}` : ''}
            </span>
            <span className="text-white/35">·</span>
            <span className="text-white/70">{tags.slice(0, 2).join(' · ') || sourceLabel || t('精选短剧')}</span>
          </div>
          <div className="flex items-center gap-3 mb-2">
            <h1 className="font-display text-[32px] leading-tight font-bold text-white tracking-tight cursor-pointer hover:underline underline-offset-4"
              onClick={() => onNavigate?.('detail', { seriesId: currentId, title: current?.series_title || '', cover: current?.cover || '' })}>
              《{current?.series_title || '—'}》
            </h1>
            <button type="button"
              className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-[9999px] bg-white/[0.08] hover:bg-white/[0.16] text-xs font-medium text-white/80 hover:text-white transition-colors cursor-pointer shrink-0"
              onClick={() => onNavigate?.('detail', { seriesId: currentId, title: current?.series_title || '', cover: current?.cover || '' })}>
              <span>{t('详情')}</span>
              <span className="material-symbols-outlined text-[14px]">chevron_right</span>
            </button>
          </div>
          {description && (
            <div className="flex items-end gap-2 mb-4 max-w-md">
              <p className={`text-sm text-white/80 flex-1 leading-relaxed ${descOpen ? '' : 'line-clamp-1'}`}>{description}</p>
              <button type="button" className="text-xs font-medium text-white/60 hover:text-white transition-colors shrink-0 cursor-pointer" onClick={() => setDescOpen(v => !v)}>
                {descOpen ? t('收起') : t('展开')}
              </button>
            </div>
          )}
          <div className="flex items-center gap-3">
            <button type="button"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[9999px] bg-[#E50914] hover:bg-[#f0131e] text-xs font-semibold text-white shadow-[0_6px_20px_rgba(229,9,20,0.4)] transition-all active:scale-95 cursor-pointer"
              onClick={openInLibrary}>
              <span className="material-symbols-outlined text-[18px]" style={{ fontVariationSettings: "'FILL' 1" }}>play_arrow</span>
              <span>{t('观看正片全集')}</span>
            </button>
            <span className="text-[11px] text-white/45 hidden sm:inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.08] border border-white/[0.08] font-display text-white/65">↑</kbd>
              <kbd className="px-1.5 py-0.5 rounded-[4px] bg-white/[0.08] border border-white/[0.08] font-display text-white/65">↓</kbd>
              <span>{t('切换推荐')}</span>
            </span>
          </div>
        </section>

        {/* 右侧互动栏 */}
        <aside aria-label={t('推荐操作')} className="feed-actions absolute right-6 bottom-28 z-20 flex flex-col items-center gap-3.5">
          <div className="flex flex-col items-center p-1 rounded-[9999px] bg-white/[0.07] backdrop-blur-xl border border-white/[0.08] gap-0.5 mb-1">
            <button type="button" aria-label={t('上一条推荐')} title={t('上一条推荐')}
              className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.14] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              onClick={() => goTo(Math.max(0, index - 1))}>
              <span className="material-symbols-outlined text-[18px]">keyboard_arrow_up</span>
            </button>
            <button type="button" aria-label={t('下一条推荐')} title={t('下一条推荐')}
              className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.14] text-white/75 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              onClick={() => goTo(index + 1)}>
              <span className="material-symbols-outlined text-[18px]">keyboard_arrow_down</span>
            </button>
          </div>

          <button type="button" className="group flex flex-col items-center gap-1 cursor-pointer" aria-pressed={likedNow}
            aria-label={t('点赞')} onClick={toggleLike}>
            <span className={`flex items-center justify-center w-10 h-10 rounded-[9999px] backdrop-blur-xl border transition-all group-hover:scale-105 ${likedNow ? 'bg-[#E50914]/90 border-[#E50914] text-white' : 'bg-white/[0.1] border-white/[0.1] text-white group-hover:bg-white/[0.18]'}`}>
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: likedNow ? "'FILL' 1" : undefined }}>favorite</span>
            </span>
            <span className="text-[11px] font-display font-medium tabular-nums text-white/85">{formatCount(likeCount) || t('点赞')}</span>
          </button>

          <button type="button" className="group flex flex-col items-center gap-1 cursor-pointer" aria-pressed={favorite}
            aria-label={t('收藏')} onClick={toggleFavorite} disabled={cloudFav.busy}>
            <span className={`flex items-center justify-center w-10 h-10 rounded-[9999px] backdrop-blur-xl border transition-all group-hover:scale-105 ${favorite ? 'bg-[#ff9aa2]/20 border-[#ff9aa2]/60 text-[#ff9aa2]' : 'bg-white/[0.1] border-white/[0.1] text-white group-hover:bg-white/[0.18]'}`}>
              <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: favorite ? "'FILL' 1" : undefined }}>bookmark</span>
            </span>
            <span className="text-[11px] font-display font-medium tabular-nums text-white/85">{formatCount(favoriteCount) || t('收藏')}</span>
          </button>

          <button type="button" className="group flex flex-col items-center gap-1 cursor-pointer" aria-pressed={commentsOpen}
            aria-label={t('评论')} onClick={() => openComments('episode')}>
            <span className={`flex items-center justify-center w-10 h-10 rounded-[9999px] backdrop-blur-xl border transition-all group-hover:scale-105 ${commentsOpen ? 'bg-[#E50914] border-[#E50914] text-white' : 'bg-white/[0.1] border-white/[0.1] text-white group-hover:bg-white/[0.18]'}`}>
              <span className="material-symbols-outlined text-[20px]">comment</span>
            </span>
            <span className="text-[11px] font-display font-medium tabular-nums text-white/85">{formatCount(commentCount) || t('评论')}</span>
          </button>

          <button type="button" className="group flex flex-col items-center gap-1 cursor-pointer" onClick={dismissCurrent}>
            <span className="flex items-center justify-center w-10 h-10 rounded-[9999px] bg-white/[0.08] group-hover:bg-white/[0.16] group-hover:scale-105 backdrop-blur-xl border border-white/[0.08] text-white/65 group-hover:text-white transition-all">
              <span className="material-symbols-outlined text-[19px]">heart_broken</span>
            </span>
            <span className="text-[11px] text-white/60 group-hover:text-white/85">{t('不感兴趣')}</span>
          </button>
        </aside>

        {/* 底部无边框渐变压暗播控栏 */}
        <footer aria-label={t('播控栏')} className="feed-footer absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent pt-16 pb-3.5 px-6 flex flex-col gap-3">
          {(qualityOpen || rateOpen || danmakuSettingsOpen) && (
            <div className="fixed inset-0 z-30" aria-hidden="true"
              onPointerDown={() => { setQualityOpen(false); setRateOpen(false); setDanmakuSettingsOpen(false); }} />
          )}
          <div
            className="relative w-full h-1.5 bg-white/20 rounded-[9999px] cursor-pointer group select-none"
            role="slider" tabIndex={0} aria-label={t('播放进度')} aria-valuemin={0} aria-valuemax={Math.round(duration) || 0} aria-valuenow={Math.round(displayTime) || 0}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const video = videoRef.current;
              if (!video) return;
              video.currentTime = Math.max(0, Math.min(duration || 0, video.currentTime + (event.key === 'ArrowRight' ? 5 : -5)));
            }}
            onPointerDown={event => {
              if (!duration) return;
              const track = event.currentTarget;
              const seek = clientX => {
                const rect = track.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
                const video = videoRef.current;
                if (video) video.currentTime = ratio * duration;
                setTime(ratio * duration);
              };
              seek(event.clientX);
              const move = moveEvent => seek(moveEvent.clientX);
              const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up, { once: true });
            }}
          >
            <span className="absolute top-0 bottom-0 left-[22%] w-px bg-white/30 pointer-events-none" />
            <span className="absolute top-0 bottom-0 left-[67%] w-px bg-white/30 pointer-events-none" />
            <div className="absolute inset-y-0 left-0 bg-[#E50914] rounded-[9999px] pointer-events-none transition-all duration-100" style={{ width: `${seekPercent}%` }} />
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-[9999px] bg-[#E50914] ring-2 ring-white/80 shadow-[0_0_12px_rgba(229,9,20,0.85)] pointer-events-none transition-transform group-hover:scale-125" style={{ left: `${seekPercent}%` }} />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 shrink-0">
              <button type="button" aria-label={t(playing ? '暂停' : '播放')}
                className="w-9 h-9 rounded-[9999px] bg-white/[0.14] hover:bg-white/[0.24] backdrop-blur-md text-white flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                onClick={togglePlay}>
                <span className="material-symbols-outlined text-[21px]" style={{ fontVariationSettings: "'FILL' 1" }}>{playing ? 'pause' : 'play_arrow'}</span>
              </button>
              <button type="button" aria-label={t('下一条推荐')} title={t('下一条推荐')}
                className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                onClick={() => goTo(index + 1)}>
                <span className="material-symbols-outlined text-[20px]">keyboard_arrow_down</span>
              </button>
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
                className={`relative w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] flex items-center justify-center transition-colors cursor-pointer ${danmaku?.enabled ? 'text-[#E50914]' : 'text-white/60 hover:text-white'}`}
                onClick={() => { if (danmaku?.toggle) danmaku.toggle(); else danmaku?.setEnabled?.(!danmaku?.enabled); }}>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">subtitles</span>
                <span className={`feed-danmaku-state ${danmaku?.enabled ? 'is-on' : ''}`} aria-hidden="true" />
              </button>
              <div className="relative feed-danmaku-settings">
                <button type="button" aria-label={t('弹幕设置')} title={t('弹幕设置')} aria-haspopup="dialog" aria-expanded={danmakuSettingsOpen}
                  className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  onClick={() => { setDanmakuSettingsOpen(open => !open); setQualityOpen(false); setRateOpen(false); }}>
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">settings</span>
                </button>
                {danmakuSettingsOpen && (
                  <DanmakuSettings danmaku={settingsDanmaku} onClose={() => setDanmakuSettingsOpen(false)} maxHeight="min(70vh, 560px)" />
                )}
              </div>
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
                  {QUALITY_OPTIONS.find(option => option.id === quality)?.label || t('自动')}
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
              <button type="button" aria-label={t(fullscreen ? '退出全屏' : '全屏')} title={t(fullscreen ? '退出全屏' : '全屏')}
                className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.12] text-white/85 hover:text-white flex items-center justify-center transition-all cursor-pointer"
                onClick={toggleFullscreen}>
                <span className="material-symbols-outlined text-[19px]">{fullscreen ? 'fullscreen_exit' : 'fullscreen'}</span>
              </button>
            </div>
          </div>
        </footer>

        {holdSpeeding && <div className="feed-speed-pill" role="status">{t('2.5x 快进中')}</div>}

        {activeState.status === 'preparing' && !loading && (
          <div className="feed-preparing" role="status">
            <div className="feed-preparing-ring"><span /></div>
            <strong>{t('正在准备片源')}</strong>
            <span>{t('稍候，马上播放')}</span>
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
        {loading && (
          <div className="feed-status" role="status">
            <div className="feed-status-card">
              <RefreshCw size={24} className="spin" />
              <strong>{t('正在加载推荐')}</strong>
              <span>{tabLabel(tab)}</span>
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

      <TheaterDock open={commentsOpen} label={t('推荐流评论侧栏')}>
        <div className="px-4 pt-4 pb-3 border-b border-white/[0.07] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-white truncate">{t('精选评论')}</span>
            <span className="px-2 py-0.5 rounded-[9999px] bg-white/[0.08] text-[11px] font-display text-white/75 tabular-nums">{formatCount(commentCount) || 0}</span>
          </div>
          <button type="button" aria-label={t('收起评论侧栏')} title={t('收起评论侧栏')}
            className="w-8 h-8 rounded-[9999px] hover:bg-white/[0.08] text-white/55 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            onClick={() => setCommentsOpen(false)}>
            <span className="material-symbols-outlined text-[18px]">chevron_right</span>
          </button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col">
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
        </div>
      </TheaterDock>

      <StudioToast
        visible={Boolean(notice)}
        text={notice?.text || ''}
        action={notice?.action ? (
          <button type="button" className="studio-no-drag pointer-events-auto ml-2 text-[11px] font-semibold text-[#ff9aa2] hover:text-white"
            onClick={event => { event.stopPropagation(); notice.action.run(); }}>
            {notice.action.label}
          </button>
        ) : null}
      />
    </div>
  );
}

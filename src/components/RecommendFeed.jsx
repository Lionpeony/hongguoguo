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
import {
  ChevronLeft, ChevronUp, ChevronDown, Play, Pause, RefreshCw, Share2,
  ExternalLink, Volume2, VolumeX, X, ThumbsUp, MessageSquare, Bookmark,
  Download, EyeOff, Settings, Gauge, RectangleHorizontal, Maximize, Minimize, ListVideo,
} from './icons';
import { useCommentDanmaku, DanmakuSettings } from './CommentDanmaku';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import VideoEnhancement from './VideoEnhancement';
import './RecommendFeed.css';
import './feed/feed-ui.css';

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
const RATE_OPTIONS = [0.75, 1, 1.25, 1.5, 2];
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
    rate: Number.isFinite(saved?.rate) && saved.rate >= 0.5 && saved.rate <= 2 ? saved.rate : 1,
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
  const [liked, setLiked] = useState(() => new Set(readJson(LIKE_KEY, [])));
  const [notice, setNotice] = useState(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTab, setCommentsTab] = useState('reviews');
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [episodeRange, setEpisodeRange] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [fitOpen, setFitOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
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
  const pointerInside = useRef(false);
  const hudHoveredRef = useRef(false);
  const publicVersion = useRef(0);
  const mounted = useRef(true);
  indexRef.current = index;
  selectedVidRef.current = selectedVid;

  const current = items[index] || null;
  const currentId = current ? String(current.series_id) : '';
  const localFavorite = (library.items || []).some(item => item.id === currentId && item.favorite);
  const favorite = cloudFav.signedIn ? cloudFav.ids.has(currentId) : localFavorite;
  const likedNow = liked.has(currentId);
  const commentCount = publicInfo?.reviews?.total || 0;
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

  const anyPop = qualityOpen || rateOpen || fitOpen || settingsOpen || episodesOpen;
  const anyOverlayOpen = anyPop;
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
  const hideChromeSoon = useCallback((ms = 2500) => {
    clearHideTimer();
    if (anyOverlayOpen || hudHoveredRef.current) return;
    hideTimer.current = setTimeout(() => {
      if (!hudHoveredRef.current && !anyOverlayOpen) setChromeVisible(false);
    }, ms);
  }, [anyOverlayOpen, clearHideTimer]);

  useEffect(() => () => clearHideTimer(), [clearHideTimer]);
  useEffect(() => {
    if (anyOverlayOpen || loading || activeState.status !== 'ready' || !playing) {
      clearHideTimer();
      setChromeVisible(true);
    } else if (!pointerInside.current) {
      setChromeVisible(false);
    } else if (!hudHoveredRef.current) {
      hideChromeSoon(2500);
    }
  }, [anyOverlayOpen, loading, activeState.status, playing, clearHideTimer, hideChromeSoon]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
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
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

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
    if (videoRef.current) videoRef.current.style.objectFit = fit;
  }, [fit]);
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
    if (!active || sourcesLoading) return;
    if (loadedRevision.current !== revision) {
      loadedRevision.current = revision;
      tabCache.current.clear();
      loadTab(tab, { force: true });
      return;
    }
    loadTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sourcesLoading, revision, tab]);

  useEffect(() => {
    if (!active || !current) return undefined;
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
          v.poster = current.cover || '';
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
  }, [active, currentId, index, retryTick, quality]);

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
          if (playing && !anyOverlayOpen) hideChromeSoon(2500);
          return true;
        });
        return;
      }
      showChrome();
      if (playing && !anyOverlayOpen) hideChromeSoon(2500);
      if (episodesOpen || settingsOpen) return;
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
    const resolved = nextTab || 'reviews';
    if (commentsOpen && commentsTab === resolved) {
      setCommentsOpen(false);
      return;
    }
    setCommentsTab(resolved);
    setCommentsOpen(true);
  };

  const openInLibrary = useCallback(async () => {
    if (!current) return;
    try {
      const result = await window.electronAPI.playSeries({
        seriesId: currentId,
        vidIndex: episode?.vid_index || 1,
        resume: false,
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

  const episodeDanmaku = useCommentDanmaku({
    seriesId: currentId,
    episodeId: episode?.vid || '',
    active: active && Boolean(episode?.vid) && playing,
  });
  const officialDanmaku = useOfficialDanmaku({
    seriesId: currentId,
    vid: episode?.vid || '',
    active: active && Boolean(episode?.vid) && playing,
    preferences: episodeDanmaku,
  });
  const danmaku = officialDanmaku;
  const settingsDanmaku = {
    ...episodeDanmaku,
    sourceKind: 'official',
    setSource: () => {},
    status: officialDanmaku.status,
    error: officialDanmaku.error,
    retry: officialDanmaku.retry,
  };

  const tabKeyboard = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const at = FEED_TABS.findIndex(item => item.id === tab);
    const next = (at + (event.key === 'ArrowRight' ? 1 : -1) + FEED_TABS.length) % FEED_TABS.length;
    setTab(FEED_TABS[next].id);
  };

  const closePops = () => { setQualityOpen(false); setRateOpen(false); setFitOpen(false); setSettingsOpen(false); setEpisodesOpen(false); };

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
      className={`recommend-feed ${fullscreen ? 'is-fullscreen' : ''} ${commentsOpen ? 'has-comments' : ''} ${chromeVisible ? '' : 'is-chrome-hidden'}`}
      aria-label={t('推荐视频')}
      onPointerEnter={() => { pointerInside.current = true; showChrome(); if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}
      onPointerMove={event => { if (event.pointerType !== 'touch') { pointerInside.current = true; showChrome(); if (playing && !anyOverlayOpen) hideChromeSoon(2500); } }}
      onPointerLeave={() => { pointerInside.current = false; hudHoveredRef.current = false; stopHoldSpeed(); hideChrome(); }}
    >
      <div className="recommend-stage"
        onPointerLeave={stopHoldSpeed}
        onPointerDown={event => {
          showChrome();
          if (event.pointerType === 'touch') hideChromeSoon(3000);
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
        onPointerCancel={stopHoldSpeed}>
      <div className="feed-media">
        {current?.cover && <div className="feed-poster" style={{ backgroundImage: `url("${current.cover}")` }} aria-hidden="true" />}
        <div className="feed-side-scrim" aria-hidden="true" />
        <video
          ref={videoRef}
          crossOrigin="anonymous"
          className={`feed-video${videoEnhance ? ' is-enhanced' : ''}`}
          style={{ objectFit: fit }}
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
            video.volume = volumeRef.current;
            video.muted = mutedRef.current || volumeRef.current === 0;
            video.playbackRate = rateRef.current;
            video.style.objectFit = fit;
          }}
          onEnded={() => {
            if (autoNext && index < items.length - 1) {
              goTo(index + 1);
            } else {
              const v = videoRef.current;
              if (v) { v.currentTime = 0; v.play().catch(() => {}); }
            }
          }}
          onClick={() => { showChrome(); togglePlay(); }}
          onDoubleClick={() => { showChrome(); toggleFullscreen(); }}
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
          <OfficialDanmaku videoRef={videoRef} source="hongguo" available={Boolean(episode?.vid)} danmaku={danmaku} />
        </div>
      </div>

      <div className="feed-scroll" ref={scrollRef} onScroll={handleScroll}
        onWheel={event => {
          if (anyOverlayOpen || event.target.closest?.('.feed-desc.is-open')) return;
          const dy = event.deltaY;
          if (Math.abs(dy) < 12) return;
          event.preventDefault();
          const now = Date.now();
          if (now - wheelLockRef.current < 360) return;
          wheelLockRef.current = now;
          showChrome();
          if (playing && !anyOverlayOpen) hideChromeSoon(2500);
          goTo(indexRef.current + (dy > 0 ? 1 : -1));
        }}>
        {items.map((item, itemIndex) => {
          const isActive = itemIndex === index;
          return (
            <section className={`feed-slide${isActive ? ' is-active' : ''}`} key={`${item.source}:${item.series_id}`} aria-hidden={!isActive}>
              {isActive && (
                <div className="feed-slide-copy">
                  <span className="feed-eyebrow">
                    <span className="feed-eyebrow-dot" aria-hidden="true" />
                    <span>{sourceLabel}{t(' · 重点推荐')}</span>
                  </span>
                  <div className="feed-title-row">
                    <h2 className="feed-title">{item.series_title}</h2>
                    {publicInfo?.rating ? <span className="feed-score">{publicInfo.rating}{t('分')}</span> : null}
                  </div>
                  <p className="feed-meta">
                    {total > 0 ? t('全 {0} 集', [total]) : item.episode_count > 0 ? t('全 {0} 集', [item.episode_count]) : t('短剧')}
                    {episode?.vid_index ? ` · ${t('第 {0} 集', [episode.vid_index])}` : ''}
                  </p>
                  {(tags.length > 0 || cast.length > 0) && (
                    <div className="feed-tags">
                      {tags.map(tag => <span className="feed-tag" key={tag}>{tag}</span>)}
                      {cast.length > 0 && <span className="feed-cast">{t('主演')}：{cast.map(person => person.name).slice(0, 3).join(' / ')}</span>}
                    </div>
                  )}
                  {description && (
                    <div className={`feed-desc${infoOpen ? ' is-open' : ''}`}>
                      <p>{description}</p>
                      <button type="button" className="feed-desc-toggle" onClick={() => setInfoOpen(value => !value)}>
                        {infoOpen ? t('收起') : t('展开简介')}
                      </button>
                    </div>
                  )}
                  <div className="feed-slide-actions">
                    <button type="button" className="feed-cta-primary" onClick={event => { event.stopPropagation(); openInLibrary(); }}>
                      <Play size={15} /><span>{t('观看正片全集')}</span>
                    </button>
                    <button
                      type="button"
                      className={`feed-cta-secondary${favorite ? ' is-active' : ''}`}
                      disabled={cloudFav.busy}
                      onClick={event => { event.stopPropagation(); toggleFavorite(); }}
                    >
                      <Bookmark size={14} /><span>{t(favorite ? '已追剧收藏' : '追剧收藏')}</span>
                    </button>
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <header className="feed-top"
        onPointerEnter={() => { hudHoveredRef.current = true; showChrome(); }}
        onPointerLeave={() => { hudHoveredRef.current = false; if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}>
        <div className="feed-top-left">
          <button type="button" className="feed-back" aria-label={t('返回发现短剧')} title={t('返回发现短剧')}
            onClick={() => onNavigate?.('browse')}>
            <ChevronLeft size={16} />{t('返回发现')}
          </button>
        </div>
        <div className="feed-tabs" role="tablist" aria-label={t('推荐分类')} onKeyDown={tabKeyboard}>
          {FEED_TABS.map(entry => (
            <button key={entry.id} type="button" role="tab" aria-selected={tab === entry.id}
              className={`feed-tab${tab === entry.id ? ' is-active' : ''}`} onClick={() => { showChrome(); setTab(entry.id); }}>
              {t(entry.label)}
            </button>
          ))}
        </div>
        <div className="feed-top-right">
          <span className="feed-counter">{items.length ? `${index + 1}/${items.length}${morePages ? '+' : ''}` : '—'}</span>
          <span className="feed-hint">{t('滚轮 / ↑↓ 切换')}</span>
          <span className="feed-top-divider" aria-hidden="true" />
          <button type="button" className={`feed-autonext-btn${autoNext ? ' is-on' : ''}`} aria-pressed={autoNext}
            title={t(autoNext ? '完播自动切下一部（点击改为循环）' : '单集循环播放（点击改为连播）')}
            onClick={toggleAutoNext}>
            <span className="feed-autonext-dot" aria-hidden="true" />
            <span>{t(autoNext ? '自动连播' : '单集循环')}</span>
          </button>
          <span className="feed-top-divider" aria-hidden="true" />
          <button type="button" className="feed-refresh" aria-label={t('刷新推荐')} title={t('刷新推荐')}
            onClick={() => loadTab(tab, { force: true })}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </header>

      <div className="feed-mini-progress" aria-hidden="true">
        <div className="feed-mini-progress-fill" style={{ width: `${seekPercent}%` }} />
      </div>

      <div className="feed-rail" role="group" aria-label={t('推荐操作')}
        onPointerEnter={() => { hudHoveredRef.current = true; showChrome(); }}
        onPointerLeave={() => { hudHoveredRef.current = false; if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}>
        <div className="feed-rail-nav">
          <button type="button" className="feed-rail-circle is-sm" title={t('上一部 (↑)')} disabled={index <= 0} onClick={() => goTo(index - 1)}>
            <ChevronUp size={17} />
          </button>
          <button type="button" className="feed-rail-circle is-sm" title={t('下一部 (↓)')} disabled={index >= items.length - 1} onClick={() => goTo(index + 1)}>
            <ChevronDown size={17} />
          </button>
        </div>
        <div className="feed-rail-item">
          <button type="button" className={`feed-rail-circle${likedNow ? ' is-active' : ''}`} aria-pressed={likedNow}
            title={t('本机点赞')} onClick={toggleLike}>
            <ThumbsUp size={19} />
          </button>
          <span className="feed-rail-label">{formatCount(likeCount) || t('点赞')}</span>
        </div>
        <div className="feed-rail-item">
          <button type="button" className={`feed-rail-circle${commentsOpen ? ' is-active' : ''}`} aria-pressed={commentsOpen}
            title={t('展开/收起互动抽屉')} onClick={() => openComments('reviews')}>
            <MessageSquare size={18} />
          </button>
          <span className="feed-rail-label">{formatCount(commentCount) || t('评论')}</span>
        </div>
        <div className="feed-rail-item">
          <button type="button" className={`feed-rail-circle${favorite ? ' is-active' : ''}`} aria-pressed={favorite}
            disabled={cloudFav.busy}
            title={t(cloudFav.signedIn ? (favorite ? '取消红果官方收藏' : '收藏到红果账号') : '收藏到本机')} onClick={toggleFavorite}>
            <Bookmark size={18} />
          </button>
          <span className="feed-rail-label">{formatCount(favoriteCount) || t('收藏')}</span>
        </div>
        <div className="feed-rail-item">
          <button type="button" className={`feed-rail-circle${downloads.has(currentId) ? ' is-active' : ''}`}
            title={t('下载当前集')} disabled={!episode} onClick={downloadCurrent}>
            <Download size={18} />
          </button>
          <span className="feed-rail-label">{t(downloads.has(currentId) ? '已加入' : '下载')}</span>
        </div>
        <div className="feed-rail-item">
          <button type="button" className="feed-rail-circle" title={t('不感兴趣')} onClick={dismissCurrent}>
            <EyeOff size={18} />
          </button>
          <span className="feed-rail-label">{t('不感兴趣')}</span>
        </div>
      </div>

      {holdSpeeding && <div className="feed-speed-pill" role="status">{t('2.5x 快进中')}</div>}

      <div className="feed-controls"
        onPointerEnter={() => { hudHoveredRef.current = true; showChrome(); }}
        onPointerLeave={() => { hudHoveredRef.current = false; if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}>
        <div className="feed-progress-wrap">
          {hoverSeek && (
            <span className="feed-progress-tip" style={{ left: `${hoverSeek.pct}%` }}>
              {formatTime(hoverSeek.time)}
            </span>
          )}
          <input
            className="feed-progress"
            type="range"
            min="0"
            max={duration || 0}
            step="0.1"
            value={Math.min(displayTime, duration || 0)}
            style={{ '--feed-progress': `${seekPercent}%` }}
            aria-label={t('播放进度')}
            onPointerMove={event => {
              if (!duration) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
              setHoverSeek({ pct: ratio * 100, time: ratio * duration });
            }}
            onPointerLeave={() => setHoverSeek(null)}
            onPointerDown={event => {
              event.stopPropagation();
              if (!duration) return;
              seekingRef.current = true;
              const inputEl = event.currentTarget;
              const calcTime = clientX => {
                const rect = inputEl.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
                return ratio * duration;
              };
              const initial = calcTime(event.clientX);
              seekDraftRef.current = initial;
              setSeekDraft(initial);
              const onMove = moveEvent => {
                if (!seekingRef.current) return;
                const next = calcTime(moveEvent.clientX);
                seekDraftRef.current = next;
                setSeekDraft(next);
              };
              const commit = upEvent => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', commit);
                window.removeEventListener('pointercancel', commit);
                if (!seekingRef.current) return;
                seekingRef.current = false;
                const next = typeof upEvent?.clientX === 'number'
                  ? calcTime(upEvent.clientX)
                  : (Number.isFinite(seekDraftRef.current) ? seekDraftRef.current : Number(inputEl.value));
                seekDraftRef.current = null;
                const video = videoRef.current;
                if (video && Number.isFinite(next)) video.currentTime = next;
                setTime(next);
                setSeekDraft(null);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', commit, { once: true });
              window.addEventListener('pointercancel', commit, { once: true });
            }}
            onChange={event => {
              const next = Number(event.target.value);
              seekDraftRef.current = next;
              setSeekDraft(next);
              if (!seekingRef.current) {
                const video = videoRef.current;
                if (video && Number.isFinite(next)) video.currentTime = next;
                setTime(next);
                setSeekDraft(null);
                seekDraftRef.current = null;
              }
            }}
          />
        </div>
        <div className="feed-controls-row">
          <button type="button" className="feed-play" aria-label={t(playing ? '暂停' : '播放')} onClick={togglePlay}>
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <span className="feed-time">
            <span>{formatTime(displayTime)}</span>
            <span className="feed-time-sep"> / </span>
            <span>{formatTime(duration)}</span>
          </span>
          <div className="feed-volume">
            <button type="button" className="feed-icon-btn" aria-label={t(muted ? '取消静音' : '静音')} onClick={toggleMuted}>
              {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            <input type="range" min="0" max="100" step="1" value={Math.round((muted ? 0 : volume) * 100)}
              aria-label={t('音量')} aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
              onChange={event => changeVolume(event.target.value)} />
          </div>
          <div className="feed-controls-spacer" />
          <div className="feed-danmaku-group">
            <button
              type="button"
              className={`feed-control-pill is-dm${danmaku?.enabled ? ' is-active' : ''}`}
              aria-pressed={Boolean(danmaku?.enabled)}
              onClick={() => danmaku?.setEnabled?.(!danmaku?.enabled)}
            >
              <span>{t(danmaku?.enabled ? '弹幕 开' : '弹幕 关')}</span>
            </button>
            <button
              type="button"
              className={`feed-icon-circle is-sm${settingsOpen ? ' is-active' : ''}`}
              aria-label={t('弹幕与播放设置')}
              title={t('弹幕与播放设置')}
              onClick={event => {
                event.stopPropagation();
                const next = !settingsOpen;
                closePops();
                setSettingsOpen(next);
              }}
            >
              <Settings size={14} />
            </button>
          </div>
          <button type="button" className={`feed-control-pill${videoEnhance ? ' is-active' : ''}`} aria-pressed={videoEnhance}
            title={t('一键画质增强（锐化与对比度优化）')} onClick={toggleEnhance}>
            <span className="feed-enhance-dot" aria-hidden="true" />
            <span>{t('画质增强')}</span>
          </button>
          <div className="feed-control-anchor">
            <button type="button" className={`feed-control-pill${episodesOpen ? ' is-active' : ''}`}
              onClick={event => {
                event.stopPropagation();
                const next = !episodesOpen;
                closePops();
                if (next) {
                  const curIdx = Math.max(0, (Number(episode?.vid_index) || 1) - 1);
                  setEpisodeRange(Math.floor(curIdx / 50));
                }
                setEpisodesOpen(next);
              }}
              disabled={!detail}>
              <span>{t('选集')}</span>
            </button>
            {episodesOpen && detail && (() => {
              const allEps = detail.episodes || [];
              const epTotal = allEps.length || total;
              const pageCount = Math.max(1, Math.ceil(allEps.length / 50));
              const safeRange = Math.min(episodeRange, pageCount - 1);
              const visibleEps = allEps.slice(safeRange * 50, (safeRange + 1) * 50);
              return (
                <div className="feed-pop feed-pop-episodes" role="dialog" aria-label={t('选集')} onClick={event => event.stopPropagation()}>
                  <div className="feed-settings-head">
                    <strong>{t('选集 · 全 {0} 集', [epTotal])}</strong>
                    <span>{episode?.vid_index ? t('第 {0} 集', [episode.vid_index]) : ''}</span>
                  </div>
                  {pageCount > 1 && (
                    <div className="feed-ep-ranges">
                      {Array.from({ length: pageCount }, (_, i) => {
                        const start = i * 50 + 1;
                        const end = Math.min((i + 1) * 50, allEps.length);
                        return (
                          <button
                            key={start}
                            type="button"
                            className={`feed-ep-range${safeRange === i ? ' is-active' : ''}`}
                            onClick={() => setEpisodeRange(i)}
                          >
                            {start}-{end}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="feed-episode-grid">
                    {visibleEps.map(ep => {
                      const activeEp = String(ep.vid) === String(episode?.vid);
                      return (
                        <button key={ep.vid || ep.vid_index} type="button" disabled={!playable(ep)}
                          className={`feed-episode${activeEp ? ' is-active' : ''}${!playable(ep) ? ' is-locked' : ''}`}
                          onClick={() => { setSelectedVid(String(ep.vid)); setEpisodesOpen(false); }}>
                          {ep.vid_index}{!playable(ep) ? t(' · 锁') : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
          <div className="feed-control-anchor">
            <button type="button" className={`feed-control-pill${rateOpen || rate !== 1 ? ' is-set' : ''}`}
              onClick={event => {
                event.stopPropagation();
                const next = !rateOpen;
                closePops();
                setRateOpen(next);
              }}>
              <span>{t('倍速')} <span className="feed-pill-sub">{Number(rate).toFixed(rate % 1 === 0 ? 1 : 2)}x</span></span>
            </button>
            {rateOpen && (
              <div className="feed-pop feed-pop-rate" role="menu" aria-label={t('倍速')} onClick={event => event.stopPropagation()}>
                {RATE_OPTIONS.map(option => (
                  <button key={option} type="button" role="menuitemradio" aria-checked={rate === option}
                    className={rate === option ? 'is-active' : ''} onClick={() => changeRate(option)}>
                    <span>{Number(option).toFixed(option % 1 === 0 ? 1 : 2)}x</span>
                    {rate === option && <span className="feed-pop-dot" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="feed-icon-circle" aria-label={t(fullscreen ? '退出全屏' : '全屏')} title={t(fullscreen ? '退出全屏' : '全屏')} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
        </div>
      </div>

      {qualityOpen && (
        <div className="feed-pop feed-pop-quality" role="menu" aria-label={t('清晰度')}>
          {QUALITY_OPTIONS.map(option => (
            <button key={option.id} type="button" role="menuitemradio" aria-checked={quality === option.id}
              className={quality === option.id ? 'is-active' : ''} onClick={() => changeQuality(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
      )}
      {fitOpen && (
        <div className="feed-pop feed-pop-fit" role="menu" aria-label={t('画面比例')}>
          {FIT_OPTIONS.map(option => (
            <button key={option.id} type="button" role="menuitemradio" aria-checked={fit === option.id}
              className={fit === option.id ? 'is-active' : ''} onClick={() => { setFit(option.id); setFitOpen(false); }}>
              {t(option.label)}
            </button>
          ))}
        </div>
      )}
      {settingsOpen && (
        <div className="feed-pop feed-pop-settings" role="dialog" aria-label={t('播放设置')}>
          <div className="feed-settings-head"><strong>{t('播放设置')}</strong><button type="button" className="feed-icon-btn" aria-label={t('关闭设置')} onClick={() => setSettingsOpen(false)}><X size={16} /></button></div>
          <div className="feed-settings-grid">
            <span>{t('清晰度')}</span>
            <div className="feed-segmented">{QUALITY_OPTIONS.map(option => <button key={option.id} type="button" className={quality === option.id ? 'is-active' : ''} onClick={() => setQuality(option.id)}>{option.label}</button>)}</div>
            <span>{t('倍速')}</span>
            <div className="feed-segmented">{RATE_OPTIONS.map(option => <button key={option} type="button" className={rate === option ? 'is-active' : ''} onClick={() => changeRate(option)}>{option === 1 ? '1×' : `${option}×`}</button>)}</div>
            <span>{t('画面比例')}</span>
            <div className="feed-segmented">{FIT_OPTIONS.map(option => <button key={option.id} type="button" className={fit === option.id ? 'is-active' : ''} onClick={() => setFit(option.id)}>{t(option.label)}</button>)}</div>
          </div>
          <div className="feed-settings-danmaku">
            <DanmakuSettings danmaku={settingsDanmaku} onClose={() => setSettingsOpen(false)} maxHeight={260} />
          </div>
        </div>
      )}
      {anyPop && <div className="feed-pop-backdrop" onClick={closePops} />}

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

      {notice && (
        <div className="feed-toast dm-toast dm-toast-success" role="status" onClick={() => setNotice(null)}>
          <span>{notice.text}</span>
          {notice.action && <button type="button" onClick={event => { event.stopPropagation(); notice.action.run(); }}>{notice.action.label}</button>}
        </div>
      )}
      </div>

      <FeedComments
        docked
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
      />
    </div>
  );
}

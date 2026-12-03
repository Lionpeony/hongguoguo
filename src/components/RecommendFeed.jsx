import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage } from '../i18n';
import useMediaSources from './useMediaSources';
import { mediaSourceLabel } from './mediaSourcesModel.mjs';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import {
  FEED_TABS, filterDismissed, formatCount, formatTime, guessFeed, mergeFeedItems,
  normalizeFeedItem, tabLabel,
} from './feed/feedModel.mjs';
import FeedComments from './feed/FeedComments';
import {
  ChevronLeft, Play, Pause, RefreshCw, Share2,
  ExternalLink, Volume2, VolumeX, X, ThumbsUp, MessageSquare, Bookmark,
  Download, EyeOff, Settings, Gauge, RectangleHorizontal, Maximize, Minimize, ListVideo,
} from './icons';
import { useCommentDanmaku, DanmakuSettings } from './CommentDanmaku';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import './RecommendFeed.css';
import './feed/feed-ui.css';

const PREF_KEY = 'hongguo:playback-preferences';
const QUALITY_KEY = 'hongguo:online-quality';
const FIT_KEY = 'hongguo:feed-fit';
const DISMISS_KEY = 'hongguo:recommend-dismissed:v1';
const LIKE_KEY = 'hongguo:feed-liked:v1';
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
  const [tab, setTab] = useState('recommended');
  const [items, setItems] = useState([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeState, setActiveState] = useState({ status: 'idle', error: '' });
  const [detail, setDetail] = useState(null);
  const [episode, setEpisode] = useState(null);
  const [publicInfo, setPublicInfo] = useState(null);
  const [selectedVid, setSelectedVid] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const prefs = useMemo(readPrefs, []);
  const [volume, setVolume] = useState(prefs.volume);
  const [muted, setMuted] = useState(prefs.muted);
  const [rate, setRate] = useState(prefs.rate);
  const [quality, setQuality] = useState(readQuality);
  const [fit, setFit] = useState(readFit);
  const [library, setLibrary] = useState(() => {
    try { return typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [], error: '' }; }
    catch { return { items: [], error: '' }; }
  });
  const [dismissed, setDismissed] = useState(() => new Set(readJson(DISMISS_KEY, [])));
  const [liked, setLiked] = useState(() => new Set(readJson(LIKE_KEY, [])));
  const [notice, setNotice] = useState(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTab, setCommentsTab] = useState('reviews');
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [fitOpen, setFitOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [retryTick, setRetryTick] = useState(0);
  const [downloads, setDownloads] = useState(() => new Set());

  const scrollRef = useRef(null);
  const videoRef = useRef(null);
  const feedRef = useRef(null);
  const detailCache = useRef(new Map());
  const streamCache = useRef(new Map());
  const publicCache = useRef(new Map());
  const tabCache = useRef(new Map());
  const loadVersion = useRef(0);
  const loadedRevision = useRef(-1);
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
  const favorite = (library.items || []).some(item => item.id === currentId && item.favorite);
  const likedNow = liked.has(currentId);
  const commentCount = publicInfo?.reviews?.total || 0;
  const likeCount = (publicInfo?.like_count || 0) + (likedNow ? 1 : 0);
  const favoriteCount = (publicInfo?.favorite_count || 0) + (favorite ? 1 : 0);
  const description = detail?.description || publicInfo?.description || current?.intro || '';
  const total = Number(detail?.total) || Number(current?.episode_count) || 0;
  const sourceLabel = current ? mediaSourceLabel(current.source || current.series_id, sources) : '';
  const seekPercent = duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0;
  const tags = publicInfo?.tags || current?.tags || [];
  const cast = Array.isArray(publicInfo?.cast) ? publicInfo.cast : [];
  const tabState = tabCache.current.get(tab) || null;
  const morePages = tabState ? !tabState.done : false;

  const showNotice = useCallback((text, action) => {
    setNotice({ text, action: action || null, id: Date.now() });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), action ? 6000 : 3000);
  }, []);

  const anyPop = qualityOpen || rateOpen || fitOpen || settingsOpen || episodesOpen;
  const anyOverlayOpen = commentsOpen || anyPop;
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
    if (anyOverlayOpen || loading || activeState.status !== 'ready') {
      clearHideTimer();
      setChromeVisible(true);
    } else if (!pointerInside.current) {
      setChromeVisible(false);
    }
  }, [anyOverlayOpen, loading, activeState.status, clearHideTimer]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => () => { clearTimeout(noticeTimer.current); }, []);

  useEffect(() => {
    if (typeof subscribeLocalLibrary !== 'function') return undefined;
    return subscribeLocalLibrary(setLibrary);
  }, []);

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
    const resolved = await withTimeout(
      window.electronAPI.searchResolve(id, { contentType: item.content_type }),
      20000, '加载分集超时',
    );
    if (!resolved?.success) throw new Error(resolved?.error || '加载分集失败');
    const data = resolved.data;
    if (!data) throw new Error('分集数据为空');
    detailCache.current.set(id, data);
    return data;
  }, []);

  const firstPlayable = useCallback(data => (data?.episodes || []).find(playable) || null, []);

  const prepare = useCallback(async (item, options = {}) => {
    const id = itemKey(item);
    const data = await ensureDetail(item);
    let chosen = options.vid
      ? (data.episodes || []).find(ep => String(ep.vid) === String(options.vid))
      : (options.episode || firstPlayable(data));
    if (!playable(chosen) && options.vid) chosen = options.episode || firstPlayable(data);
    if (!playable(chosen)) throw new Error('暂无可播放分集');
    const chosenQuality = options.quality || qualityRef.current;
    const key = `${id}:${chosen.vid}:${chosenQuality}`;
    const existing = streamCache.current.get(key);
    if (existing) return { detail: data, episode: chosen, entry: existing };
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
    const version = ++loadVersion.current;
    setLoading(true);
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
          const primarySource = list.find(source => source.id === 'hongguo') || list[0];
          const primaryPages = await Promise.all(
            ['hot-drama', 'real-drama'].map(category => fetchBrowse(primarySource, [category], 1, options.force)),
          );
          next = mergeFeedItems(...primaryPages);
          if (!next.length) {
            const fallbackPages = await Promise.all(list.map(source => fetchBrowse(source, ['hot-drama', 'real-drama', 'comic-drama'], 1, options.force)));
            next = mergeFeedItems(...fallbackPages);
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
      setItems(next);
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
  }, [dismissed, fetchBrowse, library.items, releaseAll, revision, sources]);

  const loadMore = useCallback(async () => {
    const state = tabCache.current.get(tab);
    if (!state || state.done || !['comic', 'real', 'recommended'].includes(tab)) return;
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
    const nextState = { ...state, items: merged, page, done: fresh.length < 5 };
    tabCache.current.set(tab, nextState);
    setItems(merged);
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
        if (next) prepare(next, { quality: qualityRef.current, prefetch: true }).catch(() => {});
        const keep = [`${currentId}:${prepared.episode.vid}:${prepared.entry.quality}`];
        if (next) {
          const nextDetail = detailCache.current.get(itemKey(next));
          const nextEp = nextDetail ? firstPlayable(nextDetail) : null;
          if (nextEp) keep.push(`${itemKey(next)}:${nextEp.vid}:${qualityRef.current}`);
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
    if (!active) return undefined;
    const onKey = event => {
      if (event.target.closest?.('input, select, textarea, [role="dialog"]')) return;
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
      if (event.key === 'ArrowDown') { event.preventDefault(); goTo(indexRef.current + 1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); goTo(indexRef.current - 1); }
      else if (event.key === ' ') { event.preventDefault(); togglePlay(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, commentsOpen, episodesOpen, settingsOpen, playing, anyOverlayOpen, goTo, togglePlay, showChrome, hideChromeSoon, clearHideTimer]);

  useEffect(() => {
    if (index >= items.length - 5 && items.length >= 30) loadMore();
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

  const toggleFavorite = () => {
    if (!current || typeof saveLocalSeries !== 'function') return;
    const next = saveLocalSeries({
      id: currentId,
      title: current.series_title || '',
      cover: current.cover || '',
      favorite: !favorite,
    });
    setLibrary(next);
    if (next.error) showNotice(next.error);
    else showNotice(favorite ? '已取消收藏' : '已收藏到本机');
  };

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

  return (
    <div ref={feedRef} className={`recommend-feed ${fullscreen ? 'is-fullscreen' : ''} ${commentsOpen ? 'has-comments' : ''} ${chromeVisible ? '' : 'is-chrome-hidden'}`} aria-label={t('推荐视频')}>
      <div className="recommend-stage"
        onPointerEnter={() => { pointerInside.current = true; showChrome(); if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}
        onPointerMove={event => { if (event.pointerType !== 'touch') { showChrome(); if (playing && !anyOverlayOpen) hideChromeSoon(2500); } }}
        onPointerLeave={() => { pointerInside.current = false; hudHoveredRef.current = false; hideChrome(); }}
        onPointerDown={event => { showChrome(); if (event.pointerType === 'touch') hideChromeSoon(3000); }}>
      <div className="feed-media">
        {current?.cover && <div className="feed-poster" style={{ backgroundImage: `url("${current.cover}")` }} aria-hidden="true" />}
        <div className="feed-side-scrim" aria-hidden="true" />
        <video
          ref={videoRef}
          className="feed-video"
          style={{ objectFit: fit }}
          playsInline
          muted={muted}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={event => setTime(event.currentTarget.currentTime || 0)}
          onLoadedMetadata={event => {
            const video = event.currentTarget;
            setDuration(Number.isFinite(video.duration) ? video.duration : 0);
            video.volume = volumeRef.current;
            video.muted = mutedRef.current || volumeRef.current === 0;
            video.playbackRate = rateRef.current;
            video.style.objectFit = fit;
          }}
          onEnded={() => { if (index < items.length - 1) goTo(index + 1); }}
          onClick={() => { showChrome(); togglePlay(); }}
          onDoubleClick={() => { showChrome(); toggleFullscreen(); }}
          onError={() => setActiveState({ status: 'error', error: '播放失败，请重试本集' })}
        />
        <div className="feed-copy-scrim" aria-hidden="true" />
        <div className="feed-danmaku">
          <OfficialDanmaku videoRef={videoRef} source="hongguo" available={Boolean(episode?.vid)} danmaku={danmaku} />
        </div>
      </div>

      <div className="feed-scroll" ref={scrollRef} onScroll={handleScroll}>
        {items.map((item, itemIndex) => {
          const isActive = itemIndex === index;
          return (
            <section className={`feed-slide${isActive ? ' is-active' : ''}`} key={`${item.source}:${item.series_id}`} aria-hidden={!isActive}>
              {isActive && (
                <div className="feed-slide-copy">
                  <span className="feed-eyebrow">{sourceLabel}{t(' · 推荐')}</span>
                  <h2 className="feed-title">{item.series_title}</h2>
                  <p className="feed-meta">
                    {total > 0 ? t('全 {0} 集', [total]) : item.episode_count > 0 ? t('全 {0} 集', [item.episode_count]) : t('短剧')}
                    {publicInfo?.rating ? ` · ${t('评分')} ${publicInfo.rating}` : ''}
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
                    <button type="button" className="feed-inline-btn" onClick={event => { event.stopPropagation(); openInLibrary(); }}>
                      <ExternalLink size={14} />{t('在剧库看全集')}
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
        <button type="button" className="feed-back" aria-label={t('返回发现短剧')} title={t('返回发现短剧')}
          onClick={() => onNavigate?.('browse')}>
          <ChevronLeft size={17} />{t('发现')}
        </button>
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
          <span className="feed-hint">{t('滚轮/↑↓ 切换')}</span>
          <button type="button" className="feed-refresh" aria-label={t('刷新推荐')} title={t('刷新推荐')}
            onClick={() => loadTab(tab, { force: true })}>
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </header>

      <div className="feed-rail" role="group" aria-label={t('推荐操作')}
        onPointerEnter={() => { hudHoveredRef.current = true; showChrome(); }}
        onPointerLeave={() => { hudHoveredRef.current = false; if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}>
        <button type="button" className={`feed-rail-btn${likedNow ? ' is-active' : ''}`} aria-pressed={likedNow}
          title={t('本机点赞')} onClick={toggleLike}>
          <ThumbsUp size={20} /><span>{formatCount(likeCount) || t('点赞')}</span>
        </button>
        <button type="button" className="feed-rail-btn" title={t('查看评论')} onClick={() => openComments('reviews')}>
          <MessageSquare size={20} /><span>{formatCount(commentCount) || t('评论')}</span>
        </button>
        <button type="button" className={`feed-rail-btn${favorite ? ' is-active' : ''}`} aria-pressed={favorite}
          title={t('收藏到本机')} onClick={toggleFavorite}>
          <Bookmark size={20} /><span>{formatCount(favoriteCount) || t('收藏')}</span>
        </button>
        <button type="button" className="feed-rail-btn" title={t('复制分享链接')} onClick={share}>
          <Share2 size={20} /><span>{t('分享')}</span>
        </button>
        <button type="button" className={`feed-rail-btn${downloads.has(currentId) ? ' is-active' : ''}`}
          title={t('下载当前集')} disabled={!episode} onClick={downloadCurrent}>
          <Download size={20} /><span>{t(downloads.has(currentId) ? '已加入' : '下载')}</span>
        </button>
        <button type="button" className="feed-rail-btn" title={t('不感兴趣')} onClick={dismissCurrent}>
          <EyeOff size={20} /><span>{t('不感兴趣')}</span>
        </button>
      </div>

      <div className="feed-controls"
        onPointerEnter={() => { hudHoveredRef.current = true; showChrome(); }}
        onPointerLeave={() => { hudHoveredRef.current = false; if (playing && !anyOverlayOpen) hideChromeSoon(2500); }}>
        <input
          className="feed-progress"
          type="range"
          min="0"
          max={duration || 0}
          step="0.1"
          value={Math.min(time, duration || 0)}
          style={{ '--feed-progress': `${seekPercent}%` }}
          aria-label={t('播放进度')}
          onChange={event => {
            const video = videoRef.current;
            const next = Number(event.target.value);
            if (video) video.currentTime = next;
            setTime(next);
          }}
        />
        <div className="feed-controls-row">
          <button type="button" className="feed-play" aria-label={t(playing ? '暂停' : '播放')} onClick={togglePlay}>
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <span className="feed-time">{formatTime(time)} / {formatTime(duration)}</span>
          <div className="feed-volume">
            <button type="button" className="feed-icon-btn" aria-label={t(muted ? '取消静音' : '静音')} onClick={toggleMuted}>
              {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input type="range" min="0" max="100" step="1" value={Math.round((muted ? 0 : volume) * 100)}
              aria-label={t('音量')} aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
              onChange={event => changeVolume(event.target.value)} />
          </div>
          <div className="feed-controls-spacer" />
          <span className="feed-control-divider" aria-hidden="true" />
          <button type="button" className="feed-control-btn" onClick={() => { closePops(); setEpisodesOpen(true); }} disabled={!detail}>
            <ListVideo size={17} /><span>{t('选集')}{total ? ` 全${total}集` : ''}</span>
          </button>
          <button type="button" className={`feed-control-btn${quality !== 'auto' ? ' is-set' : ''}`} onClick={() => { closePops(); setQualityOpen(value => !value); }}>
            <span className="feed-quality-mark">{QUALITY_OPTIONS.find(option => option.id === quality)?.label || '自动'}</span>
          </button>
          <button type="button" className={`feed-control-btn${rate !== 1 ? ' is-set' : ''}`} onClick={() => { closePops(); setRateOpen(value => !value); }}>
            <Gauge size={17} /><span>{rate === 1 ? t('倍速') : `${rate}×`}</span>
          </button>
          <button type="button" className={`feed-control-btn${fit !== 'contain' ? ' is-set' : ''}`} onClick={() => { closePops(); setFitOpen(value => !value); }}>
            <RectangleHorizontal size={17} /><span>{FIT_OPTIONS.find(option => option.id === fit)?.label || t('画面')}</span>
          </button>
          <button type="button" className="feed-icon-btn" aria-label={t('设置')} title={t('设置')} onClick={() => { closePops(); setSettingsOpen(true); }}>
            <Settings size={18} />
          </button>
          <button type="button" className="feed-icon-btn" aria-label={t(fullscreen ? '退出全屏' : '全屏')} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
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
      {rateOpen && (
        <div className="feed-pop feed-pop-rate" role="menu" aria-label={t('倍速')}>
          {RATE_OPTIONS.map(option => (
            <button key={option} type="button" role="menuitemradio" aria-checked={rate === option}
              className={rate === option ? 'is-active' : ''} onClick={() => changeRate(option)}>
              {option === 1 ? t('正常') : `${option}×`}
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
      {episodesOpen && detail && (
        <div className="feed-pop feed-pop-episodes" role="dialog" aria-label={t('选集')}>
          <div className="feed-settings-head"><strong>{t('选集')}</strong><span>{t('全 {0} 集', [detail.episodes?.length || total])}</span><button type="button" className="feed-icon-btn" aria-label={t('关闭选集')} onClick={() => setEpisodesOpen(false)}><X size={16} /></button></div>
          <div className="feed-episode-grid">
            {(detail.episodes || []).map(ep => {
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

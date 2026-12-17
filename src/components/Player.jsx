import { Msi } from "./msi";
import { t, useLanguage } from '../i18n';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import useFloatingPlayer from './useFloatingPlayer';
import useDialogKeyboard from './useDialogKeyboard';
import PlayerControls from './PlayerControls';
import SoftwareVideo from './SoftwareVideo';
import { bindTouchHoldSpeed } from './touchHoldSpeed.mjs';
import CommentDanmaku, { useCommentDanmaku } from './CommentDanmaku';
import OfficialDanmaku, { useOfficialDanmaku } from './OfficialDanmaku';
import { useDanmakuSource, writeDanmakuSource } from './danmakuSource.mjs';
import { SHORTCUT_ACTIONS, adjustPlaybackRate, formatShortcut, ignoresPlaybackShortcut, readShortcuts, shortcutKey, subscribeShortcuts } from '../shortcuts';
import FeedComments from './feed/FeedComments';
import VideoEnhancement, { useVideoEnhancement, useVideoFps } from './VideoEnhancement';
import useAudioLoudness from './useAudioLoudness';
import PlayerStatsOverlay from './PlayerStatsOverlay';
import { detectHevcSupport } from './mediaCapabilities';
import SeriesPicker from './SeriesPicker';
import TheaterDock, { StudioWindowControls, StudioToast } from './studio/StudioUi';
import useSeriesSeasons, { extractSeasonBadge, extractSeasonNumber } from './useSeriesSeasons';
import PlayerDialogs from './PlayerDialogs';
import ProgramSheet from './ProgramSheet';
import './Player.css';
import './studio/studio.css';
import './player-cinema.css';
import { readLocalLibrary, saveLocalSeries, subscribeLocalLibrary } from '../localLibrary';
import { allowsLowerQuality } from '../playbackQualityPolicy.mjs';
import { readJsonPreference, readStringPreference, writeJsonPreference, writeStringPreference } from '../lib/preferences.mjs';
import usePlaybackProgress from './usePlaybackProgress';
import {
  PLAYBACK_BUDGET_MS,
  rejectsPlaybackSource,
  stopsQualityFallback,
  prepareOnlineWithBudget as sharedPrepareOnlineWithBudget,
} from './playback/playbackStateMachine.mjs';
import useExternalSubtitle from './playback/useExternalSubtitle';
import SubtitleOverlay from './playback/SubtitleOverlay';
import { Play, Film, Download, Check, RefreshCw, Layers, Trash2, ChevronDown, ChevronUp, ChevronLeft, Zap, X, Heart, Share2, MessageSquare, Danmaku, Info, Settings, Bookmark } from './icons';

const localMediaKey = (seriesId, episode) => JSON.stringify([seriesId, episode?.vid, episode?.vid_index, episode?.fileUrl, episode?.fileSize, episode?.taskId]);
// 预取失败后短暂退避，避免 timeupdate 4Hz 反复撞同一个坏节点。
const PREFETCH_RETRY_MS = 15 * 1000;
// 播放期间最多预取后续两集；跳到更远时再按新位置补齐。
const PREFETCH_AHEAD = 2;
const AUTO_ONLINE_QUALITIES = ['auto'];
const playbackQualities = (quality, seriesId) => quality === 'auto' && !/^(xifan|hema|reelshort|dramabox|custom):/.test(seriesId)
  ? AUTO_ONLINE_QUALITIES : [quality === 'compat' ? 'auto' : quality];
// 主进程有 45s 总预算；渲染层复用统一预算封装，IPC 卡住时也能落到“可控失败”并释放会话。
const prepareOnlineWithBudget = (payload, timeoutMs = PLAYBACK_BUDGET_MS.INTERACTIVE) =>
  sharedPrepareOnlineWithBudget(payload, timeoutMs);
const PLAYBACK_PREFERENCES_KEY = 'hongguo:playback-preferences';
const readPlaybackPreferences = () => {
  const saved = readJsonPreference(PLAYBACK_PREFERENCES_KEY, null);
  return {
    rate: Number.isFinite(saved?.rate) && saved.rate >= 0.25 && saved.rate <= 4 ? saved.rate : 1,
    volume: Number.isFinite(saved?.volume) && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 0.5,
    muted: saved?.muted === true,
  };
};

const prefetchKey = (seriesId, vid, quality) => JSON.stringify([String(seriesId || ''), String(vid || ''), quality || 'auto']);

/**
 * Player —— 内置播放器
 *
 * 设计要点：
 *  - 直接播本地 file:// 文件（实测支持 seek），无需流服务器
 *  - 「边下边看」：下一集若还在下载，显示等待态并轮询，下完自动接上
 *  - 断点续播：按 series_id 记住看到第几集、第几秒
 */
function Player({ target, onNavigate, onSeriesSelected, onFloatingChange, active = true, portrait = false, actionsHidden = false, episodesOpen = false, setEpisodesOpen, backTo = 'browse' }) {
  useLanguage();
  const mobile = window.electronAPI.platform === 'android';
  const backLabel = ({
    recommend: '返回推荐流',
    detail: '返回剧集详情',
    rankings: '返回榜单',
    history: '返回历史',
    calendar: '返回收藏',
    account: '返回账号',
  })[backTo] || '返回发现';
  const enhancement = useVideoEnhancement();
  const [statsOpen, setStatsOpen] = useState(false);
  const [streamMeta, setStreamMeta] = useState({});
  const [shortcuts, setShortcuts] = useState(readShortcuts);
  const [showDanmakuControls, setShowDanmakuControls] = useState(false);
  useEffect(() => subscribeShortcuts(setShortcuts), []);
  const [playbackSettingSaving, setPlaybackSettingSaving] = useState(false);
  const playbackSettingPending = useRef(false);
  const playbackSettingRevision = useRef(0);
  const [windowFill, setWindowFill] = useState(false);
  const [lightsOffEnabled, setLightsOffEnabled] = useState(false);
  const [lightsDimmed, setLightsDimmed] = useState(false);
  const [backgroundCompat, setBackgroundCompat] = useState(false);
  const bgCompatKeyRef = useRef('');
  const [controlsHidden, setControlsHidden] = useState(false);
  useEffect(() => {
    const layout = document.querySelector('.app-layout');
    layout?.classList.toggle('player-controls-hidden', !!controlsHidden);
    return () => layout?.classList.remove('player-controls-hidden');
  }, [controlsHidden]);
  useEffect(() => { setWindowFill(false); }, [portrait, active]);
  const [seriesList, setSeriesList] = useState([]);
  const [activeSeriesId, setActiveSeriesId] = useState('');
  const [pictureChoice, setPictureChoice] = useState(null);
  const savedPictureMode = useMemo(() => (
    readStringPreference(`hongguo:picture-mode:${activeSeriesId}`, 'fit') === 'width' ? 'width' : 'fit'
  ), [activeSeriesId]);
  const pictureMode = pictureChoice?.seriesId === activeSeriesId ? pictureChoice.mode : savedPictureMode;
  const changePictureMode = mode => {
    if (!activeSeriesId || !['fit', 'width'].includes(mode)) return;
    setPictureChoice({ seriesId: activeSeriesId, mode });
    if (!writeStringPreference(`hongguo:picture-mode:${activeSeriesId}`, mode)) {
      showToast('画面模式已切换，但未能保存；下次打开可能恢复默认');
    }
  };
  const [detail, setDetail] = useState(null); // { series_title, episodes: [...], total, completedCount }
  const [detailError, setDetailError] = useState('');
  const [currentIndex, setCurrentIndex] = useState(1);
  const extSubtitle = useExternalSubtitle(`${activeSeriesId}:${currentIndex}`);
  const [epViewMode, setEpViewMode] = useState('list');
  const isWinPlatform = window.electronAPI?.platform === 'win32' || (!window.electronAPI?.platform && /Win/.test(navigator.platform));
  const [skipOutroSec, setSkipOutroSec] = useState(() => {
    const v = Number(readStringPreference('hongguo:skip-outro-sec', '0'));
    return [0, 5, 8, 12].includes(v) ? v : 0;
  });
  const skipOutroTriggeredRef = useRef('');
  const softwareDecodeWatchdogRef = useRef(null);
  const cycleSkipOutro = () => {
    const order = [0, 5, 8, 12];
    const next = order[(order.indexOf(skipOutroSec) + 1) % order.length];
    setSkipOutroSec(next);
    writeStringPreference('hongguo:skip-outro-sec', String(next));
    showToast(next > 0 ? `已开启自动跳过片尾 ${next} 秒` : '已关闭自动跳过片尾');
  };
  const [nativePictureInPicture, setNativePictureInPicture] = useState(false);
  useEffect(() => window.electronAPI.onNativePictureInPicture?.(enabled => {
    setNativePictureInPicture(enabled); onFloatingChange?.(enabled);
  }), [onFloatingChange]);
  const floatingPlayer = useFloatingPlayer(t('{0} · 第 {1} 集', [detail?.series_title || t('红果短剧'), currentIndex]), onFloatingChange, snapshot => {
    pendingSeekRef.current = snapshot.currentTime;
    pendingAutoplayRef.current = !snapshot.paused;
  });
  const playbackActive = active || floatingPlayer.floating || nativePictureInPicture;
  const [autoNext, setAutoNext] = useState(true);
  const [autoAdvancing, setAutoAdvancing] = useState(false);
  const [cacheNext, setCacheNext] = useState(true);
  const [focusRevision, setFocusRevision] = useState(0);
  const [playbackPreferences] = useState(readPlaybackPreferences);
  const [playbackRate, setPlaybackRate] = useState(playbackPreferences.rate);
  const [downloadQuality, setDownloadQuality] = useState('auto');
  const [followingDownload, setFollowingDownload] = useState(false);
  const followingDownloadRef = useRef(false);
  const [onlineQualityChoice, setOnlineQualityChoice] = useState(() => {
    const value = readStringPreference('hongguo:online-quality', 'auto');
    return ['720p', '1080p', 'compat'].includes(value) ? value : 'auto';
  });
  const supportsOnlineQuality = !/^(xifan|hema|reelshort|dramabox|custom):/.test(activeSeriesId);
  const onlineQuality = supportsOnlineQuality ? onlineQualityChoice : 'auto';
  const [qualityLoading, setQualityLoading] = useState(true);
  const [waitingFor, setWaitingFor] = useState(null); // 正在等待下载的集号
  const [toast, setToast] = useState(null);
  const [rateNotice, setRateNotice] = useState(null);
  const [loading, setLoading] = useState(false);
  const [merging, setMerging] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);   // 剧集选择面板
  const [seasonsOpen, setSeasonsOpen] = useState(false); // 同系列其他季集浮层
  const [episodesRailOpen, setEpisodesRailOpen] = useState(false); // 独立播放页默认收起右侧选集栏
  const [theaterTab, setTheaterTab] = useState('comments');
  const [programOpen, setProgramOpen] = useState(false);
  const programButtonRef = useRef(null);
  const [pickerQuery, setPickerQuery] = useState('');

  // 在线播放（按需流式或临时准备后缓存）
  const [onlineVid, setOnlineVid] = useState(null);
  const [onlineUrl, setOnlineUrl] = useState('');
  const [mediaBuffering, setMediaBuffering] = useState(false);
  const mediaBufferingTimerRef = useRef(null);
  const initialLoadStateRef = useRef({ startedAt: 0, retries: 0, lastBufferedEnd: 0, src: '' });
  const seekChaseRef = useRef({ target: null, at: 0, timer: null });
  const commitSeekTarget = useCallback((targetSec, { immediate = false } = {}) => {
    const video = videoRef.current;
    if (!video) return;
    const limit = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
    const clamped = Math.max(0, Math.min(limit, Number(targetSec) || 0));
    const chase = seekChaseRef.current;
    chase.target = clamped;
    chase.at = Date.now();
    clearTimeout(chase.timer);
    const apply = () => {
      chase.timer = null;
      const v = videoRef.current;
      if (!v) return;
      try { v.currentTime = chase.target; }
      catch { showToast('暂时无法跳转，请稍后重试'); }
    };
    if (immediate) apply();
    else chase.timer = setTimeout(apply, 90);
  }, []);
  const seekByDelta = useCallback((deltaSec) => {
    const video = videoRef.current;
    if (!video) return;
    const chase = seekChaseRef.current;
    const base = (chase.target != null && Date.now() - chase.at < 1500)
      ? chase.target
      : (video.currentTime || 0);
    commitSeekTarget(base + deltaSec, { immediate: false });
  }, [commitSeekTarget]);
  const clearMediaBuffering = useCallback(() => {
    clearTimeout(mediaBufferingTimerRef.current);
    mediaBufferingTimerRef.current = null;
    setMediaBuffering(false);
  }, []);
  const scheduleMediaBuffering = useCallback(() => {
    clearTimeout(mediaBufferingTimerRef.current);
    mediaBufferingTimerRef.current = setTimeout(() => {
      mediaBufferingTimerRef.current = null;
      setMediaBuffering(true);
    }, 450);
  }, []);
  const [holdingFrame, setHoldingFrame] = useState(false);
  const [frameWaiting, setFrameWaiting] = useState(false);
  const [onlineProgress, setOnlineProgress] = useState(null); // {percent, phase}
  const [cacheInfo, setCacheInfo] = useState({ count: 0, bytes: 0 });
  const [downloadedRevision, setDownloadedRevision] = useState(0);
  const [downloadedMap, setDownloadedMap] = useState({}); // series_id -> {completed,total}
  const [storageMap, setStorageMap] = useState({});       // series_id -> {files,bytes}
  const { seasons: seriesSeasons, sameIpWorks, loading: seasonsLoading, error: seasonsError, reload: reloadSeasons } = useSeriesSeasons(activeSeriesId, { autoRemote: true, seriesTitle: detail?.series_title || '' });
  const nextSeasonWork = useMemo(() => {
    if (!seriesSeasons.length || !activeSeriesId) return null;
    const curNum = extractSeasonNumber(detail?.series_title || '') || 1;
    return seriesSeasons.find(s => !s.upcoming && String(s.series_id) !== String(activeSeriesId) && Number(s.seasonNumber) === curNum + 1) || null;
  }, [seriesSeasons, activeSeriesId, detail?.series_title]);
  const fullSeasons = useMemo(() => {
    if (!seriesSeasons.length) return [];
    const currentInList = seriesSeasons.some(s => String(s.series_id) === String(activeSeriesId));
    const list = currentInList ? seriesSeasons : [
      ...seriesSeasons,
      {
        series_id: activeSeriesId,
        series_title: detail?.series_title || '',
        seasonBadge: extractSeasonBadge(detail?.series_title || '', 0),
        seasonNumber: extractSeasonNumber(detail?.series_title || '') || 0,
      },
    ];
    return [...list].sort((a, b) => {
      const sa = Number(a?.seasonNumber) || extractSeasonNumber(a?.seasonBadge || a?.series_title) || 999;
      const sb = Number(b?.seasonNumber) || extractSeasonNumber(b?.seasonBadge || b?.series_title) || 999;
      return sa - sb;
    });
  }, [seriesSeasons, activeSeriesId, detail?.series_title]);
  const seasonNumber = extractSeasonNumber(detail?.series_title || '') || 1;
  const seasonBadge = extractSeasonBadge(detail?.series_title || '', 0);
  const seasonLabel = /^系列 #/.test(seasonBadge) ? t('第 {0} 季', [String(seasonNumber)]) : seasonBadge;
  const nextSeasonRef = useRef(null);
  nextSeasonRef.current = nextSeasonWork;
  const [storageTotal, setStorageTotal] = useState({ files: 0, bytes: 0 });
  const [autoDelete, setAutoDelete] = useState(false);    // 看完自动删本地文件
  const [confirmAsk, setConfirmAsk] = useState(null);     // {title, message, danger, onOk}

  // 兼容模式：本机解不了 HEVC 时转码为 H.264
  const [autoCompat, setAutoCompat] = useState(true);
  const [softwareDecode, setSoftwareDecode] = useState(() => (
    readStringPreference('hongguo:software-decode', 'false') === 'true'
  ));
  const softwareDecodeRef = useRef(softwareDecode);
  softwareDecodeRef.current = softwareDecode;
  const [fastConversion, setFastConversion] = useState(false);
  const VideoElement = softwareDecode ? SoftwareVideo : 'video';
  const [compatMap, setCompatMap] = useState({});         // vidIndex -> 转码后 url
  const [compatProgress, setCompatProgress] = useState(null); // {vidIndex, percent}
  const [compatError, setCompatError] = useState('');
  const [decodeFailed, setDecodeFailed] = useState(false);    // 当前集解不出画面
  const [playbackError, setPlaybackError] = useState('');
  const [playbackVersion, setPlaybackVersion] = useState(0);
  const [ambientFrame, setAmbientFrame] = useState('');
  const [videoAspect, setVideoAspect] = useState(0);
  const [localLibrary, setLocalLibrary] = useState(() => {
    try { return typeof readLocalLibrary === 'function' ? readLocalLibrary() : { items: [], error: '' }; }
    catch { return { items: [], error: '' }; }
  });
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoDetail, setInfoDetail] = useState(null);
  const [socialCounts, setSocialCounts] = useState(null);
  const [commentCount, setCommentCount] = useState(0);
  const [liked, setLiked] = useState(false);
  const [infoLoading, setInfoLoading] = useState(false);
  const [playbackRequested, setPlaybackRequested] = useState(false);
  const [compatCache, setCompatCache] = useState({ files: 0, bytes: 0 });
  const [mergeAsk, setMergeAsk] = useState(false);            // 合并格式选择
  const [mergeError, setMergeError] = useState('');

  const videoRef = useRef(null);
  const transitionFrameRef = useRef(null);
  const ambientCanvasRef = useRef(null);
  const ambientCaptureRef = useRef(0);
  const stageRef = useRef(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const fullscreenScrollRef = useRef(null);
  const playbackRateRef = useRef(playbackPreferences.rate);
  const preferredRateRef = useRef(playbackPreferences.rate);
  const volumeRef = useRef(playbackPreferences.volume);
  const mutedRef = useRef(playbackPreferences.muted);
  const videoClickTimer = useRef(null);
  const episodeClickTimer = useRef(null);
  const fastForwardRef = useRef(null);
  const toastTimer = useRef(null);
  const rateNoticeTimer = useRef(null);
  const mergeRequestRef = useRef(false);
  const mergeDialogGenerationRef = useRef(0);
  const pendingSeekRef = useRef(0); // 切集后要跳转的秒数
  const pendingAutoplayRef = useRef(false);
  const bossHiddenRef = useRef(false);
  useEffect(() => window.electronAPI.onBossKeyState?.(state => {
    bossHiddenRef.current = state.hidden === true;
    pendingAutoplayRef.current = false;
    const video = videoRef.current;
    video?.pause();
    const owner = video?.ownerDocument || document;
    if (owner.pictureInPictureElement) owner.exitPictureInPicture?.().catch(() => {});
  }), []);
  const activeRef = useRef(playbackActive);
  activeRef.current = playbackActive;
  const navigationVersion = useRef(0);
  const storageDirtyRef = useRef(true);
  const lastActiveRef = useRef(active);
  const lastSavedRef = useRef(0);
  const stateRef = useRef({ currentIndex, autoNext, activeSeriesId });
  stateRef.current = { currentIndex, autoNext, activeSeriesId, waitingFor, downloadQuality, onlineQuality, qualityLoading, detail };
  const selectedSeriesRef = useRef('');
  const selectionVersion = useRef(0);
  const onlineRequestRef = useRef(null);
  const onlineQualityRef = useRef(null);
  const prefetchRef = useRef([]);
  const autoPrefetchRef = useRef(null);
  const prefetchFailureRef = useRef(new Map());
  // Keep explicit rejection latched through automatic reconnects; navigation and manual retry may clear it.
  const prefetchRejectedRef = useRef(false);
  const mediaVersion = useRef(0);
  const compatRequestRef = useRef(null);
  const decodeTimer = useRef(null);
  const pendingTargetRef = useRef(null);
  const loadedMediaRef = useRef(null);
  const autoCompatAttemptRef = useRef(null);
  const autoCompatExhaustedRef = useRef(null);
  const reconnectAttemptRef = useRef(null);
  const onlineSourceRef = useRef(null);
  const onlineRecoveryPlayedRef = useRef(null);
  const lastVideoSrcRef = useRef('');
  const lastLoadRef = useRef(null);
  const fallbackRef = useRef(null);
  const fallbackAttemptRef = useRef(null);
  const rejectedLocalRef = useRef(null);
  const grantedLocalRef = useRef(null);
  const retryAutoplayRef = useRef(false);
  const onlineQualityVersion = useRef(0);

  useEffect(() => {
    if (typeof subscribeLocalLibrary !== 'function') return undefined;
    return subscribeLocalLibrary(setLocalLibrary);
  }, []);
  useEffect(() => { setInfoOpen(false); setInfoDetail(null); setCommentCount(0); }, [activeSeriesId, currentIndex]);

  // 底栏点赞量：真实公开数据，取不到时保持「点赞」文案。
  useEffect(() => {
    setSocialCounts(null);
    if (!activeSeriesId || typeof window.electronAPI?.getPublicDetails !== 'function') return undefined;
    let cancelled = false;
    window.electronAPI.getPublicDetails(activeSeriesId)
      .then(res => {
        if (cancelled || !res?.success) return;
        const like = Number(res.like_count);
        setSocialCounts(Number.isFinite(like) && like > 0 ? like : null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeSeriesId]);

  const holdVideoFrame = useCallback(() => {
    const media = loadedMediaRef.current;
    const video = videoRef.current;
    const canvas = transitionFrameRef.current;
    if (!media || media.seriesId !== selectedSeriesRef.current || media.version !== mediaVersion.current
      || !canvas || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    try {
      const context = canvas.getContext('2d');
      if (!context) return;
      const bounds = stageRef.current?.getBoundingClientRect?.();
      const pixelRatio = video.ownerDocument?.defaultView?.devicePixelRatio || window.devicePixelRatio || 1;
      const scale = bounds?.width > 0 && bounds?.height > 0
        ? Math.min(1, bounds.width * pixelRatio / video.videoWidth,
          stageRef.current?.dataset?.pictureMode === 'width' ? 1 : bounds.height * pixelRatio / video.videoHeight) : 1;
      canvas.width = Math.max(1, Math.ceil(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.ceil(video.videoHeight * scale));
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      setHoldingFrame(true);
    } catch { setHoldingFrame(false); }
  }, []);

  // 用当前画面生成低分辨率环境底图，让竖屏两侧的环境光跟随片源颜色。
  const captureAmbientFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    const now = Date.now();
    if (now - ambientCaptureRef.current < 2500) return;
    ambientCaptureRef.current = now;
    try {
      const canvas = ambientCanvasRef.current || (ambientCanvasRef.current = document.createElement('canvas'));
      const width = 48;
      const height = Math.max(1, Math.round(width * video.videoHeight / video.videoWidth));
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(video, 0, 0, width, height);
      setAmbientFrame(canvas.toDataURL('image/jpeg', 0.45));
    } catch { /* 跨域或解码器未就绪时保持封面/渐变底图 */ }
  }, []);

  // 只有收到当前片源的 metadata 后才保存，避免旧元素的 pause 覆盖新集断点。
  const persistPosition = usePlaybackProgress({
    loadedMediaRef,
    mediaVersionRef: mediaVersion,
    lastSavedRef,
    videoRef,
    floating: floatingPlayer.floating,
  });

  useEffect(() => window.electronAPI.onWatchHistoryUpdated?.(payload => {
    const media = loadedMediaRef.current;
    // A retained hidden player must not recreate a record removed on the history page.
    if (media && String(media.seriesId) === payload?.removedSeriesId) media.played = false;
  }), []);

  const currentPosition = useCallback(() => {
    const media = loadedMediaRef.current;
    return media?.version === mediaVersion.current && Number.isFinite(media.element.currentTime)
      ? media.element.currentTime : pendingSeekRef.current;
  }, []);

  const releaseOnline = useCallback(() => {
    const request = onlineRequestRef.current;
    onlineRequestRef.current = null;
    if (request) return window.electronAPI.releaseOnlinePlay({ requestId: request.requestId, streamId: request.streamId }).catch(() => {});
  }, []);

  const releasePrefetchRequest = useCallback((request) => {
    if (request == null) return;
    window.electronAPI.releaseOnlinePlay({ requestId: request.requestId, streamId: request.streamId }).catch(() => {});
  }, []);

  const releasePrefetch = useCallback(() => {
    const requests = prefetchRef.current;
    prefetchRef.current = [];
    autoPrefetchRef.current = null;
    prefetchFailureRef.current.clear();
    for (const request of requests) releasePrefetchRequest(request);
  }, [releasePrefetchRequest]);

  const prunePrefetchAfter = useCallback((seriesId, vidIndex, quality, consumed = null) => {
    const kept = [];
    for (const request of prefetchRef.current) {
      if (request === consumed) continue;
      if (request.seriesId !== seriesId || request.quality !== quality
        || Number(request.vidIndex) <= Number(vidIndex)) {
        releasePrefetchRequest(request);
      } else {
        kept.push(request);
      }
    }
    prefetchRef.current = kept;
  }, [releasePrefetchRequest]);

  const cancelCompat = useCallback(() => {
    const request = compatRequestRef.current;
    compatRequestRef.current = null;
    if (request && window.electronAPI.cancelTranscodeForPlayback) {
      window.electronAPI.cancelTranscodeForPlayback({ ...request }).catch(() => {});
    }
  }, []);

  const resetPlayback = useCallback((autoplay = true, preservePrefetch = false) => {
    fallbackRef.current = null;
    grantedLocalRef.current = null;
    setPlaybackRequested(true);
    pendingAutoplayRef.current = autoplay && activeRef.current && !bossHiddenRef.current;
    setAutoAdvancing(false);
    persistPosition(true);
    holdVideoFrame();
    const previous = loadedMediaRef.current;
    loadedMediaRef.current = null;
    previous?.element.pause();
    mediaVersion.current++;
    setPlaybackVersion(mediaVersion.current);
    autoCompatAttemptRef.current = null;
    clearTimeout(decodeTimer.current);
    clearTimeout(softwareDecodeWatchdogRef.current);
    cancelCompat();
    releaseOnline();
    onlineQualityRef.current = null;
    if (preservePrefetch === false) releasePrefetch();
    setOnlineVid(null);
    setOnlineUrl('');
    setOnlineProgress(null);
    setMediaBuffering(false);
    setCompatProgress(null);
    setDecodeFailed(false);
    setCompatError('');
    setPlaybackError('');
    setAmbientFrame('');
    ambientCaptureRef.current = 0;
    lastSavedRef.current = 0;
  }, [persistPosition, holdVideoFrame, releaseOnline, cancelCompat, releasePrefetch]);

  const stopPlayback = (message = '播放已停止，可重试本集继续观看') => {
    const seekTo = currentPosition();
    resetPlayback();
    pendingSeekRef.current = seekTo;
    setWaitingFor(null);
    setPlaybackError(message);
  };

  useEffect(() => () => {
    persistPosition(true);
    selectionVersion.current++;
    mediaVersion.current++;
    selectedSeriesRef.current = '';
    cancelCompat();
    releaseOnline();
    releasePrefetch();
    clearTimeout(decodeTimer.current);
    clearTimeout(toastTimer.current);
    clearTimeout(rateNoticeTimer.current);
    clearTimeout(softwareDecodeWatchdogRef.current);
  }, [persistPosition, releaseOnline, cancelCompat, releasePrefetch]);

  const showToast = useCallback((text) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);

  const savePlaybackPreferences = useCallback(() => {
    if (!writeJsonPreference(PLAYBACK_PREFERENCES_KEY, {
      rate: preferredRateRef.current, volume: volumeRef.current, muted: mutedRef.current,
    })) showToast('播放偏好已生效，但未能保存；下次打开可能恢复默认');
  }, [showToast]);

  const changePlaybackRate = useCallback((value, notify = true, persist = true) => {
    const rate = Number(value);
    if (!Number.isFinite(rate)) return;
    const next = Math.max(0.25, Math.min(4, rate));
    playbackRateRef.current = next;
    if (persist) {
      preferredRateRef.current = next;
      if (fastForwardRef.current) fastForwardRef.current.rate = next;
      savePlaybackPreferences();
    }
    setPlaybackRate(next);
    const v = videoRef.current;
    if (v) {
      v.defaultPlaybackRate = next;
      v.playbackRate = next;
    }
    if (notify) {
      setRateNotice(next);
      clearTimeout(rateNoticeTimer.current);
      rateNoticeTimer.current = setTimeout(() => setRateNotice(null), 1800);
    }
  }, [savePlaybackPreferences]);

  // 载入已登记的剧集列表
  const loadSeriesList = useCallback(async () => {
    const list = (await window.electronAPI.getSeriesList()) || [];
    setSeriesList(list);
    return list;
  }, []);

  // 载入某剧的分集状态
  const loadDetail = useCallback(async (seriesId) => {
    if (!seriesId) return null;
    const version = selectionVersion.current;
    let res = await window.electronAPI.getSeriesEpisodes(seriesId)
      .catch(error => ({ success: false, error: error.message }));
    const hasEpisodes = Array.isArray(res?.data?.episodes) && res.data.episodes.length > 0;
    if ((!res?.success || !hasEpisodes) && window.electronAPI?.searchResolve) {
      // withLocal 让主进程在解析远端分集后直接返回合并好的本地状态，避免再取一次。
      const resolved = await window.electronAPI.searchResolve(String(seriesId), { withLocal: true }).catch(() => null);
      if (resolved?.success && resolved.local === true && Array.isArray(resolved.data?.episodes)) {
        res = resolved;
      } else if (resolved?.success) {
        res = await window.electronAPI.getSeriesEpisodes(seriesId)
          .catch(error => ({ success: false, error: error.message }));
      }
    }
    if (version !== selectionVersion.current || String(seriesId) !== selectedSeriesRef.current) return null;
    if (!res?.success) {
      setDetailError(res?.error || '无法获取分集信息，请重试');
      return null;
    }
    setDetailError('');
    setDetail(res.data);
    return res.data;
  }, []);

  const localQualityError = useCallback((ep, seriesId) => {
    const quality = stateRef.current.onlineQuality;
    if (['auto', 'compat'].includes(quality) || /^(xifan|hema|reelshort|dramabox|custom):/.test(seriesId)) return '';
    const actual = Number.parseInt(ep?.actualQuality, 10);
    if (!Number.isFinite(actual)) return `已有本地文件的实际画质尚未确认，无法确认是否满足当前播放画质 ${quality.toUpperCase()}；可切换自动画质后重试`;
    return actual < Number.parseInt(quality, 10) ? `已有本地文件为 ${actual}P，不满足当前播放画质 ${quality.toUpperCase()}；文件已保留` : '';
  }, []);
  const usableLocal = useCallback((ep, seriesId, explicitRetry = false) => ep && !ep.locked && ep.status === 'completed' && ep.fileUrl
    && (explicitRetry || localMediaKey(seriesId, ep) !== rejectedLocalRef.current)
    && (grantedLocalRef.current === localMediaKey(seriesId, ep) || !localQualityError(ep, seriesId)), [localQualityError]);
  const canChooseLocal = useCallback((ep, seriesId) => ep?.vid && !ep.locked && ep.status === 'completed'
    && /^hongguo-local:\/\/f\/[^/?#]+$/.test(ep.fileUrl) && localMediaKey(seriesId, ep) !== rejectedLocalRef.current
    && !!localQualityError(ep, seriesId), [localQualityError]);
  const localPlaybackError = useCallback((ep, seriesId) => localQualityError(ep, seriesId)
    || (ep.fileUrl ? '本地文件本次加载失败，文件已保留；可重试本集、切换解码方式或使用系统播放器' : '本地文件不可用，请在下载管理检查文件'), [localQualityError]);

  const resumeLocal = useCallback((ep, seekTo, autoplay = true) => {
    onlineRecoveryPlayedRef.current = null;
    const key = localMediaKey(selectedSeriesRef.current, ep), granted = grantedLocalRef.current === key;
    resetPlayback(autoplay);
    if (granted) grantedLocalRef.current = key;
    onlineSourceRef.current = null;
    setCompatMap(prev => { const next = { ...prev }; delete next[ep.vid_index]; return next; });
    pendingSeekRef.current = seekTo;
    setCurrentIndex(ep.vid_index);
    setWaitingFor(null);
  }, [resetPlayback]);

  const isCurrentFallback = useCallback(intent => fallbackRef.current === intent
    && intent.selection === selectionVersion.current && intent.media === mediaVersion.current
    && intent.seriesId === selectedSeriesRef.current && intent.vidIndex === stateRef.current.currentIndex, []);

  const recoverOnlineFailure = useCallback(async (ep, message) => {
    const seekTo = currentPosition();
    const autoplay = loadedMediaRef.current ? !loadedMediaRef.current.element.paused : pendingAutoplayRef.current;
    resetPlayback(autoplay);
    pendingSeekRef.current = seekTo;
    const intent = { seriesId: selectedSeriesRef.current, vidIndex: ep.vid_index, vid: ep.vid,
      selection: selectionVersion.current, media: mediaVersion.current, seekTo, autoplay, submitting: true };
    fallbackRef.current = intent;
    setPlaybackError(message);
    try {
      const data = await loadDetail(intent.seriesId);
      if (!isCurrentFallback(intent)) return;
      const latest = data?.episodes.find(item => item.vid_index === intent.vidIndex && item.vid === intent.vid);
      if (!latest || latest.locked) throw new Error(latest?.locked ? '该集已锁定，请在来源平台确认' : '无法刷新本集状态，请重试');
      if (usableLocal(latest, intent.seriesId)) { resumeLocal(latest, intent.seekTo, intent.autoplay); return; }
      if (latest.status === 'completed') {
        intent.submitting = false;
        fallbackRef.current = null;
        setWaitingFor(null); setPlaybackError(localPlaybackError(latest, intent.seriesId));
        return;
      }
      const key = `${intent.selection}:${intent.seriesId}:${intent.vid}`;
      if (latest.taskId && ['pending', 'downloading'].includes(latest.status)) {
        intent.submitting = false;
        setPlaybackError(''); setWaitingFor(intent.vidIndex);
        return;
      }
      if (fallbackAttemptRef.current === key) throw new Error(latest.taskId
        ? '本集已有下载任务，请在下载管理检查或手动重试下载'
        : '本集未能加入下载，请点击“重试本集”或“下载本集”重新尝试');
      const settings = stateRef.current.qualityLoading ? await window.electronAPI.getSettings() : null;
      if (!isCurrentFallback(intent)) return;
      let quality = stateRef.current.onlineQuality === 'compat' ? 'auto' : stateRef.current.onlineQuality !== 'auto' ? stateRef.current.onlineQuality : stateRef.current.qualityLoading
        ? (['1080p', '720p'].includes(settings?.download_quality) ? settings.download_quality : 'auto') : stateRef.current.downloadQuality;
      if (quality === 'auto' && stateRef.current.onlineQuality !== 'compat' && !/^(xifan|hema|reelshort|dramabox|custom):/.test(intent.seriesId)) quality = '1080p';
      fallbackAttemptRef.current = key;
      setPlaybackError(''); setWaitingFor(intent.vidIndex);
      // Enqueue validates quality and reuses an existing task; cancelling playback never stops that shared download.
      const result = await window.electronAPI.downloadSingleEpisode(intent.seriesId, intent.vidIndex, quality);
      if (!isCurrentFallback(intent)) return;
      if (!result?.success) throw new Error(result?.error || '下载加入失败');
      intent.submitting = false;
    } catch (error) {
      if (!isCurrentFallback(intent)) return;
      intent.submitting = false;
      fallbackRef.current = null;
      setWaitingFor(null); setPlaybackError(`${message}；${error.message}`);
    }
  }, [currentPosition, resetPlayback, loadDetail, isCurrentFallback, usableLocal, resumeLocal, localPlaybackError]);

  const refreshOnlineCacheInfo = useCallback(async () => {
    try {
      const res = await window.electronAPI.onlineCacheStatus();
      if (res && res.success) setCacheInfo({ count: res.count, bytes: res.bytes });
    } catch (_) {}
  }, []);

  const refreshCacheInfo = useCallback(async () => {
    storageDirtyRef.current = false;
    await refreshOnlineCacheInfo();
    try {
      const st = await window.electronAPI.getStorageUsage();
      if (st && st.success) {
        const map = {};
        for (const s of st.series) map[String(s.series_id)] = { files: s.files, bytes: s.bytes, merged: s.merged };
        setStorageMap(map);
        setStorageTotal({ files: st.totalFiles, bytes: st.totalBytes });
      } else storageDirtyRef.current = true;
    } catch (_) { storageDirtyRef.current = true; }
  }, [refreshOnlineCacheInfo]);

  useEffect(() => {
    const off = ['onDownloadCompleted', 'onDownloadQueueChanged', 'onMergeCompleted', 'onWatchHistoryUpdated']
      .map(name => window.electronAPI[name]?.(() => { storageDirtyRef.current = true; }));
    return () => off.forEach(unsubscribe => unsubscribe?.());
  }, []);

  useEffect(() => {
    if (!active) { storageDirtyRef.current = true; return; }
    if (pickerOpen && storageDirtyRef.current) refreshCacheInfo();
  }, [active, pickerOpen, refreshCacheInfo]);

  const mountedRef = useRef(true);
  const downloadingMissingRef = useRef(false);
  const reconnectOnceRef = useRef(() => false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const fmtSize = (b) => {
    if (!b || b <= 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = b;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return v.toFixed(v >= 100 || i === 0 ? 0 : 1) + ' ' + u[i];
  };

  const deleteDownloadedFiles = async (remove) => {
    try {
      const result = await remove();
      let message;
      if (result?.success) message = `已删除 ${result.count} 个文件，释放 ${fmtSize(result.freed)}`;
      else if (Number.isFinite(result?.count) && Number.isFinite(result?.failed)) {
        message = `已删除 ${result.count} 个文件，${result.failed} 个删除失败${result.error ? `：${result.error}` : ''}`;
      } else message = result?.error || '删除失败';
      showToast(message + (result?.warning ? `；${result.warning}` : ''));
    } catch (error) {
      showToast(error.message || '删除失败，请重试');
    } finally {
      setDownloadedRevision(revision => revision + 1);
      await Promise.all([loadDetail(activeSeriesId), refreshCacheInfo()]);
    }
  };

  useEffect(() => {
    let cancelled = false;
    refreshCacheInfo();
    if (!active) {
      window.electronAPI.getSettings().then((s) => {
        if (!cancelled && s) {
          setAutoDelete(s.auto_delete_watched === true);
          setCacheNext(s.cache_next_episode !== false);
          setAutoCompat(s.compat_mode !== false); // 默认开启
          setLightsOffEnabled(!mobile && s.lights_off_mode === true);
          setBackgroundCompat(!mobile && s.background_compat_transcode === true);
        }
      }).catch(() => {});
    }
    window.electronAPI.compatCacheStatus().then((r) => {
      if (!cancelled && r && r.success) setCompatCache({ files: r.files, bytes: r.bytes });
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshCacheInfo]);

  // Settings page saves in the same renderer process; keep a retained player (floating/PiP)
  // in sync so auto-delete and other playback options never use a stale switch.
  useEffect(() => {
    const sync = (event) => {
      const s = event?.detail;
      if (!s) return;
      setAutoDelete(s.auto_delete_watched === true);
      setCacheNext(s.cache_next_episode !== false);
      setAutoCompat(s.compat_mode !== false);
      setShowDanmakuControls(s.show_danmaku_controls !== false);
      if (Object.hasOwn(s, 'lights_off_mode')) setLightsOffEnabled(!mobile && s.lights_off_mode === true);
      if (Object.hasOwn(s, 'background_compat_transcode')) setBackgroundCompat(!mobile && s.background_compat_transcode === true);
    };
    window.addEventListener('hongguo-playback-settings', sync);
    return () => window.removeEventListener('hongguo-playback-settings', sync);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const decoderRevision = playbackSettingPending.current ? null : playbackSettingRevision.current;
    setQualityLoading(true);
    window.electronAPI.getSettings().then((settings) => {
      if (!cancelled) {
        setDownloadQuality(['1080p', '720p'].includes(settings?.download_quality) ? settings.download_quality : 'auto');
        setShowDanmakuControls(settings?.show_danmaku_controls !== false);
        setAutoDelete(settings?.auto_delete_watched === true);
        setCacheNext(settings?.cache_next_episode !== false);
        setAutoCompat(settings?.compat_mode !== false);
        setLightsOffEnabled(!mobile && settings?.lights_off_mode === true);
        setBackgroundCompat(!mobile && settings?.background_compat_transcode === true);
        if (decoderRevision === playbackSettingRevision.current) {
          const fast = !mobile && settings?.fast_conversion === true;
          setFastConversion(fast);
          if (fast) changeSoftwareDecode(false);
        }
      }
    }).catch(() => {
      if (!cancelled) showToast('默认下载清晰度读取失败，请确认清晰度后再下载');
    }).finally(() => { if (!cancelled) setQualityLoading(false); });
    return () => { cancelled = true; };
  }, [active]);

  useEffect(() => {
    if (!cacheNext) releasePrefetch();
  }, [cacheNext, releasePrefetch]);

  useEffect(() => {
    if (!window.electronAPI.onTranscodeProgress) return undefined;
    return window.electronAPI.onTranscodeProgress((d) => {
      const request = compatRequestRef.current;
      if (!request || d.requestId !== request.requestId || request.version !== mediaVersion.current || String(d.seriesId) !== request.seriesId || d.vidIndex !== request.vidIndex) return;
      if (typeof d.notice === 'string' && d.notice && d.notice !== request.lastNotice) {
        request.lastNotice = d.notice;
        showToast(d.notice);
      }
      if (d.done) return;
      setCompatProgress({ vidIndex: d.vidIndex, percent: d.percent || 0 });
    });
  }, []);

  const savePlaybackSetting = async (key, value, setValue) => {
    if (playbackSettingPending.current) return;
    playbackSettingPending.current = true;
    playbackSettingRevision.current++;
    setPlaybackSettingSaving(true);
    try {
      const result = await window.electronAPI.saveSettings({ [key]: value });
      if (!result?.success) throw new Error(result?.error || '设置保存失败');
      setValue(value);
    } catch (error) {
      showToast(`设置未更改：${error.message}`);
    } finally {
      playbackSettingPending.current = false;
      setPlaybackSettingSaving(false);
    }
  };

  const changeSoftwareDecode = next => {
    if (next === softwareDecode) return;
    if (videoRef.current) {
      volumeRef.current = videoRef.current.volume; mutedRef.current = videoRef.current.muted;
      savePlaybackPreferences();
    }
    pendingSeekRef.current = currentPosition();
    if (loadedMediaRef.current) pendingAutoplayRef.current = !loadedMediaRef.current.element.paused;
    persistPosition(true); holdVideoFrame(); videoRef.current?.pause(); loadedMediaRef.current = null;
    setSoftwareDecode(next);
    clearTimeout(softwareDecodeWatchdogRef.current);
    if (current?.status === 'completed' && (playbackError || decodeFailed || !usableLocal(current, String(activeSeriesId)))) {
      void retryPlayback(pendingAutoplayRef.current);
    } else if (next && canPlay && activeRef.current) {
      // 软解切换后新的 <video> 可能不再触发 loadedmetadata；5s 内没有可用画面就重载当前集。
      const version = mediaVersion.current;
      softwareDecodeWatchdogRef.current = setTimeout(() => {
        if (!mountedRef.current || !activeRef.current || mediaVersion.current !== version
          || softwareDecodeRef.current !== next) return;
        const media = loadedMediaRef.current;
        const video = videoRef.current;
        if (media && media.version === mediaVersion.current && video && video.readyState > 0) return;
        retryPlayback(pendingAutoplayRef.current);
      }, 5000);
    }
  };

  const changeDecoder = mode => {
    if (qualityLoading || playbackSettingPending.current || !['auto', 'software', 'hardware'].includes(mode) || mobile && mode === 'hardware') return;
    const software = mode === 'software', fast = mode === 'hardware';
    if (software === softwareDecode && fast === fastConversion) return;
    const apply = saved => {
      changeSoftwareDecode(software);
      setFastConversion(saved);
      if (!writeStringPreference('hongguo:software-decode', String(software))) {
        showToast('解码方式已切换，但未能保存');
      }
    };
    if (mobile) return apply(false);
    return savePlaybackSetting('fast_conversion', fast, apply);
  };

  // 只读轻量缓存；当前面板内的剧逐部异步补齐，不阻塞主进程。
  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await window.electronAPI.getSeriesProgress();
        if (!res?.success || cancelled) return;
        const map = { ...(res.progress || {}) };
        setDownloadedMap(map);
        for (const seriesId of res.pending || []) {
          if (!seriesList.some(series => String(series.series_id) === String(seriesId))) continue;
          const warmed = await window.electronAPI.warmSeriesProgress(seriesId);
          if (cancelled) return;
          if (warmed?.success) {
            map[String(seriesId)] = warmed.progress;
            setDownloadedMap({ ...map });
          }
        }
      } catch (_) {
        if (cancelled) return;
      }
    })();
    return () => { cancelled = true; };
  }, [pickerOpen, seriesList, downloadedRevision]);

  useEffect(() => {
    if (!window.electronAPI.onOnlinePlayProgress) return undefined;
    return window.electronAPI.onOnlinePlayProgress((d) => {
      const request = onlineRequestRef.current;
      if (!request || d.requestId !== request.requestId) return;
      if (typeof d.notice === 'string' && d.notice && d.notice !== request.lastNotice) {
        request.lastNotice = d.notice;
        showToast(d.notice);
      }
      if (d.code === 'MEDIA_TOO_LARGE') { showToast(d.error); return; }
      if (request.prepared) return;
      setOnlineProgress({
        vid: d.vid,
        percent: d.percent || 0,
        phase: d.phase || 'downloading',
        received: d.received,
        total: d.total,
        bytesPerSecond: d.bytesPerSecond,
      });
    });
  }, []);

  // 事件合并后才核对文件；等待下载本身不触发磁盘扫描。
  useEffect(() => {
    if (!activeSeriesId || !playbackActive) return;
    let busy = false, dirty = true;
    let progressPatches = new Map(), progressTimer = null;
    const flushProgress = () => {
      progressTimer = null;
      if (!progressPatches.size) return;
      const updates = progressPatches;
      progressPatches = new Map();
      setDetail(previous => {
        if (!previous?.episodes.some(ep => updates.has(ep.taskId))) return previous;
        return {
          ...previous,
          episodes: previous.episodes.map(ep => updates.has(ep.taskId)
            ? { ...ep, status: 'downloading', progress: updates.get(ep.taskId), retryAt: null } : ep),
        };
      });
    };
    const unsubscribe = ['onDownloadTaskAdded', 'onDownloadCompleted', 'onDownloadFailed', 'onDownloadStopped', 'onDownloadQueueChanged', 'onWatchHistoryUpdated']
      .map(name => window.electronAPI[name]?.(() => { dirty = true; }));
    unsubscribe.push(window.electronAPI.onDownloadProgress?.(data => {
      if (!data?.id) return;
      progressPatches.set(data.id, data.progress);
      if (!progressTimer) progressTimer = setTimeout(flushProgress, 200);
    }));
    const timer = setInterval(async () => {
      if (busy || !dirty) return;
      dirty = false;
      busy = true;
      const version = mediaVersion.current;
      const submitting = fallbackRef.current?.submitting;
      let d;
      try { d = await loadDetail(activeSeriesId); } catch (_) {} finally { busy = false; }
      if (!d) dirty = true;
      if (!d || !activeRef.current || version !== mediaVersion.current) return;
      const intent = fallbackRef.current;
      const recovery = intent && isCurrentFallback(intent) ? intent : null;
      const wf = stateRef.current.waitingFor ?? recovery?.vidIndex;
      if (wf != null) {
        const ep = d.episodes.find((e) => e.vid_index === wf);
        if (usableLocal(ep, String(activeSeriesId)) && (!recovery || ep.vid === recovery.vid)) {
          // 等待中的下一集下好了 -> 自动切过去
          setWaitingFor(null);
          const sameEpisode = wf === stateRef.current.currentIndex;
          const seekTo = recovery ? recovery.seekTo : sameEpisode ? currentPosition() : 0;
          resumeLocal(ep, seekTo, recovery ? recovery.autoplay : !sameEpisode || !loadedMediaRef.current?.element.paused);
        } else if (stateRef.current.waitingFor != null && !submitting && !recovery?.submitting
          && (!ep || ep.locked || (ep.status === 'failed' && !ep.retryAt) || ['stopped', 'cancelled', 'missing', 'completed'].includes(ep.status))) {
          setWaitingFor(null);
          fallbackRef.current = null;
          setPlaybackError(ep?.status === 'completed' ? localPlaybackError(ep, String(activeSeriesId))
            : ep?.error || (ep?.status === 'stopped' || ep?.status === 'cancelled' ? '本集下载已停止，可在下载管理重试'
              : '本集下载失败或任务已移除，请在下载管理检查后重试'));
        }
      }
    }, 2000);
    return () => { clearInterval(timer); clearTimeout(progressTimer); unsubscribe.forEach(off => off?.()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackActive, activeSeriesId, waitingFor, loadDetail, currentPosition, isCurrentFallback, usableLocal, resumeLocal, localPlaybackError]);

  const episodes = detail ? detail.episodes : [];
  const current = useMemo(
    () => episodes.find((e) => e.vid_index === currentIndex) || null,
    [episodes, currentIndex]
  );

  // 底栏评论数：预取本集公开评论总数，打开侧栏前也显示真实数字。
  useEffect(() => {
    if (!activeSeriesId || !current?.vid || typeof window.electronAPI?.getPcComments !== 'function') return undefined;
    let cancelled = false;
    window.electronAPI.getPcComments({ seriesId: activeSeriesId, groupId: current.vid, scope: 'episode', offset: 0, count: 1, episodeIndex: currentIndex })
      .then(res => {
        if (cancelled || !res?.success) return;
        const total = Number(res.total);
        if (Number.isFinite(total) && total >= 0) setCommentCount(total);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeSeriesId, current?.vid, currentIndex]);

  const compatUrl = current ? compatMap[current.vid_index] : null;
  const isOnlinePlaying = onlineVid && current && current.vid === onlineVid && onlineUrl;
  const needsCompat = !softwareDecode && autoCompat && onlineQuality === 'compat' && isOnlinePlaying && !compatUrl
    && /^(hevc|h265|h265_hvc1|hvc1|hev1|bytevc1)$/i.test(onlineRequestRef.current?.codec || '');
  const localFileUrl = mobile && !isOnlinePlaying && !compatUrl && usableLocal(current, String(activeSeriesId)) ? current.fileUrl : '';
  const [localPlayback, setLocalPlayback] = useState(null);
  useEffect(() => {
    if (!localFileUrl || !playbackRequested || !playbackActive) { setLocalPlayback(null); return; }
    let cancelled = false, playbackUrl;
    setLocalPlayback(null);
    window.electronAPI.openLocalPlayback(localFileUrl).then(result => {
      if (cancelled) { if (result?.url) window.electronAPI.releaseLocalPlayback(result.url); return; }
      if (!result?.success) { setPlaybackError(result?.error || '本机视频读取失败'); return; }
      playbackUrl = result.url;
      setLocalPlayback({ fileUrl: localFileUrl, url: playbackUrl });
    }).catch(() => { if (!cancelled) setPlaybackError('本机视频读取失败，请重试'); });
    return () => { cancelled = true; if (playbackUrl) window.electronAPI.releaseLocalPlayback(playbackUrl); };
  }, [localFileUrl, playbackRequested, playbackActive, playbackVersion]);
  const localUrl = mobile ? localPlayback?.fileUrl === localFileUrl ? localPlayback.url : '' : current?.fileUrl;
  const canPlay = !!(playbackRequested && !playbackError && !onlineProgress && !needsCompat && current && !current.locked && (compatUrl || usableLocal(current, String(activeSeriesId)) && localUrl || isOnlinePlaying));
  const bufferingPoster = current?.cover || detail?.cover || '';
  const loadingPercent = Math.max(0, Math.min(100, Number(onlineProgress?.percent) || 0));
  const loadingMeter = !!onlineProgress && !['preparing', 'queued', 'resolving'].includes(onlineProgress.phase);
  const loadingTitle = onlineProgress?.phase === 'preparing' ? '正在获取片源'
    : onlineProgress?.phase === 'resolving' ? '正在解析片源'
    : onlineProgress?.phase === 'queued' ? '正在排队准备'
    : onlineProgress?.phase === 'transcoding' ? '正在转换格式'
    : onlineProgress?.phase === 'decrypting' ? '正在准备播放'
    : '正在准备片源';
  const loadingMeta = onlineProgress?.phase === 'preparing' ? '连接来源中…'
    : onlineProgress?.phase === 'resolving' ? '正在连接可用来源…'
    : onlineProgress?.phase === 'queued' ? '轮到本集后自动开始'
    : onlineProgress?.phase === 'decrypting' || loadingPercent >= 100 ? '即将开始'
    : `${loadingPercent}%`;
  const playableSource = compatUrl || (isOnlinePlaying ? onlineUrl : localUrl) || '';
  // 原生全屏依附于 video 节点。准备下一集时保留结束帧，换源不换节点。
  if (canPlay) {
    const media = loadedMediaRef.current;
    if (lastVideoSrcRef.current !== playableSource && media?.version === mediaVersion.current
      && media.seriesId === activeSeriesId && media.vidIndex === currentIndex) {
      pendingSeekRef.current = Number.isFinite(media.element.currentTime) ? media.element.currentTime : 0;
      pendingAutoplayRef.current = !media.element.paused;
      loadedMediaRef.current = null;
    }
    lastVideoSrcRef.current = playableSource;
  }
  const videoSrc = !playbackRequested || compatProgress ? '' : lastVideoSrcRef.current;
  const mediaSource = `${videoSrc}|${softwareDecode ? 'software' : 'native'}`;
  useEffect(() => {
    if (!mobile || !canPlay || !playbackActive || !videoRef.current) return;
    return bindTouchHoldSpeed(videoRef.current, changePlaybackRate, () => preferredRateRef.current);
  }, [mobile, canPlay, playbackActive, mediaSource, changePlaybackRate]);
  const danmakuSource = useDanmakuSource();
  const visualActive = canPlay && (active || floatingPlayer.floating);
  const loudness = useAudioLoudness(videoRef, active && !softwareDecode);
  const liveFps = useVideoFps(videoRef, statsOpen && visualActive && !softwareDecode);
  const danmakuActive = visualActive && showDanmakuControls;
  const commentDanmaku = useCommentDanmaku({ seriesId: activeSeriesId, episodeId: current?.vid, active: danmakuActive && danmakuSource === 'comments' });
  const officialDanmaku = useOfficialDanmaku({ seriesId: activeSeriesId, vid: current?.vid, active: danmakuActive && danmakuSource === 'official', preferences: commentDanmaku });
  const danmaku = { ...(danmakuSource === 'official' ? officialDanmaku : commentDanmaku), sourceKind: danmakuSource, setSource: writeDanmakuSource };

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volumeRef.current;
    v.muted = mutedRef.current;
    if (loading || !canPlay) return;
    const previous = lastLoadRef.current;
    lastLoadRef.current = { source: videoSrc, version: playbackVersion };
    v.defaultPlaybackRate = playbackRateRef.current;
    // 相同地址的显式重试不会触发 src 变更，用原生 load 重置媒体即可。
    if (previous?.source === videoSrc && previous.version !== playbackVersion) { v.src = videoSrc; v.load(); }
    v.playbackRate = playbackRateRef.current;
  }, [loading, canPlay, videoSrc, playbackVersion, softwareDecode]);

  useEffect(() => {
    const video = videoRef.current;
    setFrameWaiting(false);
    if (!holdingFrame || !video || loading || !canPlay) return;
    const version = playbackVersion;
    let cancelled = false, frame, paint;
    const reveal = () => {
      if (cancelled || version !== mediaVersion.current || loadedMediaRef.current?.version !== version
        || video.currentSrc !== videoSrc || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;
      setHoldingFrame(false);
      return true;
    };
    // A paused frame may already have been submitted before the one-shot callback was registered.
    const decoded = () => {
      if (!video.requestVideoFrameCallback) { reveal(); return; }
      cancelAnimationFrame(paint);
      paint = requestAnimationFrame(() => { paint = requestAnimationFrame(reveal); });
    };
    if (video.requestVideoFrameCallback) {
      const onFrame = () => {
        if (cancelled || version !== mediaVersion.current) return;
        if (!reveal()) frame = video.requestVideoFrameCallback(onFrame);
      };
      frame = video.requestVideoFrameCallback(onFrame);
    } else reveal();
    video.addEventListener('loadeddata', decoded);
    video.addEventListener('seeked', decoded);
    decoded();
    const wait = setTimeout(() => { if (!cancelled) setFrameWaiting(true); }, 3000);
    return () => {
      cancelled = true;
      clearTimeout(wait);
      cancelAnimationFrame(paint);
      if (frame != null) video.cancelVideoFrameCallback?.(frame);
      video.removeEventListener('loadeddata', decoded);
      video.removeEventListener('seeked', decoded);
    };
  }, [holdingFrame, loading, canPlay, videoSrc, playbackVersion, softwareDecode]);

  const [cloudFav, setCloudFav] = useState({ signedIn: false, ids: new Set(), busy: false });
  const [cloudLikes, setCloudLikes] = useState({ signedIn: false, ids: new Set() });

  useEffect(() => {
    if (!active || typeof window === 'undefined' || typeof window.electronAPI?.getAccountFavorites !== 'function') return undefined;
    let cancelled = false;
    const syncCloud = async (refresh = false) => {
      try {
        const [favRes, likesRes] = await Promise.all([
          window.electronAPI.getAccountFavorites({ refresh }),
          window.electronAPI.getAccountLikes?.({ refresh })?.catch?.(() => null) || Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (favRes?.success && favRes.signedIn) {
          setCloudFav({ signedIn: true, ids: new Set((favRes.results || []).map(row => String(row.series_id))), busy: false });
        } else {
          setCloudFav({ signedIn: false, ids: new Set(), busy: false });
        }
        if (likesRes?.success && likesRes.signedIn) {
          setCloudLikes({ signedIn: true, ids: new Set((likesRes.results || []).map(row => String(row.series_id))) });
        } else {
          setCloudLikes({ signedIn: false, ids: new Set() });
        }
      } catch {}
    };
    syncCloud(false);
    const unsub = window.electronAPI.onAccountUpdated?.(() => { void syncCloud(true); });
    return () => { cancelled = true; unsub?.(); };
  }, [active]);

  const playableCount = episodes.filter((e) => e.status === 'completed').length;
  const localFavorite = (localLibrary?.items || []).some(item => item.id === String(activeSeriesId) && item.favorite);
  const favorite = cloudFav.signedIn ? cloudFav.ids.has(String(activeSeriesId)) : localFavorite;
  const likeText = (() => {
    const value = Number(socialCounts ?? infoDetail?.like_count);
    if (!Number.isFinite(value) || value <= 0) return '点赞';
    if (value >= 100000000) return `${(value / 100000000).toFixed(1).replace(/\.0$/, '')}亿`;
    if (value >= 10000) return `${(value / 10000).toFixed(1).replace(/\.0$/, '')}万`;
    return String(value);
  })();

  const toggleFavorite = async () => {
    if (!detail) return;
    const sid = String(activeSeriesId);
    const wantAdd = !favorite;
    if (cloudFav.signedIn && typeof window.electronAPI?.setAccountFavorite === 'function') {
      if (cloudFav.busy) return;
      setCloudFav(prev => ({ ...prev, busy: true }));
      try {
        const res = await window.electronAPI.setAccountFavorite({ seriesId: sid, add: wantAdd });
        if (!res?.success) throw new Error(res?.error || '红果云端收藏操作失败');
        const nextIds = new Set((res.results || []).map(row => String(row.series_id)));
        setCloudFav({ signedIn: true, ids: nextIds, busy: false });
        if (typeof saveLocalSeries === 'function') {
          const next = saveLocalSeries({ id: sid, title: detail.series_title || '', cover: detail.cover || '', favorite: wantAdd });
          setLocalLibrary(next);
        }
        showToast(wantAdd ? '已同步到红果官方收藏' : '已从红果官方收藏移除');
      } catch (err) {
        setCloudFav(prev => ({ ...prev, busy: false }));
        showToast(err?.message || '红果云端收藏失败，请重试');
      }
      return;
    }
    if (typeof saveLocalSeries !== 'function') return;
    const next = saveLocalSeries({ id: sid, title: detail.series_title || '', cover: detail.cover || '', favorite: wantAdd });
    setLocalLibrary(next);
    if (next.error) showToast(next.error);
    else showToast(favorite ? '已取消收藏' : '已收藏到本机');
  };

  useEffect(() => {
    const sid = String(activeSeriesId);
    const list = readJsonPreference('hongguo:player-liked:v1', []);
    const localLiked = Array.isArray(list) && list.map(String).includes(sid);
    setLiked(localLiked || (cloudLikes.signedIn && cloudLikes.ids.has(sid)));
  }, [activeSeriesId, cloudLikes]);

  const toggleLike = () => {
    const sid = String(activeSeriesId);
    const nextLiked = !liked;
    const list = readJsonPreference('hongguo:player-liked:v1', []);
    const values = new Set((Array.isArray(list) ? list : []).map(String));
    if (nextLiked) values.add(sid);
    else values.delete(sid);
    writeJsonPreference('hongguo:player-liked:v1', [...values]);
    setLiked(nextLiked);
    if (cloudLikes.signedIn) {
      setCloudLikes(prev => {
        const nextIds = new Set(prev.ids);
        if (nextLiked) nextIds.add(sid);
        else nextIds.delete(sid);
        return { ...prev, ids: nextIds };
      });
    }
    void window.electronAPI?.setSeriesLike?.({
      seriesId: sid,
      videoId: String(current?.vid || ''),
      liked: nextLiked,
    })?.catch?.(() => {});
  };

  const shareSeries = async () => {
    try {
      await navigator.clipboard.writeText(`https://hongguoduanju.com/detail?series_id=${encodeURIComponent(String(activeSeriesId))}`);
      showToast('官方分享链接已复制');
    } catch { showToast('复制失败，请重试'); }
  };

  const openInfo = async () => {
    setInfoOpen(true);
    setInfoLoading(true);
    try {
      const res = await window.electronAPI.getPublicDetails(activeSeriesId, current?.vid);
      if (res?.success) setInfoDetail(res);
    } catch { /* 公开简介不可达时保留本机信息 */ }
    finally { setInfoLoading(false); }
  };

  /** 转码当前集为 H.264 后播放（解决本机无法解码 HEVC 的黑屏问题） */
  const startCompatPlay = useCallback(
    async (vidIndex, force = false, manual = false) => {
      const ep = episodes.find((e) => e.vid_index === vidIndex);
      if (!ep || ep.locked) return;
      if (manual) autoCompatExhaustedRef.current = null;
      const request = { requestId: crypto.randomUUID(), seriesId: String(activeSeriesId), vidIndex,
        quality: onlineQualityRef.current?.playbackQuality || (onlineQuality === 'compat' ? 'auto' : onlineQuality), version: mediaVersion.current };
      if (compatRequestRef.current?.version === request.version && compatRequestRef.current?.vidIndex === vidIndex) return;
      autoCompatAttemptRef.current = { version: request.version, force };
      pendingSeekRef.current = currentPosition();
      if (loadedMediaRef.current) pendingAutoplayRef.current = !loadedMediaRef.current.element.paused;
      fallbackRef.current = null;
      setWaitingFor(null);
      setPlaybackError('');
      persistPosition(true);
      holdVideoFrame();
      videoRef.current?.pause();
      loadedMediaRef.current = null;
      // Windows must release the failed cache before FFmpeg replaces it. Keep the fullscreen node.
      videoRef.current?.removeAttribute('src');
      videoRef.current?.load();
      compatRequestRef.current = request;
      setCompatError('');
      setCompatProgress({ vidIndex, percent: 0 });
      try {
        const res = await window.electronAPI.transcodeForPlayback({
          requestId: request.requestId,
          seriesId: activeSeriesId,
          vidIndex,
          vid: ep.vid,
          contentType: ep.content_type || '',
          quality: request.quality,
          filePath: onlineSourceRef.current === `${activeSeriesId}:${vidIndex}` ? null : ep.savePath || null,
          force,
        });
        if (compatRequestRef.current !== request || request.version !== mediaVersion.current) return;
        compatRequestRef.current = null;
        if (res && res.success) {
          loadedMediaRef.current = null;
          // A fast same-URL result can be batched with the loading state; restore the DOM source explicitly.
          if (videoRef.current) { videoRef.current.src = res.url; videoRef.current.load(); }
          setCompatMap((prev) => ({ ...prev, [vidIndex]: res.url }));
          setDecodeFailed(false);
          setCompatProgress(null);
          showToast(res.cached ? '已切换为兼容格式播放' : `已转码为兼容格式（用时 ${res.elapsed}s），开始播放`);
          window.electronAPI.compatCacheStatus().then((r) => {
            if (r && r.success) setCompatCache({ files: r.files, bytes: r.bytes });
          });
        } else {
          setCompatProgress(null);
          if (res?.code === 'MEDIA_TOO_LARGE') showToast(res.error);
          if (autoCompat && !res?.cancelled && reconnectOnce()) return;
          const message = (res && res.error) || '转码失败';
          if (!res?.cancelled && onlineSourceRef.current === `${activeSeriesId}:${vidIndex}`) {
            await recoverOnlineFailure(ep, message);
            return;
          }
          setDecodeFailed(true);
          setCompatError(message);
          showToast(message);
        }
      } catch (e) {
        if (compatRequestRef.current !== request || request.version !== mediaVersion.current) return;
        compatRequestRef.current = null;
        setCompatProgress(null);
        if (autoCompat && reconnectOnceRef.current()) return;
        if (onlineSourceRef.current === `${activeSeriesId}:${vidIndex}`) {
          await recoverOnlineFailure(ep, '转码异常: ' + e.message);
          return;
        }
        setDecodeFailed(true);
        setCompatError('转码异常: ' + e.message);
        showToast('转码异常: ' + e.message);
      }
    },
    [episodes, activeSeriesId, onlineQuality, autoCompat, showToast, currentPosition, persistPosition, holdVideoFrame, recoverOnlineFailure]
  );

  const tryAutoCompat = useCallback((vidIndex) => {
    if (!autoCompat) return;
    const episodeKey = `${activeSeriesId}:${vidIndex}`;
    if (autoCompatExhaustedRef.current === episodeKey) {
      setDecodeFailed(true);
      setCompatError('兼容转码后仍无法播放，建议开启“软件解码”或手动切换画质');
      return;
    }
    const force = !!compatMap[vidIndex];
    const attempt = autoCompatAttemptRef.current;
    if (attempt?.version === mediaVersion.current && (!force || attempt.force)) {
      if (attempt.force) autoCompatExhaustedRef.current = episodeKey;
      if (stateRef.current.onlineQuality === 'auto' && reconnectOnceRef.current()) return;
      if (attempt.force) {
        setDecodeFailed(true);
        setCompatError('兼容转码后仍无法播放，建议开启“软件解码”或手动切换画质');
      }
      return;
    }
    startCompatPlay(vidIndex, force);
  }, [activeSeriesId, autoCompat, compatMap, startCompatPlay]);

  useEffect(() => {
    if (needsCompat && playbackRequested && !playbackError && !onlineProgress) tryAutoCompat(currentIndex);
  }, [needsCompat, playbackRequested, playbackError, onlineProgress, currentIndex, tryAutoCompat]);

  const clearCompatCache = async () => {
    const affected = !!compatMap[currentIndex] || !!compatRequestRef.current;
    if (affected) stopPlayback('兼容播放已停止，可重试本集继续观看');
    try {
      const r = await window.electronAPI.clearCompatCache();
      if (!r?.success) { showToast(r?.error || '清理转码缓存失败'); return; }
      setCompatMap({});
      setCompatCache({ files: 0, bytes: 0 });
      showToast(r.count > 0 ? `已清理转码缓存，释放 ${fmtSize(r.freed)}` : '转码缓存已是空的');
    } catch (e) { showToast('清理转码缓存失败: ' + e.message); }
  };

  // 播放中若始终解不出画面（videoWidth 一直为 0），判定为解码不兼容。
  // 必须定义在早返回之前 —— hooks 不能出现在条件分支之后。
  const handlePlaying = useCallback((event) => {
    const media = loadedMediaRef.current;
    const element = event.currentTarget;
    if (!activeRef.current || element.paused || media?.version !== mediaVersion.current || media.element !== element) return;
    // 先记录“这一集真的播起来了”，不要因为 canPlay/playbackVersion 的 React 状态晚一拍
    // 就永久跳过预取和断点保存；下面的解码判定仍要求状态已经对齐。
    if (!media.played) {
      media.played = true;
      persistPosition(true);
    }
    if (playbackVersion !== mediaVersion.current || !canPlay) return;
    if (element.currentSrc && videoSrc && element.currentSrc !== videoSrc) return;
    setAutoAdvancing(false);
    setDecodeFailed(false);
    setMediaBuffering(false);
    const idx = currentIndex;
    const version = mediaVersion.current;
    clearTimeout(decodeTimer.current);
    decodeTimer.current = setTimeout(() => {
      if (version !== mediaVersion.current) return;
      const v = videoRef.current;
      if (!v) return;
      if (v.videoWidth === 0 && !v.paused && v.currentTime > 0.3) {
        setDecodeFailed(true);
        tryAutoCompat(idx);
      }
    }, 2600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, tryAutoCompat, playbackVersion, canPlay, videoSrc, persistPosition]);

  /**
   * 在线播放：明文片源按需加载，加密片源准备后返回播放地址。
   * 不占用下载目录；加密片源的准备文件会自动清理。
   */
  const startOnlinePlay = useCallback(
    async (vidIndex, resumeAt, force = false, autoplay = true, qualityIndex = 0) => {
      const ep = episodes.find((e) => e.vid_index === vidIndex);
      if (ep?.locked) { showToast('这一集需在来源平台解锁'); return; }
      if (!ep || !ep.vid) {
        showToast('这一集暂时无法播放，请重新获取剧集后重试');
        return;
      }
      const quality = stateRef.current.onlineQuality;
      const qualities = playbackQualities(quality, activeSeriesId);
      // 顺带把后面几集交给 SDK 批量取源，切集时少一次冷启动（仅对数字 vid 生效）。
      const sdkBatchVids = (() => {
        const start = episodes.findIndex(item => item.vid_index === vidIndex);
        if (start < 0) return undefined;
        const vids = [];
        for (let index = start + 1; index < episodes.length && vids.length < 3; index += 1) {
          const next = episodes[index];
          if (!next || next.locked || !next.vid || usableLocal(next, String(activeSeriesId))) continue;
          vids.push(String(next.vid));
        }
        return vids.length ? vids : undefined;
      })();
      onlineSourceRef.current = `${activeSeriesId}:${vidIndex}`;
      const seekTo = resumeAt ?? (vidIndex === stateRef.current.currentIndex ? currentPosition() : 0);
      const prefetched = force === false
        ? prefetchRef.current.find(item => item.vid === ep.vid && item.seriesId === activeSeriesId && item.quality === quality) || null
        : null;
      if (prefetched) prefetchFailureRef.current.delete(prefetchKey(activeSeriesId, prefetched.vid, prefetched.quality));
      if (force) {
        releasePrefetch();
      } else {
        // 跳到更远的集数时，目标集之前或不同清晰度的旧预取立即释放；
        // 目标集之后且同剧同清晰度的预取继续保留，切过去后可直接复用。
        prunePrefetchAfter(activeSeriesId, vidIndex, quality, prefetched);
      }
      resetPlayback(autoplay, force === false);
      setCompatMap(prev => { const next = { ...prev }; delete next[vidIndex]; return next; });
      const request = prefetched || { requestId: crypto.randomUUID(), vid: ep.vid,
        contentType: ep.content_type || '', qualityIndex, playbackQuality: qualities[qualityIndex] };
      onlineRequestRef.current = request;
      pendingSeekRef.current = seekTo;
      setCurrentIndex(vidIndex);
      setWaitingFor(null);
      const prefetchedReady = prefetched?.ready === true;
      if (prefetched && !prefetchedReady) window.electronAPI.promoteOnlinePlay({ requestId: request.requestId }).catch(() => {});
      let usedPrefetch = !!prefetched;
      setOnlineProgress(prefetchedReady ? null : { vid: ep.vid, percent: 0, phase: 'preparing' });
      setOnlineVid(ep.vid);
      setOnlineUrl('');
      try {
        let res = prefetched ? await prefetched.promise : null;
        if (onlineRequestRef.current !== request) return;
        const firstQuality = prefetched && qualities.length > 1 ? request.qualityIndex + 1 : qualityIndex;
        for (let index = firstQuality; !res?.success && !stopsQualityFallback(res) && index < qualities.length; index++) {
          usedPrefetch = false;
          request.qualityIndex = index;
          request.playbackQuality = qualities[index];
          setOnlineProgress({ vid: ep.vid, percent: 0, phase: 'preparing' });
          try {
            res = await prepareOnlineWithBudget({
              requestId: request.requestId, vid: ep.vid, seriesId: activeSeriesId, vidIndex,
              contentType: request.contentType || ep.content_type || '',
              quality: qualities[index], allowLowerQuality: allowsLowerQuality(stateRef.current.onlineQuality), force,
              hevcSupported: detectHevcSupport(),
              sdkBatchVids,
            }, 35000);
          } catch (error) { res = { success: false, error: error?.message || String(error), code: error?.code }; }
          if (onlineRequestRef.current !== request) break;
          if (!res?.success && !stopsQualityFallback(res) && index + 1 < qualities.length) {
            showToast(`${qualities[index].toUpperCase()} 暂不可用，正在尝试${qualities[index + 1] === 'auto' ? '兼容片源' : qualities[index + 1].toUpperCase()}`);
          }
        }
        if (onlineRequestRef.current !== request) {
          window.electronAPI.releaseOnlinePlay({ requestId: request.requestId, streamId: res?.streamId }).catch(() => {});
          return;
        }
        if (!res || !res.success) {
          if (res?.code === 'MEDIA_TOO_LARGE') showToast(res.error);
          await recoverOnlineFailure(ep, (res && res.error) || '在线播放准备失败');
          return;
        }
        request.streamId = res.streamId;
        request.codec = res.codec;
        request.prepared = true;
        setStreamMeta({
          codec: res.codec || '',
          sourceProvider: res.sourceProvider || '',
          quality: res.quality || '',
          width: Number(res.width) || 0,
          height: Number(res.height) || 0,
          cached: res.cached === true,
          streaming: res.streaming === true,
        });
        // Compatibility playback releases the stream, but still owns its quality recovery step.
        onlineQualityRef.current = request;
        if (!usedPrefetch && !res.cached) setMediaBuffering(true);
        setOnlineUrl(res.url);
        onlineRecoveryPlayedRef.current = `${activeSeriesId}:${vidIndex}`;
        setOnlineProgress(null);
        // Playback cache changes do not need a synchronous scan of all download directories.
        refreshOnlineCacheInfo();
      } catch (e) {
        if (onlineRequestRef.current !== request) return;
        await recoverOnlineFailure(ep, '在线播放失败: ' + e.message);
      }
    },
    [episodes, activeSeriesId, showToast, refreshOnlineCacheInfo, resetPlayback, releaseOnline, currentPosition, recoverOnlineFailure, prunePrefetchAfter]
  );

  function reconnectOnce() {
    const key = `${activeSeriesId}:${currentIndex}`;
    if (stateRef.current.onlineQuality === 'auto' && !/^(xifan|hema|reelshort|dramabox|custom):/.test(activeSeriesId)
      && onlineSourceRef.current === key) {
      const next = (onlineQualityRef.current?.qualityIndex ?? 0) + 1;
      if (!current?.vid || current.locked || next >= AUTO_ONLINE_QUALITIES.length) return false;
      showToast(`正在自动切换到${AUTO_ONLINE_QUALITIES[next] === 'auto' ? '兼容片源' : AUTO_ONLINE_QUALITIES[next].toUpperCase()}…`);
      startOnlinePlay(currentIndex, currentPosition(), true,
        loadedMediaRef.current ? !loadedMediaRef.current.element.paused : pendingAutoplayRef.current, next);
      return true;
    }
    if (!current?.vid || current.locked || reconnectAttemptRef.current === key) return false;
    reconnectAttemptRef.current = key;
    if (onlineSourceRef.current !== key && current.status === 'completed') rejectedLocalRef.current = localMediaKey(String(activeSeriesId), current);
    showToast('正在重新获取本集片源…');
    startOnlinePlay(currentIndex, currentPosition(), true, loadedMediaRef.current ? !loadedMediaRef.current.element.paused : pendingAutoplayRef.current);
    return true;
  }
  reconnectOnceRef.current = reconnectOnce;

  // 切集
  const goToEpisode = useCallback(
    (vidIndex, resumeAt, autoplay = true) => {
      const ep = episodes.find((e) => e.vid_index === vidIndex);
      if (!ep || ep.locked) return;
      grantedLocalRef.current = null;
      prefetchRejectedRef.current = false;
      fallbackAttemptRef.current = null;
      reconnectAttemptRef.current = null;
      autoCompatExhaustedRef.current = null;
      if (!usableLocal(ep, String(activeSeriesId))) {
        startOnlinePlay(vidIndex, resumeAt, false, autoplay);
        return;
      }
      onlineSourceRef.current = null;
      const seekTo = resumeAt ?? (vidIndex === stateRef.current.currentIndex ? currentPosition() : 0);
      resetPlayback(autoplay, true);
      prunePrefetchAfter(activeSeriesId, vidIndex, onlineQuality);
      setCurrentIndex(vidIndex);
      setWaitingFor(null);
      pendingSeekRef.current = seekTo;
    },
    [episodes, activeSeriesId, resetPlayback, startOnlinePlay, currentPosition, usableLocal, prunePrefetchAfter, onlineQuality]
  );

  const retryPlayback = async (autoplay = loadedMediaRef.current ? !loadedMediaRef.current.element.paused : pendingAutoplayRef.current) => {
    const version = mediaVersion.current, selection = selectionVersion.current, navigation = navigationVersion.current;
    const seekTo = currentPosition();
    let data;
    try { data = await loadDetail(activeSeriesId); } catch (_) {}
    if (!activeRef.current || navigation !== navigationVersion.current || version !== mediaVersion.current || selection !== selectionVersion.current) return;
    prefetchRejectedRef.current = false;
    const latest = data?.episodes.find(ep => ep.vid_index === currentIndex && ep.vid === current?.vid);
    const onlineRecovery = onlineSourceRef.current === `${activeSeriesId}:${currentIndex}`;
    const keepPlayedOnline = onlineRecoveryPlayedRef.current === `${activeSeriesId}:${currentIndex}`;
    if (!keepPlayedOnline && usableLocal(latest, String(activeSeriesId), true)) {
      rejectedLocalRef.current = null;
      fallbackAttemptRef.current = null;
      reconnectAttemptRef.current = null;
      autoCompatExhaustedRef.current = null;
      resumeLocal(latest, seekTo, autoplay);
      return;
    }
    if (!keepPlayedOnline && latest?.status === 'completed' && !latest.locked) {
      setPlaybackError(localPlaybackError(latest, String(activeSeriesId)));
      return;
    }
    setCompatMap(prev => { const next = { ...prev }; delete next[currentIndex]; return next; });
    if (onlineRecovery || keepPlayedOnline || current?.status !== 'completed') {
      fallbackAttemptRef.current = null;
      reconnectAttemptRef.current = null;
      autoCompatExhaustedRef.current = null;
      startOnlinePlay(currentIndex, currentPosition(), true, autoplay);
    } else goToEpisode(currentIndex, currentPosition(), autoplay);
  };
  const retryUserPlayback = () => retryPlayback(retryAutoplayRef.current);

  const changeOnlineQuality = (quality) => {
    if (!['auto', '720p', '1080p', 'compat'].includes(quality) || !supportsOnlineQuality) return;
    onlineQualityVersion.current++;
    grantedLocalRef.current = null;
    prefetchRejectedRef.current = false;
    const seekTo = currentPosition();
    const autoplay = loadedMediaRef.current ? !loadedMediaRef.current.element.paused : pendingAutoplayRef.current;
    setOnlineQualityChoice(quality);
    stateRef.current.onlineQuality = quality;
    if (!writeStringPreference('hongguo:online-quality', quality)) showToast('本次清晰度已切换，但未能保存');
    fallbackAttemptRef.current = null;
    reconnectAttemptRef.current = null;
    autoCompatExhaustedRef.current = null;
    setCompatMap({});
    if (playbackRequested && current && !current.locked) startOnlinePlay(currentIndex, seekTo, true, autoplay);
  };

  const chooseLocalPlayback = async () => {
    const seriesId = String(activeSeriesId), key = localMediaKey(seriesId, current);
    if (mobile || !playbackError || seriesId !== selectedSeriesRef.current || currentIndex !== stateRef.current.currentIndex
      || fallbackRef.current?.submitting || !canChooseLocal(current, seriesId)) return;
    const version = mediaVersion.current, selection = selectionVersion.current, navigation = navigationVersion.current;
    const qualityVersion = onlineQualityVersion.current;
    const seekTo = currentPosition();
    const autoplay = loadedMediaRef.current ? !loadedMediaRef.current.element.paused : pendingAutoplayRef.current;
    const data = await loadDetail(seriesId);
    if (!activeRef.current || navigation !== navigationVersion.current || version !== mediaVersion.current || selection !== selectionVersion.current
      || qualityVersion !== onlineQualityVersion.current) return;
    const latest = data?.episodes.find(ep => ep.vid_index === currentIndex && ep.vid === current?.vid);
    if (String(data?.series_id) !== seriesId || !canChooseLocal(latest, seriesId) || localMediaKey(seriesId, latest) !== key) {
      showToast('本地文件状态已变化，请重新选择');
      return;
    }
    resumeLocal(latest, seekTo, autoplay);
    // 用户只授权当前登记文件，不改变固定画质偏好，也不解除坏文件拒用。
    grantedLocalRef.current = key;
    showToast('已选择播放本集已有本地文件，在线播放清晰度设置不变');
  };

  // 找下一集（按集号顺序）
  const findNext = useCallback(
    (fromIndex) => {
      const idx = episodes.findIndex((e) => e.vid_index === fromIndex);
      if (idx === -1 || idx + 1 >= episodes.length) return null;
      return episodes.slice(idx + 1).find((ep) => !ep.locked) || null;
    },
    [episodes]
  );
  const findPrev = useCallback(
    (fromIndex) => {
      const idx = episodes.findIndex((e) => e.vid_index === fromIndex);
      if (idx <= 0) return null;
      return episodes.slice(0, idx).reverse().find((ep) => !ep.locked) || null;
    },
    [episodes]
  );

  // 只预取后续可在线播放、尚未锁定且没有本地文件的分集，最多两集。
  const prefetchCandidates = useCallback((fromIndex, count = PREFETCH_AHEAD) => {
    const start = episodes.findIndex((episode) => episode.vid_index === fromIndex);
    if (start === -1) return [];
    const result = [];
    for (let index = start + 1; index < episodes.length && result.length < count; index += 1) {
      const episode = episodes[index];
      if (episode?.locked || String(episode?.vid || '') === '' || usableLocal(episode, String(activeSeriesId))) continue;
      result.push(episode);
    }
    return result;
  }, [episodes, activeSeriesId, usableLocal]);

  // 用户明确指向某一集（悬停/键盘聚焦）时提前准备片源，点击后直接复用。
  // 与自动预取分开：hover 请求不被后续 timeupdate 的“下一集”裁剪掉，但最多保留两个。
  const prefetchEpisode = useCallback((episode, { hover = false } = {}) => {
    if (cacheNext === false || !episode || episode.locked || !episode.vid
      || usableLocal(episode, String(activeSeriesId)) || episode.vid === onlineVid) return null;
    const key = prefetchKey(activeSeriesId, episode.vid, onlineQuality);
    const existing = prefetchRef.current.find(request => prefetchKey(request.seriesId, request.vid, request.quality) === key);
    if (existing) {
      if (!hover) existing.hover = false;
      return existing;
    }
    const failedAt = prefetchFailureRef.current.get(key);
    if (failedAt && Date.now() - failedAt < PREFETCH_RETRY_MS) return null;
    if (hover) {
      let hoverCount = prefetchRef.current.filter(request => request.hover).length;
      while (hoverCount >= 2) {
        const oldest = prefetchRef.current.find(request => request.hover);
        if (!oldest) break;
        prefetchRef.current = prefetchRef.current.filter(request => request !== oldest);
        releasePrefetchRequest(oldest);
        hoverCount--;
      }
    }
    // 预取时把目标集之后的几集一起交给 SDK 批量取源，后续切集直接命中缓存。
    const sdkBatchVids = (() => {
      const start = episodes.findIndex(item => item.vid_index === episode.vid_index);
      if (start < 0) return undefined;
      const vids = [];
      for (let index = start + 1; index < episodes.length && vids.length < 3; index += 1) {
        const next = episodes[index];
        if (!next || next.locked || !next.vid || usableLocal(next, String(activeSeriesId))) continue;
        vids.push(String(next.vid));
      }
      return vids.length ? vids : undefined;
    })();
    const request = { requestId: crypto.randomUUID(), vid: episode.vid, seriesId: activeSeriesId,
      vidIndex: episode.vid_index, contentType: episode.content_type || '', quality: onlineQuality, ready: false, hover };
    prefetchRef.current = [...prefetchRef.current, request];
    request.promise = (async () => {
      const qualities = playbackQualities(onlineQuality, activeSeriesId);
      let result;
      for (let index = 0; index < qualities.length; index++) {
        if (prefetchRejectedRef.current || !prefetchRef.current.includes(request) && onlineRequestRef.current !== request) return { success: false, cancelled: true };
        request.qualityIndex = index;
        request.playbackQuality = qualities[index];
        try {
          result = await prepareOnlineWithBudget({
            requestId: request.requestId, vid: request.vid, seriesId: request.seriesId,
            vidIndex: request.vidIndex, contentType: request.contentType || '',
            quality: qualities[index], allowLowerQuality: allowsLowerQuality(onlineQuality),
            hevcSupported: detectHevcSupport(),
            prefetch: onlineRequestRef.current !== request,
            sdkBatchVids,
          }, onlineRequestRef.current === request ? 35000 : 25000);
        } catch (error) { result = { success: false, error: error?.message || String(error), code: error?.code }; }
        if (rejectsPlaybackSource(result) && (prefetchRef.current.includes(request) || onlineRequestRef.current === request)) {
          prefetchRejectedRef.current = true;
        }
        if (result?.success || stopsQualityFallback(result)) break;
      }
      return result;
    })().then(result => {
        request.ready = result?.success === true;
        if (prefetchRef.current.includes(request)) {
          if (result?.success) {
            prefetchFailureRef.current.delete(key);
            refreshOnlineCacheInfo();
          } else {
            const index = prefetchRef.current.indexOf(request);
            if (index >= 0) prefetchRef.current.splice(index, 1);
            if (prefetchRejectedRef.current) prefetchFailureRef.current.delete(key);
            else prefetchFailureRef.current.set(key, Date.now());
            if (result?.streamId) request.streamId = result.streamId;
            releasePrefetchRequest(request);
          }
        } else if (onlineRequestRef.current === request) {
          // 已被切集流程接管，当前播放会话负责后续释放。
        } else {
          if (result?.streamId) request.streamId = result.streamId;
          releasePrefetchRequest(request);
        }
        return result;
      });
    return request;
  }, [cacheNext, episodes, activeSeriesId, onlineQuality, onlineVid, usableLocal, refreshOnlineCacheInfo, releasePrefetchRequest]);

  const lightsOffActive = !mobile && active && lightsOffEnabled && lightsDimmed && !floatingPlayer.floating && !nativePictureInPicture && !windowFill && !isFullscreen;

  useEffect(() => {
    if (!lightsOffEnabled || !active) setLightsDimmed(false);
  }, [lightsOffEnabled, active]);

  useEffect(() => {
    if (!lightsOffActive) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setLightsDimmed(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightsOffActive]);

  const captureVideoScreenshot = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || !window.electronAPI?.saveVideoScreenshot) {
      showToast('视频画面尚未就绪，请开始播放后再试');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const res = await window.electronAPI.saveVideoScreenshot({
        dataUrl,
        seriesTitle: detail?.series_title || '',
        vidIndex: currentIndex,
      });
      if (!res?.success) throw new Error(res?.error || '截图保存失败');
      showToast(`已保存截图：${res.fileName || '图片目录'}`);
    } catch (error) {
      showToast(error?.message || '截图保存失败');
    }
  }, [detail?.series_title, currentIndex, showToast]);

  const prepareNextEpisode = (event) => {
    const video = event.currentTarget;
    const media = loadedMediaRef.current;
    // 这里只依赖当前元素和版本；media.played 可能因 playing 事件的 React 状态晚一拍而
    // 还没置位，不能让它永久挡住后续分集预取。
    if (cacheNext === false || canPlay === false || prefetchRejectedRef.current || video.paused || media?.version !== mediaVersion.current || media.element !== video) return;
    const targets = prefetchCandidates(currentIndex);
    const desired = new Set(targets.map(episode => prefetchKey(activeSeriesId, episode.vid, onlineQuality)));
    const kept = [];
    for (const request of prefetchRef.current) {
      if (request.hover || desired.has(prefetchKey(request.seriesId, request.vid, request.quality))) kept.push(request);
      else releasePrefetchRequest(request);
    }
    prefetchRef.current = kept;
    for (const episode of targets) prefetchEpisode(episode);
    if (backgroundCompat && autoCompat && isCompatPlaying && targets[0] && window.electronAPI?.transcodeForPlayback) {
      const nextEp = targets[0];
      const bgKey = `${activeSeriesId}:${nextEp.vid_index}:${onlineQuality}`;
      if (bgCompatKeyRef.current !== bgKey && !usableLocal(nextEp, String(activeSeriesId))) {
        bgCompatKeyRef.current = bgKey;
        void window.electronAPI.transcodeForPlayback({
          seriesId: activeSeriesId,
          vidIndex: nextEp.vid_index,
          vid: nextEp.vid,
          quality: onlineQuality,
          contentType: nextEp.content_type || detail?.content_type || '',
          background: true,
        }).catch(() => {});
      }
    }
  };

  // 窗口重新获得焦点时重新评估自动预加载。
  useEffect(() => {
    const onFocus = () => setFocusRevision(value => value + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // 进入播放页后把当前集预加载好，点击“播放本集”时直接复用。
  // 要求窗口已聚焦，避免后台窗口无谓占用流量；离开播放页时释放这部分缓冲。
  useEffect(() => {
    if (!active || loading || qualityLoading || playbackRequested || playbackError || onlineProgress
      || waitingFor != null || compatProgress || decodeFailed || !detail || !current || current.locked || !current.vid
      || cacheNext === false || usableLocal(current, String(activeSeriesId)) || isOnlinePlaying) return undefined;
    if (document.hidden) return undefined;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      const latest = stateRef.current.detail?.episodes.find(episode => episode.vid_index === current.vid_index);
      if (!latest || latest.locked || !latest.vid || usableLocal(latest, String(activeSeriesId))) return;
      autoPrefetchRef.current = prefetchEpisode(latest) || null;
    }, 120);
    return () => clearTimeout(timer);
  }, [active, loading, qualityLoading, playbackRequested, playbackError, !!onlineProgress, waitingFor, !!compatProgress,
    decodeFailed, detail?.series_id, current?.vid, current?.vid_index, cacheNext, activeSeriesId, onlineQuality,
    usableLocal, isOnlinePlaying, prefetchEpisode, focusRevision]);

  useEffect(() => {
    if (active || floatingPlayer.floating || nativePictureInPicture) return;
    const request = autoPrefetchRef.current;
    autoPrefetchRef.current = null;
    if (request && prefetchRef.current.includes(request)) {
      prefetchRef.current = prefetchRef.current.filter(item => item !== request);
      releasePrefetchRequest(request);
    }
  }, [active, floatingPlayer.floating, nativePictureInPicture, releasePrefetchRequest]);

  // 先交接下一集或释放当前媒体，再清理刚看完的文件和缓存。
  const handleEnded = useCallback(async () => {
    const { currentIndex: ci, autoNext: an, activeSeriesId: sid } = stateRef.current;
    const next = an ? findNext(ci) : null;
    persistPosition(true, true, true);
    const released = autoDelete && sid ? releaseOnline() : null;
    if (autoDelete && sid) {
      if (next) holdVideoFrame();
      loadedMediaRef.current = null;
      videoRef.current?.pause();
      videoRef.current?.removeAttribute('src');
      videoRef.current?.load();
      lastVideoSrcRef.current = '';
      setCompatMap(previous => { const result = { ...previous }; delete result[ci]; return result; });
    }
    if (next) {
      goToEpisode(next.vid_index, 0);
      setAutoAdvancing(true);
    } else if (an && nextSeasonRef.current && !episodes.some(ep => ep.locked)) {
      const nextSeasonTarget = nextSeasonRef.current;
      showToast(`本季已播完，正在连播 ${nextSeasonTarget.seasonBadge || '下一季'} 第 01 集`);
      switchSeries(nextSeasonTarget.series_id, 1, false, true);
    } else {
      if (autoDelete && sid) {
        resetPlayback(false);
        setPlaybackRequested(false);
        pendingSeekRef.current = 0;
      }
      if (an) showToast(episodes.some(ep => ep.locked) ? '已播完可播放集数，其余集数需在来源平台解锁' : '已经是最后一集');
    }
    if (autoDelete && sid) {
      await released;
      window.electronAPI.cleanupWatchedEpisode(sid, ci).then(async result => {
        if (!mountedRef.current) return;
        if (!result?.success) throw new Error(result?.error || '清理失败，请在剧库中重试');
        if (result.count > 0) showToast(`第 ${ci} 集已看完，清理文件和缓存（释放 ${fmtSize(result.freed)}）`);
        refreshCacheInfo();
        if (stateRef.current.activeSeriesId === sid) loadDetail(sid);
        const cache = await window.electronAPI.compatCacheStatus();
        if (mountedRef.current && cache?.success) setCompatCache({ files: cache.files, bytes: cache.bytes });
      }).catch(error => {
        if (mountedRef.current) showToast(`第 ${ci} 集自动清理失败：${error.message}`);
      });
    }
  }, [findNext, goToEpisode, showToast, autoDelete, episodes, refreshCacheInfo, loadDetail, persistPosition, holdVideoFrame, resetPlayback, releaseOnline]);

  useEffect(() => {
    const video = videoRef.current;
    const sync = () => {
      const native = window.electronAPI.nativePictureInPicture === true || !!video && document.pictureInPictureElement === video;
      setNativePictureInPicture(native);
      onFloatingChange?.(native || floatingPlayer.floating);
    };
    sync();
    if (!video) return;
    video.addEventListener('enterpictureinpicture', sync);
    video.addEventListener('leavepictureinpicture', sync);
    return () => {
      video.removeEventListener('enterpictureinpicture', sync);
      video.removeEventListener('leavepictureinpicture', sync);
    };
  }, [loading, videoSrc, floatingPlayer.floating, onFloatingChange, softwareDecode]);

  useEffect(() => {
    if (playbackActive) return;
    navigationVersion.current++;
    persistPosition(true);
    pendingAutoplayRef.current = false;
    pendingTargetRef.current = null;
    fallbackRef.current = null;
    setWaitingFor(null);
    setAutoAdvancing(false);
    const video = videoRef.current;
    video?.pause();
    // 离开播放页时释放下一集等预取流，保留当前在线流以便返回续播。
    releasePrefetch();
  }, [playbackActive, persistPosition, releasePrefetch]);

  const handleMetadata = (event) => {
    const v = event.currentTarget;
    if (v.videoWidth && v.videoHeight) setVideoAspect(v.videoWidth / v.videoHeight);
    if (!canPlay || playbackVersion !== mediaVersion.current || v !== videoRef.current || !current || current.locked) return;
    if (v.currentSrc && v.currentSrc !== videoSrc) return;
    // Software decoding emits only loadedmetadata while paused (no MediaStream is attached
    // before play), so onCanPlay never fires and the buffering overlay would block clicks.
    if (softwareDecode) clearMediaBuffering();
    initialLoadStateRef.current = { startedAt: 0, retries: 0, lastBufferedEnd: 0, src: videoSrc || '' };
    loadedMediaRef.current = { element: v, seriesId: activeSeriesId, vidIndex: currentIndex, version: mediaVersion.current, played: false };
    clearTimeout(softwareDecodeWatchdogRef.current);
    v.defaultPlaybackRate = playbackRateRef.current;
    v.playbackRate = playbackRateRef.current;
    const seekTo = Math.max(0, Number(pendingSeekRef.current) || 0);
    if (seekTo > 0 && (!Number.isFinite(v.duration) || seekTo < v.duration - 3)) {
      v.currentTime = seekTo;
      showToast(`从 ${Math.floor(seekTo / 60)}:${String(Math.floor(seekTo % 60)).padStart(2, '0')} 继续播放`);
    }
    pendingSeekRef.current = 0;
    if (compatMap[currentIndex]) releaseOnline();
    if (activeRef.current && pendingAutoplayRef.current) v.play().catch(() => { if (playbackVersion === mediaVersion.current) setAutoAdvancing(false); });
  };

  useEffect(() => () => {
    clearTimeout(mediaBufferingTimerRef.current);
    clearTimeout(seekChaseRef.current.timer);
  }, []);

  useEffect(() => {
    if (!playbackActive || !canPlay || !videoSrc || softwareDecode || playbackError || waitingFor != null) {
      initialLoadStateRef.current = { startedAt: 0, retries: 0, lastBufferedEnd: 0, src: '' };
      return undefined;
    }
    const state = initialLoadStateRef.current;
    if (state.src !== videoSrc) {
      initialLoadStateRef.current = { startedAt: Date.now(), retries: 0, lastBufferedEnd: 0, src: videoSrc };
    } else if (!state.startedAt) {
      state.startedAt = Date.now();
    }
    const timer = setInterval(() => {
      const v = videoRef.current;
      const cur = initialLoadStateRef.current;
      if (!v || !activeRef.current || cur.src !== videoSrc || !cur.startedAt) return;
      if (Number.isFinite(v.duration) && v.duration > 0 && v.readyState >= 1) {
        cur.startedAt = 0;
        cur.retries = 0;
        return;
      }
      if (Date.now() - cur.startedAt < 8000) return;
      let bufferedEnd = 0;
      try {
        if (v.buffered && v.buffered.length > 0) bufferedEnd = Number(v.buffered.end(v.buffered.length - 1)) || 0;
      } catch {}
      if (bufferedEnd > cur.lastBufferedEnd + 0.5) {
        cur.lastBufferedEnd = bufferedEnd;
        cur.startedAt = Date.now();
        return;
      }
      if (cur.retries >= 2) return;
      cur.retries += 1;
      cur.startedAt = Date.now();
      cur.lastBufferedEnd = 0;
      void retryPlayback(pendingAutoplayRef.current);
    }, 2000);
    return () => clearInterval(timer);
  }, [playbackActive, canPlay, videoSrc, softwareDecode, playbackError, waitingFor]);

  // 让弹幕层跟随视频内容框，而不是铺满整块黑色/环境光舞台。
  useEffect(() => {
    const video = videoRef.current;
    const stage = stageRef.current;
    if (!video || !stage || typeof video.getBoundingClientRect !== 'function' || typeof stage.getBoundingClientRect !== 'function') return undefined;
    const sync = () => {
      const frame = stage.getBoundingClientRect();
      const vw = Number(video.videoWidth) || 0;
      const vh = Number(video.videoHeight) || 0;
      if (!frame.width || !frame.height || !vw || !vh) return;
      if (stage.dataset.pictureMode === 'width') {
        stage.style.setProperty('--video-left', '0px');
        stage.style.setProperty('--video-top', '0px');
        stage.style.setProperty('--video-width', `${frame.width}px`);
        stage.style.setProperty('--video-height', `${frame.height}px`);
        return;
      }
      const scale = Math.min(frame.width / vw, frame.height / vh);
      const width = vw * scale;
      const height = vh * scale;
      stage.style.setProperty('--video-left', `${(frame.width - width) / 2}px`);
      stage.style.setProperty('--video-top', `${(frame.height - height) / 2}px`);
      stage.style.setProperty('--video-width', `${width}px`);
      stage.style.setProperty('--video-height', `${height}px`);
    };
    const Observer = typeof ResizeObserver === 'function' ? ResizeObserver : null;
    const observer = Observer ? new Observer(sync) : null;
    sync();
    observer?.observe(video);
    observer?.observe(stage);
    video.addEventListener('loadedmetadata', sync);
    video.addEventListener('loadeddata', sync);
    video.addEventListener('resize', sync);
    video.addEventListener('playing', sync);
    window.addEventListener('resize', sync);
    return () => {
      observer?.disconnect();
      video.removeEventListener('loadedmetadata', sync);
      video.removeEventListener('loadeddata', sync);
      video.removeEventListener('resize', sync);
      video.removeEventListener('playing', sync);
      window.removeEventListener('resize', sync);
    };
  }, [videoSrc, softwareDecode, canPlay]);

  const restoreFullscreenScroll = useCallback(() => {
    const saved = fullscreenScrollRef.current;
    if (!saved || document.fullscreenElement) return;
    saved.element.scrollTop = saved.top;
    fullscreenScrollRef.current = null;
  }, []);

  const changeWindowFill = useCallback(fill => {
    const element = stageRef.current?.closest('.main-content');
    if (fill && element && !fullscreenScrollRef.current) fullscreenScrollRef.current = { element, top: element.scrollTop };
    setWindowFill(fill);
  }, []);

  useEffect(() => {
    if (windowFill) return;
    const frame = requestAnimationFrame(restoreFullscreenScroll);
    return () => cancelAnimationFrame(frame);
  }, [windowFill, restoreFullscreenScroll]);

  useEffect(() => {
    let frame = 0;
    const restore = () => {
      if (!document.fullscreenElement) frame = requestAnimationFrame(restoreFullscreenScroll);
    };
    document.addEventListener('fullscreenchange', restore);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('fullscreenchange', restore); };
  }, [restoreFullscreenScroll]);

  const toggleFullscreen = useCallback(async () => {
    if (document.querySelector('.stealth-mode')) { showToast('请先退出小窗模式'); return; }
    try {
      const stageDocument = stageRef.current?.ownerDocument || document;
      if (windowFill || portrait && !floatingPlayer.floating && window.electronAPI.platform !== 'android') { changeWindowFill(!windowFill); return; }
      if (stageDocument.fullscreenElement === stageRef.current) await stageDocument.exitFullscreen();
      else {
        const element = stageRef.current?.closest('.main-content');
        // Fullscreen takes the player out of flow and can clamp the page's scrollTop to zero.
        if (element && !fullscreenScrollRef.current) fullscreenScrollRef.current = { element, top: element.scrollTop };
        await stageRef.current?.requestFullscreen();
      }
    } catch { restoreFullscreenScroll(); showToast('无法进入或退出全屏，请重试'); }
  }, [portrait, windowFill, floatingPlayer.floating, showToast, restoreFullscreenScroll, changeWindowFill]);

  useEffect(() => () => {
    clearTimeout(videoClickTimer.current);
    clearTimeout(episodeClickTimer.current);
  }, [videoSrc, activeSeriesId]);

  // Capture handled keys before media controls; cancel keyup too so focused buttons cannot toggle twice.
  useEffect(() => {
    if ((!active && !floatingPlayer.floating) || confirmAsk || mergeAsk || pickerOpen) return;
    const keyboardWindow = stageRef.current?.ownerDocument?.defaultView || window;
    const held = new Set();
    const togglePlay = () => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) video.play().catch(() => showToast('暂时无法播放，请重试本集'));
      else video.pause();
    };
    const finishForward = (activate = false) => {
      const press = fastForwardRef.current;
      if (!press) return;
      fastForwardRef.current = null;
      clearTimeout(press.timer);
      if (press.active) changePlaybackRate(press.rate, false, false);
      else if (activate && press.action === 'play') togglePlay();
      else if (activate && press.action === 'forward' && videoRef.current) {
        seekByDelta(5);
      }
    };
    const onKey = (event) => {
      const video = videoRef.current;
      if (event.defaultPrevented || ignoresPlaybackShortcut(event.target, event.key)) return;
      const key = shortcutKey(event);
      const action = SHORTCUT_ACTIONS.find(item => shortcuts[item.id] === key);
      if (!action) return;
      if ((action.id === 'play' || action.id === 'forward' || action.id === 'backward' || action.id === 'holdSpeed') && !video) return;
      event.preventDefault(); event.stopPropagation?.();
      held.add(event.code || event.key);
      if (action.id === 'forward' || action.id === 'holdSpeed' || (action.id === 'play' && shortcuts.holdSpeed === key)) {
        if (!fastForwardRef.current && !event.repeat) {
          const press = { key: event.code || event.key, action: action.id, rate: playbackRateRef.current, active: false };
          fastForwardRef.current = press;
          press.timer = setTimeout(() => {
            press.active = true;
            changePlaybackRate(2, true, false);
            if (press.action !== 'forward' && videoRef.current?.paused) togglePlay();
          }, 300);
        }
        return;
      }
      if (event.repeat && !action.repeat) return;
      const { currentIndex: index, autoNext: nextEnabled } = stateRef.current;
      if (action.id === 'play') {
        togglePlay();
      } else if (action.id === 'forward' || action.id === 'backward') {
        seekByDelta(action.id === 'forward' ? 5 : -5);
      } else if (action.id === 'previous' || action.id === 'next') {
        const episode = action.id === 'previous' ? findPrev(index) : findNext(index);
        if (episode) { goToEpisode(episode.vid_index); setAutoAdvancing(true); }
        else showToast(action.id === 'previous' ? '已经是第一集' : '已经是最后一集');
      } else if (action.id === 'autoNext') setAutoNext(!nextEnabled);
      else if (action.id === 'fullscreen') toggleFullscreen();
      else changePlaybackRate(adjustPlaybackRate(playbackRateRef.current, action.id, shortcuts.speedStep));
    };
    const onKeyUp = event => {
      if (!held.delete(event.code || event.key)) return;
      event.preventDefault(); event.stopPropagation?.();
      if (fastForwardRef.current?.key === (event.code || event.key)) finishForward(true);
    };
    const onBlur = () => { held.clear(); finishForward(); };
    keyboardWindow.addEventListener('keydown', onKey, true);
    keyboardWindow.addEventListener('keyup', onKeyUp, true);
    keyboardWindow.addEventListener('blur', onBlur);
    return () => {
      keyboardWindow.removeEventListener('keydown', onKey, true);
      keyboardWindow.removeEventListener('keyup', onKeyUp, true);
      keyboardWindow.removeEventListener('blur', onBlur);
      finishForward();
    };
  }, [active, floatingPlayer.floating, confirmAsk, mergeAsk, pickerOpen, findNext, findPrev, goToEpisode, changePlaybackRate, showToast, shortcuts, toggleFullscreen]);

  const wheelSwitchAtRef = useRef(0);
  const handleStageWheel = useCallback((event) => {
    if (!active || floatingPlayer.floating || confirmAsk || mergeAsk || pickerOpen) return;
    if (event.target?.closest?.('.player-episode-panel, .player-comments-panel, .player-settings-popover, .player-seasons-popover, .player-controls, [role="dialog"], input, select, textarea')) return;
    const dy = Number(event.deltaY) || 0;
    const dx = Number(event.deltaX) || 0;
    if (Math.abs(dy) < 18 || Math.abs(dy) <= Math.abs(dx)) return;
    const now = Date.now();
    if (now - wheelSwitchAtRef.current < 480) return;
    wheelSwitchAtRef.current = now;
    const index = stateRef.current.currentIndex;
    const isNext = dy > 0;
    const episode = isNext ? findNext(index) : findPrev(index);
    if (episode) {
      goToEpisode(episode.vid_index);
      setAutoAdvancing(true);
    } else {
      showToast(isNext ? '已经是最后一集' : '已经是第一集');
    }
  }, [active, floatingPlayer.floating, confirmAsk, mergeAsk, pickerOpen, findNext, findPrev, goToEpisode, showToast]);

  const switchSeries = useCallback(async (sid, requestedIndex = 0, resume = false, autoplay = true, startTime = 0) => {
    setSeasonsOpen(false);
    persistPosition(true);
    const version = ++selectionVersion.current;
    selectedSeriesRef.current = String(sid);
    prefetchRejectedRef.current = false;
    fallbackAttemptRef.current = null;
    rejectedLocalRef.current = null;
    onSeriesSelected?.(String(sid));
    pendingTargetRef.current = null;
    reconnectAttemptRef.current = null;
    onlineSourceRef.current = null;
    loadedMediaRef.current = null;
    setOnlineVid(null);
    setOnlineUrl('');
    clearMediaBuffering();
    resetPlayback(autoplay);
    setHoldingFrame(false);
    setPlaybackRequested(autoplay);
    setCompatMap({});
    mergeDialogGenerationRef.current += 1;
    setMergeAsk(false);
    setMergeError('');
    setActiveSeriesId(String(sid));
    setDetail(null);
    setDetailError('');
    setWaitingFor(null);
    setLoading(true);
    try {
      const d = await loadDetail(sid);
      if (!d || version !== selectionVersion.current) return;
      const saved = requestedIndex && !resume ? null : await window.electronAPI.getPlaybackPosition(sid);
      if (version !== selectionVersion.current) return;
      const wantedIndex = requestedIndex || saved?.vid_index;
      const selected = d.episodes.find(e => e.vid_index === wantedIndex && !e.locked) || d.episodes.find(e => !e.locked);
      setCurrentIndex(selected?.vid_index || 1);
      pendingSeekRef.current = Number(startTime) > 0 && selected?.vid_index === requestedIndex
        ? Number(startTime)
        : (saved && selected?.vid_index != null && selected.vid_index === saved.vid_index ? saved.currentTime || 0 : 0);
      if (autoplay && selected && !usableLocal(selected, String(sid))) {
        pendingTargetRef.current = { seriesId: String(sid), vidIndex: selected.vid_index, seekTo: pendingSeekRef.current, autoplay: pendingAutoplayRef.current };
      }
    } catch (e) {
      if (version === selectionVersion.current) showToast('加载剧集失败: ' + e.message);
    } finally {
      if (version === selectionVersion.current) setLoading(false);
    }
  }, [persistPosition, resetPlayback, loadDetail, showToast, onSeriesSelected, usableLocal]);

  // 初次进入与浏览点播共用一次载入，避免两个初始化请求互相覆盖。
  useEffect(() => {
    let cancelled = false;
    const navigation = navigationVersion.current;
    setLoading(true);
    (async () => {
      try {
        const list = await loadSeriesList();
        if (cancelled) return;
        const wanted = target?.seriesId && list.find(s => String(s.series_id) === String(target.seriesId));
        const targetSeriesId = target?.seriesId ? String(target.seriesId) : '';
        const fallbackSelected = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
        const sid = targetSeriesId || fallbackSelected?.series_id;
        if (sid) await switchSeries(sid, targetSeriesId ? (target.vidIndex || 1) : 0, !!(wanted && target.resume), !targetSeriesId ? false : (target.autoplay !== false && navigation === navigationVersion.current), targetSeriesId ? (Number(target.startTime) || 0) : 0);
        else setLoading(false);
      } catch (e) {
        if (!cancelled) { setLoading(false); showToast('加载剧库失败: ' + e.message); }
      }
    })();
    return () => { cancelled = true; };
  }, [target?.ts, loadSeriesList, switchSeries, showToast]);

  useEffect(() => {
    const returned = active && !lastActiveRef.current;
    lastActiveRef.current = active;
    if (!active || (!returned && !pickerOpen)) return;
    let cancelled = false;
    loadSeriesList().then(list => {
      if (!cancelled && !selectedSeriesRef.current && list[0]) switchSeries(list[0].series_id, 0, true, false);
    }).catch(() => { if (!cancelled) showToast('刷新剧库失败，请重新打开剧集面板'); });
    return () => { cancelled = true; };
  }, [active, pickerOpen, loadSeriesList, switchSeries, showToast]);

  useEffect(() => {
    const pending = pendingTargetRef.current;
    if (loading || !pending || pending.seriesId !== String(activeSeriesId) || String(detail?.series_id) !== pending.seriesId) return;
    pendingTargetRef.current = null;
    startOnlinePlay(pending.vidIndex, pending.seekTo, false, pending.autoplay);
  }, [loading, detail, activeSeriesId, startOnlinePlay]);

  // 从列表移除一部短剧（只取消登记，不删本地文件）
  const removeSeries = async (sid, title) => {
    const res = await window.electronAPI.forgetSeries(sid, { clearCache: true }).catch(error => ({ success: false, error: error.message }));
    if (!res || !res.success) {
      showToast((res && res.error) || '移除失败');
      return;
    }
    showToast(`已永久移除《${title}》的剧库记录（本地文件保留）`);
    const list = await loadSeriesList();
    refreshCacheInfo();
    if (String(sid) === String(activeSeriesId)) {
      const next = list[0];
      if (next) await switchSeries(next.series_id, 0, true, false);
      else {
        selectionVersion.current++;
        selectedSeriesRef.current = '';
        resetPlayback();
        setActiveSeriesId('');
        setDetail(null);
      }
    }
  };

  const clearCache = async () => {
    releasePrefetch();
    if (onlineRequestRef.current && !compatMap[currentIndex]) {
      stopPlayback('在线播放已停止，可重试本集继续观看');
    }
    try {
      const r = await window.electronAPI.clearOnlineCache();
      if (!r?.success) { showToast(r?.error || '清理播放缓存失败'); return; }
      refreshCacheInfo();
      showToast('已清空在线播放缓存');
    } catch (e) { showToast('清理播放缓存失败: ' + e.message); }
  };

  const downloadEpisode = async (vidIndex) => {
    if (qualityLoading || !episodes.some((ep) => ep.vid_index === vidIndex && !ep.locked)) return;
    const selection = selectionVersion.current;
    const media = mediaVersion.current;
    const navigation = navigationVersion.current;
    try {
      const res = await window.electronAPI.downloadSingleEpisode(activeSeriesId, vidIndex, downloadQuality);
      if (res && res.success) {
        showToast(res.count > 0 ? `第 ${vidIndex} 集已加入下载队列` : `第 ${vidIndex} 集已在队列中`);
        if (activeRef.current && navigation === navigationVersion.current && selection === selectionVersion.current && media === mediaVersion.current
          && String(activeSeriesId) === selectedSeriesRef.current && stateRef.current.currentIndex === vidIndex) setWaitingFor(vidIndex);
      } else {
        showToast((res && res.error) || '加入下载失败');
      }
    } catch (error) { showToast(error.message || '加入下载失败，请重试'); }
  };

  const downloadFollowing = async () => {
    if (qualityLoading || !current || followingDownloadRef.current) return;
    followingDownloadRef.current = true;
    setFollowingDownload(true);
    try {
      const result = await window.electronAPI.downloadFollowingEpisodes(activeSeriesId, current.vid_index, downloadQuality);
      showToast(result?.success ? result.count > 0 ? `已将 ${result.count} 集加入下载队列` : '本集及后续可下载集数已完成或已在队列中'
        : result?.error || '提交后续剧集失败');
    } catch (error) { showToast(error.message || '提交后续剧集失败'); }
    finally { followingDownloadRef.current = false; setFollowingDownload(false); }
  };

  const downloadMissing = async (nextCount = null) => {
    if (qualityLoading || downloadingMissingRef.current || (nextCount !== null && !current)) return;
    const targetSeriesId = activeSeriesId;
    const missing = episodes.filter((e) => !e.locked && e.status !== 'completed'
      && (nextCount === null || (e.vid_index > current.vid_index && e.vid_index <= current.vid_index + nextCount)));
    if (!missing.length) {
      showToast(nextCount === null ? '可下载的集数已全部下载' : '所选范围内没有需要下载的集数');
      return;
    }
    downloadingMissingRef.current = true;
    try {
      let ok = 0;
      let firstError = '';
      for (const ep of missing) {
        if (!mountedRef.current || stateRef.current.activeSeriesId !== targetSeriesId) break;
        try {
          const r = await window.electronAPI.downloadSingleEpisode(targetSeriesId, ep.vid_index, downloadQuality);
          if (r?.success) ok++;
          else if (!firstError) firstError = r?.error || '加入下载失败';
        } catch (error) { if (!firstError) firstError = error.message || '加入下载失败'; }
      }
      if (mountedRef.current) {
        showToast(firstError ? `${ok} 集提交成功，${missing.length - ok} 集失败：${firstError}` : `已把 ${ok} 集加入下载队列`);
      }
    } finally {
      downloadingMissingRef.current = false;
    }
  };

  // 一键合并当前这部剧（弹出格式选择）
  const openMergeDialog = () => {
    mergeDialogGenerationRef.current += 1;
    setMergeError('');
    setMergeAsk(true);
  };

  const closeMergeDialog = (force = false) => {
    if (merging && !force) return;
    mergeDialogGenerationRef.current += 1;
    setMergeError('');
    setMergeAsk(false);
  };

  const mergeThisSeries = async (compatible, require1080 = false) => {
    if (mergeRequestRef.current) return;
    mergeRequestRef.current = true;
    const dialogGeneration = mergeDialogGenerationRef.current;
    setMerging(true);
    setMergeError('');
    try {
      const options = require1080 ? { compatible: false, require1080: true } : { compatible };
      const res = await window.electronAPI.mergeSeries(activeSeriesId, '', options);
      if (dialogGeneration !== mergeDialogGenerationRef.current) return;
      if (!res || !res.success) {
        setMergeError((res && res.error) || '合并失败');
        return;
      }
      closeMergeDialog(true);
      const tip = compatible
        ? `开始兼容格式合并 ${res.count} 集（H.264，耗时较长）`
        : require1080
        ? `开始高质量分辨率合并 ${res.count} 集`
        : `开始合并 ${res.count} 集，约 ${(res.totalBytes / 1073741824).toFixed(2)} GB`;
      showToast(`${tip}，可在「下载管理」查看进度`);
      if (res.codecWarning) showToast(res.codecWarning);
    } catch (e) {
      if (dialogGeneration === mergeDialogGenerationRef.current) setMergeError('合并异常: ' + e.message);
    } finally {
      mergeRequestRef.current = false;
      setMerging(false);
    }
  };

  useDialogKeyboard(active && !!(confirmAsk || mergeAsk), () => { setConfirmAsk(null); closeMergeDialog(); }, '.player-confirm');
  useDialogKeyboard(active && infoOpen, () => setInfoOpen(false), '.player-info-card');

  useEffect(() => {
    if (actionsHidden || !active || !portrait) {
      setEpisodesOpen(false);
    }
    if (actionsHidden || !active) setPickerOpen(false);
  }, [actionsHidden, active, portrait]);

  useEffect(() => {
    window.electronAPI.setEpisodePanelOpen?.(active && portrait && episodesOpen && !loading).catch(() => {
      setEpisodesOpen(false);
      showToast('选集无法展开，请重试');
    });
  }, [active, portrait, episodesOpen, loading, showToast]);
  useEffect(() => () => { window.electronAPI.setEpisodePanelOpen?.(false).catch(() => {}); }, []);
  // 必须放在任何提前 return 之前：否则 loading 由 true→false 时会多渲染一个 hook
  useEffect(() => { if (floatingPlayer.floating) setProgramOpen(false); }, [floatingPlayer.floating]);

  // ===== 渲染 =====
  if (loading) {
    return <div className="player-container"><div className="player-empty">{t("加载中…")}</div></div>;
  }

  if (!detail && detailError) {
    return (
      <div className="player-container">
        <div className="player-empty" role="alert">
          <p>{t("加载剧集失败：")}{t(detailError)}</p>
          <button className="btn btn-primary" onClick={() => switchSeries(activeSeriesId,
            String(target?.seriesId) === activeSeriesId ? target.vidIndex : 0,
            String(target?.seriesId) === activeSeriesId && !!target.resume)}>
            <RefreshCw size={16} />{t(" 重试加载")}</button>
        </div>
      </div>
    );
  }

  if (!seriesList.length) {
    return (
      <div className="player-container">
        <div className="player-header">
          <div className="player-title"><Play size={22} /><h2>{t("我的剧库")}</h2></div>
        </div>
        <div className="player-empty">
          <Film size={40} />
          <p>{t("还没有可播放的短剧")}</p>
          <p className="player-empty-sub">{t("先发现或搜索一部短剧，在这里选择集数、观看和管理。")}</p>
          <div className="player-empty-actions">
            {onNavigate && (
              <button className="btn btn-primary" onClick={() => onNavigate('browse')}>{t("发现短剧")}</button>
            )}
            {onNavigate && (
              <button className="btn btn-outline" onClick={() => onNavigate('download')}>{t("搜索剧集")}</button>
            )}
          </div>

        </div>
      </div>
    );
  }

  const openTheater = tab => {
    const nextTab = tab === 'episodes' ? 'comments' : tab;
    setTheaterTab(nextTab);
    setEpisodesRailOpen(true);
    setCommentsOpen(nextTab === 'comments');
  };
  const openProgram = () => {
    setProgramOpen(true);
    if (!seriesSeasons.length) reloadSeasons();
  };
  const closeTheater = () => { setEpisodesRailOpen(false); setCommentsOpen(false); };
  const toggleTheater = tab => {
    if (episodesRailOpen && theaterTab === tab) closeTheater();
    else openTheater(tab);
  };

  return (
    <div className={`player-container ${episodesOpen ? '' : 'episodes-collapsed'} ${episodesRailOpen ? '' : 'episodes-rail-collapsed'}`}>
      <h1 className="ui-sr-only">
        {t('{0} · 第 {1} 集', [detail?.series_title || t('红果短剧'), currentIndex])}
      </h1>
      {/* 极简单行影院顶条：剧名 + 切换剧集 + 毛玻璃播放设置浮层 + 下载直达 */}

      {pickerOpen && !actionsHidden && (
        <SeriesPicker
          seriesList={seriesList}
          activeSeriesId={activeSeriesId}
          pickerQuery={pickerQuery}
          setPickerQuery={setPickerQuery}
          downloadedMap={downloadedMap}
          storageMap={storageMap}
          storageTotal={storageTotal}
          cacheInfo={cacheInfo}
          compatCache={compatCache}
          current={current}
          onlineUrl={onlineUrl}
          compatMap={compatMap}
          currentIndex={currentIndex}
          selectedSeriesRef={selectedSeriesRef}
          fmtSize={fmtSize}
          onClose={() => setPickerOpen(false)}
          onSwitchSeries={switchSeries}
          onConfirmAsk={setConfirmAsk}
          onStopPlayback={stopPlayback}
          onDeleteDownloadedFiles={deleteDownloadedFiles}
          onRemoveSeries={removeSeries}
          onClearCache={clearCache}
          onClearCompatCache={clearCompatCache}
        />
      )}

      {detail && detailError && (
        <div className="alert alert-error player-detail-error" role="alert">
          <span>{t("更新分集状态失败，当前显示上次结果：")}{t(detailError)}</span>
          <button className="btn btn-outline btn-sm" onClick={() => switchSeries(activeSeriesId, Math.max(1, currentIndex || 1), false, true)}>{t("重试")}</button>
        </div>
      )}

      <div className="player-viewing-layout">
      {/* 播放区 */}
      <div className="player-floating-slot" ref={floatingPlayer.attachSlot}>
        {floatingPlayer.floating && <div className="player-floating-placeholder" role="status">
          <p>{t("正在悬浮窗播放《")}{detail?.series_title}》</p>
          <button className="btn btn-outline" onClick={floatingPlayer.toggle}>{t("返回主窗口")}</button>
        </div>}
      </div>
      {lightsOffActive && createPortal(
        <div className="player-lights-backdrop" onClick={() => setLightsDimmed(false)} aria-hidden="true" />,
        document.body,
      )}
      {createPortal(
      <div className={`player-stage bg-[var(--cinema-stage-bg)] ${windowFill ? 'player-window-fill' : ''} ${actionsHidden ? 'is-clean-mode' : ''} ${videoAspect >= 1.2 ? 'is-landscape-video' : ''} ${lightsOffActive ? 'player-lights-stage' : ''}`} data-picture-mode={pictureMode} ref={stageRef}
        onWheel={handleStageWheel}
        onPointerEnter={() => prefetchEpisode(current, { hover: true })}
        onDoubleClick={(event) => {
          if (event.target.closest('.player-controls, button, input, select, textarea, a, [role="dialog"]')) return;
          clearTimeout(videoClickTimer.current);
          if (canPlay) return toggleFullscreen();
        }}>
      <div className="pointer-events-none absolute inset-0" style={{ background: 'var(--cinema-ambient)' }} aria-hidden="true" />
      {detail?.cover && videoAspect > 0 && videoAspect < 1.15 && (
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.12] blur-2xl scale-105 saturate-50 bg-center bg-cover transition-opacity duration-500"
          style={{ backgroundImage: `url("${detail.cover}")` }}
          aria-hidden="true"
        />
      )}
      {!(actionsHidden || (mobile && controlsHidden)) && (
      <header className="player-cinema-top studio-drag-region">
        <div className="player-cinema-left">
          <button type="button" className="player-cinema-back studio-no-drag"
            aria-label={t(backLabel)} title={t(backLabel)} onClick={() => onNavigate?.(backTo || 'browse')}>
            <Msi className="material-symbols-outlined" aria-hidden="true">arrow_back</Msi>
            <span>{t('返回')}</span>
          </button>
          {!mobile && !floatingPlayer.floating && (
            <button type="button" className="player-cinema-mini studio-no-drag"
              aria-label={t('收起小窗')} title={t('收起为迷你播放器继续观看')}
              onClick={async () => {
                const owner = stageRef.current?.ownerDocument || document;
                if (owner.fullscreenElement) await owner.exitFullscreen();
                floatingPlayer.toggle();
              }}>
              <Msi className="material-symbols-outlined" aria-hidden="true">picture_in_picture_alt</Msi>
              <span>{t('小窗')}</span>
            </button>
          )}
        </div>
        <button type="button" className="player-cinema-crumb studio-no-drag"
          title={t('查看剧集详情')}
          onClick={() => activeSeriesId && onNavigate?.('detail', { seriesId: activeSeriesId, detail })}>
          <strong>{detail?.series_title || t('正在播放')}</strong>
          <span className="player-cinema-sep-dot" aria-hidden="true" />
          <span className="player-cinema-ep">{t('第 {0} 集', [String(currentIndex).padStart(2, '0')])}</span>
        </button>
        <div className="player-cinema-actions studio-no-drag">
            <details className="player-settings-menu" onPointerDown={e => e.stopPropagation()} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
              <summary className="player-cinema-icon" aria-label={t("播放设置")} title={t("播放设置")}>
                <Msi className="material-symbols-outlined" style={{ fontSize: 18 }} aria-hidden="true">tune</Msi>
              </summary>
              <div className="player-settings-popover">
                <div className="ps-section">
                  <label className="ps-label" htmlFor="player-online-quality">{t("在线播放清晰度")}</label>
                  <select id="player-online-quality" className="input-field ps-select" aria-label={t("在线播放清晰度")} value={onlineQuality}
                    disabled={!supportsOnlineQuality} title={t("自动优先1080P；老电脑优先H.264片源，必要时提前转码；手动指定画质保持固定。")}
                    onChange={event => changeOnlineQuality(event.target.value)}>
                    <option value="auto">{t(supportsOnlineQuality ? '自动（1080P优先）' : '由片源决定')}</option>
                    <option value="compat">{t('老电脑（H.264优先）')}</option>
                    <option value="720p">720P</option>
                    <option value="1080p">1080P</option>
                  </select>
                </div>

                <div className="ps-section">
                  <label className="ps-label" htmlFor="player-decoder-select">{t("解码方式")}</label>
                  <select id="player-decoder-select" className="input-field ps-select" aria-label={t("解码方式")} value={fastConversion ? 'hardware' : softwareDecode ? 'software' : 'auto'}
                    aria-describedby="player-decoder-help" disabled={qualityLoading || playbackSettingSaving}
                    title={t("软件解码使用CPU直接播放H.264/H.265，无需等待整集转码；流畅度取决于CPU性能。")}
                    onChange={event => changeDecoder(event.target.value)}>
                    <option value="auto">{t("自动（系统解码）")}</option>
                    <option value="software">{t("软件解码（CPU）")}</option>
                    <option value="hardware">{t("高性能显卡快速解码（老电脑请勿使用）")}</option>
                  </select>
                  <p id="player-decoder-help" className="ps-hint">{t("优先使用显卡加速格式转换，ByteVC2仍由CPU解码；不支持时提示并回退。")}</p>
                </div>

                <div className="ps-toggles">
                  <button type="button" aria-pressed={autoNext} className={`ps-toggle-row ${autoNext ? 'is-on' : ''}`}
                    onClick={() => setAutoNext(!autoNext)}
                    title={t(`播完自动播放下一集（${formatShortcut(shortcuts.autoNext, t)}）`)}>
                    <Layers size={14} /><span className="ps-toggle-title">{t("自动连播")}</span>
                    <span className="ps-switch">{t(autoNext ? '开' : '关')}</span>
                  </button>

                  <button type="button" aria-pressed={skipOutroSec > 0} className={`ps-toggle-row ${skipOutroSec > 0 ? 'is-on' : ''}`}
                    onClick={cycleSkipOutro}
                    title={t("开启连播时，在每集最后几秒自动跳过片尾预告切入下一集")}>
                    <Zap size={14} /><span className="ps-toggle-title">{t("自动跳片尾")}</span>
                    <span className="ps-switch">{t(skipOutroSec > 0 ? `${skipOutroSec}秒` : '关')}</span>
                  </button>

                  <button type="button" aria-pressed={cacheNext} className={`ps-toggle-row ${cacheNext ? 'is-on' : ''}`}
                    disabled={qualityLoading || playbackSettingSaving}
                    onClick={() => savePlaybackSetting('cache_next_episode', !cacheNext, setCacheNext)}
                    title={t("进入播放页会预加载当前集；播放时最多预缓存后续两集，减少切集等待；会使用网络流量")}>
                    <Download size={14} /><span className="ps-toggle-title">{t("预缓存后续 2 集")}</span>
                    <span className="ps-switch">{t(cacheNext ? '开' : '关')}</span>
                  </button>

                  <button type="button" aria-pressed={autoCompat} className={`ps-toggle-row ${autoCompat ? 'is-on' : ''}`}
                    disabled={qualityLoading || playbackSettingSaving}
                    onClick={() => savePlaybackSetting('compat_mode', !autoCompat, setAutoCompat)}
                    title={t("无法解码时自动转码为 H.264 播放")}>
                    <Zap size={14} /><span className="ps-toggle-title">{t("兼容模式")}</span>
                    <span className="ps-switch">{t(autoCompat ? '开' : '关')}</span>
                  </button>

                  <button type="button" aria-pressed={extSubtitle.enabled} className={`ps-toggle-row ${extSubtitle.enabled ? 'is-on' : ''}`}
                    onClick={extSubtitle.toggle}
                    onContextMenu={(e) => { e.preventDefault(); extSubtitle.openPicker(); }}
                    title={t(extSubtitle.hasSubtitle ? '点击切换显示，右键重新选择字幕文件' : '加载本地 SRT / VTT 字幕文件')}>
                    <Film size={14} /><span className="ps-toggle-title">{t("外挂字幕")}</span>
                    <span className="ps-switch">{t(extSubtitle.hasSubtitle ? (extSubtitle.enabled ? '开' : '关') : '选择')}</span>
                  </button>
                </div>
              </div>
            </details>
            {!mobile && (
              <>
                <span className="player-cinema-divider" aria-hidden="true" />
                <StudioWindowControls />
              </>
            )}
        </div>
      </header>
      )}


      {infoOpen && (
        <div className="player-info-backdrop" onClick={() => setInfoOpen(false)}>
          <section className="player-info-card" role="dialog" aria-modal="true" aria-labelledby="player-info-title" tabIndex={-1}
            onClick={event => event.stopPropagation()}>
            <header className="player-info-head">
              <h3 id="player-info-title">{detail?.series_title || ''}</h3>
              <button type="button" className="icon-btn" aria-label={t("关闭简介")} title={t("关闭简介")} onClick={() => setInfoOpen(false)}>
                <X size={16} />
              </button>
            </header>
            <p className="player-info-meta">{t('第 {0} / {1} 集 · 可播放 {2} 集', [currentIndex, episodes.length || 0, playableCount])}</p>
            {infoLoading
              ? <p className="player-info-text">{t("正在读取简介…")}</p>
              : infoDetail?.description
              ? <p className="player-info-text">{infoDetail.description}</p>
              : <p className="player-info-text">{t("当前来源未提供简介。")}</p>}
            {(infoDetail?.rating != null || infoDetail?.favorite_count != null || infoDetail?.like_count != null) && (
              <div className="player-info-stats">
                {infoDetail.rating != null && <span>{t('评分 {0}', [infoDetail.rating])}</span>}
                {infoDetail.like_count != null && <span>{t('{0} 人喜欢', [infoDetail.like_count])}</span>}
                {infoDetail.favorite_count != null && <span>{t('{0} 人收藏', [infoDetail.favorite_count])}</span>}
              </div>
            )}
            {current?.title && <p className="player-info-sub">{t('本集：{0}', [current.title])}</p>}
          </section>
        </div>
      )}



          {rateNotice !== null && <div className="player-rate-notice" role="status" aria-live="polite">{t(rateNotice)}×</div>}
          <VideoElement
            {...(softwareDecode ? { videoRef, onBeforeDestroy: () => persistPosition(true) } : { ref: videoRef })}
            crossOrigin="anonymous"
            preload="auto"
            src={videoSrc || undefined}
            className="player-video"
            aria-busy={!canPlay || mediaBuffering}
            tabIndex={0}
            aria-label={t(mobile ? '视频画面，轻触显示控件，长按临时2倍速，双击全屏' : `视频画面，${formatShortcut(shortcuts.play, t)}播放或暂停`)}
            onClick={(event) => {
              if (mobile) return;
              const video = videoRef.current;
              if (!canPlay || !video || event.detail > 1) return;
              video.focus({ preventScroll: true });
              clearTimeout(videoClickTimer.current);
              videoClickTimer.current = setTimeout(() => {
                if (video.paused) video.play().catch(() => showToast('暂时无法播放，请重试本集'));
                else video.pause();
              }, 300);
            }}
            onLoadedMetadata={handleMetadata}
            onTimeUpdate={(event) => {
              prepareNextEpisode(event);
              captureAmbientFrame();
              const v = event.currentTarget;
              const epKey = `${activeSeriesId}:${currentIndex}`;
              if (autoNext && skipOutroSec > 0 && activeRef.current && canPlay && !v.paused
                && Number.isFinite(v.duration) && v.duration > skipOutroSec + 10
                && v.currentTime >= v.duration - skipOutroSec
                && skipOutroTriggeredRef.current !== epKey
                && playbackVersion === mediaVersion.current
                && (!videoRef.current || loadedMediaRef.current?.version === mediaVersion.current)) {
                skipOutroTriggeredRef.current = epKey;
                handleEnded();
              }
            }}
            onPlay={(event) => {
              const media = loadedMediaRef.current;
              if (bossHiddenRef.current || !activeRef.current || !canPlay || playbackVersion !== mediaVersion.current || !media || media.version !== mediaVersion.current || media.element !== event.currentTarget) {
                event.currentTarget.pause();
                return;
              }
              void window.electronAPI?.setKeepAwake?.(true).catch(() => {});
            }}
            onPause={() => { void window.electronAPI?.setKeepAwake?.(false).catch(() => {}); }}
            onRateChange={(event) => {
              const v = event.currentTarget;
              if (!canPlay || v !== videoRef.current || v.readyState === 0 || loadedMediaRef.current?.version !== mediaVersion.current) return;
              if (v.currentSrc && v.currentSrc !== videoSrc) return;
              if (v.playbackRate !== playbackRateRef.current) changePlaybackRate(v.playbackRate);
            }}
            onVolumeChange={(event) => {
              const v = event.currentTarget;
              if (v !== videoRef.current || !Number.isFinite(v.volume) || v.volume < 0 || v.volume > 1) return;
              if (v.volume === volumeRef.current && v.muted === mutedRef.current) return;
              volumeRef.current = v.volume;
              mutedRef.current = v.muted;
              savePlaybackPreferences();
            }}
            onEnded={() => { if (activeRef.current && canPlay && playbackVersion === mediaVersion.current && (!videoRef.current || loadedMediaRef.current?.version === mediaVersion.current)) handleEnded(); }}
            onPause={() => persistPosition(true)}
            onPlaying={(event) => { clearMediaBuffering(); handlePlaying(event); prepareNextEpisode(event); captureAmbientFrame(); }}
            onCanPlay={() => clearMediaBuffering()}
            onWaiting={() => { if (canPlay && playbackVersion === mediaVersion.current) scheduleMediaBuffering(); }}
            onCanPlay={() => { if (canPlay && playbackVersion === mediaVersion.current) setMediaBuffering(false); }}
            onError={(event) => {
              if (!canPlay || compatRequestRef.current || playbackVersion !== mediaVersion.current) return;
              if (videoRef.current && event.currentTarget !== videoRef.current) return;
              if (event.currentTarget.currentSrc && event.currentTarget.currentSrc !== videoSrc) return;
              retryAutoplayRef.current = !event.currentTarget.paused;
              const errorCode = event.currentTarget.error?.code;
              // Chromium also reports an unavailable HTTP stream as unsupported source (4).
              const unavailableOnline = errorCode === 4 && videoSrc === onlineUrl;
              if (unavailableOnline && reconnectOnce()) return;
              const failedDecode = [3, 4].includes(errorCode);
              if (isOnlinePlaying && failedDecode && onlineQuality === 'auto' && !autoCompat && reconnectOnce()) return;
              if (!failedDecode && errorCode === 2 && reconnectOnce()) return;
              if (isOnlinePlaying && (errorCode === 2 || unavailableOnline)) {
                recoverOnlineFailure(current, '在线播放失败，正在尝试本地文件或下载');
                return;
              }
              if (!failedDecode) {
                const seekTo = currentPosition(); resetPlayback(); pendingSeekRef.current = seekTo;
                setPlaybackError('视频加载失败，请重试本集或检查网络');
              }
              setMediaBuffering(false);
              setDecodeFailed(failedDecode);
              showToast(failedDecode ? '片源暂时无法播放，请先重新连接片源' : '视频加载失败，请重试本集或检查网络');
              if (failedDecode && !unavailableOnline) tryAutoCompat(currentIndex);
            }}
          />
        {(ambientFrame || bufferingPoster) && (
          <div className="player-ambient" style={{ backgroundImage: `url("${ambientFrame || bufferingPoster}")` }} aria-hidden="true" />
        )}
        <div className="player-side-scrim" aria-hidden="true" />
        <div className="player-video-frame" aria-hidden="true" />
        <canvas ref={transitionFrameRef} className="player-transition-frame" aria-hidden="true"
          style={{ visibility: holdingFrame ? 'visible' : 'hidden' }} />
        <VideoEnhancement videoRef={videoRef} source={mediaSource} available={visualActive} enhancement={enhancement} />
        <PlayerStatsOverlay
          open={statsOpen}
          onClose={() => setStatsOpen(false)}
          videoRef={videoRef}
          stats={isOnlinePlaying ? { ...streamMeta, software: softwareDecode } : { sourceProvider: 'local', cached: true, codec: 'H.264', software: softwareDecode }}
          fps={liveFps}
          loudness={loudness}
        />
        {danmakuSource === 'official'
          ? <OfficialDanmaku videoRef={videoRef} source={mediaSource} available={visualActive} danmaku={danmaku} />
          : <CommentDanmaku videoRef={videoRef} source={mediaSource} available={visualActive} danmaku={danmaku} />}
        <SubtitleOverlay cues={extSubtitle.cues} videoRef={videoRef} bottomOffset={104} />
        <input
          ref={extSubtitle.inputRef}
          type="file"
          accept=".srt,.vtt"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const res = await extSubtitle.loadFile(file);
            showToast(res.ok ? `已加载字幕：${res.name}` : (res.error || '加载字幕失败'));
          }}
        />
      <PlayerControls floating={floatingPlayer.floating || nativePictureInPicture} onToggleFloating={async () => {
          if (document.querySelector('.stealth-mode')) throw new Error('请先退出小窗模式');
          changeWindowFill(false);
          const video = videoRef.current;
          if (window.electronAPI.enterNativePictureInPicture) {
            const result = await window.electronAPI.enterNativePictureInPicture(video?.videoWidth,video?.videoHeight);
            if (!result?.success) throw new Error(result?.error || '画中画开启失败');
            return;
          }
          if (floatingPlayer.floating) { floatingPlayer.toggle(); return; }
          if (document.pictureInPictureElement === video) { await document.exitPictureInPicture(); return; }
          const settings = await window.electronAPI.getSettings();
          if (settings?.picture_in_picture_mode === 'native') {
            if (!document.pictureInPictureEnabled || !video?.requestPictureInPicture) throw new Error('当前系统不支持原生画中画');
            await video.requestPictureInPicture();
            return;
          }
          const owner = stageRef.current?.ownerDocument || document;
          if (owner.fullscreenElement) await owner.exitFullscreen();
          floatingPlayer.toggle();
        }} onOpenSettings={onNavigate ? () => onNavigate('settings') : undefined} danmaku={showDanmakuControls ? danmaku : null} enhancement={enhancement} loudness={loudness} statsOpen={statsOpen} onToggleStats={() => setStatsOpen(v => !v)} continuing={autoAdvancing && !playbackError && !decodeFailed} autoContinue={autoNext && !!findNext(currentIndex)} shortcuts={shortcuts} onToggleFullscreen={toggleFullscreen} portrait={portrait} windowFill={windowFill} onWindowFill={changeWindowFill} lightsOff={lightsDimmed} onToggleLightsOff={lightsOffEnabled ? () => setLightsDimmed(v => !v) : undefined} onCaptureScreenshot={!mobile ? captureVideoScreenshot : undefined} videoRef={videoRef} stageRef={stageRef} source={mediaSource} available={canPlay}
          seriesTitle={detail?.series_title} episodes={episodes} currentIndex={currentIndex} onEpisodeChange={goToEpisode}
          episodesOpen={episodesOpen} onOpenEpisodes={mobile ? () => setEpisodesOpen(true) : undefined}
          onOpenInfo={!mobile ? openInfo : undefined}
          cacheNext={cacheNext} autoNext={autoNext} autoDelete={autoDelete} playbackSettingsBusy={qualityLoading || playbackSettingSaving}
          onToggleCacheNext={mobile ? () => savePlaybackSetting('cache_next_episode', !cacheNext, setCacheNext) : undefined}
          onToggleAutoNext={() => setAutoNext(value => !value)}
          onToggleAutoDelete={mobile ? () => autoDelete
            ? savePlaybackSetting('auto_delete_watched', false, setAutoDelete)
            : setConfirmAsk({
              title: '开启看完自动删除',
              message: '看完一集后，将永久删除该集已下载的视频、在线播放缓存和转码缓存。需要时可重新下载。',
              okText: '开启自动删除', danger: true,
              onOk: () => savePlaybackSetting('auto_delete_watched', true, setAutoDelete),
            }) : undefined}
          onControlsHiddenChange={setControlsHidden}
          decoderMode={fastConversion ? 'hardware' : softwareDecode ? 'software' : 'auto'} onDecoderChange={changeDecoder} decoderBusy={qualityLoading || playbackSettingSaving}
          onlineQuality={onlineQuality} supportsOnlineQuality={supportsOnlineQuality} onQualityChange={changeOnlineQuality}
          pictureMode={pictureMode} onPictureModeChange={changePictureMode} rate={playbackRate} onRateChange={changePlaybackRate} onError={showToast}
          liked={liked} likeLabel={t(likeText)} onToggleLike={mobile ? toggleLike : undefined}
          favorite={favorite} favoriteLabel={t(favorite ? '已收藏' : '收藏')} onToggleFavorite={mobile ? toggleFavorite : undefined}
          commentsOpen={commentsOpen} commentCount={commentCount} onToggleComments={mobile ? () => toggleTheater('comments') : undefined}
          onOpenProgram={mobile || floatingPlayer.floating ? undefined : openProgram} programOpen={programOpen} programButtonRef={programButtonRef} />
        {!mobile && !floatingPlayer.floating && <ProgramSheet
          open={programOpen}
          onClose={() => setProgramOpen(false)}
          seriesTitle={detail?.series_title || t('正在播放')}
          seasonLabel={seasonLabel}
          episodes={episodes}
          currentIndex={currentIndex}
          onSelect={(index) => { setProgramOpen(false); goToEpisode(index); }}
          autoNext={autoNext}
          onToggleAutoNext={() => setAutoNext(value => !value)}
          skipOutroSec={skipOutroSec}
          onCycleSkipOutro={cycleSkipOutro}
          seasons={fullSeasons}
          activeSeriesId={activeSeriesId}
          onSwitchSeason={(seriesId) => { setProgramOpen(false); switchSeries(seriesId, 1, false, true); }}
          onUpcomingSeason={(season) => showToast(t('{0} 即将上线', [season.seasonBadge || season.series_title || '下一季']))}
          onPrefetch={(episode) => prefetchEpisode(episode, { hover: true })}
          returnFocusRef={programButtonRef}
        />}
        {!mobile && !floatingPlayer.floating && !episodesOpen && !commentsOpen && (
          <aside aria-label={t('剧集互动')} className={`player-cinema-social${controlsHidden ? ' is-hidden' : ''}`}>
            <button type="button" className={`player-cinema-social-item${liked ? ' is-active' : ''}`} aria-pressed={liked}
              aria-label={t('点赞')} title={t(liked ? '取消点赞' : '点赞')} onClick={toggleLike}>
              <Msi className="material-symbols-outlined" style={{ fontVariationSettings: liked ? "'FILL' 1" : undefined }} aria-hidden="true">favorite</Msi>
              <b>{t(likeText)}</b>
            </button>

            <button type="button" className={`player-cinema-social-item${commentsOpen ? ' is-active' : ''}`} aria-pressed={commentsOpen}
              aria-label={t('评论')} title={t('评论')} onClick={() => toggleTheater('comments')}>
              <Msi className="material-symbols-outlined" aria-hidden="true">comment</Msi>
              <b>{commentCount > 0 ? (commentCount >= 10000 ? `${(commentCount / 10000).toFixed(1).replace(/\.0$/, '')}万` : commentCount) : t('评论')}</b>
            </button>

            <button type="button" className={`player-cinema-social-item${favorite ? ' is-active' : ''}`} aria-pressed={favorite}
              aria-label={t('收藏')} title={t(favorite ? '取消收藏' : '收藏')} onClick={toggleFavorite}>
              <Msi className="material-symbols-outlined" style={{ fontVariationSettings: favorite ? "'FILL' 1" : undefined }} aria-hidden="true">bookmark</Msi>
              <b>{t(favorite ? '已收藏' : '收藏')}</b>
            </button>

            <div className="player-cinema-social-step">
              <button type="button" className="player-cinema-social-arrow" aria-label={t('上一集')} title={t('上一集')}
                disabled={currentIndex <= 1}
                onClick={() => goToEpisode(Math.max(1, currentIndex - 1))}>
                <Msi className="material-symbols-outlined" aria-hidden="true">keyboard_arrow_up</Msi>
              </button>
              <button type="button" className="player-cinema-social-arrow" aria-label={t('下一集')} title={t('下一集')}
                disabled={!episodes.length || currentIndex >= episodes.length}
                onClick={() => goToEpisode(Math.min(episodes.length, currentIndex + 1))}>
                <Msi className="material-symbols-outlined" aria-hidden="true">keyboard_arrow_down</Msi>
              </button>
            </div>
          </aside>
        )}
        {!canPlay && (
          <div className={`player-placeholder${holdingFrame && !playbackError ? ' player-placeholder-over-frame' : ''}${bufferingPoster ? ' player-placeholder-has-poster' : ''}`} style={{ position: 'absolute', inset: 0, zIndex: 3 }}>
            {t(playbackError ? (
              <><Film size={34} /><p role="alert">{t(playbackError)}</p><div className="player-placeholder-actions">
                <button className="btn btn-primary" onClick={retryUserPlayback}>{t(current?.status === 'completed' ? '重试本集' : '重试本集（在线播放）')}</button>
                {!mobile && String(detail?.series_id) === String(activeSeriesId) && !fallbackRef.current?.submitting && canChooseLocal(current, String(activeSeriesId)) && <button className="btn btn-outline" onClick={chooseLocalPlayback}>{t("播放已有本地文件")}</button>}
                {current?.vid && <button className="btn btn-outline" onClick={() => startOnlinePlay(currentIndex, undefined, true)}>{t("重新连接片源")}</button>}
                {!mobile && current?.vid && !current.locked && (decodeFailed || current?.status === 'completed') && !fallbackRef.current?.submitting && <button className="btn btn-outline" onClick={() => startCompatPlay(currentIndex, true, true)}>{t("转码后播放")}</button>}
              </div></>
            ) : onlineProgress && onlineProgress.vid && (!current || current.vid === onlineProgress.vid) ? (
              <div className="player-loader">
                <div className="player-loader-orbit" aria-hidden="true">
                  <span className="player-loader-glow" />
                  <span className="player-loader-ring" />
                  <Play size={18} className="player-loader-glyph" />
                </div>
                <p className="player-loader-title" role="status" aria-live="polite">{t(loadingTitle)}</p>
                {loadingMeter && (
                  <div className="player-loader-meter" aria-hidden="true">
                    <span className="player-loader-meter-fill" style={{ transform: `scaleX(${Math.max(0.02, loadingPercent / 100)})` }} />
                  </div>
                )}
                <span className="player-loader-meta">{t(loadingMeta)}</span>
                {['downloading', 'decrypting', 'transcoding'].includes(onlineProgress?.phase) && (
                  <span className="player-loader-hint">{t('首次播放需准备片源，之后会自动预加载')}</span>
                )}
                <button type="button" className="player-loader-cancel" onClick={() => stopPlayback()}>{t("取消播放")}</button>
              </div>
            ) : mobile && localFileUrl && !localUrl ? (
              <><RefreshCw size={30} className="spin" /><p>{t("正在读取本机视频…")}</p></>
            ) : waitingFor != null ? (
              <>
                <RefreshCw size={30} className="spin" />
                <p>{t("第 {0} 集正在下载，完成后自动播放…", [waitingFor])}</p>
                {t((() => {
                  const ep = episodes.find((e) => e.vid_index === waitingFor);
                  return ep && ep.status === 'downloading' ? (
                    <div className="player-wait-bar">
                      <div className="player-wait-fill" style={{ width: `${ep.progress || 0}%` }} />
                    </div>
                  ) : null;
                })())}
                <span className="player-placeholder-sub">{t("下载完成后继续本集；取消等待不会停止下载")}</span>
                <button className="btn btn-outline" onClick={() => stopPlayback('已取消等待，下载会继续；可在下载管理查看')}>{t("取消等待")}</button>
              </>
            ) : current?.locked || (episodes.length > 0 && episodes.every((ep) => ep.locked)) ? (
              <><Film size={34} /><p>{t("需在来源平台解锁后观看")}</p><span className="player-placeholder-sub">{t("本应用不提供解锁")}</span></>
            ) : !playbackRequested && current ? (
              <><Film size={34} /><p>{t("第 {0} 集 · 等待播放", [current.vid_index])}</p>
                <button className="btn btn-primary" onPointerEnter={() => prefetchEpisode(current, { hover: true })}
                  onFocus={() => prefetchEpisode(current, { hover: true })}
                  onClick={() => goToEpisode(current.vid_index, pendingSeekRef.current)}>
                  <Play size={15} />{t("播放本集")}</button>
                <span className="player-placeholder-sub">{t("点击后继续观看，也可选择其他集数")}</span>
              </>
            ) : current ? (
              <>
                <Film size={34} />
                <p>{t("第 {0} 集 · 准备播放", [current.vid_index])}</p>
                <div className="player-placeholder-actions">
                  <button className="btn btn-primary" onPointerEnter={() => prefetchEpisode(current, { hover: true })}
                    onFocus={() => prefetchEpisode(current, { hover: true })}
                    onClick={() => startOnlinePlay(current.vid_index)}>
                    <Play size={15} />{t("立即播放")}</button>
                </div>
              </>
            ) : (
              <>
                <Film size={34} />
                <p>{t("请选择一集开始播放")}</p>
              </>
            ))}
          </div>
        )}

        {canPlay && holdingFrame && frameWaiting && !mediaBuffering && !compatProgress && !decodeFailed && (
          <div className="compat-overlay" role="status">
            <Film size={26} />
            <p>{t(softwareDecode && videoRef.current?.paused ? '已暂停，继续播放后显示新画面' : '正在等待新画面…')}</p>
            <div className="player-placeholder-actions">
              {softwareDecode && videoRef.current?.paused && <button className="btn btn-primary"
                onClick={() => videoRef.current?.play().catch(() => showToast('暂时无法播放，请重试本集'))}>{t("继续播放")}</button>}
              <button className="btn btn-outline" onClick={() => retryPlayback(!videoRef.current?.paused)}>{t("重新加载本集")}</button>
              <button className="btn btn-outline" onClick={() => stopPlayback()}>{t("取消播放")}</button>
            </div>
          </div>
        )}

        {canPlay && mediaBuffering && !compatProgress && (
          <div className="compat-overlay" role="status">
            <RefreshCw size={26} className="spin" /><p>{t("正在加载视频…")}</p>
            <button className="btn btn-outline" onClick={() => stopPlayback()}>{t("取消播放")}</button>
          </div>
        )}

        {/* 兼容模式浮层：解码失败提示 / 转码进度 */}
        {compatProgress && compatProgress.vidIndex === currentIndex && (
          <div className="compat-overlay">
            <RefreshCw size={26} className="spin" />
            <p>{t("正在转码为兼容格式（H.264）…")}</p>
            <div className="player-wait-bar">
              <div className="player-wait-fill" style={{ width: `${compatProgress.percent || 0}%` }} />
            </div>
            <span className="compat-overlay-sub">
              {compatProgress.percent || 0}{t("% · 正在处理当前视频，完成后切换到兼容片源")}</span>
            <button className="btn btn-outline" onClick={() => stopPlayback('转码已取消，可重试本集继续观看')}>{t("取消转码")}</button>
          </div>
        )}

        {!compatProgress && decodeFailed && canPlay && (
          <div className="compat-overlay">
            <Film size={30} />
            <p>{t("当前片源暂时无法播放")}</p>
            <span className="compat-overlay-sub" role={compatError ? 'alert' : undefined}>
              {t(compatError || (mobile ? '请重新连接片源，或在播放设置中更换画质。安卓兼容转码尚未接入。' : '请先重新连接片源；若仍有画面或格式问题，可尝试转码为 H.264 兼容格式。'))}
            </span>
            <div className="player-placeholder-actions">
              <button className="btn btn-primary" onClick={retryUserPlayback}>{t("重试本集")}</button>
              <button className="btn btn-outline" onClick={() => startOnlinePlay(currentIndex, undefined, true)}>{t("重新连接片源")}</button>
              {!mobile && <button className="btn btn-outline" onClick={() => startCompatPlay(currentIndex, true, true)}>
                <Zap size={15} />{t("重新转码后播放")}</button>}
              <button className="btn btn-outline" onClick={() => onNavigate?.('settings')}>{t("播放设置")}</button>
            </div>
          </div>
        )}
      </div>, floatingPlayer.host)}

      {mobile && episodesOpen && <button className="mobile-episode-scrim" aria-label={t("关闭选集")} onClick={() => setEpisodesOpen(false)} />}
      {mobile && commentsOpen && (
        <div className="player-comments-host">
          <FeedComments
            docked
            open={commentsOpen}
            initialTab="episode"
            onClose={closeTheater}
            seriesId={activeSeriesId}
            videoId={current?.vid}
            episodeIndex={currentIndex}
            title={detail?.series_title || ''}
            duration={videoRef.current?.duration || 0}
            currentTime={videoRef.current?.currentTime || 0}
            danmaku={danmaku}
            onSeek={(sec) => commitSeekTarget(sec, { immediate: false })}
            onNotice={showToast}
            onCounts={(counts) => setCommentCount(counts.episode || 0)}
          />
        </div>
      )}
      {mobile && (
      <section className="player-episode-panel" id="player-episode-panel" aria-label={t("选集")} role={mobile && episodesOpen ? 'dialog' : undefined} aria-modal={mobile && episodesOpen ? true : undefined}
        onPointerEnter={() => prefetchEpisode(current, { hover: true })}>
      {mobile ? (
        <div className="mobile-episode-head"><h3>{t("选集")}</h3><button className="btn btn-outline btn-sm" onClick={() => setEpisodesOpen(false)}>{t("关闭")}</button></div>
      ) : (
        <div className="episode-panel-head">
          <div className="episode-panel-title">
            <h3>{t("选集")}</h3>
            <span>{t(`${currentIndex} / ${episodes.length || 0}`)}</span>
          </div>
          <div className="episode-panel-head-actions">
            <div className="episode-view-toggle" role="group" aria-label={t('选集视图')}>
              <button
                type="button"
                className={epViewMode === 'list' ? 'active' : ''}
                onClick={() => setEpViewMode('list')}
              >
                {t('列表')}
              </button>
              <button
                type="button"
                className={epViewMode === 'grid' ? 'active' : ''}
                onClick={() => setEpViewMode('grid')}
              >
                {t('网格')}
              </button>
            </div>
            <button
              type="button"
              aria-pressed={autoNext}
              className={`episode-autonext-pill ${autoNext ? 'is-on' : ''}`}
              onClick={() => setAutoNext(!autoNext)}
              title={t(`播完自动播放下一集（${formatShortcut(shortcuts.autoNext, t)}）`)}
            >
              {t(autoNext ? '连播开' : '连播关')}
            </button>
            {!portrait && (
              <button type="button" className="icon-btn episode-panel-close" aria-label={t("收起选集")} title={t("收起选集")}
                onClick={() => setEpisodesRailOpen(false)}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      {/* 播放中的集信息 */}
      {current && (
        <div className="player-now">
          <span className="player-now-title">
            {t("第 {0} 集", [current.vid_index])}</span>
          {current.title && <span className="player-now-sub">{current.title}</span>}
          <span className={`player-now-status status-${current.status}`}>
            {t(current.locked ? '锁定' : current.status === 'completed' ? '本地' : current.status === 'downloading' ? `${current.progress || 0}%` : current.status === 'pending' ? '排队中' : '在线')}
          </span>
        </div>
      )}

      {detail?.web_accessible_episodes != null && detail.web_accessible_episodes < detail.total && (
        <p className="player-tips">{t("网页标记前 {0} 集可访问；仅有预览或无完整片源时，自动尝试 App 片源。", [detail.web_accessible_episodes])}</p>
      )}

      {episodes.some((ep) => ep.locked) && <p className="player-tips">{t("锁定集需在来源平台解锁，本应用不提供解锁；连播会跳过锁定集。")}</p>}

      {/* 分集列表 */}
      <div className={`player-episodes ${!mobile && epViewMode === 'list' ? 'is-list-mode' : ''}`}>
        {episodes.map((ep) => {
          const isCurrent = ep.vid_index === currentIndex;
          const isList = !mobile && epViewMode === 'list';
          return (
            <button
              key={ep.vid_index}
              disabled={ep.locked === true}
              aria-label={t(`第 ${ep.vid_index} 集`)}
              aria-pressed={isCurrent}
              className={`${isList ? 'ep-row-item' : 'ep-chip'} ep-${ep.status} ${isCurrent ? 'ep-current' : ''}`}
              onPointerEnter={() => { if (!mobile) prefetchEpisode(ep, { hover: true }); }}
              onFocus={() => { if (!mobile) prefetchEpisode(ep, { hover: true }); }}
              onClick={() => {
                if (mobile) { goToEpisode(ep.vid_index); setEpisodesOpen(false); return; }
                goToEpisode(ep.vid_index);
              }}
              title={
                t(ep.locked ? '需在来源平台解锁' : `点击播放第 ${ep.vid_index} 集`)
              }
            >
              {isList ? (
                <>
                  <span className="ep-row-idx">{String(ep.vid_index).padStart(2, '0')}</span>
                  <span className="ep-row-body">
                    <span className="ep-row-title">{t('第 {0} 集', [ep.vid_index])}{ep.title ? ` · ${ep.title}` : ''}</span>
                    <span className="ep-row-sub">
                      {t(ep.locked ? '需来源平台解锁' : isCurrent ? '正在播放' : '可在线播放')}
                    </span>
                  </span>
                  <span className="ep-row-action" aria-hidden="true">
                    <Play size={11} />
                  </span>
                </>
              ) : (
                <>
                  <span className="ep-num">{t(ep.vid_index)}</span>{ep.locked && <span className="ep-lock-label">{t("锁定")}</span>}
                  {onlineVid === ep.vid && <span className="ep-online-dot" />}
                </>
              )}
            </button>
          );
        })}
      </div>

      {!mobile && (
        <details className="player-shortcuts-tip">
          <summary>{t("快捷键与操作提示")}</summary>
          <p>{t("快捷键：")}{SHORTCUT_ACTIONS.map(action => `${formatShortcut(shortcuts[action.id], t)} ${t(action.label)}`).join(' · ')}{t("。可在设置中更改。")}</p>
          <p>{t("单击任意未锁定分集立即播放；开启连播后自动跳过锁定集。")}</p>
        </details>
      )}
      </section>
      )}
      </div>

      {!mobile && (
        <TheaterDock open={episodesRailOpen} label={t('剧集侧栏')} className="player-cinema-dock">
          <div className="player-cinema-tabs shrink-0">
            <button type="button" onClick={() => openTheater('comments')}
              className={`player-cinema-tab ${theaterTab === 'comments' ? 'is-active' : ''}`}>
              {t('评论')}
              {commentCount > 0 && <span className="player-cinema-tab-count">{commentCount >= 10000 ? `${(commentCount / 10000).toFixed(1).replace(/\.0$/, '')}万` : commentCount}</span>}
            </button>
            {(seriesSeasons.length > 0 || sameIpWorks.length > 0) && (
              <button type="button" onClick={() => openTheater('series')}
                className={`player-cinema-tab ${theaterTab === 'series' ? 'is-active' : ''}`}>
                {t('系列剧')}
              </button>
            )}
            <button type="button" onClick={() => openTheater('info')}
              className={`player-cinema-tab ${theaterTab === 'info' ? 'is-active' : ''}`}>
              {t('简介')}
            </button>
            <button type="button" aria-label={t('收起侧栏')} title={t('收起侧栏')}
              className="player-cinema-dock-close"
              onClick={closeTheater}>
              <Msi className="material-symbols-outlined" aria-hidden="true">chevron_right</Msi>
            </button>
          </div>
          {theaterTab === 'series' ? (
            <div className="flex-1 flex flex-col min-h-0 p-4 gap-4 overflow-y-auto studio-artboard-scroll">
              {seriesSeasons.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-medium text-white/50">{t('同系列季集')}</span>
                  <div className="flex flex-col gap-2">
                    {seriesSeasons.map((season, idx) => {
                      const label = season.seasonBadge || extractSeasonBadge(season.series_title, idx);
                      const isCur = String(season.series_id) === String(activeSeriesId);
                      return (
                        <div key={season.series_id} className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.04] border border-white/[0.06]">
                          {season.cover && (
                            <img src={season.cover} alt="" className="w-11 h-14 rounded-lg object-cover shrink-0 bg-white/[0.05]" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{season.series_title}</div>
                            <div className="text-[11px] text-white/50 mt-0.5">
                              {label}{season.episode_count > 0 ? ` · ${t('全 {0} 集', [season.episode_count])}` : ''}
                            </div>
                          </div>
                          {season.upcoming ? (
                            <span className="px-2.5 py-1 rounded-full bg-white/[0.07] text-[11px] text-white/60 shrink-0">{t('待上线')}</span>
                          ) : (
                            <button
                              type="button"
                              disabled={isCur}
                              onClick={() => switchSeries(season.series_id, 1, false, true)}
                              className={`px-3 py-1 rounded-full text-[11px] font-medium shrink-0 cursor-pointer ${
                                isCur ? 'bg-white/15 text-white/70 cursor-default' : 'bg-[var(--cinema-accent)] text-[var(--action-on-primary)] hover:opacity-90'
                              }`}
                            >
                              {isCur ? t('当前') : t('播放')}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {sameIpWorks.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-medium text-white/50">{t('其他版本 / 同 IP 作品')}</span>
                  <div className="flex flex-col gap-2">
                    {sameIpWorks.map((work) => (
                      <div key={work.series_id} className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.05] hover:bg-white/[0.06] transition-colors">
                        {work.cover && (
                          <img src={work.cover} alt="" className="w-11 h-14 rounded-lg object-cover shrink-0 bg-white/[0.05]" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-medium text-white truncate">{work.series_title}</div>
                          <div className="text-[11px] text-white/45 mt-0.5">
                            {work.seasonBadge || t('同IP')}{work.episode_count > 0 ? ` · ${t('全 {0} 集', [work.episode_count])}` : ''}
                          </div>
                        </div>
                        {work.upcoming ? (
                          <span className="px-2.5 py-1 rounded-full bg-white/[0.06] text-[11px] text-white/55 shrink-0">{t('待上线')}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => switchSeries(work.series_id, 1, false, true)}
                            className="px-3 py-1 rounded-full bg-white/[0.1] hover:bg-white/[0.18] text-[11px] font-medium text-white shrink-0 cursor-pointer"
                          >
                            {t('播放')}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : theaterTab === 'info' ? (
            <div className="flex-1 flex flex-col min-h-0 p-4 gap-4 overflow-y-auto studio-artboard-scroll">
              <div className="flex gap-3 items-start">
                {(infoDetail?.cover || detail?.cover) && (
                  <img src={infoDetail?.cover || detail?.cover} alt="" className="w-20 aspect-[3/4] rounded-xl object-cover shrink-0 bg-white/[0.05]" />
                )}
                <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                  <h3 className="text-sm font-semibold text-white leading-snug m-0">{detail?.series_title || '—'}</h3>
                  <div className="text-[11px] text-white/55">
                    {episodes.length > 0 ? t('共 {0} 集', [String(episodes.length)]) : ''}
                  </div>
                  {(infoDetail?.rating != null || infoDetail?.like_count != null || infoDetail?.favorite_count != null) && (
                    <div className="flex flex-wrap gap-2 text-[11px] text-white/70">
                      {infoDetail.rating != null && <span className="px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300">{t('{0} 分', [infoDetail.rating])}</span>}
                      {infoDetail.like_count != null && <span className="px-2 py-0.5 rounded-full bg-white/[0.06]">{t('{0} 赞', [infoDetail.like_count])}</span>}
                      {infoDetail.favorite_count != null && <span className="px-2 py-0.5 rounded-full bg-white/[0.06]">{t('{0} 收藏', [infoDetail.favorite_count])}</span>}
                    </div>
                  )}
                </div>
              </div>
              {Array.isArray(infoDetail?.tags) && infoDetail.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {infoDetail.tags.map(tag => (
                    <span key={tag} className="px-2.5 py-0.5 rounded-full bg-white/[0.06] text-[11px] text-white/75">{tag}</span>
                  ))}
                </div>
              )}
              <div className="text-xs leading-relaxed text-white/75 whitespace-pre-line">
                {infoDetail?.description || detail?.description || t('当前来源暂未提供剧集简介。')}
              </div>
              {current?.title && (
                <div className="pt-3 border-t border-white/[0.07] text-[11px] text-white/50">
                  {t('当前分集：{0}', [current.title])}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col">
              <FeedComments
                docked
                hideHeader
                variant="studio"
                open={theaterTab === 'comments'}
                initialTab="episode"
                onClose={closeTheater}
                seriesId={activeSeriesId}
                videoId={current?.vid}
                episodeIndex={currentIndex}
                title={detail?.series_title || ''}
                duration={videoRef.current?.duration || 0}
                currentTime={videoRef.current?.currentTime || 0}
                danmaku={danmaku}
                onSeek={(sec) => commitSeekTarget(sec, { immediate: false })}
                onNotice={showToast}
                onCounts={(counts) => setCommentCount(counts.episode || 0)}
              />
            </div>
          )}
        </TheaterDock>
      )}
      <StudioToast visible={Boolean(toast)} text={toast} />

      <PlayerDialogs
        mergeAsk={mergeAsk}
        detail={detail}
        playableCount={playableCount}
        mergeError={mergeError}
        merging={merging}
        onCloseMerge={closeMergeDialog}
        onMergeSeries={mergeThisSeries}
        confirmAsk={confirmAsk}
        onCloseConfirm={() => setConfirmAsk(null)}
      />
    </div>
  );
}

export default Player;

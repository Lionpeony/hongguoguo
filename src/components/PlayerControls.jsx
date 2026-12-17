import { t, useLanguage } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { SkipBack, SkipForward, Play, Pause, Volume2, VolumeX, Heart, Bookmark, MessageSquare, Captions, SlidersHorizontal, LibraryBig, Maximize, Minimize, MoreVertical, Check, Moon, Sun, Camera } from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import './PlayerControls.css';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, formatShortcut, ignoresPlaybackShortcut, shortcutKey } from '../shortcuts';
import { VideoEnhancementControls } from './VideoEnhancement';
import { DanmakuSettings } from './CommentDanmaku';
import { formatClock, formatQualityMeta } from '../playerDisplay.mjs';
import { CONTROLS_IDLE_MS } from './controlsIdle.mjs';
import { AttachVideo, CinemaTimeProvider, CinemaTimeSlider, CinemaVolumeSlider } from './videojs/CinemaVideo';
import PlayerHint, { HintProvider } from './PlayerHint';

const formatTime = seconds => {
  const value = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};
const CheckIcon = () => <Check size={14} strokeWidth={2.4} aria-hidden="true" />;

export default function PlayerControls({ danmaku, enhancement, loudness = null, statsOpen = false, onToggleStats = null, shortcuts = DEFAULT_SHORTCUTS, onToggleFullscreen, videoRef, stageRef, source, available, floating = false, onToggleFloating, continuing = false, autoContinue = false, rate, onRateChange, onError, pictureMode = 'fit', onPictureModeChange, portrait = false, windowFill = false, onWindowFill, lightsOff = false, onToggleLightsOff = null, onCaptureScreenshot = null, seriesTitle = '', episodes = [], currentIndex, onEpisodeChange, onlineQuality = 'auto', supportsOnlineQuality = false, onQualityChange, onOpenSettings, episodesOpen = false, onOpenEpisodes, onOpenDownloads, onOpenInfo, cacheNext = false, autoNext = false, autoDelete = false, playbackSettingsBusy = false, onToggleCacheNext, onToggleAutoNext, onToggleAutoDelete, onControlsHiddenChange, decoderMode = 'auto', onDecoderChange, decoderBusy = false, liked = false, likeLabel = '', onToggleLike, favorite = false, favoriteLabel = '', onToggleFavorite, commentsOpen = false, commentCount = 0, onToggleComments, onOpenProgram, programOpen = false, programButtonRef }) {
  useLanguage();
  const mobile = window.electronAPI?.platform === 'android';
  const cinema = !mobile && !floating;
  const controlsIdleMs = CONTROLS_IDLE_MS;
  const [media, setMedia] = useState({ paused: true, ended: false, time: 0, duration: 0, muted: false, volume: 1 });
  const [fullscreen, setFullscreen] = useState(false);
  const [clock, setClock] = useState(() => formatClock());
  const [menuOpen, setMenuOpen] = useState(false);
  const [danmakuOpen, setDanmakuOpen] = useState(false);
  const [selectionPanel, setSelectionPanel] = useState(null);
  const selectionRef = useRef(null);
  const episodeButtonRef = useRef(null);
  const qualityButtonRef = useRef(null);
  const rateButtonRef = useRef(null);
  const [selectionHeight, setSelectionHeight] = useState(360);
  const danmakuPanelRef = useRef(null);
  const danmakuButtonRef = useRef(null);
  const [danmakuHeight, setDanmakuHeight] = useState(300);
  const [menuHeight, setMenuHeight] = useState(240);
  const [controlsHidden, setControlsHidden] = useState(false);
  const [hoverSeek, setHoverSeek] = useState(null);
  const controlsHiddenRef = useRef(controlsHidden);
  controlsHiddenRef.current = controlsHidden;
  useEffect(() => { onControlsHiddenChange?.(controlsHidden); }, [controlsHidden, onControlsHiddenChange]);
  const controlsRef = useRef(null);
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const speedRef = useRef(null);
  const navigationKeysRef = useRef(new Set());
  const pointerRef = useRef(null);
  const idleDeadlineRef = useRef(0);
  const expanded = fullscreen || windowFill;
  const nextEpisode = episodes.find(episode => episode.vid_index > currentIndex && !episode.locked);
  // Video.js 10 只接管桌面放映厅的时间轴与音量；软件解码与移动/画中画沿用原生控件。
  const vjsEnabled = cinema && decoderMode !== 'software';

  useEffect(() => {
    if (!menuOpen) return;
    const stageWindow = stageRef.current?.ownerDocument?.defaultView || window;
    const measure = () => {
      const stage = stageRef.current?.getBoundingClientRect?.();
      const button = menuButtonRef.current?.getBoundingClientRect?.();
      if (stage && button) setMenuHeight(Math.max(96, button.top - Math.max(8, stage.top) - 16));
    };
    measure();
    const Observer = stageWindow.ResizeObserver;
    const observer = typeof Observer === 'function' ? new Observer(measure) : null;
    if (stageRef.current) observer?.observe(stageRef.current);
    stageWindow.addEventListener('resize', measure);
    return () => { observer?.disconnect(); stageWindow.removeEventListener('resize', measure); };
  }, [menuOpen, fullscreen, windowFill, floating, stageRef]);

  useEffect(() => {
    if (!windowFill) return;
    const stageWindow = stageRef.current?.ownerDocument?.defaultView || window;
    const escape = event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.target.closest?.('.danmaku-settings')) onWindowFill(false); };
    stageWindow.addEventListener('keydown', escape);
    return () => stageWindow.removeEventListener('keydown', escape);
  }, [windowFill, onWindowFill, floating, stageRef]);

  useEffect(() => {
    const stage = stageRef.current;
    const stageDocument = stage?.ownerDocument || document;
    const stageWindow = stageDocument.defaultView || window;
    let timer;
    let pauseTimer;
    let dragging = false;
    const hoveringChrome = () => Boolean(stageDocument.querySelector(
      '.player-controls-bar:hover, .player-top-bar:hover, .player-action-rail:hover, .player-meta-dossier:hover, .player-tools[open]:hover',
    ));
    const hide = () => {
      // 指针停在控制条/顶栏/右轨上时不算静止，保持可见。
      if (hoveringChrome()) return;
      if (available && !media.paused && !menuOpen && !danmakuOpen && !selectionPanel && !episodesOpen && !dragging && !controlsRef.current?.querySelector(':focus-visible')) {
        // Clear pointer focus so the next playback key cannot highlight a hidden button.
        if (controlsRef.current?.contains(stageDocument.activeElement)) stageDocument.activeElement.blur();
        setControlsHidden(true);
      }
    };
    const scheduleHide = () => {
      clearTimeout(timer);
      // 只有全屏才做静止隐藏；窗口态只按指针是否在窗口内决定显隐。
      if (!fullscreen) return;
      if (available && !media.paused && !menuOpen && !danmakuOpen && !selectionPanel && !episodesOpen && !dragging) {
        // Fullscreen and source changes keep the deadline set by actual user activity.
        if (!idleDeadlineRef.current) idleDeadlineRef.current = Date.now() + controlsIdleMs;
        timer = setTimeout(hide, Math.max(0, idleDeadlineRef.current - Date.now()));
      }
    };
    const reveal = () => { clearTimeout(pauseTimer); idleDeadlineRef.current = Date.now() + controlsIdleMs; setControlsHidden(false); scheduleHide(); };
    const onPointerLeave = event => { if (mobile && event?.pointerType === 'touch') return; pointerRef.current = null; clearTimeout(timer); hide(); };
    const onKey = event => {
      const physicalKey = event.code || event.key;
      // Keep the release paired across source/effect changes, even if Shift is released first.
      if (event.type === 'keyup' && navigationKeysRef.current.delete(physicalKey)) return;
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
      if (event.key === 'Tab') { reveal(); return; }
      if (menuOpen || danmakuOpen || selectionPanel || ignoresPlaybackShortcut(event.target, event.key)) return;
      const key = shortcutKey(event);
      const action = key && SHORTCUT_ACTIONS.find(item => shortcuts[item.id] === key);
      if (!action) return;
      if (action.id === 'play') { reveal(); return; }
      if (event.type === 'keydown') {
        navigationKeysRef.current.add(physicalKey);
        // Keyboard-only playback actions must not extend pointer inactivity.
      }
    };
    const onPointerMove = event => {
      const previous = pointerRef.current;
      pointerRef.current = { x: event.screenX, y: event.screenY };
      // Native fullscreen/source changes can dispatch a move without moving the pointer.
      if (previous ? previous.x === event.screenX && previous.y === event.screenY : !event.movementX && !event.movementY) return;
      reveal();
    };
    const startDrag = event => { dragging = !!event.target.closest?.('input[type="range"]'); reveal(); };
    const stopDrag = () => { if (dragging) { dragging = false; reveal(); } };
    const onFocus = event => {
      // Tab and pointerdown reveal immediately; media focus churn is not user activity.
      if (controlsRef.current?.contains(event.target)) reveal();
      else scheduleHide();
    };
    stage?.addEventListener('pointermove', onPointerMove);
    stage?.addEventListener('pointerleave', onPointerLeave);
    stage?.addEventListener('pointerdown', startDrag);
    stage?.addEventListener('focusin', onFocus);
    stage?.addEventListener('focusout', scheduleHide);
    stageWindow.addEventListener('keydown', onKey, true);
    stageWindow.addEventListener('keyup', onKey, true);
    stageWindow.addEventListener('pointerup', stopDrag);
    stageWindow.addEventListener('pointercancel', stopDrag);
    const onBlur = () => { navigationKeysRef.current.clear(); stopDrag(); onPointerLeave(); };
    stageWindow.addEventListener('blur', onBlur);
    // Source changes and automatic handoffs are not user activity.
    if (menuOpen || danmakuOpen || selectionPanel || (!continuing && !available)) reveal();
    else if (!continuing && media.paused && !(media.ended && autoContinue)) {
      // A native pause can precede ended; explicit key/click pauses already reveal immediately.
      if (autoContinue && controlsHiddenRef.current) pauseTimer = setTimeout(() => {
        if (videoRef.current?.paused && !videoRef.current.ended) reveal();
      }, 120);
      else reveal();
    } else scheduleHide();
    return () => {
      clearTimeout(timer);
      clearTimeout(pauseTimer);
      stage?.removeEventListener('pointermove', onPointerMove);
      stage?.removeEventListener('pointerleave', onPointerLeave);
      stage?.removeEventListener('pointerdown', startDrag);
      stage?.removeEventListener('focusin', onFocus);
      stage?.removeEventListener('focusout', scheduleHide);
      stageWindow.removeEventListener('keydown', onKey, true);
      stageWindow.removeEventListener('keyup', onKey, true);
      stageWindow.removeEventListener('pointerup', stopDrag);
      stageWindow.removeEventListener('pointercancel', stopDrag);
      stageWindow.removeEventListener('blur', onBlur);
    };
  }, [portrait, expanded, fullscreen, available, media.paused, media.ended, continuing, autoContinue, menuOpen, danmakuOpen, selectionPanel, source, floating, stageRef, shortcuts, controlsIdleMs, episodesOpen]);

  useEffect(() => {
    setMenuOpen(false);
    setDanmakuOpen(false);
    setSelectionPanel(null);
    const video = videoRef.current;
    if (!video) return;
    const sync = (event) => {
      const next = {
        paused: video.paused,
        ended: video.ended,
        time: Number.isFinite(video.currentTime) ? video.currentTime : 0,
        duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0,
        muted: video.muted,
        volume: video.volume,
        width: available ? video.videoWidth : 0,
        height: available ? video.videoHeight : 0,
      };
      setMedia(prev => {
        if (event?.type === 'timeupdate'
          && prev.paused === next.paused && prev.ended === next.ended
          && prev.duration === next.duration && prev.muted === next.muted
          && prev.volume === next.volume && prev.width === next.width && prev.height === next.height
          && Math.abs(prev.time - next.time) < 0.25) return prev;
        return next;
      });
    };
    const events = ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange', 'volumechange', 'emptied', 'resize'];
    events.forEach(name => video.addEventListener(name, sync));
    sync();
    return () => events.forEach(name => video.removeEventListener(name, sync));
  }, [videoRef, source, available]);

  useEffect(() => {
    const stageDocument = stageRef.current?.ownerDocument || document;
    const sync = () => {
      // 播放页未激活时 stageRef 为空，不能把 null === null 当成全屏。
      const on = Boolean(stageRef.current) && stageDocument.fullscreenElement === stageRef.current;
      // 进出全屏都先完整亮起界面，并从这一刻重新计时，避免沿用旧的静止截止时间。
      setControlsHidden(false);
      if (on) idleDeadlineRef.current = Date.now() + controlsIdleMs;
      setFullscreen(on);
    };
    stageDocument.addEventListener('fullscreenchange', sync);
    sync();
    return () => stageDocument.removeEventListener('fullscreenchange', sync);
  }, [floating, stageRef, controlsIdleMs]);

  useEffect(() => {
    if (!expanded) return;
    setClock(formatClock());
    // 只到分钟，15 秒刷新一次即可，不随播放进度重渲染。
    const timer = setInterval(() => setClock(formatClock()), 15000);
    return () => clearInterval(timer);
  }, [expanded]);

  useEffect(() => {
    if (!menuOpen) return;
    const stageDocument = stageRef.current?.ownerDocument || document;
    speedRef.current?.focus();
    const outside = event => { if (!menuRef.current?.contains(event.target)) setMenuOpen(false); };
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      setMenuOpen(false); menuButtonRef.current?.focus();
    };
    stageDocument.addEventListener('pointerdown', outside);
    stageDocument.addEventListener('keydown', escape);
    return () => { stageDocument.removeEventListener('pointerdown', outside); stageDocument.removeEventListener('keydown', escape); };
  }, [menuOpen, floating, stageRef]);

  useEffect(() => {
    if (!danmakuOpen) return;
    const stageDocument = stageRef.current?.ownerDocument || document;
    const stageWindow = stageDocument.defaultView || window;
    const measure = () => {
      const stage = stageRef.current?.getBoundingClientRect();
      const controls = controlsRef.current?.getBoundingClientRect();
      if (stage && controls) setDanmakuHeight(Math.max(60, controls.top - stage.top - 12));
    };
    const outside = event => {
      if (!danmakuPanelRef.current?.contains(event.target) && !danmakuButtonRef.current?.contains(event.target)) setDanmakuOpen(false);
    };
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      setDanmakuOpen(false); (mobile ? menuButtonRef : danmakuButtonRef).current?.focus();
    };
    measure();
    const Observer = stageWindow.ResizeObserver;
    const observer = typeof Observer === 'function' ? new Observer(measure) : null;
    if (stageRef.current) observer?.observe(stageRef.current);
    if (controlsRef.current) observer?.observe(controlsRef.current);
    stageDocument.addEventListener('pointerdown', outside);
    stageDocument.addEventListener('keydown', escape);
    return () => { observer?.disconnect(); stageDocument.removeEventListener('pointerdown', outside); stageDocument.removeEventListener('keydown', escape); };
  }, [danmakuOpen, floating, stageRef]);

  useEffect(() => {
    if (!selectionPanel) return;
    const stageDocument = stageRef.current?.ownerDocument || document;
    const stageWindow = stageDocument.defaultView || window;
    const selected = selectionRef.current?.querySelector('[aria-current="true"], [aria-pressed="true"]');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
    const measure = () => {
      const stage = stageRef.current?.getBoundingClientRect?.();
      const controls = controlsRef.current?.getBoundingClientRect?.();
      if (stage && controls) setSelectionHeight(Math.max(60, Math.min(440, controls.top - stage.top - 16)));
    };
    const outside = event => { if (!selectionRef.current?.contains(event.target) && !event.target.closest?.('.player-radix-panel')) setSelectionPanel(null); };
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      setSelectionPanel(null);
      (selectionPanel === 'episodes' ? episodeButtonRef : selectionPanel === 'rate' ? rateButtonRef : qualityButtonRef).current?.focus();
    };
    measure();
    const Observer = stageWindow.ResizeObserver;
    const observer = typeof Observer === 'function' ? new Observer(measure) : null;
    if (stageRef.current) observer?.observe(stageRef.current);
    if (controlsRef.current) observer?.observe(controlsRef.current);
    stageDocument.addEventListener('pointerdown', outside);
    stageDocument.addEventListener('keydown', escape);
    stageWindow.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      stageDocument.removeEventListener('pointerdown', outside);
      stageDocument.removeEventListener('keydown', escape);
      stageWindow.removeEventListener('resize', measure);
    };
  }, [selectionPanel, expanded, floating, stageRef]);

  const toggleSelection = panel => {
    setMenuOpen(false); setDanmakuOpen(false);
    setSelectionPanel(open => open === panel ? null : panel);
  };

  const closeDanmaku = () => { setDanmakuOpen(false); (mobile ? menuButtonRef : danmakuButtonRef).current?.focus(); };

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!available || !video) return;
    try { if (video.paused) await video.play(); else video.pause(); }
    catch { onError?.('暂时无法播放，请重试本集'); }
  };
  const toggleFloating = async () => {
    const video = videoRef.current;
    if (!available || !video) return;
    try { await onToggleFloating?.(); }
    catch (error) { onError?.(error?.message || '无法切换悬浮窗，请重试'); }
  };
  const seek = event => {
    const video = videoRef.current;
    if (!available || !video || !media.duration) return;
    try { video.currentTime = Math.max(0, Math.min(media.duration, Number(event.target.value))); }
    catch { onError?.('暂时无法跳转，请稍后重试'); }
  };
  const changeVolume = event => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = Number(event.target.value);
    video.muted = video.volume === 0;
  };

  useEffect(() => {
    const stageWindow = stageRef.current?.ownerDocument?.defaultView || window;
    const onToggleHud = event => {
      if ((event.code === 'KeyH' || String(event.key || '').toLowerCase() === 'h')
        && !event.metaKey && !event.ctrlKey && !event.altKey
        && !ignoresPlaybackShortcut(event.target, event.key)) {
        event.preventDefault();
        setControlsHidden(prev => {
          const next = !prev;
          idleDeadlineRef.current = next ? 0 : Date.now() + controlsIdleMs;
          return next;
        });
      }
    };
    const onPipKey = event => {
      if (mobile || event.isComposing || event.repeat || event.defaultPrevented) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'Backquote') {
        event.preventDefault();
        event.stopImmediatePropagation();
        void toggleFloating();
      }
    };
    stageWindow.addEventListener('keydown', onToggleHud);
    window.addEventListener('keydown', onPipKey, true);
    return () => {
      stageWindow.removeEventListener('keydown', onToggleHud);
      window.removeEventListener('keydown', onPipKey, true);
    };
  }, [available, mobile, stageRef]);

  const progressPct = media.duration > 0 ? Math.min(100, Math.max(0, (media.time / media.duration) * 100)) : 0;
  const volumePct = Math.round((media.muted ? 0 : media.volume) * 100);
  const frameHeight = Math.min(Number(media.width) || 0, Number(media.height) || 0);
  // 清晰度胶囊优先显示实际画面档位（Stitch 设计稿的「4K HDR」位置），未出画时回退到偏好。
  const qualityLabel = frameHeight > 0
    ? (frameHeight >= 2000 ? '4K' : frameHeight >= 1000 ? '1080P' : frameHeight >= 700 ? '720P' : `${frameHeight}P`)
    : onlineQuality === 'auto'
      ? t(supportsOnlineQuality ? '自动' : '片源')
      : onlineQuality === 'compat' ? t('老电脑') : String(onlineQuality).toUpperCase();
  const volumeControl = (
    <div className="player-controls-volume">
      <PlayerHint label={t(media.muted ? '取消静音' : '静音')} enabled={!mobile}>
      <button type="button" data-player-control className="player-vol-btn" aria-label={t(media.muted ? '取消静音' : '静音')} onClick={() => { const video = videoRef.current; if (video) video.muted = !video.muted; }}>
        {media.muted ? <VolumeX size={18} strokeWidth={1.75} aria-hidden="true" /> : <Volume2 size={18} strokeWidth={1.75} aria-hidden="true" />}
      </button>
      </PlayerHint>
      {vjsEnabled ? <CinemaVolumeSlider /> : (
        <input type="range" className="player-volume-range" style={{ '--volume-progress': `${volumePct}%` }} aria-label={t("音量")} aria-valuetext={`${Math.round((media.muted ? 0 : media.volume) * 100)}%`} min="0" max="1" step="0.05" value={media.muted ? 0 : media.volume} onChange={changeVolume} />
      )}
    </div>
  );
  const seekControl = vjsEnabled ? (
    <CinemaTimeSlider duration={media.duration} disabled={!available || !media.duration} videoRef={videoRef} />
  ) : (
    <>
      {hoverSeek && (
        <span className="player-seek-tip" style={{ left: `${hoverSeek.pct}%` }}>
          {formatTime(hoverSeek.time)}
        </span>
      )}
      <input className="player-controls-seek" type="range" aria-label={t("播放进度")} aria-valuetext={`${formatTime(media.time)} / ${formatTime(media.duration)}`} min="0" max={media.duration || 0} step="0.1" value={Math.min(media.time, media.duration)} disabled={!available || !media.duration} onChange={seek}
        onPointerMove={event => {
          if (!media.duration) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
          setHoverSeek({ pct: ratio * 100, time: ratio * media.duration });
        }}
        onPointerLeave={() => setHoverSeek(null)}
        style={{ '--seek-progress': `${progressPct}%` }} />
    </>
  );
  const danmakuControl = danmaku && (
    <div className="player-controls-danmaku player-cinema-danmaku flex items-center gap-2">
      <button type="button" data-player-control className={`player-circle-control player-danmaku-toggle ${danmaku.enabled ? 'is-on' : ''}`}
        aria-label={t(danmaku.enabled ? '关闭弹幕' : '开启弹幕')} aria-pressed={danmaku.enabled}
        title={t(danmaku.enabled ? '关闭弹幕' : '开启弹幕')} onClick={() => danmaku.toggle()}>
        <Captions size={18} strokeWidth={1.75} aria-hidden="true" />
        <span className="player-danmaku-label">{t('弹幕')}</span>
        <span className={`player-danmaku-state ${danmaku.enabled ? 'is-on' : ''}`} aria-hidden="true" />
      </button>
      <span className="player-cinema-danmaku-sep" aria-hidden="true" />
      <PlayerHint label={t("弹幕设置")} enabled={!mobile}>
      <button type="button" data-player-menu ref={danmakuButtonRef} className={`player-circle-control ${danmakuOpen ? 'is-active' : ''}`}
        aria-label={t("弹幕设置")} aria-haspopup="dialog" aria-expanded={danmakuOpen}
        onClick={() => { setMenuOpen(false); setSelectionPanel(null); setDanmakuOpen(open => !open); }}>
        <SlidersHorizontal size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
      </PlayerHint>
      {danmakuOpen && <DanmakuSettings danmaku={danmaku} onClose={closeDanmaku} panelRef={danmakuPanelRef} maxHeight={danmakuHeight} />}
    </div>
  );
  const filmTotal = episodes.length;
  const filmLabels = filmTotal > 0
    ? [...new Set([1, Math.round(filmTotal * .3), Math.round(filmTotal * .6), Math.round(filmTotal * .9), filmTotal])]
    : [];

  return (
    <CinemaTimeProvider>
    <HintProvider>
    <div className={`player-controls ${fullscreen ? 'is-fullscreen' : ''} ${controlsHidden ? 'controls-hidden' : ''}`} role="group" aria-label={t("视频播放控制")}>
      {vjsEnabled && <AttachVideo videoRef={videoRef} source={source} available={available} />}
      <div className="player-mini-progress" aria-hidden="true">
        <div className="player-mini-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>
      {expanded && <div className="player-now-playing" aria-label={t("当前播放信息")}>
        <div className="player-now-title"><strong title={seriesTitle}>{(seriesTitle || t('正在播放'))}</strong><span>{t("第 {0} 集", [currentIndex])}</span></div>
        <div className="player-now-meta">{t(formatQualityMeta(media.width, media.height))}</div>
        <time className="player-clock" dateTime={clock} aria-label={t(`当前时间 ${clock}`)}>{t(clock)}</time>
      </div>}
      <div ref={controlsRef} className={`player-controls-bar${cinema ? ` player-cinema-bar${media.paused ? ' is-paused' : ''}` : ''}`}>
      <div className="player-seek-wrap">
        {cinema ? (
          <div className="player-cinema-seek-row">
            <span className="player-cinema-seek-time">{formatTime(media.time)}</span>
            <div className="player-cinema-seek-track">{seekControl}</div>
            <span className="player-cinema-seek-time is-total">{formatTime(media.duration)}</span>
          </div>
        ) : seekControl}
      </div>
      <div className={`player-controls-row${cinema ? ' player-cinema-row' : ''}`}>
        <div className="player-controls-transport">
        <PlayerHint label={t('上一集')} shortcut={formatShortcut(shortcuts.previous, t)} enabled={!mobile}>
        <button type="button" data-player-control className="player-next-btn" aria-label={t('上一集')}
          disabled={!available || currentIndex <= 1}
          onClick={() => onEpisodeChange?.(Math.max(1, currentIndex - 1))}>
          <SkipBack size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        </PlayerHint>
        <PlayerHint label={t('播放/暂停')} shortcut={formatShortcut(shortcuts.play, t)} enabled={!mobile}>
        <button type="button" data-player-control className="player-play-circle" aria-label={t(media.paused ? '播放' : '暂停')} disabled={!available} onClick={togglePlay}>{media.paused ? <Play size={21} fill="currentColor" aria-hidden="true" /> : <Pause size={21} fill="currentColor" aria-hidden="true" />}</button>
        </PlayerHint>
        <PlayerHint label={t('下一集')} shortcut={formatShortcut(shortcuts.next, t)} enabled={!mobile}>
        <button type="button" data-player-control className="player-next-btn" aria-label={t('下一集')}
          disabled={!available || !nextEpisode}
          onClick={() => nextEpisode && onEpisodeChange?.(nextEpisode.vid_index)}>
          <SkipForward size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        </PlayerHint>
        <span className="player-controls-time">
          <span>{t(formatTime(media.time))}</span>
          <span className="player-time-sep"> / </span>
          <span>{t(formatTime(media.duration))}</span>
        </span>
        {cinema && danmakuControl}
        </div>
        <div className="player-controls-tools">
        {!cinema && volumeControl}
        {cinema && <div className="player-cinema-vol">{volumeControl}</div>}
        <div className="player-controls-spacer" />
        {onToggleLike && (
          <button type="button" data-player-control className={`player-social-btn ${liked ? 'is-active' : ''}`} aria-pressed={liked} aria-label={t('点赞')} title={t(liked ? '取消点赞' : '点赞')} onClick={onToggleLike}>
            <Heart size={17} strokeWidth={1.75} fill={liked ? 'currentColor' : 'none'} />
            <span className="player-social-label">{likeLabel || t('点赞')}</span>
          </button>
        )}
        {onToggleFavorite && (
          <button type="button" data-player-control className={`player-social-btn ${favorite ? 'is-active is-saved' : ''}`} aria-pressed={favorite} aria-label={t('收藏')} title={t(favorite ? '取消收藏' : '收藏')} onClick={onToggleFavorite}>
            <Bookmark size={17} strokeWidth={1.75} fill={favorite ? 'currentColor' : 'none'} />
            <span className="player-social-label">{favoriteLabel || t('收藏')}</span>
          </button>
        )}
        {onToggleComments && (
          <button type="button" data-player-control className={`player-social-btn ${commentsOpen ? 'is-active' : ''}`} aria-pressed={commentsOpen} aria-label={t('评论')} title={t('评论')} onClick={onToggleComments}>
            <MessageSquare size={17} strokeWidth={1.75} />
            <span className="player-social-label">{commentCount > 0 ? (commentCount >= 10000 ? `${(commentCount / 10000).toFixed(1).replace(/\.0$/, '')}万` : commentCount) : t('评论')}</span>
          </button>
        )}
        {(onToggleLike || onToggleFavorite || onToggleComments) && <div className="player-controls-divider" aria-hidden="true" />}
        {!cinema && danmakuControl}
        <div className="player-controls-selection" data-player-menu ref={selectionRef}>
          {!mobile && onToggleAutoNext && (
            <button type="button" data-player-control role="switch" aria-checked={autoNext}
              className={`player-pill-control player-cinema-autonext ${autoNext ? 'is-active' : ''}`}
              aria-label={t('自动连播')} title={t(`播完自动播放下一集（${formatShortcut(shortcuts.autoNext, t)}）`)}
              onClick={onToggleAutoNext}>
              <span className={`player-cinema-dot ${autoNext ? 'is-on' : ''}`} aria-hidden="true" />
              <span>{t('连播')}</span>
            </button>
          )}
          {!!episodes.length && (
            <Popover.Root open={selectionPanel === 'episodes'} onOpenChange={(o) => setSelectionPanel(o ? 'episodes' : null)}>
              <Popover.Anchor asChild>
                <button type="button" className={`player-pill-control ${selectionPanel === 'episodes' || programOpen ? 'is-active' : ''}`} ref={onOpenProgram ? programButtonRef : episodeButtonRef} aria-label={t("选集")} aria-haspopup="dialog" aria-expanded={programOpen || selectionPanel === 'episodes'}
                  onClick={() => {
                    if (onOpenProgram) { setSelectionPanel(null); setMenuOpen(false); setDanmakuOpen(false); onOpenProgram(); return; }
                    if (mobile && !fullscreen && onOpenEpisodes) onOpenEpisodes(); else toggleSelection('episodes');
                  }}>{mobile && <LibraryBig size={16} strokeWidth={1.75} aria-hidden="true" />}<span>{t("选集")}</span></button>
              </Popover.Anchor>
              <Popover.Portal>
                <Popover.Content className="player-radix-panel player-episode-popover" side="top" align="end" sideOffset={10} style={{ maxHeight: selectionHeight }} aria-label={t("选集面板")}>
                  <div className="player-popover-heading"><strong>{t("选集")}</strong><span>{t("第 {0} 集 / 共 {1} 集", [currentIndex, episodes.length])}{shortcuts.previous && shortcuts.next ? ` · ${formatShortcut(shortcuts.previous, t)}/${formatShortcut(shortcuts.next, t)} 切换` : ''}</span></div>
                  <div className="player-episode-grid">
                    {episodes.map(episode => <button type="button" key={episode.vid_index} aria-label={t(`播放第 ${episode.vid_index} 集`)} aria-current={episode.vid_index === currentIndex ? 'true' : undefined}
                      disabled={episode.locked} title={t(episode.locked ? '来源未开放本集' : `播放第 ${episode.vid_index} 集`)}
                      onClick={() => { setSelectionPanel(null); onEpisodeChange(episode.vid_index); }}>
                      {t(episode.vid_index)}{episode.locked && <small>{t("未开放")}</small>}
                    </button>)}
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}
        </div>
        {mobile ? <select data-player-menu className="player-pill-control player-controls-rate" aria-label={t("播放速度")} value={rate} onChange={event => { idleDeadlineRef.current = Date.now() + controlsIdleMs; event.currentTarget.blur(); onRateChange(Number(event.target.value)); }}>
          {Array.from({ length: 16 }, (_, index) => (index + 1) / 4).map(value => <option key={value} value={value}>{t(value)}×</option>)}
        </select> : (
          <Popover.Root open={selectionPanel === 'rate'} onOpenChange={(o) => setSelectionPanel(o ? 'rate' : null)}>
            <Popover.Anchor asChild>
              <button type="button" data-player-control ref={rateButtonRef} className={`player-pill-control player-controls-rate ${rate !== 1 ? 'is-active' : ''}`} aria-label={t("播放速度")} aria-haspopup="dialog" aria-expanded={selectionPanel === 'rate'} title={t("选择播放速度")} onClick={() => { setDanmakuOpen(false); setMenuOpen(false); toggleSelection('rate'); }}><span className="player-cinema-rate-label">{t('倍速')}</span><span className="player-rate-sub">{Number(rate).toFixed(2).replace(/0$/, '')}×</span></button>
            </Popover.Anchor>
            <Popover.Portal>
              <Popover.Content className="player-radix-panel player-quality-popover player-rate-popover" side="top" align="end" sideOffset={10} style={{ maxHeight: selectionHeight }} aria-label={t("播放速度")}>
                <div className="player-popover-heading"><strong>{t("播放速度")}</strong></div>
                <div className="player-quality-list">
                  {Array.from({ length: 11 }, (_, index) => 0.5 + index * 0.25).map(value => (
                    <button type="button" key={value} className="player-quality-option" aria-pressed={Number(rate) === value}
                      onClick={() => { setSelectionPanel(null); onRateChange(value); }}>
                      <span>{Number(value).toFixed(2).replace(/0$/, '')}x</span>
                      {Number(rate) === value && <CheckIcon />}
                    </button>
                  ))}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
        {!mobile && onQualityChange && (
          <Popover.Root open={selectionPanel === 'quality'} onOpenChange={(o) => setSelectionPanel(o ? 'quality' : null)}>
            <Popover.Anchor asChild>
              <button type="button" data-player-control className={`player-pill-control player-controls-res player-cinema-quality ${selectionPanel === 'quality' ? 'is-active' : ''}`}
                aria-label={t('清晰度')} aria-haspopup="dialog" aria-expanded={selectionPanel === 'quality'}
                title={t('切换在线播放清晰度')}
                onClick={() => { setDanmakuOpen(false); setMenuOpen(false); toggleSelection('quality'); }}>
                {onlineQuality === 'auto' ? t('自动') : onlineQuality === 'compat' ? t('兼容') : String(onlineQuality).toUpperCase()}
              </button>
            </Popover.Anchor>
            <Popover.Portal>
              <Popover.Content className="player-radix-panel player-quality-popover" side="top" align="end" sideOffset={10} style={{ maxHeight: selectionHeight }} aria-label={t("清晰度")}>
                <div className="player-popover-heading"><strong>{t("清晰度")}</strong></div>
                <div className="player-quality-list">
                  {(supportsOnlineQuality ? ['auto', '720p', '1080p'] : ['auto']).map(quality => (
                    <button type="button" key={quality} className="player-quality-option" aria-pressed={onlineQuality === quality}
                      onClick={() => { setSelectionPanel(null); onQualityChange(quality); }}>
                      <span>{t(quality === 'auto' ? '自动' : quality.toUpperCase())}</span>
                      {onlineQuality === quality && <CheckIcon />}
                    </button>
                  ))}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
        {!mobile && !floating && !expanded && onToggleLightsOff && (
          <PlayerHint label={t(lightsOff ? '开灯' : '关灯')} enabled={!mobile}>
          <button type="button" data-player-control className={`player-circle-control${lightsOff ? ' is-active' : ''}`} aria-label={t(lightsOff ? '开灯' : '关灯')} onClick={() => onToggleLightsOff(!lightsOff)}>
            {lightsOff ? <Sun size={18} strokeWidth={1.75} aria-hidden="true" /> : <Moon size={18} strokeWidth={1.75} aria-hidden="true" />}
          </button>
          </PlayerHint>
        )}
        <PlayerHint label={t(expanded ? '退出全屏' : portrait ? '填满当前窗口' : '全屏')} shortcut={formatShortcut(shortcuts.fullscreen, t)} enabled={!mobile}>
        <button type="button" data-player-control className="player-circle-control player-cinema-fullscreen" aria-label={t(expanded ? '退出全屏' : '全屏')} onClick={onToggleFullscreen}>
          {expanded ? <Minimize size={18} strokeWidth={1.75} aria-hidden="true" /> : <Maximize size={18} strokeWidth={1.75} aria-hidden="true" />}
        </button>
        </PlayerHint>
        <div className="player-controls-options player-cinema-more" data-player-menu ref={menuRef}>
          <PlayerHint label={t("更多功能")} enabled={!mobile}>
          <button type="button" className="player-circle-control" ref={menuButtonRef} aria-label={t("更多播放选项")} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => { setDanmakuOpen(false); setSelectionPanel(null); setMenuOpen(open => !open); }}>
            <MoreVertical size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
          </PlayerHint>
          {menuOpen && <div className="player-controls-menu" style={{ maxHeight: menuHeight }} role="dialog" aria-label={t("播放选项")}>
            {!mobile && onQualityChange && (
              <label>{t("清晰度")}<select aria-label={t("清晰度")} value={onlineQuality} onChange={event => onQualityChange(event.target.value)}>
                {(supportsOnlineQuality ? ['auto', 'compat', '720p', '1080p'] : ['auto']).map(q => (
                  <option key={q} value={q}>{t(q === 'compat' ? '老电脑' : q === 'auto' ? '自动' : q.toUpperCase())}</option>
                ))}
              </select></label>
            )}
            {mobile && <>
              {onOpenDownloads && <button type="button" onClick={() => { setMenuOpen(false); onOpenDownloads(); }}>{t("下载管理")}</button>}
              {onQualityChange && <button type="button" onClick={() => toggleSelection('quality')}>{t("清晰度 · ")}{t(onlineQuality === 'auto' ? '自动' : onlineQuality === 'compat' ? '兼容' : onlineQuality.toUpperCase())}</button>}
              {onDecoderChange && <label>{t("解码方式")}<select value={decoderMode} disabled={decoderBusy} onChange={event => onDecoderChange(event.target.value)}>
                <option value="auto">{t("自动（系统解码）")}</option>
                <option value="software">{t("软件解码（CPU）")}</option>
              </select></label>}
              {danmaku && <>
                <button type="button" disabled={!danmaku.supported} aria-pressed={danmaku.enabled} onClick={danmaku.toggle}>{t(danmaku.enabled ? '关闭弹幕' : '开启弹幕')}</button>
                <button type="button" onClick={() => { setMenuOpen(false); setDanmakuOpen(true); }}>{t("弹幕设置")}</button>
              </>}
              {onToggleCacheNext && <button type="button" aria-pressed={cacheNext} disabled={playbackSettingsBusy} onClick={onToggleCacheNext}>{t("缓存后续 2 集 · ")}{t(cacheNext ? '开' : '关')}</button>}
              {onToggleAutoNext && <button type="button" aria-pressed={autoNext} onClick={onToggleAutoNext}>{t("连播 · ")}{t(autoNext ? '开' : '关')}</button>}
              {onToggleAutoDelete && <button type="button" aria-pressed={autoDelete} disabled={playbackSettingsBusy} onClick={onToggleAutoDelete}>{t("看完自动删 · ")}{t(autoDelete ? '开' : '关')}</button>}
            </>}
            {!mobile && <label>{t("播放速度")}<select ref={speedRef} aria-label={t("播放速度")} value={rate} onChange={event => onRateChange(Number(event.target.value))}>
              {Array.from({ length: 16 }, (_, index) => (index + 1) / 4).map(value => <option key={value} value={value}>{t(value)}×</option>)}
            </select></label>}
            <label className="player-picture-mode">{t("画面模式")}<select aria-label={t("画面模式")} aria-describedby="picture-mode-hint" value={pictureMode} onChange={event => onPictureModeChange(event.target.value)}>
              <option value="fit">{t("适应窗口")}</option>
              <option value="width">{t("保持宽度")}</option>
            </select></label>
            <span id="picture-mode-hint">{t(pictureMode === 'width' ? '按宽度显示，上下可能裁剪。按剧单独记忆。' : '完整显示，随窗口缩放。按剧单独记忆。')}</span>
            {enhancement && <VideoEnhancementControls enhancement={enhancement} available={available} />}
            {loudness && <button type="button" aria-pressed={Boolean(loudness.enabled)} onClick={loudness.toggle}>{t('响度均衡 · ')}{t(loudness.enabled ? '开' : '关')}</button>}
            {onCaptureScreenshot && <button type="button" disabled={!available} onClick={() => { setMenuOpen(false); onCaptureScreenshot(); }}><Camera size={14} style={{ display: 'inline', marginRight: 6, verticalAlign: '-2px' }} />{t("纯画面截图")}</button>}
            {onToggleStats && <button type="button" aria-pressed={statsOpen} onClick={() => { setMenuOpen(false); onToggleStats(); }}>{t(statsOpen ? '隐藏媒体诊断' : '媒体诊断 (Stats)')}</button>}
            {!mobile && onOpenDownloads && <button type="button" onClick={() => { setMenuOpen(false); onOpenDownloads(); }}>{t("离线下载与导出")}</button>}
            {!mobile && onOpenInfo && <button type="button" onClick={() => { setMenuOpen(false); onOpenInfo(); }}>{t("剧集简介")}</button>}
            <button type="button" disabled={!available} onClick={() => { setMenuOpen(false); toggleFloating(); }}>{t(floating ? '退出画中画' : '画中画')}</button>
            {!mobile && !floating && !portrait && !fullscreen && <button type="button" onClick={() => { setMenuOpen(false); onWindowFill(!windowFill); }}>{t(windowFill ? '退出窗口全屏' : '窗口全屏')}</button>}
            {onOpenSettings && <button type="button" aria-label={t("播放设置")} onClick={() => { setMenuOpen(false); onOpenSettings(); }}>{t("播放设置")}</button>}
            {!mobile && SHORTCUT_ACTIONS.map(action => <span key={action.id}>{t(formatShortcut(shortcuts[action.id], t))}：{t(action.label)}</span>)}
          </div>}
        </div>
        </div>
      </div>
      {cinema && filmTotal > 0 && (
        <div className="player-cinema-filmstrip">
          <div className="player-cinema-filmstrip-band" role="group" aria-label={t('剧集索引')}>
            {episodes.map(episode => (
              <button key={episode.vid_index} type="button" disabled={episode.locked}
                className={`player-cinema-tick${episode.vid_index < currentIndex ? ' is-watched' : ''}${episode.vid_index === currentIndex ? ' is-current' : ''}`}
                aria-label={t(`播放第 ${episode.vid_index} 集`)} aria-current={episode.vid_index === currentIndex ? 'true' : undefined}
                title={t(episode.locked ? '来源未开放本集' : `第 ${episode.vid_index} 集`)}
                onClick={() => onEpisodeChange?.(episode.vid_index)} />
            ))}
          </div>
          <div className="player-cinema-filmstrip-legend" aria-hidden="true">
            {filmLabels.map(value => <span key={value}>{t('第 {0} 集', [String(value)])}</span>)}
          </div>
        </div>
      )}
    </div>
    </div>
    </HintProvider>
    </CinemaTimeProvider>
  );
}

import { t, useLanguage } from '../i18n';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createAnime4KRenderer, createFrameInterpolationRenderer, normalizeEnhancement, sharpenKernel } from '../videoEnhancement';
import './VideoEnhancement.css';

const STORAGE_KEY = 'hongguo:video-enhancement';

export function useVideoEnhancement() {
  const [settings, setSettings] = useState(() => {
    try { return normalizeEnhancement(JSON.parse(localStorage.getItem(STORAGE_KEY))); }
    catch { return normalizeEnhancement(null); }
  });
  const [status, setStatus] = useState({ state: 'idle', message: '' });
  const [saveError, setSaveError] = useState(false);
  const update = useCallback(patch => setSettings(current => normalizeEnhancement({ ...current, ...patch })), []);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); setSaveError(false); }
    catch { setSaveError(true); }
  }, [settings]);
  return { ...settings, update, status, setStatus, saveError };
}

/**
 * 实时统计视频源解码帧率与补帧输出帧率。
 */
export function useVideoFps(videoRef, { active = true, interpolated = false } = {}) {
  const [fps, setFps] = useState({ sourceFps: 0, renderFps: 0 });
  useEffect(() => {
    const video = videoRef?.current;
    if (!active || !video) {
      setFps({ sourceFps: 0, renderFps: 0 });
      return undefined;
    }
    let cancelled = false;
    let srcCount = 0;
    let srcStart = 0;
    let latestSrc = 0;
    let rCount = 0;
    let rStart = 0;
    let latestRender = 0;
    let vfcId = null;
    let rafId = null;

    const tickVideo = now => {
      if (cancelled) return;
      if (!video.paused && !video.ended && !video.seeking) {
        if (!srcStart) srcStart = now;
        srcCount++;
        const elapsed = now - srcStart;
        if (elapsed >= 800) {
          latestSrc = Math.max(1, Math.round((srcCount * 1000) / elapsed));
          srcCount = 0;
          srcStart = now;
          setFps(prev => prev.sourceFps === latestSrc && (!interpolated || prev.renderFps === latestRender)
            ? prev
            : { sourceFps: latestSrc, renderFps: interpolated ? latestRender : 0 });
        }
      } else {
        srcCount = 0;
        srcStart = 0;
      }
      if (video.requestVideoFrameCallback && !video.paused) {
        vfcId = video.requestVideoFrameCallback(tickVideo);
      }
    };

    const tickRender = now => {
      if (cancelled) return;
      if (!video.paused && !video.ended && !video.seeking) {
        if (!rStart) rStart = now;
        rCount++;
        const elapsed = now - rStart;
        if (elapsed >= 800) {
          latestRender = Math.max(1, Math.round((rCount * 1000) / elapsed));
          rCount = 0;
          rStart = now;
          setFps(prev => prev.renderFps === latestRender && prev.sourceFps === latestSrc
            ? prev
            : { sourceFps: latestSrc, renderFps: latestRender });
        }
      } else {
        rCount = 0;
        rStart = 0;
      }
      if (!video.paused) rafId = requestAnimationFrame(tickRender);
    };

    const startLoops = () => {
      if (cancelled) return;
      if (video.requestVideoFrameCallback && !vfcId) vfcId = video.requestVideoFrameCallback(tickVideo);
      if (interpolated && !rafId) rafId = requestAnimationFrame(tickRender);
    };
    const onPlayResume = () => startLoops();
    video.addEventListener('play', onPlayResume);
    if (!video.paused) startLoops();
    return () => {
      video.removeEventListener('play', onPlayResume);
      cancelled = true;
      if (vfcId !== null) video.cancelVideoFrameCallback?.(vfcId);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [videoRef, active, interpolated]);
  return fps;
}

export function VideoEnhancementControls({ enhancement, available = true }) {
  useLanguage();
  const { mode, strength, update, status, saveError } = enhancement;
  return <div className="video-enhancement-settings">
    <label>{t("画质增强")}<select aria-label={t("画质增强")} value={mode} disabled={!available} onChange={event => update({ mode: event.target.value })}>
        <option value="original">{t("原画")}</option>
        <option value="sharpen">{t("锐化")}</option>
        <option value="anime4k">Anime4K 2×</option>
      </select>
    </label>
    {mode === 'sharpen' && <label className="video-enhancement-strength">{t("锐化强度")}<input aria-label={t("锐化强度")} type="range" min="0" max="100" step="5" value={strength}
        disabled={!available} onChange={event => update({ strength: Number(event.target.value) })} />
      <output>{strength}%</output>
    </label>}
    <p className="video-enhancement-note">{t("只增强播放画面，下载文件保持原画。")}</p>
    {mode === 'anime4k' && <p className="video-enhancement-note">{t("适合动漫；支持 1080p 及以下片源，真人画面可能偏平滑。")}</p>}
    {status.message && <p className={`video-enhancement-note ${status.state === 'error' ? 'enhancement-error' : ''}`} role="status">{t(status.message)}</p>}
    {saveError && <p className="video-enhancement-note" role="status">{t("设置未能保存，下次打开可能恢复默认。")}</p>}
  </div>;
}

export default function VideoEnhancement({ videoRef, source, available = true, enhancement, fit }) {
  useLanguage();
  const { mode, strength, setStatus } = enhancement;
  const canvasRef = useRef(null);
  const filterId = `video-sharpen-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const originalFilter = video.style.filter;
    canvas.style.visibility = 'hidden';
    setStatus({ state: 'idle', message: '' });
    if (!available || !source || mode === 'original') return;
    if (mode === 'sharpen') {
      video.style.filter = `url(#${filterId})`;
      setStatus({ state: 'ready', message: '锐化已开启' });
      return () => { video.style.filter = originalFilter; };
    }

    const abort = new AbortController();
    let renderer;
    let pending = false;
    let failed = false;
    let frameId = null;
    let rafId = null;
    let drawing = false;
    let redraw = false;
    let revision = 0;
    const visible = () => !document.hidden && document.pictureInPictureElement !== video;
    const cancelFrame = () => {
      if (frameId !== null) video.cancelVideoFrameCallback?.(frameId);
      if (rafId !== null) cancelAnimationFrame(rafId);
      frameId = rafId = null;
    };
    const fail = error => {
      if (abort.signal.aborted || failed) return;
      failed = true;
      cancelFrame();
      canvas.style.visibility = 'hidden';
      renderer?.dispose();
      setStatus({ state: 'error', message: error.name === 'SecurityError'
        ? '此片源限制画面处理；已恢复原画，可改用锐化'
        : (/^[\u4e00-\u9fff]/.test(error.message || '') ? error.message : '此片源暂不支持画质增强；已恢复原画，可改用锐化') });
    };
    const isFps60 = mode === 'fps60';
    const readyLabel = isFps60 ? '60FPS 补帧已开启' : 'Anime4K 2× 已开启';
    const loadingLabel = isFps60 ? '正在准备 60FPS 补帧…' : '正在准备 Anime4K…';
    const schedule = () => {
      cancelFrame();
      if (abort.signal.aborted || failed || !visible() || video.paused || video.ended || video.seeking) return;
      if (!isFps60 && video.requestVideoFrameCallback) frameId = video.requestVideoFrameCallback(() => { frameId = null; draw(); });
      else rafId = requestAnimationFrame(() => { rafId = null; draw(); });
    };
    const draw = async () => {
      if (abort.signal.aborted || failed || !visible() || video.seeking || video.readyState < 2) return;
      if (!renderer) { await initialize(); return; }
      if (isFps60 && renderer.drawSync) {
        const drawRevision = revision;
        try {
          const rendered = renderer.drawSync();
          if (!abort.signal.aborted && !failed && visible() && !video.seeking && drawRevision === revision && rendered) {
            canvas.style.visibility = 'visible';
            setStatus(current => current.state === 'ready' ? current : { state: 'ready', message: readyLabel });
          }
          schedule();
        } catch (error) {
          if (error?.code === 'DIMENSION_CHANGED') {
            revision++;
            canvas.style.visibility = 'hidden';
            renderer?.dispose();
            renderer = null;
            if (!abort.signal.aborted && !failed) void initialize();
            return;
          }
          fail(error);
        }
        return;
      }
      if (drawing) { redraw = true; return; }
      drawing = true;
      const drawRevision = revision;
      try {
        const rendered = await renderer.draw();
        if (!abort.signal.aborted && !failed && visible() && !video.seeking && drawRevision === revision && rendered) {
          canvas.style.visibility = 'visible';
          setStatus(current => current.state === 'ready' ? current : { state: 'ready', message: readyLabel });
        }
      } catch (error) {
        if (error?.code === 'DIMENSION_CHANGED') {
          revision++;
          canvas.style.visibility = 'hidden';
          renderer?.dispose();
          renderer = null;
          redraw = false;
          if (!abort.signal.aborted && !failed) void initialize();
          return;
        }
        fail(error);
      }
      finally {
        drawing = false;
        if (redraw) { redraw = false; draw(); }
        else schedule();
      }
    };
    const initialize = async () => {
      if (pending || renderer || failed || abort.signal.aborted || !visible() || video.readyState < 2 || !video.videoWidth) return;
      pending = true;
      setStatus({ state: 'loading', message: loadingLabel });
      try {
        const next = isFps60
          ? await createFrameInterpolationRenderer(video, canvas, { signal: abort.signal, onError: fail })
          : await createAnime4KRenderer(video, canvas, { signal: abort.signal, onError: fail });
        if (abort.signal.aborted || failed) { next.dispose(); return; }
        renderer = next;
        draw();
      } catch (error) { if (error.name !== 'AbortError') fail(error); }
      finally { pending = false; }
    };
    const invalidate = () => { revision++; cancelFrame(); canvas.style.visibility = 'hidden'; };
    const refresh = () => { cancelFrame(); draw(); };
    const visibilityChange = () => { if (visible()) refresh(); else invalidate(); };
    const events = ['loadeddata', 'seeked', 'play', 'pause', 'ended', 'resize'];
    events.forEach(event => video.addEventListener(event, refresh));
    video.addEventListener('seeking', invalidate);
    video.addEventListener('emptied', invalidate);
    video.addEventListener('enterpictureinpicture', visibilityChange);
    video.addEventListener('leavepictureinpicture', visibilityChange);
    document.addEventListener('visibilitychange', visibilityChange);
    initialize();
    return () => {
      abort.abort();
      cancelFrame();
      renderer?.dispose();
      canvas.style.visibility = 'hidden';
      events.forEach(event => video.removeEventListener(event, refresh));
      video.removeEventListener('seeking', invalidate);
      video.removeEventListener('emptied', invalidate);
      video.removeEventListener('enterpictureinpicture', visibilityChange);
      video.removeEventListener('leavepictureinpicture', visibilityChange);
      document.removeEventListener('visibilitychange', visibilityChange);
    };
  }, [videoRef, source, available, mode, filterId, setStatus]);

  return <>
    <svg className="video-enhancement-filter" aria-hidden="true" focusable="false">
      <defs><filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feConvolveMatrix order="3" kernelMatrix={sharpenKernel(strength).join(' ')} divisor="1" bias="0" edgeMode="duplicate" preserveAlpha="true" />
      </filter></defs>
    </svg>
    <canvas ref={canvasRef} className="video-enhancement-canvas" style={fit ? { objectFit: fit } : undefined} aria-hidden="true" />
  </>;
}

import React, { useEffect, useRef } from 'react';
import { t } from '../../i18n';
import { formatTime } from './feedModel.mjs';

function FeedSeekBarBase({
  immersiveView,
  displayTime = 0,
  duration,
  seekPercent = 0,
  timeStore,
  seekingRef,
  videoRef,
  commitSeek,
  seekByDelta,
}) {
  const wrapRef = useRef(null);
  const bufferRef = useRef(null);
  const fillRef = useRef(null);
  const thumbRef = useRef(null);
  const tipRef = useRef(null);
  const curTimeRef = useRef(null);
  const pendingRafRef = useRef(0);
  const lastPreviewRef = useRef({ pct: 0, sec: 0, showTip: false });
  const durationRef = useRef(duration);
  durationRef.current = duration;

  // 非拖拽态订阅 timeStore 直接写入 DOM，彻底避免每秒 4–15 次 React diff。
  useEffect(() => {
    if (!timeStore) return undefined;
    const apply = (sec) => {
      if (seekingRef.current) return;
      const dur = Number(durationRef.current) || 0;
      const clampedSec = Math.max(0, Number(sec) || 0);
      const pct = dur > 0 ? Math.min(100, Math.max(0, (clampedSec / dur) * 100)) : 0;
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${pct / 100})`;
      if (thumbRef.current) thumbRef.current.style.left = `${pct}%`;
      if (curTimeRef.current) curTimeRef.current.textContent = formatTime(clampedSec);
      if (wrapRef.current) {
        wrapRef.current.setAttribute('aria-valuenow', String(Math.round(clampedSec) || 0));
        wrapRef.current.setAttribute('aria-valuetext', `${formatTime(clampedSec)} / ${formatTime(dur)}`);
      }
    };
    apply(timeStore.get());
    return timeStore.subscribe(apply);
  }, [timeStore, duration, seekingRef]);

  // 拖拽/悬停期间用 rAF + DOM ref 直写样式，零 React state 更新，避免触发 RecommendFeed 整树重渲染。
  const flushPreview = () => {
    pendingRafRef.current = 0;
    const { pct, sec, showTip } = lastPreviewRef.current;
    const clampedPct = Math.min(100, Math.max(0, pct));
    if (tipRef.current) {
      if (showTip && duration > 0) {
        tipRef.current.classList.add('is-visible');
        tipRef.current.style.left = `${Math.min(97, Math.max(3, clampedPct))}%`;
        tipRef.current.textContent = formatTime(sec);
      } else {
        tipRef.current.classList.remove('is-visible');
      }
    }
    if (!seekingRef.current) return;
    if (fillRef.current) {
      fillRef.current.style.transform = `scaleX(${clampedPct / 100})`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${clampedPct}%`;
    }
    if (curTimeRef.current) {
      curTimeRef.current.textContent = formatTime(sec);
    }
    if (wrapRef.current) {
      wrapRef.current.setAttribute('aria-valuenow', String(Math.round(sec) || 0));
      wrapRef.current.setAttribute('aria-valuetext', `${formatTime(sec)} / ${formatTime(duration)}`);
    }
  };

  const schedulePreview = (pct, sec, showTip) => {
    lastPreviewRef.current = { pct, sec, showTip };
    if (!pendingRafRef.current) {
      pendingRafRef.current = requestAnimationFrame(flushPreview);
    }
  };

  useEffect(() => () => {
    if (pendingRafRef.current) {
      cancelAnimationFrame(pendingRafRef.current);
      pendingRafRef.current = 0;
    }
  }, []);

  // 低频监听 video progress 事件直接更新已缓冲轨 DOM，零 React 重渲染。
  useEffect(() => {
    const video = videoRef?.current;
    const syncBuffered = () => {
      const el = bufferRef.current;
      if (!el) return;
      const v = videoRef?.current;
      const dur = Number(v?.duration) || duration || 0;
      let ratio = 0;
      if (v && v.buffered && v.buffered.length > 0 && dur > 0) {
        const cur = Number(v.currentTime) || 0;
        let end = 0;
        try {
          for (let i = 0; i < v.buffered.length; i += 1) {
            if (v.buffered.start(i) <= cur + 0.5 && v.buffered.end(i) >= end) {
              end = v.buffered.end(i);
            }
          }
          if (!end) end = v.buffered.end(v.buffered.length - 1);
        } catch { end = 0; }
        ratio = Math.min(1, Math.max(0, end / dur));
      }
      el.style.transform = `scaleX(${ratio})`;
    };
    syncBuffered();
    if (!video) return undefined;
    const events = ['progress', 'loadedmetadata', 'durationchange', 'emptied'];
    events.forEach(name => video.addEventListener(name, syncBuffered));
    return () => {
      events.forEach(name => video.removeEventListener(name, syncBuffered));
    };
  }, [videoRef, duration]);

  const calcRatioFromEvent = (track, clientX) => {
    const rect = track.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  return (
    <div className={`feed-cinema-seek-main${immersiveView ? ' is-immersive' : ''}`}>
      {immersiveView && (
        <span ref={curTimeRef} className="feed-cinema-seek-time">{formatTime(displayTime)}</span>
      )}
      <div
        ref={wrapRef}
        className="feed-cinema-seek-wrap relative w-full py-1.5 -my-1.5 cursor-pointer group select-none"
        role="slider"
        tabIndex={0}
        aria-label={t('播放进度')}
        aria-disabled={!duration || duration <= 0 ? 'true' : undefined}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration) || 0}
        aria-valuenow={Math.round(displayTime) || 0}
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
          if (!duration || seekingRef.current) return;
          const ratio = calcRatioFromEvent(event.currentTarget, event.clientX);
          schedulePreview(ratio * 100, ratio * duration, true);
        }}
        onPointerLeave={() => {
          if (!seekingRef.current) schedulePreview(lastPreviewRef.current.pct, lastPreviewRef.current.sec, false);
        }}
        onPointerDown={event => {
          if (!duration || duration <= 0) return;
          event.stopPropagation();
          const track = event.currentTarget;
          seekingRef.current = true;
          track.classList.add('is-seeking');
          let ratio = calcRatioFromEvent(track, event.clientX);
          let targetTime = ratio * duration;
          schedulePreview(ratio * 100, targetTime, true);
          const move = moveEvent => {
            ratio = calcRatioFromEvent(track, moveEvent.clientX);
            targetTime = ratio * duration;
            schedulePreview(ratio * 100, targetTime, true);
          };
          const up = upEvent => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            if (pendingRafRef.current) {
              cancelAnimationFrame(pendingRafRef.current);
              pendingRafRef.current = 0;
            }
            ratio = calcRatioFromEvent(track, upEvent.clientX);
            targetTime = ratio * duration;
            // 松手前立即把最终位置同步到 DOM，防止 commitSeek 到下帧之间回弹一帧。
            lastPreviewRef.current = { pct: ratio * 100, sec: targetTime, showTip: false };
            flushPreview();
            seekingRef.current = false;
            track.classList.remove('is-seeking');
            if (tipRef.current) tipRef.current.classList.remove('is-visible');
            commitSeek(targetTime, { immediate: true });
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
        }}
      >
        <div
          ref={tipRef}
          className="feed-cinema-seek-tip pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#17140f]/95 border border-[#2e281f] text-[11px] font-display tabular-nums text-[#f7f3ea] shadow-lg"
          style={{ left: '0%' }}
          aria-hidden="true"
        />
        <div className="studio-track feed-cinema-seek relative w-full rounded-[9999px] transition-transform duration-150">
          <div
            ref={bufferRef}
            className="absolute inset-0 rounded-[9999px] pointer-events-none"
            style={{ background: 'rgba(247, 243, 234, 0.22)', transform: 'scaleX(0)', transformOrigin: 'left center' }}
            aria-hidden="true"
          />
          <div
            ref={fillRef}
            className="feed-cinema-seek-fill absolute inset-0 rounded-[9999px] pointer-events-none"
            style={{ transform: `scaleX(${Math.max(0, Math.min(1, seekPercent / 100))})`, transformOrigin: 'left center' }}
          />
          <div
            ref={thumbRef}
            className="studio-thumb feed-cinema-thumb absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-[9999px] pointer-events-none transition-transform duration-150"
            style={{ left: `${seekPercent}%` }}
          />
        </div>
      </div>
      {immersiveView && <span className="feed-cinema-seek-time is-total">{formatTime(duration)}</span>}
    </div>
  );
}

export const FeedSeekBar = React.memo(FeedSeekBarBase);
export default FeedSeekBar;

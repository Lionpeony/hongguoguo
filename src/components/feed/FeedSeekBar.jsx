import React from 'react';
import { t } from '../../i18n';
import { formatTime } from './feedModel.mjs';

function FeedSeekBarBase({
  immersiveView,
  displayTime,
  duration,
  seekPercent,
  seeking,
  hoverProgress,
  seekingRef,
  videoRef,
  setSeeking,
  setTime,
  setHoverProgress,
  commitSeek,
  seekByDelta,
}) {
  return (
    <div className={`feed-cinema-seek-main${immersiveView ? ' is-immersive' : ''}`}>
      {immersiveView && <span className="feed-cinema-seek-time">{formatTime(displayTime)}</span>}
      <div
        className={`feed-cinema-seek-wrap relative w-full py-1.5 -my-1.5 cursor-pointer group select-none${seeking ? ' is-seeking' : ''}`}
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
          if (!duration) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
          setHoverProgress({ pct: ratio * 100, sec: ratio * duration });
        }}
        onPointerLeave={() => { if (!seekingRef.current) setHoverProgress(null); }}
        onPointerDown={event => {
          if (!duration || duration <= 0) return;
          event.stopPropagation();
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
            className="feed-cinema-seek-tip pointer-events-none absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#17140f]/95 border border-[#2e281f] text-[11px] font-display tabular-nums text-[#f7f3ea] shadow-lg"
            style={{ left: `${Math.min(97, Math.max(3, hoverProgress.pct))}%` }}
          >
            {formatTime(hoverProgress.sec)}
          </div>
        )}
        <div className="studio-track feed-cinema-seek relative w-full rounded-[9999px] transition-transform duration-150">
          <div
            className="feed-cinema-seek-fill absolute inset-0 rounded-[9999px] pointer-events-none"
            style={{ transform: `scaleX(${Math.max(0, Math.min(1, seekPercent / 100))})`, transformOrigin: 'left center' }}
          />
          <div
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

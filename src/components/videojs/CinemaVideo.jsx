import React, { useEffect, useRef, useState } from 'react';
import { I18nProvider, TimeSlider, VolumeSlider, createPlayer, useMediaAttach } from '@videojs/react';
import { bufferFeature, timeFeature, volumeFeature } from '@videojs/core/dom';
import { HTMLVideoAdapter } from '@videojs/media/dom';
import '@videojs/react/i18n/locales/zh-CN/register';
import { getLanguage, t } from '../../i18n';
import './cinema-videojs.css';

// 播放页的 Video.js 10 状态层：只接管时间、音量与缓冲状态，播放引擎仍是项目自己的 <video>
// 元素（含软件解码、换源、错误恢复），所以这里刻意不引入 source / playback 特性，
// 避免 Video.js 反向改写 src 或播放状态。
const { Player } = createPlayer({
  displayName: 'CinemaTimePlayer',
  features: [timeFeature, volumeFeature, bufferFeature],
});

const formatTime = seconds => {
  const value = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};

/**
 * 把已有的 HTMLVideoElement 交给 Video.js 的 HTMLVideoAdapter。
 * 元素本身、播放逻辑和事件监听都不动，Video.js 只是在外层维护一份可订阅的状态。
 */
export function AttachVideo({ videoRef, source, available }) {
  const setMedia = useMediaAttach();

  useEffect(() => {
    const element = videoRef.current;
    if (!setMedia || !element) return undefined;
    const adapter = new HTMLVideoAdapter();
    adapter.attach(element);
    setMedia(adapter);
    return () => {
      setMedia(null);
      adapter.detach();
    };
    // source 随片源/解码方式变化重新挂接，保证换元素后仍指向当前视频节点。
  }, [setMedia, videoRef, source, available]);

  return null;
}

export function CinemaTimeProvider({ children }) {
  const locale = getLanguage() === 'en' ? 'en' : 'zh-CN';
  return (
    <I18nProvider locale={locale}>
      <Player>{children}</Player>
    </I18nProvider>
  );
}

/** A · 放映厅的 1px 时间轴：轨道、缓冲、进度与 9px 纸白滑块（支持悬停预览与拖出/Esc 取消）。 */
export function CinemaTimeSlider({ duration = 0, disabled = false, videoRef = null }) {
  const [tip, setTip] = useState(null);
  const dragRef = useRef(null);

  const trackPointer = event => {
    if (!duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
    let cancelled = false;
    if (dragRef.current) {
      cancelled = Math.abs(event.clientY - dragRef.current.startY) > 48;
      dragRef.current.cancelled = cancelled;
    }
    setTip({ pct: ratio * 100, time: ratio * duration, cancelled });
  };

  const restoreSeek = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.cancelled && videoRef?.current && Number.isFinite(drag.startTime)) {
      try { videoRef.current.currentTime = drag.startTime; } catch (_) {}
    }
    setTip(null);
  };

  return (
    <TimeSlider.Root
      className="cinema-seek"
      label={t('播放进度')}
      disabled={disabled}
      onPointerDown={event => {
        if (disabled) return;
        dragRef.current = {
          startTime: videoRef?.current?.currentTime ?? null,
          startY: event.clientY,
          cancelled: false,
        };
      }}
      onPointerMove={trackPointer}
      onPointerUp={restoreSeek}
      onPointerCancel={restoreSeek}
      onLostPointerCapture={restoreSeek}
      onPointerLeave={() => { if (!dragRef.current) setTip(null); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && dragRef.current) {
          event.preventDefault();
          event.stopPropagation();
          dragRef.current.cancelled = true;
          restoreSeek();
        }
      }}
    >
      <TimeSlider.Track className="cinema-seek-track">
        <TimeSlider.Buffer className="cinema-seek-buffer" />
        <TimeSlider.Fill className="cinema-seek-fill" />
      </TimeSlider.Track>
      <TimeSlider.Thumb className="cinema-seek-thumb" />
      {tip && (
        <span className={`player-seek-tip${tip.cancelled ? ' is-cancel' : ''}`} style={{ left: `${tip.pct}%` }}>
          {tip.cancelled ? t('松手取消') : formatTime(tip.time)}
        </span>
      )}
    </TimeSlider.Root>
  );
}

/** 音量滑杆：纸白进度、静音时归零，悬停才显形。 */
export function CinemaVolumeSlider() {
  return (
    <VolumeSlider.Root className="cinema-vol" label={t('音量')}>
      <VolumeSlider.Track className="cinema-vol-track">
        <VolumeSlider.Fill className="cinema-vol-fill" />
      </VolumeSlider.Track>
      <VolumeSlider.Thumb className="cinema-vol-thumb" />
    </VolumeSlider.Root>
  );
}

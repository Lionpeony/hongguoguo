import { useCallback, useEffect, useRef } from 'react';

const RETRY_DELAYS_MS = [2000, 5000, 15000];

// 播放进度持久化：3 秒阈值、15 秒心跳、暂停/离开/切后台强制保存 + 失败退避重试。
// 只读取 loadedMediaRef 中已确认的当前片源，避免旧元素的 pause 覆盖新集断点。
export default function usePlaybackProgress({
  loadedMediaRef,
  mediaVersionRef,
  lastSavedRef,
  videoRef,
  floating,
}) {
  const retryQueueRef = useRef(new Map());
  const retryTimerRef = useRef(null);
  // 跳过片尾/自然结束后，resetPlayback 可能再用 ended=false 保存同一集；
  // 按集记住结束态，直到该集被回看或切到新集，避免“已看完”被覆盖。
  const endedMemoryRef = useRef({ key: '', time: 0, ended: false, completed: false });

  const flushRetries = useCallback(() => {
    clearTimeout(retryTimerRef.current);
    const entries = [...retryQueueRef.current.entries()];
    if (!entries.length) return;
    entries.forEach(([key, entry]) => {
      window.electronAPI.savePlaybackPosition(entry.seriesId, entry.vidIndex, entry.seconds, entry.metadata)
        .then((res) => {
          if (res?.success !== false) {
            retryQueueRef.current.delete(key);
            return;
          }
          if (entry.attempt >= RETRY_DELAYS_MS.length) { retryQueueRef.current.delete(key); return; }
          const delay = RETRY_DELAYS_MS[entry.attempt++];
          retryTimerRef.current = setTimeout(flushRetries, delay);
        })
        .catch(() => {
          if (entry.attempt >= RETRY_DELAYS_MS.length) { retryQueueRef.current.delete(key); return; }
          const delay = RETRY_DELAYS_MS[entry.attempt++];
          retryTimerRef.current = setTimeout(flushRetries, delay);
        });
    });
  }, []);

  const persistPosition = useCallback((force = false, ended = false, completed = false) => {
    const media = loadedMediaRef.current;
    if (!media?.played || media.version !== mediaVersionRef.current) return;
    // SoftwareVideo destroys the element's currentTime accessor on unmount.
    if (media.element.__softwareDestroyed) return;
    const seconds = media.element.currentTime;
    if (!Number.isFinite(seconds) || seconds < 0) return;
    if (!force && Math.abs(seconds - lastSavedRef.current) < 3) return;
    lastSavedRef.current = seconds;
    const key = `${media.seriesId}:${media.vidIndex}`;
    const memory = endedMemoryRef.current;
    const sameEpisode = memory.key === key && memory.time > 0 && seconds >= memory.time - 2;
    const endedNow = ended || media.element.ended === true || (sameEpisode && memory.ended);
    const completedNow = completed === true || (sameEpisode && memory.completed);
    if (endedNow || completedNow) {
      endedMemoryRef.current = {
        key,
        time: Math.max(seconds, sameEpisode ? memory.time : seconds),
        ended: endedNow,
        completed: completedNow,
      };
    } else if (memory.key !== key || memory.time > 0) {
      endedMemoryRef.current = { key: '', time: 0, ended: false, completed: false };
    }
    const metadata = { duration: media.element.duration, ended: endedNow, ...(completedNow ? { completed: true } : {}) };
    const enqueueRetry = () => {
      const key = `${media.seriesId}:${media.vidIndex}`;
      retryQueueRef.current.set(key, { seriesId: media.seriesId, vidIndex: media.vidIndex, seconds, metadata, attempt: 0 });
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(flushRetries, RETRY_DELAYS_MS[0]);
    };
    window.electronAPI.savePlaybackPosition(media.seriesId, media.vidIndex, seconds, metadata)
      .then((res) => {
        if (res?.success === false) enqueueRetry();
        else retryQueueRef.current.delete(`${media.seriesId}:${media.vidIndex}`);
      })
      .catch(enqueueRetry);
  }, [loadedMediaRef, mediaVersionRef, lastSavedRef, flushRetries]);

  useEffect(() => {
    const onOnline = () => flushRetries();
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(retryTimerRef.current);
      window.removeEventListener('online', onOnline);
    };
  }, [flushRetries]);

  // 切后台/最小化时暂停并落盘；画中画或悬浮播放时不打断。
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden || document.pictureInPictureElement || floating) return;
      persistPosition(true);
      videoRef.current?.pause();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [persistPosition, floating, videoRef]);

  // 离开页面、暂停和关闭窗口强制保存最后一秒。
  useEffect(() => {
    const timer = setInterval(persistPosition, 15000);
    const save = () => persistPosition(true);
    window.addEventListener('beforeunload', save);
    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', save);
      save();
    };
  }, [persistPosition]);

  return persistPosition;
}

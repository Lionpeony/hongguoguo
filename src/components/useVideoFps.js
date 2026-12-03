import { useEffect, useState } from 'react';

/**
 * 实时统计视频源解码帧率与补帧输出帧率。
 */
export default function useVideoFps(videoRef, { active = true, interpolated = false } = {}) {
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
      if (video.requestVideoFrameCallback) {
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
      rafId = requestAnimationFrame(tickRender);
    };

    if (video.requestVideoFrameCallback) vfcId = video.requestVideoFrameCallback(tickVideo);
    if (interpolated) rafId = requestAnimationFrame(tickRender);
    return () => {
      cancelled = true;
      if (vfcId !== null) video.cancelVideoFrameCallback?.(vfcId);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [videoRef, active, interpolated]);

  return fps;
}

import React, { useEffect, useState } from 'react';
import { findActiveSubtitleText } from './subtitleTracks.mjs';

export default function SubtitleOverlay({
  cues = null,
  videoRef = null,
  currentTime = null,
  bottomOffset = 96,
}) {
  const [liveTime, setLiveTime] = useState(0);

  useEffect(() => {
    if (!cues || !cues.length || currentTime != null) return undefined;
    const video = videoRef?.current;
    if (!video) return undefined;
    const sync = () => setLiveTime(Number(video.currentTime) || 0);
    sync();
    video.addEventListener('timeupdate', sync);
    video.addEventListener('seeked', sync);
    return () => {
      video.removeEventListener('timeupdate', sync);
      video.removeEventListener('seeked', sync);
    };
  }, [cues, videoRef, currentTime]);

  if (!cues || !cues.length) return null;
  const activeText = findActiveSubtitleText(cues, currentTime != null ? currentTime : liveTime);
  if (!activeText) return null;

  return (
    <div
      className="hg-subtitle-overlay pointer-events-none absolute left-1/2 -translate-x-1/2 z-20 max-w-[82%] text-center"
      style={{ bottom: bottomOffset, transition: 'bottom 200ms cubic-bezier(.23, 1, .32, 1)' }}
      aria-live="off"
    >
      <div
        style={{
          display: 'inline-block',
          padding: '6px 14px',
          borderRadius: 10,
          background: 'rgba(11, 9, 6, 0.78)',
          border: '1px solid rgba(231, 195, 101, 0.25)',
          color: '#F7F3EA',
          fontSize: 16,
          lineHeight: 1.5,
          fontWeight: 500,
          textShadow: '0 1px 3px rgba(0,0,0,0.85)',
          whiteSpace: 'pre-line',
        }}
      >
        {activeText}
      </div>
    </div>
  );
}

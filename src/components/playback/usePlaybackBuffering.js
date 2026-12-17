import { useCallback, useEffect, useRef, useState } from 'react';
import { PLAYBACK_BUDGET_MS } from './playbackStateMachine.mjs';

/**
 * 共享缓冲防抖 Hook：短暂 waiting 不闪烁转圈，超过阈值才展示缓冲态。
 */
export default function usePlaybackBuffering(delayMs = PLAYBACK_BUDGET_MS.BUFFERING_DEBOUNCE) {
  const [buffering, setBuffering] = useState(false);
  const bufferingRef = useRef(false);
  bufferingRef.current = buffering;
  const timerRef = useRef(null);

  const clearBuffering = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setBuffering(false);
  }, []);

  const scheduleBuffering = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setBuffering(true);
    }, delayMs);
  }, [delayMs]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return { buffering, bufferingRef, clearBuffering, scheduleBuffering };
}

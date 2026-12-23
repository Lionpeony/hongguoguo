import { useEffect, useState } from 'react';

// 轻量进退场状态 Hook：关闭时保留挂载 exitMs 完成退场动画，兼容 prefers-reduced-motion。
export default function useAnimatedPresence(open, exitMs = 135) {
  const [mounted, setMounted] = useState(Boolean(open));
  const [state, setState] = useState(open ? 'open' : 'closed');

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState('open');
      return undefined;
    }
    if (!mounted) return undefined;
    let reduceMotion = false;
    try {
      reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    } catch {
      reduceMotion = false;
    }
    if (reduceMotion || exitMs <= 0) {
      setState('closed');
      setMounted(false);
      return undefined;
    }
    setState('closed');
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return { mounted, state };
}

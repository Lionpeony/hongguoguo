import { useCallback, useState } from 'react';

/**
 * 通用视图偏好持久化 Hook（如 list / grid）。
 * 在 localStorage 不可用或被禁用时自动降级为内存态。
 */
export default function useViewModePreference(storageKey, defaultMode = 'list', allowedModes = ['list', 'grid']) {
  const [mode, setModeState] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return allowedModes.includes(saved) ? saved : defaultMode;
    } catch {
      return defaultMode;
    }
  });

  const setMode = useCallback((next) => {
    if (!allowedModes.includes(next)) return;
    setModeState(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {}
  }, [storageKey, allowedModes]);

  return [mode, setMode];
}

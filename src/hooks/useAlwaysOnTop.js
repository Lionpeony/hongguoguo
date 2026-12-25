import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { t } from '../i18n';

/**
 * 窗口置顶状态 Hook：
 * 复用 Rust 端已注册的 getAlwaysOnTop / setAlwaysOnTop IPC，
 * 支持乐观更新、失败回滚与窗口重新聚焦时校准。
 */
export default function useAlwaysOnTop() {
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pending, setPending] = useState(false);

  const sync = useCallback(() => {
    const getter = window.electronAPI?.getAlwaysOnTop;
    if (typeof getter !== 'function') return undefined;
    let active = true;
    Promise.resolve(getter())
      .then((value) => {
        if (active) setAlwaysOnTop(Boolean(value));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const cleanup = sync();
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return cleanup;
    }
    const onFocus = () => { sync(); };
    window.addEventListener('focus', onFocus);
    return () => {
      cleanup?.();
      window.removeEventListener('focus', onFocus);
    };
  }, [sync]);

  const toggleAlwaysOnTop = useCallback(async () => {
    const setter = window.electronAPI?.setAlwaysOnTop;
    if (typeof setter !== 'function' || pending) return;
    const prev = alwaysOnTop;
    const next = !prev;
    setAlwaysOnTop(next);
    setPending(true);
    try {
      const confirmed = await setter(next);
      setAlwaysOnTop(Boolean(confirmed));
    } catch (err) {
      setAlwaysOnTop(prev);
      toast(t(err?.message || '切换窗口置顶失败'), { duration: 2400 });
    } finally {
      setPending(false);
    }
  }, [alwaysOnTop, pending]);

  return { alwaysOnTop, pending, toggleAlwaysOnTop };
}

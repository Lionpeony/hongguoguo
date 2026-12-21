import { useEffect, useSyncExternalStore } from 'react';
import { BUILTIN_MEDIA_SOURCES, createMediaSourcesStore } from './mediaSourcesModel.mjs';

const api = typeof window !== 'undefined' ? window.electronAPI : null;
const store = createMediaSourcesStore(() => api?.getMediaSources
  ? api.getMediaSources() : Promise.resolve({ success: true, sources: BUILTIN_MEDIA_SOURCES }));
if (typeof window !== 'undefined') {
  window.addEventListener('custom-sources-changed', () => store.refresh(true));
  try { api?.onMediaSourcesChanged?.(() => store.refresh(true)); } catch { /* 事件桥不可用时仅依赖手动刷新 */ }
}

export function notifyMediaSourcesChanged() {
  window.dispatchEvent(new Event('custom-sources-changed'));
}
export default function useMediaSources() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => { store.refresh(); }, []);
  return state;
}

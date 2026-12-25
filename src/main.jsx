// 红果短剧：界面入口。
import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { queryClient } from './lib/queryClient';
import './index.css';
import './components/workbench.css';
import './tokens.css';
import './components/studio-gold.css';
import './components/design-system.css';
import { initializePosterSize } from './theme';
import { installIpcCache } from './ipcCache';

import { initializeLanguage } from './i18n';

installIpcCache();
initializePosterSize();

// 先渲染首屏，语言信息并行异步初始化：避免首帧前等待一次 getAppInfo IPC。
ReactDOM.createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={queryClient}>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
    <Toaster
      theme="dark"
      position="bottom-center"
      closeButton={false}
      toastOptions={{
        style: {
          background: 'var(--surface-panel, #141418)',
          color: 'var(--text-primary, #f5f5f7)',
          border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.10))',
          borderRadius: '12px',
          fontFamily: 'var(--v4-font-ui, "Noto Sans SC", system-ui, sans-serif)',
        },
      }}
    />
  </QueryClientProvider>
);
try {
  performance.mark('hg:react_mounted');
  if (import.meta.env?.DEV) console.log('[BootR] react mounted', Math.round(performance.now()));
} catch (_) {}
initializeLanguage();

// 首帧渲染完成（或 8s 兜底）后再串行错峰预加载其余页面的懒加载分块：
// 避免启动后 2.5s 同时编译 6 个模块与首屏视频解码争抢 CPU。
const PAGE_CHUNK_LOADERS = [
  () => import('./components/Browse'),
  () => import('./components/Rankings'),
  () => import('./components/WatchHistory'),
  () => import('./components/ReleaseCalendar'),
  () => import('./components/Settings'),
  () => import('./components/AccountManagement'),
];
let chunksStarted = false;
let fallbackChunkTimer = null;
const preloadNextChunk = (index = 0) => {
  if (index >= PAGE_CHUNK_LOADERS.length) return;
  const run = () => {
    try { PAGE_CHUNK_LOADERS[index]().catch(() => {}); } catch { /* 预加载失败不影响正常按需加载 */ }
    setTimeout(() => preloadNextChunk(index + 1), 400);
  };
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    setTimeout(run, 120);
  }
};
const startChunkPreload = () => {
  if (chunksStarted) return;
  chunksStarted = true;
  clearTimeout(fallbackChunkTimer);
  window.removeEventListener('hg:first-frame', startChunkPreload);
  setTimeout(() => preloadNextChunk(0), 300);
};
if (typeof window !== 'undefined') {
  window.addEventListener('hg:first-frame', startChunkPreload, { once: true });
  fallbackChunkTimer = setTimeout(startChunkPreload, 8000);
}

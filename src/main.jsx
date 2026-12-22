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
          background: '#17140f',
          color: '#f7f3ea',
          border: '1px solid #2e281f',
          borderRadius: '12px',
          fontFamily: 'var(--v4-font-ui, "Noto Sans SC", system-ui, sans-serif)',
        },
      }}
    />
  </QueryClientProvider>
);
try { if (import.meta.env?.DEV) console.log('[BootR] react mounted', Math.round(performance.now())); } catch (_) {}
initializeLanguage();

// 首屏稳定后在空闲时预加载其余页面的懒加载分块：避免第一次切到片库/榜单/新剧/追剧/账号/设置时
// 才去拉取并编译模块，把切页时的卡顿提前到空闲阶段消化。
const preloadPageChunks = () => {
  [
    () => import('./components/Browse'),
    () => import('./components/Rankings'),
    () => import('./components/ReleaseCalendar'),
    () => import('./components/WatchHistory'),
    () => import('./components/AccountManagement'),
    () => import('./components/Settings'),
  ].forEach(load => { try { load().catch(() => {}); } catch { /* 预加载失败不影响正常按需加载 */ } });
};
const scheduleChunkPreload = () => {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => preloadPageChunks(), { timeout: 5000 });
  } else {
    preloadPageChunks();
  }
};
setTimeout(scheduleChunkPreload, 2500);

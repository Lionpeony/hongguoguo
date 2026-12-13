// 红果短剧 8.5 正式版：界面入口；发行记录与验证范围见 docs/release-8.5.md。
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';
import './components/workbench.css';
import 'open-props/open-props.min.css';
import '@radix-ui/colors/slate.css';
import '@radix-ui/colors/tomato.css';
import './tokens.css';
import './components/studio-gold.css';
import './components/design-system.css';
import { initializePosterSize } from './theme';

import { initializeLanguage } from './i18n';

initializePosterSize();

// 先渲染首屏，语言信息并行异步初始化：避免首帧前等待一次 getAppInfo IPC。
ReactDOM.createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
try { console.log('[BootR] react mounted', Math.round(performance.now())); } catch (_) {}
initializeLanguage();

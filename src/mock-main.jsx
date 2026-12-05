import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { initializeLanguage } from './i18n';
import WatchHistory from './components/WatchHistory';
import DesignFeed from './components/DesignFeed';
import SeriesDetail from './components/SeriesDetail';

// 仅本地可视化预览：?page=recommend|detail|history
const page = new URLSearchParams(location.search).get('page') || 'recommend';

const PAGES = {
  recommend: () => <DesignFeed onNavigate={() => {}} />,
  detail: () => <SeriesDetail onNavigate={() => {}} />,
  history: () => (
    <div className="glass-discover-mode app-layout layout-landscape" style={{ height: '100vh', display: 'flex' }}>
      <div className="glass-app-shell" style={{ flex: 1 }}>
        <div className="glass-main-window glass-panel" style={{ flex: 1 }}>
          <main className="main-content" style={{ overflowY: 'auto' }}>
            <WatchHistory active hasActivePlayer={false} onOpenPlayer={() => {}} onNavigate={() => {}} />
          </main>
        </div>
      </div>
    </div>
  ),
};

const target = PAGES[page] || PAGES.recommend;

initializeLanguage().then(() => {
  // 不用 StrictMode，避免设计页内联脚本在开发态重复绑定
  ReactDOM.createRoot(document.getElementById('root')).render(target());
});

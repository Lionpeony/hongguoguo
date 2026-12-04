import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { initializeLanguage } from './i18n';
import WatchHistory from './components/WatchHistory';

// 仅本地可视化预览用：按 ?page=history 直接渲染单页，绕过未 mock 的其它页面。
const page = new URLSearchParams(location.search).get('page') || 'history';

const PAGES = {
  history: () => <WatchHistory active hasActivePlayer={false} onOpenPlayer={() => {}} onNavigate={() => {}} />,
};

const target = PAGES[page] || PAGES.history;

initializeLanguage().then(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <div className="glass-discover-mode app-layout layout-landscape" style={{ height: '100vh', display: 'flex' }}>
        <div className="glass-app-shell" style={{ flex: 1 }}>
          <div className="glass-main-window glass-panel" style={{ flex: 1 }}>
            <main className="main-content" style={{ overflowY: 'auto' }}>{target()}</main>
          </div>
        </div>
      </div>
    </React.StrictMode>
  );
});

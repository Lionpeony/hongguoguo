import { Msi } from "../msi";
import React, { useEffect, useState } from 'react';
import './studio.css';

export const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '');

// Windows 窗口控制组：贴右上角 46×32 热区，最大化/还原随窗口状态切换。
export function StudioWindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isWindows) return undefined;
    let active = true;
    const sync = () => {
      Promise.resolve(window.electronAPI?.windowControl?.('isMaximized'))
        .then(value => { if (active) setMaximized(Boolean(value)); })
        .catch(() => {});
    };
    sync();
    window.addEventListener('resize', sync);
    return () => { active = false; window.removeEventListener('resize', sync); };
  }, []);
  if (!isWindows) return null;
  const control = action => window.electronAPI?.windowControl?.(action);
  const toggleMaximize = () => {
    control('maximize');
    Promise.resolve(window.electronAPI?.windowControl?.('isMaximized'))
      .then(value => setMaximized(Boolean(value)))
      .catch(() => {});
  };
  return (
    <div className="studio-win-controls studio-no-drag" data-purpose="studio-window-controls">
      <button type="button" aria-label="最小化" title="最小化" className="studio-win-btn" onClick={() => control('minimize')}>
        <svg className="studio-win-glyph" width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" aria-hidden="true">
          <line x1="0.75" y1="5.5" x2="10.25" y2="5.5" />
        </svg>
      </button>
      <button type="button" aria-label={maximized ? '还原' : '最大化'} title={maximized ? '还原' : '最大化'} className="studio-win-btn" onClick={toggleMaximize}>
        {maximized
          ? (
            <svg className="studio-win-glyph" width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round" aria-hidden="true">
              <rect x="0.75" y="2.75" width="7.5" height="7.5" rx="1" />
              <path d="M2.75 2.75V1.75a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H8.25" />
            </svg>
          )
          : (
            <svg className="studio-win-glyph" width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round" aria-hidden="true">
              <rect x="0.75" y="0.75" width="9.5" height="9.5" rx="1.25" />
            </svg>
          )}
      </button>
      <button type="button" aria-label="关闭" title="关闭" className="studio-win-btn is-close" onClick={() => control('close')}>
        <svg className="studio-win-glyph" width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" aria-hidden="true">
          <path d="M1 1L10 10M10 1L1 10" />
        </svg>
      </button>
    </div>
  );
}

// 右侧 344px 挤压式剧场侧栏。关闭时不渲染内容，避免隐藏控件被 Tab 聚焦。
export default function TheaterDock({ open, label, className = '', children }) {
  return (
    <aside
      aria-label={label}
      className={`studio-theater-dock shrink-0 h-full bg-[#0e0c08] border-l border-[#2e281f] flex flex-col z-30 ${open ? 'is-open' : ''} ${className}`}
    >
      <div className="w-[344px] h-full min-h-0 flex flex-col">{open ? children : null}</div>
    </aside>
  );
}

// 顶部居中的毛玻璃胶囊 Toast。
export function StudioToast({ text, visible, action }) {
  return (
    <div className={`studio-toast ${visible && text ? 'is-visible' : ''}`} role="status" aria-live="polite">
      <div>
        {text}
        {action}
      </div>
    </div>
  );
}

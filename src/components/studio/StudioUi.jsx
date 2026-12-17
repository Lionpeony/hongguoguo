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
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /></svg>
      </button>
      <button type="button" aria-label={maximized ? '还原' : '最大化'} title={maximized ? '还原' : '最大化'} className="studio-win-btn" onClick={toggleMaximize}>
        {maximized
          ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="4" width="12" height="12" rx="1.5" /><path d="M16 20H5a1 1 0 0 1-1-1V8" /></svg>
          : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /></svg>}
      </button>
      <button type="button" aria-label="关闭" title="关闭" className="studio-win-btn is-close" onClick={() => control('close')}>
        <Msi className="material-symbols-outlined text-[16px]" aria-hidden="true">close</Msi>
      </button>
    </div>
  );
}

// 右侧 344px 挤压式剧场侧栏。关闭时不渲染内容，避免隐藏控件被 Tab 聚焦。
export default function TheaterDock({ open, label, className = '', children }) {
  return (
    <aside
      aria-label={label}
      className={`studio-theater-dock shrink-0 h-full bg-[#0e0e12]/95 backdrop-blur-2xl border-l border-white/[0.08] flex flex-col z-30 ${open ? 'is-open' : ''} ${className}`}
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

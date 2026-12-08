import { Msi } from "../msi";
import React from 'react';
import './studio.css';

export const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '');

// 与 Stitch 原型一致的窗口控制组（仅 Windows；macOS 使用系统交通灯）。
export function StudioWindowControls() {
  if (!isWindows) return null;
  const control = action => window.electronAPI?.windowControl?.(action);
  const base = 'w-[28px] h-[28px] rounded-[9999px] flex items-center justify-center text-white/60 hover:text-white transition-colors cursor-pointer';
  return (
    <div className="flex items-center gap-2 studio-no-drag" data-purpose="studio-window-controls">
      <button type="button" aria-label="最小化" title="最小化" className={`${base} hover:bg-white/[0.12]`} onClick={() => control('minimize')}>
        <Msi className="material-symbols-outlined text-[16px]">remove</Msi>
      </button>
      <button type="button" aria-label="全屏窗口" title="全屏窗口" className={`${base} hover:bg-white/[0.12]`} onClick={() => control('maximize')}>
        <Msi className="material-symbols-outlined text-[15px]">crop_square</Msi>
      </button>
      <button type="button" aria-label="关闭" title="关闭" className={`${base} hover:bg-[var(--cinema-accent)]/80`} onClick={() => control('close')}>
        <Msi className="material-symbols-outlined text-[16px]">close</Msi>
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

import { Msi } from "../msi";
import React from 'react';
import { t } from '../../i18n';

// 红果 · STUDIO 发现页顶栏：居中搜索 + 通知 + Windows 窗口控制（设置统一收口在左侧悬浮栏）。
export default function DiscoverTopBar({
  subtitle = '发现片库 / 精选剧场',
  searchInputRef,
  query = '',
  onQueryChange,
  onSearchSubmit,
  onClearQuery,
  onNavigate,
  placeholder = '搜索短剧、导演、演员或题材...',
  isMac = false,
  isWin = false,
  onWindowControl,
}) {
  const shortcut = isMac ? '⌘K' : 'Ctrl+K';
  const [headline, ...detailParts] = String(subtitle || '').split(' / ');
  const detail = detailParts.join(' / ');
  return (
    <header className="discover-top-bar sticky top-0 z-30 w-full shrink-0">
      <div className="discover-top-bar-inner w-full max-w-[1760px] mx-auto">
        <div className="discover-top-meta">
          <strong>{headline}</strong>
          {detail && <span title={detail}>{detail}</span>}
        </div>

        <form className="hg-header-search discover-top-search" onSubmit={onSearchSubmit} role="search">
          <div className="relative flex items-center group">
            <Msi className="material-symbols-outlined absolute left-4 text-white/40 group-focus-within:text-white/80 transition-colors text-[19px]" aria-hidden="true">search</Msi>
            <input
              ref={searchInputRef}
              type="text"
              className="w-full bg-white/[0.04] hover:bg-white/[0.07] focus:bg-white/[0.08] text-white/90 placeholder:text-white/35 text-sm pl-11 pr-14 rounded-full border border-white/10 hover:border-white/20 focus:border-white/30 focus:outline-none transition-all duration-200"
              aria-label={t(placeholder)}
              placeholder={t(placeholder)}
              value={query}
              onChange={(event) => onQueryChange?.(event.target.value)}
            />
            {query ? (
              <button
                type="button"
                className="absolute right-2.5 w-5 h-5 rounded-[12px] bg-white/10 hover:bg-white/20 text-white/70 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                aria-label={t('清空搜索')}
                onClick={onClearQuery}
              >
                <Msi className="material-symbols-outlined text-[14px]" aria-hidden="true">close</Msi>
              </button>
            ) : (
              <kbd className="hidden sm:inline-flex items-center px-2 py-0.5 text-[11px] font-display text-white/45 bg-white/[0.06] rounded-lg border border-white/[0.06] absolute right-3 pointer-events-none">{shortcut}</kbd>
            )}
          </div>
        </form>

        <div className="discover-top-actions">
          <button
            type="button"
            className="discover-top-icon"
            aria-label={t('通知')}
            title={t('通知')}
            onClick={() => onNavigate?.('calendar')}
          >
            <Msi className="material-symbols-outlined text-[20px]" aria-hidden="true">notifications</Msi>
            <span className="discover-top-dot" aria-hidden="true" />
          </button>
          {isWin && (
            <>
              <span className="discover-top-divider" aria-hidden="true" />
              <div className="glass-win-controls is-minimal" data-purpose="window-controls">
                <button type="button" className="glass-win-btn" aria-label={t('最小化')} title={t('最小化')} onClick={() => onWindowControl?.('minimize')}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                </button>
                <button type="button" className="glass-win-btn" aria-label={t('最大化')} title={t('最大化')} onClick={() => onWindowControl?.('maximize')}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5" /></svg>
                </button>
                <button type="button" className="glass-win-btn is-close" aria-label={t('关闭')} title={t('关闭')} onClick={() => onWindowControl?.('close')}>
                  <Msi className="material-symbols-outlined text-[15px]" aria-hidden="true">close</Msi>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

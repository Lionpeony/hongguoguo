import React from 'react';
import { t } from '../../i18n';

// 红果 · STUDIO 发现页顶栏（定稿版）：面包屑 + 居中搜索 + 通知/设置 + Windows 窗口控制。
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
  const [section, ...rest] = String(subtitle).split(' / ');
  const shortcut = isMac ? '⌘K' : 'Ctrl+K';
  return (
    <header className="bg-[#0e0e0e]/60 backdrop-blur-md sticky top-0 z-30 w-full border-b border-white/[0.05] shrink-0">
      <div className="flex justify-between items-center w-full px-6 md:px-7 py-3 max-w-[1760px] mx-auto gap-6">
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden md:flex items-center gap-2 text-sm">
            <span className="text-white font-semibold">{t(section)}</span>
            <span className="text-white/25">/</span>
            <span className="text-white/50">{t(rest.join(' / '))}</span>
          </div>
        </div>

        <form className="hg-header-search flex-1 max-w-lg mx-auto" onSubmit={onSearchSubmit} role="search">
          <div className="relative flex items-center group">
            <span className="material-symbols-outlined absolute left-4 text-white/40 group-focus-within:text-white/80 transition-colors text-[20px]" aria-hidden="true">search</span>
            <input
              ref={searchInputRef}
              type="text"
              className="w-full bg-white/[0.04] hover:bg-white/[0.07] focus:bg-white/[0.08] text-white/90 placeholder:text-white/35 text-sm pl-11 pr-14 py-1.5 rounded-full border border-white/10 hover:border-white/20 focus:border-white/30 focus:outline-none transition-all duration-200"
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
                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">close</span>
              </button>
            ) : (
              <kbd className="hidden sm:inline-flex items-center px-2 py-0.5 text-[11px] font-display text-white/45 bg-white/[0.06] rounded-lg border border-white/[0.06] absolute right-3 pointer-events-none">{shortcut}</kbd>
            )}
          </div>
        </form>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            className="p-2 rounded-[12px] text-white/55 hover:text-white hover:bg-white/[0.07] transition-all duration-200 relative cursor-pointer"
            aria-label={t('通知')}
            title={t('通知')}
            onClick={() => onNavigate?.('calendar')}
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">notifications</span>
            <span className="w-1.5 h-1.5 rounded-[9999px] bg-[#E50914] absolute top-2 right-2" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="p-2 rounded-[12px] text-white/55 hover:text-white hover:bg-white/[0.07] transition-all duration-200 cursor-pointer"
            aria-label={t('设置')}
            title={t('设置')}
            onClick={() => onNavigate?.('settings')}
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">settings</span>
          </button>
          {isWin && (
            <>
              <span className="w-px h-4 bg-white/10 mx-1" aria-hidden="true" />
              <div className="glass-win-controls is-minimal" data-purpose="window-controls">
                <button type="button" className="glass-win-btn" aria-label={t('最小化')} title={t('最小化')} onClick={() => onWindowControl?.('minimize')}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                </button>
                <button type="button" className="glass-win-btn" aria-label={t('最大化')} title={t('最大化')} onClick={() => onWindowControl?.('maximize')}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5" /></svg>
                </button>
                <button type="button" className="glass-win-btn is-close" aria-label={t('关闭')} title={t('关闭')} onClick={() => onWindowControl?.('close')}>
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">close</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

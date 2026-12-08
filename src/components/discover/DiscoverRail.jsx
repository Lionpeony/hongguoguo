import { Msi } from "../msi";
import React from 'react';
import { t } from '../../i18n';

// 红果 · STUDIO 放映室左栏：4 个内容入口 + 2 个工具入口，当前项用 2px 红线标记。
const RAIL_ITEMS = [
  { id: 'recommend', label: '推荐', icon: 'recommend' },
  { id: 'browse', label: '片库', icon: 'explore' },
  { id: 'rankings', label: '榜单', icon: 'local_fire_department' },
  { id: 'history', label: '追剧', icon: 'history' },
  { divider: true },
  { id: 'account', label: '账号', icon: 'person' },
  { id: 'settings', label: '设置', icon: 'settings' },
];

const tooltipClass = 'pointer-events-none opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 delay-150 absolute left-[calc(100%+12px)] px-2.5 py-1 rounded-[10px] bg-[#18181c]/90 backdrop-blur-xl border border-white/[0.08] text-[11px] font-medium text-white/95 whitespace-nowrap shadow-xl z-50';

export default function DiscoverRail({ page, onNavigate, onPrefetch, onCancelPrefetch }) {
  return (
    <aside className="studio-rail flex flex-col items-center justify-between shrink-0 z-40 w-[76px] py-3 h-full relative" aria-label={t('主导航栏')}>
      <button
        type="button"
        aria-label="红果 · STUDIO"
        title="红果 · STUDIO"
        onClick={() => onNavigate?.('recommend')}
        className="studio-brand group relative w-9 h-9 rounded-[12px] flex items-center justify-center hover:scale-[1.03] transition-transform cursor-pointer shrink-0"
      >
        <span className="font-display font-bold text-[15px] tracking-tighter text-white">H<span className="text-white/65 text-[11px]">S</span></span>
        <span className={tooltipClass}>红果 · STUDIO</span>
      </button>

      <nav className="studio-rail-capsule flex flex-col items-center gap-0.5 py-1" aria-label={t('主导航')}>
        {RAIL_ITEMS.map((item, index) => {
          if (item.divider) return <div key={`divider-${index}`} className="studio-hairline my-1.5" aria-hidden="true" />;
          const active = page === item.id || (item.id === 'history' && page === 'calendar');
          return (
            <button
              key={item.id}
              type="button"
              className={`studio-rail-item group relative flex items-center justify-center w-10 h-10 rounded-[10px] transition-colors cursor-pointer ${active
                ? 'text-white'
                : 'text-white/55 hover:text-white hover:bg-white/[0.06]'}`}
              aria-label={t(item.label)}
              aria-current={active ? 'page' : undefined}
              onMouseEnter={() => onPrefetch?.(item.id)}
              onMouseLeave={() => onCancelPrefetch?.()}
              onFocus={() => onPrefetch?.(item.id)}
              onClick={() => onNavigate?.(item.id)}
            >
              <Msi
                className={`material-symbols-outlined text-[21px] ${active ? '' : 'studio-etch'}`}
                aria-hidden="true"
                style={{ fontVariationSettings: active ? "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24" : "'FILL' 0, 'wght' 350, 'GRAD' 0, 'opsz' 24" }}
              >{item.icon}</Msi>
              <span className={tooltipClass}>{t(item.label)}</span>
            </button>
          );
        })}
      </nav>

      {/* 底部保留与旧续播卡同高的空槽，避免导航在 space-between 下整体下移。 */}
      <div className="hg-rail-bottom w-full" aria-hidden="true" />
    </aside>
  );
}

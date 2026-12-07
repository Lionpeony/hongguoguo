import React from 'react';
import { t } from '../../i18n';

// 追剧枢纽的四个视图：两个来自观看记录，两个来自收藏与预约。
export const FOLLOW_TABS = [
  { id: 'following', label: '继续观看' },
  { id: 'history', label: '观看历史' },
  { id: 'favorites', label: '收藏' },
  { id: 'reservations', label: '预约' },
];

export default function FollowHubHeader({ active, onSelect, actions = null, subtitle }) {
  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white tracking-tight m-0">{t('追剧')}</h1>
          <p className="text-xs md:text-sm text-white/50 mt-1 m-0">
            {subtitle || t('继续观看、收藏与预约，都在这里。')}
          </p>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
      </div>

      <div
        className="inline-flex self-start items-center p-1 rounded-full bg-white/[0.04] backdrop-blur-xl border border-white/[0.06]"
        role="tablist"
        aria-label={t('追剧视图')}
      >
        {FOLLOW_TABS.map((tab) => {
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`px-4 sm:px-5 py-1.5 rounded-full text-label-md font-label-md border transition-all duration-200 whitespace-nowrap cursor-pointer ${
                selected
                  ? 'bg-white/[0.12] text-white border-white/10'
                  : 'text-white/55 hover:text-white border-transparent'
              }`}
              onClick={() => onSelect?.(tab.id)}
            >
              {t(tab.label)}
            </button>
          );
        })}
      </div>
    </header>
  );
}

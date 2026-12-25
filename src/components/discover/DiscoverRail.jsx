import { Msi } from "../msi";
import React from 'react';
import { t } from '../../i18n';
import { Tooltip, TooltipProvider } from '../ui/Tooltip';

// 红果 · STUDIO 工作站左栏：发现（推荐/片库/榜单/新剧）与我的（唯一一级入口「追剧」）。
const DISCOVER_ITEMS = [
  { id: 'recommend', label: '推荐', icon: 'explore' },
  { id: 'gravity', label: '漫游', icon: 'casino' },
  { id: 'browse', label: '片库', icon: 'movie_filter' },
  { id: 'rankings', label: '榜单', icon: 'leaderboard' },
  { id: 'calendar', label: '新剧', icon: 'new_releases', followTab: 'new' },
];

const LIBRARY_ITEMS = [
  { id: 'history', label: '追剧', icon: 'bookmark', followTab: 'following' },
];

const FOOT_ITEMS = [
  { id: 'account', label: '账号', icon: 'person' },
  { id: 'settings', label: '设置', icon: 'settings' },
];

function isActive(item, page, followTab) {
  if (item.followTab === 'new') {
    return page === 'calendar' && followTab === 'new';
  }
  if (item.id === 'history') {
    return page === 'history' || (page === 'calendar' && followTab !== 'new');
  }
  return page === item.id;
}

function RailItem({ item, active, onNavigate, onPrefetch, onCancelPrefetch }) {
  return (
    <Tooltip content={t(item.label)} side="right" sideOffset={12}>
      <button
        type="button"
        className="studio-rail-item group relative"
        aria-label={t(item.label)}
        aria-current={active ? 'page' : undefined}
        onMouseEnter={() => onPrefetch?.(item.id)}
        onMouseLeave={() => onCancelPrefetch?.()}
        onFocus={() => onPrefetch?.(item.id)}
        onClick={() => onNavigate?.(item.id, item.followTab ? { followTab: item.followTab } : undefined)}
      >
        <Msi aria-hidden="true">{item.icon}</Msi>
        <span className="studio-rail-text">{t(item.label)}</span>
      </button>
    </Tooltip>
  );
}

function RailGroup({ items, page, followTab, onNavigate, onPrefetch, onCancelPrefetch }) {
  return items.map((item) => (
    <RailItem
      key={`${item.id}:${item.followTab || ''}`}
      item={item}
      active={isActive(item, page, followTab)}
      onNavigate={onNavigate}
      onPrefetch={onPrefetch}
      onCancelPrefetch={onCancelPrefetch}
    />
  ));
}

export default function DiscoverRail({ page, followTab = 'favorites', onNavigate, onPrefetch, onCancelPrefetch }) {
  const groupProps = { page, followTab, onNavigate, onPrefetch, onCancelPrefetch };
  return (
    <TooltipProvider delayDuration={140} skipDelayDuration={100}>
      <aside className="studio-rail flex flex-col items-center shrink-0 z-40 h-full relative" aria-label={t('主导航栏')}>
        <nav className="studio-rail-nav" aria-label={t('主导航')}>
          <div className="studio-rail-group">
            <span className="studio-rail-label">{t('发现')}</span>
            <RailGroup items={DISCOVER_ITEMS} {...groupProps} />
          </div>
          <span className="studio-rail-divider" aria-hidden="true" />
          <div className="studio-rail-group">
            <span className="studio-rail-label">{t('我的')}</span>
            <RailGroup items={LIBRARY_ITEMS} {...groupProps} />
          </div>
          <div className="studio-rail-group studio-rail-foot">
            <RailGroup items={FOOT_ITEMS} {...groupProps} />
          </div>
        </nav>
      </aside>
    </TooltipProvider>
  );
}

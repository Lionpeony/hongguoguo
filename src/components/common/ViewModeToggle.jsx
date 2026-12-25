import React from 'react';
import { LayoutGrid, List } from 'lucide-react';
import { t } from '../../i18n';

/**
 * 通用「列表 / 瀑布流」视图切换器（复用工作站 .ws-tabs 凹槽分段风格）。
 */
export default function ViewModeToggle({ value = 'list', onChange, className = '' }) {
  const options = [
    { id: 'list', label: '列表', Icon: List },
    { id: 'grid', label: '瀑布流', Icon: LayoutGrid },
  ];
  return (
    <div
      className={`ws-tabs inline-flex items-center p-[3px] gap-[3px] rounded-full bg-[var(--surface-panel)] border border-[var(--border-subtle)] ${className}`.trim()}
      role="tablist"
      aria-label={t('视图切换')}
    >
      {options.map(({ id, label, Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={t(label)}
            className={`ws-tab inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              active
                ? 'is-active bg-white/[0.14] border border-white/[0.22] text-white'
                : 'text-white/65 hover:text-white'
            }`}
            onClick={() => onChange?.(id)}
          >
            <Icon size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>{t(label)}</span>
          </button>
        );
      })}
    </div>
  );
}

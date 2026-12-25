import React from 'react';
import { RotateCcw, ChevronUp } from 'lucide-react';
import { t } from '../../i18n';
import {
  DEFAULT_LOCAL_FILTERS,
  EPISODE_RANGE_OPTIONS,
  HEAT_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  countActiveLocalFilters,
} from './browseFilterModel.mjs';
import './BrowseFilterDrawer.css';

function FilterRow({ label, options, value, onSelect }) {
  return (
    <div className="hg-filter-drawer-row">
      <span className="hg-filter-drawer-label">{t(label)}</span>
      <div className="hg-filter-drawer-chips" role="group" aria-label={t(label)}>
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              className={`hg-filter-drawer-chip ${active ? 'is-active' : ''}`}
              onClick={() => onSelect(opt.id)}
            >
              {t(opt.label)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 可展开/收起的冷炭黑多维筛选面板：
 * 默认收起以保持片库首屏干净；仅对已加载片单执行纯前端即时组合过滤与排序。
 */
export default function BrowseFilterDrawer({
  open = false,
  filters = DEFAULT_LOCAL_FILTERS,
  onChange,
  onReset,
  onClose,
  totalCount = 0,
  filteredCount = 0,
}) {
  if (!open) return null;
  const activeCount = countActiveLocalFilters(filters);

  return (
    <section className="hg-filter-drawer" aria-label={t('多维筛选')}>
      <div className="hg-filter-drawer-head">
        <div className="hg-filter-drawer-title">
          <strong>{t('多维筛选')}</strong>
          <span className="hg-filter-drawer-hint">
            {t('当前页即时筛选')} · {filteredCount} / {totalCount}
          </span>
        </div>
        <div className="hg-filter-drawer-actions">
          {activeCount > 0 && (
            <button type="button" className="hg-filter-drawer-btn" onClick={onReset}>
              <RotateCcw size={13} aria-hidden="true" />
              <span>{t('重置')}</span>
            </button>
          )}
          <button type="button" className="hg-filter-drawer-btn" onClick={onClose}>
            <ChevronUp size={14} aria-hidden="true" />
            <span>{t('收起')}</span>
          </button>
        </div>
      </div>

      <div className="hg-filter-drawer-body">
        <FilterRow
          label="排序"
          options={SORT_OPTIONS}
          value={filters.sort}
          onSelect={(sort) => onChange?.({ ...filters, sort })}
        />
        <FilterRow
          label="状态"
          options={STATUS_OPTIONS}
          value={filters.status}
          onSelect={(status) => onChange?.({ ...filters, status })}
        />
        <FilterRow
          label="集数"
          options={EPISODE_RANGE_OPTIONS}
          value={filters.episodeRange}
          onSelect={(episodeRange) => onChange?.({ ...filters, episodeRange })}
        />
        <FilterRow
          label="热度"
          options={HEAT_OPTIONS}
          value={filters.minHeat}
          onSelect={(minHeat) => onChange?.({ ...filters, minHeat })}
        />
      </div>
    </section>
  );
}

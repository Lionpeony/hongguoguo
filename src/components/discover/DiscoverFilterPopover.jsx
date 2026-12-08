import { Msi } from "../msi";
import React, { useEffect, useRef } from 'react';
import { t } from '../../i18n';

// 发现页筛选行尾的「筛选」浮层：片源 / 线路 / 完结状态 / 摇一摇 / 刷新 / 来源页。
// 版式沿用 STUDIO 玻璃浮层：16px 圆角、white/10 描边、深色毛玻璃底。
export default function DiscoverFilterPopover({
  open,
  onToggle,
  onClose,
  completion = 'all',
  onCompletion,
  mediaSources = [],
  source = 'hongguo',
  onSource,
  catalogChannel = 'app',
  onChannel,
  showChannel = false,
  showSourcePage = false,
  onRandom,
  onRefresh,
  onShowSource,
  busy = false,
}) {
  const wrapRef = useRef(null);
  const hasExtra = completion !== 'all' || source !== 'hongguo' || (showChannel && catalogChannel === 'web');

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) onClose?.();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose?.(); }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose]);

  const pill = (active) => `hg-pop-pill ${active ? 'is-active' : ''}`;

  return (
    <div className="hg-filter-pop-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`hg-filter-trigger ${hasExtra ? 'has-extra' : ''}`}
        aria-label={t('筛选')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="discover-filter-popover"
        onClick={onToggle}
      >
        <Msi className="material-symbols-outlined" aria-hidden="true">tune</Msi>
        {t('筛选')}
        {hasExtra && <span className="hg-filter-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div className="hg-filter-pop" id="discover-filter-popover" role="dialog" aria-label={t('更多筛选')}>
          <div className="hg-pop-group">
            <span className="hg-pop-label">{t('完结状态')}</span>
            <div className="hg-pop-pills">
              {[['all', '全部'], ['completed', '已完结'], ['ongoing', '连载中']].map(([val, label]) => (
                <button key={val} type="button" className={pill(completion === val)} aria-pressed={completion === val} onClick={() => onCompletion?.(val)}>
                  {t(label)}
                </button>
              ))}
            </div>
          </div>

          {mediaSources.length > 1 && (
            <div className="hg-pop-group">
              <span className="hg-pop-label">{t('片源')}</span>
              <div className="hg-pop-pills">
                {mediaSources.map(({ id, label }) => (
                  <button key={id} type="button" className={pill(source === id)} aria-pressed={source === id} onClick={() => onSource?.(id)}>
                    {id.startsWith('custom:') ? label : t(label)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {showChannel && (
            <div className="hg-pop-group">
              <span className="hg-pop-label">{t('线路')}</span>
              <div className="hg-pop-pills">
                <button type="button" className={pill(catalogChannel === 'app')} aria-pressed={catalogChannel === 'app'} onClick={() => onChannel?.('app')}>{t('App 快速')}</button>
                <button type="button" className={pill(catalogChannel === 'web')} aria-pressed={catalogChannel === 'web'} onClick={() => onChannel?.('web')}>{t('官网')}</button>
              </div>
            </div>
          )}

          <div className="hg-pop-actions">
            <button type="button" className="hg-pop-action" onClick={onRandom}>
              <Msi className="material-symbols-outlined" aria-hidden="true">casino</Msi>
              {t('摇一摇')}
            </button>
            <button type="button" className="hg-pop-action" onClick={onRefresh} disabled={busy}>
              <Msi className="material-symbols-outlined" aria-hidden="true">refresh</Msi>
              {t('刷新片单')}
            </button>
            {showSourcePage && (
              <button type="button" className="hg-pop-action" onClick={onShowSource}>
                <Msi className="material-symbols-outlined" aria-hidden="true">open_in_new</Msi>
                {t('来源页')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

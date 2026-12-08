import { Msi } from "./msi";
import React, { useEffect, useRef } from 'react';
import { t } from '../i18n';
import './ProgramSheet.css';

const pad = value => String(value).padStart(2, '0');

// 「放映单」：按需打开的集号索引。短剧集级只有编号与开放状态，不假设封面或集名。
export default function ProgramSheet({
  open,
  onClose,
  seriesTitle,
  seasonLabel,
  episodes,
  currentIndex,
  onSelect,
  autoNext,
  onToggleAutoNext,
  skipOutroSec,
  onCycleSkipOutro,
  seasons = [],
  activeSeriesId,
  onSwitchSeason,
  onUpcomingSeason,
  onPrefetch,
  returnFocusRef,
}) {
  const currentRef = useRef(null);
  const sheetRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
        return;
      }
      if (event.key !== 'Tab' || !sheetRef.current) return;
      const focusables = [...sheetRef.current.querySelectorAll('button:not(:disabled)')];
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) { event.preventDefault(); last.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    const frame = requestAnimationFrame(() => {
      sheetRef.current?.focus({ preventScroll: true });
      currentRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      cancelAnimationFrame(frame);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    return () => returnFocusRef?.current?.focus?.({ preventScroll: true });
  }, [open, returnFocusRef]);

  if (!open) return null;

  const rows = Math.max(1, Math.ceil((episodes?.length || 0) / 2));

  return (
    <div className="program-sheet" role="dialog" aria-modal="true" aria-label={t('选集')} ref={sheetRef} tabIndex={-1}>
      <button type="button" className="program-close" aria-label={t('关闭选集')} title={t('关闭选集（ESC）')} onClick={onClose}>
        <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
      </button>

      <div className="program-left">
        <span className="program-kicker">{t('选集')}</span>
        <h2 className="program-title">{seriesTitle}</h2>
        <span className="program-season">{seasonLabel}　{t('共 {0} 集', [String(episodes?.length || 0)])}</span>
        <div className="program-num">{pad(currentIndex)}</div>
        <span className="program-num-label">{t('正在播放')}</span>
        <div className="program-settings">
          <button type="button" role="switch" aria-checked={autoNext} className="program-setting" onClick={onToggleAutoNext}>
            <span>{t('自动连播')}</span>
            <span className={`program-switch ${autoNext ? 'is-on' : ''}`} aria-hidden="true"><i /></span>
          </button>
          <button type="button" className="program-setting" onClick={onCycleSkipOutro} title={t('开启连播时，在每集最后几秒自动跳过片尾')}>
            <span>{t('自动跳片尾')}</span>
            <span>{skipOutroSec > 0 ? t('{0} 秒', [String(skipOutroSec)]) : t('关')}</span>
          </button>
        </div>
      </div>

      <div className="program-right">
        <div className="program-head">
          <span className="program-head-season">{seasonLabel}</span>
          <span className="program-head-count">{t('共 {0} 集', [String(episodes?.length || 0)])}</span>
        </div>

        {seasons.length > 1 && (
          <div className="program-seasons" role="tablist" aria-label={t('切换季集')}>
            {seasons.map((season, index) => {
              const label = season.seasonBadge || t('第 {0} 季', [String(index + 1)]);
              const current = String(season.series_id) === String(activeSeriesId);
              return (
                <button
                  key={season.series_id}
                  type="button"
                  role="tab"
                  aria-selected={current}
                  className={`program-season-chip ${current ? 'is-current' : ''} ${season.upcoming ? 'is-upcoming' : ''}`}
                  onClick={() => {
                    if (season.upcoming) onUpcomingSeason?.(season);
                    else if (!current) onSwitchSeason?.(season.series_id);
                  }}
                >
                  {label}
                  {season.upcoming ? ` · ${t('待上线')}` : ''}
                </button>
              );
            })}
          </div>
        )}

        <div className="program-grid" style={{ gridTemplateRows: `repeat(${rows}, 48px)` }}>
          {(episodes || []).map(episode => {
            const current = episode.vid_index === currentIndex;
            return (
              <button
                key={episode.vid_index}
                type="button"
                ref={current ? currentRef : null}
                className={`program-row ${current ? 'is-current' : ''} ${episode.locked ? 'is-locked' : ''}`}
                aria-current={current ? 'true' : undefined}
                aria-label={t('播放第 {0} 集', [String(episode.vid_index)])}
                disabled={episode.locked === true}
                onPointerEnter={() => onPrefetch?.(episode)}
                onFocus={() => onPrefetch?.(episode)}
                onClick={() => onSelect?.(episode.vid_index)}
              >
                <span>{pad(episode.vid_index)}</span>
                {current && <span className="program-state">{t('正在播放')}</span>}
                {episode.locked && <span className="program-state">{t('未开放')}</span>}
              </button>
            );
          })}
        </div>

        <div className="program-foot">
          <span>{t('点击集号切换')}</span>
          <span>{t('ESC 关闭')}</span>
        </div>
      </div>
    </div>
  );
}

import React from 'react';
import { Play, RefreshCw, X } from '../icons';
import CoverImage from '../CoverImage';
import CoverFallback from '../CoverFallback';
import { t } from '../../i18n';
import './WatchHistoryGrid.css';

/**
 * 追剧「瀑布流 / 海报墙」卡片视图：
 * 复用继续观看与观看历史的同一份 rows 与回调，不重复请求后端。
 */
export default function WatchHistoryGrid({
  rows = [],
  active = true,
  opening = '',
  removing = '',
  coverState,
  progressOf,
  rowHasUpdates,
  clockText,
  onResume,
  onRemove,
}) {
  return (
    <div className="wh-poster-grid">
      {rows.map((row) => {
        const { activeCover, onCoverError } = coverState(row);
        const pct = progressOf(row);
        const isOpening = opening === row.series_id;
        const isRemoving = removing === row.series_id;
        const hasUpdate = rowHasUpdates(row);
        const go = () => { if (active && !opening && !removing) onResume?.(row); };

        return (
          <article
            key={row.series_id}
            className={`wh-grid-card group ${isRemoving ? 'is-removing' : ''}`}
            onClick={go}
            title={row.series_title}
          >
            <div className="wh-grid-media">
              <CoverImage
                src={activeCover}
                alt={row.series_title}
                className="wh-grid-img"
                loading="lazy"
                fallback={<CoverFallback title={row.series_title} compact />}
                onExhausted={onCoverError}
              />
              <div className="wh-grid-scrim" aria-hidden="true" />
              {hasUpdate && (
                <span className="wh-grid-badge">
                  {row.unreadEpisodes > 0 ? t(`+${row.unreadEpisodes}集`) : t('有更新')}
                </span>
              )}
              {!row.cloudOnly && (
                <button
                  type="button"
                  className="wh-grid-remove"
                  aria-label={t(`移出 ${row.series_title}`)}
                  title={t('移出记录')}
                  disabled={!!removing || !!opening}
                  onClick={(e) => { e.stopPropagation(); onRemove?.(row); }}
                >
                  <X size={13} />
                </button>
              )}
              <button
                type="button"
                className="wh-grid-play"
                aria-label={t(`继续观看 ${row.series_title}`)}
                title={t('继续播放')}
                disabled={!active || !!opening || !!removing}
                onClick={(e) => { e.stopPropagation(); go(); }}
              >
                {isOpening ? <RefreshCw size={15} className="spin" /> : <Play size={16} style={{ fill: 'currentColor' }} />}
              </button>
              <div className="wh-grid-progress" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </div>
            </div>
            <div className="wh-grid-info">
              <h3 className="wh-grid-title">{row.series_title}</h3>
              <p className="wh-grid-meta">
                {t(`第 ${String(row.vid_index || 1).padStart(2, '0')} 集`)} · {pct}%
                {row.currentTime > 0 ? ` · ${clockText(row.currentTime)}` : ''}
              </p>
            </div>
          </article>
        );
      })}
    </div>
  );
}

import React from 'react';
import { Msi } from '../msi';
import { t } from '../../i18n';

function FeedInfoOverlayBase({
  copyTitleText,
  loading,
  episodeVidIndex,
  seriesTitle,
  currentId,
  cover,
  tags,
  introText,
  introExpanded,
  total,
  copyTitleRef,
  onToggleIntro,
  onOpenDetail,
  onEnterTheater,
}) {
  return (
    <section aria-label={t('剧集信息')} className="feed-copy absolute left-9 bottom-32 z-20 max-w-md">
      {!copyTitleText && loading ? (
        <div className="feed-copy-skeleton" aria-hidden="true"><span /><span /><span /></div>
      ) : (
        <>
          <div className="feed-cinema-kicker">
            <span>{t('短剧')}</span>
            <span className="feed-cinema-kicker-dot" aria-hidden="true" />
            <span>{t('第 {0} 集', [String(episodeVidIndex || 1)])}</span>
          </div>
          <h1 title={seriesTitle || ''} className="feed-copy-title">
            <button
              type="button"
              ref={copyTitleRef}
              className="feed-copy-title-btn"
              onClick={() => onOpenDetail({ seriesId: currentId, title: seriesTitle || '', cover: cover || '' })}
            >
              {seriesTitle || '—'}
            </button>
          </h1>
          <div className="feed-copy-meta">
            {(tags || []).slice(0, 4).map(tag => String(tag).replace(/^#/, '')).join(' · ')}
          </div>
          {introText && (
            <div className="feed-copy-intro">
              <p className={introExpanded ? 'line-clamp-6 max-h-[140px] overflow-y-auto' : 'line-clamp-2'}>{introText}</p>
              <button
                type="button"
                className="feed-copy-more"
                onClick={onToggleIntro}
              >
                {t(introExpanded ? '收起' : '展开')}
              </button>
            </div>
          )}
          <button
            type="button"
            className="feed-cta-link feed-copy-cta"
            onMouseEnter={() => { if (currentId) window.electronAPI?.getSeriesEpisodes?.(currentId)?.catch?.(() => {}); }}
            onClick={onEnterTheater}
          >
            <span className="inline-flex items-baseline gap-2">
              <span>{t('观看完整剧情')}</span>
              {total > 0 && (
                <span className="text-[12px] font-medium opacity-75">· {t('全 {0} 集', [String(total)])}</span>
              )}
            </span>
            <Msi className="material-symbols-outlined" aria-hidden="true">arrow_forward</Msi>
          </button>
        </>
      )}
    </section>
  );
}

export const FeedInfoOverlay = React.memo(FeedInfoOverlayBase);
export default FeedInfoOverlay;

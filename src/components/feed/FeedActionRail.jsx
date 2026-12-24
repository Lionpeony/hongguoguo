import React from 'react';
import { m } from 'motion/react';
import { Msi } from '../msi';
import { t } from '../../i18n';
import { formatCount } from './feedModel.mjs';

function FeedActionRailBase({
  chromeHidden,
  likedNow,
  likeBurst,
  likeCount,
  commentsOpen,
  railCommentCount,
  favorite,
  favoriteCount,
  favoriteBusy,
  publicInfoReady,
  currentId,
  onToggleLike,
  onOpenComments,
  onToggleFavorite,
  onCopyShareLink,
}) {
  return (
    <aside
      aria-label={t('推荐操作')}
      className={`feed-actions feed-cinema-rail absolute right-9 bottom-28 z-20 flex flex-col items-center gap-0.5 transition-[opacity,transform] duration-200 ease-[cubic-bezier(.22,1,.36,1)] ${chromeHidden ? 'opacity-0 translate-x-3 pointer-events-none' : 'opacity-100 translate-x-0'}`}
    >
      <div className="feed-cinema-rail-actions">
        <m.button
          type="button"
          whileTap={{ scale: 0.90 }}
          transition={{ type: 'spring', stiffness: 520, damping: 28 }}
          className={`feed-action-btn group ${likedNow ? 'is-active' : ''}`}
          aria-pressed={likedNow}
          aria-label={t('点赞')}
          title={t('点赞')}
          onClick={onToggleLike}
        >
          <span className="feed-like-glyph">
            {likeBurst > 0 && (
              <>
                <span key={`ring-${likeBurst}`} className="feed-like-ring" aria-hidden="true" />
                <span key={`sparks-${likeBurst}`} className="feed-like-sparks" aria-hidden="true">
                  {Array.from({ length: 6 }, (_, i) => {
                    const angle = (i / 6) * Math.PI * 2 + 0.3;
                    const distance = i % 2 ? 24 : 30;
                    return <i key={i} style={{ '--dx': `${Math.cos(angle) * distance}px`, '--dy': `${Math.sin(angle) * distance}px` }} />;
                  })}
                </span>
              </>
            )}
            <Msi
              key={likeBurst}
              className={`material-symbols-outlined ${likeBurst > 0 ? 'is-bursting' : 'studio-etch'}`}
              style={{ fontVariationSettings: likedNow ? "'FILL' 1, 'wght' 400, 'GRAD' 0" : undefined }}
            >
              favorite
            </Msi>
          </span>
          {publicInfoReady
            ? <span key={likeCount} className={`feed-action-count${likeBurst > 0 ? ' feed-count-roll' : ''}`}>{likeCount > 0 ? formatCount(likeCount) : t(likedNow ? '已赞' : '点赞')}</span>
            : <span className="feed-action-count is-skeleton" aria-hidden="true" />}
        </m.button>

        <m.button
          type="button"
          whileTap={{ scale: 0.90 }}
          transition={{ type: 'spring', stiffness: 520, damping: 28 }}
          className={`feed-action-btn group ${commentsOpen ? 'is-open' : ''}`}
          aria-pressed={commentsOpen}
          aria-label={t('评论')}
          title={t('评论')}
          onClick={() => onOpenComments('episode')}
        >
          <Msi className="material-symbols-outlined studio-etch">comment</Msi>
          {railCommentCount > 0 && <span className="feed-action-count">{formatCount(railCommentCount)}</span>}
        </m.button>

        <m.button
          type="button"
          whileTap={{ scale: 0.90 }}
          transition={{ type: 'spring', stiffness: 520, damping: 28 }}
          className={`feed-action-btn group ${favorite ? 'is-saved' : ''}`}
          aria-pressed={favorite}
          aria-label={t('收藏')}
          title={t('收藏')}
          onClick={onToggleFavorite}
          disabled={favoriteBusy}
        >
          <Msi
            className="material-symbols-outlined studio-etch"
            style={{ fontVariationSettings: favorite ? "'FILL' 1, 'wght' 400, 'GRAD' 0" : undefined }}
          >
            bookmark
          </Msi>
          {publicInfoReady
            ? <span className="feed-action-count">{favoriteCount > 0 ? formatCount(favoriteCount) : t(favorite ? '已收藏' : '收藏')}</span>
            : <span className="feed-action-count is-skeleton" aria-hidden="true" />}
        </m.button>

        <m.button
          type="button"
          whileTap={{ scale: 0.90 }}
          transition={{ type: 'spring', stiffness: 520, damping: 28 }}
          className="feed-action-btn group"
          aria-label={t('分享')}
          title={t('复制分享链接')}
          onClick={onCopyShareLink}
          disabled={!currentId}
        >
          <Msi className="material-symbols-outlined studio-etch">share</Msi>
        </m.button>
      </div>
    </aside>
  );
}

export const FeedActionRail = React.memo(FeedActionRailBase);
export default FeedActionRail;

import React from 'react';
import { Msi } from '../msi';
import CoverImage from '../CoverImage';
import CoverFallback from '../CoverFallback';
import './PosterCard.css';

/**
 * 统一工作站 2:3 海报墙卡片（Jellyfin 信息秩序 × 暖黑金色视觉语言）：
 * - 固定 2:3 比例 + 12px 圆角 + 发丝边，内部强制走 CoverImage（`hgimg://` 直连缓存 + 缩略图）
 * - 最多 2 行信息（标题 + 副标题），悬停浮现金色播放印章
 * - 可选细金色进度条 `progress`（0..1）用于「继续观看」
 */
function PosterCardBase({
  src,
  title = '',
  subtitle = '',
  badge = '',
  progress = 0,
  thumbWidth = 320,
  fetchPriority,
  showPlayHint = true,
  className = '',
  onClick,
  ariaLabel,
}) {
  const clampedProgress = Math.max(0, Math.min(1, Number(progress) || 0));

  return (
    <button
      type="button"
      className={`hg-poster-card${className ? ` ${className}` : ''}`}
      onClick={onClick}
      aria-label={ariaLabel || title}
    >
      <div className="hg-poster-frame">
        {badge ? <span className="hg-poster-badge">{badge}</span> : null}
        {src ? (
          <CoverImage
            src={src}
            alt={title}
            className="hg-poster-img"
            thumbWidth={thumbWidth}
            fetchPriority={fetchPriority}
            fallback={<CoverFallback title={title} />}
          />
        ) : (
          <CoverFallback title={title} />
        )}
        {showPlayHint && (
          <span className="hg-poster-play" aria-hidden="true">
            <span className="hg-poster-play-seal">
              <Msi className="material-symbols-outlined text-[22px]" style={{ fontVariationSettings: "'FILL' 1, 'wght' 400" }}>
                play_arrow
              </Msi>
            </span>
          </span>
        )}
        {clampedProgress > 0 && (
          <span className="hg-poster-progress" aria-hidden="true">
            <i style={{ transform: `scaleX(${clampedProgress})` }} />
          </span>
        )}
      </div>
      <div className="hg-poster-meta">
        <span className="hg-poster-title">{title}</span>
        {subtitle ? <span className="hg-poster-sub">{subtitle}</span> : null}
      </div>
    </button>
  );
}

export const PosterCard = React.memo(PosterCardBase);
export default PosterCard;

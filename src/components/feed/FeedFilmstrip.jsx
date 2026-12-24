import React from 'react';
import { t } from '../../i18n';

function FeedFilmstripBase({
  episodesList,
  currentId,
  currentVid,
  watchedVids,
  onSelectVid,
}) {
  if (!episodesList || episodesList.length === 0 || episodesList.length > 40) return null;
  return (
    <div className="feed-cinema-filmstrip">
      <div className="feed-cinema-filmstrip-band" role="group" aria-label={t('剧集索引')}>
        {episodesList.map(item => {
          const isCurrent = String(item.vid) === String(currentVid || '');
          const isWatched = watchedVids.has(`${currentId}:${item.vid}`);
          return (
            <button
              key={item.vid || item.vid_index}
              type="button"
              disabled={item.locked === true}
              className={`feed-cinema-tick${isWatched ? ' is-watched' : ''}${isCurrent ? ' is-current' : ''}`}
              data-ep={item.vid_index}
              aria-label={t('播放第 {0} 集', [String(item.vid_index)])}
              aria-current={isCurrent ? 'true' : undefined}
              title={t(item.locked === true ? '来源未开放本集' : '第 {0} 集', [String(item.vid_index)])}
              onClick={() => onSelectVid(String(item.vid))}
            />
          );
        })}
      </div>
    </div>
  );
}

export const FeedFilmstrip = React.memo(FeedFilmstripBase);
export default FeedFilmstrip;

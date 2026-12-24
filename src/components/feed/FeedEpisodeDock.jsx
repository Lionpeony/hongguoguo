import React from 'react';
import { Msi } from '../msi';
import { t } from '../../i18n';
import { extractSeasonNumber } from '../useSeriesSeasons';

export function FeedEpisodeDock({
  currentId,
  current,
  episode,
  episodesList,
  activeEpisodes,
  watchedVids,
  epSortDesc,
  setEpSortDesc,
  onClose,
  seasons,
  rawSeasons,
  seasonTab,
  setSeasonTab,
  isOtherSeason,
  currentSeasonShort,
  seasonLoading,
  epRangesCount,
  epDockRange,
  setEpDockRange,
  epRangesRef,
  epJump,
  setEpJump,
  epJumpError,
  setEpJumpError,
  submitEpJump,
  formatCount,
  onSelectEpisode,
  onSelectOtherSeasonEpisode,
}) {
  return (
    <div className="feed-ep-panel">
      <div className="feed-ep-head">
        <div className="feed-ep-head-left">
          <h2 className="feed-ep-title">{t('选集 · 全 {0} 集', [String(episodesList.length || current?.episode_count || 0)])}</h2>
          <span className="feed-ep-badge">{t('当前第 {0} 集', [String(episode?.vid_index || 1)])}</span>
        </div>
        <div className="feed-ep-head-right">
          <button type="button" className="feed-ep-sort" aria-pressed={epSortDesc}
            onClick={() => setEpSortDesc(v => !v)}>{t(epSortDesc ? '倒序' : '正序')}</button>
          <button type="button" className="feed-ep-close" aria-label={t('关闭选集')} onClick={onClose}>
            <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
          </button>
        </div>
      </div>

      {seasons.length > 0 && (
        <div className="feed-ep-group">
          <div className="feed-ep-group-row">
            <span>{t('系列剧')}</span>
            <span>{t('共 {0} 季', [String(Math.max(rawSeasons.length, seasons.length) + 1)])}</span>
          </div>
          <div className="feed-ep-series" role="list">
            <button type="button" role="listitem"
              className={`feed-ep-series-row${!isOtherSeason ? ' is-active' : ''}`}
              onClick={() => setSeasonTab('')}>
              {currentSeasonShort && <span className="feed-ep-series-badge">{currentSeasonShort}</span>}
              <span className="feed-ep-series-main">
                <span className="feed-ep-series-title">{current?.series_title || ''}</span>
                <span className="feed-ep-series-meta">{t('全 {0} 集', [String(episodesList.length || current?.episode_count || 0)])}</span>
              </span>
            </button>
            {seasons.map((item) => {
              const fullLabel = item.series_title || item.title || '';
              const seasonNum = Number(item.seasonNumber) || extractSeasonNumber(fullLabel);
              const badge = seasonNum > 0 ? (item.seasonBadge || `第${seasonNum}季`) : '';
              const active = seasonTab === item.series_id;
              const meta = item.upcoming
                ? t('即将上线')
                : [
                  item.episode_count ? t('全 {0} 集', [String(item.episode_count)]) : '',
                  Number(item.play_count) > 0 ? t('{0} 次播放', [formatCount(Number(item.play_count))]) : '',
                ].filter(Boolean).join(' · ');
              return (
                <button key={item.series_id} type="button" role="listitem"
                  className={`feed-ep-series-row${active ? ' is-active' : ''}${item.upcoming ? ' is-upcoming' : ''}`}
                  title={fullLabel}
                  onClick={() => { if (!item.upcoming) setSeasonTab(item.series_id); }}>
                  {badge && <span className="feed-ep-series-badge">{badge}</span>}
                  <span className="feed-ep-series-main">
                    <span className="feed-ep-series-title">{fullLabel}</span>
                    <span className="feed-ep-series-meta">{meta}</span>
                  </span>
                  {item.upcoming && <span className="feed-ep-series-pill">{t('待上线')}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!isOtherSeason && epRangesCount > 1 && (
        <div className="feed-ep-range-bar">
          <button type="button" className="feed-ep-range-step" aria-label={t('上一组集数')}
            disabled={epDockRange <= 0}
            onClick={() => setEpDockRange(v => Math.max(0, v - 1))}>
            <Msi className="material-symbols-outlined" aria-hidden="true">chevron_left</Msi>
          </button>
          <div className="feed-ep-ranges" role="tablist" aria-label={t('选集区间')} ref={epRangesRef}>
            {Array.from({ length: epRangesCount }, (_, i) => {
              const start = i * 20 + 1;
              const end = Math.min((i + 1) * 20, episodesList.length);
              return (
                <button key={start} type="button" role="tab" aria-selected={epDockRange === i}
                  onClick={() => setEpDockRange(i)}
                  className={`feed-ep-range${epDockRange === i ? ' is-active' : ''}`}>
                  {start === end ? start : `${start}-${end}`}
                </button>
              );
            })}
          </div>
          <button type="button" className="feed-ep-range-step" aria-label={t('下一组集数')}
            disabled={epDockRange >= epRangesCount - 1}
            onClick={() => setEpDockRange(v => Math.min(epRangesCount - 1, v + 1))}>
            <Msi className="material-symbols-outlined" aria-hidden="true">chevron_right</Msi>
          </button>
        </div>
      )}

      {!isOtherSeason && episodesList.length > 20 && (
        <form className="feed-ep-jump" onSubmit={submitEpJump}>
          <label htmlFor="feed-ep-jump-input">{t('跳至第')}</label>
          <input id="feed-ep-jump-input" type="text" inputMode="numeric" autoComplete="off"
            value={epJump} placeholder={t('集数')} aria-label={t('跳转到指定集数')}
            onChange={event => {
              setEpJump(String(event.target.value || '').replace(/[^\d]/g, '').slice(0, 5));
              if (epJumpError) setEpJumpError('');
            }} />
          <span>{t('集')}</span>
          <button type="submit">{t('跳转')}</button>
          {epJumpError && <span className="feed-ep-jump-error" role="alert">{epJumpError}</span>}
        </form>
      )}

      <div className="feed-ep-grid">
        {seasonLoading && isOtherSeason && (
          <p className="feed-ep-state">{t('加载中…')}</p>
        )}
        {!seasonLoading && isOtherSeason && !activeEpisodes.length && (
          <p className="feed-ep-state">{t('该季暂无分集数据')}</p>
        )}
        {activeEpisodes.map((ep) => {
          const isCurrent = !isOtherSeason && String(ep.vid) === String(episode?.vid || '');
          const isWatched = !isOtherSeason && watchedVids.has(`${currentId}:${ep.vid}`);
          return (
            <button key={ep.vid || ep.vid_index} type="button" disabled={ep.locked === true}
              onClick={() => {
                if (isOtherSeason) {
                  onSelectOtherSeasonEpisode(ep);
                  return;
                }
                onSelectEpisode(ep);
              }}
              className={`feed-ep-cell${isCurrent ? ' is-current' : ''}${isWatched ? ' is-watched' : ''}${ep.locked === true ? ' is-locked' : ''}`}
              aria-current={isCurrent ? 'true' : undefined}
              aria-label={t('第 {0} 集', [String(ep.vid_index)])}>
              {String(ep.vid_index).padStart(2, '0')}
            </button>
          );
        })}
      </div>

      <div className="feed-ep-foot">
        <span>{t('播放进度')}</span>
        <span className="tabular-nums">{t('已看 {0} / {1} 集', [
          String(episodesList.filter(ep => watchedVids.has(`${currentId}:${ep.vid}`)).length),
          String(episodesList.length || 0),
        ])}</span>
      </div>
    </div>
  );
}

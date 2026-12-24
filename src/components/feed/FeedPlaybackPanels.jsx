import React from 'react';
import { Msi } from '../msi';
import { t } from '../../i18n';

export function FeedQualityPanel({
  quality,
  qualityLabel,
  qualityMenu,
  qualityDesc,
  onSelectQuality,
  onClose,
}) {
  return (
    <div className="feed-panel feed-panel--quality" role="dialog" aria-label={t('画质选择')}>
      <div className="feed-panel-head">
        <div className="feed-panel-title">
          {t('画质选择')}<span className="feed-panel-badge">{t(qualityLabel)}</span>
        </div>
        <button type="button" className="feed-panel-close" aria-label={t('关闭画质面板')} onClick={onClose}>
          <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
        </button>
      </div>
      <div className="feed-panel-body">
        {qualityMenu.map(option => {
          const activeOpt = quality === option.id;
          return (
            <button key={option.id} type="button"
              className={`feed-panel-opt${activeOpt ? ' is-active' : ''}`}
              onClick={() => { onSelectQuality(option.id); onClose(); }}>
              <div className="feed-panel-opt-main">
                <span className="feed-panel-opt-title">{t(qualityDesc[option.id]?.[0] || option.label)}</span>
                <span className="feed-panel-opt-desc">{t(qualityDesc[option.id]?.[1] || '')}</span>
              </div>
              {activeOpt && (
                <svg className="feed-panel-opt-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          );
        })}
      </div>
      <div className="feed-panel-foot"><span>{t('暖黑影院调色')}</span><span>HDR10</span></div>
    </div>
  );
}

export function FeedSkipPanel({
  seriesTitle = '',
  skipDraft,
  setSkipDraft,
  onSave,
  onClose,
}) {
  return (
    <div className="feed-panel feed-panel--skip" role="dialog" aria-label={t('跳过片头片尾')}>
      <div className="feed-panel-head">
        <div className="feed-panel-title">
          {t('跳过片头片尾')}<span className="feed-panel-badge">{seriesTitle}</span>
        </div>
        <button type="button" className="feed-panel-close" aria-label={t('关闭跳过设置')} onClick={onClose}>
          <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
        </button>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('片头跳过（秒）')}</span>
        <input className="feed-panel-input" type="number" min="0" max="600" inputMode="numeric"
          aria-label={t('片头跳过秒数')} placeholder="0"
          value={skipDraft.intro}
          onChange={event => setSkipDraft(draft => ({ ...draft, intro: event.target.value }))} />
        <div className="feed-panel-chips">
          {[0, 30, 60, 90].map(value => (
            <button key={`intro-${value}`} type="button"
              className={`feed-panel-chip${String(value) === skipDraft.intro ? ' is-active' : ''}`}
              onClick={() => setSkipDraft(draft => ({ ...draft, intro: String(value) }))}>
              {value === 0 ? t('关闭') : `${value}s`}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('片尾跳过（秒）')}</span>
        <input className="feed-panel-input" type="number" min="0" max="600" inputMode="numeric"
          aria-label={t('片尾跳过秒数')} placeholder="0"
          value={skipDraft.outro}
          onChange={event => setSkipDraft(draft => ({ ...draft, outro: event.target.value }))} />
        <div className="feed-panel-chips">
          {[0, 30, 60, 90].map(value => (
            <button key={`outro-${value}`} type="button"
              className={`feed-panel-chip${String(value) === skipDraft.outro ? ' is-active' : ''}`}
              onClick={() => setSkipDraft(draft => ({ ...draft, outro: String(value) }))}>
              {value === 0 ? t('关闭') : `${value}s`}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-foot">
        <span>{t('0 为关闭，最多 600 秒')}</span>
        <button type="button" className="feed-panel-send" onClick={onSave}>{t('保存')}</button>
      </div>
    </div>
  );
}

export function FeedSpeedPanel({
  rate,
  formatRateLabel,
  onSelectRate,
  onClose,
}) {
  return (
    <div className="feed-panel feed-panel--speed" role="dialog" aria-label={t('播放倍速')}>
      <div className="feed-panel-head">
        <div className="feed-panel-title">
          {t('播放倍速')}<span className="feed-panel-badge">{formatRateLabel(rate).replace('x', '×')}</span>
        </div>
        <button type="button" className="feed-panel-close" aria-label={t('关闭倍速面板')} onClick={onClose}>
          <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
        </button>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('常规节奏')}</span>
        <div className="feed-panel-grid is-4">
          {[0.5, 0.75, 1, 1.25].map(value => (
            <button key={value} type="button"
              className={`feed-panel-chip${rate === value ? ' is-active' : ''}`}
              onClick={() => onSelectRate(value)}>
              {formatRateLabel(value).replace('x', '×')}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-group">
        <div className="feed-panel-group-row"><span>{t('极速追剧')}</span><span>{t('高能快刷')}</span></div>
        <div className="feed-panel-grid is-4">
          {[1.5, 2, 2.5, 3].map(value => (
            <button key={value} type="button"
              className={`feed-panel-chip${rate === value ? ' is-active' : ''}`}
              onClick={() => onSelectRate(value)}>
              {formatRateLabel(value).replace('x', '×')}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-foot"><span>{t('支持长按 2.5× 快进')}</span><span>{t('8 档')}</span></div>
    </div>
  );
}

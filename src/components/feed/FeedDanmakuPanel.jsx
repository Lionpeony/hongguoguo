import React from 'react';
import { Msi } from '../msi';
import { t } from '../../i18n';

export function FeedDanmakuPanel({
  settingsDanmaku,
  dmText,
  setDmText,
  dmSending,
  onSend,
  onClose,
}) {
  return (
    <div className="feed-panel feed-panel--danmaku" role="dialog" aria-label={t('弹幕设置与发送')}>
      <div className="feed-panel-head">
        <div className="feed-panel-title">
          {t('弹幕设置与发送')}<span className="feed-panel-badge">{settingsDanmaku.settings.opacity}%</span>
        </div>
        <button type="button" className="feed-panel-close" aria-label={t('关闭弹幕面板')} onClick={onClose}>
          <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
        </button>
      </div>
      <div className="feed-panel-group">
        <div className="feed-panel-group-row"><span>{t('快捷发弹幕')}</span><span>{t('滚动')}</span></div>
        <div className="feed-panel-compose">
          <input className="feed-panel-input" aria-label={t('发条弹幕')} value={dmText} maxLength={60}
            placeholder={t('发条弹幕一起追剧…')}
            onChange={event => setDmText(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') onSend(); }} />
          <button type="button" className="feed-panel-send" disabled={!dmText.trim() || dmSending} onClick={onSend}>
            {t(dmSending ? '发送中' : '发送')}
          </button>
        </div>
        <div className="feed-panel-chips">
          {['第62集封神！', '这段太解气了', '前方高能预警'].map(text => (
            <button key={text} type="button" className="feed-panel-chip" onClick={() => setDmText(text)}>{t(text)}</button>
          ))}
        </div>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('不透明度')}</span>
        <div className="feed-panel-grid is-3 is-segmented">
          {[50, 80, 100].map(value => (
            <button key={value} type="button"
              className={`feed-panel-chip${Math.round(settingsDanmaku.settings.opacity) === value ? ' is-active' : ''}`}
              onClick={() => settingsDanmaku.update({ opacity: value })}>
              {value}%
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('显示区域')}</span>
        <div className="feed-panel-grid is-3 is-segmented">
          {[['quarter', '顶部 1/4'], ['half', '半屏'], ['full', '全屏']].map(([value, label]) => (
            <button key={value} type="button"
              className={`feed-panel-chip${settingsDanmaku.settings.area === value ? ' is-active' : ''}`}
              onClick={() => settingsDanmaku.update({ area: value })}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-split">
        <div className="feed-panel-group">
          <span className="feed-panel-group-label">{t('字体大小')}</span>
          <div className="feed-panel-grid is-3 is-segmented">
            {[[16, '小'], [22, '标准'], [28, '大']].map(([value, label]) => (
              <button key={value} type="button"
                className={`feed-panel-chip${settingsDanmaku.settings.fontSize === value ? ' is-active' : ''}`}
                onClick={() => settingsDanmaku.update({ fontSize: value })}>
                {t(label)}
              </button>
            ))}
          </div>
        </div>
        <div className="feed-panel-group">
          <span className="feed-panel-group-label">{t('弹幕速度')}</span>
          <div className="feed-panel-grid is-3 is-segmented">
            {[[0.5, '慢'], [1, '标准'], [2, '快']].map(([value, label]) => (
              <button key={value} type="button"
                className={`feed-panel-chip${settingsDanmaku.settings.speed === value ? ' is-active' : ''}`}
                onClick={() => settingsDanmaku.update({ speed: value })}>
                {t(label)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('弹幕密度')}</span>
        <div className="feed-panel-grid is-3 is-segmented">
          {[['sparse', '稀疏'], ['normal', '适中'], ['dense', '密集']].map(([value, label]) => (
            <button key={value} type="button"
              className={`feed-panel-chip${settingsDanmaku.settings.density === value ? ' is-active' : ''}`}
              onClick={() => settingsDanmaku.update({ density: value })}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('弹幕来源')}</span>
        <div className="feed-panel-grid is-segmented" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {[['official', '时间轴弹幕'], ['comments', '本集评论']].map(([value, label]) => (
            <button key={value} type="button"
              className={`feed-panel-chip${settingsDanmaku.sourceKind === value ? ' is-active' : ''}`}
              onClick={() => settingsDanmaku.setSource?.(value)}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <div className="feed-panel-group feed-panel-group--filter">
        <button type="button" role="switch" aria-checked={Boolean(settingsDanmaku.settings.sensitiveFilter)}
          className={`feed-panel-switch-row${settingsDanmaku.settings.sensitiveFilter ? ' is-on' : ''}`}
          onClick={() => settingsDanmaku.update({ sensitiveFilter: !settingsDanmaku.settings.sensitiveFilter })}>
          <span className="feed-panel-switch-copy">
            <strong>{t('内置敏感词过滤')}</strong>
            <small>{t('自动屏蔽常见剧透与不友善词')}</small>
          </span>
          <span className="feed-panel-switch-track" aria-hidden="true">
            <span className="feed-panel-switch-thumb" />
          </span>
        </button>
        <input className="feed-panel-input" aria-label={t('自定义屏蔽词')}
          value={settingsDanmaku.settings.blockedWords}
          placeholder={t('自定义屏蔽词，每行一个')}
          onChange={event => settingsDanmaku.update({ blockedWords: event.target.value })} />
      </div>
    </div>
  );
}

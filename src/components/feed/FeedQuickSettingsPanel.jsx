import React, { useEffect, useRef } from 'react';
import { Msi } from '../msi';
import { t } from '../../i18n';

/**
 * IINA 式播放快捷设置面板（Quick Settings）：
 * 按分组收纳画质、倍速、画面/音频增强与辅助工具，零毛玻璃暖黑实体面。
 */
export function FeedQuickSettingsPanel({
  quality,
  qualityLabel,
  qualityMenu = [],
  onSelectQuality,
  rate,
  formatRateLabel,
  onSelectRate,
  autoNext,
  onToggleAutoNext,
  loudnessEnabled,
  onToggleLoudness,
  videoEnhance,
  onToggleEnhance,
  danmakuEnabled,
  onToggleDanmaku,
  statsOpen,
  onToggleStats,
  hasSubtitle,
  subtitleEnabled,
  onToggleSubtitle,
  onOpenSkip,
  onOpenDanmakuSettings,
  onClose,
  returnFocusRef,
}) {
  const panelRef = useRef(null);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      returnFocusRef?.current?.focus?.({ preventScroll: true });
    };
  }, [returnFocusRef]);

  return (
    <div ref={panelRef} tabIndex={-1} className="feed-panel feed-panel--quick" role="dialog" aria-label={t('快捷播放设置')}>
      <div className="feed-panel-head">
        <div className="feed-panel-title">
          {t('快捷设置')}
          <span className="feed-panel-badge">{t(qualityLabel)}</span>
        </div>
        <button type="button" className="feed-panel-close" aria-label={t('关闭快捷设置')} onClick={onClose}>
          <Msi className="material-symbols-outlined" aria-hidden="true">close</Msi>
        </button>
      </div>

      <div className="feed-panel-group">
        <div className="feed-panel-group-row">
          <span>{t('清晰度')}</span>
          <span>{t(qualityLabel)}</span>
        </div>
        <div className="feed-panel-grid is-3">
          {qualityMenu.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`feed-panel-chip${quality === opt.id ? ' is-active' : ''}`}
              onClick={() => onSelectQuality?.(opt.id)}
            >
              {t(opt.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="feed-panel-group">
        <div className="feed-panel-group-row">
          <span>{t('播放倍速')}</span>
          <span>{formatRateLabel(rate).replace('x', '×')}</span>
        </div>
        <div className="feed-panel-grid is-4">
          {[0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3].map((value) => (
            <button
              key={value}
              type="button"
              className={`feed-panel-chip${rate === value ? ' is-active' : ''}`}
              onClick={() => onSelectRate?.(value)}
            >
              {formatRateLabel(value).replace('x', '×')}
            </button>
          ))}
        </div>
      </div>

      <div className="feed-panel-group">
        <span className="feed-panel-group-label">{t('画面与音频')}</span>
        <div className="feed-quick-toggles">
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(autoNext)}
            className={`feed-quick-toggle${autoNext ? ' is-on' : ''}`}
            onClick={onToggleAutoNext}
          >
            <Msi className="material-symbols-outlined" aria-hidden="true">repeat</Msi>
            <span>{t('自动连播')}</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(loudnessEnabled)}
            className={`feed-quick-toggle${loudnessEnabled ? ' is-on' : ''}`}
            onClick={onToggleLoudness}
          >
            <Msi className="material-symbols-outlined" aria-hidden="true">graphic_eq</Msi>
            <span>{t('响度均衡')}</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(videoEnhance)}
            className={`feed-quick-toggle${videoEnhance ? ' is-on' : ''}`}
            onClick={onToggleEnhance}
          >
            <Msi className="material-symbols-outlined" aria-hidden="true">star</Msi>
            <span>{t('画面锐化')}</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(danmakuEnabled)}
            className={`feed-quick-toggle${danmakuEnabled ? ' is-on' : ''}`}
            onClick={onToggleDanmaku}
          >
            <Msi className="material-symbols-outlined" aria-hidden="true">subtitles</Msi>
            <span>{t('弹幕显示')}</span>
          </button>
        </div>
      </div>

      <div className="feed-quick-actions">
        <button type="button" className="feed-quick-link" onClick={() => { onClose?.(); onOpenDanmakuSettings?.(); }}>
          <span>{t('弹幕设置')}</span>
          <Msi className="material-symbols-outlined" aria-hidden="true">chevron_right</Msi>
        </button>
        <button type="button" className="feed-quick-link" onClick={() => { onClose?.(); onOpenSkip?.(); }}>
          <span>{t('跳过片头片尾')}</span>
          <Msi className="material-symbols-outlined" aria-hidden="true">chevron_right</Msi>
        </button>
        <button type="button" className={`feed-quick-link${subtitleEnabled ? ' is-active' : ''}`} onClick={() => onToggleSubtitle?.()}>
          <span>{t(hasSubtitle ? (subtitleEnabled ? '关闭外挂字幕' : '开启外挂字幕') : '加载外挂字幕')}</span>
          <Msi className="material-symbols-outlined" aria-hidden="true">{hasSubtitle ? (subtitleEnabled ? 'check' : 'subtitles') : 'add'}</Msi>
        </button>
        <button type="button" className="feed-quick-link" onClick={() => onToggleStats?.()}>
          <span>{t(statsOpen ? '关闭媒体诊断' : '媒体诊断 (Stats)')}</span>
          <Msi className="material-symbols-outlined" aria-hidden="true">{statsOpen ? 'check' : 'chevron_right'}</Msi>
        </button>
      </div>
    </div>
  );
}

export default FeedQuickSettingsPanel;

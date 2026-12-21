import React, { useEffect, useState } from 'react';
import { t } from '../../i18n';

export default function FeedStatusOverlay({
  showPreparing,
  loading,
  itemsLength,
  preparePhase,
  tabLabelText,
  activeStatus,
  activeError,
  listError,
  errorAction,
  onRetry,
  onOpenInLibrary,
  onErrorNext,
  onReloadTab,
  onNavigateBrowse,
}) {
  const [slowHint, setSlowHint] = useState(false);

  useEffect(() => {
    if (!showPreparing || (loading && !itemsLength)) {
      setSlowHint(false);
      return undefined;
    }
    const timer = setTimeout(() => setSlowHint(true), 4000);
    return () => clearTimeout(timer);
  }, [showPreparing, loading, itemsLength, preparePhase]);

  return (
    <>
      {showPreparing && (
        <div className="feed-preparing" role="status">
          <div className="feed-preparing-orb" aria-hidden="true">
            <span className="track" />
            <span className="glow" />
            <span className="arc" />
            <span className="core" />
          </div>
          <strong>
            {t(
              loading && !itemsLength
                ? '正在加载推荐'
                : preparePhase === 'resolving'
                  ? '正在解析片源'
                  : '正在准备片源',
            )}
          </strong>
          <span>
            {t(
              loading && !itemsLength
                ? tabLabelText
                : slowHint
                  ? '正在唤醒备用或 SDK 片源，首次启动可能较慢，请稍候…'
                  : preparePhase === 'resolving'
                    ? '正在连接可用来源…'
                    : '稍候，马上播放',
            )}
          </span>
        </div>
      )}

      {activeStatus === 'error' && !loading && (
        <div className="feed-status" role="alert">
          <div className="feed-status-card">
            <strong>{t('暂时无法播放本集')}</strong>
            <span>{activeError}</span>
            <div className="feed-status-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}>
                {t('重试本集')}
              </button>
              <button type="button" className="btn btn-outline btn-sm" onClick={onOpenInLibrary}>
                {t('在剧库打开')}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={onErrorNext}
                disabled={errorAction.disabled}
              >
                {t(errorAction.label)}
              </button>
            </div>
          </div>
        </div>
      )}

      {!loading && listError && (
        <div className="feed-status" role="alert">
          <div className="feed-status-card">
            <strong>{listError}</strong>
            <div className="feed-status-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={onReloadTab}>
                {t('重新加载')}
              </button>
              <button type="button" className="btn btn-outline btn-sm" onClick={onNavigateBrowse}>
                {t('返回发现')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

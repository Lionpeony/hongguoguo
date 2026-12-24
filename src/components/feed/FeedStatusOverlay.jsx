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
            <div className="feed-status-icon" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="44" height="44" fill="none">
                <rect x="4" y="4" width="40" height="40" rx="12" fill="#121215" stroke="rgba(255,255,255,0.14)" />
                <ellipse cx="24" cy="40" rx="14" ry="5" fill="#e50914" fillOpacity="0.45" />
                <polygon points="20,16 32,24 20,32" fill="#f5f5f7" />
                <circle cx="34" cy="14" r="4" fill="#d80812" stroke="#121215" strokeWidth="1.5" />
              </svg>
            </div>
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
            <div className="feed-status-icon" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="44" height="44" fill="none">
                <rect x="4" y="4" width="40" height="40" rx="12" fill="#121215" stroke="rgba(255,255,255,0.14)" />
                <ellipse cx="24" cy="40" rx="14" ry="5" fill="#e50914" fillOpacity="0.45" />
                <circle cx="24" cy="23" r="8" stroke="#f5f5f7" strokeWidth="2.2" />
                <path d="M24 19v5M24 28h.01" stroke="#f5f5f7" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </div>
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

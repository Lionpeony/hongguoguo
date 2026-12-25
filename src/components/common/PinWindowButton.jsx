import React from 'react';
import { Pin, PinOff } from 'lucide-react';
import { t } from '../../i18n';

/**
 * 统一 32×32 桌面窗口置顶图钉按钮（工作站顶栏与推荐流/播放页共用）。
 */
export default function PinWindowButton({
  alwaysOnTop = false,
  disabled = false,
  onToggle,
  className = 'discover-top-icon',
}) {
  const label = t(alwaysOnTop ? '取消置顶' : '置顶窗口');
  return (
    <button
      type="button"
      className={`${className} ${alwaysOnTop ? 'is-on text-[var(--action-text)] bg-white/[0.10]' : ''}`.trim()}
      aria-pressed={alwaysOnTop}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onToggle}
    >
      {alwaysOnTop
        ? <PinOff size={16} strokeWidth={1.75} aria-hidden="true" />
        : <Pin size={16} strokeWidth={1.75} aria-hidden="true" />}
    </button>
  );
}

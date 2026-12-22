import { useHotkeys } from 'react-hotkeys-hook';

// 基于 react-hotkeys-hook 的播放器作用域快捷键封装。
// 默认自动忽略 input / textarea / select / contenteditable 焦点态，防止搜索/评论时误触发。
export function usePlayerHotkeys({
  enabled = true,
  onTogglePlay,
  onSeekBack,
  onSeekForward,
  onVolumeUp,
  onVolumeDown,
  onToggleMute,
  onPrev,
  onNext,
  onToggleFullscreen,
  onEscape,
}) {
  const opts = { enabled, enableOnFormTags: false, preventDefault: true };

  useHotkeys('space', () => onTogglePlay?.(), opts, [onTogglePlay, enabled]);
  useHotkeys('left', () => onSeekBack?.(), opts, [onSeekBack, enabled]);
  useHotkeys('right', () => onSeekForward?.(), opts, [onSeekForward, enabled]);
  useHotkeys('up', () => onVolumeUp?.(), opts, [onVolumeUp, enabled]);
  useHotkeys('down', () => onVolumeDown?.(), opts, [onVolumeDown, enabled]);
  useHotkeys('m', () => onToggleMute?.(), opts, [onToggleMute, enabled]);
  useHotkeys('f', () => onToggleFullscreen?.(), opts, [onToggleFullscreen, enabled]);
  useHotkeys('pageup', () => onPrev?.(), opts, [onPrev, enabled]);
  useHotkeys('pagedown', () => onNext?.(), opts, [onNext, enabled]);
  useHotkeys('esc', () => onEscape?.(), { enabled, enableOnFormTags: false }, [onEscape, enabled]);
}

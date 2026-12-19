// 画中画快捷键与原生切换：Player 与 RecommendFeed 共用。
// 快捷键 Alt+`（macOS 为 Option+`）：按物理键码匹配，不受输入法和键盘布局影响。
export const isPipShortcut = event => Boolean(event)
  && event.altKey === true && !event.ctrlKey && !event.metaKey && !event.shiftKey
  && event.code === 'Backquote' && !event.isComposing && !event.repeat;

export const PIP_SHORTCUT_LABEL = (platform = '') => (String(platform).includes('Mac') ? 'Option+`' : 'Alt+`');

// 切换系统原生画中画；不支持或失败时抛错，由调用方决定提示文案。
export async function toggleNativePictureInPicture(video, doc = (typeof document !== 'undefined' ? document : null)) {
  if (!video || !doc) return false;
  if (doc.pictureInPictureElement) {
    await doc.exitPictureInPicture();
    return true;
  }
  if (!doc.pictureInPictureEnabled || typeof video.requestPictureInPicture !== 'function') {
    throw new Error('当前系统不支持原生画中画');
  }
  await video.requestPictureInPicture();
  return true;
}

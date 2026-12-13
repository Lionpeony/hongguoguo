// 页面生命周期兜底：被 hidden 的页面不应继续播放媒体。
// 组件自己的 active 逻辑仍是主路径；这里处理遗漏或第三方组件。
export function pauseHiddenMedia(container, activePage) {
  if (!container?.querySelectorAll) return 0;
  let paused = 0;
  for (const main of container.querySelectorAll('main.main-content')) {
    const active = main.dataset?.page === activePage;
    if (main.dataset) main.dataset.active = active ? 'true' : 'false';
    if (active) continue;
    for (const video of main.querySelectorAll?.('video') || []) {
      if (video === container.pictureInPictureElement) continue;
      if (video.paused) continue;
      video.pause();
      paused += 1;
    }
  }
  return paused;
}

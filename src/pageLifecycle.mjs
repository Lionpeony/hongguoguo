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

/**
 * 维护常驻挂载页面 LRU 队列：始终保留 pinned（如 recommend 唯一播放页）与当前页，
 * 其余页面超出 max 上限后按最早访问顺序卸载，防止长期浏览后 DOM 与缓存持续增长。
 */
export function updateVisitedPages(pages, nextPage, { max = 4, pinned = ['recommend'] } = {}) {
  const list = Array.isArray(pages) ? pages.filter(id => id !== nextPage) : [];
  const next = [...list, nextPage];
  const limit = Math.max(1, Number(max) || 4);
  if (next.length <= limit) return next;
  const keep = new Set([...pinned, nextPage]);
  const result = [...next];
  for (let i = 0; i < result.length && result.length > limit; ) {
    if (!keep.has(result[i])) result.splice(i, 1);
    else i += 1;
  }
  return result;
}

import { useDrag } from '@use-gesture/react';

// 基于 @use-gesture/react 的推荐流上下滑切剧手势 hook。
// 仅在垂直滑动位移或速度超过阈值时触发回调，避免与水平操作或点击冲突。
export function useFeedGesture({
  enabled = true,
  onPrev,
  onNext,
  distanceThreshold = 64,
  velocityThreshold = 0.45,
}) {
  return useDrag(
    ({ last, movement: [, my], velocity: [, vy], direction: [, dy], cancel }) => {
      if (!enabled) {
        cancel();
        return;
      }
      if (!last) return;
      const farEnough = Math.abs(my) >= distanceThreshold;
      const fastEnough = vy >= velocityThreshold && Math.abs(my) >= 24;
      if (!farEnough && !fastEnough) return;
      if (dy < 0 || my < 0) onNext?.();
      else onPrev?.();
    },
    {
      enabled,
      axis: 'y',
      filterTaps: true,
      pointer: { touch: true },
    }
  );
}

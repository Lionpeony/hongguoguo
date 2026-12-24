import { useDrag } from '@use-gesture/react';

// 基于 @use-gesture/react 的推荐流上下滑切剧手势 hook。
// 支持拖拽过程实时跟手偏移与边界橡皮筋阻尼（通过 onDragOffset 直接写 DOM transform，零重渲染）；
// 仅在松手位移或速度超过阈值时触发切剧回调，未达阈值时由调用方平滑回弹。
export function useFeedGesture({
  enabled = true,
  onPrev,
  onNext,
  onDragOffset,
  canPrev = true,
  canNext = true,
  distanceThreshold = 64,
  velocityThreshold = 0.45,
}) {
  return useDrag(
    ({ last, movement: [, my], velocity: [, vy], direction: [, dy], cancel }) => {
      if (!enabled) {
        onDragOffset?.(0, false, false);
        cancel();
        return;
      }
      if (!last) {
        const atBoundary = (my > 0 && !canPrev) || (my < 0 && !canNext);
        const damped = atBoundary
          ? Math.sign(my) * Math.pow(Math.abs(my), 0.72)
          : Math.sign(my) * Math.min(Math.abs(my), Math.pow(Math.abs(my), 0.94));
        onDragOffset?.(damped, true, false);
        return;
      }
      const farEnough = Math.abs(my) >= distanceThreshold;
      const fastEnough = vy >= velocityThreshold && Math.abs(my) >= 24;
      const goingNext = dy < 0 || my < 0;
      const canTrigger = (farEnough || fastEnough) && (goingNext ? canNext : canPrev);
      if (!canTrigger) {
        onDragOffset?.(0, false, true);
        return;
      }
      onDragOffset?.(0, false, false);
      if (goingNext) onNext?.();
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

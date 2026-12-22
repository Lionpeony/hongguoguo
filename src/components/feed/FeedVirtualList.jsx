import React, { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

// 通用虚拟列表：条目数超过阈值时启用窗口化渲染，避免百条以上评论/弹幕造成 DOM 卡顿。
export function FeedVirtualList({
  items,
  estimateSize = 72,
  overscan = 6,
  threshold = 30,
  className = '',
  scrollRef,
  getItemKey,
  renderItem,
}) {
  const internalRef = useRef(null);
  const parentRef = scrollRef || internalRef;
  const shouldVirtualize = items.length >= threshold;

  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? items.length : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateSize,
    overscan,
    getItemKey: getItemKey ? (index) => getItemKey(items[index], index) : undefined,
  });

  if (!shouldVirtualize) {
    return (
      <ul className={className}>
        {items.map((item, index) => renderItem(item, index))}
      </ul>
    );
  }

  return (
    <ul
      className={className}
      style={{
        height: `${virtualizer.getTotalSize()}px`,
        width: '100%',
        position: 'relative',
      }}
    >
      {virtualizer.getVirtualItems().map((virtualRow) => {
        const item = items[virtualRow.index];
        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={virtualizer.measureElement}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualRow.start}px)`,
            }}
          >
            {renderItem(item, virtualRow.index)}
          </div>
        );
      })}
    </ul>
  );
}

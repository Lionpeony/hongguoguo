import React, { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../i18n';

// 追剧枢纽的四个视图：两个来自观看记录，两个来自收藏与预约。
export const FOLLOW_TABS = [
  { id: 'following', label: '继续观看' },
  { id: 'history', label: '观看历史' },
  { id: 'favorites', label: '收藏' },
  { id: 'reservations', label: '预约' },
];

export default function FollowHubHeader({ active, onSelect, actions = null, subtitle, title = '追剧' }) {
  const trackRef = useRef(null);
  const tabRefs = useRef([]);
  const [pill, setPill] = useState(null);

  useLayoutEffect(() => {
    let cancelled = false;
    const update = () => {
      if (cancelled) return;
      const index = FOLLOW_TABS.findIndex((tab) => tab.id === active);
      const element = tabRefs.current[index];
      if (!element) return;
      setPill({ left: element.offsetLeft, width: element.offsetWidth });
    };
    update();

    const observer = new ResizeObserver(update);
    if (trackRef.current) observer.observe(trackRef.current);
    tabRefs.current.forEach((element) => element && observer.observe(element));
    document.fonts?.ready?.then(update).catch(() => {});
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [active]);

  const handleKeyDown = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const current = FOLLOW_TABS.findIndex((tab) => tab.id === active);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = (current + delta + FOLLOW_TABS.length) % FOLLOW_TABS.length;
    onSelect?.(FOLLOW_TABS[next].id);
    requestAnimationFrame(() => tabRefs.current[next]?.focus());
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div
        ref={trackRef}
        className="studio-tab-track inline-flex self-start items-center p-1 rounded-full border border-white/[0.09] bg-[#141418]"
        role="tablist"
        aria-label={t('追剧视图')}
        aria-orientation="horizontal"
        onKeyDown={handleKeyDown}
      >
        {pill && (
          <span
            aria-hidden="true"
            className="studio-tab-pill"
            style={{ transform: `translateX(${pill.left}px)`, width: pill.width }}
          />
        )}
        {FOLLOW_TABS.map((tab, index) => {
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              ref={(element) => { tabRefs.current[index] = element; }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className={`studio-tab h-8 min-w-[80px] px-4 rounded-full text-[13px] font-medium whitespace-nowrap transition-colors duration-200 cursor-pointer ${
                selected ? 'text-white font-semibold' : 'text-white/55 hover:text-white/85'
              }`}
              onClick={() => onSelect?.(tab.id)}
            >
              {t(tab.label)}
            </button>
          );
        })}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  );
}

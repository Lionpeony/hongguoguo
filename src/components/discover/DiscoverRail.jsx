import React from 'react';
import { t } from '../../i18n';
import CoverImage from '../CoverImage';

// 红果 · STUDIO 原版悬浮窄胶囊左栏：品牌牌 + 悬浮毛玻璃胶囊导航 + 底部方形续播卡，保留全站 94% 视野给内容。
const RAIL_ITEMS = [
  { id: 'recommend', label: '推荐流', icon: 'recommend' },
  { id: 'browse', label: '发现片库', icon: 'explore' },
  { id: 'rankings', label: '热播刻度', icon: 'local_fire_department' },
  { divider: true },
  { id: 'history', label: '追剧与历史', icon: 'history' },
  { id: 'calendar', label: '收藏与上新', icon: 'bookmark' },
  { id: 'account', label: '账号中心', icon: 'person' },
  { id: 'settings', label: '设置', icon: 'settings' },
];

const tooltipClass = 'pointer-events-none opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-150 delay-150 absolute left-[calc(100%+12px)] px-2.5 py-1 rounded-[10px] bg-[#18181c]/90 backdrop-blur-xl border border-white/[0.08] text-[11px] font-medium text-white/95 whitespace-nowrap shadow-xl z-50';

export default function DiscoverRail({ page, onNavigate, latestResume, resumePercent = 45, resumePulse = false, onPrefetch, onCancelPrefetch, onResumeCover }) {
  const resumeId = latestResume?.series_id || latestResume?.seriesId;
  const resumeTitle = latestResume?.series_title || latestResume?.title || '';
  const resumeEp = `EP.${String((latestResume?.vid_index || latestResume?.episodeIndex) || 1).padStart(2, '0')}`;
  const resumeStart = Number(latestResume?.position || latestResume?.start_time || 0);
  return (
    <aside className="flex flex-col items-center justify-between shrink-0 z-40 w-[82px] py-3 pl-3 pr-1 h-full relative" aria-label={t('主导航栏')}>
      <button
        type="button"
        aria-label="红果 · STUDIO"
        title="红果 · STUDIO"
        onClick={() => onNavigate?.('recommend')}
        className="group relative w-11 h-11 rounded-[16px] bg-gradient-to-br from-[#E50914] to-[#8f060d] flex items-center justify-center shadow-[0_10px_24px_rgba(229,9,20,0.35)] border border-white/20 hover:scale-105 transition-transform cursor-pointer shrink-0"
      >
        <span className="font-display font-bold text-base tracking-tighter text-white">H<span className="text-white/75 text-xs">S</span></span>
        <span className={tooltipClass}>红果 · STUDIO</span>
      </button>

      <nav className="flex flex-col items-center gap-1.5 py-2.5 px-1.5 rounded-[28px] bg-white/[0.05] backdrop-blur-2xl border border-white/[0.1] shadow-[0_16px_40px_rgba(0,0,0,0.55)]" aria-label={t('主导航')}>
        {RAIL_ITEMS.map((item, index) => {
          if (item.divider) return <div key={`divider-${index}`} className="w-5 h-px bg-white/[0.12] my-1" aria-hidden="true" />;
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`group relative flex items-center justify-center w-10 h-10 rounded-[9999px] transition-all cursor-pointer ${active
                ? 'bg-gradient-to-br from-[#E50914] to-[#c40710] text-white shadow-[0_0_20px_rgba(229,9,20,0.55)] ring-1 ring-white/25'
                : 'text-white/55 hover:text-white hover:bg-white/10'}`}
              aria-label={t(item.label)}
              aria-current={active ? 'page' : undefined}
              onMouseEnter={() => onPrefetch?.(item.id)}
              onMouseLeave={() => onCancelPrefetch?.()}
              onFocus={() => onPrefetch?.(item.id)}
              onClick={() => onNavigate?.(item.id)}
            >
              <span
                className="material-symbols-outlined text-[20px]"
                aria-hidden="true"
                style={{ fontVariationSettings: active ? "'FILL' 1, 'wght' 500, 'GRAD' 0, 'opsz' 24" : "'FILL' 0, 'wght' 350, 'GRAD' 0, 'opsz' 24" }}
              >{item.icon}</span>
              <span className={tooltipClass}>{t(item.label)}</span>
            </button>
          );
        })}
      </nav>

      <div className="hg-rail-bottom w-full">
        {resumeId ? (
          <button
            type="button"
            id="mini-continue-btn"
            aria-label={t(`续播 ${resumeTitle} ${resumeEp}`)}
            onClick={() => window.electronAPI?.playSeries?.({ seriesId: resumeId, resume: true, ...(resumeStart > 5 ? { startTime: resumeStart } : {}) })}
            className={`group relative w-full rounded-[16px] bg-gradient-to-b from-white/[0.08] to-[#E50914]/[0.14] hover:to-[#E50914]/[0.24] backdrop-blur-2xl border border-white/[0.12] hover:border-white/25 p-1.5 flex flex-col items-center gap-1 shadow-[0_12px_28px_rgba(0,0,0,0.5)] transition-all duration-200 active:scale-95 cursor-pointer ${resumePulse ? 'is-resume-pulse' : ''}`}
          >
            <span className="relative block w-full aspect-square rounded-[12px] overflow-hidden bg-black">
              <CoverImage
                src={latestResume?.cover}
                alt={resumeTitle}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                fallback={<span className="w-full h-full flex items-center justify-center bg-[#201f1f] text-white/40"><span className="material-symbols-outlined text-[18px]">movie</span></span>}
                onExhausted={() => {
                  const sid = String(resumeId || '');
                  if (!sid || !window.electronAPI?.getPublicDetails) return;
                  window.electronAPI.getPublicDetails(sid).then((d) => {
                    const fresh = d?.cover || d?.series_cover || d?.data?.cover || '';
                    if (fresh) onResumeCover?.(fresh);
                  }).catch(() => {});
                }}
              />
              <span className="absolute inset-0 bg-black/35 flex items-center justify-center" aria-hidden="true">
                <span className="w-6 h-6 rounded-[9999px] bg-[#E50914] text-white flex items-center justify-center shadow-[0_0_12px_rgba(229,9,20,0.6)]">
                  <span className="material-symbols-outlined text-[14px]" style={{ fontVariationSettings: "'FILL' 1, 'wght' 500" }}>play_arrow</span>
                </span>
              </span>
              <span className="w-1.5 h-1.5 rounded-[9999px] bg-[#ff4d58] animate-pulse absolute top-1.5 right-1.5" aria-hidden="true" />
            </span>
            <span className="w-full px-0.5 flex flex-col items-center gap-0.5 min-w-0">
              <span className="text-[10px] font-semibold text-white truncate max-w-full leading-tight">{resumeTitle}</span>
              <span className="text-[9px] font-display font-medium tabular-nums text-[#ff9aa2] leading-tight">{resumeEp}</span>
              <span className="w-full h-[2px] bg-white/15 rounded-[9999px] overflow-hidden mt-0.5">
                <span className="block h-full bg-[#E50914] rounded-[9999px]" style={{ width: `${resumePercent}%` }} />
              </span>
            </span>
            <span className={tooltipClass}>{t('正在追')} · {resumeTitle} {resumeEp}</span>
          </button>
        ) : null}
      </div>
    </aside>
  );
}

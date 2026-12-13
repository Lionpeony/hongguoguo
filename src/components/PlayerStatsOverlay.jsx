import { Msi } from "./msi";
import React from 'react';
import { t, useLanguage } from '../i18n';

const PROVIDER_LABELS = {
  openhongguo: 'OpenHongguo',
  sdk: '社区 SDK',
  official: '官方直连',
  site: '官网兜底',
  hongguo: '官方片源',
  local: '本地缓存',
};

function computeBufferedAhead(video) {
  if (!video || !video.buffered || typeof video.buffered.length !== 'number') return 0;
  const current = Number(video.currentTime) || 0;
  try {
    for (let i = 0; i < video.buffered.length; i += 1) {
      const start = video.buffered.start(i);
      const end = video.buffered.end(i);
      if (current >= start - 0.5 && current <= end) {
        return Math.max(0, end - current);
      }
    }
  } catch {}
  return 0;
}

export default function PlayerStatsOverlay({
  open,
  onClose,
  videoRef,
  stats = {},
  fps = 0,
  loudness = null,
}) {
  useLanguage();
  if (!open) return null;

  const video = videoRef?.current;
  const width = Number(video?.videoWidth) || Number(stats.width) || 0;
  const height = Number(video?.videoHeight) || Number(stats.height) || 0;
  const resolutionText = width > 0 && height > 0 ? `${width} × ${height}` : (stats.quality || '—');
  const codecRaw = String(stats.codec || '').toUpperCase() || 'AUTO';
  const decoderMode = stats.software ? t('Wasm 软解 (@libmedia)') : t('原生硬件/系统解码');
  const providerKey = String(stats.sourceProvider || '').toLowerCase();
  const providerLabel = PROVIDER_LABELS[providerKey] || (stats.sourceProvider || t('在线片源'));
  const bufferedAhead = computeBufferedAhead(video);
  const streamMode = stats.cached
    ? t('本地缓存')
    : stats.streaming
      ? t('流式直连')
      : t('解密后播放');

  return (
    <div
      className="studio-no-drag pointer-events-auto absolute top-[72px] left-6 z-50 w-[290px] rounded-2xl bg-[#14110C]/[0.94] backdrop-blur-xl border border-[#F7F3EA]/[0.09] px-4 py-3.5 text-[11px] text-[#F7F3EA]/85 shadow-[0_24px_64px_rgba(0,0,0,0.85)] select-text"
      role="status"
      aria-label={t('媒体诊断信息')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[#F7F3EA]/[0.08]">
        <div className="flex items-center gap-1.5 font-medium text-[#F7F3EA]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#E7C365]" />
          <span>{t('媒体诊断 (Stats)')}</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            aria-label={t('关闭诊断信息')}
            className="studio-no-drag w-7 h-7 rounded-lg hover:bg-[#F7F3EA]/[0.08] flex items-center justify-center text-[#B8AFA0] hover:text-[#F7F3EA] transition-colors cursor-pointer"
          >
            <Msi className="material-symbols-outlined text-[15px]">close</Msi>
          </button>
        )}
      </div>

      <dl className="grid grid-cols-[78px_1fr] gap-y-1.5 gap-x-2 tabular-nums">
        <dt className="text-white/50">{t('片源通道')}</dt>
        <dd className="text-right font-medium text-white truncate">{providerLabel} · {streamMode}</dd>

        <dt className="text-white/50">{t('视频编码')}</dt>
        <dd className="text-right font-medium text-white truncate">{codecRaw}</dd>

        <dt className="text-white/50">{t('解码管线')}</dt>
        <dd className="text-right font-medium text-white truncate">{decoderMode}</dd>

        <dt className="text-white/50">{t('画质与帧率')}</dt>
        <dd className="text-right font-medium text-white">
          {resolutionText}{fps > 0 ? ` · ${fps} FPS` : ''}
        </dd>

        <dt className="text-white/50">{t('前向缓冲')}</dt>
        <dd className="text-right font-medium text-white">{bufferedAhead.toFixed(1)} s</dd>

        <dt className="text-white/50">{t('响度均衡')}</dt>
        <dd className="text-right font-medium text-white truncate">
          {loudness?.enabled
            ? t('开启 (+{0} dB / 压限 {1} dB)', [loudness.makeupDb, Math.abs(loudness.reductionDb || 0).toFixed(1)])
            : t('已关闭（直通）')}
        </dd>
      </dl>
    </div>
  );
}

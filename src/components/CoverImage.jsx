import React, { useEffect, useState } from 'react';

const BYTEIMG_NOVEL_RE = /^(https?:\/\/)p\d+(-novel\.byteimg\.com\/.*)$/i;
const FALLBACK_PREFIXES = ['p3', 'p9', 'p1', 'p6'];

function buildCandidates(src) {
  if (!src || typeof src !== 'string') return [];
  const normalized = src.trim().replace(/^http:\/\//i, 'https://');
  const match = normalized.match(BYTEIMG_NOVEL_RE);
  if (!match) return [normalized];
  const [, proto, rest] = match;
  // 始终以原始 URL 为首选，失败后再依次回退其他 byteimg 节点。
  const candidates = [normalized];
  for (const prefix of FALLBACK_PREFIXES) {
    const next = `${proto}${prefix}${rest}`;
    if (!candidates.includes(next)) candidates.push(next);
  }
  return candidates;
}

/**
 * 封面图片组件：带 no-referrer、byteimg 多节点自动回退与失败占位兜底。
 * 不使用 opacity-0 等待 onLoad，避免命中缓存或切换标签时竞态导致图片永久隐形。
 */
export default function CoverImage({
  src,
  alt = '',
  className,
  loading = 'eager',
  fallback = null,
  onExhausted,
}) {
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setAttempt(0);
  }, [src]);

  const candidates = buildCandidates(src);
  if (!candidates.length || attempt >= candidates.length) {
    return fallback;
  }

  return (
    <img
      src={candidates[attempt]}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        const next = attempt + 1;
        setAttempt(next);
        if (next >= candidates.length) onExhausted?.();
      }}
    />
  );
}

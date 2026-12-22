import React, { useEffect, useState } from 'react';

const BYTEIMG_NOVEL_RE = /^(https?:\/\/)p\d+(-novel\.byteimg\.com\/.*)$/i;
const FALLBACK_PREFIXES = ['p3', 'p9', 'p1', 'p6'];
// 全局记住最近一次成功加载的 byteimg 节点，后续新封面直接优先走健康节点
let preferredByteimgPrefix = '';

function buildCandidates(src) {
  if (!src || typeof src !== 'string') return [];
  const normalized = src.trim().replace(/^http:\/\//i, 'https://');
  const match = normalized.match(BYTEIMG_NOVEL_RE);
  if (!match) return [normalized];
  const [, proto, rest] = match;
  const candidates = [];
  if (preferredByteimgPrefix) {
    candidates.push(`${proto}${preferredByteimgPrefix}${rest}`);
  }
  if (!candidates.includes(normalized)) candidates.push(normalized);
  for (const prefix of FALLBACK_PREFIXES) {
    const next = `${proto}${prefix}${rest}`;
    if (!candidates.includes(next)) candidates.push(next);
  }
  return candidates;
}

/**
 * 封面图片组件：带 no-referrer、健康节点记忆、byteimg 多节点自动回退、淡入与失败占位兜底。
 */
export default function CoverImage({
  src,
  alt = '',
  className,
  loading = 'lazy',
  fallback = null,
  onExhausted,
}) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setLoaded(false);
  }, [src]);

  const candidates = buildCandidates(src);
  if (!candidates.length || attempt >= candidates.length) {
    return fallback;
  }

  const currentUrl = candidates[attempt];

  return (
    <img
      src={currentUrl}
      alt={alt}
      className={`${className || ''} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => {
        setLoaded(true);
        const m = currentUrl.match(/^(?:https?:\/\/)(p\d+)-novel\.byteimg\.com\//i);
        if (m) preferredByteimgPrefix = m[1].toLowerCase();
      }}
      onError={() => {
        const next = attempt + 1;
        setAttempt(next);
        if (next >= candidates.length) onExhausted?.();
      }}
    />
  );
}

import React, { useEffect, useState } from 'react';

const BYTEIMG_NOVEL_RE = /^(https?:\/\/)p\d+(-novel\.byteimg\.com\/.*)$/i;
const BYTEIMG_SHRINK_RE = /~tplv-shrink:\d+:0\.image$/i;
const COVER_HOST_RE = /^https:\/\/(?:[^/]+\.)?(?:byteimg\.com|fqnovelpic\.com)\//i;
const FALLBACK_PREFIXES = ['p3', 'p9', 'p1', 'p6'];

function shouldUseHgImgProxy() {
  return typeof window !== 'undefined'
    && Boolean(window.__TAURI_INTERNALS__)
    && (window.location?.hostname === 'tauri.localhost' || window.location?.protocol === 'tauri:');
}

function wrapProxy(url) {
  if (!shouldUseHgImgProxy() || !COVER_HOST_RE.test(url)) return url;
  return `http://hgimg.localhost/?u=${encodeURIComponent(url)}`;
}

function buildCandidates(src, thumbWidth) {
  if (!src || typeof src !== 'string') return [];
  const normalized = src.trim().replace(/^http:\/\//i, 'https://');
  const sized = (thumbWidth && BYTEIMG_SHRINK_RE.test(normalized))
    ? normalized.replace(BYTEIMG_SHRINK_RE, `~tplv-shrink:${thumbWidth}:0.image`)
    : normalized;
  const rawList = [sized];
  if (sized !== normalized) rawList.push(normalized);

  const match = sized.match(BYTEIMG_NOVEL_RE);
  if (match) {
    const [, proto, rest] = match;
    for (const prefix of FALLBACK_PREFIXES) {
      const next = `${proto}${prefix}${rest}`;
      if (!rawList.includes(next)) rawList.push(next);
    }
  }

  // 桌面端优先走 Rust `hgimg://` 直连缓存协议（自动绕开系统代理 + LRU 缓存）；失败自动回退直链 HTTPS。
  const out = [];
  for (const url of rawList) {
    const proxied = wrapProxy(url);
    if (!out.includes(proxied)) out.push(proxied);
  }
  for (const url of rawList) {
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/**
 * 封面图片组件：
 * - 桌面端走 `hgimg://` 自定义协议（Rust `.no_proxy()` 直连 + 内存 LRU 缓存），失败回退 HTTPS
 * - 支持按容器尺寸 `thumbWidth` 请求缩略变体（320 / 240）与 `fetchPriority` 首屏提权
 * - 不使用 opacity-0 等待 onLoad，避免命中缓存或切换标签时竞态导致图片永久隐形。
 */
export default function CoverImage({
  src,
  alt = '',
  className,
  loading = 'eager',
  fetchPriority,
  thumbWidth,
  fallback = null,
  onExhausted,
}) {
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setAttempt(0);
  }, [src, thumbWidth]);

  const candidates = buildCandidates(src, thumbWidth);
  if (!candidates.length || attempt >= candidates.length) {
    return fallback;
  }

  return (
    <img
      src={candidates[attempt]}
      alt={alt}
      className={className}
      loading={loading}
      fetchPriority={fetchPriority}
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

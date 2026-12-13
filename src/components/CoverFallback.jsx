import React from 'react';

// 缺封面时的标题化占位：用剧名首字与剧名本身表达内容，不再显示空白 3:4 卡。
export default function CoverFallback({ title = '', compact = false }) {
  const label = String(title || '').trim();
  const initial = label ? Array.from(label)[0] : '剧';
  return (
    <div className={`hg-cover-fallback${compact ? ' is-compact' : ''}`} aria-hidden="true">
      <span className="hg-cover-fallback-mark">{initial}</span>
      {!compact && label ? <span className="hg-cover-fallback-title">{label}</span> : null}
    </div>
  );
}

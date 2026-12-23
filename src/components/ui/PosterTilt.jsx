import React, { useCallback, useRef } from 'react';
import './ui-primitives.css';

/**
 * 克制的 3D 视差微倾 + 暖金扫光容器（参照 react-parallax-tilt / apple-tv-card，零新依赖）。
 * 仅建议用于排行榜 TOP 1 或详情页 Hero 等单/少量大封面，不建议挂在高密度 24+ 网格上。
 */
export function PosterTilt({
  maxTilt = 5,
  scale = 1.015,
  className = '',
  style,
  children,
  ...props
}) {
  const ref = useRef(null);

  const handleMove = useCallback(
    (event) => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const rx = (0.5 - py) * 2 * maxTilt;
      const ry = (px - 0.5) * 2 * maxTilt;
      el.style.setProperty('--tilt-rx', `${rx.toFixed(2)}deg`);
      el.style.setProperty('--tilt-ry', `${ry.toFixed(2)}deg`);
      el.style.setProperty('--tilt-scale', String(scale));
      el.style.setProperty('--glare-x', `${(px * 100).toFixed(1)}%`);
      el.style.setProperty('--glare-y', `${(py * 100).toFixed(1)}%`);
      el.style.setProperty('--glare-o', '1');
    },
    [maxTilt, scale],
  );

  const handleLeave = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--tilt-rx', '0deg');
    el.style.setProperty('--tilt-ry', '0deg');
    el.style.setProperty('--tilt-scale', '1');
    el.style.setProperty('--glare-o', '0');
  }, []);

  return (
    <div
      ref={ref}
      className={`hg-poster-tilt${className ? ` ${className}` : ''}`}
      style={style}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      {...props}
    >
      {children}
      <span className="hg-poster-glare" aria-hidden="true" />
    </div>
  );
}

export default PosterTilt;

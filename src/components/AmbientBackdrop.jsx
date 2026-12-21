import React, { useEffect, useRef } from 'react';

// 低分辨率画布预模糊环境背景：把封面模糊一次性烘焙进位图，再交给浏览器平滑放大。
// 避免对大尺寸元素使用 CSS filter: blur() / backdrop-filter：滚动或位移动画时不会反复栅格化整屏模糊层。
export default function AmbientBackdrop({
  cover,
  className = '',
  width = 64,
  blur = 4,
  saturate = 60,
  opacity = 0.25,
  style,
}) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    if (!cover) {
      canvas.style.opacity = '0';
      return undefined;
    }
    let cancelled = false;
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled) return;
      const sw = image.naturalWidth;
      const sh = image.naturalHeight;
      if (!sw || !sh) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 16 / 9;
      const cw = Math.max(32, Math.round(width));
      const ch = Math.max(12, Math.round(cw / Math.min(8, Math.max(0.5, ratio))));
      canvas.width = cw;
      canvas.height = ch;
      const context = canvas.getContext('2d');
      if (!context) return;
      // 居中 cover 裁切，取与原 object-cover 一致的构图。
      let cropW = sw;
      let cropH = sh;
      let sx = 0;
      let sy = 0;
      if (sw / sh > cw / ch) {
        cropW = (sh * cw) / ch;
        sx = (sw - cropW) / 2;
      } else {
        cropH = (sw * ch) / cw;
        sy = (sh - cropH) / 2;
      }
      const pad = blur * 2;
      context.save();
      try { context.filter = `blur(${blur}px) saturate(${saturate}%)`; } catch { /* 旧内核不支持 ctx.filter 时降级为纯缩放柔化 */ }
      // 略微外扩绘制，避免滤镜模糊把四边拉出透明暗边。
      context.drawImage(image, sx, sy, cropW, cropH, -pad, -pad, cw + pad * 2, ch + pad * 2);
      context.restore();
      canvas.style.opacity = String(opacity);
    };
    image.src = cover;
    return () => { cancelled = true; };
  }, [cover, width, blur, saturate, opacity]);
  return (
    <canvas
      ref={canvasRef}
      className={`pointer-events-none ${className}`}
      style={{ opacity: 0, transition: 'opacity 420ms cubic-bezier(0.23, 1, 0.32, 1)', ...style }}
      aria-hidden="true"
    />
  );
}

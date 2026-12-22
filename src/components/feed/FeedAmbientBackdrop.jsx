import React, { useEffect, useRef } from 'react';

// 片源准备状态：模糊封面由低分辨率画布一次性栅格化，再用 CSS 放大成柔和底图。
// 直接对全屏层使用 filter: blur() 会在视频逐帧刷新或加载动画运行时反复重栅格化整层，
// 导致 GPU 进程与渲染进程持续占用近一个 CPU 核心、点击延迟明显。
export function FeedAmbientBackdrop({ cover }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cover) return undefined;
    let cancelled = false;
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled) return;
      const width = 96;
      const height = 54;
      const sw = image.naturalWidth;
      const sh = image.naturalHeight;
      if (!sw || !sh) return;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return;
      // 居中 cover 裁切，取与原 bg-cover 一致的构图。
      let cropW = sw;
      let cropH = sh;
      let sx = 0;
      let sy = 0;
      if (sw / sh > width / height) {
        cropW = (sh * width) / height;
        sx = (sw - cropW) / 2;
      } else {
        cropH = (sw * height) / width;
        sy = (sh - cropH) / 2;
      }
      context.save();
      try { context.filter = 'blur(2px) saturate(50%)'; } catch { /* 旧内核无 ctx.filter 时降级为纯缩放柔化 */ }
      // 略微外扩绘制，避免滤镜模糊把四边拉出透明暗边。
      context.drawImage(image, sx, sy, cropW, cropH, -3, -3, width + 6, height + 6);
      context.restore();
      requestAnimationFrame(() => {
        if (!cancelled) canvas.style.opacity = '0.12';
      });
    };
    image.src = cover;
    return () => { cancelled = true; };
  }, [cover]);
  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full scale-105"
      style={{ opacity: 0, transition: 'opacity 500ms cubic-bezier(0.23, 1, 0.32, 1)' }}
      aria-hidden="true"
    />
  );
}

export default FeedAmbientBackdrop;

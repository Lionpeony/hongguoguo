// 切集持帧：把上一集当前画面冻结到画布，新集首帧就绪后再淡出画布露出新画面，
// 避免清空 src 到下一帧之间整屏回到黑底、亮度和画面突兀跳变。
export function captureHoldFrame(canvas, video, fitMode) {
  if (!canvas || !video) return false;
  const width = Number(video.videoWidth) || 0;
  const height = Number(video.videoHeight) || 0;
  if (!width || !height || video.readyState < 2) return false;
  const maxSide = 1920;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const pixelWidth = Math.max(1, Math.round(width * scale));
  const pixelHeight = Math.max(1, Math.round(height * scale));
  try {
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(video, 0, 0, pixelWidth, pixelHeight);
    canvas.style.objectFit = fitMode || 'contain';
    return true;
  } catch {
    return false;
  }
}

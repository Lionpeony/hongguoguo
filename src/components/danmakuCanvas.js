const widthCache = new Map();
let measureCtx = null;

function getMeasureContext() {
  if (measureCtx) return measureCtx;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
    return measureCtx;
  } catch {
    return null;
  }
}

function fontSpec(fontSize) {
  return `500 ${fontSize}px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif`;
}

export function measureDanmakuWidth(text, fontSize) {
  const key = `${fontSize}:${text}`;
  const cached = widthCache.get(key);
  if (cached !== undefined) return cached;
  const ctx = getMeasureContext();
  let width;
  if (ctx) {
    ctx.font = fontSpec(fontSize);
    width = Math.ceil(ctx.measureText(text).width) + 12;
  } else {
    width = (Array.from(String(text || '')).length + 1) * fontSize;
  }
  if (widthCache.size > 1500) widthCache.clear();
  widthCache.set(key, width);
  return width;
}

/**
 * 单层 Canvas 高帧率渲染弹幕，同时校准每条弹幕的真实宽度以杜绝同轨追尾重叠。
 */
export function renderDanmakuCanvas(canvas, items, { width, height, fontSize, opacity }) {
  if (!canvas || !(width > 0) || !(height > 0)) return;
  const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!items || !items.length) return;

  ctx.globalAlpha = Math.max(0.1, Math.min(1, (opacity ?? 100) / 100));
  ctx.font = fontSpec(fontSize);
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.6, Math.round(fontSize * 0.10));
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item || !item.text) continue;
    const measured = measureDanmakuWidth(item.text, fontSize);
    if (measured > 0 && Math.abs((item.width || 0) - measured) > 2) {
      item.width = measured;
    }
    const x = Math.round(item.x);
    const y = Math.round(item.y);
    ctx.strokeText(item.text, x, y);
    ctx.fillStyle = item.color || '#FFFFFF';
    ctx.fillText(item.text, x, y);
  }
}

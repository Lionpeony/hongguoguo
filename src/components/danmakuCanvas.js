const EMOJI_CDN = 'https://lf3-static.bytednsdoc.com/obj/eden-cn/ukj-slcvu-oadvyn/ljhwZthlaukjlkulzlp/share/emoji/8662';
const emojiCache = new Map();
const widthCache = new Map();
const spriteCache = new Map();
const WIDTH_CACHE_MAX = 1500;
const WIDTH_CACHE_EVICT = 300;
const SPRITE_CACHE_MAX = 240;
let measureCtx = null;

function pruneMapOldest(map, maxSize, evictCount) {
  if (map.size <= maxSize) return;
  let removed = 0;
  for (const key of map.keys()) {
    map.delete(key);
    removed += 1;
    if (removed >= evictCount) break;
  }
}

function getDanmakuSprite(item, { fontSize, dpr, measuredWidth }) {
  if (typeof document === 'undefined' || !item?.text) return null;
  const color = item.color || '#FFFFFF';
  const hasImages = Boolean(item.images?.length);
  const key = `${dpr}:${fontSize}:${color}:${item.text}`;
  const cached = spriteCache.get(key);
  if (cached) {
    // LRU 续期
    spriteCache.delete(key);
    spriteCache.set(key, cached);
    return cached;
  }
  // 含表情时，如果仍有表情未加载完，先直接绘制但不写入缓存，待加载完后再固化位图。
  if (hasImages) {
    for (const { id } of item.images) {
      if (!getEmojiImage(id)) return null;
    }
  }
  const padX = Math.max(4, Math.ceil(fontSize * 0.2));
  const padY = Math.max(4, Math.ceil(fontSize * 0.2));
  const logicalW = Math.max(1, Math.ceil(measuredWidth) + padX * 2);
  const logicalH = Math.max(1, Math.ceil(fontSize * 1.4) + padY * 2);
  const off = document.createElement('canvas');
  off.width = Math.ceil(logicalW * dpr);
  off.height = Math.ceil(logicalH * dpr);
  const octx = off.getContext('2d');
  if (!octx) return null;
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.font = fontSpec(fontSize);
  octx.textBaseline = 'top';
  octx.lineJoin = 'round';
  octx.lineWidth = Math.max(1.6, Math.round(fontSize * 0.10));
  octx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
  octx.fillStyle = color;

  const drawX = padX;
  const drawY = padY;
  if (!hasImages) {
    octx.strokeText(item.text, drawX, drawY);
    octx.fillText(item.text, drawX, drawY);
  } else {
    let cursorX = drawX;
    let start = 0;
    const emojiSize = Math.round(fontSize * (16 / 14));
    const emojiY = Math.round(drawY + Math.max(0, (fontSize - emojiSize) * 0.5));
    for (const { offset, id, emoji } of item.images) {
      if (offset > start) {
        const seg = item.text.slice(start, offset);
        octx.strokeText(seg, cursorX, drawY);
        octx.fillText(seg, cursorX, drawY);
        cursorX += octx.measureText(seg).width;
      }
      const img = getEmojiImage(id);
      if (img) {
        octx.drawImage(img, Math.round(cursorX + 1), emojiY, emojiSize, emojiSize);
        cursorX += emojiSize + 2;
      } else {
        octx.strokeText(emoji, cursorX, drawY);
        octx.fillText(emoji, cursorX, drawY);
        cursorX += octx.measureText(emoji).width;
      }
      start = offset + emoji.length;
    }
    if (start < item.text.length) {
      const tail = item.text.slice(start);
      octx.strokeText(tail, cursorX, drawY);
      octx.fillText(tail, cursorX, drawY);
    }
  }

  const sprite = { canvas: off, logicalW, logicalH, padX, padY };
  pruneMapOldest(spriteCache, SPRITE_CACHE_MAX - 1, 1);
  spriteCache.set(key, sprite);
  return sprite;
}

function getEmojiImage(id) {
  if (typeof Image === 'undefined') return null;
  let entry = emojiCache.get(id);
  if (!entry) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    entry = { img, ready: false };
    img.onload = () => { entry.ready = img.naturalWidth > 0; };
    img.onerror = () => { entry.ready = false; };
    img.src = `${EMOJI_CDN}/emoji_dr_${id}.png`;
    emojiCache.set(id, entry);
  }
  return entry.ready ? entry.img : null;
}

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

export function measureDanmakuWidth(itemOrText, fontSize) {
  const isItem = itemOrText && typeof itemOrText === 'object';
  const text = isItem ? itemOrText.text : itemOrText;
  const images = isItem ? itemOrText.images : null;
  if (!images?.length) {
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
    pruneMapOldest(widthCache, WIDTH_CACHE_MAX - 1, WIDTH_CACHE_EVICT);
    widthCache.set(key, width);
    return width;
  }
  const ctx = getMeasureContext();
  if (!ctx) return (Array.from(String(text || '')).length + 1) * fontSize;
  ctx.font = fontSpec(fontSize);
  const emojiSize = Math.ceil(fontSize * (16 / 14)) + 2;
  let total = 0;
  let start = 0;
  for (const { offset, emoji } of images) {
    if (offset > start) total += ctx.measureText(text.slice(start, offset)).width;
    total += emojiSize;
    start = offset + emoji.length;
  }
  if (start < text.length) total += ctx.measureText(text.slice(start)).width;
  return Math.ceil(total) + 12;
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
    const measured = measureDanmakuWidth(item, fontSize);
    if (measured > 0 && Math.abs((item.width || 0) - measured) > 2) {
      item.width = measured;
    }
    const x = Math.round(item.x);
    const y = Math.round(item.y);
    const sprite = getDanmakuSprite(item, { fontSize, dpr, measuredWidth: measured });
    if (sprite) {
      ctx.drawImage(sprite.canvas, x - sprite.padX, y - sprite.padY, sprite.logicalW, sprite.logicalH);
      continue;
    }
    ctx.fillStyle = item.color || '#FFFFFF';
    if (!item.images?.length) {
      ctx.strokeText(item.text, x, y);
      ctx.fillText(item.text, x, y);
      continue;
    }
    let cursorX = x;
    let start = 0;
    const emojiSize = Math.round(fontSize * (16 / 14));
    const emojiY = Math.round(y + Math.max(0, (fontSize - emojiSize) * 0.5));
    for (const { offset, id, emoji } of item.images) {
      if (offset > start) {
        const seg = item.text.slice(start, offset);
        ctx.strokeText(seg, cursorX, y);
        ctx.fillText(seg, cursorX, y);
        cursorX += ctx.measureText(seg).width;
      }
      const img = getEmojiImage(id);
      if (img) {
        ctx.drawImage(img, Math.round(cursorX + 1), emojiY, emojiSize, emojiSize);
        cursorX += emojiSize + 2;
      } else {
        ctx.strokeText(emoji, cursorX, y);
        ctx.fillText(emoji, cursorX, y);
        cursorX += ctx.measureText(emoji).width;
      }
      start = offset + emoji.length;
    }
    if (start < item.text.length) {
      const tail = item.text.slice(start);
      ctx.strokeText(tail, cursorX, y);
      ctx.fillText(tail, cursorX, y);
    }
  }
}

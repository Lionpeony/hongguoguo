// 引力场 / 双星 随机发现视图：纯数据分层与槽位几何定义。

export const GRAVITY_MODES = [
  { id: 'dual', label: '双星' },
  { id: 'live', label: '真人剧' },
  { id: 'comic', label: '漫剧' },
  { id: 'watchlist', label: '追剧' },
];

// 桌面宽屏 8 张无重叠放射槽位（相对于舞台容器中心百分比定位，中央保留搜索栏安全区）。
export const GRAVITY_SLOTS = [
  { id: 'left-anchor', role: 'anchor', badge: '真人剧', style: { left: '6%', top: '23%', width: '16.5%' } },
  { id: 'top-left', role: 'satellite', style: { left: '26.5%', top: '5%', width: '13.5%' } },
  { id: 'top-right', role: 'satellite', style: { left: '57.5%', top: '5%', width: '13.5%' } },
  { id: 'right-anchor', role: 'anchor', badge: '漫剧', style: { right: '6%', top: '23%', width: '16.5%' } },
  { id: 'bottom-1', role: 'satellite', style: { left: '12%', bottom: '5%', width: '13%' } },
  { id: 'bottom-2', role: 'satellite', style: { left: '28.5%', bottom: '5%', width: '13%' } },
  { id: 'bottom-3', role: 'satellite', style: { left: '57%', bottom: '5%', width: '13%' } },
  { id: 'bottom-4', role: 'satellite', style: { right: '11.5%', bottom: '5%', width: '13%' } },
];

/** 去重并随机洗牌（不修改原数组） */
export function pickBatch(pool = [], count = 8, excludeIds = new Set()) {
  const seen = new Set();
  const unique = [];
  for (const item of pool) {
    const id = String(item?.series_id || item?.id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(item);
  }
  if (unique.length <= count) return unique;

  const fresh = unique.filter((item) => !excludeIds.has(String(item?.series_id || item?.id)));
  const source = fresh.length >= count ? fresh : unique;
  const copy = [...source];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

/** 构造「双星」混合展示数组（左右锚点优先放真人剧与漫剧） */
export function arrangeDualStars(livePool = [], comicPool = [], fallbackPool = [], excludeIds = new Set()) {
  const livePick = pickBatch(livePool, 4, excludeIds);
  const comicPick = pickBatch(comicPool, 4, excludeIds);
  if (livePick.length >= 1 && comicPick.length >= 1) {
    const merged = [
      livePick[0],
      livePick[1],
      comicPick[1],
      comicPick[0],
      livePick[2],
      livePick[3],
      comicPick[2],
      comicPick[3],
    ].filter(Boolean);
    if (merged.length >= 8) return merged.slice(0, 8);
    const used = new Set(merged.map((x) => String(x?.series_id || x?.id)));
    const extra = pickBatch(fallbackPool, 8 - merged.length, used);
    return [...merged, ...extra].slice(0, 8);
  }
  return pickBatch(fallbackPool.length ? fallbackPool : [...livePool, ...comicPool], 8, excludeIds);
}

// 漫游 · 翻卡发现：纯数据模式与无重复抽样工具。

export const ROAM_MODES = [
  { id: 'all', label: '全部' },
  { id: 'live', label: '真人剧' },
  { id: 'comic', label: '漫剧' },
  { id: 'watchlist', label: '追剧' },
];

export const FAN_OFFSETS = [-2, -1, 0, 1, 2];

/** 扇形 5 卡几何参数（中心卡为 0，展幅更舒展、景深层次更分明） */
export const FAN_POSE = {
  0: { x: 0, y: 0, rotate: 0, scale: 1, zIndex: 30, opacity: 1, brightness: 1 },
  1: { x: 108, y: 14, rotate: 7.5, scale: 0.91, zIndex: 20, opacity: 0.92, brightness: 0.76 },
  [-1]: { x: -108, y: 14, rotate: -7.5, scale: 0.91, zIndex: 20, opacity: 0.92, brightness: 0.76 },
  2: { x: 198, y: 34, rotate: 14, scale: 0.81, zIndex: 10, opacity: 0.56, brightness: 0.52 },
  [-2]: { x: -198, y: 34, rotate: -14, scale: 0.81, zIndex: 10, opacity: 0.56, brightness: 0.52 },
};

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

/** 混合真人剧与漫剧作为「全部」翻卡池 */
export function arrangeMixedDeck(livePool = [], comicPool = [], fallbackPool = [], count = 10, excludeIds = new Set()) {
  const half = Math.ceil(count / 2);
  const livePick = pickBatch(livePool, half, excludeIds);
  const comicPick = pickBatch(comicPool, count - livePick.length, excludeIds);
  const merged = [];
  const maxLen = Math.max(livePick.length, comicPick.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (livePick[i]) merged.push(livePick[i]);
    if (comicPick[i]) merged.push(comicPick[i]);
  }
  if (merged.length >= count) return merged.slice(0, count);
  const used = new Set(merged.map((x) => String(x?.series_id || x?.id)));
  const extra = pickBatch(fallbackPool, count - merged.length, used);
  return [...merged, ...extra].slice(0, count);
}

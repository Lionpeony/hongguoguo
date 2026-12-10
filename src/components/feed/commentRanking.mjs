// 评论排序与「神评」挑选：纯函数，便于单测。
// 口径：神评 = 点赞数严格大于 100 的评论中点赞最高的那一条；并列取最早发布。

export const FEATURED_MIN_LIKES = 100;

const likesOf = item => Number(item?.likes) || 0;
const timeOf = item => Number(item?.createdAt) || 0;

// 'hot' 最热：点赞降序，并列取更早发布；'new' 最新：发布时间降序。
// 用原始下标兜底，保证排序稳定（createdAt 缺失时不会打乱相对顺序）。
export function sortComments(items, mode = 'hot') {
  const list = Array.isArray(items) ? items : [];
  const decorated = list.map((item, index) => ({ item, index }));
  decorated.sort((a, b) => {
    if (mode === 'new') {
      const diff = timeOf(b.item) - timeOf(a.item);
      return diff !== 0 ? diff : a.index - b.index;
    }
    const byLikes = likesOf(b.item) - likesOf(a.item);
    if (byLikes !== 0) return byLikes;
    const byTime = timeOf(a.item) - timeOf(b.item);
    return byTime !== 0 ? byTime : a.index - b.index;
  });
  return decorated.map(entry => entry.item);
}

// 只返回唯一一条神评；没有达标评论时返回 null。
export function pickFeatured(items) {
  const list = Array.isArray(items) ? items : [];
  let best = null;
  for (const item of list) {
    if (likesOf(item) <= FEATURED_MIN_LIKES) continue;
    if (!best) { best = item; continue; }
    const byLikes = likesOf(item) - likesOf(best);
    if (byLikes > 0) { best = item; continue; }
    // 并列：取更早发布；两边都没有时间则保留先出现的那条。
    if (byLikes === 0 && timeOf(item) > 0 && (timeOf(best) === 0 || timeOf(item) < timeOf(best))) best = item;
  }
  return best;
}

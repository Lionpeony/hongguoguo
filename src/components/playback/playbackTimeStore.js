// 极简播放时钟订阅器：把高频 onTimeUpdate 隔离在 RecommendFeed React 渲染树之外，
// 让进度条、时间码与隐藏细线直接通过 DOM ref 更新（0 次/秒父组件重渲染）。
export function createPlaybackTimeStore(initial = 0) {
  let current = Number(initial) || 0;
  const listeners = new Set();

  return {
    get: () => current,
    set: (next) => {
      const value = Number.isFinite(Number(next)) ? Number(next) : 0;
      if (value === current) return;
      current = value;
      for (const listener of listeners) listener(value);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

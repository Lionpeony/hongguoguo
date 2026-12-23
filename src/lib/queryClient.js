import { QueryClient } from '@tanstack/react-query';

// 全局共享的 React Query 客户端（SWR 策略）：
// 面向桌面端短剧播放器，切回页面先复用缓存再静默刷新，减少重复 IPC / 网络请求。
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3 * 60 * 1000,
      gcTime: 15 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
  },
});

import { QueryClient } from '@tanstack/react-query';

// 全局共享的 React Query 客户端：
// 面向桌面端短剧播放器，默认适中缓存时间，避免频繁切页重复发起 IPC / 网络请求。
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
  },
});

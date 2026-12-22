'use strict';
// 渲染冒烟：用 Vite SSR 逐个渲染核心页面首帧，捕获初始化顺序（TDZ）等会触发“界面出现异常”的错误。
// 不需要图形会话；运行：node scripts/check-render-smoke.cjs
const React = require('react');
const originalStore = React.useSyncExternalStore;
React.useSyncExternalStore = (subscribe, getSnapshot, getServerSnapshot) => originalStore(subscribe, getSnapshot, getServerSnapshot || getSnapshot);
const { renderToStaticMarkup } = require('react-dom/server');

const PAGES = [
  ['/src/App.jsx', {}],
  ['/src/components/RecommendFeed.jsx', { active: true }],
  ['/src/components/Settings.jsx', { active: true }],
  ['/src/components/DesktopUxSettings.jsx', { active: true }],
  ['/src/components/TasteAndLibrarySection.jsx', { active: true }],
  ['/src/components/AccountMessagesAndCreatorSection.jsx', { active: true, signedIn: true }],
  ['/src/components/ReleaseCalendar.jsx', { active: true }],
  ['/src/components/Browse.jsx', { active: true }],
  ['/src/components/Rankings.jsx', { active: true }],
  ['/src/components/SeriesDetail.jsx', { seriesId: '1', active: true }],
  ['/src/components/WatchHistory.jsx', { active: true }],
  ['/src/components/AccountManagement.jsx', { active: true }],
];

function installBrowserMocks() {
  const noop = () => {};
  const storage = { getItem: () => null, setItem: noop, removeItem: noop };
  globalThis.window = {
    electronAPI: new Proxy({ platform: 'win32' }, {
      get(target, key) {
        if (key in target) return target[key];
        if (String(key).startsWith('on')) return () => noop;
        return async () => ({ success: true, enabled: false, settings: {}, results: [], items: [] });
      },
    }),
    addEventListener: noop, removeEventListener: noop, dispatchEvent: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    location: { reload: noop, href: 'http://localhost/' },
    localStorage: storage, innerWidth: 1280, innerHeight: 720,
  };
  globalThis.document = {
    title: '', baseURI: 'http://localhost/',
    createElement: () => ({ style: {}, setAttribute: noop, canPlayType: () => '' }),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener: noop, removeEventListener: noop,
    documentElement: { setAttribute: noop, style: { setProperty: noop }, classList: { add: noop, remove: noop } },
  };
  globalThis.localStorage = storage;
  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32', onLine: true, userAgent: '' }, configurable: true });
}

(async () => {
  // React 的 SSR 警告（useLayoutEffect 等）与 i18n 缺词提示不影响结论，静默以保证输出可读。
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  const { createServer } = await import('vite');
  const server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    resolve: { dedupe: ['react', 'react-dom', '@tanstack/react-query'] },
    ssr: { noExternal: ['@tanstack/react-query'] },
  });
  installBrowserMocks();
  let failed = 0;
  const lines = [];
  try {
    const { QueryClient, QueryClientProvider } = await server.ssrLoadModule('@tanstack/react-query');
    for (const [file, props] of PAGES) {
      try {
        const mod = await server.ssrLoadModule(file);
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
        const html = renderToStaticMarkup(
          React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(mod.default, props))
        );
        lines.push(`PASS ${file} (${html.length})`);
      } catch (error) {
        failed += 1;
        lines.push(`FAIL ${file}: ${error && error.message}`);
      }
    }
  } finally {
    await server.close();
    console.error = originalError;
    console.warn = originalWarn;
  }
  console.log(lines.join('\n'));
  if (failed) { console.log(`渲染冒烟失败：${failed} 个页面`); process.exit(1); }
  console.log(`渲染冒烟通过：${PAGES.length} 个页面`);
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });

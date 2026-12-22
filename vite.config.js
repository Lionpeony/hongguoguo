// 红果短剧 8.5 正式版：前端构建配置，运行版本由 package.json 提供。
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const analyze = process.env.ANALYZE === '1';

export default defineConfig(async () => {
  const plugins = [react()];
  if (analyze) {
    const { visualizer } = await import('rollup-plugin-visualizer');
    plugins.push(
      visualizer({
        filename: 'dist-react/stats.html',
        template: 'treemap',
        gzipSize: true,
        brotliSize: true,
        open: false,
      })
    );
  }
  return {
  plugins,
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist-react',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react/')) return 'vendor-icons';
          if (id.includes('node_modules/@radix-ui/') && !id.endsWith('.css')) return 'vendor-radix';
          if (id.includes('/src/i18n/')) {
            // 英文/繁体词典按需加载：不要和运行时代码并进首屏 i18n chunk。
            if (id.endsWith('zh-TW.json') || id.endsWith('templates.zh-TW.json')) return 'i18n-zh-tw';
            if (id.endsWith('en.json') || id.endsWith('templates.json')) return 'i18n-en';
            return 'i18n';
          }
          return undefined;
        },
      },
    },
  },
  };
});

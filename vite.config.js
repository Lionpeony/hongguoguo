// 红果短剧 8.5 正式版：前端构建配置，运行版本由 package.json 提供。
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), {
    name: 'development-csp',
    apply: 'serve',
    // React Refresh injects an inline preamble only in the development server.
    transformIndexHtml: html => html.replace("script-src 'self' blob: 'wasm-unsafe-eval';", "script-src 'self' blob: 'wasm-unsafe-eval' 'unsafe-inline';")
      .replace("connect-src 'self'", "connect-src 'self' ws: wss:"),
  }],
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
          if (id.includes('node_modules/@libmedia/')) return 'vendor-avplayer';
          if (id.includes('node_modules/anime4k-webgpu/')) return 'vendor-anime4k';
          if (id.includes('node_modules/lucide-react/')) return 'vendor-icons';
          if (id.includes('node_modules/framer-motion')) return 'vendor-motion';
          if (id.includes('node_modules/@react-spring/')) return 'vendor-motion';
          if (id.includes('node_modules/gsap/')) return 'vendor-gsap';
          if (id.includes('node_modules/@headlessui/')) return 'vendor-headlessui';
          if (id.includes('node_modules/@radix-ui/') && !id.endsWith('.css')) return 'vendor-radix';
          if (id.includes('/src/i18n/')) return 'i18n';
          return undefined;
        },
      },
    },
  },
});

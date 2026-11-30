import { defineConfig } from 'vite';

// base './' so the built page works from any folder, including GitHub Pages
export default defineConfig({
  base: './',
  // two pages: the app, and the bench that checks it on real clips
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: { input: { main: 'index.html', bench: 'bench.html' } },
  },
  test: { include: ['test/**/*.test.ts'], testTimeout: 120000 },
} as never);

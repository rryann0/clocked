import { defineConfig } from 'vite';

// base './' so the built page works from any folder, including GitHub Pages
export default defineConfig({
  base: './',
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 900 },
  test: { include: ['test/**/*.test.ts'], testTimeout: 120000 },
} as never);

import { defineConfig } from '@playwright/test';

// Runs against the built page (npm run build first), in real Chrome so
// H.264 clips decode the way they do for a person.
export default defineConfig({
  testDir: 'e2e',
  testIgnore: ['tools/**'],
  timeout: 120_000,
  use: { channel: 'chrome', baseURL: 'http://localhost:4317', viewport: { width: 1440, height: 900 } },
  webServer: { command: 'npx vite preview --port 4317 --strictPort', port: 4317, reuseExistingServer: true },
});

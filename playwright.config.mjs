import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'browser-tests',
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 880 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  webServer: {
    command: 'node tools/dev.mjs',
    url: 'http://127.0.0.1:4173/health',
    reuseExistingServer: false
  }
});

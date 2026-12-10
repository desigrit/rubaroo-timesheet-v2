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
  webServer: [
    {
      command: 'node tools/dev.mjs',
      env: { PORT: '4176', DEMO_ROLES: '1' },
      url: 'http://127.0.0.1:4176/health',
      reuseExistingServer: false
    },
    {
      command: 'node tools/dev.mjs',
      env: { PORT: '4175' },
      url: 'http://127.0.0.1:4175/health',
      reuseExistingServer: false
    },
    {
      command: 'node tools/dev.mjs',
      url: 'http://127.0.0.1:4173/health',
      reuseExistingServer: false
    },
    {
      command: 'node tools/dev.mjs',
      env: { PORT: '4174', DEMO_TODAY: '2027-03-01' },
      url: 'http://127.0.0.1:4174/health',
      reuseExistingServer: false
    }
  ]
});

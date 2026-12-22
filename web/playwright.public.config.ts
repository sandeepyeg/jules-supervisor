import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-public',
  timeout: 30000,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4174',
    headless: true,
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { browserName: 'chromium', viewport: { width: 1280, height: 900 } }
    },
    {
      name: 'mobile-390',
      use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    },
    {
      name: 'mobile-320',
      use: { browserName: 'chromium', viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true }
    }
  ],
  webServer: {
    command: 'npm run build:public && npm run preview:public -- --port 4174',
    url: 'http://127.0.0.1:4174/',
    reuseExistingServer: true,
    timeout: 60000
  }
});

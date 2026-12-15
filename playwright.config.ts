import { defineConfig } from '@playwright/test'
export default defineConfig({
  testMatch: '**/*.spec.ts',
  timeout: 60000,
  use: { baseURL: 'http://127.0.0.1:5199', channel: process.env.CHROMIUM ? 'chromium' : 'chrome' },
  webServer: {
    command: 'npm run dev -- --port 5199 --strictPort',
    url: 'http://127.0.0.1:5199',
    env: { MUSE_LIBRARY: '.local/e2e-' + Date.now() },
  },
})

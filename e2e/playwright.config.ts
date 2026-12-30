import { defineConfig, devices } from '@playwright/test'
import { API_URL, MOBILE, WEB_URL } from './helpers/env'

// Set E2E_REUSE=1 to keep servers (and the data in saathi_e2e) from an earlier run while writing tests.
const reuseExistingServer = process.env.E2E_REUSE === '1'

export default defineConfig({
  testDir: './tests',
  // One worker: the admin queue and the OTP log are shared by every test. Each test still uses its own users and trips.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    // The ID selfie is taken with a live camera: Chromium gets a fake one and allows it without a prompt.
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'mobile',
      // 375x812 phone viewport on Chromium (the web app is mobile-first).
      use: { ...devices['Desktop Chrome'], ...MOBILE },
    },
  ],
  webServer: [
    {
      // Fresh saathi_e2e database, own API build, OTP codes written to .logs/api.log.
      command: 'bash scripts/start-api.sh',
      url: `${API_URL}/health`,
      timeout: 180_000,
      reuseExistingServer,
    },
    {
      command: 'npx vite --port 5273 --strictPort --bypass-lock',
      cwd: '../web',
      env: { VITE_API_URL: API_URL },
      url: WEB_URL,
      timeout: 60_000,
      reuseExistingServer,
    },
  ],
})

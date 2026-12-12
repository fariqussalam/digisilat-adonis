/**
 * Browser acceptance suite (Flashwright, a faster drop-in fork of Playwright).
 *
 * Run with `bun run test:e2e` after `bun run web:build`. Each test boots its own
 * server on a disposable database (see e2e/fixtures.ts), so tests run in
 * parallel without sharing state. Files are named `*.e2e.ts` so `bun test`
 * never picks them up.
 */
import './e2e/env'
import { defineConfig, devices } from '@playwright/test'
import { resolveChromiumLibraryPath } from './src/exports/pdf'

// This machine lacks some Chromium system libraries; reuse the same fallback
// directory the PDF export uses. Workers inherit the variable.
const libs = await resolveChromiumLibraryPath().catch(() => null)
if (libs && !(process.env.LD_LIBRARY_PATH ?? '').split(':').includes(libs)) {
  process.env.LD_LIBRARY_PATH = [libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')
}

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Each test runs its own server and browser context; one per CPU is fine.
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : '100%',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  reporter: process.env.CI ? 'line' : [['list'], ['html', { open: 'never', outputFolder: 'test-results/e2e-report' }]],
  outputDir: 'test-results/e2e',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    // Locale-sensitive screens are Indonesian; keep the clock zone the app uses.
    timezoneId: 'Asia/Jakarta',
  },
})

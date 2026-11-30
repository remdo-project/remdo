import { devices } from '@playwright/test';
import process from 'node:process';
import os from 'node:os';
import { resolveCollabServerOrigin } from '../../src/platform/net/origins.ts';

// eslint-disable-next-line node/no-process-env
const { PLAYWRIGHT_WORKERS } = process.env;

// Both suites start their own collaboration server the same way: the command
// reads the port block from the environment Playwright inherits, so the entry
// stays correct under each suite's shifted PORT_BASE and DATA_DIR.
export const collaborationWebServer = {
  name: 'collaboration',
  command: 'pnpm exec tsx src/collaboration-server/main.ts',
  url: new URL('/ready', resolveCollabServerOrigin()).href,
  // Playwright kills webServers with SIGKILL by default; give Hocuspocus a chance
  // to shut down its document store cleanly first.
  gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 } as const,
};

export const playwrightBaseConfig = {
  testDir: 'tests/e2e',
  outputDir: 'data/test-results/playwright',
  // The environment gives a string, which Playwright accepts only as a percentage.
  workers: PLAYWRIGHT_WORKERS === undefined
    ? Math.max(2, os.cpus().length - 1)
    : PLAYWRIGHT_WORKERS.endsWith('%') ? PLAYWRIGHT_WORKERS : Number(PLAYWRIGHT_WORKERS),
  fullyParallel: true,
};

export const chromium = devices['Desktop Chrome'];

export const dockerBrowserUse = {
  ignoreHTTPSErrors: true,
  launchOptions: {
    args: ['--ignore-certificate-errors'],
  },
};

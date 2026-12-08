import { defineConfig } from '@playwright/test';
import process from 'node:process';
import { chromium, dockerBrowserUse, playwrightBaseConfig } from './config/playwright/base';

// eslint-disable-next-line node/no-process-env -- The Docker launcher owns the isolated instance.
const { DOCKER_TEST_ORIGIN } = process.env;

export default defineConfig({
  ...playwrightBaseConfig,
  fullyParallel: false,
  workers: 1,
  // CI's default dot reporter hides per-test durations, which the CI job split is balanced on.
  reporter: 'list',
  testMatch: /docker\/(?:production|cache-freshness|offline-documents|offline-shell)\.spec\.ts/u,
  use: {
    ...chromium,
    ...dockerBrowserUse,
    baseURL: DOCKER_TEST_ORIGIN,
  },
});

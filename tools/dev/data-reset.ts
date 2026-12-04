#!/usr/bin/env tsx
import process from 'node:process';

import { config } from '#config';
import { INTERNAL_SERVICE_HOST } from '#platform/net/origins';
import { buildFixtureState } from '#tests-common/markdown-fixture';
import { listFixtureNames, readFixtureMarkdown } from '#tools/fixtures';
import { waitForPortOpen } from '../lib/net';
import { resetDevelopmentData } from './reset-development-data';

async function main(): Promise<void> {
  if (!config.isDev) {
    throw new Error('dev:data-reset only runs in development.');
  }
  if (process.argv.length > 2) {
    throw new Error('Usage: pnpm run dev:data-reset');
  }
  const collabReady = waitForPortOpen(INTERNAL_SERVICE_HOST, config.env.COLLAB_SERVER_PORT);
  const fixtureNames = await listFixtureNames();
  const markdown = new Map(await Promise.all(
    fixtureNames.map(async (name) => [name, await readFixtureMarkdown(name)] as const),
  ));
  const fixtures = new Map(Array.from(markdown, ([name, text]) => [name, buildFixtureState(text)] as const));
  console.info(`Found ${fixtures.size} fixtures.`);

  if (!(await collabReady)) {
    throw new Error(
      `Development collaboration service did not become ready on port ${config.env.COLLAB_SERVER_PORT}.`,
    );
  }
  const result = await resetDevelopmentData(fixtures, markdown);
  console.info(`Seeded ${result.documentCount} documents and ${result.workspaceCount} workspaces across ${result.userCount} users.`);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

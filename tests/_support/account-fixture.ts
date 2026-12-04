import { randomUUID } from 'node:crypto';
import { request } from 'playwright';
import { provisionDjangoUser } from '#tools/django-user';
import { readFixtureMarkdown } from '#tools/fixtures';
import { resolveApiServerOrigin } from '#platform/net/origins';
import type { components } from '#platform/http/api-schema';
import DEVELOPMENT_USERS from '../../backend/fixtures/development-users.json' with { type: 'json' };
import { createTestAuthAccount } from './auth-account';
import { authenticateDjangoTestUser } from './django-auth';

/** Isolated copies of the ordinary development user; only Shared outline has a recipient. */
export async function createAccountFixture() {
  const instance = randomUUID();
  const owner = { ...DEVELOPMENT_USERS.user, email: createTestAuthAccount(`owner-${instance}`).email };
  const recipient = { ...DEVELOPMENT_USERS.user, email: createTestAuthAccount(`recipient-${instance}`).email };
  const privateOutline = { title: 'Private outline', fixture: 'tree' } as const;
  const sharedOutline = { title: 'Shared outline', fixture: 'flat' } as const;

  await Promise.all([provisionDjangoUser(owner), provisionDjangoUser(recipient)]);
  const client = await request.newContext({ baseURL: resolveApiServerOrigin() });
  try {
    const headers = { 'X-CSRFToken': await authenticateDjangoTestUser(client, resolveApiServerOrigin(), owner) };
    const insert = async ({ title, fixture }: { title: string; fixture: string }) =>
      ({ op: 'insert', parent: 'me', kind: 'workspace', text: title, content: await readFixtureMarkdown(fixture) });
    const response = await client.post('/api/notes', {
      headers,
      data: { operations: await Promise.all([insert(privateOutline), insert(sharedOutline)]), expected: {}, dryRun: false },
      failOnStatusCode: true,
    });
    const [privateId, sharedId] = (await response.json() as components['schemas']['CallResult']).results.map(({ ref }) => String(ref));
    await client.post(`/api/workspaces/${sharedId}/access`, {
      headers, data: { email: recipient.email }, failOnStatusCode: true,
    });
    return {
      owner,
      recipient,
      workspaces: {
        privateOutline: { ...privateOutline, id: privateId },
        sharedOutline: { ...sharedOutline, id: sharedId },
      },
    };
  } finally {
    await client.dispose();
  }
}

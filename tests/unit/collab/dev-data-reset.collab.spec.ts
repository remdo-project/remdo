import { request } from 'playwright';
import { describe, expect, it } from 'vitest';
import type { APIRequestContext } from '@playwright/test';
import type { components } from '#platform/http/api-schema';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { authenticateDjangoTestUser } from '#tests-common/django-auth';
import { createUniqueNoteId } from '#domain/notes/ids';
import { provisionDjangoUser } from '#tools/django-user';
import { createFixtureWorkspaces } from '#tools/fixture-workspace';
import { readFixtureMarkdown } from '#tools/fixtures';
import STABLE_AUTH_USERS from '../../../backend/fixtures/development-users.json';
import { resetDevelopmentData } from '../../../tools/dev/reset-development-data';

async function workspaces(client: APIRequestContext) {
  const response = await client.get('/api/notes/me', { params: { depth: 1 }, failOnStatusCode: true });
  return (await response.json() as { children: Array<{ ref: string; text: string }> }).children;
}

async function readme(client: APIRequestContext, workspace: string) {
  const response = await client.get(`/api/notes/${workspace}/README.md`, { params: { content: 'true' }, failOnStatusCode: true });
  return (await response.json() as components['schemas']['DocumentNote']).content;
}

describe('development fixture setup', { timeout: 60_000 }, () => {
  it('recreates complete fixtures while preserving unrelated workspaces and revoking old sessions', async () => {
    const baseURL = resolveApiServerOrigin();
    const admin = await request.newContext({ baseURL });
    const charlie = await request.newContext({ baseURL });
    const user = await request.newContext({ baseURL });
    const unrelated = { email: 'fixture-charlie@example.test', name: 'Charlie', password: 'charlie-password-1234' };
    try {
      const basic = await readFixtureMarkdown('basic');
      const flat = await readFixtureMarkdown('flat');
      const tree = await readFixtureMarkdown('tree');
      expect(await resetDevelopmentData(new Map([
        ['reset-contract', basic], ['second-fixture', flat], ['tree', tree],
      ]))).toEqual({ workspaceCount: 7, userCount: 2 });
      await authenticateDjangoTestUser(user, baseURL, STABLE_AUTH_USERS.user);
      const userWorkspaces = await workspaces(user);
      expect(userWorkspaces.map(({ text }) => text).sort()).toEqual([
        'New Document', 'fixture: reset-contract', 'fixture: second-fixture', 'fixture: tree', 'shared fixture: tree',
      ]);
      for (const [name, content] of [['fixture: reset-contract', basic], ['fixture: second-fixture', flat]] as const) {
        expect(await readme(user, userWorkspaces.find(({ text }) => text === name)!.ref)).toBe(content);
      }
      await authenticateDjangoTestUser(admin, baseURL, STABLE_AUTH_USERS.admin);
      const first = (await workspaces(admin)).find(({ text }) => text === 'fixture: reset-contract')!;
      await provisionDjangoUser(unrelated);
      const preserved = createUniqueNoteId();
      await createFixtureWorkspaces([{ email: unrelated.email, id: preserved, name: 'Keep', readme: basic }]);
      await authenticateDjangoTestUser(charlie, baseURL, unrelated);

      await resetDevelopmentData(new Map([['reset-contract', flat], ['tree', tree]]));
      expect((await admin.get('/api/current-user')).status()).toBe(403);
      expect(await workspaces(charlie)).toContainEqual(expect.objectContaining({ ref: preserved, text: 'Keep' }));
      expect(await readme(charlie, preserved)).toBe(basic);
      await authenticateDjangoTestUser(admin, baseURL, STABLE_AUTH_USERS.admin);
      const replacement = (await workspaces(admin)).find(({ text }) => text === first.text)!;
      expect(replacement.ref).not.toBe(first.ref);
      expect(await readme(admin, replacement.ref)).toBe(flat);
    } finally {
      await admin.dispose();
      await charlie.dispose();
      await user.dispose();
    }
  });
});

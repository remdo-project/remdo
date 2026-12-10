import { request } from 'playwright';
import { describe, expect, it } from 'vitest';
import type { APIRequestContext } from '@playwright/test';
import type { components } from '#platform/http/api-schema';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { authenticateDjangoTestUser } from '#tests-common/django-auth';
import { createUniqueNoteId } from '#domain/notes/ids';
import { provisionDjangoUser } from '#tools/django-user';
import { createFixtureNotebooks } from '#tools/fixture-notebook';
import { readFixtureMarkdown } from '#tools/fixtures';
import STABLE_AUTH_USERS from '../../../backend/fixtures/development-users.json';
import { resetDevelopmentData } from '../../../tools/dev/reset-development-data';

async function notebooks(client: APIRequestContext) {
  const response = await client.get('/api/notes/me', { params: { depth: 1 }, failOnStatusCode: true });
  return (await response.json() as { children: Array<{ ref: string; text: string }> }).children;
}

async function readme(client: APIRequestContext, notebook: string) {
  const response = await client.get(`/api/notes/${notebook}/README.md`, { params: { content: 'true' }, failOnStatusCode: true });
  return (await response.json() as components['schemas']['DocumentNote']).content;
}

/** The caller's role in each shared notebook, by name. */
async function roles(client: APIRequestContext) {
  const response = await client.get('/api/notebooks', { failOnStatusCode: true });
  const sharing = await response.json() as components['schemas']['NotebookSharing'][];
  const names = new Map((await notebooks(client)).map(({ ref, text }) => [ref, text]));
  return Object.fromEntries(sharing
    .map(({ id, role }) => [names.get(id)!, role] as const)
    .filter(([name]) => name.startsWith('shared: ')));
}

describe('development fixture setup', { timeout: 60_000 }, () => {
  it('recreates complete fixtures while preserving unrelated notebooks and revoking old sessions', async () => {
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
      ]))).toEqual({ notebookCount: 12, userCount: 3 });
      await authenticateDjangoTestUser(user, baseURL, STABLE_AUTH_USERS.user);
      const userNotebooks = await notebooks(user);
      expect(userNotebooks.map(({ text }) => text).sort()).toEqual([
        'My notebook', 'fixture: reset-contract', 'fixture: second-fixture', 'fixture: tree',
        'shared: admin can view', 'shared: user can edit, guest can view', 'shared: user can view',
      ]);
      expect(await roles(user)).toEqual({
        'shared: admin can view': 'owner',
        'shared: user can edit, guest can view': 'edit',
        'shared: user can view': 'view',
      });
      for (const [name, content] of [['fixture: reset-contract', basic], ['fixture: second-fixture', flat]] as const) {
        expect(await readme(user, userNotebooks.find(({ text }) => text === name)!.ref)).toBe(content);
      }
      await authenticateDjangoTestUser(admin, baseURL, STABLE_AUTH_USERS.admin);
      const first = (await notebooks(admin)).find(({ text }) => text === 'fixture: reset-contract')!;
      await provisionDjangoUser(unrelated);
      const preserved = createUniqueNoteId();
      await createFixtureNotebooks([{ email: unrelated.email, id: preserved, name: 'Keep', readme: basic }]);
      await authenticateDjangoTestUser(charlie, baseURL, unrelated);

      await resetDevelopmentData(new Map([['reset-contract', flat], ['tree', tree]]));
      expect((await admin.get('/api/current-user')).status()).toBe(403);
      expect(await notebooks(charlie)).toContainEqual(expect.objectContaining({ ref: preserved, text: 'Keep' }));
      expect(await readme(charlie, preserved)).toBe(basic);
      await authenticateDjangoTestUser(admin, baseURL, STABLE_AUTH_USERS.admin);
      const replacement = (await notebooks(admin)).find(({ text }) => text === first.text)!;
      expect(replacement.ref).not.toBe(first.ref);
      expect(await readme(admin, replacement.ref)).toBe(flat);
    } finally {
      await admin.dispose();
      await charlie.dispose();
      await user.dispose();
    }
  });
});

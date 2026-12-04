import { request } from 'playwright';
import { describe, expect, it } from 'vitest';
import type { APIRequestContext } from '@playwright/test';
import { fixtureComparableState } from '#tests-common/editor-state';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { authenticateDjangoTestUser } from '#tests-common/django-auth';
import { provisionDjangoUser } from '#tools/django-user';
import { createFixtureDocument } from '#tools/fixture-document';
import { buildFixtureState } from '#tests-common/markdown-fixture';
import { readFixtureMarkdown, readFixtureState } from '#tools/fixtures';
import STABLE_AUTH_USERS from '../../../backend/fixtures/development-users.json';
import { resetDevelopmentData } from '../../../tools/dev/reset-development-data';
import { withHeadlessEditor } from '../../../src/headless/headless-editor';

async function documents(client: APIRequestContext) {
  const response = await client.get('/api/documents', { failOnStatusCode: true });
  return await response.json() as Array<{ id: string; title: string }>;
}

async function workspaceNames(client: APIRequestContext) {
  const response = await client.get('/api/notes/me', { params: { depth: 1 }, failOnStatusCode: true });
  return (await response.json() as { children: Array<{ text: string }> }).children.map(({ text }) => text);
}

async function readContent(id: string) {
  const state = await withHeadlessEditor(id, (editor) => editor.getEditorState().toJSON());
  return fixtureComparableState(state, id).root;
}

// This exercises two full resets and durable content loading across both accounts.
// The server flush interval is part of each newly seeded document's completion.
describe('development fixture setup', { timeout: 60_000 }, () => {
  it('recreates complete fixtures while preserving unrelated documents and revoking old sessions', async () => {
    const baseURL = resolveApiServerOrigin();
    const admin = await request.newContext({ baseURL });
    const charlie = await request.newContext({ baseURL });
    const user = await request.newContext({ baseURL });
    const unrelated = { email: 'fixture-charlie@example.test', name: 'Charlie', password: 'charlie-password-1234' };
    try {
      const basic = await readFixtureMarkdown('basic');
      const flat = await readFixtureMarkdown('flat');
      const tree = await readFixtureMarkdown('tree');
      const initial = buildFixtureState(basic);
      const second = buildFixtureState(flat);
      expect(await resetDevelopmentData(new Map([
        ['reset-contract', basic], ['second-fixture', flat], ['tree', tree],
      ]))).toEqual({ documentCount: 6, workspaceCount: 7, userCount: 2 });
      await authenticateDjangoTestUser(user, baseURL, STABLE_AUTH_USERS.user);
      expect((await workspaceNames(user)).sort()).toEqual([
        'New Document', 'fixture: reset-contract', 'fixture: second-fixture', 'fixture: tree', 'shared fixture: tree',
      ]);
      const userDocuments = await documents(user);
      expect(userDocuments.map(({ title }) => title).sort()).toEqual([
        'fixture: reset-contract', 'fixture: second-fixture', 'fixture: tree',
      ]);
      for (const [title, content] of [['fixture: reset-contract', initial], ['fixture: second-fixture', second]] as const) {
        const document = userDocuments.find((entry) => entry.title === title)!;
        expect(await readContent(document.id)).toEqual(fixtureComparableState(content, document.id).root);
      }
      await authenticateDjangoTestUser(admin, baseURL, STABLE_AUTH_USERS.admin);
      const first = (await documents(admin)).find(({ title }) => title === 'fixture: reset-contract')!;
      expect(await readContent(first.id)).toEqual(fixtureComparableState(initial, first.id).root);
      await provisionDjangoUser(unrelated);
      const preserved = await createFixtureDocument({ email: unrelated.email, title: 'Keep' }, initial);
      await authenticateDjangoTestUser(charlie, baseURL, unrelated);

      const restored = buildFixtureState(flat);
      await resetDevelopmentData(new Map([['reset-contract', flat], ['tree', tree]]));
      expect((await admin.get('/api/current-user')).status()).toBe(403);
      expect(await documents(charlie)).toContainEqual(expect.objectContaining({ id: preserved, title: 'Keep' }));
      expect(await readContent(preserved)).toEqual(fixtureComparableState(initial, preserved).root);
      await authenticateDjangoTestUser(admin, baseURL, STABLE_AUTH_USERS.admin);
      const replacement = (await documents(admin)).find(({ title }) => title === first.title)!;
      expect(replacement.id).not.toBe(first.id);
      expect(await readContent(replacement.id)).toEqual(fixtureComparableState(restored, replacement.id).root);
    } finally {
      await admin.dispose();
      await charlie.dispose();
      await user.dispose();
    }
  });

  it('fails setup when fixture content cannot be loaded', async () => {
    const content = await readFixtureState('basic');
    content.root.children[0]!.type = 'unregistered-fixture-node';
    await provisionDjangoUser(STABLE_AUTH_USERS.admin);
    await expect(createFixtureDocument({ email: STABLE_AUTH_USERS.admin.email, title: 'Invalid' }, content))
      .rejects.toThrow();
  });
});

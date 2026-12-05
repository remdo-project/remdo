import { request } from 'playwright';
import type { APIRequestContext } from 'playwright';
import { expect, it } from 'vitest';
import { createAccountFixture } from '#tests-common/account-fixture';
import { authenticateDjangoTestUser } from '#tests-common/django-auth';
import { resolveApiServerOrigin } from '#platform/net/origins';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_support/timeouts';
import type { components } from '#platform/http/api-schema';

const listed = async (client: APIRequestContext) => {
  const account = await (await client.get('/api/notes/me', { failOnStatusCode: true })).json() as components['schemas']['Note'];
  return account.children!.filter(child => child.text !== 'New Document');
};
const sharing = async (client: APIRequestContext) =>
  await (await client.get('/api/notebooks', { failOnStatusCode: true })).json() as components['schemas']['NotebookSharing'][];

it('recreates known account data without carrying over edits or added grants', async () => {
  const first = await createAccountFixture();
  const writer = await request.newContext({ baseURL: resolveApiServerOrigin() });
  try {
    const headers = { 'X-CSRFToken': await authenticateDjangoTestUser(writer, resolveApiServerOrigin(), first.owner) };
    await writer.post('/api/notes', {
      headers,
      data: { operations: [{ op: 'setText', target: first.notebooks.privateOutline.id, text: 'Changed in one test' }], expected: {}, dryRun: false },
      failOnStatusCode: true,
    });
    await writer.post(`/api/notebooks/${first.notebooks.privateOutline.id}/access`, {
      headers, data: { email: first.recipient.email }, failOnStatusCode: true,
    });
  } finally {
    await writer.dispose();
  }

  const next = await createAccountFixture();
  const client = await request.newContext({ baseURL: resolveApiServerOrigin() });
  const reader = await request.newContext({ baseURL: resolveApiServerOrigin() });
  try {
    await authenticateDjangoTestUser(client, resolveApiServerOrigin(), next.owner);
    const notebooks = await listed(client);
    expect(notebooks.map(notebook => notebook.text).sort()).toEqual(['Private outline', 'Shared outline']);
    expect(notebooks.map(notebook => notebook.ref)).not.toContain(first.notebooks.privateOutline.id);
    const owned = await sharing(client);
    expect(owned.find(notebook => notebook.id === next.notebooks.privateOutline.id)!.members).toEqual([]);
    expect(owned.find(notebook => notebook.id === next.notebooks.sharedOutline.id)!.members)
      .toEqual([expect.objectContaining({ email: next.recipient.email, name: 'User' })]);
    const ownerSession = await (await client.get('/api/auth/browser/v1/auth/session')).json();
    expect(ownerSession).toMatchObject({ data: { user: { is_staff: false } } });

    await authenticateDjangoTestUser(reader, resolveApiServerOrigin(), next.recipient);
    expect((await listed(reader)).map(notebook => notebook.text)).toEqual(['Shared outline']);
    expect((await sharing(reader)).find(notebook => notebook.id === next.notebooks.sharedOutline.id)!.sharedBy)
      .toEqual(expect.objectContaining({ email: next.owner.email, name: 'User' }));
    const recipientSession = await (await reader.get('/api/auth/browser/v1/auth/session')).json();
    expect(recipientSession).toMatchObject({ data: { user: { is_staff: false } } });
  } finally {
    await Promise.all([client.dispose(), reader.dispose()]);
  }
}, SUBPROCESS_TEST_TIMEOUT_MS);

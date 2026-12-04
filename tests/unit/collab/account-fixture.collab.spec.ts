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
  await (await client.get('/api/workspaces', { failOnStatusCode: true })).json() as components['schemas']['WorkspaceSharing'][];

it('recreates known account data without carrying over edits or added grants', async () => {
  const first = await createAccountFixture();
  const writer = await request.newContext({ baseURL: resolveApiServerOrigin() });
  try {
    const headers = { 'X-CSRFToken': await authenticateDjangoTestUser(writer, resolveApiServerOrigin(), first.owner) };
    await writer.post('/api/notes', {
      headers,
      data: { operations: [{ op: 'setText', target: first.workspaces.privateOutline.id, text: 'Changed in one test' }], expected: {}, dryRun: false },
      failOnStatusCode: true,
    });
    await writer.post(`/api/workspaces/${first.workspaces.privateOutline.id}/access`, {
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
    const workspaces = await listed(client);
    expect(workspaces.map(workspace => workspace.text).sort()).toEqual(['Private outline', 'Shared outline']);
    expect(workspaces.map(workspace => workspace.ref)).not.toContain(first.workspaces.privateOutline.id);
    const owned = await sharing(client);
    expect(owned.find(workspace => workspace.id === next.workspaces.privateOutline.id)!.members).toEqual([]);
    expect(owned.find(workspace => workspace.id === next.workspaces.sharedOutline.id)!.members)
      .toEqual([expect.objectContaining({ email: next.recipient.email, name: 'User' })]);
    const ownerSession = await (await client.get('/api/auth/browser/v1/auth/session')).json();
    expect(ownerSession).toMatchObject({ data: { user: { is_staff: false } } });

    await authenticateDjangoTestUser(reader, resolveApiServerOrigin(), next.recipient);
    expect((await listed(reader)).map(workspace => workspace.text)).toEqual(['Shared outline']);
    expect((await sharing(reader)).find(workspace => workspace.id === next.workspaces.sharedOutline.id)!.sharedBy)
      .toEqual(expect.objectContaining({ email: next.owner.email, name: 'User' }));
    const recipientSession = await (await reader.get('/api/auth/browser/v1/auth/session')).json();
    expect(recipientSession).toMatchObject({ data: { user: { is_staff: false } } });
  } finally {
    await Promise.all([client.dispose(), reader.dispose()]);
  }
}, SUBPROCESS_TEST_TIMEOUT_MS);

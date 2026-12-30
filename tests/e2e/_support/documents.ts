import type { Page } from '@playwright/test';
import type { components } from '#platform/http/api-schema';
import { expect } from '@playwright/test';

/** A page or browser context, whose requests carry its session. */
type Requester = Pick<Page, 'request'>;

async function fetchWriteHeaders(page: Requester) {
  // A pooled connection the gateway closed during an idle gap resets on reuse;
  // the GET is idempotent, so retrying that reset is safe.
  const config = await page.request.get('/api/config', { failOnStatusCode: true, maxRetries: 3 });
  const { csrfToken } = await config.json() as components['schemas']['Config'];
  return { 'X-CSRFToken': csrfToken, Origin: new URL(config.url()).origin };
}

export async function callNotes(
  page: Requester,
  operations: Array<components['schemas']['OperationRequest']>,
  expected: Record<string, string | null> = {},
): Promise<components['schemas']['CallResult']> {
  const response = await page.request.post('/api/notes', {
    headers: await fetchWriteHeaders(page),
    data: { operations, expected, dryRun: false },
  });
  await expect(response).toBeOK();
  return await response.json() as components['schemas']['CallResult'];
}

export async function accountNotebooks(page: Requester): Promise<Array<{ ref: string; text: string }>> {
  return ((await (await page.request.get('/api/notes/me')).json()) as { children: Array<{ ref: string; text: string }> }).children;
}

export async function readme(page: Requester, notebook: string): Promise<string> {
  const read = await (await page.request.get(`/api/notes/${encodeURIComponent(`${notebook}/README.md`)}?content=true`, { failOnStatusCode: true })).json() as { content?: string };
  return read.content ?? '';
}

export async function createUserNotebook(page: Requester, name: string, content = ''): Promise<string> {
  const { results } = await callNotes(page, [{ op: 'insert', parent: 'me', kind: 'notebook', text: name, content }]);
  return String(results[0]!.ref);
}

export async function deleteUserNotebook(page: Requester, notebookId: string): Promise<void> {
  await callNotes(page, [{ op: 'delete', target: notebookId, withChildren: true }]);
}

export async function shareUserNotebook(page: Requester, notebookId: string, email: string): Promise<void> {
  const response = await page.request.post(`/api/notebooks/${notebookId}/access`, {
    headers: await fetchWriteHeaders(page),
    data: { email },
  });
  await expect(response).toBeOK();
}

export async function setUserNotebookLink(page: Requester, notebookId: string, role: 'view' | 'none') {
  const response = await page.request.put(`/api/notebooks/${notebookId}/link`, {
    headers: await fetchWriteHeaders(page),
    data: { role },
  });
  await expect(response).toBeOK();
  return await response.json() as components['schemas']['NotebookLink'];
}

export async function expectCollaborationDenied(page: Page, room: string): Promise<void> {
  const outcome = await page.evaluate(async (room) => {
    const runtimePath = '/src/collaboration/runtime.ts';
    const { createProviderFactory, waitForSync } = await import(runtimePath);
    const { provider, doc } = createProviderFactory()(room, new Map());
    const synchronized = waitForSync(provider);
    void provider.connect();
    try {
      await synchronized;
      return 'unexpectedly synchronized';
    } catch {
      return provider.status;
    } finally {
      provider.destroy();
      doc.destroy();
    }
  }, room);
  expect(outcome).toBe('error');
}

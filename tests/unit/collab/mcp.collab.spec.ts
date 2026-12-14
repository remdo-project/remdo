import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { describe, expect, it, onTestFinished } from 'vitest';
import * as Y from 'yjs';
import { config } from '#config';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '#collaboration/runtime';
import { createTestAuthAccount, TEST_AUTH_ACCOUNT } from '#tests-common/auth-account';
import { INTERNAL_SERVICE_HOST, resolveCollabServerOrigin } from '#platform/net/origins';
import { notebookRoom } from '#platform/net/notebook-room';
import { ensureCollabTestUser } from './_support/auth';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const execute = promisify(execFile);
const fetchHttp = globalThis.fetch.bind(globalThis);
const endpoint = new URL(`http://${INTERNAL_SERVICE_HOST}:${config.env.API_SERVER_PORT}/mcp`);

async function delegatedToken(email: string = TEST_AUTH_ACCOUNT.email): Promise<string> {
  await ensureCollabTestUser();
  const { stdout } = await execute('./tools/django.sh', ['create_delegated_token', email]);
  return stdout.trim();
}

async function connect(token: string) {
  const client = new Client({ name: 'mcp-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  onTestFinished(() => client.close());
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const response = await client.callTool({ name, arguments: args });
  const [content] = response.content as Array<{ text: string }>;
  return { isError: response.isError === true, value: response.isError ? content!.text : JSON.parse(content!.text) as unknown };
}

const noteUrl = (address: string) => new URL(`/n/${address}`, config.env.APP_ORIGIN).href;

interface NoteRead { ref: string; text: string; url?: string; children?: NoteRead[]; hasChildren?: boolean }

async function value<T>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await call(client, name, args);
  expect(result.isError, String(result.value)).toBe(false);
  return result.value as T;
}

async function createNotebook(client: Client, text: string, content?: string): Promise<string> {
  const { results } = await value<{ results: Array<{ ref: string }> }>(
    client, 'insert_note', { kind: 'notebook', text, ...(content === undefined ? {} : { content }) },
  );
  return results[0]!.ref;
}

async function insert(client: Client, parent: string, markdown: string): Promise<string[]> {
  const { results } = await value<{ results: Array<{ refs: string[] }> }>(client, 'insert_note', { parent, markdown });
  return results[0]!.refs;
}

async function outline(client: Client, ref: string, depth = 100): Promise<unknown> {
  const strip = ({ text, children }: NoteRead): unknown => ({ text, ...(children?.length ? { children: children.map(strip) } : {}) });
  return (await value<NoteRead>(client, 'read_note', { ref: `${ref}/README.md`, depth })).children?.map(strip) ?? [];
}

// The notebook's file, read as the note tools read it.
async function storedText(client: Client, notebookId: string): Promise<string> {
  const { value } = await call(client, 'read_note', { ref: `${notebookId}/README.md`, depth: 0, content: true });
  return (value as { content?: string }).content ?? '';
}

// Joins the notebook room as another session of the signed-in account whose
// cursor sits in the outline, as an open editor's does.
async function joinWithCursor(notebookId: string): Promise<void> {
  const factory = createProviderFactory({ visibleOrigin: resolveCollabServerOrigin() });
  const { provider, doc } = factory(notebookRoom(notebookId), new Map());
  onTestFinished(() => {
    provider.destroy();
    doc.destroy();
  });
  await provider.connect();
  await waitForSync(asCollaborationProviderEvents(provider));
  const position = Y.createRelativePositionFromTypeIndex(doc.get('root-v2', Y.XmlElement), 0);
  provider.awareness.setLocalState({ name: 'Peer', color: '#228be6', focusing: true, anchorPos: position, focusPos: position, awarenessData: {} });
}

describe('mcp server', { timeout: COLLAB_LONG_TIMEOUT_MS }, () => {
  it('challenges a request without a delegated access token', async () => {
    const response = await fetchHttp(endpoint, { method: 'POST' });
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate'))
      .toContain(`resource_metadata="${  new URL('/.well-known/oauth-protected-resource/mcp', config.env.APP_ORIGIN).href}`);
  });

  it('lists an empty account and then its exact notebooks without changing them', async () => {
    const account = createTestAuthAccount('mcp-contract-inventory');
    const client = await connect(await delegatedToken(account.email));
    const notebooks = async () => (await value<NoteRead>(client, 'read_note')).children!.map(({ ref, text, url }) => ({ ref, text, url }));
    for (const { ref } of await notebooks()) await value(client, 'delete_note', { target: ref, withChildren: true });
    expect(await notebooks()).toEqual([]);

    const notebookId = await createNotebook(client, 'Inventory', '- Keep this content\n');
    const second = await createNotebook(client, 'Second');
    const before = await storedText(client, notebookId);
    const expected = [
      { ref: notebookId, text: 'Inventory', url: noteUrl(notebookId) },
      { ref: second, text: 'Second', url: noteUrl(second) },
    ];
    expect(await notebooks()).toEqual(expected);
    expect(await notebooks()).toEqual(expected);
    expect(await storedText(client, notebookId)).toBe(before);
    expect(await storedText(client, second)).toBe('');
  });

  it('creates a notebook, inserts an outline, and has it stored when the tool returns', async () => {
    const client = await connect(await delegatedToken());
    const notebookId = await createNotebook(client, 'Conversation');
    const [plan] = await insert(client, `${notebookId}/README.md`, '- Plan\n  - Scope\n  - Schedule');
    expect(plan!.startsWith(`${notebookId}_`)).toBe(true);

    const stored = await storedText(client, notebookId);
    expect(stored).toContain('Plan');
    expect(stored).toContain('Scope');
    expect(stored).toContain('Schedule');
    expect(await outline(client, notebookId)).toEqual([{ text: 'Plan', children: [{ text: 'Scope' }, { text: 'Schedule' }] }]);
    expect(await storedText(client, notebookId)).toBe(stored);
  });

  it('inserts again under a note of a document that already has notes', async () => {
    const client = await connect(await delegatedToken());
    const notebookId = await createNotebook(client, 'Twice');
    const [first] = await insert(client, `${notebookId}/README.md`, '- First');
    await insert(client, first!, '- Second');
    expect(await outline(client, notebookId)).toEqual([{ text: 'First', children: [{ text: 'Second' }] }]);
  });

  it('keeps deeply nested outlines working through Python and SQL', async () => {
    const client = await connect(await delegatedToken());
    const markdown = Array.from({ length: 190 }, (_, depth) => `${'  '.repeat(depth)}- ${depth === 189 ? 'Deep leaf' : 'Parent'}`).join('\n');
    const notebookId = await createNotebook(client, 'Deep outline', markdown);
    expect(await storedText(client, notebookId)).toContain('Deep leaf');
    const [top] = (await value<NoteRead>(client, 'read_note', { ref: `${notebookId}/README.md`, depth: 1 })).children!;
    expect(top).toMatchObject({ text: 'Parent', hasChildren: true });
  });

  it('inserts while another session has its cursor in the document', async () => {
    const client = await connect(await delegatedToken());
    const notebookId = await createNotebook(client, 'Watched', '- Existing\n');
    await joinWithCursor(notebookId);

    await insert(client, `${notebookId}/README.md`, '- Added');
    expect(await storedText(client, notebookId)).toContain('Added');
  });

  it('reads a new notebook\'s document as having no notes without storing it', async () => {
    const client = await connect(await delegatedToken());
    const notebookId = await createNotebook(client, 'Untouched');
    expect(await outline(client, notebookId)).toEqual([]);
    expect(await storedText(client, notebookId)).toBe('');
  });

  it('leaves Django workers available for editor callbacks during concurrent MCP calls', async () => {
    const client = await connect(await delegatedToken());
    const notebooks: string[] = [];
    for (let index = 0; index < 8; index++) notebooks.push(await createNotebook(client, `Concurrent ${index}`));
    const reads = notebooks.map(notebookId => outline(client, notebookId));
    expect((await call(client, 'read_note')).isError).toBe(false);
    expect(await Promise.all(reads)).toEqual(notebooks.map(() => []));
  });

  it('reports missing and unshared notebooks identically without exposing or changing the private notebook', async () => {
    const owner = await connect(await delegatedToken(createTestAuthAccount('mcp-private-owner').email));
    const privateId = await createNotebook(owner, 'Private', '- Private note\n  - Private child\n');
    const [privateNote] = (await value<NoteRead>(owner, 'read_note', { ref: `${privateId}/README.md` })).children!;
    const before = await storedText(owner, privateId);
    const other = await connect(await delegatedToken());
    const outcomes = async (notebookId: string, noteRef = `${notebookId}_note`) => [
      await call(other, 'read_note', { ref: notebookId }),
      await call(other, 'insert_note', { parent: `${notebookId}/README.md`, text: 'Lost' }),
      await call(other, 'set_note_text', { target: noteRef, text: 'Lost' }),
      await call(other, 'set_note_text', { target: notebookId, text: 'Lost' }),
    ];

    const missing = await outcomes('missingdoc');
    expect(missing.every(({ isError, value }) => isError && String(value).startsWith('NOT_FOUND: '))).toBe(true);
    expect(await outcomes(privateId, privateNote!.ref)).toEqual(missing);
    expect(await storedText(owner, privateId)).toBe(before);
    const listed = (await value<NoteRead>(other, 'read_note')).children!;
    expect(listed.map(({ ref }) => ref)).not.toContain(privateId);
  });

  it('refuses a missing note in a new notebook without calling the write unconfirmed', async () => {
    const client = await connect(await delegatedToken());
    const notebookId = await createNotebook(client, 'Empty');

    const inserted = await call(client, 'insert_note', { parent: `${notebookId}_missingnote`, text: 'Lost' });

    expect(inserted.isError).toBe(true);
    expect(String(inserted.value)).toMatch(/^NOT_FOUND: /);
  });
});

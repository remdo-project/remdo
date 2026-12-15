import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { describe, expect, it, onTestFinished } from 'vitest';
import * as Y from 'yjs';
import { config } from '#config';
import { asCollaborationProviderEvents, createProviderFactory, waitForSync } from '#collaboration/runtime';
import { TEST_AUTH_ACCOUNT } from '#tests-common/auth-account';
import { INTERNAL_SERVICE_HOST, resolveCollabServerOrigin } from '#platform/net/origins';
import { notebookRoom } from '#platform/net/notebook-room';
import { ensureCollabTestUser } from './_support/auth';
import { COLLAB_LONG_TIMEOUT_MS } from './_support/timeouts';

const execute = promisify(execFile);
const endpoint = new URL(`http://${INTERNAL_SERVICE_HOST}:${config.env.API_SERVER_PORT}/mcp`);

async function connect() {
  await ensureCollabTestUser();
  const { stdout } = await execute('./tools/django.sh', ['create_delegated_token', TEST_AUTH_ACCOUNT.email]);
  const client = new Client({ name: 'mcp-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: `Bearer ${stdout.trim()}` } },
  }));
  onTestFinished(() => client.close());
  return client;
}

async function value<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const response = await client.callTool({ name, arguments: args });
  const [content] = response.content as Array<{ text: string }>;
  expect(response.isError, content!.text).not.toBe(true);
  return JSON.parse(content!.text) as T;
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
  it('inserts through the SDK client while another session has its cursor in the document', async () => {
    const client = await connect();
    const { results: [notebook] } = await value<{ results: Array<{ ref: string }> }>(
      client, 'insert_note', { kind: 'notebook', text: 'Watched', content: '- Existing\n' },
    );
    const readme = `${notebook!.ref}/README.md`;
    await joinWithCursor(notebook!.ref);

    await value(client, 'insert_note', { parent: readme, markdown: '- Added' });

    const { content } = await value<{ content: string }>(client, 'read_note', { ref: readme, depth: 0, content: true });
    expect(content).toBe('- Existing\n- Added\n');
  });
});

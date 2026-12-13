import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CollabSession } from '#collaboration/session';
import { createMockProvider, createMockProviderFactory } from '#tests-collab/mock-provider';

describe('collaboration session persist', () => {
  it('refuses at once before it connects, when the hub can\'t hear the request', async () => {
    const session = new CollabSession({ docId: 'doc', room: 'doc', enabled: true, providerFactory: createMockProviderFactory(createMockProvider()) });
    session.attach(new Map([['doc', new Y.Doc()]]));
    try {
      await expect(session.persist()).rejects.toThrow('Collaboration is not connected.');
    } finally {
      session.destroy();
    }
  });

  it('resolves at once without collaboration', async () => {
    const session = new CollabSession({ docId: 'doc', room: 'doc', enabled: false });

    await expect(session.persist()).resolves.toBeUndefined();
  });
});

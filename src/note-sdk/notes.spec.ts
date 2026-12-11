import { describe, expect, it } from 'vitest';
import { createNotes, createOpenDocumentNotes } from './notes';
import type { CallResult, NoteRead, NoteRef, NotesRoute, OpenDocument } from './notes';

/** A route recording, in `log`, what reached it and when the open document persisted. */
function routes(log: string[]): { server: NotesRoute; open: OpenDocument } {
  const result = (source: string): CallResult => ({ results: [{ ref: source }], changes: [], revision: null, dryRun: false });
  const read = (source: string) => async (ref: NoteRef): Promise<NoteRead> => {
    log.push(`${source} read ${ref}`);
    return { ref, kind: 'document', text: source, operations: ['read'] };
  };
  return {
    server: {
      read: read('server'),
      call: async (operations) => {
        log.push(`server call ${operations.map(({ op }) => op).join(',')}`);
        return result('server');
      },
    },
    open: {
      read: read('open'),
      call: async (operations) => {
        log.push(`open call ${operations.map(({ op }) => op).join(',')}`);
        return result('open');
      },
      persist: async () => {
        log.push('persist');
      },
    },
  };
}

describe('notes routing', () => {
  it('reads and changes the open document\'s notes in the editor, never falling back to the server', async () => {
    const log: string[] = [];
    const { server, open } = routes(log);
    const notes = createOpenDocumentNotes(open, server);

    await notes.read('nb_a');
    await notes.note('nb_a').move({ parent: 'nb/README.md', position: 'last' });
    // The editor refuses a note it doesn't hold itself, rather than handing it to the server.
    await notes.note('other_b').setText({ text: 'Renamed' });

    expect(log).toEqual(['open read nb_a', 'open call move', 'open call setText']);
  });

  it('saves the open document before the server serves what needs its file', async () => {
    const log: string[] = [];
    const { server, open } = routes(log);
    const notes = createOpenDocumentNotes(open, server);

    // Content is the saved file's spelling, which only the server has.
    await notes.read('nb/README.md', { content: true });
    // Ensure ID needs the notebook's other IDs.
    await notes.note('nb_a').ensureId();
    await notes.read('nb/README.md', { query: 'x' });

    expect(log).toEqual([
      'persist', 'server read nb/README.md',
      'persist', 'server call ensureId',
      'persist', 'server read nb/README.md',
    ]);
  });

  it('serves every read and call through the one route it was given', async () => {
    const log: string[] = [];
    const { server } = routes(log);
    const notes = createNotes(server);

    await notes.read('nb_a', { content: true });
    await notes.note('nb_a').ensureId();
    await notes.note('nb_a').setChecked(true);

    expect(log).toEqual(['server read nb_a', 'server call ensureId', 'server call setChecked']);
  });

  it('gives a handle\'s operation its one result and whether the call changed anything', async () => {
    const { server, open } = routes([]);

    await expect(createOpenDocumentNotes(open, server).note('nb_a').setChecked(true)).resolves.toEqual({ changed: false });
  });

  it('sends a handle\'s operation only the fields it declares, on the handle\'s own note', async () => {
    const sent: unknown[] = [];
    const { server } = routes([]);
    const notes = createNotes({ ...server, call: async (operations, options) => {
      sent.push(...operations);
      return server.call(operations, options);
    } });
    const edit = { text: 'Title', target: 'nb_other', position: undefined };

    await notes.note('nb_a').setText(edit);

    expect(sent).toEqual([{ op: 'setText', target: 'nb_a', text: 'Title' }]);
  });
});

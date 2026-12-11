import { describe, expect, it } from 'vitest';
import { createNotes } from './notes';
import type { CallResult, NoteRead, NoteRef, NotesRoute, OpenDocument } from './notes';

/** A route recording, in `log`, what reached it and when the open document persisted. */
function routes(log: string[]): { server: NotesRoute; open: OpenDocument } {
  const result = (source: string): CallResult => ({ results: [{ ref: source }], changes: [], revision: null, dryRun: false });
  const read = (source: string) => async (ref: NoteRef): Promise<NoteRead> => {
    log.push(`${source} read ${ref}`);
    return { ref, kind: 'outlineNote', text: source, operations: ['read'] };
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
      notebookId: 'nb',
      holds: (ref) => ref === 'nb/README.md' || ref.startsWith('nb_'),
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
  it('reads and calls on the open document\'s notes there, with nothing saved first', async () => {
    const log: string[] = [];
    const { server, open } = routes(log);
    const notes = createNotes(server, open);

    await notes.read('nb_a');
    await notes.note('nb_a').move({ parent: 'nb/README.md', position: 'last' });

    expect(log).toEqual(['open read nb_a', 'open call move']);
  });

  it('saves the open document before the server reads or changes what it holds', async () => {
    const log: string[] = [];
    const { server, open } = routes(log);
    const notes = createNotes(server, open);

    // Content is the saved file's spelling, which only the server has.
    await notes.read('nb/README.md', { content: true });
    // Ensure ID needs the notebook's other IDs.
    await notes.note('nb_a').ensureId();
    // A call applies within one source, so a move reaching past the document goes to the server.
    await notes.note('nb_a').move({ parent: 'other/README.md', position: 'last' });
    // A query searches every notebook unless it leaves this one out.
    await notes.read('me', { query: 'x' });

    expect(log).toEqual([
      'persist', 'server read nb/README.md',
      'persist', 'server call ensureId',
      'persist', 'server call move',
      'persist', 'server read me',
    ]);
  });

  it('sends the server what the open document doesn\'t hold without saving it', async () => {
    const log: string[] = [];
    const { server, open } = routes(log);

    await createNotes(server, open).read('me', { query: 'x', exclude: 'nb' });
    await createNotes(server, open).note('other').setText({ text: 'Renamed' });
    await createNotes(server).read('nb_a');

    expect(log).toEqual(['server read me', 'server call setText', 'server read nb_a']);
  });

  it('gives a handle\'s operation its one result and whether the call changed anything', async () => {
    const { server, open } = routes([]);

    await expect(createNotes(server, open).note('nb_a').setChecked(true)).resolves.toEqual({ ref: 'open', changed: false });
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

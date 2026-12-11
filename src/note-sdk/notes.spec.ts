import { describe, expect, it } from 'vitest';
import { createNotes } from './notes';
import type { CallResult, NoteRead, NoteRef, NotesRoute } from './notes';

/** A route recording, in `log`, what reached it. */
function route(log: string[]): NotesRoute {
  return {
    read: async (ref: NoteRef): Promise<NoteRead> => {
      log.push(`read ${ref}`);
      return { ref, kind: 'document', text: '', operations: ['read'] };
    },
    call: async (operations): Promise<CallResult> => {
      log.push(`call ${operations.map(({ op }) => op).join(',')}`);
      return { results: [{ ref: 'nb_a' }], changes: [], revision: null, dryRun: false };
    },
  };
}

describe('notes', () => {
  it('serves every read and call through its one route', async () => {
    const log: string[] = [];
    const notes = createNotes(route(log));

    await notes.read('nb_a', { content: true });
    await notes.note('nb_a').ensureId();
    await notes.note('nb_a').setChecked(true);

    expect(log).toEqual(['read nb_a', 'call ensureId', 'call setChecked']);
  });

  it('gives a handle\'s operation its one result and whether the call changed anything', async () => {
    await expect(createNotes(route([])).note('nb_a').setChecked(true)).resolves.toEqual({ changed: false });
  });

  it('sends a handle\'s operation only the fields it declares, on the handle\'s own note', async () => {
    const sent: unknown[] = [];
    const server = route([]);
    const notes = createNotes({ ...server, call: async (operations, options) => {
      sent.push(...operations);
      return server.call(operations, options);
    } });
    const edit = { text: 'Title', target: 'nb_other', position: undefined };

    await notes.note('nb_a').setText(edit);

    expect(sent).toEqual([{ op: 'setText', target: 'nb_a', text: 'Title' }]);
  });
});

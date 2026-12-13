import { createNotes, NoteRefusal } from '#note-sdk';
import type { NotesRoute, RefusalCode } from '#note-sdk';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';

function dataOrRefusal<T>(result: { data?: T; error?: unknown; response: Response }): T {
  const { error } = result;
  if (error && typeof error === 'object' && 'message' in error) {
    const refusal = error as components['schemas']['Refusal'];
    throw new NoteRefusal(refusal.code as RefusalCode, refusal.message, refusal.index, refusal.versions);
  }
  return requireData(result);
}

/** The server's notes API, which reads and changes the notebooks' saved files. */
export const serverNotes: NotesRoute = {
  read: async (ref, { signal, ...query }) =>
    dataOrRefusal(await api.GET('/api/notes/{ref}', { params: { path: { ref }, query }, signal })),
  call: async (operations, { signal, expected = {}, dryRun = false }) => dataOrRefusal(await api.POST('/api/notes', {
    body: { operations: operations as components['schemas']['OperationRequest'][], expected: { ...expected }, dryRun },
    signal,
  })),
};

/** The notes the account reaches where no document is open in the editor. */
export const accountNotes = createNotes(serverNotes);

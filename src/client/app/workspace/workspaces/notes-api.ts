import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';

export type NoteRead = components['schemas']['Note'];
export type NoteOf<K extends NoteRead['kind']> = Extract<NoteRead, { kind: K }>;
export type NoteOperation = components['schemas']['OperationRequest'];
export type CallResult = components['schemas']['CallResult'];

function dataOrRefusal<T>(result: { data?: T; error?: unknown; response: Response }): T {
  const { error } = result;
  if (error && typeof error === 'object' && 'message' in error) throw new Error((error as components['schemas']['Refusal']).message);
  return requireData(result);
}

export async function readNote(
  ref: string,
  query: { depth?: number; content?: boolean; query?: string; exclude?: string; limit?: number; childLimit?: number },
  signal?: AbortSignal,
): Promise<NoteRead> {
  return dataOrRefusal(await api.GET('/api/notes/{ref}', { params: { path: { ref }, query }, signal }));
}

export async function readDocument(
  ref: string,
  query: { depth?: number; content?: boolean },
  signal?: AbortSignal,
): Promise<NoteOf<'document'>> {
  const note = await readNote(ref, query, signal);
  if (note.kind !== 'document') throw new Error(`${ref} is a ${note.kind}, not a document.`);
  return note;
}

export async function callNotes(operations: NoteOperation[], signal?: AbortSignal): Promise<CallResult> {
  return dataOrRefusal(await api.POST('/api/notes', { body: { operations, expected: {}, dryRun: false }, signal }));
}

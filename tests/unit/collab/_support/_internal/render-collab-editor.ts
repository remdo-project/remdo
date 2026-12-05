import { normalizeNoteIdOrThrow } from '#domain/notes/ids';
import type { RemdoTestApi } from '#client/editor/dev';
import { renderRemdoEditor } from '../render-editor';

export async function renderCollabEditor(options: { docId: string }): Promise<RemdoTestApi> {
  const docId = normalizeNoteIdOrThrow(options.docId, `Invalid collab peer doc id: ${options.docId}`);

  const { api } = await renderRemdoEditor(docId);
  return api;
}

import type { RemdoTestApi } from '#client/editor/dev';
import { renderRemdoEditor } from './render-editor';

export async function createCollabPeer(remdo: RemdoTestApi): Promise<RemdoTestApi> {
  const { api } = await renderRemdoEditor(remdo.getCollabDocId());
  return api;
}

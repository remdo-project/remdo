import { api, requireData } from '#platform/http/api-client';
import type { Document } from '../../../../headless/outline-tree/tree';

/** `tree` as text, keeping `source`'s spelling for the notes it leaves alone. */
export async function writeTree(tree: Document, source: string) {
  return requireData(await api.POST('/api/text-format/write', { body: { tree, source } }));
}

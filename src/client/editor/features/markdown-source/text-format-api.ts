import { api, requireData } from '#platform/http/api-client';
import type { Document } from '../../../../headless/outline-tree/tree';
import type { Reading } from './carry-identity';

export async function readText(text: string): Promise<Reading> {
  const data = requireData(await api.POST('/api/text-format/read', { body: { text } }));
  return { text, tree: data.tree as Document, lines: data.lines };
}

/** `tree` as text, keeping `source`'s spelling for the notes it leaves alone. */
export async function writeTree(tree: Document, source: string): Promise<Omit<Reading, 'tree'> & { faithful: boolean }> {
  const data = requireData(await api.POST('/api/text-format/write', { body: { tree, source } }));
  return { text: data.text, lines: data.lines, faithful: data.faithful };
}

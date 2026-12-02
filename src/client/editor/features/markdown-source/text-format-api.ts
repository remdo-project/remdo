import { api, requireData } from '#platform/http/api-client';
import type { Document } from '../../../../headless/outline-tree/tree';

export async function readText(text: string): Promise<Document> {
  return requireData(await api.POST('/api/text-format/read', { body: { text } })).tree as Document;
}

/** `tree` as text, keeping `source`'s spelling for the notes it leaves alone. */
export async function writeTree(tree: Document, source: string): Promise<{ text: string; faithful: boolean }> {
  const data = requireData(await api.POST('/api/text-format/write', { body: { tree, source } }));
  return { text: data.text, faithful: data.faithful };
}

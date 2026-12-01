import { api, requireData } from '#platform/http/api-client';
import type { Document } from '../../../../headless/outline-tree/tree';
import type { Reading } from './carry-identity';

export async function readText(text: string, signal?: AbortSignal): Promise<Reading> {
  const data = requireData(await api.POST('/api/text-format/read', { body: { text }, signal }));
  return { text, tree: data.tree as Document, lines: data.lines };
}

/** `tree` as text, keeping `source`'s spelling for the notes it leaves alone. */
export async function writeTree(tree: Document, source: string, signal?: AbortSignal): Promise<Reading> {
  const data = requireData(await api.POST('/api/text-format/write', { body: { tree, source }, signal }));
  return { text: data.text, tree: data.tree as Document, lines: data.lines };
}

export async function readFile(ref: string, signal?: AbortSignal): Promise<string> {
  const data = requireData(await api.GET('/api/notes/{ref}', { params: { path: { ref }, query: { content: true, depth: 0 } }, signal }));
  return data.content ?? '';
}

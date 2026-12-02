import type { Document, TreeNote } from '../../../../headless/outline-tree/tree';

const inOrder = (notes: readonly TreeNote[]): TreeNote[] =>
  notes.flatMap((note) => [note, ...(note.kind === 'outline' ? inOrder(note.children) : [])]);

/** Written IDs `base` holds that `next` doesn't, which an edit drops along with every link to them. */
export function droppedIds(base: Document, next: Document): string[] {
  const ids = (document: Document) => [
    document.id,
    ...inOrder(document.children).map((note) => (note.kind === 'outline' ? note.id : null)),
  ].filter((id) => id !== null);
  const kept = new Set(ids(next));
  return ids(base).filter((id) => !kept.has(id));
}
